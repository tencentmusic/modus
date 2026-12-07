<!--
CLI 更新与项目资产更新拥有不同所有者，维护示例时保留两种作用域。
-->

# 更新 Modus

仅当用户明确要求更新 Modus CLI 或当前项目的框架资产时读取本页。

## 更新流程

确认当前项目及安装包的管理工具，先执行 `modus update --dry-run --json` 查看具体变更，再按用户授权执行 `modus update --yes`。仅更新当前项目使用 `--project`，仅更新 CLI 使用 `--person`。依照宿主权限要求处理包管理工具写入。

## 所有权边界

只处理当前产品安装。保留 `modus/knowledge` 和人工修改；没有安装清单时不根据目录名接管文件，也不扫描或清理其他包、插件、旧目录或其他项目。

从旧布局升级时，全量创作细则从 `using-modus/references/authoring/` 移至 `modus-init/references/authoring/`，其中的 `incremental.md` 单独移至 `modus-update-knowledge/references/incremental.md`。手工指引或未完成的执行卡仍引用旧模板时，从新入口找到同一细则，沿用原卡的范围与进度。更新会报告并保留用户编辑过的旧文件。

## 完成检查

检查 `modus --version` 和 `modus status --json`，按更新预览核对所选平台的受管技能。遇到权限或文件冲突时报告具体路径与原因，保留用户改动。框架资产重投影使用 CLI init/update，不触发知识重新初始化。
