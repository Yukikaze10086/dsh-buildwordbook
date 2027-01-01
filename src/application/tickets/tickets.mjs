// 工作票与并发锁（2026-12-02，第四维）。
//
// 第三维（写租约）是**全局**的：`acquireLock('.write.lock')` 同一时刻只允许一个写者，
// 粒度是"整个工作区"。多 agent 并行时它有两个毛病：
//   ① 一个 agent 写 A 文件，另一个想写毫不相干的 B 文件，也只能干等；
//   ② 抢不到时只有一句 LOCKED，agent 不知道"是谁在写、我要等多久、我还能先干点什么"。
//
// 第四维把锁细化到**具体文件**，并给等待者一个可解释的位置。
//
// **票簿放在插件侧**（`<dataDir>/写票.json`，与 bindings.json / unlock.json 同层），
// 不在工作区里 —— 于是它天然跨工作区共享，所以每张票都显式记 **cwd**，
// 键用「文档绝对路径」（= cwd + 组目录 + 文件名）就自动区分了工作区与组：
//
//   · 领票（claim）：空闲就发；被占就排队，并告诉它是第 N 位、谁占着、还要等哪一次写完；
//   · 核销（release）：放票 + 记一笔历史（**checkedIn: true**），队首自动标"预备"；
//   · 热冲突（30 分钟窗口）：同一设定名在 30 分钟内被别人改过 → 把那次**改了什么**
//     （diff 摘要 + reason + 人 + 时间）附回去；内容一模一样就只提示"可能重复"；
//     超过 30 分钟一律不提示（窗口外就是正常改稿，不制造噪音）；
//   · 每个文件保留最近 **10 次**写入（设定名 + 时间 + hash + reason + diff 摘要）。
//
// 边界：票只作用于 `wb_write` 这类"写条目文件"的入口；宿主原生 read/pwsh 不经过这里
// （那部分由 core/native-audit.mjs 计数）。票管**准入与排队**，实际落盘仍走全局写租约。

import { CODES, wbError } from '../../kernel/index.mjs'
import { buildWorldbookMessage } from '../../domain/experts/index.mjs'
import { portOf } from '../../ports/index.mjs'

const TICKETS_FILE = '写票.json'
/** 票的有效期：持有者崩了也不能把文件永久锁死。一次写入远小于这个时间。 */
const HOLDER_TTL_MS = 5 * 60 * 1000
const HOLDER_RENEW_LIMIT = 1
const HOLDER_RENEW_EXTRA_MS = 5 * 60 * 1000
/** 热冲突窗口：30 分钟内的同一设定名改写才提示；更久一律不提示。 */
export const CONFLICT_WINDOW_MS = 30 * 60 * 1000
/** 每个文件保留最近几次写入（够做长期对比，又不至于把 json 撑大）。 */
export const HISTORY_KEEP = 10
/**
 * 排队项的有效期（2026-12-03，C6）。
 *
 * 持有者有 TTL，排队者却没有：会话崩了/换了工作区，它的排队行会**永远**留在票簿里，
 * 后来者的「你排第 N 位」就越排越离谱，json 也只增不减。这里给排队项同等的过期时间。
 */
export const WAITING_TTL_MS = 30 * 60 * 1000
/** 快速模式的工作区操作票：20 分钟，可续一次（再 +20 分钟）。 */
export const WORKSPACE_TICKET_TTL_MS = 20 * 60 * 1000
export const WORKSPACE_TICKET_LABEL = '工作区操作票'

/** 剔掉过期排队项（当前会话自己的保留，免得刚排上就被清）。 */
function pruneWaiting(entry, { now, sessionId = null } = {}) {
  if (!Array.isArray(entry?.waiting)) return 0
  const before = entry.waiting.length
  entry.waiting = entry.waiting.filter(
    (row) => String(row.sessionId) === String(sessionId ?? '') || now - (Date.parse(row.at ?? '') || 0) <= WAITING_TTL_MS,
  )
  return before - entry.waiting.length
}

