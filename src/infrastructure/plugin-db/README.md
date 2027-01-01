# infrastructure/plugin-db

## 职责
插件控制面数据库 schema 与仓储（run/task/grant/approval/usage/tickets）。

## 允许依赖
kernel、domain、ports、infrastructure；实现 ports 契约，对外只暴露本 context 的 index.mjs。

## 端口契约
- 应用层通过 `context.ports`（或组合根 `ports.portOf()`）取得文件/哈希/数据库/宿主等适配器；
- 本模块不持有跨请求业务全局状态，不自行 import `node:*`（infrastructure 适配器除外）。
- 跨上下文调用只经对应层的 `index.mjs` 公共入口；旧 facade 已删除。
