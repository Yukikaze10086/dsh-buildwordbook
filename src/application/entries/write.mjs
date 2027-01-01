// 写路径（施工 §6.4）——**写序不可换**。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-write
//
// 2026-12-01 把纯守卫拆成五个具名阶段（不改行为，只让顺序显形）：
//   commitEntry = 目标解析① → rev/hash 三判② → 算出新正文③ → 两段式+保真④ → 结构校验⑤
//                 → 写租约 → 原子写 txt → 库事务 → 台账 → 放锁
// 前五步是纯判断（不持有状态、不改盘），后三段的**顺序本身就是契约**，所以留在原地。

import { outlineOf, replaceField, sliceLines, pushReasonWarning, parseBody, parseFileName, normalizeCategoryId, assertInside } from '../../domain/entries/index.mjs'
import { fileNameOf, safeSegment, entryKeyOf, newSid, ensureCategoryCode, ensureFileCode, displayId, contentHash, safeDumpName, validateName, parseDisplayId } from './identity.mjs'
import { deleteEntry } from './remove.mjs'
import { ensureGroupDirsFor, relPath } from '../workspace/index.mjs'
import { reconcile } from './reconcile.mjs'
import { wbError, CODES, warn, faulted, nowIso } from '../../kernel/index.mjs'
import { changedSummary, claimTicket, releaseTicket } from '../tickets/index.mjs'
import { assertTwoPhase, checkFidelity, describeGaps, omissionNote } from '../sources/index.mjs'
import { declarationConflictsForText, deterministicSemanticChecks } from './validate.mjs'
import { portOf } from '../../ports/index.mjs'

function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function dbPortOf(context) {
  const port = context?.ports?.db
  if (!port?.dao || !port?.withWriteTx || !port?.appendRevision) throw new Error('缺少数据库端口（context.ports.db）。')
  return port
}

function snapshotCanonTxt(context) {
  const port = filePortOf(context)
  const root = context?.paths?.docs
  const snapshot = new Map()
  if (!root) return snapshot
  const walk = (dir, rel) => {
    let entries = []
    try { entries = port.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry?.name
      if (!name) continue
      const abs = port.join(dir, name)
      const childRel = rel ? `${rel}/${name}` : name
      let stat = null
      try { stat = port.statSync(abs) } catch { continue }
      if (stat?.isDirectory?.()) { walk(abs, childRel); continue }
      if (!name.toLowerCase().endsWith('.txt')) continue
      try { snapshot.set(childRel, String(port.readFileSync(abs, 'utf8'))) } catch { /* 读不到的文件不纳入快照 */ }
    }
  }
  walk(root, '')
  return snapshot
}

function restoreCanonTxt(context, snapshot) {
  const port = filePortOf(context)
  const root = context?.paths?.docs
  if (!root) return
  const current = snapshotCanonTxt(context)
  for (const rel of current.keys()) {
    if (!snapshot.has(rel)) {
      try { port.unlinkSync(port.join(root, rel)) } catch { /* 尽力清理 */ }
    }
  }
  for (const [rel, text] of snapshot) {
    const abs = port.join(root, rel)
    try {
      // 内容没变的文件不要重写：重写会改 mtime，让后续漂移检查误判为库外修改。
      let currentText = null
      try { currentText = String(port.readFileSync(abs, 'utf8')) } catch { currentText = null }
      if (currentText === text) continue
      port.mkdirSync(port.dirname(abs), { recursive: true })
      atomicWrite(abs, text, context.ports)
    } catch { /* 尽力恢复 */ }
  }
}

