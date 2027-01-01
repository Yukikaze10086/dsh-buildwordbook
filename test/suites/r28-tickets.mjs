// R28：工作票与并发锁（第四维，2026-12-02）。
//
// 第三维是"整个工作区一把写租约"：A 写甲、B 写乙也得干等，B 只知道 LOCKED。
// 第四维把票按**具体文件**发，票簿放在**插件侧**（`<dataDir>/写票.json`，与 bindings/unlock 同层），
// 所以每张票都记 **cwd**（跨工作区共享时必须能认出来）。
//
//   · 同文件 → 排队（第 N 位），提示先去写别的文件；
//   · 别的文件 → 立刻发（票是文件粒度）；
//   · 核销时把队首那张标成"预备"，下次它来写直接发；
//   · 30 分钟内同一设定名被别人改过 → 附上次"改了什么"（diff 摘要）+ reason + 人 + 时间；
//     内容相同只提示重复；**超过 30 分钟一律不提示**；
//   · 每个文件留最近 10 次写入（设定名 + 时间 + hash + reason + diff）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { closePluginDb, loadWorkTicketStore, openPluginDb } from '../../src/infrastructure/plugin-db/index.mjs'
import { nodeFilePort, nodeHashPort } from '../../src/infrastructure/fs/index.mjs'
import * as pluginDb from '../../src/infrastructure/plugin-db/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r28/工作票与并发锁（按文件互斥 · 排队 · 30 分钟热冲突 · 票簿在插件侧）',
  layer: 'core',
  kind: 'new',
  batch: 'R28',
  async run(t) {
    const { claimTicket, releaseTicket, renewTicket, ticketStatus, changedSummary, ticketsFileOf, HISTORY_KEEP, CONFLICT_WINDOW_MS } =
      await load('src/application/tickets/index.mjs')

    /* ── ① 票的语义（直接对票簿操作，不掺条目写入）──────────── */
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tickets-'))
    // 控制面必须在工作区之外：数据目录与工作区是两个平行目录（2026-12-03 用户决断）
    const dataDir = path.join(tmp, 'data')
    const wsDir = path.join(tmp, 'ws')
      const stub = { config: { dataDir }, paths: { docs: path.join(wsDir, 'docs'), cwd: wsDir }, cwd: wsDir, ports: { fs: nodeFilePort, hash: nodeHashPort, pluginDb } }
      const readTicketStore = () => {
        const db = openPluginDb({ dataDir, roots: [wsDir] })
        try { return loadWorkTicketStore(db) } finally { closePluginDb(db) }
      }
      const legacyKey = path.join(stub.paths.docs, '旧票.txt').split(path.sep).join('/')
      fs.mkdirSync(stub.paths.docs, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      fs.writeFileSync(path.join(dataDir, '写票.json'), JSON.stringify({
        version: 1,
        files: {
          [legacyKey]: {
            cwd: wsDir,
            file: '旧票.txt',
            holder: { ticketId: 'legacy-ticket', sessionId: 'legacy-session', cwd: wsDir, at: new Date().toISOString(), ttl: 5 * 60 * 1000, renewals: 0, targetName: '旧票', intent: '旧票意图', checkedIn: false },
            waiting: [],
            history: [],
          },
        },
      }, null, 2), 'utf8')
      const legacyStatus = ticketStatus({ context: stub, sessionId: 'legacy-session' })
      t.eq(legacyStatus.holders.some((row) => row.sessionId === 'legacy-session'), true, '旧 写票.json 首次读取被导入 DB')
      const legacyClaim = claimTicket({ context: stub, fileRel: '旧票.txt', sessionId: 'new-session', targetName: '旧票' })
      t.eq(legacyClaim.granted, false, '导入后的旧票仍阻止新会话抢占')
    try {
      t.eq(path.basename(ticketsFileOf(stub)), '写票.json', '票簿落在插件数据目录（不是工作区）')

      /* 控制面位置守卫（2026-12-03）：数据目录落在工作区内 / 缺失 → 一律拒，不回退到工作区 */
      const leaky = { config: { dataDir: path.join(wsDir, '工作日志') }, paths: { docs: path.join(wsDir, 'docs'), cwd: wsDir }, cwd: wsDir, ports: { fs: nodeFilePort, hash: nodeHashPort, pluginDb } }
      let unsafe = null
      try {
        claimTicket({ context: leaky, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-X' })
      } catch (error) {
        unsafe = error
      }
      t.eq(unsafe?.code, 'CONTROL_DIR_UNSAFE', '数据目录落在工作区内 → 领票被拒（票不能被 agent 改）')
      t.eq(ticketsFileOf(leaky), null, '不安全的目录不返回票簿路径（不回退到工作区）')
      t.eq(ticketStatus({ context: leaky }).unsafe, true, '状态快照标记 unsafe（诊断可见），但不抛')
      t.eq(ticketsFileOf({ config: {}, paths: { logs: path.join(wsDir, 'logs') } }), null, '缺 dataDir 时不回退到 工作日志/')

      const a = claimTicket({ context: stub, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-A', targetName: '甲' })
      t.eq(a.granted, true, 'A 领票成功')
      t.ok(typeof a.ticketId === 'string' && a.ticketId.length > 0, '票有 id')
      claimTicket({ context: stub, fileRel: '种族与生命｜己.txt', sessionId: 'sess-A', targetName: '己' })
      const renew1 = renewTicket({ context: stub, fileRel: '种族与生命｜己.txt', sessionId: 'sess-A' })
      const renew2 = renewTicket({ context: stub, fileRel: '种族与生命｜己.txt', sessionId: 'sess-A' })
      t.eq(renew1.renewed, true, '工作票 v2：同一持有者可续票一次')
      t.eq(renew1.renewals, 1, '续票计数为 1')
      t.eq(renew2.renewed, false, '第二次续票被拒')
      t.eq(renew2.reason, 'limit', '续票上限为 1 次')
      claimTicket({ context: stub, fileRel: '种族与生命｜庚.txt', sessionId: 'sess-D', targetName: '庚', intent: '补齐庚的规则' })
      const intentStore = readTicketStore()
      const intentHolder = intentStore.files?.[path.join(stub.paths.docs, '种族与生命｜庚.txt')]?.holder
        ?? Object.values(intentStore.files ?? {}).find((item) => item?.holder?.sessionId === 'sess-D')?.holder
      t.eq(intentHolder?.intent, '补齐庚的规则', '领票记录意图（v2 意图前置）')

      const b = claimTicket({ context: stub, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-B', targetName: '甲' })
      t.eq(b.granted, false, 'B 领同一文件 → 拒')
      t.eq(b.queuePosition, 1, 'B 被告知排第 1 位')
      t.eq(b.holder?.sessionId, 'sess-A', '拒的回执说清是谁占着')

      const other = claimTicket({ context: stub, fileRel: '种族与生命｜乙.txt', sessionId: 'sess-B', targetName: '乙' })
      t.eq(other.granted, true, '票是**按文件**的：B 写另一个文件立刻拿到票')

      const again = claimTicket({ context: stub, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-A', targetName: '甲' })
      t.eq(again.granted, true, '持有者自己重复领同一文件 → 仍拿到（幂等）')

      const released = releaseTicket({ context: stub, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-A', committed: true, targetName: '甲', contentHash: 'h1', reason: '补写换羽', excerpt: '甲的第一版正文', diff: '-旧句 | +新句' })
      t.eq(released.released, true, 'A 核销成功')
      t.eq(released.promoted, 'sess-B', '核销时把队首（B）标成预备')

      const b3 = claimTicket({ context: stub, fileRel: '种族与生命｜甲.txt', sessionId: 'sess-B', targetName: '甲' })
      t.eq(b3.granted, true, 'B 重试拿到票（不用再排）')
      t.eq(b3.recent?.sessionId, 'sess-A', 'B 拿到票的同时看到"上一次是谁写的"')
      t.eq(b3.recent?.diff, '-旧句 | +新句', 'B 能看到 A **改了什么**（diff 摘要），不只是正文片段')
      t.eq(b3.recent?.checkedIn, true, '历史记录带"已核销"标记')

      const store = readTicketStore()
      const entry = Object.values(store.files)[0]
      t.eq(entry.cwd, wsDir, '票簿记录里带 cwd（跨工作区共享时靠它认亲）')
      t.eq(typeof entry.file, 'string', '票簿记录里带文件名（人看诊断要能读懂）')

      const status = ticketStatus({ context: stub, sessionId: 'sess-B' })
      t.eq(status.mine.some((row) => row.role === 'holder'), true, 'status 能列出"我持有的票"')
      t.ok(status.holders.length >= 1, 'status 能列出全局持有者（含 cwd / ticketId）')
      t.eq(typeof status.holders[0].cwd, 'string', '持有者记录里有 cwd')

      /* TTL：持有者崩了不能永久锁死 */
      claimTicket({ context: stub, fileRel: '种族与生命｜丙.txt', sessionId: 'sess-A', now: Date.now() - 30 * 60 * 1000 })
      const takeover = claimTicket({ context: stub, fileRel: '种族与生命｜丙.txt', sessionId: 'sess-C' })
      t.eq(takeover.granted, true, '持有者超过 TTL 未核销 → 别人可以接手')
      t.eq(takeover.expired, true, '接手时明确标记"上一张已过期"')

      /* ── ② 30 分钟热冲突窗口 ──────────────────────────────── */
      const now = Date.now()
      const entryFile = '种族与生命｜丁.txt'
      claimTicket({ context: stub, fileRel: entryFile, sessionId: 'sess-A', targetName: '丁' })
      releaseTicket({ context: stub, fileRel: entryFile, sessionId: 'sess-A', committed: true, targetName: '丁', contentHash: 'same', reason: '首次建立', excerpt: '丁的正文', diff: '+丁的新段', now: now - 10 * 60 * 1000 })

      const inWindow = claimTicket({ context: stub, fileRel: entryFile, sessionId: 'sess-B', targetName: '丁', now })
      t.eq(Boolean(inWindow.recent), true, '10 分钟内同一设定名 → 有"最近一次"可对比')
      t.eq(inWindow.recent.sameContent, false, '内容不同 → 标记为冲突（不是重复）')
      t.eq(inWindow.recent.diff, '+丁的新段', '冲突里带那次的行级改动')

      const dup = claimTicket({ context: stub, fileRel: entryFile, sessionId: 'sess-C', targetName: '丁', contentHash: 'same', now }).recent
      t.eq(dup?.sameContent, true, '内容相同 → 标记为重复（只提示，不拦）')

      const old = claimTicket({ context: stub, fileRel: entryFile, sessionId: 'sess-C', targetName: '丁', contentHash: 'x', now: now + 31 * 60 * 1000 }).recent
      t.eq(old, null, `超过 ${CONFLICT_WINDOW_MS / 60000} 分钟 → 一律不提示`)

      /* 历史只留最近 10 次 */
      for (let i = 0; i < 12; i += 1) {
        claimTicket({ context: stub, fileRel: '种族与生命｜戊.txt', sessionId: 'sess-A', targetName: '戊' })
        releaseTicket({ context: stub, fileRel: '种族与生命｜戊.txt', sessionId: 'sess-A', committed: true, targetName: '戊', contentHash: `h${i}`, reason: `第${i}次`, excerpt: 'x', diff: `+第${i}行`, now: now + i })
      }
      const store2 = readTicketStore()
      const wu = Object.entries(store2.files).find(([, v]) => String(v.file ?? '').includes('戊'))?.[1]
      t.eq(wu.history.length, HISTORY_KEEP, `每个文件只留最近 ${HISTORY_KEEP} 次写入（现在是 ${HISTORY_KEEP}）`)
      t.eq(HISTORY_KEEP, 10, '历史条数按用户要求放宽到 10')

      /* 行级摘要：看得懂"改了什么" */
      const diff = changedSummary('# 甲\n简介：旧。\n详情：旧详情。\n', '# 甲\n简介：新。\n详情：旧详情。\n详情：又补一段。\n')
      t.match(diff, /-简介：旧/, 'diff 里有被删掉的行')
      t.match(diff, /\+简介：新/, 'diff 里有新增的行')
      t.eq(changedSummary('同样\n', '同样\n'), '（无行级差异：可能只改了顺序或空白）', '没有行级差异时给明确说法，不假装有 diff')

      /* ── ③ 真链路：占票期间的 wb_write 被拒，并给出排队位次 ────── */
      const { makeWorkspace } = await import('../support/workspace.mjs')
      const ws = await makeWorkspace({
        name: 'r28-live',
        docs: [],
        features: { read: true, search: true, write: true, delete: true, append: true, export: true },
      })
      try {
        const { contextForExec, bindSession } = await load('src/application/workspace/index.mjs')
        const { commitEntry } = await load('src/application/entries/index.mjs')
        const ctxOf = (sid) =>
          contextForExec(
            { agent: { session: { header: { id: sid, cwd: ws.cwd } } } },
            { dataDir: ws.dataDir, cwd: ws.cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', title: 'x' },
            { mode: 'rw' },
          )
        bindSession(ws.dataDir, 'agent-A', '00')
        bindSession(ws.dataDir, 'agent-B', '00')
        const ctxA = ctxOf('agent-A')
        const ctxB = ctxOf('agent-B')

        // A 先建条目（一次完整"领票 → 写 → 核销"）
        const made = commitEntry(ctxA, { action: 'create', target: { category: 'species', name: '甲乙丙' }, markdown: '# 甲乙丙\n简介：A 写的第一版。\n详情：x。\n', reason: '首次建立条目' })
        t.ok(Boolean(made.sid), 'A 建条目成功（票自动领/核销）')

        // 票的键是**文档相对**路径（commitEntry 内部这么算：docs 目录下的文件名）
        const fileRel = String(made.file).split(/[\\/]/).pop()

        // A 手动占住这张票，模拟"正在写"
        const hold = claimTicket({ context: ctxA, fileRel, sessionId: 'agent-A', targetName: '甲乙丙' })
        t.eq(hold.granted, true, 'A 占住该文件的票')

        let denied = null
        try {
          commitEntry(ctxB, { action: 'update', target: { sid: made.sid }, baseRev: made.rev, markdown: '# 甲乙丙\n简介：B 想改。\n详情：y。\n', reason: 'B 的修改意图' })
        } catch (error) {
          denied = error
        }
        t.eq(denied?.code, 'TICKET_HELD', 'B 写同一文件 → TICKET_HELD（不是笼统的 LOCKED）')
        t.match(String(denied?.message ?? ''), /正在被另一个 agent 写入/, '拒的理由说清"是谁在写"')
        t.match(String(denied?.hint ?? ''), /排队，第 1 位/, '拒的提示给出排队位次')
        t.match(String(denied?.hint ?? ''), /先去写别的文件/, '拒的提示告诉它"先干点别的"')
        t.eq(denied?.data?.ticket?.queuePosition, 1, '回执 data 里带队列位次（机器可读）')

        // A 核销 → B 重试成功，并带上"A 上次改了什么"
        releaseTicket({ context: ctxA, fileRel, sessionId: 'agent-A', committed: false })
        const bWrite = commitEntry(ctxB, { action: 'update', target: { sid: made.sid }, baseRev: made.rev, markdown: '# 甲乙丙\n简介：B 想改。\n详情：y。\n', reason: 'B 的修改意图' })
        t.eq(bWrite.rev > made.rev, true, 'A 核销后 B 的写成功')
        const ticketWarn = (bWrite.warnings ?? []).find((w) => w.code === 'TICKET_CONFLICT' || w.code === 'TICKET_DUPLICATE')
        t.ok(Boolean(ticketWarn), '30 分钟内的同设定名改写 → 回执带冲突/重复提示')
        t.match(String(ticketWarn?.message ?? ''), /改的是|写的是/, '提示里写清"上一次改了什么"')
      } finally {
        ws.cleanup()
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
