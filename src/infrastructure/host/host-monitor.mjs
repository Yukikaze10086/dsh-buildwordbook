// 面板 Host 监控（2026-12-19）。
//
// 职责：
//   1. 每次委托按「运行档位」给当前 Agent 安装 DSH 工具白名单（ctx.tools.restrict({allow})），
//      并在 Agent 的运行时上下文 `agent.ctx.tools.guard()` 上记录/拒绝每次工具调用；
//   2. 把档位状态与调用审计落在插件数据目录（host-monitor.json / host-monitor.jsonl）；
//   3. 在一条 `user/message`（source.kind=worldbook，消息 id 匹配）被接纳后，于该轮 `turn/end`
//      自动释放限制；插件卸载/Agent 销毁/再次委托也会释放。
//
// 该模块不 import DSH：真实 Host 传入 ctx，单测传最小假 ctx 即可。
import fs from 'node:fs'
import path from 'node:path'
import { checkSingleExpertFinalize } from './single-expert-check.mjs'
import {
  TIERS,
  allowedVisibleTools,
  quickActionAllowed,
  resolveRunTier,
  toolAllowed,
} from '../../domain/policy/index.mjs'

export const HOST_MONITOR_STATE_FILE = 'host-monitor.json'
export const HOST_MONITOR_LOG_FILE = 'host-monitor.jsonl'
/** 手动轨道的待命记录保留时间：生成任务书后 2 小时内粘贴仍可被识别。 */
export const MANUAL_ARM_TTL_MS = 2 * 60 * 60 * 1000

function messageTextOf(data) {
  if (typeof data === 'string') return data
  if (!data || typeof data !== 'object') return ''
  if (typeof data.text === 'string') return data.text
  const parts = []
  for (const source of [data.content, data.message?.content]) {
    if (Array.isArray(source)) for (const block of source) if (typeof block?.text === 'string') parts.push(block.text)
  }
  if (typeof data.message?.text === 'string') parts.push(data.message.text)
  return parts.join('\n')
}

/** 从 DSH Agent 取会话 id（兼容 Agent.id 与 agent.session.header.id）。 */
export function sessionIdOfAgent(agent) {
  return (
    agent?.session?.id ??
    agent?.session?.header?.id ??
    agent?.id ??
    null
  )
}

function argKeysOf(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return []
  return Object.keys(args).slice(0, 24)
}

/**
 * 创建 Host 监控器。ctx 可为假对象；缺少 tools/on 时只做状态与审计降级。
 * @param {object} options
 * @param {object|null} options.ctx Host root context（tools.get/guard、on('session/event'|'agent/disposed')）
 * @param {string} options.dataDir 插件数据目录（必须在工作区之外）
 * @param {string|null} options.homeDir 预留
 * @param {(level:string,msg:string)=>void} options.log
 * @param {(agent:object)=>string|null} [options.presetOfAgent] 读取 Agent 的 preset id（用于自动监控专家子代理）
 */