/** 跨文件事务：数据库包在一个事务里；失败时把 canon 下所有 .txt 恢复到调用前快照。 */
export function withCanonTx(context, fn) {
  const db = context?.db
  if (!db) return fn()
  const port = dbPortOf(context)
  const fsPort = filePortOf(context)
  const snapshot = snapshotCanonTxt(context)
  let journalFile = null
  const dataDir = context?.config?.dataDir ?? null
  if (dataDir && fsPort?.mkdirSync) {
    try {
      const journalDir = fsPort.join(dataDir, 'change-journal')
      fsPort.mkdirSync(journalDir, { recursive: true })
      const id = `cs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      journalFile = fsPort.join(journalDir, `${id}.json`)
      const payload = { version: 1, id, createdAt: new Date().toISOString(), cwd: context?.paths?.cwd ?? context?.cwd ?? null, docsDir: context?.paths?.docs ?? null, files: Object.fromEntries(snapshot) }
      atomicWrite(journalFile, `${JSON.stringify(payload)}\n`, context.ports)
    } catch { journalFile = null }
  }
  const clearJournal = () => { if (journalFile) { try { fsPort.unlinkSync(journalFile) } catch { /* ignore */ } } }
  try {
    const result = port.withWriteTx(db, fn)
    clearJournal()
    return result
  } catch (error) {
    restoreCanonTxt(context, snapshot)
    clearJournal()
    throw error
  }
}

function collectTxtTree(port, root, rel = '', out = new Map()) {
  let entries = []
  try { entries = port.readdirSync(root, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry?.name
    if (!name) continue
    const abs = port.join(root, name)
    const childRel = rel ? `${rel}/${name}` : name
    let stat = null
    try { stat = port.statSync(abs) } catch { continue }
    if (stat?.isDirectory?.()) { collectTxtTree(port, abs, childRel, out); continue }
    if (!name.toLowerCase().endsWith('.txt')) continue
    try { out.set(childRel, String(port.readFileSync(abs, 'utf8'))) } catch { /* skip */ }
  }
  return out
}

/**
 * 启动恢复：扫描插件数据目录 `change-journal/*.json`（跨文件事务开始前落盘的 canon 快照）。
 * 未删除的日志意味着上次进程在事务中途崩溃：先备份当前 txt 到 recovered-<id>/，再恢复快照。
 * 恢复失败保留日志；成功才删除。返回 { recovered, failed, journals }。
 */
export function recoverChangeJournals({ dataDir = null, log = () => {} } = {}) {
  const port = portOf('fs')
  const result = { recovered: 0, failed: 0, journals: [] }
  if (!dataDir || !port?.existsSync) return result
  const journalDir = port.join(dataDir, 'change-journal')
  if (!port.existsSync(journalDir)) return result
  let names = []
  try { names = port.readdirSync(journalDir).map((entry) => (typeof entry === 'string' ? entry : entry?.name)).filter((name) => typeof name === 'string' && name.endsWith('.json')).sort() } catch { return result }
  for (const name of names) {
    const file = port.join(journalDir, name)
    let payload = null
    try { payload = JSON.parse(String(port.readFileSync(file, 'utf8'))) } catch { payload = null }
    if (!payload || typeof payload !== 'object' || typeof payload.docsDir !== 'string' || typeof payload.files !== 'object' || !payload.files) {
      result.failed += 1
      log(`跳过无法解析的 change-journal：${name}`)
      continue
    }
    const docsDir = payload.docsDir
    if (!port.existsSync(docsDir)) {
      result.failed += 1
      log(`change-journal ${name} 的 docsDir 不存在，保留待人工处理：${docsDir}`)
      continue
    }
    try {
      const current = collectTxtTree(port, docsDir)
      const backupDir = port.join(journalDir, `recovered-${String(payload.id ?? name.replace(/\.json$/, ''))}`)
      port.mkdirSync(backupDir, { recursive: true })
      for (const [rel, text] of current) {
        const backupAbs = port.join(backupDir, rel)
        port.mkdirSync(port.dirname(backupAbs), { recursive: true })
        port.writeFileSync(backupAbs, text, 'utf8')
      }
      for (const rel of current.keys()) {
        if (Object.prototype.hasOwnProperty.call(payload.files, rel)) continue
        port.unlinkSync(port.join(docsDir, rel))
      }
      for (const [rel, text] of Object.entries(payload.files)) {
        const abs = port.join(docsDir, rel)
        let currentText = null
        try { currentText = String(port.readFileSync(abs, 'utf8')) } catch { currentText = null }
        if (currentText === text) continue
        port.mkdirSync(port.dirname(abs), { recursive: true })
        const tmp = `${abs}.recover-${process.pid}`
        port.writeFileSync(tmp, String(text), 'utf8')
        port.renameSync(tmp, abs)
      }
      port.unlinkSync(file)
      result.recovered += 1
      result.journals.push({ id: payload.id ?? null, docsDir, backupDir, files: Object.keys(payload.files).length })
      log(`已恢复未完成变更集 ${payload.id ?? name}（备份在当前文件：${backupDir}）`)
    } catch (error) {
      result.failed += 1
      log(`恢复变更集 ${name} 失败（日志保留）：${String(error?.message ?? error)}`)
    }
  }
  return result
}
const MAX_ENTRY_CHARS = 200_000
export const MAX_APPEND_CHARS = 2000

const TS_RE = /@ts=([0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T ][0-9:.]+(?:Z|[+-][0-9:]+)?)?)/

function normalizeText(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\s+$/u, '') + '\n'
}

/**
 * 读文件；**只有"不存在"算正常分支**。
 *
 * 2026-12-01 收紧：以前一律 `catch { return null }`，于是 EACCES / EBUSY / EISDIR 与 ENOENT
 * 不可区分 —— 「盘上有残留文件」那道守卫（commitEntry 里 `!row && oldText.trim()`）会因为
 * 读失败而被跳过，然后一路走到 atomicWrite，最后抛的是一个跟真实原因无关的裸 errno。
 * 现在只有 ENOENT / ENOTDIR 返回 null，其余原样上抛。
 */
function readIf(port, file) {
  try {
    return port.readFileSync(file)
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null
    throw error
  }
}

function fileRelOf(context, fileName) {
  return String(fileName).replace(/\\/g, '/')
}

function fileAbsOf(context, fileName) {
  return assertInside(context.paths.docs, fileName, context.ports.fs)
}

/** 定位目标：sid 优先，其次 分类+（子路径）+名称。 */
function locateTarget(db, { groupId, sid, category, subPath = [], name }, daoPort) {
  if (sid) return daoPort.getEntryBySidInGroup(db, sid, groupId)
  const categoryId = normalizeCategoryId(category)
  if (!categoryId || !name) return null
  const sectionPath = (subPath ?? []).filter(Boolean).join('｜')
  return daoPort.findTopEntry(db, { groupId, categoryId, sectionPath, name }) ?? null
}

function conflictPackage(context, { entryKey, sid, baseRev, currentRev, oldText, newText, reason }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const base = filePortOf(context).join(context.paths.conflicts, `${entryKey ?? sid ?? 'unknown'}-${stamp}`)
  const oldLines = String(oldText ?? '').split('\n')
  const newLines = String(newText ?? '').split('\n')
  const payload = {
    at: nowIso(),
    sid: sid ?? null,
    entryKey: entryKey ?? null,
    baseRev: baseRev ?? null,
    currentRev: currentRev ?? null,
    reason: reason ?? '',
    diff: {
      onlyInOld: oldLines.filter((line) => !newLines.includes(line)).slice(0, 200),
      onlyInNew: newLines.filter((line) => !oldLines.includes(line)).slice(0, 200),
    },
    oldText: String(oldText ?? '').slice(0, 40000),
    newText: String(newText ?? '').slice(0, 40000),
  }
  try {
    filePortOf(context).mkdirSync(filePortOf(context).dirname(base), { recursive: true })
    filePortOf(context).writeFileSync(`${base}.json`, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    filePortOf(context).writeFileSync(
      `${base}.md`,
      [
        `# 冲突包：${sid ?? entryKey}`,
        '',
        `- 时间：${payload.at}`,
        `- baseRev：${baseRev ?? '(未给)'}`,
        `- 当前 rev：${currentRev ?? '(未知)'}`,
        `- 原因：${payload.reason}`,
        '',
        '## 只在旧文里',
        ...payload.diff.onlyInOld.map((line) => `- ${line}`),
        '',
        '## 只在新文里',
        ...payload.diff.onlyInNew.map((line) => `- ${line}`),
        '',
      ].join('\n'),
      'utf8',
    )
    return `${relPath(context, base)}.md`
  } catch {
    return null
  }
}

function dumpRejected(context, { markdown, errors, name }) {
  const file = filePortOf(context).join(context.paths.reject, safeDumpName(name ?? 'entry', {}, context.ports.hash))
  try {
    filePortOf(context).mkdirSync(filePortOf(context).dirname(file), { recursive: true })
    filePortOf(context).writeFileSync(file, `<!-- 被拒收：${errors.join('；')} -->\n\n${markdown ?? ''}`, 'utf8')
    return relPath(context, file)
  } catch {
    return null
  }
}

/** 从 `用户原文：` 行里的 @ts 造 source_events（A-14 / 验收 47）。 */
function collectTimestampedEvents(text, blocks) {
  const events = []
  for (const block of blocks) {
    if (!block) continue
    const body = sliceLines(text, block.startLine, block.endLine)
    for (const line of body.split('\n')) {
      const m = TS_RE.exec(line)
      if (!m) continue
      events.push({ at: m[1].replace(' ', 'T'), kind: 'file', ref: line.replace(TS_RE, '').trim().slice(0, 300) })
    }
  }
  return events
}

/**
 * 原子写：临时文件 → fsync → rename。
 *
 * 2026-12-01 修：失败分支以前只 `finally { closeSync }`，写了一半的 `.tmp-<pid>-<hex>`
 * 会永久留在 设定条目/ 里 —— 下次 reconcile 还得把它当"陌生文件"处理一遍，
 * 用户也会在目录里看到一堆垃圾。现在失败即删。
 */
function atomicWrite(fileAbs, text, ports) {
  const port = ports?.fs
  const tmp = `${fileAbs}.tmp-${process.pid}-${ports.hash.randomHex(4)}`
  let fd = null
  try {
    fd = port.openSync(tmp, 'w')
    port.writeFileSync(fd, text, 'utf8')
    port.fsyncSync(fd)
  } catch (error) {
    try {
      if (fd !== null) port.closeSync(fd)
    } catch {
      /* 已经关了 */
    }
    try {
      port.unlinkSync(tmp)
    } catch {
      /* 根本没建出来 */
    }
    throw error
  }
  port.closeSync(fd)
  port.renameSync(tmp, fileAbs)
  return fileAbs
}

/**
 * 按文件重算**该文件全部存活行**的行区间（P0-2）。
 * 一篇 txt = 父条目 + N 个子条目；只刷新被写那行是 2.0 回错正文的根因。
 */
function reprojectFile(db, { groupId, fileRel, text, stat }, ports) {
  const dao = ports.dao ?? ports.db?.dao
  const outline = outlineOf(text)
  if (!outline.ok) throw wbError(CODES.UNPARSABLE_TXT, `盘上的文件解析失败：${fileRel}`, { hint: '第一行必须是「# 条目名」。' })
  const parsed = parseBody(text, { fileName: ports.fs.basename(fileRel) })
  const hash = contentHash(Buffer.from(text, 'utf8'), ports?.hash)
  const updatedAt = nowIso()
  const mtimeMs = Math.round(stat.mtimeMs)
  const live = dao.listEntriesByFile(db, { groupId, file: fileRel })

  const parentRow = live.find((r) => r.parent_sid === null) ?? null
  if (parentRow) {
    dao.updateEntry(db, parentRow.sid, {
      start_line: outline.head.startLine,
      end_line: outline.head.endLine,
      brief: (parsed.head?.summary ?? '').slice(0, 400),
      mtime_ms: mtimeMs,
      size: stat.size,
      hash,
      updated_at: updatedAt,
    })
  }

  const keep = new Set()
  const byTitle = new Map((parsed.head?.children ?? []).map((c) => [c.title, c]))
  for (const child of outline.children) {
    const row = live.find((r) => r.parent_sid !== null && r.name === child.title)
    if (!row) continue
    keep.add(row.sid)
    dao.updateEntry(db, row.sid, {
      start_line: child.startLine,
      end_line: child.endLine,
      brief: (byTitle.get(child.title)?.summary ?? '').slice(0, 400),
      mtime_ms: mtimeMs,
      size: stat.size,
      hash,
      updated_at: updatedAt,
    })
  }
  for (const row of live) {
    if (row.parent_sid === null) continue
    if (!keep.has(row.sid)) dao.softDeleteEntry(db, row.sid, updatedAt)
  }
  return { outline, parsed, hash }
}

/* ---------------------- 写路径的五个守卫阶段 ---------------------- */
/*
 * commitEntry 原本是一个 385 行、最深 8 层缩进的函数：目标解析、漂移拦截、锁、rev 三判、
 * 两段式闸门、保真、结构校验、原子写、库事务、台账全塞在一起。每加一条规则就往中间插一段，
 * 而「写序不可换」这件事只写在文件头一行注释里 —— 改的人看不见顺序。
 *
 * 2026-12-01 把**纯守卫**部分拆成五个具名阶段（不改行为，只让顺序显形）：
 *   ① resolveWriteTarget  目标是谁 / 能不能写
 *   ② assertRevAndHash    旧文与 rev / hash 三判（读盘在这里发生）
 *   ③ buildNextText       算出写完之后的样子
 *   ④ applySourceGates    两段式闸门 + 保真（只挂 warnings 或抛错）
 *   ⑤ assertBodyStructure 文件名与正文结构（失败先落 草稿/_拒收）
 * 剩下的部分（锁 → 原子写 → 库事务 → 台账）留在 commitEntry 里，因为它们的**顺序本身**就是契约。
 */

/* ---------------------- 别名（I1，2026-12-03） ---------------------- */

/** MOD-01 别名入参归一：字符串或 {alias|label|name, kind, language, culture, time, source, resolutionStatus, evidenceRefs, relatedEntities, entityType}；按名去重并合并元数据。 */
function normalizeAliasEntries(alias) {
  if (alias === null || alias === undefined) return []
  const list = Array.isArray(alias) ? alias : String(alias).split(/[、,，;；]/)
  const out = []
  for (const item of list) {
    let text = ''
    let meta = {}
    if (item && typeof item === 'object') {
      text = String(item.alias ?? item.label ?? item.name ?? '').trim()
      meta = {
        kind: item.kind ?? null, language: item.language ?? null, culture: item.culture ?? null,
        time: item.time ?? item.timeScope ?? item.validFrom ?? null, source: item.source ?? item.sourceRef ?? null,
        resolutionStatus: item.resolutionStatus ?? item.resolution ?? null,
        evidenceRefs: Array.isArray(item.evidenceRefs) ? item.evidenceRefs : (item.evidenceRefs ?? null),
        relatedEntities: Array.isArray(item.relatedEntities) ? item.relatedEntities : (item.relatedEntities ?? null),
        entityType: item.entityType ?? null,
      }
    } else text = String(item ?? '').trim()
    if (!text) continue
    const existing = out.find((row) => row.alias === text)
    if (existing) { for (const [key, value] of Object.entries(meta)) if (value != null && existing[key] == null) existing[key] = value; continue }
    out.push({ alias: text, ...meta })
  }
  return out
}
function normalizeAliasInput(alias) {
  return normalizeAliasEntries(alias).map((item) => item.alias)
}

/**
 * 别名能不能用。三条：格式合法（复用文件名规则）、不撞别人的**名字**、不撞别人的**别名**。
 * 撞了自己原来的别名不算冲突（增量写是幂等的）。
 */
function assertAliasesUsable(db, { groupId, sid, entryName, aliases }, daoPort) {
  const dao = daoPort
  if (aliases.length === 0) return
  if (aliases.length > 8) {
    throw wbError(CODES.INVALID_CONTENT, `一条条目最多 8 个别名（收到 ${aliases.length} 个）。`, { hint: '挑最常用的一两个，其余写进正文。' })
  }
  for (const alias of aliases) {
    if (alias === entryName) throw wbError(CODES.ALIAS_CONFLICT, `别名「${alias}」与条目名相同，没有意义。`)
    const check = validateName(alias, { label: '别名' })
    if (!check.ok) throw wbError(check.code, check.reason, { hint: check.example, data: { alias } })
    const nameOwner = dao.findLiveTopByName(db, { groupId, name: alias })
    if (nameOwner && nameOwner.sid !== sid) {
      throw wbError(CODES.ALIAS_CONFLICT, `别名「${alias}」已经是条目「${nameOwner.name}」的名字。`, {
        hint: '换个叫法，或先把两条合并。',
        data: { owner: { sid: nameOwner.sid, name: nameOwner.name } },
      })
    }
    const aliasOwner = dao.findAliasOwner(db, { groupId, alias, excludeSid: sid })
    if (aliasOwner) {
      throw wbError(CODES.ALIAS_CONFLICT, `别名「${alias}」已被另一条条目占用。`, {
        hint: '用 wb_read 看那条是什么，再决定合并还是换个叫法。',
        data: { ownerSid: aliasOwner.sid },
      })
    }
  }
}

/** ① 目标解析：子条目不能单独写（它住在父条目的文件里）；create 撞名与 update 找不到都在这里拦。 */
function resolveWriteTarget(db, { groupId, action, target }, ports) {
  const dao = ports.dao ?? ports.db?.dao
  let row = locateTarget(db, { groupId, sid: target.sid, category: target.category, subPath: target.subPath, name: target.name }, dao)
  if (target.sid && (!row || row.deleted_at) && typeof dao.findSidRedirect === 'function') {
    const sidKey = parseDisplayId(target.sid)?.sid ?? target.sid
    const redirectSid = dao.findSidRedirect(db, { groupId, fromSid: sidKey })
    if (redirectSid) {
      const redirected = dao.getEntryBySid(db, redirectSid)
      if (redirected && !redirected.deleted_at && redirected.group_id === groupId) row = redirected
    }
  }
  if (row?.parent_sid) {
    const parent = dao.getEntryBySid(db, row.parent_sid)
    throw wbError(CODES.INVALID_CONTENT, `「${row.name}」是子条目，不是独立条目。`, {
      hint: `写它的父条目（sid ${parent?.sid}，名字「${parent?.name}」），在正文里用「## ${row.name}」段改它。`,
      data: { parentSid: parent?.sid ?? null },
    })
  }
  if (row && action === 'create') {
    throw wbError(CODES.DUPLICATE_NAME, `「${row.name}」已经存在（${displayId(row)}），不能重复新建。`, {
      hint: `要改它就用 action:"update" 并带 baseRev:${row.current_rev}；要新建同名但不同分类的条目，换 category 或 subPath。`,
      data: { existing: { sid: row.sid, displayId: displayId(row), category: row.category_id, sectionPath: row.section_path, rev: row.current_rev } },
    })
  }
  if (!row && action !== 'create') {
    throw wbError(CODES.NOT_FOUND, `找不到条目：${target.name ?? target.sid ?? '(未给目标)'}`, {
      hint: '先用 wb_search（mode:"index"）确认是否存在；确要新建就用 action:"create"。',
      data: { target },
    })
  }
  return row
}

/**
 * ② 读旧文 + rev / hash 三判。**读盘发生在这里**，后面的阶段都只吃字符串。
 *
 * 三道守卫的顺序不能换：先判「盘上有文件但索引里没有」（绝不静默覆盖），
 * 再判 baseRev 缺省、baseRev 不等、内容 hash 不符。
 */
function assertRevAndHash(context, { row, action, entryName, fileName, fileRel, baseRev, markdown, reason, warnings }) {
  const fileAbs = fileAbsOf(context, fileName)
  const oldBuffer = readIf(filePortOf(context), fileAbs)
  const oldText = oldBuffer ? oldBuffer.toString('utf8') : ''

  // 盘上有同名文件、但索引里没有：先判断它是好是坏，绝不静默覆盖（验收 3）
  if (!row && oldText.trim()) {
    const strayParse = parseBody(oldText, { fileName })
    if (!strayParse.ok || !strayParse.head) {
      throw wbError(CODES.UNPARSABLE_TXT, `盘上的「${fileRel}」结构不合法，拒绝覆盖。`, {
        hint: '先修好这个文件（第一行必须是「# 条目名」），或换一个条目名/分类新建。',
        data: { file: fileRel, errors: strayParse.errors, snippet: oldText.split('\n').slice(0, 3).join('\n') },
      })
    }
    throw wbError(CODES.NEEDS_DRAFT, `盘上已有「${strayParse.head.title}」，但它还没进索引。`, {
      hint: '先 wb_read 让它对账入库（会分配 sid），之后再用 action:"update" 带 baseRev 改。',
      data: { draftId: dumpRejected(context, { markdown, errors: ['目标文件已被占用'], name: entryName }) },
    })
  }

  if (row) {
    const currentRev = Number(row.current_rev ?? 0)
    if (baseRev === null || baseRev === undefined) {
      throw wbError(CODES.REV_CONFLICT, `「${entryName}」已存在（rev ${currentRev}），但这次写没有带 baseRev。`, {
        hint: `先 wb_read 拿到 rev，再带 baseRev:${currentRev} 重写。`,
        data: { currentRev, sid: row.sid },
      })
    }
    if (Number(baseRev) !== currentRev) {
      const conflictFile = conflictPackage(context, { entryKey: row.entry_key, sid: row.sid, baseRev, currentRev, oldText, newText: markdown, reason })
      throw wbError(CODES.REV_CONFLICT, `「${entryName}」的 rev 已经变了：你手上是 ${baseRev}，现在是 ${currentRev}。`, {
        hint: '重新 wb_read 拿最新正文再改。',
        data: { currentRev, sid: row.sid, conflictFile },
      })
    }
    if (row.hash && oldBuffer && contentHash(oldBuffer, context.ports.hash) !== row.hash) {
      const conflictFile = conflictPackage(context, { entryKey: row.entry_key, sid: row.sid, baseRev, currentRev, oldText, newText: markdown, reason })
      throw wbError(CODES.REV_CONFLICT, `「${entryName}」的 txt 在库外被改过（内容 hash 与索引不一致）。`, {
        hint: '先 wb_read 看最新正文（读会自动对账），再决定怎么改。',
        data: { currentRev, sid: row.sid, conflictFile },
      })
    }
  } else if (baseRev !== null && baseRev !== undefined) {
    warnings.push(warn('BASE_REV_IGNORED', '新建条目不需要 baseRev，已忽略。'))
  }

  return { oldText }
}

/** ③ 算出「写完之后的样子」：replace 就是整篇，section 是替换某一个字段。 */
function buildNextText({ mode, anchor, oldText, markdown, fileRel }) {
  const markdownChars = String(markdown ?? '').length
  if (markdownChars > MAX_ENTRY_CHARS) {
    throw wbError(CODES.TOO_LARGE, `单次写入 ${markdownChars} 字，超过上限 ${MAX_ENTRY_CHARS}。`, { hint: '拆成多次 wb_write，或用 wb_append 分片追加。' })
  }
  if (mode !== 'section') return normalizeText(markdown)

  if (!anchor) throw wbError(CODES.INVALID_CONTENT, 'mode:"section" 需要 anchor（例如「详情」，或「生理结构/详情」）。')
  const outline = outlineOf(oldText)
  if (!outline.ok) throw wbError(CODES.UNPARSABLE_TXT, `盘上的文件解析失败：${fileRel}`)
  const [childName, fieldName] = String(anchor).includes('/') ? String(anchor).split('/') : [null, String(anchor)]
  const block = childName ? outline.children.find((c) => c.title === childName) : outline.head
  if (!block) throw wbError(CODES.NOT_FOUND, `anchor 指向的子条目不存在：${childName}`, { hint: '先 wb_read{detail:"children"} 看有哪些子条目。' })
  const next = replaceField(oldText, block, fieldName, markdown)
  if (next === null) throw wbError(CODES.INVALID_CONTENT, `anchor 字段不存在：${fieldName}`, { hint: '合法字段：简介 / 详情 / 用户原文 / AI 补充。' })
  return normalizeText(next)
}

/**
 * ④ 两道「内容还在不在」的闸门：两段式（顺序对得上草稿）+ 保真（信息点还在正文里）。
 *
 * 只做两件事：往 warnings 里挂缺口，或直接抛错。**不写盘、不动库** —— 所以它必须在锁里、写盘前。
 */
function applySourceGates(context, { nextText, entryName, warnings }) {
  // 声明了「用户原文：路径#行区间」就必须有草稿覆盖同一段；没有就拒写。
  // 放在这里是因为 nextText 已经是**写完之后的样子**（replace 与 section 都齐）。
  const phase = assertTwoPhase(context, { markdown: nextText, entryName })
  // EX-01 硬门：未确认/已否定声明覆盖的引用区间不得写入正式 canon（不再只是 wb_validate 的提示）。
  const declConflicts = declarationConflictsForText(context, nextText, entryName)
  if (declConflicts.length > 0) {
    throw wbError(CODES.DECLARATION_UNCONFIRMED, `条目引用了未确认的声明区间：${declConflicts.map((item) => item.declarationId).join('、')}。`, {
      hint: '先请用户在面板确认/驳回这些声明，或不要把该区间的待定/否定内容写进正式条目。',
      data: { conflicts: declConflicts },
    })
  }
  const semanticBlocking = deterministicSemanticChecks([{ name: entryName, text: nextText }]).filter((item) => item.severity === 'blocking')
  if (semanticBlocking.length > 0) {
    throw wbError(CODES.INVALID_CONTENT, `写入会把可机读的语义冲突写进 canon：${semanticBlocking.map((item) => item.message).join('；')}`, {
      hint: '为数值标注历史/版本/条件口径，或在同一条目中统一取值；语义判断仍以专家审计为准。',
      data: { semanticChecks: semanticBlocking },
    })
  }
  if (phase.missing && phase.missing.length > 0) {
    // warn 档：照写，但把缺口摆在回执里——删减必须可见，不能只活在模型的脑子里。
    const list = phase.missing.slice(0, 4).map((s) => (s.from === null ? s.path : `${s.path}#${s.from}-${s.to}`))
    const more = phase.missing.length > list.length ? ' 等' : ''
    warnings.push(
      warn(
        'TWO_PHASE_GAP',
        `这条条目有 ${phase.missing.length} 段引用还没拆解：${list.join('、')}${more}。这些内容不可能是"整理后的原文"——要么先补草稿，要么在对话里说明删了什么。`,
      ),
    )
  } else if (phase.checked && phase.spans > 0) {
    warnings.push(warn('TWO_PHASE_OK', `溯源已对齐草稿：${phase.spans} 段引用，命中 ${phase.drafts.length} 份拆解稿。`))
  }

  // 闸门只管"顺序对不对"，这里管"内容还在不在"。删减必须可见，不能只活在模型的脑子里。
  const fidelity = checkFidelity(context, { markdown: nextText })
  if (!fidelity.checked || fidelity.missing.length === 0) return

  warnings.push(
    warn(
      'FIDELITY_GAP',
      `来源区间里有 ${fidelity.missing.length} 个信息点没出现在正文：${describeGaps(fidelity)}（覆盖率 ${(fidelity.ratio * 100).toFixed(0)}%）。`,
    ),
  )
  if (omissionNote(nextText)) return

  // 强制档 + 大面积失真 + 不申报 = 拒写。
  // 判据只看"覆盖率"，不判内容对错：这是唯一能用机器守住"不许把用户原文换成另一种口径"的地方。
  if (phase.mode === 'enforce' && fidelity.ratio < 0.6) {
    const lost = Math.round((1 - fidelity.ratio) * 100)
    throw wbError(
      CODES.FIDELITY_LOSS,
      `这条条目把被引用区间的内容删掉了 ${lost}%（覆盖率 ${(fidelity.ratio * 100).toFixed(0)}%）：${describeGaps(fidelity)}。`,
      {
        hint:
          '要么把原文的信息点写回去，要么在条目里加一行「未收录：…」写清删了什么、为什么删。改写本身不是错，隐瞒改写才是。',
        data: {
          ratio: Number(fidelity.ratio.toFixed(3)),
          missing: fidelity.missing.slice(0, 12),
          spans: fidelity.spans,
        },
      },
    )
  }
  warnings.push(warn('NO_OMISSION_NOTE', '改/删了原文却没有「未收录：」申报——读者无法判断这条设定还是不是原文。'))
}

/** ⑤ 结构校验：文件名合法 + 正文第一行与条目名一致；失败先把原文落进 草稿/_拒收 再抛。 */
function assertBodyStructure(context, { nextText, fileName, entryName }) {
  const parsedName = parseFileName(fileName)
  if (!parsedName.ok) {
    const draftId = dumpRejected(context, { markdown: nextText, errors: parsedName.errors, name: entryName })
    throw wbError(CODES.INVALID_NAME, parsedName.errors.join('；'), { hint: '文件名由分类+子路径+条目名拼出；名字里有非法字符就会这样。', data: { draftId } })
  }
  const parsed = parseBody(nextText, { fileName })
  const problems = [...parsed.errors]
  if (!parsed.head) problems.push('正文第一行必须是「# 条目名」。')
  else if (parsed.head.title !== entryName) {
    problems.push(`正文第一行是「# ${parsed.head.title}」，与目标条目名「${entryName}」不一致（必须完全相同）。`)
  }
  if (problems.length > 0) {
    const draftId = dumpRejected(context, { markdown: nextText, errors: problems, name: entryName })
    throw wbError(CODES.INVALID_CONTENT, problems.join('；'), { hint: '修好 markdown 结构后重试；原文已存进草稿/_拒收。', data: { draftId } })
  }
  return parsed
}

/**
 * 提交一次条目写入（create / update / section）。
 * @returns {{sid, displayId, rev, file, lines, warnings, created, indexStale?, draftId?}}
 */
export function commitEntry(context, { action = 'create', target = {}, markdown, mode = 'replace', anchor = null, baseRev = null, reason, actor = {}, alias = null, ticketId = null } = {}) {
  if (!String(reason ?? '').trim()) {
    throw wbError(CODES.INVALID_CONTENT, '写操作必须带 reason（为什么改）。', { hint: '例如「补上换羽假的来历」。' })
  }
  const db = context.db
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '写路径需要库：请以读写模式打开工作区。')
  const groupId = context.groupId
  const warnings = []
  pushReasonWarning(warnings, reason)

  // 写之前先把盘上的漂移收进索引：否则"手写的新文件"会被当成不存在而静默覆盖（18b）。
  // 但"收编"不等于"允许覆盖"——记下这次被外部改过的文件，下面用 `driftItem` 拦（P0-4）。
  const reconciled = db ? reconcile(context, { level: 'write' }) : null

  // ── 目标解析（子条目不能单独写：它住在父条目的文件里）──────────
  const row = resolveWriteTarget(db, { groupId, action, target }, context.ports)

  const categoryId = row ? row.category_id : normalizeCategoryId(target.category)
  const subPath = row ? (row.section_path ? row.section_path.split('｜') : []) : (target.subPath ?? []).filter(Boolean)
  const entryName = row ? row.name : safeSegment(target.name, { label: '条目名' })
  if (!categoryId) {
    throw wbError(CODES.INVALID_NAME, `分类不合法：${target.category ?? '(未给)'}`, {
      hint: '合法分类 id 或中文名：world/世界观、geography/世界地理、species/种族与生命、organization/组织与势力、artifact/器物与技术、history/历史与事件、other/其他。',
    })
  }

  const fileName = fileNameOf({ categoryId, subPath, name: entryName })
  const fileRel = fileRelOf(context, fileName)
  const fileAbs = fileAbsOf(context, fileName)

  /**
   * 目标文件刚被 reconcile 收编（= txt 在库外被改过）。
   *
   * 为什么必须在这里拦：`indexFile` 会把 `hash/mtime/size` 刷成盘上值，但**不动 `current_rev`**，
   * 于是下面 288 行的 hash 守卫（`contentHash(oldBuffer, context.ports.hash) !== row.hash`）永远相等、永远放行 ——
   * 一个带旧 baseRev 的写会把别人刚手改的正文整段覆盖，且台账里没有任何记录。
   */
  const driftItem = Array.isArray(reconciled?.changed) ? reconciled.changed.find((item) => item && item.file === fileRel) : null
  if (row && driftItem && driftItem.reason === 'changed') {
    const currentRev = Number(row.current_rev ?? 0)
    const oldText = (readIf(filePortOf(context), fileAbs) ?? Buffer.from('')).toString('utf8')
    const conflictFile = conflictPackage(context, { entryKey: row.entry_key, sid: row.sid, baseRev, currentRev, oldText, newText: markdown, reason })
    throw wbError(CODES.REV_CONFLICT, `「${entryName}」的 txt 在库外被改过（这次写之前刚被索引收编）。`, {
      hint: `先 wb_read 看最新正文与 rev（现在仍是 ${currentRev}），合并后再带 baseRev:${currentRev} 重写。`,
      data: { currentRev, sid: row.sid, conflictFile, driftedFile: fileRel },
    })
  }

  /**
   * ── ⓪ 工作票（第四维，2026-12-02）───────────────────────────
   *
   * 第三维的写租约是**整个工作区**一把锁：A 写甲文件，B 写乙文件也得干等，
   * 而且 B 只知道"被锁着"。这里先按**具体文件**发一张票：
   *   · 空闲 → 拿到票，继续走写序；
   *   · 被别人占 → 进排队，并告诉它"第 N 位"与持有者是谁（它可以先去写别的文件）；
   *   · 30 分钟内同一设定名被别人改过 → 附上那次的意图摘要（内容相同就只提示重复）。
   */
  const ticketSession = String(actor.sessionId ?? context.sessionId ?? 'default')
  const ticket = claimTicket({ context, fileRel, sessionId: ticketSession, targetName: entryName, ticketId })
  if (!ticket.granted && ticket.code === 'TICKET_EXPIRED') {
    throw wbError(CODES.TICKET_EXPIRED, `「${entryName}」的工作票 ${ticketId} 已过期，不能继续写。`, {
      hint: '重新用 wb_ticket{action:"claim"} 领票并核对最新内容后再写；不要静默重领旧意图。',
      data: { file: fileRel, ticketId },
    })
  }
  if (!ticket.granted && ticket.code === 'BASELINE_STALE') {
    throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化（领票时 ${ticket.claimedManifestDigest ?? '?'} → 现在 ${ticket.manifestDigest ?? '?'}），不能用旧意图继续写。`, {
      hint: '先重新读最新来源清单与目标内容，再用 wb_ticket{action:"claim"} 重新领票；不要沿用旧正文。',
      data: { file: fileRel, ticketId, claimedManifestDigest: ticket.claimedManifestDigest ?? null, manifestDigest: ticket.manifestDigest ?? null },
    })
  }
  if (!ticket.granted && ticket.code === 'TICKET_MISMATCH') {
    throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, {
      hint: '确认 ticketId 是这份文件、这个会话刚领到的票；被占的票不能冒用。',
      data: { file: fileRel, ticketId, holder: ticket.holder ? { sessionId: ticket.holder.sessionId, at: ticket.holder.at } : null },
    })
  }
  if (!ticket.granted) {
    throw wbError(CODES.TICKET_HELD, `「${entryName}」正在被另一个 agent 写入（${ticket.holder?.sessionId ?? '未知会话'}，自 ${ticket.holder?.at ?? '刚才'} 起）。`, {
      hint:
        `你已进入排队，第 ${ticket.queuePosition} 位。票是**按文件**发的：先去写别的文件，` +
        '等对方写完（核销）会把下一张票预备给你，到时候重试这一次写即可。',
      data: { ticket: { file: fileRel, queuePosition: ticket.queuePosition, holder: ticket.holder }, recentWrite: ticket.recent ?? null },
    })
  }
  let ticketCommitted = false
  let ticketHash = null
  let ticketExcerpt = ''
  let ticketDiff = ''
  if (ticket.recent) {
    const minutes = Math.max(1, Math.round((Date.now() - (Date.parse(ticket.recent.at ?? '') || Date.now())) / 60000))
    warnings.push(
      warn(
        ticket.recent.sameContent ? 'TICKET_DUPLICATE' : 'TICKET_CONFLICT',
        ticket.recent.sameContent
          ? `「${entryName}」${minutes} 分钟前刚被写过，内容与这次**相同** —— 可能重复，先 wb_read 确认再决定要不要落。`
          : `「${entryName}」${minutes} 分钟前被 ${ticket.recent.sessionId} 改过（reason：${String(ticket.recent.reason ?? '').slice(0, 60)}）。` +
              (ticket.recent.diff ? `它改的是：${ticket.recent.diff}。` : `它写的是：「${String(ticket.recent.excerpt ?? '').replace(/\s+/g, ' ').slice(0, 120)}…」。`) +
              '先 wb_read 读最新正文，合并后再写。',
      ),
    )
  }

  // ── ① 写租约 ───────────────────────────────────────────────
  const lock = filePortOf(context).acquireLock({ lockFile: filePortOf(context).join(context.paths.logs, '.write.lock') })
  try {
    // ── ② 读旧文 + baseRev / hash 校验 ──────────────────────
    const { oldText } = assertRevAndHash(context, { row, action, entryName, fileName, fileRel, baseRev, markdown, reason, warnings })

    // ── 正文（replace / section）────────────────────────────
    const nextText = buildNextText({ mode, anchor, oldText, markdown, fileRel })

    // ── ②' 两段式闸门 + ②'' 保真校验（失败什么都不写）──────────
    applySourceGates(context, { nextText, entryName, warnings })

    // ── ③ 校验（失败什么都不写）─────────────────────────────
    const parsed = assertBodyStructure(context, { nextText, fileName, entryName })

    // 别名也要在**写盘前**校验：否则冲突时 txt 已落盘、库事务回滚，下次对账会把半截写收编
    const aliasEntries = normalizeAliasEntries(alias)
    const aliasList = aliasEntries.map((item) => item.alias)
    if (aliasList.length > 0) {
      assertAliasesUsable(db, { groupId, sid: row?.sid ?? null, entryName, aliases: aliasList }, dbPortOf(context).dao)
    }

    // ── ④ 写 txt（真相此刻更新）─────────────────────────────
    ensureGroupDirsFor(context.paths, context.group) // 惰性建组目录（验收 31）
    filePortOf(context).mkdirSync(filePortOf(context).dirname(fileAbs), { recursive: true })
    faulted('fs-fail', '在 rename 之前注入故障')
    atomicWrite(fileAbs, nextText, context.ports)
    const stat = filePortOf(context).statSync(fileAbs)

    // 改名/移分类留下的旧文件：**先写新，最后再删旧**（A-09）
    const staleAbs = row?.file && row.file !== fileRel ? assertInside(context.paths.docs, row.file, context.ports.fs) : null

    faulted('txt-write', '在库事务之前注入故障')

    // ── ⑤ 库事务 ────────────────────────────────────────────
    const result = dbPortOf(context).withWriteTx(db, () => {
      faulted('db-fail', '写库时注入故障')
      const sectionPath = subPath.join('｜')
      const key = entryKeyOf({ groupId, categoryId, sectionPath, ancestorPath: '', name: entryName }, context.ports.hash)
      let topRow = row
      let revived = false

      if (!topRow) {
        const soft = dbPortOf(context).dao.getEntryByKey(db, key)
        if (soft) {
          // 软删同名复活：**沿用原 sid**（验收 6；UNIQUE 只能走 UPDATE）
          dbPortOf(context).dao.updateEntry(db, soft.sid, { deleted_at: null, file: fileRel, name: entryName, category_id: categoryId, section_path: sectionPath, updated_at: nowIso() })
          topRow = dbPortOf(context).dao.getEntryBySid(db, soft.sid)
          revived = true
          warnings.push(warn('REVIVED', `同名的软删条目已复活（沿用 sid ${soft.sid}）。`))
        } else {
          // reset 之后重建：台账里还留着这个 entry_key 的 sid，优先沿用（验收 45）
          const fromLedger = dbPortOf(context).dao.latestSidByEntryKey(db, key)
          const sid = fromLedger && !dbPortOf(context).dao.getEntryBySid(db, fromLedger) ? fromLedger : newSid(db, context.ports)
          const categoryCode = ensureCategoryCode(db, groupId, categoryId, { now: () => nowIso() }, context.ports.db)
          const fileCode = ensureFileCode(db, `sid:${sid}`, { now: () => nowIso() }, context.ports.db)
          dbPortOf(context).dao.insertEntry(db, {
            sid,
            entry_key: key,
            group_id: groupId,
            category_code: categoryCode,
            file_code: fileCode,
            name: entryName,
            category_id: categoryId,
            section_path: sectionPath,
            parent_sid: null,
            level: 1,
            ord: 0,
            file: fileRel,
            start_line: 1,
            end_line: 1,
            brief: (parsed.head.summary ?? '').slice(0, 400),
            mtime_ms: Math.round(stat.mtimeMs),
            size: stat.size,
            hash: contentHash(Buffer.from(nextText, 'utf8'), context.ports.hash),
            created_at: nowIso(),
            updated_at: nowIso(),
            current_rev: 0,
          })
          topRow = dbPortOf(context).dao.getEntryBySid(db, sid)
        }
      } else {
        dbPortOf(context).dao.updateEntry(db, topRow.sid, { file: fileRel, updated_at: nowIso() })
        topRow = dbPortOf(context).dao.getEntryBySid(db, topRow.sid)
      }

      // rev：既有的 +1；新建/复活从 1 起
      const currentRev = Number(topRow.current_rev ?? 0)
      const finalRev = row ? currentRev + 1 : Math.max(1, revived ? currentRev + 1 : 1)
      dbPortOf(context).dao.updateEntry(db, topRow.sid, { current_rev: finalRev, updated_at: nowIso() })

      // 按文件重算全部存活行（父 + 子）
      const { outline } = reprojectFile(db, { groupId, fileRel, text: nextText, stat }, context.ports)
      for (const [index, child] of outline.children.entries()) {
        const exists = dbPortOf(context).dao.findChildEntry(db, { groupId, parentSid: topRow.sid, name: child.title, includeDeleted: true })
        if (exists) {
          if (exists.deleted_at) dbPortOf(context).dao.updateEntry(db, exists.sid, { deleted_at: null, updated_at: nowIso() })
          continue
        }
        dbPortOf(context).dao.insertEntry(db, {
          sid: newSid(db, context.ports),
          entry_key: entryKeyOf({ groupId, categoryId, sectionPath, ancestorPath: entryName, name: child.title }, context.ports.hash),
          group_id: groupId,
          category_code: topRow.category_code,
          file_code: topRow.file_code,
          name: child.title,
          category_id: categoryId,
          section_path: sectionPath,
          parent_sid: topRow.sid,
          level: 2,
          ord: index,
          file: fileRel,
          start_line: child.startLine,
          end_line: child.endLine,
          brief: (parsed.children?.[index]?.summary ?? '').slice(0, 400),
          mtime_ms: Math.round(stat.mtimeMs),
          size: stat.size,
          hash: contentHash(Buffer.from(nextText, 'utf8'), context.ports.hash),
          created_at: nowIso(),
          updated_at: nowIso(),
          current_rev: finalRev,
        })
      }

      const revision = dbPortOf(context).appendRevision(db, {
        action: 'write',
        sid: topRow.sid,
        entry_key: topRow.entry_key,
        group_id: groupId,
        field: mode === 'section' ? anchor : null,
        before: oldText ?? null,
        after: nextText,
        reason,
        parent_rev: row ? currentRev : null,
        actor: actor.actor ?? 'agent',
        session_id: actor.sessionId ?? null,
        batch_id: actor.batchId ?? null,
        origin: actor.origin ?? 'refine',
        at: nowIso(),
      })

      // W-15：@ts 事件按 (entry_key, at, ref) 去重 —— 同一段正文写两遍只留一行
      const tsEvents = collectTimestampedEvents(nextText, [outline.head, ...outline.children])
      for (const event of tsEvents) {
        dbPortOf(context).dao.deleteSourceEvents(db, { entryKey: topRow.entry_key, at: event.at, ref: event.ref })
        dbPortOf(context).dao.insertSourceEvent(db, { entry_key: topRow.entry_key, group_id: groupId, at: event.at, kind: event.kind, ref: event.ref, quote: null, confidence: 'exact', created_at: nowIso() })
      }
      // W-15：正文里一个 @ts 都没有时，用文件 mtime 记一条 inferred 事件
      // （每个条目最多一条，随 mtime 更新 —— 时间线因此有了"第二种时间来源"）。
      if (tsEvents.length === 0) {
        dbPortOf(context).dao.deleteSourceEvents(db, { entryKey: topRow.entry_key, confidence: 'inferred' })
        dbPortOf(context).dao.insertSourceEvent(db, {
          entry_key: topRow.entry_key,
          group_id: groupId,
          at: revision.at ?? new Date(Math.round(stat.mtimeMs)).toISOString(),
          kind: 'file',
          ref: fileRel ?? null,
          quote: null,
          confidence: 'inferred',
          created_at: nowIso(),
        })
      }

      dbPortOf(context).dao.updateEntry(db, topRow.sid, { current_rev: Number(revision.rev), updated_at: nowIso() })

      // 别名（I1）：**只加不删**（增量），删除走 wb_move 的 alias 动作；每次落库都记一笔台账
      if (aliasList.length > 0) {
        for (const item of aliasEntries) dbPortOf(context).dao.insertAlias(db, { alias: item.alias, groupId, sid: topRow.sid, createdAt: nowIso(), kind: item.kind, language: item.language, culture: item.culture, time: item.time, source: item.source, resolutionStatus: item.resolutionStatus, evidenceRefs: item.evidenceRefs, relatedEntities: item.relatedEntities, entityType: item.entityType })
        const metaInput = aliasEntries.reduce((acc, item) => {
          if (item.entityType != null) acc.entityType = item.entityType
          if (item.resolutionStatus != null) acc.resolutionStatus = item.resolutionStatus
          if (item.evidenceRefs != null) acc.evidenceRefs = item.evidenceRefs
          if (item.relatedEntities != null) acc.relatedEntities = item.relatedEntities
          return acc
        }, {})
        if (typeof dbPortOf(context).dao.saveEntityMeta === 'function' && Object.keys(metaInput).length > 0) dbPortOf(context).dao.saveEntityMeta(db, { groupId, sid: topRow.sid, ...metaInput, now: nowIso() })
        dbPortOf(context).appendRevision(db, {
          action: 'alias',
          sid: topRow.sid,
          entry_key: topRow.entry_key,
          group_id: groupId,
          field: 'alias',
          before: null,
          after: aliasList.join('、'),
          reason,
          actor: actor.actor ?? 'agent',
          session_id: actor.sessionId ?? null,
          at: nowIso(),
        })
      }
      return { sid: topRow.sid, rev: Number(revision.rev), aliases: dbPortOf(context).dao.listAliases(db, { groupId, sid: topRow.sid }) }
    })

    if (staleAbs) {
      try {
        filePortOf(context).unlinkSync(staleAbs)
      } catch {
        warnings.push(warn('STALE_FILE', `旧文件删不掉（可能被占用）：${relPath(context, staleAbs)}`))
      }
    }

    const topRow = dbPortOf(context).dao.getEntryBySid(db, result.sid)
    // 票的历史只在"真的写成功"时记（失败的回馈不污染 30 分钟冲突窗口）
    ticketCommitted = true
    ticketHash = contentHash(nextText, context.ports.hash)
    ticketExcerpt = String(nextText).slice(0, 300)
    ticketDiff = changedSummary(oldText, nextText)
    return {
      sid: result.sid,
      displayId: displayId(topRow),
      rev: result.rev,
      file: relPath(context, fileAbs),
      lines: [topRow.start_line, topRow.end_line],
      warnings,
      aliases: result.aliases ?? [],
      created: !row,
    }
  } catch (error) {
    if (error?.fault === 'db-fail') {
      return {
        sid: null,
        displayId: null,
        rev: null,
        file: relPath(context, fileAbs),
        lines: null,
        warnings: [warn('INDEX_STALE', 'txt 已经写好，但索引更新失败：下次读会自动对账修正。'), ...warnings],
        created: false,
        indexStale: true,
      }
    }
    throw error
  } finally {
    lock.release()
    // 核销工作票：放票 + 记一笔历史 + 把队首那张标成"预备"（下次它来写直接发）
    releaseTicket({
      context,
      fileRel,
      sessionId: ticketSession,
      committed: ticketCommitted,
      targetName: entryName,
      contentHash: ticketHash,
      reason,
      excerpt: ticketExcerpt,
      diff: ticketDiff,
    })
  }
}

/**
 * 同文件多次写入的写集事务（2026-12-25）：
 *   · 多个 create/update/section 操作先在内存中合并为最终完整文档；
 *   · 不落盘、不写库，直到整份最终文档通过 commitEntry 的全部闸门；
 *   · commitEntry 只提交一次最终文本，因此失败时不会留下中间版本或半截 txt。
 *
 * 约束：只支持同一目标的多次写入；不接受 append（分片追加另走 appendText）。
 */
export function commitWriteSet(context, { target = {}, operations = [], baseRev = null, reason, actor = {}, alias = null, ticketId = null } = {}) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw wbError(CODES.INVALID_CONTENT, 'write-set 需要至少一个 operation。', { hint: 'operations 是 [{action, markdown, anchor?, baseRev?}, ...]' })
  }
  if (!String(reason ?? '').trim()) {
    throw wbError(CODES.INVALID_CONTENT, 'write-set 必须带 reason（会进台账）。')
  }
  const db = context.db
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '写路径需要库：请以读写模式打开工作区。')
  const groupId = context.groupId
  const row = locateTarget(db, { groupId, sid: target.sid, category: target.category, subPath: target.subPath, name: target.name }, dbPortOf(context).dao)
  const entryName = row ? row.name : safeSegment(target.name, { label: '条目名' })
  const categoryId = row ? row.category_id : normalizeCategoryId(target.category)
  if (!categoryId) {
    throw wbError(CODES.INVALID_NAME, `分类不合法：${target.category ?? '(未给)'}`, {
      hint: '合法分类：world / geography / species / organization / artifact / history / other。',
    })
  }
  const subPath = row ? (row.section_path ? row.section_path.split('｜') : []) : (target.subPath ?? []).filter(Boolean)
  const fileName = fileNameOf({ categoryId, subPath, name: entryName })
  const fileRel = fileRelOf(context, fileName)
  const fileAbs = fileAbsOf(context, fileName)
  let current = (readIf(filePortOf(context), fileAbs) ?? Buffer.from('')).toString('utf8')
  let effectiveBaseRev = baseRev
  let effectiveAlias = alias
  for (let i = 0; i < operations.length; i += 1) {
    const op = operations[i] ?? {}
    if (effectiveBaseRev === null || effectiveBaseRev === undefined) {
      if (op.baseRev !== null && op.baseRev !== undefined) effectiveBaseRev = op.baseRev
    }
    if (op.alias !== undefined) effectiveAlias = op.alias
    const opAction = String(op.action ?? (row ? 'section' : 'create')).trim()
    if (opAction === 'create' || opAction === 'update') {
      if (!String(op.markdown ?? '').trim()) {
        throw wbError(CODES.INVALID_CONTENT, `write-set 第 ${i + 1} 个操作缺少 markdown。`)
      }
      current = normalizeText(op.markdown)
    } else if (opAction === 'section') {
      current = buildNextText({ mode: 'section', anchor: op.anchor, oldText: current, markdown: op.markdown, fileRel })
    } else {
      throw wbError(CODES.INVALID_CONTENT, `write-set 不支持操作：${opAction}`, {
        hint: '支持 create / update / section；append 请走 appendText。',
      })
    }
  }
  return commitEntry(context, {
    action: row ? 'update' : 'create',
    target,
    mode: 'replace',
    markdown: current,
    baseRev: effectiveBaseRev,
    reason,
    actor,
    alias: effectiveAlias,
    ticketId,
  })
}

/** 移动：改名或换分类。sid 不变；只改前缀列与文件名，不重写正文内容。 */
export function moveEntry(context, { sid, baseRev, newName = null, category = null, newCategory = null, subPath = null, newSubPath = null, reason, batchId = null, actor = null, ticketId = null } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '移动条目必须带 reason。')
  /**
   * 参数别名归一（2026-12-07，P0）：
   * schema / AGENTS / SKILL / 写作规则一直写 `newCategory`、`newSubPath`，而实现只读 `category` / `subPath`，
   * 于是 `wb_move{newCategory}` 会走成 `NO_CHANGE + ok:true`（文件不动、看起来成功）。
   * 这里接受两个旧名并留 `LEGACY_ARG` 警告，保证"文档示例能用"，同时把调用方推向新名。
   */
  const warnings = []
  if (newCategory !== null && category === null) {
    category = newCategory
    warnings.push(warn('LEGACY_ARG', '参数 newCategory 已更名为 category；本次按 category 处理，请改调用方。'))
  }
  if (newSubPath !== null && subPath === null) {
    subPath = newSubPath
    warnings.push(warn('LEGACY_ARG', '参数 newSubPath 已更名为 subPath；本次按 subPath 处理，请改调用方。'))
  }
  const db = context.db
  const groupId = context.groupId
  const row = dbPortOf(context).dao.getEntryBySidInGroup(db, sid, groupId)
  if (!row) throw wbError(CODES.NOT_FOUND, `找不到 sid ${sid}。`, { hint: '先 wb_search{mode:"index"} 查 sid。' })
  if (row.parent_sid) throw wbError(CODES.INVALID_CONTENT, '这是子条目，不能单独移动；动它的父条目。')
  if (Number(baseRev) !== Number(row.current_rev)) {
    throw wbError(CODES.REV_CONFLICT, `baseRev 与当前 rev 不符：你给 ${baseRev ?? '(未给)'}，现在是 ${row.current_rev}。`, { hint: '先 wb_read 拿最新 rev。', data: { currentRev: row.current_rev } })
  }

  const oldAbs = assertInside(context.paths.docs, row.file, context.ports.fs)
  const raw = readIf(filePortOf(context), oldAbs)
  if (!raw) throw wbError(CODES.NOT_FOUND, `条目对应的 txt 不存在：${row.file}`, { hint: '先让 wb_read 触发一次对账。' })
  const oldText = raw.toString('utf8')

  const nextCategory = category ? normalizeCategoryId(category) : row.category_id
  if (!nextCategory) throw wbError(CODES.INVALID_NAME, `分类不合法：${category}`)
  const nextSubPath = subPath ? (subPath ?? []).filter(Boolean) : row.section_path ? row.section_path.split('｜') : []
  const nextName = newName ? safeSegment(newName, { label: '条目名' }) : row.name
  const nextFileName = fileNameOf({ categoryId: nextCategory, subPath: nextSubPath, name: nextName })
  const nextRel = fileRelOf(context, nextFileName)
  const nextAbs = fileAbsOf(context, nextFileName)
  if (nextRel === row.file && nextCategory === row.category_id) {
    return { sid: row.sid, displayId: displayId(row), rev: row.current_rev, file: row.file, lines: [row.start_line, row.end_line], warnings: [...warnings, warn('NO_CHANGE', '目标与现状一致，什么都没改。')], created: false }
  }

  const retitled = /^#\s+/m.test(oldText) ? oldText.replace(/^#\s+.*$/m, `# ${nextName}`) : `# ${nextName}\n${oldText}`
  /** 收尾阶段的警告（旧文件删不掉等）：与 commitEntry 同一套，别让失败只剩一句注释。 */
  pushReasonWarning(warnings, reason)
  /* 缺口 5（2026-12-02）：改名/换分类也是"写这个文件"，同样要领票（票按文件发） */
  const moveTicket = claimTicket({ context, fileRel: row.file, sessionId: String(actor?.sessionId ?? context.sessionId ?? 'default'), targetName: row.name, ticketId })
  if (!moveTicket.granted && moveTicket.code === 'TICKET_EXPIRED') {
    throw wbError(CODES.TICKET_EXPIRED, `「${row.name}」的工作票 ${ticketId} 已过期，不能继续移动/改名。`, { hint: '重新用 wb_ticket{action:"claim"} 领票并核对最新内容后再操作。', data: { file: row.file, ticketId } })
  }
  if (!moveTicket.granted && moveTicket.code === 'BASELINE_STALE') {
    throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续移动/改名（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: row.file, ticketId, claimedManifestDigest: moveTicket.claimedManifestDigest ?? null, manifestDigest: moveTicket.manifestDigest ?? null } })
  }
  if (!moveTicket.granted && moveTicket.code === 'TICKET_MISMATCH') {
    throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, { hint: '确认 ticketId 是这份文件、这个会话刚领到的票。', data: { file: row.file, ticketId } })
  }
  if (!moveTicket.granted) {
    throw wbError(CODES.TICKET_HELD, `「${row.name}」正在被另一个 agent 写入（${moveTicket.holder?.sessionId ?? '未知会话'}）。`, {
      hint: `你已进入排队，第 ${moveTicket.queuePosition} 位。改名/换分类也要等这张票；先去处理别的文件。`,
      data: { ticket: { file: row.file, queuePosition: moveTicket.queuePosition, holder: moveTicket.holder } },
    })
  }
  let moveCommitted = false
  const lock = filePortOf(context).acquireLock({ lockFile: filePortOf(context).join(context.paths.logs, '.write.lock') })
  try {
    filePortOf(context).mkdirSync(filePortOf(context).dirname(nextAbs), { recursive: true })
    atomicWrite(nextAbs, retitled, context.ports) // 先写新
    const stat = filePortOf(context).statSync(nextAbs)
    const result = dbPortOf(context).withWriteTx(db, () => {
      const categoryCode = ensureCategoryCode(db, groupId, nextCategory, { now: () => nowIso() }, context.ports.db)
      const currentRev = Number(row.current_rev ?? 0) + 1
      dbPortOf(context).dao.updateEntry(db, row.sid, {
        name: nextName,
        category_id: nextCategory,
        category_code: categoryCode,
        section_path: nextSubPath.join('｜'),
        file: nextRel,
        start_line: 1,
        end_line: 1,
        mtime_ms: Math.round(stat.mtimeMs),
        size: stat.size,
        hash: contentHash(Buffer.from(retitled, 'utf8'), context.ports.hash),
        updated_at: nowIso(),
        current_rev: currentRev,
      })
      dbPortOf(context).dao.reassignChildrenFile(db, { parentSid: row.sid, file: nextRel })
      reprojectFile(db, { groupId, fileRel: nextRel, text: retitled, stat }, context.ports)
      const revision = dbPortOf(context).appendRevision(db, {
        action: 'move',
        sid: row.sid,
        entry_key: row.entry_key,
        group_id: groupId,
        field: 'name/category',
        before: `${row.category_id}/${row.name} @ ${row.file}`,
        after: `${nextCategory}/${nextName} @ ${nextRel}`,
        reason,
        actor: actor?.actor ?? 'agent',
        session_id: actor?.sessionId ?? null,
        origin: actor?.origin ?? 'refine',
        batch_id: batchId,
        at: nowIso(),
      })
      return { rev: Number(revision.rev ?? currentRev) }
    })
    // 最后删旧（崩在中间时对账只会看到"新文件多了一篇"，不会判成"删条目"错位）
    try {
      filePortOf(context).unlinkSync(oldAbs)
    } catch (error) {
      /**
       * 别静默：以前这里是空 catch，注释写"已被 rename 走"。
       * 但占用/权限失败也走这条路 —— 结果用户目录里留下一个同名的旧文件，
       * 而 commitEntry 遇到同一种失败是会 push STALE_FILE 的（两条收尾路径不对称）。
       * 已是正确的成对处理：记一条警告，让调用方去清理。
       */
      if (error?.code !== 'ENOENT') {
        warnings.push(warn('STALE_FILE', `改名后旧文件没删掉（${error?.code ?? '未知原因'}）：${relPath(context, oldAbs)}。新文件已就位，旧文件需要手动清理，否则下次对账会把它当成一篇陌生文档。`))
      }
    }
    moveCommitted = true
    const fresh = dbPortOf(context).dao.getEntryBySid(db, row.sid)
    return { sid: fresh.sid, displayId: displayId(fresh), rev: result.rev, file: nextRel, lines: [fresh.start_line, fresh.end_line], warnings, created: false }
  } finally {
    lock.release()
    // 缺口 5：核销改名这张票（未成功也要放，否则这张票会占满 TTL）
    releaseTicket({
      context,
      fileRel: row.file,
      sessionId: String(actor?.sessionId ?? context.sessionId ?? 'default'),
      committed: moveCommitted,
      targetName: row.name,
      reason,
    })
  }
}

