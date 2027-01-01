// r112：delete force 级联删除进入变更集事务（文件进回收站 · DB 软删子树 · journal 清理 · 可恢复）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

export const suite = {
  name: 'r112/delete force 变更集事务（级联软删 · 回收站 · journal 清理 · 恢复）',
  layer: 'tools',
  kind: 'new',
  batch: 'R112',
  async run(t) {
    const ws = await makeWorkspace({ name: 'delete-cascade-tx' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout } })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const created = await call('wb_write', { action: 'create', target: { category: 'species', name: '树根' }, markdown: docText({ title: '树根', detail: '根节点。', children: [{ title: '枝一', detail: '子一。' }, { title: '枝二', detail: '子二。' }] }), reason: '建根与子' })
      t.eq(created.ok, true, '建好带子条目的根')
      const journalDir = path.join(ws.dataDir, 'change-journal')
      const journalFiles = () => (fs.existsSync(journalDir) ? fs.readdirSync(journalDir).filter((n) => n.endsWith('.json')) : [])

      const deleted = await call('wb_delete', { sid: created.data.sid, baseRev: created.data.rev, force: true, reason: '整树不要了' })
      t.eq(deleted.ok, true, 'force 删除成功')
      t.eq(deleted.data?.hard, false, 'force 删除是软删')
      t.eq(deleted.data?.movedTo !== null && deleted.data?.movedTo !== undefined, true, '回执带回收站位置')
      t.ok((deleted.data?.warnings ?? []).some((w) => w.code === 'CASCADE_DELETED'), '回执有 CASCADE_DELETED 警告')
      t.ok(fs.existsSync(path.join(ws.cwd, deleted.data.movedTo)), '文件已在回收站')
      t.eq(journalFiles().length, 0, '删除事务完成后没有遗留 journal')
      const list = await call('wb_search', { mode: 'index' })
      t.eq((list.data?.rows ?? []).some((r) => r.sid === created.data.sid), false, '主表里已看不到被删条目')

      const restored = await call('wb_restore', { sid: created.data.sid, reason: '恢复整树' })
      t.eq(restored.ok, true, '恢复条目成功')
      const read = await call('wb_read', { detail: 'full', sid: created.data.sid })
      t.eq(read.ok, true, '恢复后可读')
      t.includes(read.data?.markdown ?? '', '根节点。', '恢复后条目正文还在')
      t.eq(journalFiles().length, 0, '恢复事务后也没有遗留 journal')

      /* 参数/rev 校验失败在事务前，不产生 journal */
      const bad = await call('wb_delete', { sid: created.data.sid, baseRev: 9999, force: true, reason: 'rev 错' })
      t.eq(bad.code, 'REV_CONFLICT', 'rev 不符时删除被拒')
      t.eq(journalFiles().length, 0, '校验失败不产生 journal')
    } finally { ws.cleanup() }
  },
}
