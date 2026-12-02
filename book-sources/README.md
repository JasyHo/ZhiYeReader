# 可导入书源

在纸页阅读器打开「书源管理」→「导入 JSON」，选择本目录中的 JSON 文件。导入后先按名称筛选，启用想试的书源，再到「在线搜书」选择该来源。默认有警告的源可以在书源管理里查看原因。

## 本地社区快照

| 文件 | 条目 | 上游 |
| --- | ---: | --- |
| `community/XIU2-Yuedu.json` | 22 | [XIU2/Yuedu 原始文件](https://raw.githubusercontent.com/XIU2/Yuedu/master/shuyuan) |
| `community/luanmuc-selected.json` | 24 | [luanmuc 社区合辑](https://github.com/luanmuc/legado-book-sources) |
| `community/yck-selected.json` | 14 | [YCK 镜像原始文件](https://raw.githubusercontent.com/liufuyou/read/main/sources/yck-novel.json) |
| `community/yiove-selected.json` | 14 | [Yiove 镜像原始文件](https://raw.githubusercontent.com/liufuyou/read/main/sources/yiove-novel.json) |
| `community/live-originals.json` | 2 | 已跑通的 YCK 纵横和 luanmuc「风扇枕说」原规则，单独放在一份文件里便于对照 |

快照日期为 2026-12-02，保留选中条目的原规则和启用状态。条目可能重复，也可能因站点调整、访问要求或脚本依赖而测试失败。快照仅保存在项目本地；重新获取时可从表中的上游地址链接导入。

## 可直接试的书源

| 文件 | 在书源管理中的名称 | 可试的关键词或入口 |
| --- | --- | --- |
| `verified/serial-tested.json` | 纵横中文（连载测试） | 被逼入赘圣地、我的江湖往事2 |
| 同上 | 速读谷（连载测试） | 师妹？不，我是你师祖、救！珍稀动物把我家当月子中心了 |
| 同上 | Kakuyomu（连载测试） | 魔法少女を推してただけなのに |
| `verified/ciweimao-catalog.json` | 刺猬猫（公开目录链接） | [《我的格斗仪怎么有点奇怪？》目录](https://www.ciweimao.com/chapter-list/100509717/book_detail) |

建议用 1.4.1 便携版导入连载样本。纵横的目录需要 POST 规则。Kakuyomu 的原规则使用旧式多类名和当前节点选择。刺猬猫的原搜索入口返回固定榜单，目前可导入它的目录型样本后，通过「导入图书」→「小说链接」打开上表目录。只列未标记锁定的章节。

`verified/public-domain.json` 有上一轮实测生成的四条书源。中华典藏可搜《红楼梦》或《三国演义》。5000言、古文岛和国学梦可用对应作品的目录链接。

文件内只有规则和网址。下载的章节由阅读器存入本机书库。
