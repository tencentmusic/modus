"""从安装后的设置入口验证项目范围、投影和升级。"""

import json
import stat
from dataclasses import replace
from pathlib import Path

import pytest
from typer.testing import CliRunner

from modus.cli import app
from modus.commands.update import preview_update, run_update
from modus.manifest import Manifest
from modus.platforms import available_platforms
from modus.scaffold import project
from modus.skill_invocation import POLICY_FILE, SKILL_FILE, read_invocation, set_invocation

HOST_SKILLS = (
    ".claude/skills",
    ".agents/skills",
    ".cursor/skills",
    ".codebuddy/skills",
    ".dsh/skills",
)
INDEXES = ("CLAUDE.md", "AGENTS.md", ".cursor/rules/modus.mdc", "CODEBUDDY.md")
CLI = CliRunner()


def test_switch_only_edits_the_policy_scalar_in_a_user_formatted_yaml_document() -> None:
    policy = "---\r\n# 项目设置\r\npolicy: {allow_implicit_invocation: false}  # 保留\r\n...\r\n"
    assert set_invocation(policy, enabled=True, markdown=False) == policy.replace("false", "true")
    with pytest.raises(ValueError, match="YAML"):
        set_invocation(policy + "---\r\npolicy: {}\r\n", enabled=True, markdown=False)


def _run(root: Path, *args: str):
    return CLI.invoke(app, ["-C", str(root), "skill-settings", *args])


def test_switch_updates_five_hosts_and_preserves_user_content(tmp_path: Path) -> None:
    root = tmp_path / "project"
    other = tmp_path / "other"
    project.scaffold_project(root, available_platforms())
    project.scaffold_project(other, ["codex"])

    skill_dirs = [root / path / "modus-init" for path in (".modus/skills", *HOST_SKILLS)]
    original_heading = "User notes after the Modus index."
    index = root / "AGENTS.md"
    index.write_bytes(
        (index.read_text(encoding="utf-8") + f"\n{original_heading}\n")
        .replace("\n", "\r\n")
        .encode()
    )
    index.chmod(0o640)
    index_mode = stat.S_IMODE(index.stat().st_mode)
    custom = skill_dirs[1] / SKILL_FILE
    custom_before = custom.read_text(encoding="utf-8") + "\nA Claude-specific note.\n"
    custom.write_text(custom_before, encoding="utf-8", newline="")
    policy = skill_dirs[0] / POLICY_FILE
    policy_before = (
        policy.read_text(encoding="utf-8").replace(
            "allow_implicit_invocation: false", "allow_implicit_invocation: false # project setting"
        )
        + "\n# Keep this comment.\n"
    )
    policy.write_text(policy_before, encoding="utf-8", newline="")
    manifest_before = (root / ".modus/manifest.json").read_bytes()
    assert (
        json.loads(_run(root, "show", "modus-init").stdout)["skills"]["modus-init"]["enabled"]
        is False
    )
    assert (root / ".modus/manifest.json").read_bytes() == manifest_before

    result = _run(root, "enable", "modus-init")
    assert result.exit_code == 0, result.output
    for directory in skill_dirs:
        assert read_invocation(directory).enabled is True
    assert custom.read_text(encoding="utf-8") == custom_before.replace(
        "disable-model-invocation: true", "disable-model-invocation: false"
    )
    assert policy.read_text(encoding="utf-8") == policy_before.replace(
        "allow_implicit_invocation: false", "allow_implicit_invocation: true"
    )
    for path in INDEXES:
        lines = (root / path).read_text(encoding="utf-8").splitlines()
        status = next(line for line in lines if "当前项目允许自调用的 Skill：" in line)
        assert "`modus-init`" in status
    assert index.read_bytes().endswith((original_heading + "\r\n").encode())
    assert b"\n" not in index.read_bytes().replace(b"\r\n", b"")
    assert stat.S_IMODE(index.stat().st_mode) == index_mode
    assert (root / ".codebuddy/commands/modus-init.md").is_file()
    assert (
        json.loads(_run(other, "show", "modus-init").stdout)["skills"]["modus-init"]["enabled"]
        is False
    )
    assert json.loads(_run(root, "enable", "modus-init").stdout)["updatedFiles"] == []

    result = _run(root, "disable", "using-modus")
    assert result.exit_code == 0, result.output
    for path in INDEXES:
        lines = (root / path).read_text(encoding="utf-8").splitlines()
        status = next(line for line in lines if "当前项目允许自调用的 Skill：" in line)
        assert "`using-modus`" not in status
        assert "`modus-sync-knowledge`" in status

    policy.write_text(
        set_invocation(policy.read_text(encoding="utf-8"), enabled=False, markdown=False),
        encoding="utf-8",
        newline="",
    )
    assert json.loads(_run(root, "show", "modus-init").stdout)["skills"]["modus-init"] == {
        "enabled": None,
        "disableModelInvocation": False,
        "allowImplicitInvocation": False,
    }
    result = _run(root, "disable", "modus-init")
    assert result.exit_code == 0, result.output
    assert all(read_invocation(directory).enabled is False for directory in skill_dirs)
    for path in INDEXES:
        lines = (root / path).read_text(encoding="utf-8").splitlines()
        status = next(line for line in lines if "当前项目允许自调用的 Skill：" in line)
        assert "`modus-init`" not in status
        assert any(line.startswith("- `modus-init`:") for line in lines)


