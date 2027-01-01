# src/interface

入站适配：tools / panel / client；只做路由、展示与参数适配，业务规则归 application/domain。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
