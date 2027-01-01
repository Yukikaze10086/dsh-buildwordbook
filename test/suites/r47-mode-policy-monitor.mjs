// r47：运行档位 / 专家映射 + Host 工具监控（2026-12-19）。
//
// 验的是「Host 监控」这一层：
//   · light=快速、full/incremental 无专家=保障、启用整理=全力、只启用优化=独立优化任务；
//   · 严格工具白名单：read/glob/grep/ask_user_question + wb_*/book_*；
//     快速模式额外允许原生 write/edit/apply_patch，禁用 wb 写库/导出、web_* 与原生 shell；
//   · Host 用 agent.ctx.tools.restrict 安装 allow mask，并用 tools.guard 在调用前硬拒；工具调用写入审计日志；
//   · worldbook 消息被接纳后在该轮 turn/end 自动释放，释放后工具恢复；Agent 销毁也会释放。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { allowedVisibleTools, normalizeExperts, normalizeMode, resolveRunTier, toolAllowed } from '../../src/domain/policy/index.mjs'
import { createHostMonitor } from '../../src/infrastructure/host/index.mjs'

function makeHost({ dataDir, listTools = true } = {}) {
  const events = new Map()
  const masks = new Map()
  const guards = new Set()
  const visible = [
    'read', 'glob', 'grep', 'ask_user_question',
    'wb_list', 'wb_read', 'wb_write', 'wb_export_book',
    'write', 'edit', 'apply_patch', 'pwsh', 'web_search', 'subagent', 'skill', 'present',
  ].map((name) => ({ name }))
  function makeAgent(id) {
    const agent = {
      id,
      session: { id, header: { id } },
      ctx: {
        tools: {
          restrict(filter) {
            const record = { filter, disposed: false }
            masks.set(agent, record)
            return () => { record.disposed = true }
          },
          ...(listTools ? { getAll: () => visible } : {}),
        },
      },
    }
    return agent
  }
  const ctx = {
    tools: {
      guard(fn) {
        guards.add(fn)
        return () => guards.delete(fn)
      },
      ...(listTools ? { getAll: () => visible } : {}),
    },
    on(name, handler) {
      const list = events.get(name) ?? []
      list.push(handler)
      events.set(name, list)
      return () => events.set(name, (events.get(name) ?? []).filter((item) => item !== handler))
    },
  }
  return {
    ctx,
    dataDir,
    makeAgent,
    emit(name, ...args) {
      for (const handler of events.get(name) ?? []) handler(...args)
    },
    maskOf: (agent) => masks.get(agent),
    guard(exec) {
      for (const fn of guards) {
        const denied = fn(exec)
        if (denied) return denied
      }
      return undefined
    },
    guards,
  }
}