/* ------------------------- W-07：批量搬家（batch_id） ------------------------- */

/**
 * 一次搬多条：共用一个 `batch_id`，台账因此能按批次回溯。
 * 单条失败**不中断**其余（进 `failed[]`）。
 */
export function moveEntries(context, { targets = [], reason, category = null, newCategory = null, subPath = null, newSubPath = null, actor = null, atomic = false } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '批量搬家必须带 reason。')
  if (!Array.isArray(targets) || targets.length === 0) {
    throw wbError(CODES.INVALID_CONTENT, '批量搬家需要 targets（至少一条）。', {
      hint: 'targets: [{ sid, baseRev, newName?, category?, subPath? }]',
    })
  }
  /** 顶层的旧名 / 新名都接受；每个 target 里也有同样一组别名（见 moveEntry 的注释）。 */
  const baseCategory = category ?? newCategory ?? null
  const baseSubPath = subPath ?? newSubPath ?? null
  const warnings = []
  if (newCategory !== null && category === null) warnings.push(warn('LEGACY_ARG', '参数 newCategory 已更名为 category；本次按 category 处理。'))
  if (newSubPath !== null && subPath === null) warnings.push(warn('LEGACY_ARG', '参数 newSubPath 已更名为 subPath；本次按 subPath 处理。'))
  const batchId = `bulk-${Date.now().toString(36)}-${context.ports.hash.randomHex(3)}`
  const moved = []
  const failed = []
  const applyOne = (item) => {
    const result = moveEntry(context, {
      sid: item?.sid,
      baseRev: item?.baseRev,
      newName: item?.newName ?? null,
      category: item?.category ?? item?.newCategory ?? baseCategory,
      subPath: item?.subPath ?? item?.newSubPath ?? baseSubPath,
      reason,
      batchId,
      actor,
    })
    moved.push({ sid: result.sid, rev: result.rev, file: result.file })
  }
  if (atomic === true) {
    try {
      withCanonTx(context, () => { for (const item of targets) applyOne(item) })
    } catch (error) {
      throw wbError(error?.code ?? CODES.CHANGE_SET_CONFLICT, `批量搬家（atomic）中途失败，已整体回滚：${String(error?.message ?? error)}`, {
        hint: '整批没有生效：修正失败的条目后重试；不要用单条结果推断已部分完成。',
        data: { batchId, failedItem: error?.data?.item ?? null, cause: String(error?.message ?? error).slice(0, 300), rolledBack: true },
      })
    }
    return { batchId, total: targets.length, moved, failed, warnings, atomic: true, rolledBack: false }
  }
  for (const item of targets) {
    try { applyOne(item) } catch (error) {
      failed.push({ sid: item?.sid ?? null, code: error?.code ?? CODES.INTERNAL_ERROR, message: String(error?.message ?? error).slice(0, 300) })
    }
  }
  return { batchId, total: targets.length, moved, failed, warnings, atomic: false }
}

