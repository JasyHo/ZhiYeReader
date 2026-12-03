# 推送、更新和回滚规范

适用仓库：[JasyHo/ZhiYeReader](https://github.com/JasyHo/ZhiYeReader)。适用平台：Windows x64。命令在项目根目录的 PowerShell 中执行。

## 1. 版本与保存位置

| 内容 | 保存方式 | 用途 |
| --- | --- | --- |
| 当前源码 | `main`，具体版本见 `package.json` | 后续开发和重建；正式发布状态以 Releases 为准 |
| 1.0.0、1.1.0、1.2.0 原发布程序 | Releases 的 `archive/vX.Y.Z` | 下载旧版完整 ZIP |
| 今后的正式源码版本 | `vX.Y.Z` 标签和对应 Release | 从同一提交重建、定位问题 |
| 用户书库、小说和备份 | 用户自己保存，禁止提交 | 升降级前的数据保护 |

历史包没有完整的前端源码快照。`archive/*` 标签指向首次归档提交，不代表旧版源码。使用这些 Release 下的 `ZhiYeReader-X.Y.Z-win32-x64.zip`，不要把 GitHub 自动生成的 Source code ZIP 当成旧版程序。每个程序 ZIP 附带 SHA-256 和 manifest.json，版本清单见 `docs/releases/index.json`。

版本采用 `主版本.次版本.修订号`：不兼容变更增加主版本，新增功能增加次版本，仅修错增加修订号。已发布版本号、标签和附件永久保留；发现问题发布新修订版。

## 2. 一次性设置

本项目实测环境为 Node.js 26。克隆后执行：

```powershell
git clone https://github.com/JasyHo/ZhiYeReader.git
Set-Location ZhiYeReader
npm.cmd ci
npx.cmd --no-install install-electron
npm.cmd run hooks:install
```

Git 凭据由 Git Credential Manager 保存，不写进项目。GitHub CLI（`gh`）只用于下面的 PR 和手动管理示例，也可以在 GitHub 网页完成这些操作。工作流在 GitHub 托管的 Windows 运行器中执行。

本地钩子会在推送前检查核心测试、类型和构建，并拦截 main 非快进推送及标签覆盖。钩子需要每个克隆单独安装，不能代替 GitHub 保护规则。不要用 `--no-verify` 绕过检查。

## 3. 日常开发与推送

### 每项修改都建立本地存档

每完成一项明确的修改并通过相关测试或检查，立即提交到本地 Git，无需逐次询问，也不等到上传 GitHub 时再提交。一个功能较大时，按可独立验收的小项分开提交。保存文件只是写入硬盘；`git add` 是准备提交；`git commit` 才建立本地存档；`git push` 才上传到 GitHub。Git 没有标准的 `git save` 命令。

开始前用 `git status --short --branch` 核对分支和未提交改动。已在该任务的开发分支时继续使用；只有工作区干净、准备开始新任务时，才按下例切回 main、拉取并新建分支。保留其他任务和他人的改动，不能为切换分支丢弃或顺手提交这些内容。

每项修改依次执行：

| 步骤 | 操作 | 目的 |
| --- | --- | --- |
| 1 | `git status --short --branch` | 核对当前分支、修改和新增文件 |
| 2 | 修改文件，执行 `git diff` | 审查已跟踪文件的逐行变化；新增文件另行打开审查 |
| 3 | 运行本项相关测试或检查 | 验证修改结果；失败则先排查、修复和重测 |
| 4 | `git add <本项文件>` | 只选择本项已经验收的内容；同一文件混有其他任务时用 `git add -p` 选择差异块 |
| 5 | `git diff --cached`、`git diff --cached --check` | 确认暂存内容、排除误提交并检查差异格式 |
| 6 | `git commit -m "类型: 具体变化"` | 立即建立一个清楚的本地存档 |
| 7 | `git log -3 --oneline`、`git status --short --branch` | 确认提交号以及仍未提交的内容 |

源码修改按影响范围选择核心、构建、桌面或书源测试；推送源码前仍须执行 `npm.cmd run check`。仅修改文档时，检查内容一致性、文档链接与差异格式即可。任务未完成、检查失败或受外部条件阻碍时，如实说明原因，不能把尚未验收的内容当作已完成提交。测试代码也与对应修复一起审查和提交。

例如本项目的提交 `1a9e8a2`，在书源测试和升级检查通过后，只提交了 `tests/online-sources.cjs`、`tests/upgrade.cjs` 和验收说明，记录为“ci: 等待书源异步启停并重试临时书库清理”。以后每一项完成的修改都按同样方式留下本地记录。

### 维护核验清单与 Release 说明

每完成一项独立修改，在本项检查结束后、暂存前，将记录追加到 `TESTING.md` 对应版本下。按清单顶部的模板填写，时间采用北京时间并写明日期、时分。版本号相同的多次修改分条记录，试用包另写完整构建标识。已有功能提交或 PR 时可直接引用；与代码一起提交的记录可通过该条目的 Git 历史定位。

发布前按上一公开版本到本次目标提交的范围逐条核对清单，把本包已包含且通过核验的新增功能、行为变化和问题修复汇总到 `CHANGELOG.md` 对应版本。逐条检查描述能否由清单支持。未测或失败项如实保留在核验清单；影响用户的限制在发布说明里单独注明。仅修改文档时记录实际完成的文档检查。

正式发布工作流读取本版 CHANGELOG 正文，写入 GitHub Release 并链接标签对应的核验清单。手动发布试用版时也应把同样的逐项说明写进 Release 正文，并链接覆盖该试用构建的固定提交版核验清单。上传后回读页面，核对版本、正文、附件和校验值。

### 按需推送、合并和发布

完成本地提交后，推送 GitHub、合并 PR 和正式发布分别按用户要求和既定流程执行。本地已经 commit 不等于已经上传或发布；每次反馈应说明改动、检查结果、本地提交号、是否推送和是否发布。

下例展示从干净工作区开始一个新任务，到提交、推送和创建 PR 的完整过程：

```powershell
git status
git switch main
git pull --ff-only origin main
git switch -c fix/reading-position
# 修改代码，随后检查差异。
npm.cmd run check
# 涉及界面或桌面流程时，还要执行：
npm.cmd run test:desktop
git diff
git add <本次修改的文件>
git diff --cached
git diff --cached --check
git commit -m "fix: 修复阅读位置恢复"
git log -3 --oneline
git status --short --branch
git push -u origin fix/reading-position
gh pr create --base main --fill
```

`<本次修改的文件>` 要替换为实际路径。分支用 `feat/`、`fix/`、`docs/` 或 `chore/`；提交用相同前缀描述具体变化。一次提交只处理一个清楚的问题。

PR 的 `Windows validation` 通过后 Squash 合并。单人维护可以自行合并，不强制另一个人批准。合并后在干净工作区切回 main 并 `git pull --ff-only`。有未提交改动时先保存到自己的分支，不使用 `reset --hard` 或强推处理。

禁止提交 `node_modules/`、`dist/`、`release/`、`test-results/`、数据库、小说、用户备份、令牌和私钥。检查脚本能识别常见凭据格式，提交前仍要人工查看暂存差异。真实书源联网测试单独执行，不作为日常 CI 的网络依赖。

## 4. 更新已安装的阅读器

1. 打开现用版本，在设置页导出书库备份；记下当前版本和数据目录，然后退出所有阅读器窗口。
2. 从 [Releases](https://github.com/JasyHo/ZhiYeReader/releases) 下载目标版本 ZIP、同名 `.sha256` 和 `manifest.json`。不要只下载 EXE。
3. 用下列命令核对 ZIP 哈希，应与 `.sha256` 文件第一列一致：

   ```powershell
   Get-FileHash .\ZhiYeReader-1.2.0-win32-x64.zip -Algorithm SHA256
   Get-Content .\ZhiYeReader-1.2.0-win32-x64.zip.sha256
   ```

4. 解压到一个新的、带版本号的文件夹。保留原程序文件夹和升级前备份，不混合覆盖 DLL 和资源文件。
5. 启动新目录中的 `ZhiYeReader.exe`。核对书架、继续阅读、书签和排版；通过后日常使用新版本。

本项目目前没有自动下载安装更新。书库使用独立的用户数据目录，替换程序不等于备份数据。首次上线前已有旧版升级验收记录；今后每次正式发布仍须跑实际程序升级测试。

## 5. 正式发布

先通过 PR 更新 `package.json`、`package-lock.json`、`CHANGELOG.md` 和相应验收说明。在 CHANGELOG 为该版本写明日期，例如 `## 1.3.0（2026-12-03）`，移除“未发布”。调整版本可执行 `npm.cmd version 1.3.1 --no-git-tag-version`，再检查两个文件的差异。

版本 PR 合入后，在干净的 main 执行（下列版本号仅为示例；1.3.0 目前未发布）：

```powershell
git switch main
git pull --ff-only origin main
npm.cmd run check
npm.cmd run test:desktop
git tag -a v1.3.0 -m "发布 1.3.0：说明主要变化"
git push origin v1.3.0
```

`Release Windows` 工作流会检查标签与版本、CHANGELOG 和 main 历史，重新运行核心测试、构建及桌面测试，再打包、启动实际 EXE，并从上一稳定版程序建立临时书库做升级测试。通过后生成带版本的 ZIP、SHA-256、manifest.json，创建草稿 Release 并上传附件，上传全部成功后才正式发布。版本清单以 Releases 为后续发布事实来源；`docs/releases/index.json` 仅记录本次导入的三个旧版。

发布在全仓库串行执行，新版本必须大于当前稳定版；发布前再次检查稳定版没有变化，避免旧任务把 latest 改回旧版。生成的原始附件另存为 Actions 的 `release-bundle-vX.Y.Z-attempt-N`，N 是该运行的尝试次数，保留 30 天，重跑也不覆盖旧 bundle。

发布失败时保留日志和原标签。修代码需发新修订版本。仅基础设施临时失败、代码未变且尚未创建草稿时，可以在 Actions 页面重跑。若已经留下草稿，工作流会早停，按下面步骤恢复，不能重建另一份包覆盖原附件：

1. 从失败运行下载原始 bundle（替换运行编号和版本）：

   ```powershell
   gh run download <失败运行编号> -n release-bundle-v1.3.0-attempt-1 --dir release/recovery/1.3.0
   ```

2. 选择实际留下草稿的那次 attempt。读取 bundle 的 `manifest.json`，确认版本、ZIP 的 SHA-256 和同名 `.sha256` 一致。核对失败运行的核心、桌面、发布程序与升级测试均已通过，且其源码提交就是该标签。
3. 查询草稿附件，使用 `Get-FileHash` 计算 bundle 中三个文件的 SHA-256，与远端每个已有附件的 `digest`（去掉 `sha256:` 前缀）及字节数逐一比对：

   ```powershell
   gh api repos/JasyHo/ZhiYeReader/releases/tags/v1.3.0 --jq '.assets[] | {name,size,digest}'
   Get-ChildItem release/recovery/1.3.0 -File | Get-FileHash -Algorithm SHA256
   ```

4. 只上传缺失的文件，例如：`gh release upload v1.3.0 release/recovery/1.3.0/manifest.json`。不使用 `--clobber`。遇到已有附件与原 bundle 不一致，停止恢复，保留证据并排查。
5. 再次核对远端三个附件全部齐全、digest 和字节数吻合，且 latest 仍是本次升级测试使用的上一稳定版。确认后执行 `gh release edit v1.3.0 --draft=false --latest`。若已有更新的稳定版，不能将旧版设为 latest。

如果原 bundle 已过期且无法找回，保留草稿和失败记录，使用新的修订号重新发布。发布成功后检查下载页的三个附件及在线 CI 结果，再按第 4 节实际升级。1.3.0 在这些命令中仅作示例，当前仍未发布。

## 6. 回滚

### 使用者退回旧程序

先退出程序，并同时保留“升级前备份”和“当前新数据备份”。旧版不保证能直接读取新版数据结构。

先在独立测试目录启动旧版，验证升级前备份能够恢复：

```powershell
& 'D:\Apps\ZhiYeReader-1.2.0\ZhiYeReader-win32-x64\ZhiYeReader.exe' --user-data-dir='D:\ReaderRollback\profile-1.2.0'
```

路径按实际位置替换，测试目录必须新建且与日常书库不同。在这个旧版窗口恢复升级前备份，核对书籍、进度、书签后再使用它。备份日期之后新增的阅读记录不会自动出现在旧备份中；保留新版本数据供后续处理。不要删除或用旧版覆盖原新版本书库。

### 开发者撤销已经合并的代码

```powershell
git switch main
git pull --ff-only origin main
git switch -c fix/revert-reading-change
git revert <要撤销的提交SHA>
npm.cmd run check
git push -u origin fix/revert-reading-change
gh pr create --base main --fill
```

Squash 合并会得到一个普通提交，直接 revert 对应 SHA。若撤销的是 merge commit，先检查父提交，确认后使用 `git revert -m 1 <SHA>`。冲突时逐个处理并 `git revert --continue`；取消本次撤销用 `git revert --abort`。

撤销后仍通过 PR 和测试，并使用新的修订号发布。代码撤销不会自动恢复数据库；涉及数据迁移时另行提供修复或恢复方案。禁止强推 main、重写共享历史和移动已发布标签。

## 7. GitHub 保护

- main：必须通过 PR 和 `Windows validation`，要求分支同步，禁止强推、删除及合并提交，管理员同样受约束。
- 已发布标签：通过 GitHub 标签规则禁止更新和删除，允许创建新标签。
- 仓库只启用 Squash 合并，合并后自动删除开发分支。
- CI 只有读取源码的权限；Release 工作流单独拥有写入发布内容的权限。

首次导入为建立 main 的一次直接推送，随后启用上述保护。实际启用结果见 `docs/GITHUB_SETUP.md`；只有文档中列为已验证的设置才能视为服务器已执行。

官方参考：[GitHub Releases API](https://docs.github.com/en/rest/releases/releases)、[分支保护](https://docs.github.com/en/rest/branches/branch-protection)、[Node.js CI](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs)。