/**
 * 票簿路径：**插件数据目录**（工作区之外）。
 * 2026-12-03 用户决断：删掉 `?? paths.logs` 的回退 —— 票一旦能落到工作区，
 * agent 就能直接改 JSON 伪造"我持有票"，插件层再校验 wb_* 参数也没用。
 * 拿不到安全目录 → 返回 null，领票时直接拒（见 claimTicket）。
 */
function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port?.safeControlFile) return null
  return port
}
function pluginDbOf(context) {
  const port = context?.ports?.pluginDb
  if (!port?.openPluginDb) throw new Error('缺少插件数据库端口（context.ports.pluginDb）。')
  return port
}

export function ticketsFileOf(context) {
  const port = filePortOf(context)
  return port ? port.safeControlFile(context, TICKETS_FILE) : null
}

/** 票簿必须可写；不可写就拒（fail closed），绝不降级到工作区。 */
function requireTicketsFile(context) {
  const file = ticketsFileOf(context)
  if (!file) {
    throw wbError(CODES.CONTROL_DIR_UNSAFE, '领票失败：插件数据目录不安全（缺失或落在工作区内）。', {
      hint: '票簿必须在工作区之外（<dataDir>/写票.json）。请检查 profile 里插件的 dataDir。',
    })
  }
  return file
}

/** 票的键：文档**绝对**路径 —— 自带 cwd 与组目录，跨工作区不会撞。 */
function ticketKeyOf(context, fileRel) {
  const docs = context?.paths?.docs ?? context?.dirs?.docs ?? ''
  const port = filePortOf(context)
  return port.resolve(docs, String(fileRel ?? '')).split(port.sep).join('/')
}

function readStore(context) {
  const file = ticketsFileOf(context)
  const empty = { version: 1, files: {} }
  if (!file) return empty
  try {
    const pluginDb = pluginDbOf(context)
    const db = pluginDb.openPluginDb({ dataDir: filePortOf(context).dirname(file), roots: context.cwd ? [context.cwd] : [] })
    try {
      importLegacyStore(db, context)
      return pluginDb.loadWorkTicketStore(db)
    } finally {
      pluginDb.closePluginDb(db)
    }
  } catch {
    return empty
  }
}

/** 一次性导入旧版 写票.json；DB 已有数据时不再导入。 */
function importLegacyStore(db, context) {
  const pluginDb = pluginDbOf(context)
  const port = filePortOf(context)
  const current = pluginDb.loadWorkTicketStore(db)
  if (Object.keys(current.files ?? {}).length > 0) return
  const file = ticketsFileOf(context)
  if (!file || !port.exists(file)) return
  try {
    const parsed = JSON.parse(port.readText(file))
    if (!parsed || typeof parsed !== 'object' || !parsed.files || typeof parsed.files !== 'object') return
    if (Object.keys(parsed.files).length === 0) return
    pluginDb.replaceWorkTicketStore(db, { version: 1, files: parsed.files })
  } catch {
    /* 旧票簿损坏不应影响新库；保留文件供人工排查 */
  }
}

/** 在票锁里做一次读-改-写（跨进程安全）。 */
function withTicketLock(context, fn) {
  const port = filePortOf(context)
  const pluginDb = pluginDbOf(context)
  const lockFile = `${requireTicketsFile(context)}.lock`
  const lock = port.acquireLock({ lockFile })
  try {
    const db = pluginDb.openPluginDb({ dataDir: port.dirname(requireTicketsFile(context)), roots: context.cwd ? [context.cwd] : [] })
    try {
      importLegacyStore(db, context)
      const store = pluginDb.loadWorkTicketStore(db)
      const result = fn(store)
      pluginDb.replaceWorkTicketStore(db, store)
      return result
    } finally {
      pluginDb.closePluginDb(db)
    }
  } finally {
    lock.release()
  }
}

