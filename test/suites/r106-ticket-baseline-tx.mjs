// r106：工作票基线与跨文件事务（manifestDigest → BASELINE_STALE · atomic move-batch · merge 失败整体回滚）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'

export const suite = {
  name: 'r106/工作票基线与跨文件事务（BASELINE_STALE · atomic move-batch · merge 回滚）',
  layer: 'tools',
  kind: 'new',
  batch: 'R106',
  async run(t) {
    const ws = await makeWorkspace({ name: 'ticket-baseline-tx' })
    try {
      const manifestFile = path.join(ws.paths.logs, '来源清单.json')
      fs.mkdirSync(ws.paths.logs, { recursive: true })
      fs.writeFileSync(manifestFile, JSON.stringify({ sources: [{ path: 'a.txt' }] }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout } })
      bindSession(ws.dataDir, ws.sessionId, '00')
      bindSession(ws.dataDir, 'session-ticket-other', '00')
      const A = { cwd: ws.cwd, sessionId: ws.sessionId }
      const B = { cwd: ws.cwd, sessionId: 'session-ticket-other' }
      const call = (at, tool, args) => plugin.call(tool, args, at)

      /* ① 领票后来源清单被改 → 写前 BASELINE_STALE */
      const claim1 = await call(A, 'wb_ticket', { action: 'claim', targets: [{ name: '甲', category: 'species', op: 'create', summary: '建甲' }] })
      const ticket1 = claim1.data?.granted?.[0]?.ticketId
      t.ok(Boolean(ticket1), '领到第一张票')
      fs.writeFileSync(manifestFile, JSON.stringify({ sources: [{ path: 'a.txt' }, { path: 'b.txt' }] }), 'utf8')
      const stale = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '甲' }, markdown: docText({ title: '甲', detail: '旧基线。' }), reason: '建甲', ticketId: ticket1 })
      t.eq(stale.code, 'BASELINE_STALE', '来源清单变化后写入返回 BASELINE_STALE')
      t.eq(stale.data?.claimedManifestDigest !== stale.data?.manifestDigest, true, '错误数据带领票时与原当前指纹')
      t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', '种族与生命｜甲.txt')), false, '被基线拦下时没有落盘')
      const reclaim = await call(A, 'wb_ticket', { action: 'claim', targets: [{ name: '甲', category: 'species', op: 'create', summary: '按新基线建甲' }] })
      const ticket2 = reclaim.data?.granted?.[0]?.ticketId
      t.ok(ticket2 && ticket2 !== ticket1, '重新领票拿到新 ticketId')
      t.ok(Boolean(reclaim.data?.granted?.[0]?.manifestDigest), '领票回执带当前 manifestDigest')
      const writeOk = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '甲' }, markdown: docText({ title: '甲', detail: '新基线。' }), reason: '按新基线建甲', ticketId: ticket2 })
      t.eq(writeOk.ok, true, '按新基线重新领票后写入成功')
      const sidA = writeOk.data.sid
      const revA = writeOk.data.rev
      const createB = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '乙' }, markdown: docText({ title: '乙', detail: '乙的正文。' }), reason: '建乙' })
      t.eq(createB.ok, true, '建第二条乙')
      const sidB = createB.data.sid
      const revB = createB.data.rev

      /* ② atomic move-batch：第二条 rev 错 → 整批回滚（DB + 文件都不变） */
      const beforeA = await call(A, 'wb_read', { detail: 'full', sid: sidA })
      const titleOf = (res) => /^#\s+(.+?)\s*$/m.exec(String(res?.data?.markdown ?? ''))?.[1] ?? null
      const batchFail = await call(A, 'wb_move', { action: 'move-batch', atomic: true, reason: '整批改名', targets: [{ sid: sidA, baseRev: revA, newName: '甲改' }, { sid: sidB, baseRev: 9999, newName: '乙改' }] })
      t.eq(batchFail.ok, false, 'atomic move-batch 中途失败返回失败')
      t.eq(batchFail.code, 'REV_CONFLICT', '保留真实失败码 REV_CONFLICT')
      t.eq(batchFail.data?.rolledBack, true, '错误数据标明 rolledBack')
      const afterA = await call(A, 'wb_read', { detail: 'full', sid: sidA })
      t.eq(titleOf(afterA), titleOf(beforeA), '回滚后第一条的名字/条目不变')
      t.eq(Number(afterA.data?.rev), Number(beforeA.data?.rev), '回滚后第一条的 rev 不变')
      t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', '种族与生命｜甲改.txt')), false, '回滚后没有残留改名后的文件')
      t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', '种族与生命｜甲.txt')), true, '回滚后原文件仍在')

      /* ③ atomic move-batch 成功 */
      const beforeB = await call(A, 'wb_read', { detail: 'full', sid: sidB })
      const batchOk = await call(A, 'wb_move', { action: 'move-batch', atomic: true, reason: '整批改名成功', targets: [{ sid: sidA, baseRev: revA, newName: '甲改' }, { sid: sidB, baseRev: beforeB.data.rev, newName: '乙改' }] })
      t.eq(batchOk.ok, true, 'atomic move-batch 全部成功')
      t.eq(batchOk.data?.moved?.length, 2, '两条都移动成功')
      t.eq(batchOk.data?.rolledBack, false, '成功时不标 rolledBack')
      const readA2 = await call(A, 'wb_read', { detail: 'full', sid: sidA })
      t.eq(titleOf(readA2), '甲改', '第一条已改名')

      /* ④ merge：某来源被别的会话持票 → 失败时目标与来源整体回到合并前 */
      const createT = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '丙' }, markdown: docText({ title: '丙', detail: '合并目标。' }), reason: '建丙目标' })
      const createS = await call(A, 'wb_write', { action: 'create', target: { category: 'species', name: '丁' }, markdown: docText({ title: '丁', detail: '合并来源。' }), reason: '建丁来源' })
      t.eq(createT.ok && createS.ok, true, '建好合并目标与来源')
      const targetBefore = await call(A, 'wb_read', { detail: 'full', sid: createT.data.sid })
      const sourceBefore = await call(A, 'wb_read', { detail: 'full', sid: createS.data.sid })
      const sourceFile = '种族与生命｜丁.txt'
      const blockB = await call(B, 'wb_ticket', { action: 'claim', targets: [{ sid: createS.data.sid, op: 'delete', summary: 'B 持票中' }] })
      t.eq(blockB.data?.granted?.length, 1, '会话 B 持有来源条目的票')
      const mergeFail = await call(A, 'wb_move', { action: 'merge', target: { sid: createT.data.sid }, sources: [{ sid: createS.data.sid }], baseRev: createT.data.rev, reason: '尝试合并' })
      t.eq(mergeFail.code, 'TICKET_HELD', '来源被占时 merge 失败（TICKET_HELD）')
      const targetAfter = await call(A, 'wb_read', { detail: 'full', sid: createT.data.sid })
      const sourceAfter = await call(A, 'wb_read', { detail: 'full', sid: createS.data.sid })
      t.eq(targetAfter.data?.markdown, targetBefore.data?.markdown, 'merge 失败后目标正文恢复原样')
      t.eq(Number(targetAfter.data?.rev), Number(targetBefore.data?.rev), 'merge 失败后目标 rev 不变')
      t.eq(sourceAfter.ok, true, 'merge 失败后来源条目仍可读')
      t.eq(sourceAfter.data?.markdown, sourceBefore.data?.markdown, 'merge 失败后来源正文不变')
      t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', sourceFile)), true, 'merge 失败后来源文件仍在 设定条目/')
      const releaseB = await call(B, 'wb_ticket', { action: 'release', sid: createS.data.sid, reason: '测试结束退票' })
      t.eq(releaseB.ok, true, 'B 退票')

      /* ⑤ 失败回滚不应把已存在的其他条目改坏 */
      const readB2 = await call(A, 'wb_read', { detail: 'full', sid: sidB })
      t.eq(titleOf(readB2), '乙改', '之前的正常条目在回滚后保持不变')
    } finally {
      ws.cleanup()
    }
  },
}
