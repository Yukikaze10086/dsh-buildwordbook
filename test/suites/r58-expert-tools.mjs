// r58：父代理 Host 编排工具（wb_expert_start / wb_expert_release；curator/optimizer/helper）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { curatorReportDigest } from '../../src/application/experts/index.mjs'
import { recordExpertBudget } from '../../src/application/experts/index.mjs'
import { nodeFilePort } from '../../src/infrastructure/fs/index.mjs'

export const suite = {
  name: 'r58/父代理编排工具（curator · optimizer 保活 · helper 输出/释放）',
  layer: 'panel',
  kind: 'new',
  batch: 'R58',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-expert-tools-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-expert-tools'
      const starts = []
      const resolvers = []
      const disposed = []
      const subagents = {
        maxActiveSubagents: 4,
        async startActivation(spec) {
          const index = starts.length
          starts.push(spec)
          const result = new Promise((resolve) => { resolvers[index] = resolve })
          return { childId: `child-${index + 1}`, name: spec.name ?? `child-${index + 1}`, result, dispose: async () => { disposed.push(index) } }
        },
      }
      const agentPresets = {
        async register() { return async () => {} },
        async resolve(id) { return { id } },
        composedPreset(agentCtx) { return agentCtx?.presetId ?? null },
        presetForSession() { return null },
      }
      const parentAgent = {
        id: sessionId,
        session: { id: sessionId, header: { id: sessionId, cwd } },
        ctx: { presetId: 'standard' },
        followup() {},
      }
      const agents = { get(id) { return id === parentAgent.id ? parentAgent : null } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents, agentPresets, subagents })
      await new Promise((resolve) => setTimeout(resolve, 20))
      const hasStart = plugin.tools.has('wb_expert_start')
      t.eq(hasStart, true, '子代理服务可用时注册 wb_expert_start')
      const route = plugin.panelRoutes[0]
      const post = async (body, sid = sessionId) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: sid, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const confirm = await post({ action: 'confirm', selected: scan.data.inventory.entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      t.eq(confirm.body.ok, true, '来源确认成功')
      const delegated = await post({ action: 'delegate', mode: 'full', experts: { curator: true, optimizer: true }, requestId: 'req-tools-parent' })
      t.eq(delegated.data.orchestration, 'parent-planner', 'delegate 进入父代理编排模式')
      const handoffPath = delegated.data.handoffPath
      const execController = new AbortController()
      const parentExec = { agent: parentAgent, signal: execController.signal }
      const start = async (args, agent = parentAgent) => {
        const tool = plugin.tools.get('wb_expert_start')
        return tool.execute(args, { agent })
      }
      const release = async (args, agent = parentAgent) => plugin.tools.get('wb_expert_release').execute(args, { agent })
      const rawHandoff = fs.readFileSync(path.join(cwd, handoffPath), 'utf8')
      const tampered = { ...JSON.parse(rawHandoff), instruction: '被篡改的任务' }
      fs.writeFileSync(path.join(cwd, handoffPath), JSON.stringify(tampered, null, 2), 'utf8')
      const deniedTampered = await start({ role: 'curator', handoffPath, plan: '不应启动' })
      t.eq(deniedTampered.ok, false, '交接包被改写后不能启动专家')
      fs.writeFileSync(path.join(cwd, handoffPath), rawHandoff, 'utf8')

      const routed = await post({ action: 'settings', patch: { modelRoutes: { parent: null, child: { provider: 'deepseek', model: 'deepseek-v4.1-flash' }, childRoles: { curator: { provider: 'deepseek', model: 'deepseek-v4-pro', reasoningEffort: 'high' } } } } })
      t.eq(routed.data.settings.modelRoutes.childRoles.curator.model, 'deepseek-v4-pro', '面板保存 curator 模型路由')
      const curatorStart = await start({ role: 'curator', handoffPath, plan: '本次按跑团规则书整理', budgetTokens: 1000, budgetCny: 2 })
      t.eq(curatorStart.ok, true, '父代理启动 curator 成功')
      t.eq(starts.length, 1, '启动一个 curator 子代理')
      t.eq(starts[0].signal, execController.signal, 'startActivation 透传宿主 exec.signal（DSH rc.5 必需字段）')
      t.eq(starts[0].agentPreset, 'worldbook-curator', 'curator 使用整理 preset')
      t.ok(String(starts[0].prompt?.[0]?.text ?? '').includes('本次按跑团规则书整理'), '父代理 plan 进入 curator 提示词')
      t.eq(starts[0].parent, parentAgent, 'curator parent 是父代理 Agent')
      t.eq(starts[0].agentOptions?.provider, 'deepseek', '专家子代理 startActivation 携带模型 provider（agentOptions）')
      t.eq(starts[0].agentOptions?.model, 'deepseek-v4-pro', 'curator 按角色路由模型生效')
      t.eq(starts[0].agentOptions?.reasoningEffort, 'high', '子代理模型路由保留 reasoning effort')
      const stepFile = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '交接', `任务步骤-${delegated.data.runId}.json`)
      t.ok(fs.existsSync(stepFile), '启动专家时写入系统任务步骤记录')
      t.ok(fs.readFileSync(stepFile, 'utf8').includes('本次按跑团规则书整理'), '任务步骤记录保存父代理 plan')
      const stepRecord = JSON.parse(fs.readFileSync(stepFile, 'utf8'))
      t.eq(stepRecord.budget?.tokens?.limit, 1000, 'EX-05 任务步骤记录 tokens 预算上限')
      t.eq(stepRecord.budget?.cny?.limit, 2, 'EX-05 任务步骤记录 CNY 预算上限')
      t.eq(stepRecord.budget?.status, 'ok', 'EX-05 预算状态初始为 ok')
      t.ok(Array.isArray(stepRecord.checkpoints) && stepRecord.checkpoints.length >= 1, 'EX-05 启动时写入检查点')

      resolvers[0]?.({ output: 'curator done' })
      await new Promise((resolve) => setTimeout(resolve, 20))
      t.ok(disposed.includes(0), 'curator 完成自动释放')
      const stepAfterResult = JSON.parse(fs.readFileSync(stepFile, 'utf8'))
      t.eq(stepAfterResult.waiting?.status, 'waiting', 'EX-05 子代理结果就绪进入等待复核状态')
      const stepsCtx = { cwd, dirs: { work: path.dirname(path.dirname(stepFile)) }, ports: { fs: nodeFilePort } }
      recordExpertBudget(stepsCtx, { runId: delegated.data.runId, budgetTokens: 10, spentTokens: 50 })
      const blockedByBudget = await start({ role: 'optimizer', handoffPath })
      t.eq(blockedByBudget.ok, false, 'EX-05 预算超限时拒绝继续启动专家子代理')
      t.includes(JSON.stringify(blockedByBudget), '预算已超限', 'EX-05 预算超限错误说明原因')
      recordExpertBudget(stepsCtx, { runId: delegated.data.runId, budgetTokens: 1000000, spentTokens: 0 })

      // 写入 finalized 报告后父代理才能启动 optimizer
      const handoff = JSON.parse(fs.readFileSync(path.join(cwd, handoffPath), 'utf8'))
      fs.mkdirSync(path.dirname(path.join(cwd, handoff.curatorReportPath)), { recursive: true })
      const reportBase = {
        runId: handoff.runId,
        finalizedAt: new Date().toISOString(),
        summary: 'r58 curator finalized',
        entriesCreated: null,
        entriesUpdated: null,
        flags: [],
        sourceIssues: [],
        coverageSummary: { sources: 0, records: 0 },
        draftAudit: null,
      }
      fs.writeFileSync(path.join(cwd, handoff.curatorReportPath), JSON.stringify({ ...reportBase, finalized: true, finalizeDigest: curatorReportDigest(reportBase) }), 'utf8')
      const optimizerStart = await start({ role: 'optimizer', handoffPath, plan: '优化规则一致性' })
      t.eq(optimizerStart.ok, true, '父代理启动 optimizer 成功')
      t.eq(starts.length, 2, '启动第二个子代理')
      t.eq(starts[1].agentPreset, 'worldbook-optimizer', 'optimizer 使用优化 preset')
      t.ok(String(starts[1].prompt?.[0]?.text ?? '').includes('优化规则一致性'), '父代理 plan 进入 optimizer 提示词')

      // optimizer 调 helper：只允许 optimizer 角色；fresh 使用 helper preset，完成后自动释放
      const optimizerAgent = { session: { header: { id: `child-2`, cwd, parentSession: sessionId } }, ctx: { presetId: 'worldbook-optimizer' } }
      const helper = await start({ role: 'helper', purpose: '检查规则书的正面/负面影响', context: 'fresh', handoffPath }, optimizerAgent)
      t.eq(helper.ok, true, 'optimizer 可启动 helper')
      t.eq(starts.length, 3, '启动第三个子代理')
      t.eq(starts[2].agentPreset, 'worldbook-optimizer-helper', 'fresh helper 使用 helper preset')
      t.eq(starts[2].provider, 'spawn', 'fresh helper 用 spawn 冷启动')
      resolvers[2]?.({ output: '# 推演文档\n\n正面影响：更易上手。\n负面影响：规则复杂度上升。' })
      await new Promise((resolve) => setTimeout(resolve, 30))
      t.ok(disposed.includes(2), 'helper 完成后自动释放')
      t.ok(fs.existsSync(helper.data.outputPath), 'helper 最终文本由 Host 写入本地文档')
      const helperDoc = fs.readFileSync(helper.data.outputPath, 'utf8')
      t.ok(helperDoc.includes('正面影响') && helperDoc.includes('负面影响'), 'helper 本地文档内容正确')

      const inheritHelper = await start({ role: 'helper', purpose: '继承上下文推演', context: 'inherit', handoffPath }, optimizerAgent)
      t.eq(inheritHelper.ok, true, 'optimizer 可启动 inherit helper')
      t.eq(starts.at(-1).provider, 'fork', 'inherit helper 用 fork 继承上下文')
      t.eq(starts.at(-1).agentPreset, undefined, 'inherit fork 不独立选 preset')
      resolvers[3]?.({ output: 'inherit done' })
      await new Promise((resolve) => setTimeout(resolve, 20))

      // 非 optimizer 不能启动 helper；optimizer 不能启动 curator
      const badHelper = await start({ role: 'helper', purpose: '越权' }, parentAgent)
      t.eq(badHelper.ok, false, '父代理/普通角色不能启动 helper')
      const badOptimizer = await start({ role: 'optimizer', handoffPath }, optimizerAgent)
      t.eq(badOptimizer.ok, false, 'optimizer 不能启动第二个 optimizer')

      // optimizer 释放：重启信息合并进任务步骤并 dispose
      const released = await release({ name: starts[1].name ?? optimizerStart.data.name }, parentAgent)
      t.eq(released.ok, true, '显式释放保活 optimizer')
      t.ok(disposed.includes(1), '释放后 dispose optimizer')
      const taskStepsDir = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '交接')
      const taskStepFiles = fs.existsSync(taskStepsDir) ? fs.readdirSync(taskStepsDir).filter((file) => file.startsWith('任务步骤-')) : []
      const restartSteps = taskStepFiles.map((file) => JSON.parse(fs.readFileSync(path.join(taskStepsDir, file), 'utf8'))).find((row) => row.restart)
      t.ok(Boolean(restartSteps?.restart?.handoffPath), '释放 optimizer 前把重启信息合并到任务步骤')
      t.eq(fs.existsSync(path.join(taskStepsDir, `优化重启-${restartSteps?.restart?.runId ?? 'unknown'}.json`)), false, '不再单独写优化重启文件')

      // maxActiveSubagents < 3：optimizer 不保活并警告
      subagents.maxActiveSubagents = 2
      const lowLimit = await start({ role: 'optimizer', handoffPath }, parentAgent)
      t.eq(lowLimit.ok, true, '低于 3 时仍可启动 optimizer')
      t.eq(lowLimit.data.keepAlive, false, '低于 3 时 optimizer 不保活')
      t.ok(String(lowLimit.data.warning ?? '').includes('警告'), '低于 3 时给出警告')
      const lowResolve = starts.length - 1
      resolvers[lowResolve]?.({ output: 'done' })
      await new Promise((resolve) => setTimeout(resolve, 20))
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
