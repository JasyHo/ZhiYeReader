# 纸页阅读器协作规则

- 开始修改前读取 `docs/RELEASE_WORKFLOW.md`，核对 Git 状态、当前版本和未提交改动。
- 日常改动使用 `feat/*`、`fix/*`、`docs/*` 或 `chore/*` 分支，通过 PR 合入 `main`。合并前通过 `Windows validation`。
- 不提交书库、小说正文、用户备份、凭据、node_modules、dist、release 或测试临时文件。
- 每次修改运行相应检查。源码推送前运行 `npm run check`；界面或桌面流程变更另运行 `npm run test:desktop`。
- 正式发布遵循版本号、CHANGELOG、测试、升级兼容、标签、发布包校验的完整流程。已发布的标签和安装包不得覆盖。
- `archive/v1.0.0` 至 `archive/v1.2.0` 是历史二进制归档；其标签不代表旧版本完整源码。不得声称能从这些标签重建旧版。
- 回滚共享代码用 `git revert` 和 PR；禁止强推 main、移动已发布标签或用 reset 改写共享历史。
- 应用升级或降级前先备份书库；不得用旧版本直接试开用户唯一一份新版本书库。
