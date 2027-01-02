# DSH-buildwordbook

[![CI](https://github.com/Yukikaze10086/dsh-buildwordbook/actions/workflows/ci.yml/badge.svg)](https://github.com/Yukikaze10086/dsh-buildwordbook/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A524.22.3-3c873a)
![DSH](https://img.shields.io/badge/dsh-0.4.x-6f9bff)

[简体中文](README.md) | English

A DeepSeek Harness (DSH) plugin that turns conversations and source material into a **browsable, traceable worldbuilding compendium**.

> **2.2.1 status: framework consolidation and panel cleanup complete; automated regression and verify pass; release candidate built and ready to push/publish (not released yet).** The 2.2.0 sandbox and release package remain unchanged as the read-only baseline.

## Positioning

`dsh-buildwordbook` is a **workspace + toolchain**, not a chat-only prompt pack.

- The setting itself is plain text: one entry = one `.txt` file.
- SQLite is an index and revision ledger, never the source of truth.
- HTML / JSON / mind map / knowledge graph are derived artifacts.
- Every write has a reason, a revision, and a source anchor.

It is for people maintaining a long-lived setting library across novels, campaigns, games, or shared worldbuilding projects.

## What it can do

- **Write and maintain entries**: create / update / section / append / variant / move / merge / archive, with `baseRev` conflict checks.
- **Keep provenance**: `用户原文` must point to confirmed sources; two-phase gate requires a covering draft before claiming a source.
- **Group by work**: group-first workspace, one `设定.db` per group, default group `未分组` also has its own folder.
- **Search and inject**: full-text search, index listing, on-demand brief packs for a scene or entity.
- **Build a knowledge graph**: 16 relation types, relationship queries, graph export, optional evolution timeline.
- **Export deliverables**: self-contained HTML, JSON, Markdown, mind map, graph.
- **Panel workflow**: import material, confirm sources, generate a task book, export products; the agent writes through the tools.
- **The panel can speak (since 2.2.0)**: after a task book is generated, **Delegate & run task** posts into the current session under the `worldbook` identity and wakes the agent; it never impersonates the user, sends once, and does not auto-continue. The panel no longer shows a Cancel delegation button; stop an already-sent turn in the chat, or use **Generate & copy instruction** to send it manually.
- **User adjudication and ledger**: after the optimizer writes its fixed ledger, open **User adjudication** on the first row of ③ Outputs to enter the secondary page; its tabs show the optimization work ledger and the user adjudication list. Every item must be chosen by the user, and D / custom options require a note.

## What it cannot do

- It cannot decide which sources are authoritative for you; source confirmation is a human step in the panel.
- It cannot guarantee semantic truth or canon consistency; it guarantees structure, provenance, and traceability.
- It does not write a novel or generate a whole setting from nothing; it organizes and derives what you give it.
- It does not edit user material in place; intake is copied into the workspace.
- It does not replace review: `wb_validate` checks deterministic rules, not whether a setting is a good idea.

## Workspace layout (v2)

```text
大肥鱼仓库/
├── 未分组/                      ← default group
│   ├── 投递/
│   └── 分享链接/链接清单.txt
└── <group>/
    ├── 投递/
    └── 分享链接/链接清单.txt

大肥鱼工作室/
├── .wb/                         ← global: features / panel settings / layout / registry
├── 未分组/
│   ├── 设定/*.txt               ← source of truth
│   ├── 设定.db                  ← index + ledger
│   ├── 成品/                    ← book / mind map / graph / timeline
│   └── 工作区/
│       ├── 草稿/
│       ├── 回收站/
│       ├── 任务书.md
│       ├── 清单.json
│       └── 来源清单.json
└── <group>/                     ← same shape as 未分组
```

## Upgrading from 2.0.0 (back up first)

- The 2.0 package name was `@local/dsh-worldbook` / `dsh-worldbook`; **2.1 is `dsh-buildwordbook`**, and the repository is `dsh-buildwordbook`.
- Back up `大肥鱼仓库/`, `大肥鱼工作室/`, and the plugin data directory (`bindings.json`, `panel-settings.json`, tickets, keys) before upgrading.
- **Uninstall the old 2.0 bundle first, then install 2.1.** Running both registers duplicate `wb_*` tools, the `worldbook` skill, and `/api/worldbook`.
- Old workspaces are not migrated automatically. Run `scripts/relayout-v2.mjs --dry-run`, review the report, then `--apply`; migration is copy-based and leaves the source workspace untouched.

## Install

```bash
# from GitHub (recommended during beta)
dsh plugin add github:Yukikaze10086/dsh-buildwordbook

# or install a local checkout
dsh plugin add /absolute/path/to/dsh-buildwordbook
```

> The 2.2.1 release candidate is `发布包/dsh-buildwordbook-2.2.1.tgz`; before publication, install from a local directory. The 2.2.0 release archive is kept only as the baseline.

> Uninstall the old 2.0 bundle first. Old and new bundles register the same `wb_*` tool names.

## Quick start

1. Open the right-side **世界全书助手** panel and click **检查工作区**.
2. Drop material into `大肥鱼仓库/<group>/投递/` or use **智能导入**.
3. Generate the source list, confirm the sources that count, then generate the task book; click **Delegate & run task** so the panel speaks under the worldbook identity, or click **Generate & copy instruction** to generate the task book and copy the launch instruction for manual sending.
4. The awakened agent writes entries with `wb_write`.
5. Run `wb_validate`, then `wb_export_book` to produce `成品/世界书.html`.

## Compatibility and quality

| Runtime | Version |
|---|---|
| Node | ^24.22.3 \|\| >=26.13.1 |
| DSH | >=0.4.0 <0.5.0 |

- Zero runtime dependencies (Node built-ins + `node:sqlite`)
- 2.2.1 current quality: 165/165 suites / 5,336 assertions / 4 environment skips (2027-01-01, `test-results.json`; client build 2027-01-01.17): DSH 0.4 alignment (`desktopFiles` file opening / `workingDirectory` projection / strict session id / remote-host rejection); host-side panel speech with an independent bubble; curator and optimizer experts (presets, subagent orchestration, optimization ledger); **expert strict profile + P0.5 contracts** (coverage ledger, verbatim quote verification, strict lint, draft reconciliation, sourceIssues, optimizer read-only role allowlist, candidate queue / audit coverage / verifiable evidence / finalize gates, optional static claims, graph health, setting-use manual finalize gate); **subagent group binding inheritance** (host expert children bound to the target group, plus `parentSession` inheritance); **host expert child lifecycle** (auto-dispose after result to release capacity, per-session duplicate-delegation guard, source manifest lock while active, friendly Chinese capacity error); **“Generate & copy instruction” always available as a fallback** (even with experts selected; its task book states that the manual track does not auto-start host subagents); **schema v7 `setting_graph` single graph payload** (optimizer maintains open frameworks, bindings, framework relations, claims and structural tags as observed/proposed; `relations` upgrade script; graph queries/exports read setting_graph); host tier/tool-whitelist monitoring; panel remembers run mode/expert/group selection and skips unchanged heartbeat updates; panel CSS lives in `client.css` and is inlined into `client.js` by the build script
- Same-corpus 2.0 vs 2.1 product comparison: `summary/detail/sources/children` differences = 0

## Documentation

| Reader | Start here |
|---|---|
| Humans (Chinese) | [`插件说明.md`](插件说明.md) · [`常见问题.md`](常见问题.md) |
| Agents / automation | [`AGENTS.md`](AGENTS.md) · [`skills/worldbook/SKILL.md`](skills/worldbook/SKILL.md) |
| Design and guards | [`docs/`](docs) |
| Changelog | [`CHANGELOG.md`](CHANGELOG.md) |

## Feedback and support

- **GitHub Issues**: <https://github.com/Yukikaze10086/dsh-buildwordbook/issues>
- **QQ group**: **1033522020** (search the group number in QQ; beta questions, usage, feature requests)
- Please include: DSH version, plugin version, `wb_status` receipt, reproduction steps

## Roadmap

- **Enhancement layer (planned for a future release)**: additional capability layered over the existing workspace, tools, ledger and expert chain.
- **Setting completion expert (planned for a future release)**: an expert role and workflow for closing setting gaps.

> 2.2.1 does not currently provide either capability. These are directional expectations only, not a version commitment; scope, version and timing will be confirmed by later release notes.

## License

[AGPL-3.0-or-later](LICENSE).
