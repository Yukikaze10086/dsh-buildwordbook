# src/ports

声明 FileStore / MetaStore / PluginStore / Clock / Host / Extractor / Renderer / Logger 等端口；不写具体实现、不碰 Node IO。

依赖规则见 `docs/adr/ADR-001-目标分层与依赖方向.md` 与 `docs/adr/ADR-004-模块入口与边界检查.md`；检查命令：`node scripts/check-boundaries.mjs`。