export const suite = {
  name: 'r47/运行档位 · 专家映射 · Host 工具监控',
  layer: 'panel',
  kind: 'new',
  batch: 'R47',
  async run(t) {
    /* ── ① 档位与专家映射 ─────────────────────────────────────── */
    t.eq(normalizeMode('light'), 'light', 'light 归一为轻量/快速')
    t.eq(normalizeMode('quick'), 'light', 'quick 别名归一为 light')
    t.eq(normalizeMode('incremental'), 'incremental', 'incremental 保留')
    {
      const plan = resolveRunTier({ mode: 'light', experts: { curator: true, optimizer: true } })
      t.eq(plan.tier, 'quick', '轻量/快速档不带专家')
      t.eq(plan.experts.curator || plan.experts.optimizer, false, '快速模式忽略专家勾选')
      const guarantee = resolveRunTier({ mode: 'full' })
      t.eq(guarantee.tier, 'guarantee', '全量无专家 = 保障模式')
      t.eq(guarantee.tierLabel, '保障模式', '保障模式标签')
      const curator = resolveRunTier({ mode: 'full', experts: ['curator'] })
      t.eq(curator.tier, 'full-power', '全量 + 整理专家 = 全力模式')
      t.eq(curator.experts.curator, true, '整理专家必需')
      const both = resolveRunTier({ mode: 'full', experts: { curator: true, optimizer: true } })
      t.eq(both.expertsLabel, '设定整理专家 + 设定优化专家', '两位专家标签')
      const optimizerOnly = resolveRunTier({ mode: 'incremental', experts: { optimizer: true } })
      t.eq(optimizerOnly.tier, 'optimize', '只勾优化专家 = 独立优化任务')
      t.eq(optimizerOnly.experts.curator, false, '独立优化不强制整理专家')
      const inc = resolveRunTier({ mode: 'incremental', experts: { curator: true } })
      t.eq(inc.tier, 'full-power', '增量 + 整理专家走全力规则')
      t.eq(normalizeExperts(['clean', 'optimizer']).curator, true, '旧别名 clean 兼容')
    }

    /* ── ② 工具白名单 ─────────────────────────────────────────── */
    for (const name of ['read', 'glob', 'grep', 'ask_user_question', 'wb_read', 'wb_write', 'book_x']) {
      t.eq(toolAllowed('full-power', name), true, `全量允许 ${name}`)
    }
    for (const name of ['write', 'edit', 'apply_patch', 'pwsh', 'bash', 'web_search', 'web_fetch', 'subagent', 'skill', 'present', 'terminal_open']) {
      t.eq(toolAllowed('full-power', name), false, `全量拒绝 ${name}`)
    }
    t.eq(toolAllowed('quick', 'write'), true, '快速模式允许原生 write')
    t.eq(toolAllowed('quick', 'edit'), true, '快速模式允许原生 edit')
    t.eq(toolAllowed('quick', 'apply_patch'), true, '快速模式允许原生 apply_patch')
    t.eq(toolAllowed('quick', 'wb_read'), true, '快速模式允许只读 wb_read')
    t.eq(toolAllowed('quick', 'wb_write'), false, '快速模式禁用 wb_write（不入库）')
    t.eq(toolAllowed('quick', 'wb_export_book'), false, '快速模式禁用 wb_export_*')
    t.eq(toolAllowed('quick', 'pwsh'), false, '快速模式禁用原生 shell')
    t.eq(toolAllowed('quick', 'web_search'), false, '快速模式禁用 web_*')
    t.eq(allowedVisibleTools('guarantee', ['read', 'pwsh', 'wb_read', 'web_search']).join(','), 'read,wb_read', '可见工具按白名单求交集')
    // 优化专家角色级只读：仍有完整 wb_* 的普通档位，但 optimizer 角色被收紧为只读 wb + wb_opt_*。
    t.eq(toolAllowed('optimize', 'wb_write', { role: 'optimizer' }), false, '优化专家角色禁 wb_write')
    t.eq(toolAllowed('optimize', 'wb_delete', { role: 'optimizer' }), false, '优化专家角色禁 wb_delete')
    t.eq(toolAllowed('optimize', 'wb_opt_conflict', { role: 'optimizer' }), true, '优化专家角色允许 wb_opt_*')
    t.eq(toolAllowed('optimize', 'wb_read', { role: 'optimizer' }), true, '优化专家角色允许只读 wb_read')
    t.eq(toolAllowed('optimize', 'wb_validate', { role: 'optimizer' }), true, '优化专家角色允许只读 wb_validate')
    t.eq(toolAllowed('optimize', 'book_x', { role: 'optimizer' }), false, '优化专家角色不放宽 book_*')
    t.eq(toolAllowed('full-power', 'wb_write', { role: 'curator' }), true, '整理专家角色保留 wb_write')

    /* ── ③ Host 监控：安装 mask、guard 拒绝/放行、日志、释放 ───── */
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-host-monitor-'))
    try {
      const host = makeHost({ dataDir: tmp })
      const monitor = createHostMonitor({ ctx: host.ctx, dataDir: tmp })
      const agent = host.makeAgent('session-monitor-1')
      const active = monitor.activate({
        agent,
        sessionId: 'session-monitor-1',
        runId: 'run-monitor-1',
        mode: 'full',
        experts: { curator: true, optimizer: true },
        messageId: 'msg-monitor-1',
      })
      t.eq(active?.tier, 'full-power', 'activate 返回全力档')
      t.eq(active?.experts?.curator && active?.experts?.optimizer, true, 'activate 记录两位专家')
      const mask = host.maskOf(agent)
      t.ok(mask && Array.isArray(mask.filter.allow), '当前 Agent 安装 allow mask')
      t.ok(mask.filter.allow.includes('wb_write') && mask.filter.allow.includes('read'), 'mask 放行 wb_write/read')
      t.eq(mask.filter.allow.includes('pwsh'), false, 'mask 不含原生 shell')
      t.eq(mask.filter.allow.includes('web_search'), false, 'mask 不含 web_*')
      t.eq(mask.filter.allow.includes('write'), false, '全量 mask 不含原生 write')
      t.ok(host.guards.size === 1, 'Host root 注册了一条 monotonic guard')

      t.eq(host.guard({ agent, name: 'wb_write', arguments: {} }), undefined, 'guard 放行 wb_write')
      const denied = host.guard({ agent, name: 'pwsh', arguments: { command: 'ls' } })
      t.ok(typeof denied === 'string' && denied.includes('Host 监控'), 'guard 硬拒 pwsh 并说明 Host 监控')
      t.eq(host.guard({ agent, name: 'web_search', arguments: {} }) !== undefined, true, 'guard 拒绝 web_search')

      const logText = fs.readFileSync(path.join(tmp, 'host-monitor.jsonl'), 'utf8')
      t.ok(logText.includes('"event":"activate"') && logText.includes('"event":"tool"'), '监控日志记录 activate 与工具调用')
      t.ok(logText.includes('"tool":"wb_write"') && logText.includes('"allowed":true'), '监控日志记录放行的工具')
      t.ok(logText.includes('"tool":"pwsh"') && logText.includes('"allowed":false'), '监控日志记录被拒的工具')

      host.emit('session/event', { id: 'session-monitor-1' }, { type: 'user/message', data: { id: 'msg-monitor-1' } })
      t.eq(monitor.activeFor('session-monitor-1')?.delivered, true, 'worldbook 消息接纳后标记 delivered')
      host.emit('session/event', { id: 'session-monitor-1' }, { type: 'turn/end', data: {} })
      t.eq(monitor.activeFor('session-monitor-1'), null, '该轮 turn/end 后释放监控/白名单')
      t.eq(mask.disposed, true, '释放时调用 mask disposer')
      t.eq(host.guard({ agent, name: 'pwsh', arguments: {} }), undefined, '释放后再调 pwsh 不再被 Host 监控拦')
      const state = JSON.parse(fs.readFileSync(path.join(tmp, 'host-monitor.json'), 'utf8'))
      t.eq(state.active.length, 0, '状态文件 active 已清空')
      t.ok(state.history.some((row) => row.sessionId === 'session-monitor-1' && row.releaseReason === 'turn-end'), '状态历史记录 turn-end 释放原因')

      // 快速档：允许原生写但禁 wb_write；mask 在再次 activate 时替换旧 mask。
      monitor.activate({ agent, sessionId: 'session-monitor-1', runId: 'run-quick-1', mode: 'light', experts: { curator: true }, messageId: 'msg-quick-1' })
      const quickMask = host.maskOf(agent)
      t.ok(quickMask && quickMask.filter.allow.includes('write') && !quickMask.filter.allow.includes('wb_write'), '快速档 mask 允许原生 write、禁 wb_write')
      t.eq(probeQuick(host, agent), true, '快速档 guard 拒绝 wb_write')
      monitor.release('session-monitor-1', 'manual')

      // 缺 getAll 时退回 guard-only：仍安装 guard 且能按档位拒绝，但不装 allow mask。
      const noListHost = makeHost({ dataDir: path.join(tmp, 'no-list'), listTools: false })
      const noListMonitor = createHostMonitor({ ctx: noListHost.ctx, dataDir: path.join(tmp, 'no-list') })
      const agent2 = noListHost.makeAgent('session-monitor-2')
      const rec2 = noListMonitor.activate({ agent: agent2, sessionId: 'session-monitor-2', mode: 'full', experts: null, messageId: 'm2' })
      t.eq(noListHost.maskOf(agent2), undefined, '无法枚举工具时不装 allow mask（guard-only 降级）')
      t.eq(rec2?.mask, 'guard-only', '记录 guard-only 降级')
      t.eq(noListHost.guard({ agent: agent2, name: 'pwsh', arguments: {} }) !== undefined, true, 'guard-only 仍能硬拒原生 shell')
      noListMonitor.dispose()

      // 专家子代理自动监控：agent/created 时按 preset 认出专家并装 full/optimize 白名单。
      const autoHost = makeHost({ dataDir: path.join(tmp, 'auto-expert') })
      const autoMonitor = createHostMonitor({
        ctx: autoHost.ctx,
        dataDir: path.join(tmp, 'auto-expert'),
        presetOfAgent: (agent) => agent.presetId ?? null,
      })
      const expertChild = autoHost.makeAgent('session-expert-child')
      expertChild.presetId = 'worldbook-optimizer'
      autoHost.emit('agent/created', { agent: expertChild })
      t.eq(autoMonitor.activeFor('session-expert-child')?.auto, true, '专家子代理在 agent/created 自动获得 Host 监控')
      t.eq(autoMonitor.activeFor('session-expert-child')?.tier, 'optimize', '仅优化 preset 自动映射为独立优化任务档')
      t.eq(autoMonitor.activeFor('session-expert-child')?.delivered, true, '自动监控标记为已投递（首轮 turn/end 可释放）')
      t.eq(autoMonitor.activeFor('session-expert-child')?.role, 'optimizer', '优化 preset 自动监控带 optimizer 角色')
      t.eq(expertChild.ctx.tools.getAll ? autoHost.maskOf(expertChild)?.filter?.allow?.includes('pwsh') : true, false, '专家子代理 mask 不放行原生 shell')
      t.eq(autoHost.maskOf(expertChild)?.filter?.allow?.includes('wb_write'), false, '优化子代理 mask 不放行 wb_write')
      t.eq(autoHost.guard({ agent: expertChild, name: 'wb_write', arguments: {} }) !== undefined, true, '优化子代理 guard 拒绝 wb_write')
      autoHost.emit('session/event', { id: 'session-expert-child' }, { type: 'turn/end', data: {} })
      t.eq(autoMonitor.activeFor('session-expert-child'), null, '专家子代理首轮结束自动释放 Host 监控')
      t.eq(autoHost.maskOf(expertChild)?.disposed, true, '专家子代理释放时解除 mask')
      autoMonitor.dispose()
      monitor.dispose()
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}

function probeQuick(host, agent) {
  return host.guard({ agent, name: 'wb_write', arguments: {} }) !== undefined
}
