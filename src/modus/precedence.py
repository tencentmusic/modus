"""Derived precedence notices for generated host integrations.

The workflow catalog in :mod:`modus.surface` is authoritative.  This module
only renders that policy, ensuring every host receives the same activation and
explicit-invocation semantics.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Final

from .activation_guidance import MODUS_ENTRY_HINT
from .surface import AUTOMATIC_SKILLS, EXPLICIT_SKILLS, INTENT_ROUTED_SKILLS


def _skill_names(names: Iterable[str]) -> str:
    return ", ".join(f"`{name}`" for name in names)


MODUS_PRECEDENCE_NOTICE: Final = "\n".join(
    [
        "### Modus 项目知识",
        "",
        MODUS_ENTRY_HINT,
        "",
        f"默认自动能力：{_skill_names(AUTOMATIC_SKILLS)}。"
        f"局部知识维护和项目 Skill 设置按用户意图选择相应工作流：{_skill_names(INTENT_ROUTED_SKILLS)}。"
        f"显式工作流：{_skill_names(EXPLICIT_SKILLS)}。"
        "其他工作流在用户提出相应需求后，按该需求的范围运行。",
        "需要核对工程验收或拟定提交信息时，读取项目根目录的 `.modus/references/engineering-workflow.md`。"
        "用户明确要求更新 Modus 时，读取 `.modus/references/framework-update.md`。",
    ]
)
MODUS_SKILL_GATE_NOTICE: Final = MODUS_PRECEDENCE_NOTICE
USER_INVOKED_WORKFLOWS_SENTENCE: Final = (
    f"由用户调用的 Modus 工作流：{_skill_names(EXPLICIT_SKILLS)}"
)

_INVOCATION_PREFIX = "当前项目允许自调用的 Skill："


def invocation_index_line(enabled: Iterable[str]) -> str:
    return f"{_INVOCATION_PREFIX}{_skill_names(enabled) or '无'}。"


def refresh_invocation_index(block: str, enabled: Iterable[str]) -> str:
    """只更新受管区块的设置摘要，旧安装可能还没有这一行。"""
    line = invocation_index_line(enabled)
    pattern = rf"(?m)^{re.escape(_INVOCATION_PREFIX)}[^\r\n]*"
    if re.search(pattern, block):
        return re.sub(pattern, lambda _: line, block)
    newline = "\r\n" if "\r\n" in block else "\n"
    content, end_marker = block.rsplit(newline, 1)
    return newline.join((content, "", line, end_marker))


__all__ = [
    "MODUS_PRECEDENCE_NOTICE",
    "MODUS_SKILL_GATE_NOTICE",
    "USER_INVOKED_WORKFLOWS_SENTENCE",
]
