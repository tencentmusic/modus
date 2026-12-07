---
name: modus-desktop
description: 理解、开发或排查 Modus Manager 桌面应用，包括 modus dashboard 启动、项目知识浏览、技能管理和 Apple Silicon 打包。适用于 Modus 仓库的 integrations/desktop。
---

# Modus 桌面工程

在 Modus 的 Git 仓库根目录定位源码。桌面应用与 Python CLI 同仓维护，前端和 Rust 后端位于 `integrations/desktop/`。从下面与任务对应的入口追踪当前实现。

| 任务 | 入口 |
| --- | --- |
| CLI 找不到应用、首次安装或打开失败 | [desktop.py](../../src/modus/cli_commands/desktop.py) 的 `launch` 和 `_install_bundled_app` |
| 项目知识目录扫描、筛选和 Markdown 预览 | 桌面前端的 `src/views/ModusKnowledge.tsx` → `src/lib/tauri.ts` → 后端 `src-tauri/src/commands/knowledge.rs`。命令在 `src-tauri/src/lib.rs` 注册 |
| 技能安装、同步或项目工作区 | 从桌面 `src/App.tsx` 找路由，经 `src/lib/tauri.ts` 核对 IPC，在 `src-tauri/src/commands/` 和 `src-tauri/src/core/` 定位实现 |
| 原生构建、签名与分发 | [构建说明](../../scripts/README.md#macos-桌面发行包)、[构建脚本](../../scripts/build-macos-wheel.sh)、[wheel 构建钩子](../../hatch_build.py) |

## 关键行为

- `modus dashboard` 在 macOS 上优先尝试 `~/Applications/modus-manager.app`，再尝试 `/Applications/modus-manager.app`。两者都不可用时，CLI 从已安装 wheel 的 `modus/_bundled/modus-manager.zip` 解包，验签后安装到用户的 Applications 目录。已有可用应用会被复用，重装 CLI 不会自动替换它。排查「改了源码但界面没变化」时，先确认实际启动的应用路径和版本。
- 知识页首次使用由用户选扫描目录。成功扫描后在桌面数据库保存根路径、文档元数据、告警和扫描时间，重开时直接恢复。刷新失败时继续显示上次索引。Rust 在所选范围内查找 `modus/knowledge/` 下的 Markdown。知识页扫描跳过 `evaluation`、`evaluations`、`fixtures`、隐藏目录和构建产物，且不跟随符号链接。打开正文时重新校验规范路径与根目录的包含关系。扫描和预览只读项目文件。遇到缺项时核对 `warnings`、所选目录和文档是否位于被跳过的目录。
- 桌面安装包的目标是 Apple Silicon，构建脚本产出 `.app` 和 `macosx_11_0_arm64` wheel。通用 Python wheel 和 Python 源码发行包只提供 CLI 运行时。排查安装问题时，核对安装的 wheel 标签与归档内的桌面资源。从源码构建桌面应用需要包含 `integrations/desktop/` 的源码树。

## 按变更验收

- 改知识页时，在 `integrations/desktop/` 运行 `npm test -- src/views/ModusKnowledge.test.tsx`，核对新用户选目录、重开恢复索引、扫描失败保留上次结果和预览响应。改扫描与读取时，运行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib commands::knowledge::tests`，核对扫描边界和读取限制。
- 改启动与打包时，从仓库根目录按[构建说明](../../scripts/README.md#macos-桌面发行包)生成桌面 wheel。验证归档内容，在隔离的工具环境验证首次解包和再次打开，区分真实安装分支与复用本机已有应用的分支。报告中分别写清构建、启动、签名公证和发布各自的验证结果。