export function createHostMonitor({ ctx = null, dataDir = null, log = () => {}, presetOfAgent = null, studioDir = '大肥鱼工作室' } = {}) {
  const active = new Map() // sessionId -> { ...public, disposeMask }
  const manualPending = new Map() // sessionId -> 生成并复制指令后待命的手动轨道（含标记）
  const stateFile = dataDir ? path.join(dataDir, HOST_MONITOR_STATE_FILE) : null
  const logFile = dataDir ? path.join(dataDir, HOST_MONITOR_LOG_FILE) : null
  let history = []
  let disposed = false
  let guardDispose = null
  let sessionEventsOff = null
  let agentDisposedOff = null
  let agentCreatedOff = null

  function ensureDir() {
    if (!dataDir) return false
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      return true
    } catch {
      return false
    }
  }

  function publicEntry(entry, extra = {}) {
    return {
      sessionId: entry.sessionId,
      runId: entry.runId ?? null,
      messageId: entry.messageId ?? null,
      mode: entry.mode,
      tier: entry.tier,
      tierLabel: entry.tierLabel,
      experts: entry.experts,
      expertsLabel: entry.expertsLabel,
      role: entry.role ?? null,
      startedAt: entry.startedAt,
      delivered: Boolean(entry.delivered),
      auto: entry.auto === true,
      releasedAt: entry.releasedAt ?? null,
      releaseReason: entry.releaseReason ?? null,
      toolCount: entry.toolCount ?? 0,
      mask: entry.mask ?? 'none',
      finalizeCheck: entry.finalizeCheck ?? null,
      ...extra,
    }
  }

  function appendLog(entry) {
    if (!logFile) return
    try {
      if (!ensureDir()) return
      fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, 'utf8')
      if (fs.statSync(logFile).size > 2_000_000) {
        // 只保留尾部；不做日志轮转目录，避免工作区外多文件。
        const tail = fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).slice(-2000).join('\n') + '\n'
        fs.writeFileSync(logFile, tail, 'utf8')
      }
    } catch {
      /* 审计写不进去不能拖垮当前工具调用 */
    }
  }

  function persist() {
    if (!stateFile || !ensureDir()) return
    const body = {
      version: 1,
      updatedAt: new Date().toISOString(),
      active: [...active.values()].map((entry) => publicEntry(entry)),
      history: history.slice(-50),
    }
    try {
      const tmp = `${stateFile}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
      fs.renameSync(tmp, stateFile)
    } catch {
      try {
        fs.writeFileSync(stateFile, `${JSON.stringify(body)}\n`, 'utf8')
      } catch {
        /* 状态落盘失败不影响内存态 */
      }
    }
  }

  /** 清空会话上的限制与监控计时（不写 history 的底层清理）。 */
  function detach(sessionId, reason) {
    const entry = active.get(sessionId)
    if (!entry) return null
    active.delete(sessionId)
    try {
      if (typeof entry.disposeMask === 'function') entry.disposeMask()
    } catch (error) {
      log('warn', `[worldbook] 释放 ${sessionId} 工具限制失败：${error?.message ?? error}`)
    }
    entry.releasedAt = new Date().toISOString()
    entry.releaseReason = reason
    if ((entry.role === 'curator' || entry.role === 'optimizer') && !entry.finalizeCheck) {
      try {
        entry.finalizeCheck = checkSingleExpertFinalize({
          cwd: entry.agentCwd ?? null,
          role: entry.role,
          since: entry.startedAt,
          studioDir,
        })
      } catch (error) {
        entry.finalizeCheck = { ok: false, role: entry.role, reason: 'check-failed', error: String(error?.message ?? error) }
      }
    }
    history.push(publicEntry(entry))
    if (history.length > 50) history = history.slice(-50)
    return entry
  }

  function release(sessionId, reason = 'manual') {
    const entry = detach(sessionId, reason)
    if (!entry) return null
    if (typeof entry.onRelease === 'function') {
      try { entry.onRelease({ entry: publicEntry(entry), reason }) } catch (error) { log('warn', `[worldbook] onRelease 回调失败：${error?.message ?? error}`) }
    }
    appendLog({
      event: 'release',
      sessionId,
      runId: entry.runId ?? null,
      tier: entry.tier,
      reason,
    })
    if (entry.finalizeCheck) {
      appendLog({ event: 'finalize-check', sessionId, runId: entry.runId ?? null, role: entry.role, ...entry.finalizeCheck })
    }
    persist()
    return publicEntry(entry)
  }

  /** 尽最大努力列出当前 Agent 实际继承的工具；失败返回 null（走 guard-only）。 */
  function visibleToolNames(agent) {
    const attempts = []
    if (ctx?.tools && typeof ctx.tools.getAll === 'function') attempts.push(() => ctx.tools.getAll(agent))
    if (agent?.ctx?.tools && typeof agent.ctx.tools.getAll === 'function') {
      attempts.push(() => agent.ctx.tools.getAll(agent))
      attempts.push(() => agent.ctx.tools.getAll())
    }
    for (const attempt of attempts) {
      try {
        const list = attempt()
        if (Array.isArray(list) && list.length > 0) {
          return [...new Set(list.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean))]
        }
      } catch {
        /* 换下一种取法 */
      }
    }
    return null
  }

  /**
   * 激活一次委托的档位限制；同会话旧限制先释放。失败不抛出（返回 null 或降级记录）。
   */
  function activate({ agent, sessionId = null, runId = null, mode = 'full', experts = null, messageId = null, auto = false, role = null, onRelease = null } = {}) {
    if (!agent) return null
    const sid = sessionId ?? sessionIdOfAgent(agent)
    if (!sid) return null
    if (active.has(sid)) release(sid, 'replace')
    const plan = resolveRunTier({ mode, experts })
    const roleValue = role ?? (plan.tier === TIERS.OPTIMIZE && plan.experts?.optimizer ? 'optimizer' : null)
    const names = visibleToolNames(agent)
    let allowedNames = null
    let mask = 'guard-only'
    let disposeMask = null
    if (names !== null) {
      allowedNames = allowedVisibleTools(plan.tier, names, { role: roleValue })
      try {
        if (typeof agent?.ctx?.tools?.restrict === 'function') {
          // 若一个都不允许，用 deny 全部（allow:[] 的合法性依赖宿主版本）。
          const filter = allowedNames.length === 0 ? { deny: names } : { allow: allowedNames }
          disposeMask = agent.ctx.tools.restrict(filter)
          mask = allowedNames.length === 0 ? 'deny-all' : 'allow'
        }
      } catch (error) {
        log('warn', `[worldbook] 安装 ${plan.tier} 工具限制失败（${error?.message ?? error}），退回 guard-only`)
        mask = 'guard-only'
        disposeMask = null
      }
    }
    const entry = {
      sessionId: sid,
      runId,
      messageId,
      mode: plan.mode,
      tier: plan.tier,
      tierLabel: plan.tierLabel,
      experts: plan.experts,
      expertsLabel: plan.expertsLabel,
      role: roleValue,
      agentCwd: agent?.session?.header?.cwd ?? agent?.session?.cwd ?? agent?.cwd ?? null,
      auto: auto === true,
      startedAt: new Date().toISOString(),
      delivered: auto === true,
      toolCount: allowedNames ? allowedNames.length : 0,
      mask,
      disposeMask,
      onRelease: typeof onRelease === 'function' ? onRelease : null,
      allowedNames: allowedNames ?? null,
    }
    active.set(sid, entry)
    appendLog({
      event: 'activate',
      sessionId: sid,
      runId,
      messageId,
      tier: plan.tier,
      experts: plan.experts,
      toolCount: entry.toolCount,
      mask,
    })
    persist()
    return publicEntry(entry)
  }

  /** 手动轨道：生成并复制指令后先待命，只有下一条含轨道标记的 user/message 才激活 mask。 */
  function armManual({ agent, sessionId = null, runId = null, marker = null, mode = 'full', experts = null, role = null } = {}) {
    if (!agent || !marker) return null
    const sid = sessionId ?? sessionIdOfAgent(agent)
    if (!sid) return null
    const armedAt = new Date().toISOString()
    manualPending.set(sid, { agent, sessionId: sid, runId, marker: String(marker), mode, experts, role, armedAt })
    appendLog({ event: 'arm-manual', sessionId: sid, runId, marker: String(marker).slice(0, 80), mode })
    return { sessionId: sid, runId: runId ?? null, marker: String(marker), mode, armedAt }
  }

  function disarmManual(sessionId = null) {
    if (sessionId == null) { manualPending.clear(); return true }
    return manualPending.delete(sessionId)
  }
  /** 记录 worldbook 消息已被会话接纳（用于准确等待该轮 turn/end）。 */
  function markDelivered(sessionId, messageId = null) {
    const entry = active.get(sessionId)
    if (!entry) return false
    if (messageId !== null && entry.messageId !== null && String(messageId) !== String(entry.messageId)) return false
    if (!entry.delivered) {
      entry.delivered = true
      appendLog({ event: 'delivered', sessionId, runId: entry.runId ?? null, messageId: entry.messageId ?? null })
      persist()
    }
    return true
  }

  function activeFor(sessionId) {
    const entry = active.get(sessionId)
    return entry ? publicEntry(entry) : null
  }

  function status() {
    return {
      active: [...active.values()].map((entry) => publicEntry(entry)),
      history: history.slice(-10),
      guardInstalled: Boolean(guardDispose),
      manualPending: [...manualPending.values()].map((row) => ({ sessionId: row.sessionId, runId: row.runId ?? null, marker: row.marker, mode: row.mode, armedAt: row.armedAt })),
      logFile: logFile ? path.basename(logFile) : null,
    }
  }

  function releaseAll(reason = 'dispose') {
    for (const sid of [...active.keys()]) release(sid, reason)
  }

  function dispose() {
    if (disposed) return
    disposed = true
    manualPending.clear()
    releaseAll('dispose')
    try {
      guardDispose?.()
    } catch {
      /* ignore */
    }
    guardDispose = null
    try {
      sessionEventsOff?.()
    } catch {
      /* ignore */
    }
    sessionEventsOff = null
    try {
      agentDisposedOff?.()
    } catch {
      /* ignore */
    }
    agentDisposedOff = null
    try {
      agentCreatedOff?.()
    } catch {
      /* ignore */
    }
    agentCreatedOff = null
  }

  // 工具调用统一审计 + 硬拒绝（即使 Agent 用了 agent-local 覆盖/没有被 allow mask 隐藏）。
  if (ctx?.tools && typeof ctx.tools.guard === 'function') {
    try {
      guardDispose = ctx.tools.guard((exec) => {
        const sid = sessionIdOfAgent(exec?.agent)
        if (!sid) return undefined
        const entry = active.get(sid)
        if (!entry) return undefined
        const tool = String(exec?.name ?? '')
    const allowedByTier = toolAllowed(entry.tier, tool, { role: entry.role }) && quickActionAllowed(tool, exec?.arguments, { role: entry.role, tier: entry.tier })
        appendLog({
          event: 'tool',
          sessionId: sid,
          runId: entry.runId ?? null,
          tier: entry.tier,
          tool,
          allowed: allowedByTier,
          argKeys: argKeysOf(exec?.arguments),
        })
        if (allowedByTier) return undefined
        const why =
          entry.tier === TIERS.QUICK
            ? `快速模式只允许原生 read/glob/grep/write/edit/apply_patch 与只读 wb_* 工具；${tool} 不在本次快速任务白名单内`
            : `${entry.tierLabel} 只允许 read/glob/grep/ask_user_question 与 wb_*/book_* 工具；${tool} 不在本次白名单内`
        return `【世界全书助手 · Host 监控】${why}（如需该工具，请切换运行方案或停任务后由用户重新委托）。`
      })
    } catch (error) {
      log('warn', `[worldbook] 安装 Host 工具监控失败：${error?.message ?? error}`)
      guardDispose = null
    }
  }

  if (ctx && typeof ctx.on === 'function') {
    try {
      sessionEventsOff = ctx.on('session/event', (session, event) => {
        const sid = session?.id
        if (!sid) return
        const entry = active.get(sid)
        if (event?.type === 'user/message') {
          // 手动轨道：没有活跃监控时，检查这条用户消息是否带着刚生成任务书的轨道标记。
          if (!entry) {
            const pending = manualPending.get(sid)
            if (pending) {
              const fresh = Date.now() - (Date.parse(pending.armedAt) || 0) <= MANUAL_ARM_TTL_MS
              if (!fresh) {
                manualPending.delete(sid)
              } else if (messageTextOf(event.data).includes(pending.marker)) {
                manualPending.delete(sid)
                activate({
                  agent: pending.agent,
                  sessionId: sid,
                  runId: pending.runId,
                  mode: pending.mode,
                  experts: pending.experts,
                  role: pending.role,
                  messageId: event.data?.id ?? null,
                  auto: false,
                })
                if (event.data?.id != null) markDelivered(sid, event.data.id)
              }
            }
            return
          }
          if (event.data?.id != null) {
            markDelivered(sid, event.data.id)
            return
          }
        }
        if (event?.type === 'turn/end' && entry.delivered) {
          release(sid, 'turn-end')
        }
      })
    } catch {
      sessionEventsOff = null
    }
    try {
      agentDisposedOff = ctx.on('agent/disposed', ({ agent } = {}) => {
        const sid = sessionIdOfAgent(agent)
        if (sid) release(sid, 'agent-disposed')
      }, { global: true })
    } catch {
      try {
        agentDisposedOff = ctx.on('agent/disposed', ({ agent } = {}) => {
          const sid = sessionIdOfAgent(agent)
          if (sid) release(sid, 'agent-disposed')
        })
      } catch {
        agentDisposedOff = null
      }
    }
    if (typeof presetOfAgent === 'function') {
      const onAgentCreated = ({ agent } = {}) => {
        try {
          const sid = sessionIdOfAgent(agent)
          if (!sid || active.has(sid)) return
          const preset = presetOfAgent(agent)
          const roleMap = {
            'worldbook-curator': 'curator',
            'worldbook-optimizer': 'optimizer',
            'worldbook-optimizer-helper': 'helper',
            'worldbook-completer': 'completer',
            'worldbook-source-reader': 'source-reader',
            'worldbook-enhancement-page-builder': 'enhancement-page-builder',
          }
          // D5.6：source-reader 也纳入自动监控。
          if (!roleMap[preset]) return
          activate({
            agent,
            sessionId: sid,
            runId: null,
            mode: 'full',
            experts: preset === 'worldbook-curator'
              ? { curator: true, optimizer: false }
              : preset === 'worldbook-optimizer'
                ? { curator: false, optimizer: true }
                : { curator: false, optimizer: false },
            messageId: null,
            auto: true,
            role: roleMap[preset],
          })
        } catch (error) {
          log('warn', `[worldbook] 专家子代理自动监控失败：${error?.message ?? error}`)
        }
      }
      try {
        agentCreatedOff = ctx.on('agent/created', onAgentCreated, { global: true })
      } catch {
        try {
          agentCreatedOff = ctx.on('agent/created', onAgentCreated)
        } catch {
          agentCreatedOff = null
        }
      }
    }
  }

  /** D5.6：受监控的专家角色启动前预检；缺 Host guard 时拒绝启动。 */
  function preflightRole(role) {
    if (role !== 'source-reader' && role !== 'enhancement-page-builder') return { ok: true }
    if (!guardDispose) return { ok: false, reason: 'host-guard-unavailable' }
    return { ok: true }
  }

  return {
    activate,
    armManual,
    disarmManual,
    preflightRole,
    release,
    releaseAll,
    markDelivered,
    activeFor,
    status,
    dispose,
    dataDir,
  }
}