function entryOf(store, key, meta = {}) {
  if (!key) return null
  if (!store.files[key]) store.files[key] = { holder: null, waiting: [], history: [] }
  const entry = store.files[key]
  if (!Array.isArray(entry.waiting)) entry.waiting = []
  if (!Array.isArray(entry.history)) entry.history = []
  // 票簿在插件侧：每条记录都带 cwd（人看诊断时要能知道这是哪个工作区的票）
  if (meta.cwd) entry.cwd = meta.cwd
  if (meta.fileRel) entry.file = meta.fileRel
  return entry
}

function holderAlive(entry, now) {
  if (!entry?.holder) return false
  const at = Date.parse(entry.holder.at ?? '') || 0
  return now - at <= (Number(entry.holder.ttl) || HOLDER_TTL_MS)
}

/** 同文件 + 同设定名 + 窗口内 + 别人写的 → 最近一条（新的在前）。 */
function recentConflict(entry, { targetName, sessionId, now, contentHash = null }) {
  const name = String(targetName ?? '').trim()
  if (!name) return null
  const rows = (entry?.history ?? [])
    .filter((row) => String(row.targetName ?? '').trim() === name)
    .filter((row) => (Date.parse(row.at ?? '') || 0) >= now - CONFLICT_WINDOW_MS)
    .filter((row) => String(row.sessionId ?? '') !== String(sessionId ?? ''))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const row = rows[0] ?? null
  if (!row) return null
  return {
    at: row.at,
    sessionId: row.sessionId,
    reason: row.reason,
    excerpt: row.excerpt,
    diff: row.diff ?? null,
    checkedIn: row.checkedIn !== false,
    targetName: row.targetName ?? null,
    contentHash: row.contentHash ?? null,
    sameContent: Boolean(contentHash) && Boolean(row.contentHash) && String(contentHash) === String(row.contentHash),
  }
}

/** 当前已确认来源清单的指纹（与任务书 manifestDigest 同一算法：sha256(来源路径数组).slice(0,8)）。 */
export function currentManifestDigest(context) {
  const port = filePortOf(context)
  const logs = context?.paths?.logs ?? context?.paths?.work ?? null
  const hash = context?.ports?.hash?.sha256
  if (!port || !logs || typeof hash !== 'function') return null
  try {
    const file = port.join(logs, '来源清单.json')
    if (!port.existsSync(file)) return null
    const raw = port.readFileSync(file, 'utf8')
    const data = JSON.parse(String(raw ?? ''))
    if (!Array.isArray(data?.sources)) return null
    return String(hash(JSON.stringify(data.sources.map((s) => s.path ?? s.url ?? '')))).slice(0, 8)
  } catch { return null }
}
/**
 * 领票。空闲（或持有者自己/已过期）→ granted；被占 → 排队并回位置。
 * @returns {{granted:boolean, ticketId:string|null, queuePosition:number, holder:object|null, recent:object|null, expired?:boolean}}
 */
