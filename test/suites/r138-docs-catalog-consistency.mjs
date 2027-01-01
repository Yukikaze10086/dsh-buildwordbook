// r138：文档与真实工具/面板目录一致性（防止 19/20 工具、22/21 面板、旧源码路径再次漂移）。
import fs from 'node:fs'
import { TOOL_CATALOG, PANEL_ACTIONS } from '../../src/kernel/contracts/index.mjs'

export const suite = {
  name: 'r138/文档与工具面板目录一致性（20 工具含 wb_ticket · 21 面板动作 · 源码路径）',
  layer: 'port',
  kind: 'new',
  batch: 'R138',
  async run(t) {
    const read = (rel) => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8')
    t.eq(TOOL_CATALOG.length, 20, '真实工具目录为 20 个')
    t.ok(TOOL_CATALOG.some((x) => x.tool === 'wb_ticket'), '真实工具目录包含 wb_ticket')
    t.eq(PANEL_ACTIONS.length, 23, '2.2.2 真实面板动作白名单为 23 个（含冻结 page/completerGrant）')
    t.ok(PANEL_ACTIONS.includes('declarations'), '面板动作包含 declarations')
    const agents = read('AGENTS.md')
    t.includes(agents, '工具矩阵（20 个，四类）', 'AGENTS 工具矩阵数为 20')
    t.ok(!agents.includes('工具矩阵（19 个'), 'AGENTS 不再写旧的 19 个工具矩阵')
    t.includes(agents, '`wb_ticket`', 'AGENTS 列出 wb_ticket')
    t.includes(agents, 'strictTickets=true', 'AGENTS 写明 claim-first 默认')
    t.includes(agents, 'BASELINE_STALE', 'AGENTS 写明清单基线硬门')
    t.includes(agents, 'src/kernel/contracts/capabilities.mjs', 'AGENTS 指向当前工具目录源码路径')
    t.ok(!agents.includes('工作票 v2、快速产物标记与引用校验细化'), 'AGENTS 不再把已完成的快速模式/工作票 v2 列为未做')
    const docs = read('插件说明.md') + read('常见问题.md') + read('安装说明.md')
    t.includes(read('插件说明.md'), '20 个 `wb_*`', '插件说明为 20 个工具')
    t.includes(read('常见问题.md'), '20 个 `wb_*`', '常见问题为 20 个工具')
    t.includes(read('安装说明.md'), '20 个** `wb_*`', '安装说明为 20 个工具')
    t.includes(read('docs/市场收录-中文说明.md'), '20 个 `wb_*` 工具', '市场说明为 20 个工具')
    const index = read('docs/功能模块与代码索引-2.2.1.md')
    t.includes(index, '20 个 `wb_*` 工具', '功能索引为 20 个工具')
    t.includes(index, '21 个面板动作', '功能索引为 21 个面板动作')
    t.ok(!index.includes('22 个面板动作'), '功能索引不再写旧的 22 个面板动作')
    t.includes(index, 'src/kernel/contracts/capabilities.mjs', '功能索引指向当前工具目录路径')
    t.includes(index, 'src/interface/panel/panel.mjs', '功能索引指向当前面板入口路径')
    t.ok(!docs.includes('**19 个 `wb_*`**') && !docs.includes('出现 19 个 `wb_*`'), '用户文档不再要求检查 19 个工具')
  },
}
