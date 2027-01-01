// r76：同文件写集事务（内存合并、最终文档统一校验、失败不落盘/不增 rev）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { commitEntry, commitWriteSet } from '../../src/application/entries/index.mjs'
import { readEntry } from '../../src/application/entries/index.mjs'

export const suite = {
  name: 'r76/同文件写集事务（内存合并 · 一次提交 · 失败回滚）',
  layer: 'core',
  kind: 'new',
  batch: 'R76',
  async run(t) {
    const ws = await makeWorkspace({ name: 'write-set' })
    try {
      // 无来源的测试条目只验证写集合并；结构校验仍走 commitEntry 的真实路径。
      const markdown = '# 天幕\n\n简介：旧简介。\n\n详情：旧详情。\n\n未收录：无。'
      const created = commitEntry(ws.context, { action: 'create', target: { name: '天幕', category: 'world' }, markdown, reason: '写集测试初始条目' })
      t.ok(created?.sid, '初始条目创建')
      const rev0 = Number(created.rev)
      const file = path.join(ws.paths.docs, '世界观｜天幕.txt')
      const before = fs.readFileSync(file, 'utf8')

      const updated = commitWriteSet(ws.context, {
        target: { sid: created.sid },
        baseRev: rev0,
        reason: '同一文件两次字段修改合并提交',
        operations: [
          { action: 'section', anchor: '简介', markdown: '新简介。' },
          { action: 'section', anchor: '详情', markdown: '新详情。' },
        ],
      })
      t.eq(Number(updated.rev), rev0 + 1, '同文件两次操作只生成一个新 rev')
      const after = fs.readFileSync(file, 'utf8')
      t.includes(after, '简介：\n新简介。', '第一次 section 生效')
      t.includes(after, '详情：\n新详情。', '第二次 section 生效')
      t.eq(before === after, false, '最终文档确实变化')

      const rev1 = Number(updated.rev)
      const beforeFail = fs.readFileSync(file, 'utf8')
      t.throws(
        () => commitWriteSet(ws.context, {
          target: { sid: created.sid },
          baseRev: rev1,
          reason: '第二次操作非法',
          operations: [
            { action: 'section', anchor: '简介', markdown: '不应落盘的简介。' },
            { action: 'section', anchor: '不存在的字段', markdown: 'x' },
          ],
        }),
        'INVALID_CONTENT',
        '后续操作失败时整个写集失败',
      )
      t.eq(fs.readFileSync(file, 'utf8'), beforeFail, '失败后 txt 没留下中间写入')
      const reopened = readEntry(ws.context, { sid: created.sid })
      t.eq(Number(reopened.rev ?? 0), rev1, '失败后 rev 不增加')
    } finally {
      ws.cleanup()
    }
  },
}
