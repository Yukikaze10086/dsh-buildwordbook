# application/apply

## 职责
受控 apply、裁决与恢复：grant、journal、in-place 写回计划。

## 允许依赖
kernel、domain、application（跨上下文经 index.mjs）；端口由 context/portOf 注入，不得直接依赖 infrastructure 或 node 内置。

## 端口契约
- 应用层通过 `context.ports`（或组合根 `ports.portOf()`）取得文件/哈希/数据库/宿主等适配器；
- 本模块不持有跨请求业务全局状态，不自行 import `node:*`（infrastructure 适配器除外）。
- 跨上下文调用只经对应层的 `index.mjs` 公共入口；旧 facade 已删除。
