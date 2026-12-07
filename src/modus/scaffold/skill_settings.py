"""查询或切换当前项目的 Skill 设置，保留每个受管文件的其他内容。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from ..atomic_writes import atomic_write_text
from ..manifest import ManagedFile, Manifest, hash_text, serialized_install
from ..paths import ModusPaths
from ..platforms import get_adapters
from ..platforms.sections import section_block_in
from ..precedence import refresh_invocation_index
from ..skill_invocation import (
    POLICY_FILE,
    SKILL_FILE,
    Invocation,
    invocation_template_kind,
    invocation_value,
    read_invocation,
    read_skill_text,
    set_invocation,
)
from ..surface import CORE_SKILL_SET, CORE_SKILLS, MODEL_INVOCABLE_SKILLS

Action = Literal["show", "enable", "disable"]


def _project_skills(paths: ModusPaths, manifest: Manifest) -> list[str]:
    managed = {(entry.path, entry.template) for entry in manifest.files}
    return [
        name
        for name in CORE_SKILLS
        if (paths.relative(paths.skills_dir / name / SKILL_FILE), f"skills/{name}/{SKILL_FILE}")
        in managed
    ]


def _read_invocation(paths: ModusPaths, name: str) -> Invocation:
    try:
        return read_invocation(paths.skills_dir / name)
    except (OSError, ValueError) as exc:
        raise ValueError(f"{name} 的项目设置不可读：{exc}") from exc


def project_invocation_overrides(
    paths: ModusPaths, manifest: Manifest, *, replacing: str | None = None
) -> dict[str, bool]:
    """项目双字段优先。缺失时用清单内剩余证据恢复，冲突在写入前报告。"""
    settings = {}
    skill_roots = [
        paths.skills_dir,
        *(paths.root / adapter.layout.skills_root for adapter in get_adapters(manifest.platforms)),
    ]
    for name in _project_skills(paths, manifest):
        if name == replacing:
            continue
        values = set()
        has_policy = False
        for root in skill_roots:
            field_count = 0
            for rel in (SKILL_FILE, POLICY_FILE):
                target = root / name / rel
                entry = manifest.managed_file(paths.relative(target))
                if entry is None or entry.template != f"skills/{name}/{rel}":
                    continue
                markdown = rel == SKILL_FILE
                has_policy |= not markdown
                try:
                    content = read_skill_text(target)
                    # 历史安装可有尚未声明权限的入口，手改正文继续由清单保护。
                    if markdown and not content.startswith(("---\n", "---\r\n")):
                        continue
                    value = invocation_value(content, markdown=markdown)
                except FileNotFoundError:
                    continue
                except ValueError as exc:
                    raise ValueError(f"{name} 的设置不可读：{target}：{exc}") from exc
                if value is not None:
                    field_count += 1
                    values.add(value)
            if root == paths.skills_dir and field_count == 2:
                break
        if has_policy and not values:
            raise ValueError(f"{name} 的自调用设置缺失，无法从项目或宿主恢复。")
        if len(values) > 1:
            raise ValueError(f"{name} 的自调用设置冲突，请核对项目与宿主字段后重试。")
        if values:
            settings[name] = values.pop()
    return settings


@dataclass(frozen=True)
class _Edit:
    path: Path
    before: str
    after: str

    def apply(self) -> None:
        if read_skill_text(self.path) != self.before:
            raise ValueError(f"文件已变化，请重新查询后重试：{self.path}")
        atomic_write_text(self.path, self.after, preserve_mode=True)


def _index_edit(path: Path, marker: str, enabled: list[str]) -> tuple[_Edit, str, str]:
    before = read_skill_text(path)
    old_block = section_block_in(before, marker, source=path)
    if old_block is None:
        raise ValueError(f"宿主索引缺少唯一的 Modus 区段：{path}")
    new_block = refresh_invocation_index(old_block, enabled)
    return _Edit(path, before, before.replace(old_block, new_block, 1)), old_block, new_block


def _publish(
    paths: ModusPaths, manifest: Manifest, edits: list[_Edit], *, manifest_changed: bool
) -> None:
    written: list[_Edit] = []
    try:
        for edit in edits:
            edit.apply()
            written.append(edit)
        if manifest_changed:
            manifest.write(paths)
    except (OSError, ValueError) as exc:
        pending = []
        for edit in reversed(written):
            try:
                _Edit(edit.path, edit.after, edit.before).apply()
            except (OSError, ValueError):
                pending.append(edit.path.relative_to(paths.root).as_posix())
        if pending:
            raise ValueError(f"{exc}。请重新检查未恢复的文件：{', '.join(pending)}") from exc
        raise


@serialized_install
def run_skill_settings(root: str | Path, action: Action, name: str | None = None) -> dict:
    paths = ModusPaths.for_root(root)
    if not paths.manifest_path.is_file():
        raise ValueError("当前目录没有 Modus 项目安装清单。请从项目根运行。")
    manifest = Manifest.read(paths)
    installed = _project_skills(paths, manifest)
    if name is not None and name not in installed:
        raise ValueError(f"当前项目未安装公开 Skill：{name}。请使用 show 查看已安装的正式名称。")
    if action == "show":
        selected = installed if name is None else [name]
        reported: dict[str, dict[str, bool | str | None]] = {}
        for item in selected:
            try:
                state = _read_invocation(paths, item)
                reported[item] = {
                    "enabled": state.enabled,
                    "disableModelInvocation": None
                    if state.markdown is None
                    else not state.markdown,
                    "allowImplicitInvocation": state.openai,
                }
            except ValueError as exc:
                reported[item] = {"enabled": None, "error": str(exc)}
        return {"project": str(paths.root), "skills": reported}
    if action not in ("enable", "disable") or name not in CORE_SKILL_SET:
        raise ValueError("切换时请指定 enable 或 disable 以及一个已安装的正式 Skill 名称。")

    enabled = action == "enable"
    settings = project_invocation_overrides(paths, manifest, replacing=name)
    settings[name] = enabled
    active = [item for item in installed if settings.get(item)]
    edits = []
    manifest_changed = False
    templates = {f"skills/{name}/{relative}" for relative in (SKILL_FILE, POLICY_FILE)}
    files = [entry for entry in manifest.files if entry.template in templates]
    adapters = get_adapters(manifest.platforms)
    roots = [paths.skills_dir, *(paths.root / adapter.layout.skills_root for adapter in adapters)]
    expected = {
        (paths.relative(root / name / rel), f"skills/{name}/{rel}")
        for root in roots
        for rel in (SKILL_FILE, POLICY_FILE)
    }
    if {(entry.path, entry.template) for entry in files} != expected:
        raise ValueError(f"Skill 投影未完整纳入安装清单：{name}。请先更新项目安装。")
    for entry in files:
        target = paths.root / entry.path
        before = read_skill_text(target)
        after = set_invocation(
            before, enabled=enabled, markdown=entry.template.endswith("/SKILL.md")
        )
        if before != after:
            edits.append(_Edit(target, before, after))
            # 只推进未手改文件的基线，升级仍能识别并保留手改正文。
            if entry.sha256 == hash_text(before):
                manifest.add_file(entry.path, after, entry.template)
                manifest_changed = True

    indexes = {(a.layout.instructions.path, a.layout.instructions.marker) for a in adapters}
    sections = [s for s in manifest.sections if (s.path, s.marker) in indexes]
    if len(sections) != len(indexes):
        raise ValueError("宿主索引未完整纳入安装清单。请先更新项目安装。")
    for section in sections:
        edit, old_block, new_block = _index_edit(paths.root / section.path, section.marker, active)
        if edit.before != edit.after:
            edits.append(edit)
            if section.sha256 == hash_text(old_block.replace("\r\n", "\n")):
                manifest.add_section(section.path, section.marker, new_block.replace("\r\n", "\n"))
                manifest_changed = True

    _publish(paths, manifest, edits, manifest_changed=manifest_changed)
    return {
        "project": str(paths.root),
        "skill": name,
        "enabled": enabled,
        "updatedFiles": [edit.path.relative_to(paths.root).as_posix() for edit in edits],
    }


def merge_edited_invocation(
    target: Path,
    desired: str,
    entry: ManagedFile,
    baseline: str,
) -> Literal["replaceable", "skipped", "invocation-applied"]:
    """只有开关变化可按模板升级，同时手改正文时只同步项目覆盖的字段。"""
    markdown = invocation_template_kind(entry.template)
    if markdown is None:
        return "skipped"
    try:
        before = read_skill_text(target)
        enabled = invocation_value(desired, markdown=markdown)
        if enabled is None:
            return "skipped"
        if invocation_value(before, markdown=markdown) is enabled:
            previous = set_invocation(before, enabled=not enabled, markdown=markdown)
            return "replaceable" if hash_text(previous) == baseline else "skipped"
        name = entry.template.split("/")[1]
        # 项目沿用默认值时，保留宿主副本单独设置的调用权限。
        if entry.path.startswith(".modus/skills/") or enabled == (name in MODEL_INVOCABLE_SKILLS):
            return "skipped"
        after = set_invocation(before, enabled=enabled, markdown=markdown)
    except (OSError, ValueError):
        return "skipped"
    _Edit(target, before, after).apply()
    return "invocation-applied"
