// r144：Host 监控角色白名单完整性（整理专家 wb_curate_* · 来源拆块 wb_ticket · 优化专家 wb_opt_*）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { toolAllowed } from '../../src/domain/policy/index.mjs'
import { createHostMonitor } from '../../src/infrastructure/host/index.mjs'

function makeHost(dataDir) {
  const events = new Map()
  const masks = new Map()
  const guards = new Set()
  const visible = ['read','glob','grep','ask_user_question','wb_read','wb_write','wb_ticket','wb_draft_write','wb_draft_read','wb_curate_report','wb_curate_coverage','wb_curate_finalize','wb_opt_prepare','wb_opt_finalize','pwsh','web_search','write','edit','apply_patch'].map((name) => ({ name }))
  function makeAgent(id) {
    const agent = { id, session: { id, header: { id } }, ctx: { tools: { restrict(filter) { const record = { filter, disposed: false }; masks.set(agent, record); return () => { record.disposed = true } } } } }
    return agent
  }
  const ctx = { tools: { guard(fn) { guards.add(fn); return () => guards.delete(fn) }, getAll: () => visible }, on(name, handler) { const list = events.get(name) ?? []; list.push(handler); events.set(name, list); return () => {} } }
  return { ctx, dataDir, makeAgent, maskOf: (agent) => masks.get(agent), guard(exec) { for (const fn of guards) { const denied = fn(exec); if (denied) return denied } return undefined } }
}

export const suite = {
  name: 'r144/角色工具白名单完整性（Host mask/guard 放行整理收尾与来源拆块工作票）',
  layer: 'panel',
  kind: 'new',
  batch: 'R144',
  async run(t) {
    for (const name of ['wb_curate_report','wb_curate_coverage','wb_curate_finalize','wb_ticket','wb_write']) t.eq(toolAllowed('full-power', name, { role: 'curator' }), true, `整理角色允许 ${name}`)
    t.eq(toolAllowed('full-power', 'wb_opt_prepare', { role: 'curator' }), false, '整理角色不允许优化专用工具')
    t.eq(toolAllowed('full-power', 'pwsh', { role: 'curator' }), false, '整理角色不允许原生 shell')
    t.eq(toolAllowed('full-power', 'wb_ticket', { role: 'source-reader' }), true, '来源拆块角色允许领工作票')
    t.eq(toolAllowed('full-power', 'wb_draft_write', { role: 'source-reader' }), true, '来源拆块角色允许写草稿')
    t.eq(toolAllowed('full-power', 'wb_write', { role: 'source-reader' }), false, '来源拆块角色不允许写 canon')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-role-whitelist-'))
    try {
      const host = makeHost(tmp)
      const monitor = createHostMonitor({ ctx: host.ctx, dataDir: tmp })
      const curator = host.makeAgent('session-role-curator')
      monitor.activate({ agent: curator, sessionId: 'session-role-curator', runId: 'run-role-curator', mode: 'full', experts: { curator: true, optimizer: true }, messageId: 'msg-curator', role: 'curator' })
      const cm = host.maskOf(curator)?.filter?.allow ?? []
      t.eq(['wb_curate_report','wb_curate_coverage','wb_curate_finalize','wb_ticket'].every((n) => cm.includes(n)), true, '整理角色 mask 包含报告/覆盖/finalize/工作票')
      for (const name of ['wb_curate_report','wb_curate_coverage','wb_curate_finalize','wb_ticket','wb_write']) t.eq(host.guard({ agent: curator, name, arguments: {} }), undefined, `整理角色 guard 放行 ${name}`)
      t.ok(String(host.guard({ agent: curator, name: 'wb_opt_prepare', arguments: {} }) ?? '').includes('Host 监控'), '整理角色 guard 拒绝优化专用工具')
      t.ok(String(host.guard({ agent: curator, name: 'pwsh', arguments: {} }) ?? '').includes('Host 监控'), '整理角色 guard 拒绝原生 shell')
      const reader = host.makeAgent('session-role-reader')
      monitor.activate({ agent: reader, sessionId: 'session-role-reader', runId: 'run-role-reader', mode: 'full', experts: { curator: true }, messageId: 'msg-reader', role: 'source-reader' })
      const rm = host.maskOf(reader)?.filter?.allow ?? []
      t.eq(rm.includes('wb_ticket') && rm.includes('wb_draft_write') && rm.includes('wb_draft_read'), true, '来源拆块 mask 包含工作票与草稿读写')
      t.eq(host.guard({ agent: reader, name: 'wb_ticket', arguments: { action: 'claim' } }), undefined, '来源拆块 guard 放行 wb_ticket')
      t.eq(host.guard({ agent: reader, name: 'wb_draft_write', arguments: {} }), undefined, '来源拆块 guard 放行 wb_draft_write')
      t.ok(String(host.guard({ agent: reader, name: 'wb_write', arguments: {} }) ?? '').includes('Host 监控'), '来源拆块 guard 拒绝 wb_write')
      const optimizer = host.makeAgent('session-role-optimizer')
      monitor.activate({ agent: optimizer, sessionId: 'session-role-optimizer', runId: 'run-role-optimizer', mode: 'full', experts: { optimizer: true }, messageId: 'msg-optimizer', role: 'optimizer' })
      const om = host.maskOf(optimizer)?.filter?.allow ?? []
      t.eq(om.includes('wb_opt_prepare') && om.includes('wb_opt_finalize'), true, '优化角色 mask 包含 wb_opt_*')
      t.eq(host.guard({ agent: optimizer, name: 'wb_opt_prepare', arguments: {} }), undefined, '优化角色 guard 放行 wb_opt_prepare')
      t.ok(String(host.guard({ agent: optimizer, name: 'wb_write', arguments: {} }) ?? '').includes('Host 监控'), '优化角色 guard 拒绝 wb_write')
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ } }
  },
}
