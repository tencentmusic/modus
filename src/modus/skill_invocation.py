"""项目 Skill 的两个原生字段及保留原文的编辑。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import yaml
from yaml.nodes import MappingNode, Node, ScalarNode

from .knowledge_reader import BoundKnowledgeReadError, read_bound_regular_text
from .skillmd import load_bounded_yaml
from .surface import CORE_SKILL_SET

SKILL_FILE = "SKILL.md"
POLICY_FILE = "agents/openai.yaml"
_DISABLE_KEY = "disable-model-invocation"
_ALLOW_KEY = "allow_implicit_invocation"
_FRONTMATTER = re.compile(r"\A---\r?\n(.*?)^---(?:\r?\n|$)", re.MULTILINE | re.DOTALL)
_PLAIN_BOOLEAN = re.compile(r"true|false|yes|no|on|off", re.IGNORECASE)


@dataclass(frozen=True)
class Invocation:
    markdown: bool | None
    openai: bool | None

    @property
    def enabled(self) -> bool | None:
        if self.markdown is self.openai:
            return self.markdown
        return None


def _field(data: dict, key: str) -> bool | None:
    if key not in data:
        return None
    value = data[key]
    if not isinstance(value, bool):
        raise ValueError(f"{key} 必须是 YAML 布尔值")
    return value


def _metadata(text: str, *, markdown: bool) -> tuple[str, dict]:
    match = _FRONTMATTER.match(text) if markdown else None
    if markdown and match is None:
        raise ValueError("SKILL.md 缺少有效的 YAML frontmatter")
    source = match[1] if match else text
    try:
        data = load_bounded_yaml(source, reject_duplicates=True)
    except (ValueError, yaml.YAMLError, RecursionError) as exc:
        raise ValueError(f"Skill 元数据 YAML 无效：{exc}") from exc
    if data is None and yaml.compose(source, Loader=yaml.SafeLoader) is None:
        data = {}
    if not isinstance(data, dict):
        raise ValueError("Skill 元数据需要 YAML 映射")
    return source, data


def invocation(markdown: str, policy: str) -> Invocation:
    return Invocation(
        markdown=invocation_value(markdown, markdown=True),
        openai=invocation_value(policy, markdown=False),
    )


def read_skill_text(path: Path) -> str:
    path = path.absolute()
    try:
        return read_bound_regular_text(Path(path.anchor), path, max_bytes=8_000_000)
    except BoundKnowledgeReadError as exc:
        if exc.kind == "missing":
            raise FileNotFoundError(f"设置文件缺失：{path}。请先更新项目安装。") from exc
        raise


def read_invocation(skill_root: Path) -> Invocation:
    return invocation(
        read_skill_text(skill_root / SKILL_FILE), read_skill_text(skill_root / POLICY_FILE)
    )


def invocation_value(text: str, *, markdown: bool) -> bool | None:
    _, data = _metadata(text, markdown=markdown)
    if markdown:
        disabled = _field(data, _DISABLE_KEY)
        return None if disabled is None else not disabled
    policy = data.get("policy", {})
    if not isinstance(policy, dict):
        raise ValueError("policy 必须是 YAML 映射")
    return _field(policy, _ALLOW_KEY)


def invocation_template_kind(template: str) -> bool | None:
    """只识别公开 Skill 的顶层调用元数据，True 表示 Markdown。"""
    parts = template.split("/", 2)
    if len(parts) == 3 and parts[0] == "skills" and parts[1] in CORE_SKILL_SET:
        if parts[2] in {SKILL_FILE, POLICY_FILE}:
            return parts[2] == SKILL_FILE
    return None


def _entry(mapping: MappingNode, name: str) -> tuple[Node, Node] | None:
    return next(
        (
            (key, value)
            for key, value in mapping.value
            if isinstance(key, ScalarNode) and key.value == name
        ),
        None,
    )


def _insert(source: str, mapping: MappingNode, field: str) -> str:
    if mapping.flow_style:
        start = mapping.start_mark.index
        separator = ", " if mapping.value else ""
        return source[: start + 1] + field + separator + source[start + 1 :]
    key = mapping.value[0][0]
    start = key.start_mark.index - key.start_mark.column
    newline = "\r\n" if "\r\n" in source else "\n"
    indent = " " * key.start_mark.column
    return source[:start] + indent + field + newline + source[start:]


def set_invocation(text: str, *, enabled: bool, markdown: bool) -> str:
    """只替换布尔标量或插入缺失字段，保留注释、格式与正文。"""
    source, data = _metadata(text, markdown=markdown)
    key = _DISABLE_KEY if markdown else _ALLOW_KEY
    value = not enabled if markdown else enabled
    literal = "true" if value else "false"
    policy = data if markdown else data.get("policy", {})
    if not isinstance(policy, dict):
        raise ValueError("policy 必须是 YAML 映射")
    if _field(policy, key) is value:
        return text

    mapping = yaml.compose(source, Loader=yaml.SafeLoader)
    if mapping is None:
        newline = "\r\n" if "\r\n" in text else "\n"
        prefix = "" if markdown else f"policy:{newline}  "
        separator = newline if source and not source.endswith("\n") else ""
        edited = source + f"{separator}{prefix}{key}: {literal}{newline}"
    elif not isinstance(mapping, MappingNode):
        raise ValueError("Skill 元数据需要 YAML 映射")
    else:
        policy_entry = None if markdown else _entry(mapping, "policy")
        if not markdown and policy_entry is None:
            if "policy" in data:
                raise ValueError("请将继承的 policy 写为独立字段后重试")
            edited = _insert(source, mapping, f"policy: {{{key}: {literal}}}")
        else:
            if policy_entry is not None:
                policy_key, mapping = policy_entry
                if (
                    not isinstance(mapping, MappingNode)
                    or mapping.start_mark.index < policy_key.end_mark.index
                ):
                    raise ValueError("请将 policy 写为独立映射后重试")
                if re.match(r"[&!]", source[mapping.start_mark.index :]):
                    raise ValueError("请移除 policy 的 YAML 锚点或标签后重试")
            entry = _entry(mapping, key)
            if entry is None:
                edited = _insert(source, mapping, f"{key}: {literal}")
            else:
                field_key, field_value = entry
                start, end = field_value.start_mark.index, field_value.end_mark.index
                if start < field_key.end_mark.index or not _PLAIN_BOOLEAN.fullmatch(
                    source[start:end]
                ):
                    raise ValueError(f"请将 {key} 写为独立的 YAML 布尔值后重试")
                edited = source[:start] + literal + source[end:]

    if markdown:
        offset = text.index("\n") + 1
        edited = text[:offset] + edited + text[offset + len(source) :]

    _, verified = _metadata(edited, markdown=markdown)
    expected = {**policy, key: value}
    if verified != (expected if markdown else {**data, "policy": expected}):
        raise ValueError(f"无法仅修改 {key}")
    return edited
