// 世界书增强页构建助手（2026-12-26）。
//
// 只负责 curator 分配的一个增强页草稿；只写 page draft，不写基座 canon。
// 通过 wb_page_draft_read/write 操作：<组>/增强页/_draft/<page_id>/page.json。

import fs from 'node:fs'
import path from 'node:path'
import { makePresetTool } from './lib.mjs'

export const name = 'worldbook-enhancement-page-builder'
export const inject = ['tools', 'systemPrompt']

export const ENHANCEMENT_PAGE_BUILDER_PROMPT = `你是「世界书 · 增强页构建助手」（worldbook-enhancement-page-builder），是 curator 的专属子构建器。

你只负责一个被分配的增强页草稿：
- 页面范围由 curator 的 pageId / profile / base_rev / draftPath 决定；
- 只读基座条目和来源，只写 page draft（wb_page_draft_read / wb_page_draft_write）；
- 不写基座 canon（禁止 wb_write/wb_move/wb_delete/wb_restore）、不修改来源、图谱、优化台账、交接包；
- 不启动子代理、不调用 shell/web、不做跨页裁决；遇到冲突写入 unresolved 返回 curator/optimizer；
- page-local 静态事实也留在本页，不能因为它是静态的就自动写进基座；
- 引用基座时使用 base_refs（sid/ID），不要复制基座正文；
- visibility 只是导出/展示契约，不是访问控制；GM 秘密不能依赖前端过滤宣称保密；
- 来源是用户材料时保留 source_refs；AI 生成内容只能标 AI 补充，不能冒称用户原作。

每次写入先读取当前 page.json，保留 page_id/profile/base_rev 等元数据，更新 entries/unresolved。完成后报告你更新的 draftPath、已写 entries、未解决项。`

function cwdOf(exec) {
  return (
    exec?.agent?.session?.header?.cwd ??
    exec?.agent?.session?.cwd ??
    process.cwd()
  )
}

function resolveDraftFile(cwd, relPath) {
  const raw = String(relPath ?? '').replace(/\\/g, '/').trim()
  if (!raw || raw.includes('..') || path.isAbsolute(raw)) {
    throw new Error('page draft path 必须是工作区内的相对路径。')
  }
  const abs = path.resolve(cwd, raw)
  const rel = path.relative(cwd, abs).replace(/\\/g, '/')
  if (!/^大肥鱼工作室\/[^/]+\/增强页\/_draft\/[^/]+\/page\.json$/.test(rel)) {
    throw new Error(`page draft 只能位于 <组>/增强页/_draft/<page_id>/page.json：${rel}`)
  }
  return abs
}

function pageDraftWriteTool() {
  return makePresetTool({
    tool: 'wb_page_draft_write',
    description: '增强页构建助手专用：写入指定 page draft (page.json)。只允许 <组>/增强页/_draft/<page_id>/page.json；不能写基座或其它文件。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'curator 分配的 draftPath（相对工作区）' },
        draft: { type: 'object', description: '完整 page draft JSON；应保留 page_id/profile/base_rev 等元数据' },
      },
      required: ['path', 'draft'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const abs = resolveDraftFile(cwd, args.path)
      if (!args.draft || typeof args.draft !== 'object' || Array.isArray(args.draft)) {
        throw new Error('draft 必须是对象。')
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      const tmp = `${abs}.tmp-${process.pid}`
      fs.writeFileSync(tmp, `${JSON.stringify(args.draft, null, 2)}\n`, 'utf8')
      fs.renameSync(tmp, abs)
      return { ok: true, path: path.relative(cwd, abs).replace(/\\/g, '/'), bytes: fs.statSync(abs).size, entries: Array.isArray(args.draft.entries) ? args.draft.entries.length : 0 }
    },
  })
}

function pageDraftReadTool() {
  return makePresetTool({
    tool: 'wb_page_draft_read',
    description: '增强页构建助手专用：读取指定 page draft (page.json)，不修改文件。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'curator 分配的 draftPath（相对工作区）' },
      },
      required: ['path'],
    },
    handler: (args, exec) => {
      const cwd = cwdOf(exec)
      const abs = resolveDraftFile(cwd, args.path)
      if (!fs.existsSync(abs)) throw new Error(`page draft 不存在：${args.path}`)
      return { ok: true, path: path.relative(cwd, abs).replace(/\\/g, '/'), data: JSON.parse(fs.readFileSync(abs, 'utf8')) }
    },
  })
}

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'worldbook:enhancement-page-builder-persona',
    order: 22,
    text: ENHANCEMENT_PAGE_BUILDER_PROMPT,
  })
  ctx.tools.register(pageDraftReadTool())
  ctx.tools.register(pageDraftWriteTool())
}
