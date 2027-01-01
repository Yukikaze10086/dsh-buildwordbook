// r134：MOD-03 专项候选（foreshadowing / timeline-claims 启发式 · 不判定事实）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildManifestSnapshot, prepareOptimizerWorkbook, readOptimizerWorkbook, writeHandoff } from '../../src/application/experts/index.mjs'
import { docText } from '../support/workspace.mjs'

export const suite = {
  name: 'r134/MOD-03 伏笔与时间线候选（foreshadowing · timeline-claims · 不判定事实）',
  layer: 'panel',
  kind: 'new',
  batch: 'R134',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-opt-foreshadow-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = `${groupArea}/草稿/拆解`
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '第一行\n第二行\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜伏笔条目.txt'), docText({ title: '伏笔条目', detail: '这里埋下了一个伏笔，尚未回收。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '历史与事件｜时间线条目.txt'), docText({ title: '时间线条目', detail: '战争发生在 @ts=2020-03-01，后来在 2021 年结束。', sources: [sourcePath] }), 'utf8')
      fs.writeFileSync(path.join(cwd, docsDir, '种族与生命｜普通条目.txt'), docText({ title: '普通条目', detail: '天使生活在天界。', sources: [sourcePath] }), 'utf8')
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({ cwd, taskPath, runId: 'run-opt-shadow', sessionId: 'session-opt-shadow', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家', manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources, contract: { twoPhase: true, strictValidate: true, citeEnabled: true } }).data
      const prepared = prepareOptimizerWorkbook({ cwd, handoff })
      t.eq(prepared.ok, true, '优化 prepare 成功')
      const wb = readOptimizerWorkbook(cwd, handoff).data
      const shadows = (wb.candidates ?? []).filter((c) => c.kind === 'foreshadowing')
      t.eq(shadows.length, 1, '只对含伏笔线索的条目生成 foreshadowing 候选')
      t.includes(shadows[0]?.title ?? '', '伏笔条目', '候选标题指向伏笔条目')
      t.includes(shadows[0]?.detail ?? '', '伏笔', '候选 detail 提到伏笔线索')
      t.includes(shadows[0]?.detail ?? '', '不自动补写', '候选说明不自动补写/判定')
      t.ok((shadows[0]?.files ?? []).some((f) => f.includes('伏笔条目')), '伏笔候选 files 指向对应条目')
      t.eq(shadows.some((c) => (c.files ?? []).some((f) => f.includes('普通条目'))), false, '普通条目不误报 foreshadowing')

      const timelines = (wb.candidates ?? []).filter((c) => c.kind === 'timeline-claims')
      t.eq(timelines.length, 1, '只对含时间标记的条目生成 timeline-claims 候选')
      t.includes(timelines[0]?.title ?? '', '时间线条目', '候选标题指向时间线条目')
      t.ok((timelines[0]?.detail ?? '').includes('@ts=2020-03-01'), '候选 detail 抽取 @ts 时间')
      t.ok((timelines[0]?.detail ?? '').includes('2021'), '候选 detail 抽取年份')
      t.includes(timelines[0]?.detail ?? '', '不代表已判定冲突', '候选说明不判定冲突')
      t.ok((timelines[0]?.files ?? []).some((f) => f.includes('时间线条目')), '时间线候选 files 指向对应条目')
      t.eq(timelines.some((c) => (c.files ?? []).some((f) => f.includes('普通条目'))), false, '普通条目不误报 timeline-claims')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
