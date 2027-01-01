// r148：保障/全力模式不得套用快速模式的 wb_export_graph 参数限制（4a56 失败回归）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { quickActionAllowed } from '../../src/domain/policy/index.mjs'
import { createHostMonitor } from '../../src/infrastructure/host/index.mjs'

function makeHost() {
  const guards = new Set(); const masks = new Map()
  const visible = ['read','glob','grep','ask_user_question','wb_status','wb_export_book','wb_export_graph','pwsh','web_search'].map((name) => ({ name }))
  const ctx = { tools: { guard(fn) { guards.add(fn); return () => guards.delete(fn) }, getAll: () => visible }, on() { return () => {} } }
  function makeAgent(id) { const agent = { id, session: { id, header: { id } }, ctx: { tools: { restrict(filter) { const rec = { filter, disposed: false }; masks.set(agent, rec); return () => { rec.disposed = true } } } } }; return agent }
  return { ctx, makeAgent, guard(exec) { for (const fn of guards) { const denied = fn(exec); if (denied) return denied } return undefined }, maskOf: (a) => masks.get(a) }
}

export const suite = {
  name: 'r148/保障模式放行 wb_export_graph 导出（不套用快速模式参数门）',
  layer: 'panel', kind: 'new', batch: 'R148',
  async run(t) {
    t.eq(quickActionAllowed('wb_export_graph', { action: 'export' }, { role: null, tier: 'guarantee' }), true, '保障模式允许导出图谱')
    t.eq(quickActionAllowed('wb_export_graph', { action: 'export' }, { role: null, tier: 'full-power' }), true, '全力模式允许导出图谱')
    t.eq(quickActionAllowed('wb_export_graph', { action: 'export' }, { role: null, tier: 'quick' }), false, '快速模式仍禁止导出图谱')
    t.eq(quickActionAllowed('wb_export_graph', { action: 'query' }, { role: null, tier: 'quick' }), true, '快速模式仍允许图谱只读查询')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-export-graph-guard-'))
    try {
      const host = makeHost()
      const monitor = createHostMonitor({ ctx: host.ctx, dataDir: tmp })
      const agent = host.makeAgent('session-export-graph')
      monitor.activate({ agent, sessionId: 'session-export-graph', runId: 'run-export-graph', mode: 'full', experts: null, messageId: 'msg-export-graph' })
      const allow = host.maskOf(agent)?.filter?.allow ?? []
      t.eq(allow.includes('wb_export_graph'), true, '保障模式 mask 包含 wb_export_graph')
      t.eq(host.guard({ agent, name: 'wb_export_graph', arguments: { action: 'export' } }), undefined, '保障模式 guard 放行图谱导出')
      t.eq(host.guard({ agent, name: 'wb_export_book', arguments: {} }), undefined, '保障模式 guard 放行世界书导出')
      t.ok(String(host.guard({ agent, name: 'pwsh', arguments: {} }) ?? '').includes('Host 监控'), '保障模式 guard 仍拒绝原生 shell')
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch {} }
  },
}
