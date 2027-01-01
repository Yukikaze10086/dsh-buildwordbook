// r111：跨文件变更集持久化日志（成功/失败清理 · 崩溃遗留启动恢复 · 当前文件备份）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { recoverChangeJournals } from '../../src/application/entries/index.mjs'

export const suite = {
  name: 'r111/变更集持久化日志（journal 清理 · 崩溃遗留恢复 · 备份当前文件）',
  layer: 'tools',
  kind: 'new',
  batch: 'R111',
  async run(t) {
    const ws = await makeWorkspace({ name: 'change-journal' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout } })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const make = async (name, detail) => call('wb_write', { action: 'create', target: { category: 'species', name }, markdown: docText({ title: name, detail }), reason: `建${name}` })
      const a = await make('甲', '甲原来的正文。')
      const b = await make('乙', '乙原来的正文。')
      t.eq(a.ok && b.ok, true, '建好两个条目')
      const journalDir = path.join(ws.dataDir, 'change-journal')
      const journalFiles = () => (fs.existsSync(journalDir) ? fs.readdirSync(journalDir).filter((n) => n.endsWith('.json')) : [])
      t.eq(journalFiles().length, 0, '正常写入后没有遗留 change-journal 日志')

      /* ① 失败的跨文件事务也会清理 journal */
      const mergeFail = await call('wb_move', { action: 'merge', target: { sid: a.data.sid }, sources: [{ sid: b.data.sid }], baseRev: 9999, reason: '故意失败' })
      t.eq(mergeFail.code, 'REV_CONFLICT', 'merge 故意失败')
      t.eq(journalFiles().length, 0, '事务失败回滚后 journal 被清理')
      const moveFail = await call('wb_move', { action: 'move-batch', atomic: true, reason: '整批失败', targets: [{ sid: a.data.sid, baseRev: a.data.rev, newName: '甲改' }, { sid: b.data.sid, baseRev: 9999, newName: '乙改' }] })
      t.eq(moveFail.ok, false, 'atomic move-batch 故意失败')
      t.eq(journalFiles().length, 0, 'atomic move-batch 失败后 journal 被清理')

      /* ② 模拟崩溃遗留：journal 里是旧快照；当前盘上被改过并多出一个 txt */
      const docsDir = ws.paths.docs
      const fileA = '种族与生命｜甲.txt'
      const fileB = '种族与生命｜乙.txt'
      const oldA = fs.readFileSync(path.join(docsDir, fileA), 'utf8')
      const oldB = fs.readFileSync(path.join(docsDir, fileB), 'utf8')
      fs.mkdirSync(journalDir, { recursive: true })
      const journal = { version: 1, id: 'crash-demo', createdAt: new Date().toISOString(), cwd: ws.cwd, docsDir, files: { [fileA]: oldA, [fileB]: oldB } }
      const journalFile = path.join(journalDir, 'crash-demo.json')
      fs.writeFileSync(journalFile, JSON.stringify(journal), 'utf8')
      const changedA = oldA.replace('甲原来的正文。', '崩溃前改坏的甲。')
      fs.writeFileSync(path.join(docsDir, fileA), changedA, 'utf8')
      const stray = path.join(docsDir, '崩溃新增.txt')
      fs.writeFileSync(stray, '# 崩溃新增\n', 'utf8')
      const recovered = recoverChangeJournals({ dataDir: ws.dataDir, log: () => {} })
      t.eq(recovered.recovered, 1, '发现并恢复 1 个遗留变更集')
      t.eq(recovered.failed, 0, '恢复没有失败')
      t.eq(fs.readFileSync(path.join(docsDir, fileA), 'utf8'), oldA, '被改坏的 canon 文件恢复到旧快照')
      t.eq(fs.existsSync(stray), false, '崩溃后新增的 txt 被移除')
      t.eq(fs.existsSync(journalFile), false, '恢复成功后删除 journal')
      const backupDir = path.join(journalDir, 'recovered-crash-demo')
      t.eq(fs.existsSync(path.join(backupDir, fileA)), true, '崩溃前当前文件已备份到 recovered-<id>/')
      t.eq(fs.readFileSync(path.join(backupDir, fileA), 'utf8'), changedA, '备份保存的是恢复前的当前内容（不丢现场）')
      const again = recoverChangeJournals({ dataDir: ws.dataDir, log: () => {} })
      t.eq(again.recovered, 0, '再次启动恢复不重复执行')

      /* ③ 无法解析的日志保留并报告失败，不误删 */
      const badJournal = path.join(journalDir, 'broken.json')
      fs.writeFileSync(badJournal, '{not-json', 'utf8')
      const badRun = recoverChangeJournals({ dataDir: ws.dataDir, log: () => {} })
      t.eq(badRun.failed, 1, '坏 journal 记为恢复失败')
      t.eq(fs.existsSync(badJournal), true, '坏 journal 保留待人工处理')
      fs.unlinkSync(badJournal)

      /* ④ 真实启动（bootPlugin.apply）也会自动触发恢复 */
      fs.writeFileSync(journalFile, JSON.stringify(journal), 'utf8')
      fs.writeFileSync(path.join(docsDir, fileA), changedA, 'utf8')
      await bootPlugin({ dataDir: ws.dataDir, config: { layout: ws.config.layout } })
      t.eq(fs.readFileSync(path.join(docsDir, fileA), 'utf8'), oldA, '插件 apply 启动时自动恢复遗留变更集')
      t.eq(fs.existsSync(journalFile), false, '启动恢复后删除 journal')
    } finally { ws.cleanup() }
  },
}
