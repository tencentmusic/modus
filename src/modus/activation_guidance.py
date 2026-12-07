"""各平台共享的激活与交付检查规则。

规则不依赖平台实现，各平台常驻指引引用同一份文本，避免行为随宿主漂移。
"""

from typing import Final

MODUS_ENTRY_HINT: Final = (
    "按任务选择 Skill 时，查看项目 `.modus/skills/<Skill 名>/` 下的调用设置。"
    "自调用要求 `SKILL.md` 头部为 `disable-model-invocation: false`，"
    "`agents/openai.yaml` 的 `policy` 下为 `allow_implicit_invocation: true`，且当前宿主允许调用。"
    "工作流确需使用自调用未开启的 Skill 时，用户本轮已点名或授权即可继续，否则说明用途和范围，询问一次。"
    "同意后在本轮使用，拒绝则跳过该 Skill 并继续原任务。"
    "任务需要项目业务知识、工程规范或实现依据时，按上述设置选用 using-modus。"
    "展开源码调查前查阅相关知识正文，本轮已读且适用的条目可复用。技能或知识不可用时沿当前源码和用户材料继续。"
    "与项目无关或仅凭给定材料即可完成的任务跳过 Modus 目录与检索。"
    "项目没有知识正文时，代码改动验收后直接交付。已有正文时按本轮实际差异核对知识影响，"
    "受影响或影响尚未查清时按调用设置选用 modus-sync-knowledge。"
    "面向用户的说明与新创作的知识默认使用简体中文，用户指定其他语言时按其要求。"
)

__all__ = ["MODUS_ENTRY_HINT"]
