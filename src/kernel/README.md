# src/kernel

只放错误码、envelope、哈希/ID/时间、能力清单与状态词表。只允许依赖 `node:crypto`。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