/**
 * 删别名（I1，2026-12-03）：别名"只加不删"指的是**写入**不删；真要收回一个叫法走这里。
 * 与写一样进台账（action:"alias"，before=被删的别名），删完回最新别名清单。
 */
export function removeAliases(context, { sid = null, remove = [], reason, actor = null, ticketId = null } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '删别名必须带 reason。', { hint: '例如「这个叫法只在一章里用过，收回」。' })
  const list = normalizeAliasInput(remove)
  if (list.length === 0) throw wbError(CODES.INVALID_CONTENT, 'remove 里没有别名。', { hint: 'remove:["炽天使"]' })
  const db = context.db
  const groupId = context.groupId
  const row = dbPortOf(context).dao.getEntryBySidInGroup(db, sid, groupId)
  if (!row) throw wbError(CODES.NOT_FOUND, `找不到 sid ${sid ?? '(未给)'}。`, { hint: '先 wb_search{mode:"index"} 查 sid。' })
  const aliasSession = String(actor?.sessionId ?? context.sessionId ?? 'default')
  const aliasTicket = claimTicket({ context, fileRel: row.file, sessionId: aliasSession, targetName: row.name, ticketId })
  if (!aliasTicket.granted && aliasTicket.code === 'TICKET_EXPIRED') throw wbError(CODES.TICKET_EXPIRED, `「${row.name}」的工作票 ${ticketId} 已过期，不能继续删别名。`, { hint: '重新用 wb_ticket{action:"claim"} 领票后再操作。', data: { file: row.file, ticketId } })
  if (!aliasTicket.granted && aliasTicket.code === 'TICKET_MISMATCH') throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, { hint: '确认 ticketId 是这份文件、这个会话刚领到的票。', data: { file: row.file, ticketId } })
  if (!aliasTicket.granted && aliasTicket.code === 'BASELINE_STALE') throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续删别名（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: row.file, claimedManifestDigest: aliasTicket.claimedManifestDigest ?? null, manifestDigest: aliasTicket.manifestDigest ?? null } })
  if (!aliasTicket.granted) throw wbError(CODES.TICKET_HELD, `「${row.name}」正在被另一个 agent 写入（${aliasTicket.holder?.sessionId ?? '未知会话'}）。`, { hint: `你已进入排队，第 ${aliasTicket.queuePosition} 位。`, data: { ticket: { file: row.file, queuePosition: aliasTicket.queuePosition, holder: aliasTicket.holder } } })
  const removed = []
  let aliasCommitted = false
  try {
    dbPortOf(context).withWriteTx(db, () => {
      for (const alias of list) {
        if (dbPortOf(context).dao.deleteAlias(db, { groupId, sid: row.sid, alias })) removed.push(alias)
      }
      if (removed.length > 0) {
        dbPortOf(context).appendRevision(db, {
          action: 'alias',
          sid: row.sid,
          entry_key: row.entry_key,
          group_id: groupId,
          field: 'alias',
          before: removed.join('、'),
          after: null,
          reason,
          actor: actor?.actor ?? 'agent',
          session_id: actor?.sessionId ?? null,
          at: nowIso(),
        })
      }
    })
    aliasCommitted = true
    return { sid: row.sid, displayId: displayId(row), removed, aliases: dbPortOf(context).dao.listAliases(db, { groupId, sid: row.sid }) }
  } finally {
    releaseTicket({ context, fileRel: row.file, sessionId: aliasSession, committed: aliasCommitted, targetName: row.name, reason, diff: `alias remove: ${list.join('、')}` })
  }
}

