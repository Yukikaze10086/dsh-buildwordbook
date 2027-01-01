// r49：专家编排（2026-12-22 父代理编排模式）。
// 验 delegate 不再由 Host 切 preset/自动启动专家链，而是发言给父代理并保留交接包；
// 父代理之后通过 wb_expert_start 启动专家（工具行为在 r58 覆盖）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { appendOptimizerConflict } from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

export const suite = {
  name: 'r49/专家编排（父代理发言 · 交接包 · 精简 preset）',
  layer: 'panel',
  kind: 'rewritten',
  batch: 'R49',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-expert-orchestration-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-expert-orchestration'
      const followups = []
      const messageText = (message) =>
        (Array.isArray(message?.content) ? message.content : [])
          .map((block) => (typeof block?.text === 'string' ? block.text : ''))
          .join('\n')
      const agent = {
        id: sessionId,
        session: { id: sessionId, header: { id: sessionId, cwd } },
        followup(message) { followups.push(message) },
      }
      const agents = { get(id) { return id === sessionId ? agent : null } }
      const selectedPresets = []
      const registeredPresetDefs = []
      const agentPresets = {
        async select(targetAgent, presetId) {
          selectedPresets.push({ agent: targetAgent, presetId })
          return presetId
        },
        async register(definition) {
          registeredPresetDefs.push(definition)
          return async () => {}
        },
        async resolve(id) { return { id } },
        composedPreset() { return null },
        presetForSession() { return null },
      }
      const starts = []
      const subagents = {
        async startActivation(spec) {
          starts.push(spec)
          return { childId: `child-${starts.length}`, name: `child-${starts.length}`, result: Promise.resolve({ output: 'done' }), dispose: async () => {} }
        },
      }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents,
        agentPresets,
        subagents,
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      t.eq(registeredPresetDefs.length, 6, 'Host 注册整理/优化/helper/来源拆块/completer/增强页 builder 六个 preset')
      const curator = registeredPresetDefs.find((def) => def.id === 'worldbook-curator')
      const optimizer = registeredPresetDefs.find((def) => def.id === 'worldbook-optimizer')
      const helper = registeredPresetDefs.find((def) => def.id === 'worldbook-optimizer-helper')
      const sourceReader = registeredPresetDefs.find((def) => def.id === 'worldbook-source-reader')
      t.ok(Boolean(curator) && Boolean(optimizer) && Boolean(helper), 'preset id 完整')
      t.ok(Boolean(sourceReader), 'preset id：worldbook-source-reader（内部来源拆块角色）')
      t.ok(registeredPresetDefs.some((def) => def.id === 'worldbook-completer'), 'preset id：worldbook-completer（冻结独立补完角色）')
      t.ok(registeredPresetDefs.some((def) => def.id === 'worldbook-enhancement-page-builder'), 'preset id：worldbook-enhancement-page-builder（冻结增强页构建角色）')
      t.ok(curator?.plugins?.some((row) => row.name === pathToFileURL(path.join(ROOT, 'presets', 'curator.mjs')).href), 'curator 子插件绝对 file URL')
      t.ok(optimizer?.plugins?.some((row) => row.name === pathToFileURL(path.join(ROOT, 'presets', 'optimizer.mjs')).href), 'optimizer 子插件绝对 file URL')
      t.ok(helper?.plugins?.some((row) => row.name === pathToFileURL(path.join(ROOT, 'presets', 'optimizer-helper.mjs')).href), 'helper 子插件绝对 file URL')
      t.ok(sourceReader?.plugins?.some((row) => row.name === pathToFileURL(path.join(ROOT, 'presets', 'source-reader.mjs')).href), 'source-reader 子插件绝对 file URL')
      const rows = curator?.plugins ?? []
      t.ok(rows.some((row) => row.name === '@deepseek-ai/dsh-tool-fs' && row.config?.write === false && row.config?.edit === false), '专家 preset 只挂只读 fs')
      t.ok(rows.some((row) => row.name === '@deepseek-ai/dsh-tool-fs-search'), '专家 preset 挂搜索工具')
      t.ok(rows.some((row) => row.name === '@deepseek-ai/dsh-tool-ask-user'), '专家 preset 保留 ask_user_question')
      t.eq(rows.some((row) => /tool-(bash|pwsh|web|subagent)/.test(row.name)), false, '专家 preset 不挂 shell/web/原生子代理')

      const route = plugin.panelRoutes[0]
      t.ok(Boolean(route), '面板路由已注册')
      if (!route) return
      const post = async (body, sid = sessionId) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: sid, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }
      const readFileAt = (rel) => fs.readFileSync(path.join(cwd, rel), 'utf8')
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory?.entries ?? []
      const confirm = await post({ action: 'confirm', selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      t.eq(confirm.body.ok, true, '来源确认成功')

      /* ① 单一整理专家：只向父代理发言，由父代理启动 curator */
      followups.length = 0
      starts.length = 0
      const single = await post({ action: 'delegate', mode: 'full', experts: { curator: true }, requestId: 'req-expert-parent' })
      t.eq(single.body.ok, true, '单一整理专家 delegate 成功')
      t.eq(single.data.orchestration, 'parent-planner', 'orchestration=parent-planner')
      t.eq(single.data.tier, 'full-power', 'tier=full-power')
      t.eq(single.data.spoken, true, '向父代理发言')
      t.eq(single.data.childIds?.length ?? 0, 0, 'Host 未自动启动子代理')
      t.eq(starts.length, 0, '没有调用 subagents.startActivation')
      t.eq(selectedPresets.length, 0, '不再把父会话切到专家 preset')
      t.eq(followups.length, 1, '父代理收到一次编排发言')
      const msg = messageText(followups[0])
      t.ok(msg.includes('父代理') && msg.includes('wb_expert_start'), '发言告知父代理编排入口')
      t.ok(msg.includes('curator') && msg.includes('plan'), '发言给出 curator 启动方式')
      t.ok(msg.includes('交接包'), '发言带交接包路径')
      const handoffPath = single.data.handoffPath
      t.ok(Boolean(handoffPath) && fs.existsSync(path.join(cwd, handoffPath)), '交接包已落盘')
      const handoffData = JSON.parse(readFileAt(handoffPath))
      t.eq(handoffData.kind, 'worldbook-expert-handoff', '交接包 kind 正确')
      t.ok(String(handoffData.curatorReportPath ?? '').includes('交接/整理结果-'), '交接包含整理报告路径')
      t.ok(String(handoffData.ledgerPath ?? '').endsWith('设定优化工作台账.json'), '交接包含固定台账路径')
      const taskParent = readFileAt(single.data.taskPath)
      t.ok(taskParent.includes('## 专家与档位') && taskParent.includes('设定整理专家'), '任务书写明专家与档位')
      appendOptimizerConflict({
        cwd,
        ledgerPath: handoffData.ledgerPath,
        runId: single.data.runId,
        title: '状态接口应呈现的台账测试',
        summary: '面板 status 应抓取固定台账',
        optionA: '正向',
        optionB: '负向',
      })
      const ledgerStatusResp = await post({ action: 'status' })
      t.eq(ledgerStatusResp.body.ok, true, 'status 成功并带优化台账')
      t.eq(ledgerStatusResp.data.optimizerLedger?.items?.length, 1, 'status 抓取固定台账 items')

      /* ② 两位专家：仍然只发言，不自动串联 */
      followups.length = 0
      const both = await post({ action: 'delegate', mode: 'full', experts: { curator: true, optimizer: true }, requestId: 'req-expert-both' })
      t.eq(both.body.ok, true, '两位专家 delegate 成功')
      t.eq(both.data.orchestration, 'parent-planner', '两位专家也由父代理编排')
      t.eq(starts.length, 0, '返回时未启动整理或优化子代理')
      const msgBoth = messageText(followups.at(-1))
      t.ok(msgBoth.includes("role: 'curator'") && msgBoth.includes("role: 'optimizer'"), '发言说明先 curator 后 optimizer')

      /* ③ 手动兜底仍可用 */
      const manual = await post({ action: 'task', mode: 'full', experts: { curator: true, optimizer: true } })
      t.eq(manual.body.ok, true, '手动兜底仍生成任务书')
      t.includes(readFileAt(manual.data.taskPath), '手动轨道说明', '手动任务书带手动轨道说明')

      /* ④ 快速模式不启用专家 */
      followups.length = 0
      const quick = await post({ action: 'delegate', mode: 'light', experts: { curator: true, optimizer: true }, requestId: 'req-expert-quick' })
      t.eq(quick.body.ok, true, '快速模式带专家仍成功')
      t.eq(quick.data.tier, 'quick', '快速模式档位 quick')
      t.eq(quick.data.experts?.curator || quick.data.experts?.optimizer, false, '快速模式忽略专家')
      t.ok(messageText(followups[0]).includes('轻量运行'), '快速模式发言仍是轻量方案')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
