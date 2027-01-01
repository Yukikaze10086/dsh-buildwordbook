# src/application

用例编排：只依赖 kernel / domain / ports；不直接拼 SQL、不写文件、不 import infrastructure/interface。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