/* --------------------------- W-06：合并条目 --------------------------- */

/** 把多篇 doc 的字段拼成一篇（子条目按标题去重，目标优先）。 */
function buildMergedMarkdown({ title, blocks, children }) {
  const summary = blocks.map((block) => block.head.summary).find((text) => String(text ?? '').trim()) ?? ''
  const lines = [`# ${title}`, `简介：${summary}`, '详情：']
  blocks.forEach((block, index) => {
    const detail = String(block.head.detail ?? '').trim()
    if (!detail) return
    if (index > 0) lines.push(`〔合并自「${block.head.title}」〕`)
    for (const line of detail.split('\n')) lines.push(line)
  })
  const seen = new Set()
  const locators = []
  for (const block of blocks) {
    for (const line of String(block.head.sourceBlock ?? '').split('\n')) {
      const text = line.trim()
      if (!text || seen.has(text)) continue
      seen.add(text)
      locators.push(text)
    }
  }
  lines.push('用户原文：')
  for (const line of locators) lines.push(line)
  const aiLines = []
  for (const block of blocks) {
    for (const line of String(block.head.aiBlock ?? '').split('\n')) {
      if (line.trim()) aiLines.push(line)
    }
  }
  if (aiLines.length > 0) {
    lines.push('AI 补充：')
    for (const line of aiLines) lines.push(line)
  }
  /**
   * 2026-12-03（C4）：合并要保住「未收录」与子条目的「AI 补充」。
   *
   * 以前这里只拼 简介/详情/用户原文 —— 子条目里的 AI 补充与未收录**静默消失**，
   * 和"删改必须可见"的铁律直接冲突。现在按块收齐，去重后写回。
   */
  const omissionLines = []
  for (const block of blocks) {
    const text = String(block.head.omission ?? '').trim()
    if (text) omissionLines.push(text)
  }
  if (omissionLines.length > 0) {
    lines.push(`未收录：${[...new Set(omissionLines)].join('；')}`)
  }
  for (const child of children) {
    lines.push(`## ${child.title}`, `简介：${child.summary ?? ''}`, '详情：')
    for (const line of String(child.detail ?? '').split('\n')) lines.push(line)
    lines.push('用户原文：')
    for (const line of String(child.sourceBlock ?? '').split('\n')) {
      if (line.trim()) lines.push(line.trim())
    }
    const childAi = String(child.aiBlock ?? '').trim()
    if (childAi) {
      lines.push('AI 补充：')
      for (const line of childAi.split('\n')) if (line.trim()) lines.push(line)
    }
    const childOmission = String(child.omission ?? '').trim()
    if (childOmission) lines.push(`未收录：${childOmission}`)
  }
  return lines.join('\n') + '\n'
}

