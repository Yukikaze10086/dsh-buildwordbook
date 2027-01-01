# src/infrastructure

真实副作用实现：fs / sqlite / plugin-db / extraction / render / host / runtime；实现 ports，不反向调用 application/interface。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
