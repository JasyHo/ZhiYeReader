# GitHub 配置与验收

首次导入日期：2026-12-02。仓库：JasyHo/ZhiYeReader（公开）。

## 1.4.1 发布验证

本次上传包含书源链接导入、网页搜书、连载书源兼容修复、可导入书源样本，以及每项修改验收后立即提交本地 Git 的规范。以独立发布工作区固定源码，保留原开发分支。

本地重新验证 22 项核心测试、生产构建、13 组桌面流程及 5 组模拟书源专项流程。正式发布由 PR 的 Windows validation 和标签触发的 Release Windows 工作流完成；发布程序启动、上一稳定版升级测试、ZIP 和 SHA-256 均由该工作流检查或生成，实际结果见 [Actions](https://github.com/JasyHo/ZhiYeReader/actions) 和 [v1.4.1](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.4.1)。下文保留首次归档时的历史记录。

## 已完成的版本归档

| 版本 | GitHub Release | 附件 |
| --- | --- | --- |
| 1.0.0 | [archive/v1.0.0](https://github.com/JasyHo/ZhiYeReader/releases/tag/archive/v1.0.0) | ZIP、SHA-256、manifest.json |
| 1.1.0 | [archive/v1.1.0](https://github.com/JasyHo/ZhiYeReader/releases/tag/archive/v1.1.0) | ZIP、SHA-256、manifest.json |
| 1.2.0 | [archive/v1.2.0](https://github.com/JasyHo/ZhiYeReader/releases/tag/archive/v1.2.0) | ZIP、SHA-256、manifest.json；作为稳定下载入口 |

三个 ZIP 均通过 CRC 检查、73 个文件的目录完整性核对及原 EXE／app.asar 的哈希核对。上传后又用 GitHub 返回的 digest 和 size 核对全部九个附件，完全一致。

用户明确 1.3 仍在修改，因此不创建 v1.3.0 标签或 Release。main 保存一次开发快照，不能据此认为 1.3 已完成。旧版 archive 标签指向首次导入提交，并非三个版本各自完整的历史源码。

## 本地验证

- 16 项核心测试、类型检查、生产构建通过。
- 13 组既有桌面流程通过，3 组模拟书源专项流程通过。
- CI 首次运行暴露托管 Windows 屏幕较小导致的布局断言问题；桌面测试已改为固定 1320 × 850 视口，后续结果查看 [Actions](https://github.com/JasyHo/ZhiYeReader/actions)。
- 云端书源测试改为等待异步启停状态持久化，避免把 IPC 尚未完成误判为取消勾选失败。升级测试的 Windows 临时文件清理加入有限重试；`--from=1.2.0` 的实际发布程序升级检查通过。
- 本次只做旧版归档，未重新构建或发布 1.3。历史产品功能验收见 TESTING.md；其中的历史记录与本次新执行检查分开理解。
- 正式 vX.Y.Z 发布工作流尚未用正式标签执行；将来首次发布仍须观察完整工作流结果。

## 仓库设置与复现

仓库启用 Squash 合并、合并后删除开发分支，关闭 merge commit、rebase merge、Wiki 和 Projects。Git 凭据通过 Windows 凭据管理器保存，按本仓库路径区分；凭据没有写入 Git。

main 和版本标签的服务器保护配置保存在 `.github/branch-protection.json`、`.github/tag-ruleset.json`。首次推送和 CI 验证完成后启用，当前状态可以在 GitHub 的 [Branches](https://github.com/JasyHo/ZhiYeReader/settings/branches) 与 [Rules](https://github.com/JasyHo/ZhiYeReader/settings/rules) 核对。

拥有仓库管理权限时，可复现 main 保护：

```powershell
gh api --method PUT repos/JasyHo/ZhiYeReader/branches/main/protection --input .github/branch-protection.json
```

标签规则首次创建使用以下命令；先在 Rules 页面或 GET `/repos/JasyHo/ZhiYeReader/rulesets` 查重，已有规则应更新其 ID，不能重复创建：

```powershell
gh api --method POST repos/JasyHo/ZhiYeReader/rulesets --input .github/tag-ruleset.json
```

本地克隆还需执行 `npm.cmd run hooks:install`。本地钩子和服务器保护共同执行 [推送、更新和回滚规范](RELEASE_WORKFLOW.md)。
