// r73：wb_validate 的批量候选预检（不写盘；同一套 shortdoc/two-phase/fidelity/style 谓词）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext } from '../../src/application/workspace/index.mjs'
import { validateWorldbook } from '../../src/application/entries/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { draftWrite } from '../../src/application/sources/index.mjs'

export const suite = {
  name: 'r73/批量候选预检（不落盘 · 结构/标点/两段式同谓词）',
  layer: 'panel',
  kind: 'new',
  batch: 'R73',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-batch-preflight-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '一\n二\n三\n', 'utf8')
      const manifestPath = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
      fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, sources: [{ path: sourcePath, role: 'user-material', group: '00', kind: 'file' }] }, null, 2) + '\n', 'utf8')
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      draftWrite(ctx, { name: '拆解-天幕', mode: 'create', reason: '批量预检测试', text: '来源：大肥鱼仓库/未分组/投递/稿.txt#1-2\n要点：一、二。' })
      draftWrite(ctx, { name: '拆解-坏条目', mode: 'create', reason: '批量预检测试', text: '来源：大肥鱼仓库/未分组/投递/稿.txt#1-2\n要点：一、二。' })
      const good = '# 天幕\n\n简介：天幕是一层规则边界，只在该世界生效。\n\n详情：天幕在夜间开启，代价由使用者承担。\n\n用户原文：\n大肥鱼仓库/未分组/投递/稿.txt#1-2'
      const bad = '# 坏条目\n\n简介：我！很强大！！ 😀\n\n详情：这里有...和 <b>标签</b>。\n\n用户原文：\n大肥鱼仓库/未分组/投递/稿.txt#1-2'
      const batch = validateWorldbook(ctx, {
        scope: 'entry',
        texts: [
          { fileName: '世界观｜天幕｜天幕.txt', name: '天幕', text: good },
          { fileName: '世界观｜天幕｜坏条目.txt', name: '坏条目', text: bad },
        ],
        strictness: 'strict',
      })
      t.eq(batch.scope, 'preflight', '返回 preflight 作用域')
      t.eq(batch.items.length, 2, '批量返回每条结果')
      t.eq(batch.items[0].ok, true, '正常候选通过')
      t.eq(batch.items[1].ok, false, '严格模式包含标点/emoji 硬错')
      t.ok(batch.items[1].errors.some((x) => x.includes('STYLE_EMOJI') || x.includes('STYLE_REPEATED_PUNCT')), '报出 STYLE 错误')
      t.ok(batch.items[1].style.errors.length > 0, '返回 style 审计')
      t.ok(batch.items[0].style.errors.length === 0, '正常候选 style 无硬错')
      t.ok(batch.items[1].warnings.some((x) => x.includes('STYLE_FIRST_SECOND_PERSON')), '风格警告保留')
      t.eq(batch.deterministic.candidates, 2, 'deterministic 统计候选数')
      t.eq(batch.deterministic.passed, 1, 'deterministic 统计通过数')
      t.ok(Array.isArray(batch.workOrder) && batch.workOrder.length > 0, 'workOrder 批量聚合')

      const nonStrict = validateWorldbook(ctx, { scope: 'entry', texts: [{ fileName: '世界观｜天幕｜坏条目.txt', name: '坏条目', text: bad }], strictness: 'normal' })
      t.eq(nonStrict.items[0].ok, true, 'normal 模式 style 仅审计/警告，不阻断结构通过')
    } finally {
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
