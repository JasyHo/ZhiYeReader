# 纸页阅读器

Windows x64 桌面小说阅读器。从 [GitHub Releases](https://github.com/JasyHo/ZhiYeReader/releases) 下载带版本号的 Windows ZIP，解压后打开 `ZhiYeReader-win32-x64\ZhiYeReader.exe`。需要把程序带到另一台电脑时，复制整个文件夹。

## 下载版本

**[下载 1.8.1 正式版（Windows x64 ZIP）](https://github.com/JasyHo/ZhiYeReader/releases/download/v1.8.1/ZhiYeReader-1.8.1-win32-x64.zip)** · [更新说明](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.8.1) · [SHA-256 校验文件](https://github.com/JasyHo/ZhiYeReader/releases/download/v1.8.1/ZhiYeReader-1.8.1-win32-x64.zip.sha256)

升级前请在设置中导出书库备份并退出旧版。将 ZIP 解压到新目录，再打开其中的 `ZhiYeReader.exe`。1.8.1 首次打开已有书库前也会创建自动备份。

1.8.1 重点优化阅读滚轮换章与听书操控体验：修复章末鼠标滚轮进入下一章在滚动／逐屏及高 DPI 下的触发问题；听书新增整章朗读时间进度条、±15 秒快进快退、后台预合成整章音频缓存（回跳零等待）与听书模式下单击正文段落直接跳读，并完善后台听书进度同步、清理与离线回退细节。

历史版本仍可从 [1.8.0 正式版](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.8.0)、[1.7.0 正式版](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.7.0)、[1.6.2 正式版](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.6.2)、[1.6.1 正式版](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.6.1)、[1.6.1 本地试用包归档](https://github.com/JasyHo/ZhiYeReader/releases/tag/archive/v1.6.1-local-ed4a8c3)、[1.6.0 本地试用包归档](https://github.com/JasyHo/ZhiYeReader/releases/tag/archive/v1.6.0-local-bba46b6)、[1.5.0 搜书试用版](https://github.com/JasyHo/ZhiYeReader/releases/tag/1.5.0-search-trial-86abfd1)、[1.4.1 正式版](https://github.com/JasyHo/ZhiYeReader/releases/tag/v1.4.1)和[旧版程序归档](docs/releases/index.json)下载。

[推送、更新和回滚规范](docs/RELEASE_WORKFLOW.md) · [版本清单](docs/releases/index.json) · [更新记录](CHANGELOG.md) · [GitHub 配置与验收](docs/GITHUB_SETUP.md)

## 开始阅读

1. 选「导入图书」，选择或拖入 TXT／EPUB，也可以整目录导入该文件夹内的图书。切换到「小说链接」可粘贴作品目录。
2. 网页导入会显示目录和样章。选择需要离线保存的范围，再选「加入书架」。
3. 打开书架中的作品，点「开始阅读」。右上角的阅读设置可调排版、背景、阅读模式和自动滚动速度。阅读时按 A 启动或暂停滚动。
4. 软件会记录章节和段落。书架上的「继续阅读」会回到上次位置。打开不同的书会保留多个阅读标签，可以点标签或按 Ctrl+Tab 切换。
5. 在目录筛选已读或未读，也可以跳到第一章未读。通过「下一章」继续读时会标记当前章，章节底部和目录内可以手动调整。阅读设置里的「文字显示」支持原文、简体和繁体。

随软件附带原创短篇《雨停之前》。速读谷导入集成支持作品页、章节页和 TXT 下载页链接。对其他网站，可以尝试具有明确静态目录和正文结构的作品页。只有实际下载完成的章节才能离线打开。

## 在线搜书与书源管理

项目的 [书源试用目录](book-sources/README.md) 收录了社区快照和可以直接导入的连载验收规则。

1. 打开左侧「在线搜书」，输入书名或作者。可同时查询启用的书源，也可只查一个来源。
2. 点结果中的作品预览目录和样章。「开始阅读」打开详情，试读时无需加入书架。「加入书架」可同时下载选中的章节。详情里的「移出书架」会保留进度、书签和离线内容。
3. 在「书源管理」可以添加或编辑规则、导入 JSON 文件、粘贴 JSON 或点击「链接导入」。链接支持 JSON 直链、GitHub 文件页和「阅读」一键导入链接，单次最多 32 MB。可以按名称、网址或分组筛选。匹配超过 50 条时，新书源默认停用。
4. 「测试」可用已知书名或作者验证搜索、目录和首章。使用目录链接的书源会用样例链接检查目录和正文。停用书源后，已下载章节仍可阅读。

5. 点击「搜索网页」可通过必应查找公开小说目录，零书源时也可用。打开结果后，成功识别的作品可以加入书架并缓存选定章节。出现「保存为书源」时，可把验证过的规则加入书源管理。识别并验证了站内搜书的来源会参与按书名或作者搜索，其余生成书源可复用目录链接。

书源兼容「阅读 3.0」常见文字书字段 `searchUrl`、`ruleSearch`、`ruleBookInfo`、`ruleToc`、`ruleContent`。支持 CSS、常见旧式选择器、XPath、无脚本 JSONPath、基础文本替换、GET／POST 模板及部分分页规则。依赖 JavaScript、WebView、登录或 Android 专用变量的规则可能显示不兼容或测试失败。导入和导出会保留原有的扩展字段，可回到原软件调整。

## 功能

- 书架支持搜索、排序、封面或列表视图、置顶和阅读状态。在「管理书单」创建分组，在作品页为一本书选择一个或多个书单。
- 目录支持搜索、顺序切换、下载单章、整本和增量更新。发现页可浏览速读谷最近更新和完本列表。
- 阅读器支持书内搜索、书签与笔记、逐屏翻页、全屏和 Windows 系统语音朗读。朗读需要本机可用的中文语音。
- 在作品详情的「更换书源」搜索同书候选，也可手动添加。换源时按唯一章节标题匹配，保留已经保存的正文和进度。
- 可以导出已离线章节为 TXT、EPUB。EPUB 导入、导出以文字正文为主。
- 可开启连载自动检查，每 30 分钟检查一次。设置页提供存储统计和本地书库备份、恢复。
- 数据默认保存在 Windows 用户应用数据目录。可从设置页打开。小说正文、设置和备份都保存在本机。

## 开发

使用 Node.js 26。在本目录执行：

```powershell
npm.cmd ci
npx.cmd --no-install install-electron
npm.cmd run hooks:install
npm.cmd start
```

## 测试与打包

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run test:desktop
node tests/online-sources.cjs
npm.cmd run package:win
node tests/smoke-packaged.cjs
node tests/upgrade.cjs --from=1.8.0
```

跨版本测试前，将上一正式版的程序 ZIP 校验后解压至 `release/1.8.0/`，目录中应包含 `ZhiYeReader-win32-x64/ZhiYeReader.exe`。桌面和升级测试使用临时书库。模拟书源用于可重复验证分页、下载失败、换源、追更和断网续读。真实书源测试单独运行，需联网，仅输出作品信息和解析统计。

```powershell
node --use-env-proxy tests/live-source.cjs
node tests/live-web-sources.cjs
node tests/live-serial-sources.cjs
```
