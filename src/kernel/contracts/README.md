# kernel/contracts

## 职责
公共契约常量与类型表：工具目录、面板动作、错误码、运行模式、契约快照。

## 允许依赖
kernel 内互相导入；不得依赖 domain/application/infrastructure/interface。

## 端口契约
- 应用层通过 `context.ports`（或组合根 `ports.portOf()`）取得文件/哈希/数据库/宿主等适配器；
- 本模块不持有跨请求业务全局状态，不自行 import `node:*`（infrastructure 适配器除外）。
- 跨上下文调用只经对应层的 `index.mjs` 公共入口；旧 facade 已删除。
