// r137：提示词回归（客户端提示词卡片默认折叠/控件存在 + 任务书保留用户提示词段与内容）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'

export const suite = {
  name: 'r137/提示词可见性回归（面板卡片默认折叠 · 控件存在 · 任务书注入用户提示词）',
  layer: 'panel',
  kind: 'new',
  batch: 'R137',
  async run(t) {
    const ws = await makeWorkspace({ name: 'prompt-visibility' })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      fs.writeFileSync(ws.paths.features, JSON.stringify({ read: true, search: true, write: true, validate: true, export: true }), 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), cwd: ws.cwd, sources: [{ path: '大肥鱼仓库/未分组/投递/稿子.txt', role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:0000', label: '稿子.txt', url: null }] }), 'utf8')
      const pipeline = await import('../../src/application/workflows/index.mjs')
      const customPrompt = '自定义提示词：绝对不要删除这一段。'
      const result = pipeline.buildTask(ws.context, { mode: 'full', group: null, settingsOverride: { prompt: customPrompt } })
      const book = fs.readFileSync(path.join(ws.cwd, result.taskPath), 'utf8')
      t.includes(book, '## 用户对这本书的要求（提示词）', '任务书保留用户提示词章节')
      t.includes(book, customPrompt, '任务书注入用户提示词正文')
      t.ok(!book.includes('这本文书是给'), '自定义提示词按预期覆盖默认提示词')
      const view = fs.readFileSync(new URL('../../src/interface/client/sections/worldbook-view.js', import.meta.url), 'utf8')
      t.ok(/summary: `世界书提示词与增强[^`]*`,\s*defaultOpen: false,/.test(view), '客户端提示词卡片默认折叠（2.2.2 保留增强摘要）')
      t.includes(view, '提示词显示框', '客户端提示词显示框存在')
      t.includes(view, '保存设置', '客户端提示词保存按钮存在')
      const client = fs.readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
      t.includes(client, '世界书提示词', '构建产物包含世界书提示词卡片')
      t.includes(client, '提示词显示框', '构建产物包含提示词显示框')
      t.includes(client, '默认提示词', '构建产物包含默认提示词文案')
      t.includes(client, '2027-01-01.17', '构建产物构建号为 .12')
      const built = JSON.parse(fs.readFileSync(new URL('../../.client-build.json', import.meta.url), 'utf8'))
      t.eq(built.build, '2027-01-01.17', '.client-build.json 为 .12')
    } finally { ws.cleanup() }
  },
}