/**
 * W-06：把 `sources` 合并进 `target`（2.0 `merge_entries` 的 2.1 版）。
 *
 * 语义：目标条目留存、正文与来源按字段并起来、子条目按标题去重；
 * 被合并的条目走软删（进 `.已删/`，可恢复）；台账留一条 `action:'merge'`。
 */
export function mergeEntries(context, { target = {}, sources = [], reason, baseRev = null, actor = null, preview = false, updateReferences = false } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '合并必须带 reason。', { hint: '例如「两条重复，合并后删掉旧的那条」。' })
  const db = context.db
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '合并需要库：请以读写模式打开工作区。')

  /**
   * 外层持租约（2026-12-01）。
   *
   * 合并 = 「改目标」+「删来源」两步。原先两步之间**没有任何租约**：commitEntry 自己抢一次又放掉，
   * deleteEntry 根本不抢锁 —— 于是中间崩掉会留下「目标已合并、来源还在」的半成品，
   * 台账里只有一条 merge、没有对应的删除记录，事后没人看得出差了什么。
   *
   * 现在整段包在**一把**租约里。租约进程内可重入（core/lock.mjs 的 HELD），
   * 所以里面的 commitEntry / reconcile 照常抢，不会自己和自己打架。
   */
  // 显式租约作用域：整段合并只持一把锁，里面的 commitEntry / reconcile 会 join（不会自己和自己打架）
  if (preview === true) return mergeEntriesLocked(context, { target, sources, reason, baseRev, actor, preview: true })
  return filePortOf(context).withWriteLease(filePortOf(context).join(context.paths.logs, '.write.lock'), () =>
    withCanonTx(context, () => mergeEntriesLocked(context, { target, sources, reason, baseRev, actor, updateReferences: updateReferences === true })),
  )
}

