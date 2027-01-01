// D5.6：未知角色 fail-closed；quick handler 拒写；source-reader/page-builder 自动监控与启动前预检。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/角色 fail-closed 与监控（D5.6）',
  layer: 'tools',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const policy = await load('src/domain/policy/index.mjs')
    t.eq(policy.roleOfPreset('standard'), null, 'D5.6：标准父 preset 仍是普通父会话')
    t.eq(policy.roleOfPreset('totally-unknown'), 'unknown', 'D5.6：未知 preset → unknown')
    t.eq(policy.roleOfPreset('__unknown__'), 'unknown', 'D5.6：preset 解析异常 sentinel → unknown')
    t.eq(policy.actionAllowed('wb_write', {}, { role: 'unknown' }), false, 'D5.6：未知角色拒绝 wb_write')
    t.eq(policy.actionAllowed('wb_expert_start', {}, { role: 'unknown' }), false, 'D5.6：未知角色拒绝编排启动')
    t.eq(policy.actionAllowed('wb_read', {}, { role: 'unknown' }), true, 'D5.6：未知角色仍可只读查询')
    t.eq(policy.actionAllowed('wb_write', {}, { tier: 'quick' }), false, 'D5.6：quick 档 handler 拒绝 wb_write')
    t.eq(policy.actionAllowed('wb_read', {}, { tier: 'quick' }), true, 'D5.6：quick 档只读 wb_read 仍允许')
    t.eq(policy.actionAllowed('wb_export_graph', { action: 'query' }, { tier: 'quick' }), true, 'D5.6：quick 档 wb_export_graph query 仍允许')
    t.eq(policy.actionAllowed('wb_export_graph', { action: 'export' }, { tier: 'quick' }), false, 'D5.6：quick 档 wb_export_graph export 拒绝')
    t.eq(policy.toolAllowed('quick', 'write', { role: null }), true, 'D5.6：快速档原生 write 属既有白名单')

    const { invokeTool } = await load('src/interface/tools/impl.mjs')
    const writeArgs = { action: 'create', target: { category: 'species', name: '不应写入' }, markdown: '# 不应写入\n简介：x。\n详情：y。\n', reason: 'D5.6' }
    await t.rejects(invokeTool({}, 'wb_write', writeArgs, null, { role: 'unknown' }), 'EXPERT_UNAVAILABLE', 'D5.6：invokeTool 未知角色写被拒')
    await t.rejects(invokeTool({}, 'wb_write', writeArgs, null, { tier: 'quick' }), 'EXPERT_UNAVAILABLE', 'D5.6：invokeTool quick 档写被拒')

    const expert = await load('src/interface/tools/expert.mjs')
    const neverStart = { startActivation: async () => { throw new Error('should not start') } }
    const unknownHandlers = expert.createExpertToolHandlers({ subagents: neverStart, dataDir: null, presetOfAgent: () => 'totally-unknown' })
    let unknownStart = null
    try { await unknownHandlers.start({}, { role: 'curator' }, { agent: {} }) } catch (error) { unknownStart = error }
    t.eq(unknownStart?.code, 'EXPERT_UNAVAILABLE', 'D5.6：未知 preset 启动专家被拒')
    t.eq(unknownStart?.data?.reason, 'unknown-role', 'D5.6：未知 preset 启动回执带 unknown-role')
    let unknownRelease = null
    try { await unknownHandlers.release({ sessionId: 'sess' }, { name: 'x' }, { agent: {} }) } catch (error) { unknownRelease = error }
    t.eq(unknownRelease?.data?.reason, 'unknown-role', 'D5.6：未知 preset 释放/编排被拒')

    const noGuardHandlers = expert.createExpertToolHandlers({
      subagents: neverStart, dataDir: null, presetOfAgent: () => 'standard',
      hostMonitor: { preflightRole: () => ({ ok: false, reason: 'host-guard-unavailable' }) },
    })
    let preflightError = null
    try { await noGuardHandlers.start({ sessionId: 'sess' }, { role: 'source-reader', source: 'a.txt', from: 1, to: 2 }, { agent: {} }) } catch (error) { preflightError = error }
    t.eq(preflightError?.code, 'EXPERT_UNAVAILABLE', 'D5.6：缺少 Host guard 时 source-reader 启动被拒')
    t.eq(preflightError?.data?.reason, 'host-guard-unavailable', 'D5.6：预检失败回执带 host-guard-unavailable')

    const { createHostMonitor } = await load('src/infrastructure/host/host-monitor.mjs')
    const noGuardHost = createHostMonitor({ ctx: { tools: { register() {} } }, dataDir: null })
    t.eq(noGuardHost.preflightRole('source-reader').ok, false, 'D5.6：hostMonitor 无 guard 时预检失败')
    const events = {}
    const goodHost = createHostMonitor({
      ctx: {
        tools: { guard() { return () => {} } },
        on(name, cb) { events[name] = cb; return () => {} },
      },
      dataDir: null,
      presetOfAgent: (agent) => agent?.preset ?? null,
    })
    t.eq(goodHost.preflightRole('source-reader').ok, true, 'D5.6：hostMonitor 有 guard 时预检通过')
    events['agent/created']?.({ agent: { id: 'sr-1', session: { id: 'sr-1' }, preset: 'worldbook-source-reader' } })
    t.eq(goodHost.activeFor('sr-1')?.role, 'source-reader', 'D5.6：source-reader 子代理自动纳入 Host 监控')
    goodHost.dispose()
  },
}
