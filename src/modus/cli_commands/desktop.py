"""通过 macOS Launch Services 安装、同步并打开本机桌面应用。"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import subprocess
import sys
from importlib.resources import as_file, files
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

import typer

from .. import __version__

logger = logging.getLogger(__name__)

_APP_NAME = "modus-manager.app"
_STAMP_NAME = ".modus-manager-install.json"
_SYSTEM_APPLICATIONS = Path("/Applications")


def _default_user_bundle() -> Path:
    return Path.home() / "Applications" / _APP_NAME


def _stamp_path(destination: Path) -> Path:
    # 校验记录放在 .app 包外，避免破坏 macOS 代码签名封条。
    return destination.parent / _STAMP_NAME


def _is_launchable(bundle: Path) -> bool:
    executable = bundle / "Contents/MacOS/modus-manager"
    return executable.is_file() and os.access(executable, os.X_OK)


def _archive_sha256(archive_path: Path) -> str:
    hasher = hashlib.sha256()
    with archive_path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            hasher.update(chunk)
    return hasher.hexdigest()


def _read_stamp(destination: Path) -> dict[str, Any] | None:
    stamp = _stamp_path(destination)
    try:
        raw = stamp.read_text(encoding="utf-8")
        data = json.loads(raw)
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _write_stamp(destination: Path, archive_sha256: str) -> None:
    stamp = _stamp_path(destination)
    payload = json.dumps(
        {"archiveSha256": archive_sha256, "modusVersion": __version__},
        ensure_ascii=False,
        indent=2,
    )
    tmp_path = stamp.with_name(f".{stamp.name}.{os.getpid()}.tmp")
    tmp_path.write_text(payload + "\n", encoding="utf-8")
    os.replace(tmp_path, stamp)


def _replace_bundled_app(archive_path: Path, destination: Path, archive_sha256: str) -> None:
    if destination.is_symlink():
        raise OSError(f"桌面应用路径是符号链接，已拒绝覆盖：{destination}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".modus-install-", dir=destination.parent) as staging:
        staged_bundle = Path(staging) / _APP_NAME
        # ditto 保留原生应用权限和元数据。完整性校验通过后再替换目标路径。
        for command in (
            ["/usr/bin/ditto", "-x", "-k", str(archive_path), staging],
            ["/usr/bin/codesign", "--verify", "--deep", "--strict", str(staged_bundle)],
        ):
            logger.debug("准备随包桌面应用：%s", command[0])
            subprocess.run(command, check=True, capture_output=True, text=True)
        if not _is_launchable(staged_bundle):
            raise OSError(f"随包桌面应用缺少可执行文件：{staged_bundle}")

        backup_bundle = Path(staging) / f"{_APP_NAME}.backup"
        moved_existing = False
        try:
            if destination.exists():
                os.rename(destination, backup_bundle)
                moved_existing = True
            os.rename(staged_bundle, destination)
        except OSError:
            if moved_existing and backup_bundle.exists() and not destination.exists():
                try:
                    os.rename(backup_bundle, destination)
                except OSError:
                    logger.warning("回滚原有桌面应用失败：%s", destination)
            raise

    if not _is_launchable(destination):
        raise OSError(f"桌面应用安装后无法启动：{destination}")
    _write_stamp(destination, archive_sha256)


def preview_bundled_app_update(destination: Path | None = None) -> dict[str, Any]:
    """只读检查随包桌面应用是否需要更新本地安装，不修改磁盘。"""
    if sys.platform != "darwin":
        return {"status": "skipped", "reason": "unsupported-platform"}

    archive = files("modus").joinpath("_bundled", "modus-manager.zip")
    if not archive.is_file():
        return {"status": "skipped", "reason": "no-bundle"}

    target = destination or _default_user_bundle()
    if not target.exists() and not target.is_symlink():
        return {"status": "skipped", "reason": "not-installed", "path": str(target)}
    if target.is_symlink():
        return {
            "status": "error",
            "path": str(target),
            "message": f"桌面应用路径是符号链接，已跳过自动更新：{target}",
        }

    try:
        with as_file(archive) as archive_path:
            digest = _archive_sha256(archive_path)
    except OSError as exc:
        return {"status": "error", "path": str(target), "message": f"无法读取随包桌面应用：{exc}"}

    stamp = _read_stamp(target)
    if _is_launchable(target) and stamp and stamp.get("archiveSha256") == digest:
        return {
            "status": "current",
            "path": str(target),
            "message": "本地桌面应用已是最新版本",
        }
    return {
        "status": "needs-update",
        "path": str(target),
        "message": f"将更新本地桌面应用：{target}",
    }


def sync_bundled_app(
    destination: Path | None = None,
    *,
    install_if_missing: bool = False,
    quiet: bool = False,
) -> dict[str, Any]:
    """按随包压缩包摘要安装或原子更新本地桌面应用。"""
    if sys.platform != "darwin":
        return {"status": "skipped", "reason": "unsupported-platform"}

    archive = files("modus").joinpath("_bundled", "modus-manager.zip")
    if not archive.is_file():
        return {"status": "skipped", "reason": "no-bundle"}

    target = destination or _default_user_bundle()
    existed = target.exists() or target.is_symlink()
    if not existed and not install_if_missing:
        return {"status": "skipped", "reason": "not-installed", "path": str(target)}
    if target.is_symlink():
        return {
            "status": "error",
            "path": str(target),
            "message": f"桌面应用路径是符号链接，已跳过自动更新：{target}",
        }

    try:
        with as_file(archive) as archive_path:
            digest = _archive_sha256(archive_path)
            stamp = _read_stamp(target)
            if (
                existed
                and _is_launchable(target)
                and stamp
                and stamp.get("archiveSha256") == digest
            ):
                return {
                    "status": "current",
                    "path": str(target),
                    "version": __version__,
                    "message": "本地桌面应用已是最新版本",
                }
            if not quiet:
                typer.echo(
                    "正在更新随 Modus 提供的桌面应用…"
                    if existed
                    else "正在安装随 Modus 提供的桌面应用…"
                )
            _replace_bundled_app(archive_path, target, digest)
    except (OSError, subprocess.CalledProcessError) as exc:
        detail = (
            (exc.stderr or "").strip() if isinstance(exc, subprocess.CalledProcessError) else ""
        )
        return {
            "status": "error",
            "path": str(target),
            "message": f"无法同步本地桌面应用（{target}）：{detail or exc}",
        }

    status = "updated" if existed else "installed"
    verb = "已更新" if existed else "已安装"
    return {
        "status": status,
        "path": str(target),
        "version": __version__,
        "message": f"{verb}本地桌面应用：{target}",
    }


def sync_bundled_app_subprocess() -> dict[str, Any]:
    """在独立的新解释器进程中同步随包桌面应用，确保读取刚升级的新安装包。"""
    if sys.platform != "darwin":
        return {"status": "skipped", "reason": "unsupported-platform"}
    code = (
        "import json; "
        "from modus.cli_commands.desktop import sync_bundled_app; "
        "print(json.dumps(sync_bundled_app(quiet=True), ensure_ascii=False))"
    )
    try:
        # NOCA:dangerous-subprocess-use-audit(当前解释器执行固定同步代码，参数数组不经过 shell)
        proc = subprocess.run(
            [sys.executable, "-c", code],
            shell=False,
            capture_output=True,
            text=True,
            timeout=120,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return {"status": "error", "message": f"无法启动桌面应用同步进程：{exc}"}

    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "").strip()
        return {"status": "error", "message": f"桌面应用同步失败：{detail}"}

    lines = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    if not lines:
        return {"status": "error", "message": "桌面应用同步未返回结果"}
    try:
        parsed = json.loads(lines[-1])
    except json.JSONDecodeError as exc:
        return {"status": "error", "message": f"无法解析桌面应用同步结果：{exc}"}
    return (
        parsed if isinstance(parsed, dict) else {"status": "error", "message": "同步结果格式无效"}
    )


def launch() -> None:
    """首次运行或版本更新后同步随包应用，随后通过 Launch Services 打开。"""
    if sys.platform != "darwin":
        typer.echo("Modus Dashboard 当前仅支持 macOS。", err=True)
        raise typer.Exit(1)

    user_bundle = _default_user_bundle()
    system_bundle = _SYSTEM_APPLICATIONS / _APP_NAME
    bundle = user_bundle
    try:
        if user_bundle.exists() or user_bundle.is_symlink() or not _is_launchable(system_bundle):
            result = sync_bundled_app(user_bundle, install_if_missing=True)
            status = str(result.get("status") or "")
            if status == "skipped" and result.get("reason") == "no-bundle":
                if not _is_launchable(user_bundle):
                    if _is_launchable(system_bundle):
                        bundle = system_bundle
                    else:
                        raise FileNotFoundError(
                            "此安装包未包含 Modus Manager。桌面安装包适用于 Apple Silicon。"
                        )
            elif status == "error":
                message = str(result.get("message") or f"无法同步本地桌面应用：{user_bundle}")
                if not _is_launchable(user_bundle):
                    raise OSError(message)
                typer.secho(f"[警告] {message}", fg=typer.colors.YELLOW, err=True)
        else:
            bundle = system_bundle

        # 用完整路径选中本应用，避免启动同 bundle ID 的其他构建。
        logger.debug("请求 Launch Services 打开 %s", bundle)
        subprocess.run(
            ["/usr/bin/open", "-a", str(bundle)], check=True, capture_output=True, text=True
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        detail = (
            (exc.stderr or "").strip() if isinstance(exc, subprocess.CalledProcessError) else ""
        )
        typer.echo(f"无法启动 Modus Manager（{bundle}）。{detail or exc}", err=True)
        raise typer.Exit(1) from exc