function scanMergeTextReferences(context, db, groupId, targetRow, sourceRows) {
  const dao = dbPortOf(context).dao
  const terms = []
  for (const row of sourceRows) {
    for (const name of [row.name, ...dao.listAliases(db, { groupId, sid: row.sid })]) {
      const term = String(name ?? '').trim()
      if (term && !terms.includes(term)) terms.push(term)
    }
  }
  const references = []
  const sourceIds = new Set(sourceRows.map((row) => row.sid))
  const port = filePortOf(context)
  for (const other of dao.listEntries(db, { groupId, includeDeleted: false }) ?? []) {
    if (other.deleted_at || other.sid === targetRow.sid || sourceIds.has(other.sid)) continue
    let text = ''
    try { text = String(port.readFileSync(port.join(context.paths.docs, other.file), 'utf8')) } catch { continue }
    const matchedTerms = terms.filter((term) => text.includes(term))
    if (matchedTerms.length === 0) continue
    references.push({ sid: other.sid, name: other.name, file: other.file, currentRev: Number(other.current_rev ?? 0), matchedTerms, occurrences: matchedTerms.reduce((sum, term) => sum + text.split(term).length - 1, 0) })
  }
  return { terms, references }
}
/** mergeEntries 的持锁部分（外层保证这一整段是同一次租约）。 */
function mergeEntriesLocked(context, { target = {}, sources = [], reason, baseRev = null, actor = null, preview = false, updateReferences = false } = {}) {
  const db = context.db
  const groupId = context.groupId
  const targetRow = locateTarget(db, { groupId, sid: target.sid, category: target.category, subPath: target.subPath, name: target.name }, dbPortOf(context).dao)
  if (!targetRow) {
    throw wbError(CODES.NOT_FOUND, `找不到合并目标：${target.name ?? target.sid ?? '(未给)'}`, { hint: '先 wb_search{mode:"index"} 查到 sid。' })
  }
  if (targetRow.parent_sid) {
    throw wbError(CODES.INVALID_CONTENT, `「${targetRow.name}」是子条目，不能作为合并目标。`, { hint: '合并只能发生在两个顶层条目之间。' })
  }
  if (!Array.isArray(sources) || sources.length === 0) {
    throw wbError(CODES.INVALID_CONTENT, 'merge 需要 sources（至少一条）。', { hint: 'sources: [{ sid }] 或 [{ name, category }]。' })
  }

  const sourceRows = []
  for (const item of sources) {
    const src = locateTarget(db, { groupId, sid: item?.sid ?? (typeof item === 'string' ? item : null), category: item?.category, subPath: item?.subPath, name: item?.name }, dbPortOf(context).dao)
    if (!src) throw wbError(CODES.NOT_FOUND, `找不到要合并的条目：${item?.name ?? item?.sid ?? JSON.stringify(item)}`)
    if (src.parent_sid) throw wbError(CODES.INVALID_CONTENT, `「${src.name}」是子条目，不能单独合并（合它的父条目）。`)
    if (src.sid === targetRow.sid) throw wbError(CODES.INVALID_CONTENT, '不能把条目合并进它自己。')
    if (!sourceRows.some((row) => row.sid === src.sid)) sourceRows.push(src)
  }

  const blocks = []
  for (const row of [targetRow, ...sourceRows]) {
    const abs = assertInside(context.paths.docs, row.file, context.ports.fs)
    const raw = readIf(filePortOf(context), abs)
    if (!raw) throw wbError(CODES.NOT_FOUND, `条目「${row.name}」对应的 txt 不存在：${row.file}`, { hint: '先 wb_read 触发一次对账。' })
    const parsed = parseBody(raw.toString('utf8'), { fileName: `${row.file.split('/').pop()}` })
    if (!parsed.ok || !parsed.head) {
      throw wbError(CODES.UNPARSABLE_TXT, `「${row.name}」的正文不合法，不能合并。`, { data: { file: row.file, errors: parsed.errors } })
    }
    blocks.push(parsed)
  }

  const seenChild = new Set()
  const children = []
  for (const block of blocks) {
    for (const child of block.children ?? []) {
      if (seenChild.has(child.title)) continue
      seenChild.add(child.title)
      children.push(child)
    }
  }

  const markdown = buildMergedMarkdown({ title: targetRow.name, blocks, children })
  /**
   * `baseRev` **必须由调用方给**（2026-11-26 自查修正）。
   *
   * 先前写成 `baseRev ?? targetRow.current_rev`：省略 baseRev 时偷偷塞当前 rev，
   * 冲突检测形同虚设 —— 别人刚改过这条，合并照样覆盖，而且台账上看不出异常。
   * 现在与 update 同一条纪律：不给 baseRev 就是 REV_CONFLICT。
   */
  if (baseRev === null || baseRev === undefined) {
    throw wbError(CODES.REV_CONFLICT, `合并目标「${targetRow.name}」已存在（rev ${targetRow.current_rev}），这次没带 baseRev。`, {
      hint: `先 wb_read 拿到 rev，再带 baseRev:${targetRow.current_rev} 合并。`,
      data: { currentRev: targetRow.current_rev, sid: targetRow.sid },
    })
  }
  if (preview === true) {
    const dao = dbPortOf(context).dao
    const targetAliases = new Set(dao.listAliases(db, { groupId, sid: targetRow.sid }))
    const redirectsPlanned = []
    const redirectsOmittedPlanned = []
    const relationsToMigrate = []
    const relationsToDrop = []
    for (const row of sourceRows) {
      for (const name of [row.name, ...dao.listAliases(db, { groupId, sid: row.sid })]) {
        const alias = String(name ?? '').trim()
        if (!alias || alias === targetRow.name || targetAliases.has(alias)) continue
        if (targetAliases.size >= 8) { redirectsOmittedPlanned.push(alias); continue }
        const owner = dao.findAliasOwner(db, { groupId, alias, excludeSid: targetRow.sid })
        if (owner && !sourceRows.some((r) => r.sid === owner.sid)) { redirectsOmittedPlanned.push(alias); continue }
        const live = dao.findLiveTopByName(db, { groupId, name: alias })
        if (live && live.sid !== targetRow.sid && !sourceRows.some((r) => r.sid === live.sid)) { redirectsOmittedPlanned.push(alias); continue }
        redirectsPlanned.push(alias)
        targetAliases.add(alias)
      }
      for (const rel of dao.listRelations(db, { groupId, sid: row.sid, limit: 1000 })) {
        const sourceSid = rel.source_sid === row.sid ? targetRow.sid : rel.source_sid
        const targetSid = rel.target_sid === row.sid ? targetRow.sid : rel.target_sid
        if (sourceSid === targetSid) relationsToDrop.push({ core: rel.core, label: rel.label ?? '', reason: 'self-loop-after-merge' })
        else relationsToMigrate.push({ core: rel.core, label: rel.label ?? '', source: sourceSid, target: targetSid, from: row.sid })
      }
    }
    // MOD-01：正文引用预览——扫描其他存活条目的 txt 是否出现来源旧名/别名；只报告，不自动改正文。
    const textReferences = []
    try {
      const terms = []
      for (const row of sourceRows) {
        for (const name of [row.name, ...dao.listAliases(db, { groupId, sid: row.sid })]) {
          const term = String(name ?? '').trim()
          if (term && !terms.includes(term)) terms.push(term)
        }
      }
      const sourceIds = new Set(sourceRows.map((row) => row.sid))
      const port = filePortOf(context)
      for (const other of dao.listEntries(db, { groupId, includeDeleted: false }) ?? []) {
        if (other.deleted_at || other.sid === targetRow.sid || sourceIds.has(other.sid)) continue
        let text = ''
        try { text = String(port.readFileSync(port.join(context.paths.docs, other.file), 'utf8')) } catch { continue }
        const matchedTerms = terms.filter((term) => text.includes(term))
        if (matchedTerms.length === 0) continue
        textReferences.push({
          sid: other.sid,
          name: other.name,
          file: other.file,
          matchedTerms,
          occurrences: matchedTerms.reduce((sum, term) => sum + text.split(term).length - 1, 0),
          note: '正文提到被合并来源的旧名/别名；合并不会自动改写正文，请后续人工核对',
        })
      }
    } catch { /* 正文引用扫描失败不阻断预览 */ }
    return {
      preview: true,
      target: { sid: targetRow.sid, name: targetRow.name, file: targetRow.file, rev: Number(targetRow.current_rev ?? 0) },
      sources: sourceRows.map((row) => ({ sid: row.sid, name: row.name, file: row.file, rev: Number(row.current_rev ?? 0) })),
      merged: sourceRows.length,
      baseRevRequired: targetRow.current_rev,
      redirectsPlanned,
      redirectsOmittedPlanned,
      sidRedirectsPlanned: sourceRows.map((row) => ({ fromSid: row.sid, toSid: targetRow.sid })),
      relationsToMigrate,
      relationsToDrop,
      textReferences,
      textReferencesNote: '正文引用仅预览，不会自动改写；合并完成后请人工核对或另行改写。',
      note: '预览：未写盘、未改库、未领票/加锁。确认无误后去掉 preview 重新调用（需带 baseRev 与对应票据）。',
    }
  }
  const textReferencesUpdated = []
  if (updateReferences === true) {
    const dao = dbPortOf(context).dao
    const summary = sourceRows.map((row) => row.name).join('、')
    const { terms, references } = scanMergeTextReferences(context, db, groupId, targetRow, sourceRows)
    for (const ref of references) {
      const fresh = dao.getEntryBySid(db, ref.sid)
      if (!fresh || fresh.deleted_at) continue
      let text = ''
      try { text = String(filePortOf(context).readFileSync(filePortOf(context).join(context.paths.docs, fresh.file), 'utf8')) } catch { continue }
      let next = text
      for (const term of terms) next = next.split(term).join(targetRow.name)
      if (next === text) continue
      const changed = commitEntry(context, {
        action: 'update',
        target: { sid: fresh.sid },
        markdown: next,
        baseRev: Number(fresh.current_rev ?? 0),
        reason: `合并「${summary}」后更新正文引用为「${targetRow.name}」`,
        actor: { actor: 'merge', origin: 'merge', reason: 'merge-update-references' },
      })
      textReferencesUpdated.push({ sid: fresh.sid, name: fresh.name, file: fresh.file, terms: ref.matchedTerms, rev: Number(changed.rev ?? 0) })
    }
  }
  const written = commitEntry(context, {
    action: 'update',
    target: { sid: targetRow.sid },
    markdown,
    reason,
    baseRev,
    actor: actor ?? { actor: 'agent', origin: 'merge' },
  })

  // MOD-01：合并来源旧 SID 建立稳定重定向（存入别名表特殊键，用户可见别名列表会过滤）。
  const sidRedirects = []
  try {
    const dao = dbPortOf(context).dao
    for (const row of sourceRows) {
      if (typeof dao.insertSidRedirect !== 'function') continue
      dao.insertSidRedirect(db, { groupId, fromSid: row.sid, toSid: targetRow.sid, createdAt: nowIso() })
      sidRedirects.push({ fromSid: row.sid, toSid: targetRow.sid })
    }
  } catch { /* 重定向失败不阻断合并；返回值如实反映 */ }
  // MOD-01：合并前把来源条目的图谱关系迁到目标（自环丢弃；来源软删触发器随后清掉旧边）。
  const relationsMigrated = []
  const relationsDropped = []
  try {
    const dao = dbPortOf(context).dao
    for (const row of sourceRows) {
      const rels = dao.listRelations(db, { groupId, sid: row.sid, limit: 1000 })
      for (const rel of rels) {
        const sourceSid = rel.source_sid === row.sid ? targetRow.sid : rel.source_sid
        const targetSid = rel.target_sid === row.sid ? targetRow.sid : rel.target_sid
        if (sourceSid === targetSid) { relationsDropped.push({ core: rel.core, label: rel.label ?? '', reason: 'self-loop-after-merge' }); continue }
        try {
          dao.insertRelation(db, { group_id: groupId, source_sid: sourceSid, target_sid: targetSid, core: rel.core, label: rel.label ?? '', reason: rel.reason ?? '', origin: rel.origin ?? 'agent', confidence: rel.confidence ?? 1.0, created_at: rel.created_at ?? nowIso() })
          relationsMigrated.push({ core: rel.core, label: rel.label ?? '', from: row.sid, source: sourceSid, target: targetSid })
        } catch { relationsDropped.push({ core: rel.core, label: rel.label ?? '', reason: 'insert-failed' }) }
      }
    }
  } catch { /* 关系迁移失败不阻断合并；返回值如实反映 */ }

  const mergedSids = []
  for (const row of sourceRows) {
    /**
     * 删之前**现读一次 rev**：`commitEntry` 与上一次 `deleteEntry` 都可能触发对账，
     * 把剩下那条的 current_rev 推高；拿最开始读到的 rev 去删会误报 REV_CONFLICT。
     */
    const fresh = dbPortOf(context).dao.getEntryBySid(db, row.sid)
    if (!fresh || fresh.deleted_at) continue
    deleteEntry(context, {
      sid: fresh.sid,
      baseRev: Number(fresh.current_rev ?? 0),
      force: true,
      reason: `合并进「${targetRow.name}」：${reason}`,
    })
    mergedSids.push(fresh.sid)
  }

  // MOD-01：合并后把来源旧名与别名重定向到目标条目（最多保留目标 8 个别名），旧引用仍可解析。
  const redirects = []
  const redirectsOmitted = []
  try {
    const dao = dbPortOf(context).dao
    const existing = new Set(dao.listAliases(db, { groupId, sid: targetRow.sid }))
    const capacity = Math.max(0, 8 - existing.size)
    for (const row of sourceRows) {
      const sourceAliases = dao.listAliases(db, { groupId, sid: row.sid })
      const sourceRecords = typeof dao.listAliasRecords === 'function' ? dao.listAliasRecords(db, { groupId, sid: row.sid }) : []
      for (const name of [row.name, ...sourceAliases]) {
        const alias = String(name ?? '').trim()
        if (!alias || alias === targetRow.name || existing.has(alias)) continue
        if (redirects.length >= capacity) { redirectsOmitted.push(alias); continue }
        const owner = dao.findAliasOwner(db, { groupId, alias, excludeSid: targetRow.sid })
        if (owner && owner.sid !== row.sid) { redirectsOmitted.push(alias); continue }
        const live = dao.findLiveTopByName(db, { groupId, name: alias })
        if (live && live.sid !== targetRow.sid) { redirectsOmitted.push(alias); continue }
        const sourceMeta = sourceRecords.find((record) => record.alias === alias) ?? null
        if (owner) { try { dao.deleteAlias(db, { groupId, sid: row.sid, alias }) } catch { /* ignore */ } }
        dao.insertAlias(db, { alias, groupId, sid: targetRow.sid, createdAt: nowIso(), kind: sourceMeta?.kind ?? 'old', language: sourceMeta?.language ?? null, culture: sourceMeta?.culture ?? null, time: sourceMeta?.time ?? null, source: sourceMeta?.source ?? null, resolutionStatus: sourceMeta?.resolutionStatus ?? null, evidenceRefs: sourceMeta?.evidenceRefs ?? null, relatedEntities: sourceMeta?.relatedEntities ?? null, entityType: sourceMeta?.entityType ?? null })
        redirects.push(alias)
        existing.add(alias)
      }
    }
  } catch { /* 重定向失败不阻断已完成的合并；返回值会如实反映 */ }
  const revision = dbPortOf(context).appendRevision(db, {
    action: 'merge',
    sid: targetRow.sid,
    entry_key: targetRow.entry_key,
    group_id: groupId,
    field: 'sources',
    before: sourceRows.map((row) => row.name).join('、'),
    after: targetRow.name,
    reason,
    actor: actor?.actor ?? 'merge',
    session_id: actor?.sessionId ?? null,
    at: nowIso(),
  })

  return {
    sid: targetRow.sid,
    displayId: displayId(targetRow),
    rev: written.rev,
    merged: sourceRows.length,
    mergedSids,
    redirects,
    redirectsOmitted,
    relationsMigrated,
    relationsDropped,
    sidRedirects,
    textReferencesUpdated,
    revisionRev: Number(revision.rev ?? 0),
  }
}

