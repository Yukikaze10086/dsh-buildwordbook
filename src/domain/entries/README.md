# domain/entries

## 职责
条目纯领域：模型规范化、标题/字段解析概览、写入风格与理由质量规则。

## 允许依赖
kernel、domain；不得依赖 application/infrastructure/interface。

## 端口契约
- 应用层通过 `context.ports`（或组合根 `ports.portOf()`）取得文件/哈希/数据库/宿主等适配器；
- 本模块不持有跨请求业务全局状态，不自行 import `node:*`（infrastructure 适配器除外）。
- 跨上下文调用只经对应层的 `index.mjs` 公共入口；旧 facade 已删除。