export function claimTicket({ context, fileRel, sessionId, targetName = null, intent = '', op = null, fields = [], baseRev = null, now = Date.now(), contentHash = null, ttlMs = HOLDER_TTL_MS, renewExtraMs = HOLDER_RENEW_EXTRA_MS, key = null, ticketId = null } = {}) {
  const manifestDigestNow = currentManifestDigest(context)
  const intentMeta = intent && typeof intent === 'object'
    ? { op: intent.op ?? op ?? null, fields: Array.isArray(intent.fields) ? intent.fields : fields, baseRev: intent.baseRev ?? baseRev ?? null, summary: String(intent.summary ?? '').slice(0, 240) }
    : { op, fields: Array.isArray(fields) ? fields : [], baseRev, summary: String(intent ?? '').trim().slice(0, 240) }
  const intentText = intentMeta.summary || String(intent ?? '').trim().slice(0, 240)
  return withTicketLock(context, (store) => {
    const resolvedKey = key ?? ticketKeyOf(context, fileRel)
    const entry = entryOf(store, resolvedKey, { cwd: context?.cwd ?? context?.paths?.cwd, fileRel })
    if (!entry) return { granted: false, ticketId: null, queuePosition: 0, holder: null, recent: null }

    // 2026-12-03（C6）：排队项也会过期，先清再算位置
    pruneWaiting(entry, { now, sessionId })

    let expired = false
    if (entry.holder && !holderAlive(entry, now)) {
      entry.holder = null
      expired = true
    }

    // 显式 ticketId（wb_ticket claim 后传入）：只校验并复用，不自动重领/不静默降级。
    if (ticketId) {
      if (!entry.holder) {
        return { granted: false, ticketId: null, code: 'TICKET_EXPIRED', queuePosition: 0, holder: null, recent: null, expired: true }
      }
      if (String(entry.holder.ticketId) !== String(ticketId) || String(entry.holder.sessionId) !== String(sessionId ?? 'default')) {
        return { granted: false, ticketId: null, code: 'TICKET_MISMATCH', queuePosition: 0, holder: entry.holder, recent: null, expired }
      }
      if (manifestDigestNow && entry.holder.manifestDigest && String(manifestDigestNow) !== String(entry.holder.manifestDigest)) {
        return { granted: false, ticketId: null, code: 'BASELINE_STALE', queuePosition: 0, holder: entry.holder, recent: null, expired, manifestDigest: manifestDigestNow, claimedManifestDigest: entry.holder.manifestDigest }
      }
      return {
        granted: true,
        reused: true,
        ticketId: entry.holder.ticketId,
        queuePosition: 0,
        holder: null,
        ttl: entry.holder.ttl,
        expiresAt: new Date((Date.parse(entry.holder.at) || now) + Number(entry.holder.ttl ?? HOLDER_TTL_MS)).toISOString(),
        recent: recentConflict(entry, { targetName, sessionId, now, contentHash }),
        expired,
        manifestDigest: manifestDigestNow,
      }
    }

    if (!entry.holder || String(entry.holder.sessionId) === String(sessionId)) {
      entry.holder = {
        ticketId: `t-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        sessionId: String(sessionId ?? 'default'),
        cwd: context?.cwd ?? context?.paths?.cwd ?? null,
        at: new Date(now).toISOString(),
        ttl: Number(ttlMs) > 0 ? Number(ttlMs) : HOLDER_TTL_MS,
        renewExtraMs: Number(renewExtraMs) > 0 ? Number(renewExtraMs) : HOLDER_RENEW_EXTRA_MS,
        renewals: 0,
        targetName,
        manifestDigest: manifestDigestNow,
        intent: intentText,
        intentMeta,
        checkedIn: false,
      }
      entry.waiting = entry.waiting.filter((row) => String(row.sessionId) !== String(sessionId))
      return { granted: true, ticketId: entry.holder.ticketId, queuePosition: 0, holder: null, ttl: entry.holder.ttl, expiresAt: new Date(now + entry.holder.ttl).toISOString(), manifestDigest: manifestDigestNow, recent: recentConflict(entry, { targetName, sessionId, now, contentHash }), expired }
    }

    // 被占：排队（同会话不重复排队），并告诉它排第几
    if (!entry.waiting.some((row) => String(row.sessionId) === String(sessionId))) {
      entry.waiting.push({ sessionId: String(sessionId ?? 'default'), cwd: context?.cwd ?? null, at: new Date(now).toISOString(), targetName, intent: intentText, intentMeta, ready: false, notifiedAt: null })
    }
    const position = entry.waiting.findIndex((row) => String(row.sessionId) === String(sessionId)) + 1
    const recent = recentConflict(entry, { targetName, sessionId, now, contentHash })
    return { granted: false, ticketId: null, queuePosition: position || entry.waiting.length, holder: entry.holder, recent, expired }
  })
}

/** 工作票 v2 基础：同一持有者最多续票一次，每次只在原到期时间上延长 5 分钟。 */
export function renewTicket({ context, fileRel, sessionId, now = Date.now(), key = null } = {}) {
  if (!ticketsFileOf(context)) return { renewed: false, reason: 'unsafe-control-dir' }
  return withTicketLock(context, (store) => {
    const resolvedKey = key ?? ticketKeyOf(context, fileRel)
    const entry = entryOf(store, resolvedKey)
    const holder = entry?.holder
    if (!holder || String(holder.sessionId) !== String(sessionId)) return { renewed: false, reason: 'not-holder' }
    if (!holderAlive(entry, now)) return { renewed: false, reason: 'expired' }
    const used = Number(holder.renewals ?? 0)
    if (used >= HOLDER_RENEW_LIMIT) return { renewed: false, reason: 'limit' }
    holder.renewals = used + 1
    holder.ttl = Number(holder.ttl ?? HOLDER_TTL_MS) + Number(holder.renewExtraMs ?? HOLDER_RENEW_EXTRA_MS)
    holder.renewedAt = new Date(now).toISOString()
    return {
      renewed: true,
      renewals: holder.renewals,
      ttl: holder.ttl,
      expiresAt: new Date(Date.parse(holder.at) + holder.ttl).toISOString(),
    }
  })
}

/**
 * 核销：放票 + 记一笔历史（只在真的写成功时调用）+ 把队首那一张"预备"给它。
 * @returns {{released:boolean, promoted:string|null, waiting:number}}
 */
export function releaseTicket({
  context,
  fileRel,
  sessionId,
  committed = false,
  targetName = null,
  contentHash = null,
  reason = '',
  excerpt = '',
  diff = '',
  now = Date.now(),
  key = null,
  fieldOps = [],
  ticketId = null,
} = {}) {
  // 核销在 finally 里调用：**不能抛**（否则会盖住原始错误），拿不到安全目录就静默跳过
  if (!ticketsFileOf(context)) return { released: false, promoted: null, waiting: 0, unsafe: true }
  return withTicketLock(context, (store) => {
    const resolvedKey = key ?? ticketKeyOf(context, fileRel)
    const entry = entryOf(store, resolvedKey)
    if (!entry) return { released: false, promoted: null, waiting: 0 }
    if (ticketId && entry.holder && String(entry.holder.ticketId) !== String(ticketId)) {
      return { released: false, promoted: null, waiting: entry.waiting?.length ?? 0, mismatch: true }
    }

    if (committed) {
      entry.history.unshift({
        at: new Date(now).toISOString(),
        sessionId: String(sessionId ?? 'default'),
        cwd: context?.cwd ?? context?.paths?.cwd ?? null,
        targetName: targetName ?? null,
        contentHash: contentHash ?? null,
        reason: String(reason ?? '').slice(0, 200),
        excerpt: String(excerpt ?? '').slice(0, 300),
        diff: String(diff ?? '').slice(0, 600),
        fieldOps: Array.isArray(fieldOps) ? fieldOps.map(String).slice(0, 20) : [],
        /** 是否核销：只有真写成功才记历史，所以这里是 true；留字段是给人看报表用的 */
        checkedIn: true,
      })
      entry.history = entry.history.slice(0, HISTORY_KEEP)
    }

    if (entry.holder && String(entry.holder.sessionId) === String(sessionId)) {
      entry.holder.checkedIn = Boolean(committed)
      entry.holder.releasedAt = new Date(now).toISOString()
      entry.holder = null
    }
    // 队首：标记 ready（下次它来写就直接发，不用再排）
    // 2026-12-03（C6）：先把过期的排队行剔掉，别把"预备"发给一个早就走了的会话
    pruneWaiting(entry, { now })
    const next = entry.waiting.find((row) => row.ready !== true) ?? null
    if (next) {
      next.ready = true
      const latest = entry.history[0] ?? null
      let notified = false
      try {
        const agents = context?.ports?.runtime?.state?.hostAgents ?? portOf('runtime')?.state?.hostAgents ?? null
        const agent = typeof agents?.get === 'function' ? agents.get(next.sessionId) : null
        if (agent && typeof agent.followup === 'function') {
          const fileLabel = entry.file ?? resolvedKey
          const text = [
            '【世界全书助手 · 工作票】',
            `「${fileLabel}」的票已轮到你（会话 ${next.sessionId}）。`,
            latest ? `前序持有者 ${latest.sessionId ?? '未知'} 已核销；reason：${latest.reason ?? '(未记录)'}。` : '前一持有者已释放该票。',
            latest?.diff ? `前序变更摘要：\n${latest.diff}` : '',
            latest?.contentHash ? `当前内容 hash：${latest.contentHash}` : '',
            `你排队的意图：${next.intent || '(未记录)'}。`,
            '请先重新读取最新内容，再继续自己的修改；不要直接复用旧正文。',
          ].filter(Boolean).join('\n')
          agent.followup(buildWorldbookMessage({ text, summary: `工作票轮转：${fileLabel}`, taskId: 'work-ticket', author: 'plugin' }))
          next.notifiedAt = new Date(now).toISOString()
          notified = true
        }
      } catch { /* 通知失败不阻断放票；下次领取时仍可重试 */ }
      if (!notified) next.notifiedAt = next.notifiedAt ?? null
    }
    return { released: true, promoted: next?.sessionId ?? null, waiting: entry.waiting.length }
  })
}

/** wb_ticket adjust：更新持有者/排队项的意图，不延长租约。 */
export function adjustTicket({ context, fileRel, sessionId, ticketId = null, intent = {}, now = Date.now(), key = null } = {}) {
  if (!ticketsFileOf(context)) return { adjusted: false, reason: 'unsafe-control-dir' }
  return withTicketLock(context, (store) => {
    const resolvedKey = key ?? ticketKeyOf(context, fileRel)
    const entry = entryOf(store, resolvedKey)
    const meta = intent && typeof intent === 'object'
      ? { op: intent.op ?? null, fields: Array.isArray(intent.fields) ? intent.fields : [], baseRev: intent.baseRev ?? null, summary: String(intent.summary ?? '').slice(0, 240) }
      : { op: null, fields: [], baseRev: null, summary: String(intent ?? '').trim().slice(0, 240) }
    const text = meta.summary || String(intent ?? '').trim().slice(0, 240)
    if (entry.holder && String(entry.holder.sessionId) === String(sessionId)) {
      if (ticketId && String(entry.holder.ticketId) !== String(ticketId)) return { adjusted: false, reason: 'ticket-mismatch' }
      entry.holder.intent = text
      entry.holder.intentMeta = meta
      return { adjusted: true, role: 'holder', ticketId: entry.holder.ticketId, intent: meta }
    }
    const row = entry.waiting.find((item) => String(item.sessionId) === String(sessionId))
    if (row) {
      row.intent = text
      row.intentMeta = meta
      return { adjusted: true, role: 'waiting', ticketId: null, intent: meta }
    }
    return { adjusted: false, reason: 'not-holder', at: new Date(now).toISOString() }
  })
}
/**
 * 「这次改了什么」的行级摘要（给后来者看的，不是严格 diff）。
 *
 * 为什么要有：两个会话各自**离线**写好了同一设定的修改方案，B 申请票时只看"内容摘要"
 * 不知道 A 到底改了哪几句；有了 +/- 行摘要，B 能在不整篇重读的前提下判断冲突面。
 * 取舍：只做行级集合差（不找最小编辑路径），够用且不会在长条目上算贵。
 */
export function changedSummary(oldText, nextText, maxChars = 600) {
  const before = String(oldText ?? '').split(/\r?\n/)
  const after = String(nextText ?? '').split(/\r?\n/)
  const beforeSet = new Set(before)
  const afterSet = new Set(after)
  const removed = before.filter((line) => line.trim() && !afterSet.has(line))
  const added = after.filter((line) => line.trim() && !beforeSet.has(line))
  if (removed.length === 0 && added.length === 0) return '（无行级差异：可能只改了顺序或空白）'
  const out = []
  for (const line of removed.slice(0, 6)) out.push('-' + line.trim().slice(0, 90))
  for (const line of added.slice(0, 8)) out.push('+' + line.trim().slice(0, 90))
  const more = removed.length + added.length - (Math.min(removed.length, 6) + Math.min(added.length, 8))
  return (out.join(' | ') + (more > 0 ? ` …（还有 ${more} 行）` : '')).slice(0, maxChars)
}

/** 只读快照：给 wb_status / 回执 / 诊断用（含 cwd、票据、是否核销、排队队列）。 */
export function ticketStatus({ context, sessionId = null, now = Date.now() } = {}) {
  // 状态是只读诊断：目录不安全时给空快照 + unsafe 标记，不抛（wb_status 不能因此挂掉）
  if (!ticketsFileOf(context)) return { holders: [], waiting: [], mine: [], unsafe: true }
  const store = readStore(context)
  const mine = []
  const waiting = []
  const holders = []
  for (const [key, entry] of Object.entries(store.files ?? {})) {
    // 2026-12-03（C6）：诊断里不展示已过期的排队项
    pruneWaiting(entry, { now })
    const alive = holderAlive(entry, now)
    if (alive && entry.holder) {
      holders.push({
        file: entry.file ?? key,
        cwd: entry.cwd ?? entry.holder.cwd ?? null,
        ticketId: entry.holder.ticketId ?? null,
        sessionId: entry.holder.sessionId,
        at: entry.holder.at,
        targetName: entry.holder.targetName ?? null,
      })
      if (sessionId && String(entry.holder.sessionId) === String(sessionId)) mine.push({ file: entry.file ?? key, role: 'holder', ticketId: entry.holder.ticketId ?? null, at: entry.holder.at })
    }
    for (const row of entry.waiting ?? []) {
      if (sessionId && String(row.sessionId) === String(sessionId)) {
        mine.push({ file: entry.file ?? key, role: row.ready ? 'ready' : 'waiting', targetName: row.targetName ?? null, at: row.at })
      } else {
        waiting.push({ file: entry.file ?? key, cwd: row.cwd ?? null, sessionId: row.sessionId, ready: row.ready === true })
      }
    }
  }
  return { holders, waiting, mine, unsafe: false }
}

/** 快速模式的工作区操作票：键按 cwd 隔离，不占任何单文件票。 */
export function workspaceTicketKeyOf(context) {
  const cwd = context?.paths?.cwd ?? context?.cwd ?? 'unknown'
  return `workspace:${cwd}`
}

export function claimWorkspaceTicket({ context, sessionId, intent = '', now = Date.now(), ttlMs = WORKSPACE_TICKET_TTL_MS, renewExtraMs = WORKSPACE_TICKET_TTL_MS } = {}) {
  return claimTicket({
    context,
    key: workspaceTicketKeyOf(context),
    fileRel: WORKSPACE_TICKET_LABEL,
    sessionId,
    targetName: WORKSPACE_TICKET_LABEL,
    intent,
    op: 'quick-workspace',
    fields: ['快速产物'],
    ttlMs,
    renewExtraMs,
    now,
  })
}

export function renewWorkspaceTicket({ context, sessionId, now = Date.now() } = {}) {
  return renewTicket({ context, key: workspaceTicketKeyOf(context), sessionId, now })
}

export function releaseWorkspaceTicket({ context, sessionId, committed = false, now = Date.now(), reason = '', diff = '' } = {}) {
  return releaseTicket({
    context,
    key: workspaceTicketKeyOf(context),
    fileRel: WORKSPACE_TICKET_LABEL,
    sessionId,
    committed,
    targetName: WORKSPACE_TICKET_LABEL,
    reason,
    diff,
    now,
  })
}
