# V1 兼容层退场（2026-12-31 完成）

## 当前状态

按用户裁决：**2.2 及以后的版本不再保留上一版本的运行时兼容层；需要兼容的只有数据库 schema/数据迁移。**

- 已删除：`src/legacy/workspace-layout-v1.mjs`、`src/legacy/layout-v1/index.mjs`、`src/infrastructure/fs/layout/v1.mjs` 以及 V1 context 分支、V1 路径/目录/库名回退。
- 已改为 V2-only：上下文只接受 book-v2 布局；旧 V1 工作区（检测到 `创作台/成品库/设定条目/工作区` 或扁平 `大肥鱼仓库/投递` 指纹且无 `.wb/layout.json`）直接抛 `LEGACY_LAYOUT_UNSUPPORTED`，不会在旁边误建 V2 工作区。
- 保留（数据库兼容）：`src/infrastructure/sqlite/schema.mjs` 的 v6→v7 迁移、旧 relations→setting_graph、`src/infrastructure/plugin-db/core.mjs` 的 v1→v5 控制面 schema 升级与备份；打开旧库仍自动迁移。
- 保留（离线迁移工具，不在运行时回退路径中）：`scripts/migrate-2.1.0.mjs`（自带私有旧路径定位）、`scripts/relayout-v2.mjs`、`scripts/upgrade-setting-graph.mjs`、只读审计 `scripts/audit-v1-retirement.mjs`。用户可自行提供不同版本的升级迁移。
- `bootstrap-services.mjs` 的 migration port 仍可用于显式迁移动作，但不再把任何 V1 运行时模块带进 bundle。

## 退场审计脚本

```
node scripts/audit-v1-retirement.mjs <工作区路径> [...]
```

- 识别状态：`v2` / `legacy` / `mixed` / `uninitialized` / `missing`；
- 只有 `v2` 或 `uninitialized` 才标记 `readyForV1Removal=true`；
- `legacy`、`mixed` 需先离线迁移；
- 脚本只读，不修改任何工作区文件。

## 2026-12-30 真实工作区审计

- 已知工作区：V2（book-v2），无 V1 目录；
- 已知工作区：V2（book-v2），无 V1 目录；
- 已知工作区：未初始化（无数据）；
- 3/3 就绪。

## 2.2+ 打开旧工作区的行为

1. 有 `.wb/layout.json`（book-v2）→ 正常打开；
2. 完全空目录 → 按 V2 初始化；
3. 无 V2 标记但存在 V1 指纹 → `LEGACY_LAYOUT_UNSUPPORTED`（fail-closed），不读取、不写入、不创建 V2 目录；提示用户先跑离线迁移。

数据库兼容策略不变：控制面 DB 与每组 `设定.db` 在打开时执行 schema 升级；这与工作区布局兼容无关。
