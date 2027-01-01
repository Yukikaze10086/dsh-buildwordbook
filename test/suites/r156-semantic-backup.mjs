// r156：B7 确定性语义检查与质量门 + A01 SQLite 在线备份/逐表不变量 + A03 平台声明。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { openStore, closeStore, backupStoreOnline, inspectStoreInvariants } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r156/B7 语义质量门 + A01 在线备份 + A03 平台声明',
  layer: 'tools', kind: 'new', batch: 'R156',
  async run(t) {
    const ws = await makeWorkspace({ name: 'semantic-backup' })
    let backupDb = null
    try {
      fs.mkdirSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区'), { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, validate: true, export: true }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)
      const bad = await call('wb_write', { action: 'create', target: { category: 'artifact', name: '语义冲突样本' }, markdown: docText({ title: '语义冲突样本', detail: '力量：100\n力量：120\n' }), reason: '写入互斥数值测试' })
      t.eq(bad.ok, false, 'B7 具名数值互斥写入被硬门拒绝')
      t.ok(String(bad.message ?? bad.error ?? '').includes('语义冲突') || String(bad.message ?? bad.error ?? '').includes('互斥数值'), 'B7 报错指出可机读数值冲突')
      const good = await call('wb_write', { action: 'create', target: { category: 'artifact', name: '一致数值样本' }, markdown: docText({ title: '一致数值样本', detail: '力量：100\n力量：100\n' }), reason: '一致数值允许写入' })
      t.eq(good.ok, true, '一致数值正常写入')
      const docFile = '器物与技术｜样本｜语义冲突样本.txt'
      fs.writeFileSync(path.join(ws.paths.docs, docFile), '# 语义冲突样本\n简介：冲突样本。\n详情：力量：100\n力量：120\n用户原文：\n大肥鱼仓库/未分组/投递/稿子.txt#1-2\n> 测试\n', 'utf8')
      const validated = await call('wb_validate', { scope: 'chapter', strictness: 'strict' })
      t.eq(validated.ok, true, 'B7 chapter validate 返回')
      t.ok((validated.data?.semanticChecks ?? []).some((item) => item.code === 'SEMANTIC_NUMERIC_CONFLICT' && item.severity === 'blocking'), 'B7 validate 列出确定性语义冲突')
      t.eq(validated.data?.layers?.semanticAudit?.status, 'blocked', 'B7 语义层标记 blocked')
      t.ok(Number(validated.data?.qualitySummary?.blocked ?? 0) >= 1, 'B7 qualitySummary.blocked 统计语义阻断')
      const exported = await call('wb_export_book', { format: 'html', outDir: '大肥鱼工作室/未分组/成品' })
      t.eq(exported.ok, false, 'B7 语义阻断进入导出质量门')
      t.ok(String(exported.message ?? exported.error ?? '').includes('质量门阻断导出'), 'B7 导出明确报质量门阻断')
      const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))
      t.eq(Array.isArray(pkg.os) && pkg.os.includes('win32'), true, 'A03 package.json 声明 Windows 平台')
      // A01：在线备份 + 逐表不变量
      const target = path.join(ws.base, 'online-backup.db')
      const source = openStore({ file: ws.paths.store, readOnly: false, create: false })
      try {
        const backed = backupStoreOnline(source, { target, fsPort: fs, dbPort: { openStore, closeStore } })
        t.eq(backed.ok, true, 'A01 在线备份成功')
        t.eq(backed.method, 'VACUUM INTO', 'A01 使用 VACUUM INTO')
        t.ok(backed.counts.entries >= 2, 'A01 备份逐表行数包含条目')
        t.ok(backed.invariants.checks.some((check) => check.name === 'integrity_check' && check.ok), 'A01 备份通过 integrity_check')
        t.ok(backed.invariants.checks.some((check) => check.name === 'foreign_key_check' && check.ok), 'A01 备份通过 foreign_key_check')
        t.ok(backed.invariants.checks.some((check) => check.name === 'aliases_orphan_sid' && check.ok), 'A01 备份通过别名孤儿检查')
        backupDb = openStore({ file: target, readOnly: true, create: false })
        const readInv = inspectStoreInvariants(backupDb)
        t.eq(readInv.ok, true, 'A01 重开备份不变量仍通过')
        t.eq(readInv.counts.entries, backed.counts.entries, 'A01 备份条目行数与回执一致')
      } finally { try { closeStore(source) } catch { /* ignore */ } }
    } finally {
      try { if (backupDb) closeStore(backupDb) } catch { /* ignore */ }
      ws.cleanup()
    }
  },
}
