// r78：curator 专属 enhancement-page-builder：page draft 路径 + wb_expert_start 接入。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { roleOfPreset, toolAllowed } from '../../src/domain/policy/index.mjs'
import { apply as applyBuilderPreset } from '../../presets/enhancement-page-builder.mjs'
import { planPageTask } from '../../src/application/workflows/index.mjs'

export const suite = {
  name: 'r78/增强页构建助手（page draft 路径 · curator 专属启动 · 无 canon 权限）',
  layer: 'panel',
  kind: 'new',
  batch: 'R78',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-enhancement-builder-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const starts = []
      const resolvers = []
      const subagents = {
        maxActiveSubagents: 4,
        async startActivation(spec) {
          const index = starts.length
          starts.push(spec)
          return { childId: `builder-child-${index + 1}`, name: spec.name ?? `builder-${index + 1}`, result: new Promise((r) => { resolvers[index] = r }), dispose: async () => {} }
        },
      }
      const agentPresets = {
        async register() { return async () => {} },
        async resolve(id) { return { id } },
        composedPreset(agentCtx) { return agentCtx?.presetId ?? null },
        presetForSession() { return null },
      }
      const sessionId = 'session-enhancement-builder'
      bindSession(dataDir, sessionId, '00')
      const baseAgent = {
        id: sessionId,
        session: { id: sessionId, header: { id: sessionId, cwd } },
        ctx: { presetId: 'standard' },
        followup() {},
      }
      const curatorAgent = { ...baseAgent, ctx: { presetId: 'worldbook-curator' } }
      const agents = { get(id) { return id === sessionId ? baseAgent : null } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents, agentPresets, subagents })
      await new Promise((resolve) => setTimeout(resolve, 20))
      const start = async (args, agent = baseAgent) => plugin.tools.get('wb_expert_start').execute(args, { agent })
      const parentTry = await start({ role: 'enhancement-page-builder', pageId: 'trpg-m1', profile: 'trpg_module', baseRev: 'base-1' })
      t.eq(parentTry.ok, false, '父代理不能直接启动 enhancement-page-builder')
      const curatorTry = await start({ role: 'enhancement-page-builder', pageId: 'trpg-m1', profile: 'trpg_module', baseRev: 'base-1', plan: '生成本模组增强页草稿' }, curatorAgent)
      t.eq(curatorTry.ok, true, 'curator 可启动 enhancement-page-builder')
      t.eq(starts.length, 1, '只启动一个 builder 子代理')
      t.eq(starts[0].agentPreset, 'worldbook-enhancement-page-builder', 'builder 使用专属 preset')
      t.eq(starts[0].parent, curatorAgent, 'builder 的 parent 是 curator')
      const draftPath = curatorTry.data?.draftPath
      t.eq(String(draftPath).endsWith('/增强页/_draft/trpg-m1/page.json'), true, 'page draft 落在 <组>/增强页/_draft/<page_id>/page.json')
      const abs = path.join(cwd, draftPath)
      t.eq(fs.existsSync(abs), true, '启动时创建 page draft')
      const draft = JSON.parse(fs.readFileSync(abs, 'utf8'))
      t.eq(draft.page_id, 'trpg-m1', 'draft page_id')
      t.eq(draft.profile, 'trpg_module', 'draft profile')
      t.eq(draft.base_rev, 'base-1', 'draft base_rev')
      t.eq(draft.status, 'draft', 'draft 状态')
      t.ok(String(starts[0].prompt?.[0]?.text ?? '').includes(draftPath), 'builder 提示词包含 draftPath')
      t.eq(roleOfPreset('worldbook-enhancement-page-builder'), 'enhancement-page-builder', 'preset→角色映射')
      t.eq(toolAllowed('full-power', 'wb_page_draft_write', { role: 'enhancement-page-builder' }), true, 'builder 可写 page draft')
      t.eq(toolAllowed('full-power', 'wb_write', { role: 'enhancement-page-builder' }), false, 'builder 不可写基座')
      t.eq(toolAllowed('full-power', 'wb_expert_start', { role: 'enhancement-page-builder' }), false, 'builder 不可再启动子代理')
      t.eq(toolAllowed('full-power', 'wb_expert_start', { role: 'curator' }), true, 'curator 可调用 wb_expert_start 启动 builder')
      const builderTools = []
      applyBuilderPreset({
        systemPrompt: { section() {} },
        tools: { register(tool) { builderTools.push(tool) } },
      })
      const writeTool = builderTools.find((tool) => tool.name === 'wb_page_draft_write')
      const readTool = builderTools.find((tool) => tool.name === 'wb_page_draft_read')
      t.ok(Boolean(writeTool) && Boolean(readTool), 'builder preset 注册 page draft 读写工具')
      const nextDraft = { ...draft, entries: [{ id: 'enh:trpg-m1:quest-01', entry_role: 'objective', title: '夺锤', base_refs: [] }] }
      const wrote = await writeTool.execute({ path: draftPath, draft: nextDraft }, { agent: baseAgent })
      t.eq(wrote.ok, true, 'builder 可写 page draft')
      const readBack = await readTool.execute({ path: draftPath }, { agent: baseAgent })
      t.eq(readBack.data.entries.length, 1, 'page draft 写入后可读回')
      const blocked = await writeTool.execute({ path: '大肥鱼工作室/未分组/设定/世界书.txt', draft: nextDraft }, { agent: baseAgent })
      t.eq(blocked.ok, false, 'builder 不能写基座或越界路径')
      planPageTask({ dataDir, cwd, runId: 'run-auto-builder', pageId: 'auto-page', profile: 'game_setting', baseRev: 'b-auto', templateKey: 'novel_setting' })
      const autoStart = await start({ role: 'enhancement-page-builder', runId: 'run-auto-builder' }, curatorAgent)
      t.eq(autoStart.data?.pageId, 'auto-page', 'curator 不传 pageId 时自动取下一个已登记 page 任务')
      t.eq(autoStart.data?.profile, 'game_setting', '自动 page 任务带出 profile')
      t.eq(starts[1]?.prompt?.[0]?.text?.includes('小说设定集增强页处理'), true, 'per-page templateKey 覆盖 profile 默认模板')
      t.eq(fs.existsSync(path.join(cwd, autoStart.data?.draftPath ?? '')), true, '自动 page 任务创建 draft')
      const bigSource = '大肥鱼仓库/未分组/投递/大稿.txt'
      fs.mkdirSync(path.dirname(path.join(cwd, bigSource)), { recursive: true })
      fs.writeFileSync(path.join(cwd, bigSource), `${'设定资料一行内容。'.repeat(5)}\n`.repeat(40), 'utf8')
      const manifestFile = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      fs.mkdirSync(path.dirname(manifestFile), { recursive: true })
      fs.writeFileSync(manifestFile, JSON.stringify({ version: 1, sources: [{ path: bigSource, group: '00', role: 'user-material', kind: 'file' }] }, null, 2), 'utf8')
      const dispatched = await start({ role: 'source-reader', autoDispatch: true, contextWindow: 1000 }, curatorAgent)
      t.eq(dispatched.data?.autoDispatched?.length >= 2, true, 'curator 自动按预算派发多个 source-reader 拆块')
      t.eq(starts.slice(-dispatched.data.autoDispatched.length).every((item) => item.agentPreset === 'worldbook-source-reader'), true, '自动派发的子代理使用 source-reader preset')
      planPageTask({ dataDir, cwd, runId: 'run-parallel-builders', pageId: 'parallel-a', profile: 'trpg_module', baseRev: 'pa' })
      planPageTask({ dataDir, cwd, runId: 'run-parallel-builders', pageId: 'parallel-b', profile: 'game_setting', baseRev: 'pb' })
      const parallel = await start({ role: 'enhancement-page-builder', runId: 'run-parallel-builders', autoDispatch: true }, curatorAgent)
      t.eq(parallel.data?.builders?.length, 2, 'autoDispatch 并行启动多个 page builder')
      t.eq(parallel.data?.builders?.map((item) => item.pageId).sort().join(','), 'parallel-a,parallel-b', '并行 builder 覆盖两个已登记 page')
      t.eq(starts.slice(-2).every((item) => item.agentPreset === 'worldbook-enhancement-page-builder'), true, '并行 page builder 使用专属 preset')
      resolvers[0]?.({ output: 'builder done' })
      resolvers[1]?.({ output: 'auto builder done' })
      for (let i = 2; i < starts.length; i += 1) resolvers[i]?.({ output: 'reader done' })
      await new Promise((resolve) => setTimeout(resolve, 10))
    } finally {
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
