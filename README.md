# 世界全书助手 · dsh-buildwordbook

[![CI](https://github.com/Yukikaze10086/dsh-buildwordbook/actions/workflows/ci.yml/badge.svg)](https://github.com/Yukikaze10086/dsh-buildwordbook/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A524.22.3-3c873a)
![DSH](https://img.shields.io/badge/dsh-0.4.x-6f9bff)

简体中文 | [English](README.en.md)

DeepSeek Harness（DSH）插件：把对话与资料整理成一份**可查阅、可溯源、可修订、可导出**的世界观设定书。

> **2.2.1 当前状态：框架整合重构与面板收尾已完成，自动回归与 verify 通过，发布候选包已生成，准备推送/发布（尚未发布）。** 2.2.0 沙箱与发布包仅作只读基线。

## 自身定位

`dsh-buildwordbook` 是**工作区 + 工具链**，不是一段聊天提示词。

- 设定本身是纯文本：一条设定 = 一个 `.txt` 文件；
- SQLite 只做索引与台账，**不是真相**；
- HTML / JSON / 思维导图 / 知识图谱都是派生物；
- 每次写入都有 `reason`、修订版本与来源定位。

它适合长期维护同一套设定库的人：写长篇小说、跑团、做游戏世界观，或多人共享一个世界观项目。

## 它可以做什么

- **写与维护条目**：create / update / section / append / variant / move / merge / archive，带 `baseRev` 冲突检查。
- **保留溯源**：`用户原文` 必须指向已确认来源；两段式闸门要求先有覆盖同区间的拆解草稿。
- **按作品分组**：组优先工作区，每个组一个 `设定.db`；默认组 `未分组` 也有自己的文件夹。
- **检索与注入**：全文搜索、索引浏览、按场景/实体生成 `wb_brief` 注入包。
- **知识图谱**：16 类关系、关系查询、图谱导出、可选的演变时间线。
- **导出成品**：自包含 HTML、JSON、Markdown、思维导图、知识图谱。
- **面板工作流**：导入语料、确认来源、生成任务书、导出成品；写条目的动作由 agent 走工具完成。
- **面板可发言（2.2.0 起）**：生成任务书后点「委托并运行任务」，面板以 `worldbook` 身份向当前会话发言并唤醒 agent；不冒充用户、只发一次、不自动接力。面板不再显示「取消委托」按钮；已发出的那一轮请在会话里停止，或改用「生成并复制指令」手动发送。
- **用户裁决与台账**：优化专家产出固定台账后，从 ③ 产出第一行「用户裁决」进入二级页，按页签查看「设定优化工作台账」与「用户裁决清单」；每条必须由用户选择，D / 自定义选项必须填写说明。

## 它不能做什么

- 不能替你判断哪些来源算数；来源确认是面板里的人工步骤。
- 不能保证“设定在语义上一定正确/不自相矛盾”；它保证结构、来源与可追溯性。
- 不会凭空写出一整本设定；它负责组织、校验与派生你提供的内容。
- 不会原地修改用户投料；导入是复制进工作区。
- 不替代人工 review：`wb_validate` 只做确定性检查，不判断“这个设定好不好”。

## 工作区结构（v2）

```text
大肥鱼仓库/
├── 未分组/                      ← 默认组
│   ├── 投递/
│   └── 分享链接/链接清单.txt
└── <组>/
    ├── 投递/
    └── 分享链接/链接清单.txt

大肥鱼工作室/
├── .wb/                         ← 全局：features / 面板设置 / layout / 组注册表
├── 未分组/
│   ├── 设定/*.txt               ← 唯一真相
│   ├── 设定.db                  ← 索引 + 台账
│   ├── 成品/                    ← 世界书 / 导图 / 图谱 / 时间线
│   └── 工作区/
│       ├── 草稿/
│       ├── 回收站/
│       ├── 任务书.md
│       ├── 清单.json
│       └── 来源清单.json
└── <组>/                        ← 与未分组同构
```

## 从 2.0.0 升级（务必先备份）

- 2.0 的包名是 `@local/dsh-worldbook` / `dsh-worldbook`；**2.1 起改为 `dsh-buildwordbook`**，仓库名是 `dsh-buildwordbook`。
- 升级前请备份：`大肥鱼仓库/`、`大肥鱼工作室/`，以及插件数据目录（`bindings.json`、`panel-settings.json`、写票、钥匙）。
- **先卸载 2.0 的旧 bundle，再安装 2.1**；新旧同时启用会重复注册 `wb_*`、`worldbook` 技能与 `/api/worldbook`。
- 旧工作区不会自动迁移。先跑 `scripts/relayout-v2.mjs --dry-run` 看报告，确认后再 `--apply`；迁移是复制式，源工作区不变。

## 从 2.1.x 升级到 2.2.1

- 2.1.x 的 19 个 `wb_*` 工具名与调用方式保持不变；包名仍是 `dsh-buildwordbook`，可直接升级并重启 DSH。
- 2.1.x 的 schema v6 库在 2.2 首次打开时会自动升级到 v7：条目、组、修订、关系保留；旧 `relations` 迁入 `setting_graph`。
- **2.2 起不再保留 V1 工作区运行时兼容层**（只兼容数据库 schema）：2.1.x 的 V1 旧布局会以 `LEGACY_LAYOUT_UNSUPPORTED` 拒绝打开；请先备份并运行离线迁移到组优先 V2 布局：

```bash
node scripts/relayout-v2.mjs --from <旧工作区> --to <新工作区> --dry-run
node scripts/relayout-v2.mjs --from <旧工作区> --to <新工作区> --apply
```

  迁移是复制式，源工作区不变；`--apply` 会按组拆分 `设定.db`、来源清单、引用历史、来源分组、成品、草稿、回收站和任务书。
- `migrate-2.1.0.mjs` 是 2.0（schema v3）→ 2.1 的旧迁移工具，2.1→2.2 不需要执行。

## 安装

```bash
# 从 GitHub 安装（内测推荐）
dsh plugin add github:Yukikaze10086/dsh-buildwordbook

# 或安装本地目录
dsh plugin add /绝对路径/dsh-buildwordbook
```

> 2.2.1 发布候选包为 `发布包/dsh-buildwordbook-2.2.1.tgz`；正式发布前可从本地目录安装，2.2.0 发布包只作基线保留。

> 升级前先卸载 2.0 的旧 bundle；新旧并存会重复注册同名 `wb_*` 工具。

## 五分钟上手

1. 打开右侧栏「世界全书助手」，点 **检查工作区**。
2. 把资料放进 `大肥鱼仓库/<组>/投递/`，或用 **智能导入**。
3. 生成清单，勾选并确认来源，生成任务书；点「委托并运行任务」让面板以世界全书助手身份发言，或点「生成并复制指令」自动生成任务书并复制启动指令后手动粘贴。
4. agent 被唤醒后通过 `wb_write` 写条目。
5. `wb_validate` 后 `wb_export_book`，成品在 `成品/世界书.html`。

## 兼容与质量

| 运行时 | 版本 |
|---|---|
| Node | ^24.22.3 \|\| >=26.13.1 |
| DSH | >=0.4.0 <0.5.0 |

- 零运行时依赖（Node 内置模块 + `node:sqlite`）
- 2.2.1 当前质量：165/165 套件 / 5,336 断言 / 4 条环境性跳过（2027-01-01，`test-results.json`；客户端构建 2027-01-01.17）：适配 DSH 0.4（`desktopFiles` 文件打开 / `workingDirectory` 投影 / 严格会话 id / 远程主机拒绝）；面板 Host 发言 + 独立气泡；设定整理/优化专家（preset + 子代理编排 + 优化台账）；**专家严格档 + P0.5 契约**（覆盖账本、引文逐字核验、严格 Lint、草稿对账、sourceIssues、优化只读角色白名单、候选队列/审计覆盖/可核验证据/finalize 阶段门、可选静态 claim、图谱健康、设定使用指导手册 finalize 门）；**子代理分组绑定继承**（Host 专家 child 显式绑定目标组 + `parentSession` 继承）；**Host 专家子代理生命周期**（完成后自动 dispose 释放名额、会话级防重复委托、运行中锁来源清单、容量满转中文可行动提示）；**「生成并复制指令」兜底始终可用**（即使勾选专家，任务书写明手动轨道不自动启动 Host 子代理）；**schema v7 `setting_graph` 单图谱载荷**（优化专家维护开放框架、绑定、框架关系、claim、结构标签，observed/proposed；`relations` 迁移脚本；图谱查询/导出读 setting_graph）；Host 运行档位与工具白名单监控；面板记住运行方案/专家/目标组选择、心跳相同数据不重渲染；面板样式唯一源自 `client.css`，由构建脚本内联进 `client.js`；**外部审查整改**：来源读取只限已确认/当前组/真实路径、action 级权限、预检 relabel 重封交接包、交接包可信哈希/报告运行摘要/canon 指纹、迁移图谱分组、repair 保台账、分组释放先备份；finalize 输出四态 completion 与覆盖/处置统计；**2.2.1 已冻结并移除补完专家与增强层（见 docs/refactor/FUTURE-2.2.2.md）**
- 同语料 2.0 / 2.1 成品对比：`summary/detail/sources/children` 差异 = 0

## 文档

| 读者 | 先读 |
|---|---|
| 人（安装 / 使用 / 排错） | [`插件说明.md`](插件说明.md) · [`常见问题.md`](常见问题.md) |
| agent / 自动化 | [`AGENTS.md`](AGENTS.md) · [`skills/worldbook/SKILL.md`](skills/worldbook/SKILL.md) |
| 设计与守卫 | [`docs/`](docs) |
| 变更记录 | [`CHANGELOG.md`](CHANGELOG.md) |

## 反馈与支持

- **GitHub Issues**：<https://github.com/Yukikaze10086/dsh-buildwordbook/issues>
- **QQ 群**：**1033522020**（在 QQ 里搜索群号加入；内测问题、使用交流、需求反馈）
- 提问时请带上：DSH 版本、插件版本、`wb_status` 回执、复现步骤

## 预期更新路线

- **增强层**：后续版本计划在现有工作区、工具、台账与专家链之上增加增强能力。
- **设定补完专家**：后续版本计划提供面向设定缺口的补完专家角色与流程。

> 2.2.1 当前不提供这两项能力；以上为方向性预期，不构成版本承诺；具体范围、版本与时间以后续发布说明为准。

## 许可

[AGPL-3.0-or-later](LICENSE)。
