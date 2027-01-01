# src/domain

纯领域规则：workspace / sources / entries / graph / pages / experts / policy；不依赖 fs、SQLite、宿主 SDK 或应用层。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
