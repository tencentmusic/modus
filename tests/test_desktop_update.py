"""桌面应用随包更新与 ``modus update`` 联动回归测试。"""

from __future__ import annotations

import json
import os
import stat
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest
from typer.testing import CliRunner

from modus.cli import app
from modus.cli_commands import desktop
from modus.commands import self_update, update_report
from modus.commands.init_project import run_init

runner = CliRunner()


def _make_fake_app(bundle: Path, marker: str) -> None:
    exe = bundle / "Contents" / "MacOS" / "modus-manager"
    exe.parent.mkdir(parents=True, exist_ok=True)
    exe.write_text(f"#!/bin/sh\necho {marker}\n", encoding="utf-8")
    exe.chmod(exe.stat().st_mode | stat.S_IXUSR)


def _fake_archive_files(archive_path: Path):
    """构造最小 importlib.resources.files('modus') 替身，指向临时压缩包。"""

    class _FakeRoot:
        def joinpath(self, *parts: str) -> Path:
            assert parts == ("_bundled", "modus-manager.zip")
            return archive_path

    return lambda _pkg: _FakeRoot()


def test_sync_bundled_app_installs_upgrades_and_skips_when_current(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(desktop.sys, "platform", "darwin")
    archive = tmp_path / "modus-manager.zip"
    archive.write_bytes(b"zip-v1")
    monkeypatch.setattr(desktop, "files", _fake_archive_files(archive))

    extracted_marker = {"value": "v1"}

    def fake_run(cmd: list[str], **_kwargs: object) -> SimpleNamespace:
        if cmd[0] == "/usr/bin/ditto":
            staging = Path(cmd[-1])
            _make_fake_app(staging / "modus-manager.app", extracted_marker["value"])
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(desktop.subprocess, "run", fake_run)

    apps_dir = tmp_path / "Applications"
    target = apps_dir / "modus-manager.app"

    # 未安装且 install_if_missing=False 时跳过，不擅自写入 ~/Applications。
    skipped = desktop.sync_bundled_app(target, install_if_missing=False, quiet=True)
    assert skipped["status"] == "skipped"
    assert not target.exists()

    # 首次安装（modus dashboard 场景）。
    installed = desktop.sync_bundled_app(target, install_if_missing=True, quiet=True)
    assert installed["status"] == "installed"
    assert "v1" in (target / "Contents/MacOS/modus-manager").read_text(encoding="utf-8")
    # 校验记录必须位于 .app 包外，不能污染代码签名目录。
    assert (apps_dir / ".modus-manager-install.json").is_file()
    assert not (target / ".modus-manager-install.json").exists()

    # 摘要一致时幂等返回 current。
    current = desktop.sync_bundled_app(target, install_if_missing=False, quiet=True)
    assert current["status"] == "current"
    assert desktop.preview_bundled_app_update(target)["status"] == "current"

    # 随包压缩包更新后，preview 与 sync 均识别为需更新并原子替换为 v2。
    archive.write_bytes(b"zip-v2")
    extracted_marker["value"] = "v2"
    assert desktop.preview_bundled_app_update(target)["status"] == "needs-update"
    updated = desktop.sync_bundled_app(target, install_if_missing=False, quiet=True)
    assert updated["status"] == "updated"
    assert "v2" in (target / "Contents/MacOS/modus-manager").read_text(encoding="utf-8")


def test_sync_bundled_app_preserves_existing_app_on_codesign_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(desktop.sys, "platform", "darwin")
    archive = tmp_path / "modus-manager.zip"
    archive.write_bytes(b"zip-bad")
    monkeypatch.setattr(desktop, "files", _fake_archive_files(archive))

    target = tmp_path / "Applications" / "modus-manager.app"
    _make_fake_app(target, "v1-stable")

    def fake_run(cmd: list[str], **_kwargs: object) -> SimpleNamespace:
        if cmd[0] == "/usr/bin/ditto":
            _make_fake_app(Path(cmd[-1]) / "modus-manager.app", "v2-broken")
            return SimpleNamespace(returncode=0, stdout="", stderr="")
        if cmd[0] == "/usr/bin/codesign":
            raise subprocess.CalledProcessError(1, cmd, stderr="invalid signature")
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(desktop.subprocess, "run", fake_run)

    result = desktop.sync_bundled_app(target, install_if_missing=False, quiet=True)
    assert result["status"] == "error"
    assert "invalid signature" in result["message"]
    # 原有稳定版本保持完整可用。
    assert "v1-stable" in (target / "Contents/MacOS/modus-manager").read_text(encoding="utf-8")


def test_sync_bundled_app_refuses_symlink_target(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(desktop.sys, "platform", "darwin")
    archive = tmp_path / "modus-manager.zip"
    archive.write_bytes(b"zip-v1")
    monkeypatch.setattr(desktop, "files", _fake_archive_files(archive))

    real_app = tmp_path / "real.app"
    _make_fake_app(real_app, "external")
    link = tmp_path / "Applications" / "modus-manager.app"
    link.parent.mkdir(parents=True, exist_ok=True)
    os.symlink(real_app, link)

    preview = desktop.preview_bundled_app_update(link)
    result = desktop.sync_bundled_app(link, install_if_missing=True, quiet=True)
    assert preview["status"] == "error"
    assert result["status"] == "error"
    assert "符号链接" in result["message"]


def test_modus_update_person_triggers_desktop_sync_after_upgrade(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        self_update,
        "preview_self_update",
        lambda **_: {
            "status": "dry-run",
            "fromVersion": "0.10.0",
            "toVersion": "0.10.0",
            "message": "preview",
            "command": ["uv", "tool", "upgrade", "openmodus"],
            "tool": "uv-tool",
        },
    )
    monkeypatch.setattr(
        self_update,
        "run_self_update",
        lambda **_: {
            "status": "upgraded",
            "fromVersion": "0.10.0",
            "toVersion": "0.10.1",
            "message": "已执行 CLI 自身更新",
            "command": ["uv", "tool", "upgrade", "openmodus"],
            "tool": "uv-tool",
        },
    )
    monkeypatch.setattr(desktop, "preview_bundled_app_update", lambda: {"status": "skipped"})

    calls: list[str] = []

    def fake_sync_subprocess() -> dict[str, str]:
        calls.append("subprocess")
        return {
            "status": "updated",
            "path": "/Users/test/Applications/modus-manager.app",
            "message": "已更新本地桌面应用",
        }

    monkeypatch.setattr(desktop, "sync_bundled_app_subprocess", fake_sync_subprocess)

    res = runner.invoke(app, ["update", "--root", str(tmp_path), "--person", "--yes", "--json"])
    assert res.exit_code == 0, res.output
    assert calls == ["subprocess"]
    payload = json.loads(res.stdout)
    assert payload["selfUpdate"]["desktopUpdate"]["status"] == "updated"


def test_modus_update_reexec_syncs_desktop_and_project_only_skips_it(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run_init(tmp_path, ["codex"])

    # 1. --project 模式严守边界，不触发桌面应用同步。
    sync_calls: list[str] = []

    def fake_sync_in_process(**_kwargs: object) -> dict[str, str]:
        sync_calls.append("in-process")
        return {"status": "updated", "path": "/Users/test/Applications/modus-manager.app"}

    monkeypatch.setattr(desktop, "sync_bundled_app", fake_sync_in_process)
    project_only = runner.invoke(
        app, ["update", "--root", str(tmp_path), "--project", "--yes", "--json"]
    )
    assert project_only.exit_code == 0, project_only.output
    assert sync_calls == []

    # 2. CLI 升级后 re-exec 进新进程（存在 carried report），应同步桌面应用并输出到 JSON。
    carried = {
        "status": "upgraded",
        "fromVersion": "0.10.0",
        "toVersion": "0.10.1",
        "message": "已更新 CLI，并使用新框架重新执行更新",
        "command": ["uv", "tool", "upgrade", "openmodus"],
        "tool": "uv-tool",
    }
    monkeypatch.setenv(self_update.ENV_REPORT, json.dumps(carried, ensure_ascii=False))
    reexec_res = runner.invoke(
        app, ["update", "--root", str(tmp_path), "--project", "--yes", "--json"]
    )
    assert reexec_res.exit_code == 0, reexec_res.output
    assert sync_calls == ["in-process"]
    payload = json.loads(reexec_res.stdout)
    assert payload["selfUpdate"]["desktopUpdate"]["status"] == "updated"


def test_personal_report_and_has_work_surface_desktop_update() -> None:
    report = {
        "status": "current",
        "command": ["uv", "tool", "upgrade", "openmodus"],
        "desktopUpdate": {
            "status": "needs-update",
            "path": "/Users/test/Applications/modus-manager.app",
        },
    }
    assert update_report.personal_has_work(report) is True
    formatted = update_report.format_personal_report(report, apply=False)
    assert "桌面应用" in formatted.tree
    assert "更新本地桌面应用" in formatted.tree
