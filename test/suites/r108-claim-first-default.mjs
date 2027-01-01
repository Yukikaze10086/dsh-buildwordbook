// r108：claim-first 生产默认（DEFAULT_CONFIG.strictTickets=true）与任务书/技能指引。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'
import { DEFAULT_CONFIG } from '../../index.js'
import { normalizeConfig } from '../../src/infrastructure/host/plugin-support.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r108/claim-first 默认（strictTickets 生产默认 true · 任务书/技能先领票指引）',
  layer: 'panel',
  kind: 'new',
  batch: 'R108',
  async run(t) {
    t.eq(DEFAULT_CONFIG.strictTickets, true, '生产 DEFAULT_CONFIG.strictTickets=true')
    const ws = await makeWorkspace({ name: 'claim-first-default' })
    try {
      const normalized = normalizeConfig({ logger: { warn() {}, info() {} } }, { dataDir: ws.dataDir }, { defaults: DEFAULT_CONFIG, packageDir: ROOT })
      t.eq(normalized.strictTickets, true, '未显式配置时 normalizeConfig 产出 strictTickets=true')
      const explicitOff = normalizeConfig({ logger: { warn() {}, info() {} } }, { dataDir: ws.dataDir, strictTickets: false }, { defaults: DEFAULT_CONFIG, packageDir: ROOT })
      t.eq(explicitOff.strictTickets, false, '显式 strictTickets=false 可退回兼容档')

      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, validate: true, export: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const pipeline = await load('src/application/workflows/index.mjs')
      const result = pipeline.buildTask(ws.context, { mode: 'full', group: null })
      const book = fs.readFileSync(path.join(ws.cwd, result.taskPath), 'utf8')
      t.includes(book, '## 工作票（先领票再写；默认 strictTickets=true）', '正式任务书带工作票说明')
      t.includes(book, 'wb_ticket{action:"claim"', '任务书要求先 claim')
      t.includes(book, 'ticketId', '任务书要求写工具带 ticketId')
      t.includes(book, 'queued', '任务书说明被占要停')
      t.includes(book, 'BASELINE_STALE', '任务书说明清单变化基线门')
      t.eq(String(result.instruction).split('\n').length, 2, '可复制指令仍保持两行清爽')
      const quickResult = pipeline.buildTask(ws.context, { mode: 'light', group: null })
      const quickBook = fs.readFileSync(path.join(ws.cwd, quickResult.taskPath), 'utf8')
      t.eq(quickBook.includes('wb_ticket{action:"claim"'), false, '快速模式任务书不要求 wb_ticket（走原生写隔离目录）')
      t.ok(quickBook.includes('快速产物'), '快速任务书保留快速产物隔离说明')

      const skill = fs.readFileSync(path.join(ROOT, 'skills', 'worldbook', 'SKILL.md'), 'utf8')
      t.includes(skill, 'strictTickets=true', 'bundled worldbook skill 写明默认 strictTickets=true')
      t.includes(skill, '先领票，再生成正文', 'skill 写明先领票再生成正文')
      t.includes(skill, 'wb_ticket{action:"claim"', 'skill 给出 wb_ticket claim 示例')
      t.includes(skill, 'BASELINE_STALE', 'skill 说明基线变化处理')
      t.includes(skill, 'kind:"draft"', 'skill 说明草稿目标领票')
    } finally { ws.cleanup() }
  },
}
