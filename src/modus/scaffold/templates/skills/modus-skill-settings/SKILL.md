---
name: modus-skill-settings
description: 查看、打开或关闭当前项目的 Modus Skill 自调用。用户询问某个 Skill 会不会自动触发，或提出“关闭知识同步自调用”等设置请求时使用。
disable-model-invocation: false
---

# 管理项目 Skill 自调用

定位当前安装的 Modus 项目根，即包含 `.modus/manifest.json` 的目录。从当前目录向上查找最近的安装。用户指定项目时使用该项目，范围有歧义时先问清。

用 `modus -C "<项目根>" skill-settings show` 列出已安装 Skill 的设置。查询单项时附上正式名称，例如 `skill-settings show modus-sync-knowledge`。用户说“知识同步”等简称时，从列表匹配正式名称。同名或意图不清时先确认目标和动作。只询问当前设置时只查询。

用户明确要求打开或关闭时，分别运行 `modus -C "<项目根>" skill-settings enable <正式名称>` 或 `modus -C "<项目根>" skill-settings disable <正式名称>`。命令以项目 `.modus/skills/<正式名称>/` 下的两个原生字段为准，并同步已安装宿主和索引。关闭自调用后，适用的点名入口仍可使用。若用户只授权本次使用某个 Skill，沿用本次授权，无需切换项目设置。

报告项目、Skill 正式名称和实际生效的状态。字段缺失、不一致或同步失败时，说明命令报告的问题。明确的开启或关闭请求可用于修正两个不同值。若命令不可用或提示安装不完整，先报告阻塞，等待用户决定是否更新项目安装。
