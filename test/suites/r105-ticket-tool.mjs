// r105：工作票 v2 工具（wb_ticket claim/renew/release/adjust/status + 显式 ticketId 写入门 + strictTickets 必填票）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'
import { docText } from '../support/workspace.mjs'

async function setup(tmp, name, strict) {
  const cwd = path.join(tmp, name)
  const dataDir = path.join(tmp, name + '-data')
  fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
  ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
  bindSession(dataDir, 'session-ticket-a', '00')
  bindSession(dataDir, 'session-ticket-b', '00')
  const plugin = await bootPlugin({ dataDir, config: { layout: 'v2', strictTickets: strict === true }, withConnection: false })
  const call = (sessionId, tool, args) => plugin.call(tool, args, { cwd, sessionId })
  return { cwd, dataDir, plugin, call }
}

export const suite = {
  name: 'r105/工作票 v2 工具（wb_ticket · 显式 ticketId · 排队晋升 · 续票/调整 · strictTickets）',
  layer: 'tools',
  kind: 'new',
  batch: 'R105',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ticket-tool-'))
    try {
      const A = 'session-ticket-a'
      const B = 'session-ticket-b'
      const { call } = await setup(tmp, 'normal', false)

      /* ① status + claim（只带意图，禁止夹带正文） */
      const st0 = await call(A, 'wb_ticket', { action: 'status' })
      t.eq(st0.ok, true, 'wb_ticket status 可用')
      t.ok(Array.isArray(st0.data?.holders), 'status 返回 holders')
      const bad = await call(A, 'wb_ticket', { action: 'claim', targets: [{ name: '甲', category: 'species', op: 'create', markdown: '预制正文' }] })
      t.eq(bad.code, 'INVALID_CONTENT', 'claim 携带正文被拒')
      const claimA = await call(A, 'wb_ticket', { action: 'claim', targets: [{ name: '甲', category: 'species', op: 'create', fields: ['简介', '详情'], summary: '创建甲' }] })
      t.eq(claimA.ok, true, 'claim 成功')
      const ticketA = claimA.data?.granted?.[0]?.ticketId
      t.ok(typeof ticketA === 'string' && ticketA.startsWith('t-'), 'claim 返回 ticketId')
      t.eq(claimA.data?.granted?.[0]?.file, '种族与生命｜甲.txt', '未创建的条目按写入同名规则推导文件键')
      t.eq(claimA.data?.granted?.[0]?.recent, null, '首次领票无前序热冲突')

      /* ② 同文件另一会话排队；被占时不返回 ticketId */
      const claimB = await call(B, 'wb_ticket', { action: 'claim', targets: [{ name: '甲', category: 'species', op: 'create', summary: 'B 也想写甲' }] })
      t.eq(claimB.ok, true, '被占时 claim 仍返回 ok（排队信息）')
      t.eq(claimB.data?.granted?.length, 0, 'B 未拿到票')
      t.eq(claimB.data?.queued?.[0]?.granted, false, 'B 在 queued 里')
      t.eq(claimB.data?.queued?.[0]?.queuePosition, 1, 'B 排第 1 位')
      t.ok(claimB.data?.queued?.[0]?.holder?.sessionId === A, '队列回执显示当前持有者 A')

      /* ③ A 用显式 ticketId 写入成功并自动核销 */
      const writeA = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '甲' }, markdown: docText({ title: '甲', detail: '甲的第一版。' }), reason: '建甲', ticketId: ticketA })
      t.eq(writeA.ok, true, '带 ticketId 写入成功')
      const sid = writeA.data?.sid
      t.ok(Boolean(sid), '写入返回 sid')
      const stAfter = await call(A, 'wb_ticket', { action: 'status' })
      t.eq(stAfter.data?.holders?.some((h) => h.ticketId === ticketA), false, '写入成功后票自动核销')
      const stB = await call(B, 'wb_ticket', { action: 'status' })
      t.ok(stB.data?.mine?.some((m) => m.role === 'ready'), '核销后队首 B 被标为 ready')

      /* ④ 过期/被核销的旧票不能再用；冒用别人的票被拒 */
      const stale = await call(A, 'wb_write', { action: 'update', sid, baseRev: writeA.data.rev, markdown: docText({ title: '甲', detail: '旧票重写。' }), reason: '旧票', ticketId: ticketA })
      t.eq(stale.code, 'TICKET_EXPIRED', '已核销的旧 ticketId → TICKET_EXPIRED')
      const claimB2 = await call(B, 'wb_ticket', { action: 'claim', targets: [{ sid }] })
      t.eq(claimB2.data?.granted?.length, 1, '轮到 B 后重新 claim 拿到票')
      const ticketB = claimB2.data.granted[0].ticketId
      const read = await call(A, 'wb_read', { detail: 'brief', sid })
      const steal = await call(A, 'wb_write', { action: 'update', sid, baseRev: read.data.rev, markdown: docText({ title: '甲', detail: '冒用。' }), reason: '冒用', ticketId: ticketB })
      t.eq(steal.code, 'TICKET_MISMATCH', '会话 A 冒用 B 的 ticketId → TICKET_MISMATCH')

      /* ⑤ renew 需 progress、只能一次；adjust 改意图 */
      const renewNo = await call(B, 'wb_ticket', { action: 'renew', sid })
      t.eq(renewNo.code, 'INVALID_CONTENT', 'renew 不带 progress 被拒')
      const renew1 = await call(B, 'wb_ticket', { action: 'renew', sid, progress: '已读最新 rev 与简介' })
      t.eq(renew1.ok, true, 'renew 成功（带 progress）')
      t.eq(renew1.data?.renewals, 1, '续票计数 1')
      const renew2 = await call(B, 'wb_ticket', { action: 'renew', sid, progress: '还想再续' })
      t.eq(renew2.code, 'RENEW_LIMIT', '第二次续票 → RENEW_LIMIT')
      const adjust = await call(B, 'wb_ticket', { action: 'adjust', sid, ticketId: ticketB, intent: { op: 'update', fields: ['简介'], summary: '只改简介' } })
      t.eq(adjust.ok, true, 'adjust 成功')
      t.eq(adjust.data?.intent?.summary, '只改简介', 'adjust 更新意图摘要')
      t.eq(adjust.data?.intent?.fields?.[0], '简介', 'adjust 更新字段集合')
      const release = await call(B, 'wb_ticket', { action: 'release', sid, ticketId: ticketB, reason: '本轮不写' })
      t.eq(release.ok, true, 'release 成功退票')
      const stEnd = await call(B, 'wb_ticket', { action: 'status' })
      t.eq(stEnd.data?.holders?.some((h) => h.ticketId === ticketB), false, '退票后 holder 清空')

      /* ⑥ strictTickets=true：写/移动/删除必须带票 */
      const strict = await setup(tmp, 'strict', true)
      const sc = strict.call
      const noTicket = await sc(A, 'wb_write', { action: 'create', target: { category: 'species', name: '乙' }, markdown: docText({ title: '乙', detail: '无票。' }), reason: '无票' })
      t.eq(noTicket.code, 'TICKET_REQUIRED', 'strictTickets 下不带票写入 → TICKET_REQUIRED')
      const claimC = await sc(A, 'wb_ticket', { action: 'claim', targets: [{ name: '乙', category: 'species', op: 'create', summary: '建乙' }] })
      const ticketC = claimC.data?.granted?.[0]?.ticketId
      const writeC = await sc(A, 'wb_write', { action: 'create', target: { category: 'species', name: '乙' }, markdown: docText({ title: '乙', detail: '有票。' }), reason: '建乙', ticketId: ticketC })
      t.eq(writeC.ok, true, 'strictTickets 下带 ticketId 写入成功')
      const moveNo = await sc(A, 'wb_move', { action: 'move', sid: writeC.data.sid, baseRev: writeC.data.rev, newName: '乙改', reason: '无票改名' })
      t.eq(moveNo.code, 'TICKET_REQUIRED', 'strictTickets 下 rename 无票 → TICKET_REQUIRED')
      const delNo = await sc(A, 'wb_delete', { sid: writeC.data.sid, baseRev: writeC.data.rev, reason: '无票删' })
      t.eq(delNo.code, 'TICKET_REQUIRED', 'strictTickets 下 delete 无票 → TICKET_REQUIRED')
      const claimMove = await sc(A, 'wb_ticket', { action: 'claim', targets: [{ sid: writeC.data.sid, op: 'move', summary: '改名乙改' }] })
      const moveTicket = claimMove.data?.granted?.[0]?.ticketId
      const moveOk = await sc(A, 'wb_move', { action: 'move', sid: writeC.data.sid, baseRev: writeC.data.rev, newName: '乙改', reason: '改名乙改', ticketId: moveTicket })
      t.eq(moveOk.ok, true, 'strictTickets 下带票 rename 成功')
      const claimDel = await sc(A, 'wb_ticket', { action: 'claim', targets: [{ sid: writeC.data.sid, op: 'delete', summary: '删乙改' }] })
      const delTicket = claimDel.data?.granted?.[0]?.ticketId
      const delOk = await sc(A, 'wb_delete', { sid: writeC.data.sid, baseRev: moveOk.data.rev, reason: '删乙改', ticketId: delTicket })
      t.eq(delOk.ok, true, 'strictTickets 下带票 delete 成功')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
