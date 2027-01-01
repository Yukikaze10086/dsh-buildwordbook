// D5.5：草稿单份与累计 append 512KB 上限；超限 INVALID_CONTENT 且原文件不变。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r1/草稿大小上限（D5.5 累计 append）',
  layer: 'tools',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const ws = await makeWorkspace({ name: 'd55-draft-limit' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const limit = 512 * 1024
      const exact = await plugin.call('wb_draft_write', { name: '边界-接受', text: ('a'.repeat(99) + '\n').repeat(Math.floor(limit / 100)) + 'a'.repeat(limit % 100), mode: 'create', reason: 'D5.5 exact boundary' }, at)
      t.eq(exact.ok, true, 'D5.5：单份 524288 字节接受')
      const over = await plugin.call('wb_draft_write', { name: '边界-拒绝', text: ('a'.repeat(99) + '\n').repeat(Math.floor((limit + 1) / 100)) + 'a'.repeat((limit + 1) % 100), mode: 'create', reason: 'D5.5 over boundary' }, at)
      t.eq(over.code, 'INVALID_CONTENT', 'D5.5：单份 524289 字节拒绝（INVALID_CONTENT）')
      const rejectedFile = path.join(ws.paths.tempDocs, '拆解', '边界-拒绝.md')
      t.eq(fs.existsSync(rejectedFile), false, 'D5.5：拒绝的单份草稿不落盘')

      const seed = ('a'.repeat(99) + '\n').repeat(Math.floor((limit - 100) / 100)) + 'a'.repeat((limit - 100) % 100)
      const created = await plugin.call('wb_draft_write', { name: '累计', text: seed, mode: 'create', reason: 'D5.5 seed' }, at)
      t.eq(created.ok, true, 'D5.5：累计用例初始写入成功')
      const draftFile = path.join(ws.paths.tempDocs, '拆解', '累计.md')
      const before = fs.readFileSync(draftFile)
      const appendOk = await plugin.call('wb_draft_write', { name: '累计', text: 'b'.repeat(99), mode: 'append', reason: 'D5.5 within limit' }, at)
      t.eq(appendOk.ok, true, 'D5.5：累计仍在 524288 内时 append 成功')
      const afterOk = fs.readFileSync(draftFile)
      t.eq(afterOk.length, limit, 'D5.5：边界内 append 后总大小正好 524288')
      const hashBefore = crypto.createHash('sha256').update(afterOk).digest('hex')
      const appendOver = await plugin.call('wb_draft_write', { name: '累计', text: 'c'.repeat(200), mode: 'append', reason: 'D5.5 exceed cumulative' }, at)
      t.eq(appendOver.code, 'INVALID_CONTENT', 'D5.5：累计超限 append 拒绝（INVALID_CONTENT）')
      const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(draftFile)).digest('hex')
      t.eq(hashAfter, hashBefore, 'D5.5：累计超限拒绝后原草稿字节不变')
      t.ok(before.length > 0 && afterOk.length === limit, 'D5.5：累计 append 写入量正确')
    } finally {
      ws.cleanup()
    }
  },
}