def test_upgrade_merges_new_template_with_switch_and_keeps_edited_projection(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project.scaffold_project(tmp_path, ["codex", "claude"])
    assert _run(tmp_path, "enable", "modus-init").exit_code == 0
    edited_path = tmp_path / ".claude/skills/modus-init/SKILL.md"
    edited = edited_path.read_text(encoding="utf-8") + "\nA user-owned addition.\n"
    edited_path.write_text(edited, encoding="utf-8", newline="")

    # 也识别用户在旧版本直接编辑两个原生字段的项目。
    manually_enabled = tmp_path / ".modus/skills/modus-reinit"
    for filename in (SKILL_FILE, POLICY_FILE):
        target = manually_enabled / filename
        target.write_text(
            set_invocation(
                target.read_text(encoding="utf-8"), enabled=True, markdown=filename == SKILL_FILE
            ),
            encoding="utf-8",
            newline="",
        )
    manual_projection = tmp_path / ".claude/skills/modus-reinit/SKILL.md"
    manual_projection_before = (
        manual_projection.read_text(encoding="utf-8") + "\nA second user-owned addition.\n"
    )
    manual_projection.write_text(manual_projection_before, encoding="utf-8", newline="")

    load_skills = project.TemplateCatalog.load_skills
    new_template_text = "New shipped guidance."

    def upgraded_skills(catalog, names):
        return [
            replace(skill, body=skill.body + "\n" + new_template_text + "\n")
            if skill.name in {"modus-init", "modus-reinit"}
            else skill
            for skill in load_skills(catalog, names)
        ]

    monkeypatch.setattr(project.TemplateCatalog, "load_skills", upgraded_skills)
    report = run_update(tmp_path)
    assert report["status"] == "partial", report
    assert ".claude/skills/modus-init/SKILL.md" in report["userEditedFiles"]
    assert edited_path.read_text(encoding="utf-8") == edited
    assert manual_projection.read_text(encoding="utf-8") == set_invocation(
        manual_projection_before, enabled=True, markdown=True
    )
    for base in (".modus/skills", ".agents/skills"):
        for name in ("modus-init", "modus-reinit"):
            directory = tmp_path / base / name
            assert read_invocation(directory).enabled is True
            assert new_template_text in (directory / SKILL_FILE).read_text(encoding="utf-8")


def test_switch_checks_projections_before_writing(tmp_path: Path) -> None:
    project.scaffold_project(tmp_path, ["codex"])
    root = tmp_path / ".modus/skills/modus-init"
    markdown_before = (root / SKILL_FILE).read_bytes()
    policy_before = (root / POLICY_FILE).read_bytes()
    manifest = tmp_path / ".modus/manifest.json"
    manifest_before = manifest.read_bytes()
    index = tmp_path / "AGENTS.md"
    index.write_text("User documentation\n", encoding="utf-8", newline="")

    result = _run(tmp_path, "enable", "modus-init")
    assert result.exit_code == 1
    assert "宿主索引" in result.output
    assert (root / SKILL_FILE).read_bytes() == markdown_before
    assert (root / POLICY_FILE).read_bytes() == policy_before
    assert manifest.read_bytes() == manifest_before
    assert _run(tmp_path, "enable", "../outside").exit_code == 1


def test_update_recovers_partial_settings(tmp_path: Path) -> None:
    project.scaffold_project(tmp_path, ["codex", "claude"])
    for action, name in [("enable", "modus-init"), ("disable", "using-modus")]:
        assert _run(tmp_path, action, name).exit_code == 0
        (tmp_path / ".modus/skills" / name / POLICY_FILE).unlink()

    preview = preview_update(tmp_path)
    assert preview["status"] == "updated", preview
    assert not (tmp_path / ".modus/skills/modus-init" / POLICY_FILE).exists()
    assert run_update(tmp_path)["status"] == "updated"
    for host in [".modus/skills", ".claude/skills", ".agents/skills"]:
        assert read_invocation(tmp_path / host / "modus-init").enabled is True
        assert read_invocation(tmp_path / host / "using-modus").enabled is False


def test_update_blocks_conflicting_recovery_before_changing_files(tmp_path: Path) -> None:
    project.scaffold_project(tmp_path, ["codex"])
    directory = tmp_path / ".modus/skills/modus-init"
    (directory / POLICY_FILE).unlink()
    markdown = directory / SKILL_FILE
    content = set_invocation(markdown.read_text(encoding="utf-8"), enabled=True, markdown=True)
    markdown.write_text(content, encoding="utf-8", newline="")
    manifest = tmp_path / ".modus/manifest.json"
    before = manifest.read_bytes()
    result = run_update(tmp_path)
    assert result["status"] == "blocked" and "modus-init" in result["message"]
    assert manifest.read_bytes() == before
    assert markdown.read_text(encoding="utf-8") == content
    assert not (directory / POLICY_FILE).exists()


def test_switch_rolls_back_files_and_shared_index_if_manifest_write_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    manifest = project.scaffold_project(tmp_path, ["codex", "dsh"])
    targets = [
        tmp_path / entry.path
        for entry in manifest.files
        if entry.template.startswith("skills/modus-sync-knowledge/")
    ] + [tmp_path / "AGENTS.md", tmp_path / ".modus/manifest.json"]
    before = {path: path.read_bytes() for path in targets}

    def fail_write(self, paths):
        raise OSError("写入清单失败")

    monkeypatch.setattr(Manifest, "write", fail_write)
    result = _run(tmp_path, "disable", "modus-sync-knowledge")
    assert result.exit_code == 1 and "写入清单失败" in result.stderr
    assert {path: path.read_bytes() for path in targets} == before
