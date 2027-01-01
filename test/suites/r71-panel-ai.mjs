// r71：面板 Host ai_info（模型目录/余额/父子会话 usage）接入。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { handlePanelRequest } from '../../src/interface/panel/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'
import { recordDelegation } from '../../src/application/experts/index.mjs'
import { openPluginDb, closePluginDb } from '../../src/infrastructure/plugin-db/index.mjs'
import { recordDelegateRun, recordExpertStarted, recordExpertFinalized, recordExpertReleased } from '../../src/application/workflows/index.mjs'

function sessionOf(id, parent = null) {
  const usage = [{ inputTokens: 120, outputTokens: 30, cacheReadTokens: 500, cacheWriteTokens: 20 }]
  return {
    id,
    header: { id, parentSession: parent, cwd: null },
    requestHeader: () => ({ config: { provider: 'deepseek', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' } }),
    requestContext: () => ({ provider: 'deepseek', model: 'deepseek-v4.1-flash', contextWindow: 1_000_000 }),
    snapshotEvents: () => usage.map((u, i) => ({ type: 'assistant/message', seq: i + 1, time: Date.now(), data: { usage: u, message: { source: { provider: 'deepseek', model: 'deepseek-v4.1-flash' } } } })),
  }
}

export const suite = {
  name: 'r71/面板 AI 信息（模型目录 · 余额 · 父/子 usage · DB 快照）',
  layer: 'panel',
  kind: 'new',
  batch: 'R71',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-panel-ai-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const root = sessionOf('sess-panel')
      root.header.cwd = cwd
      const child = sessionOf('sess-child', 'sess-panel')
      const sessions = { list: () => [root, child], get: (id) => (id === 'sess-panel' ? root : id === 'sess-child' ? child : undefined) }
      let balanceCalled = false
      let savedSelection = null
      let parentSelection = { provider: 'deepseek', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' }
      let childModelSelection = null
      const agents = {
        get: (id) => (id === 'sess-panel' ? {
          session: root,
          model: {
            current: () => parentSelection,
            select: (next) => { parentSelection = next },
          },
        } : undefined),
      }
      const services = {
        modelController: { catalog: async () => ({ default: { provider: 'deepseek', model: 'deepseek-v4.1-flash' }, routableProviders: ['deepseek'], groups: [{ id: 'deepseek', models: [{ id: 'deepseek-v4.1-flash', reasoning: { efforts: [{ id: 'high' }] } }, { id: 'deepseek-v4-pro', reasoning: { defaultEffort: 'high' } }, { id: 'mimo-unknown' }] }, { id: 'deepseek-account', models: [{ id: 'deepseek-v4.1-flash', reasoning: { efforts: [{ id: 'high' }] } }, { id: 'deepseek-v4-pro' }] }], failures: [] }) },
        subagents: { selectModel: async (childId, selection) => { childModelSelection = { childId, selection } } },
        deepseekAccount: { getBalance: async (meta) => { balanceCalled = Boolean(meta?.version && meta?.locale); return { wallets: [{ kind: 'recharge', currency: 'CNY', amount: 9.5 }] } } },
        tokenMeter: { contextPressure: () => ({ pressureTokens: 1000, contextWindow: 1_000_000 }) },
        agentDefaultModel: {
          currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' }),
          saveSelection: async (next) => { savedSelection = next },
        },
      }
      recordDelegation(dataDir, { sessionId: 'sess-panel', requestId: 'req-r71', runId: 'run-r71-usage', createdAt: new Date(Date.now() - 60_000).toISOString(), status: 'sent' })
      const res = await handlePanelRequest({
        method: 'POST', body: { action: 'ai_info', sessionId: 'sess-panel', cwd }, config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      const result = res.body?.result ?? {}
      t.eq(res.status, 200, 'ai_info 返回 200')
      t.eq(balanceCalled, true, '余额查询带 client metadata')
      t.eq(result.model?.model, 'deepseek-v4.1-flash', '读取当前会话模型')
      t.eq(result.model?.reasoningEffort, 'high', '读取 reasoning effort')
      t.eq(result.catalog?.ok, true, '模型目录可用')
      t.eq(result.balance?.ok, true, '余额可用')
      t.eq(result.balance?.balance, 9.5, '余额数值')
      t.eq(result.usage?.events, 2, '父会话 + 子会话 usage 合并为 2 条')
      t.eq(result.usage?.input, 240, '父子 input 合并')
      t.eq(result.dbRecorded, true, 'ai_info 写入控制面 DB')
      t.eq(fs.existsSync(path.join(dataDir, 'worldbook-plugin.db')), true, '控制面 DB 文件生成')
      t.eq(result.defaultModel?.model, 'deepseek-v4.1-flash', 'ai_info 返回 DSH 默认模型')
      const dbCheck = openPluginDb({ dataDir, roots: [cwd] })
      const usageRows = dbCheck.prepare('SELECT run_id, session_id, parent_session_id, root_session_id, role, tier, pricing_model, price_known, route_matched FROM usage_events').all()
      const runRows = dbCheck.prepare('SELECT run_id, COUNT(*) AS n FROM usage_events GROUP BY run_id').all()
      closePluginDb(dbCheck)
      t.eq(runRows.length, 1, 'usage 归因到最近一次委托 run') 
      t.eq(runRows[0]?.run_id, 'run-r71-usage', 'usage_events.run_id 不再是 NULL') 
      t.eq(Number(runRows[0]?.n), 2, '父子会话 2 条 usage 都归因到该 run')
      const parentUsage = usageRows.find((row) => row.session_id === 'sess-panel')
      const childUsage = usageRows.find((row) => row.session_id === 'sess-child')
      t.eq(usageRows.length, 2, '父子会话各有一条 usage 结构行')
      t.eq(parentUsage?.role, 'parent', '父会话 usage.role=parent')
      t.eq(parentUsage?.parent_session_id, null, '根会话 parent_session_id 为空')
      t.eq(childUsage?.role, 'child', '子会话 usage.role=child')
      t.eq(childUsage?.parent_session_id, 'sess-panel', '子会话 parent_session_id 指向父会话')
      t.eq(parentUsage?.root_session_id, 'sess-panel', '根会话 root_session_id 记录自身')
      t.eq(childUsage?.root_session_id, 'sess-panel', '子会话 root_session_id 指向根会话')
      t.eq(parentUsage?.pricing_model, 'deepseek-flash', 'usage 持久化计费模型规范名')
      t.eq(parentUsage?.price_known, 1, 'usage 持久化 price_known=1')
      t.eq(parentUsage?.route_matched, 1, 'usage 持久化 route_matched=1')
      t.eq(result.canSelectModel, true, 'ai_info 标明模型选择接口可用')
      const selected = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(selected.status, 200, 'modelSelect 返回 200')
      t.eq(selected.body?.ok, true, 'modelSelect 成功对接 DSH 模型接口')
      t.eq(savedSelection?.provider, 'deepseek', 'modelSelect 保存 provider')
      t.eq(savedSelection?.model, 'deepseek-v4.1-flash', 'modelSelect 保存 model')
      t.eq(savedSelection?.reasoningEffort, 'high', 'modelSelect 保留同一模型的 reasoning effort')
      const rejectedModel = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, provider: 'deepseek', model: 'unknown-model' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(rejectedModel.body?.ok, false, 'modelSelect 拒绝不在可路由目录的模型')
      savedSelection = null
      const failedCatalog = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents,
        services: { ...services, modelController: { catalog: async () => { throw new Error('catalog offline') } } },
      })
      t.eq(failedCatalog.body?.ok, false, '模型目录读取失败时 modelSelect 拒绝写入')
      t.eq(savedSelection, null, '目录失败时没有调用 saveSelection')
      const noopSave = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, provider: 'deepseek', model: 'deepseek-v4-pro' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents,
        services: {
          ...services,
          modelController: { catalog: async () => ({ groups: [{ id: 'deepseek', models: [{ id: 'deepseek-v4-pro', reasoning: { defaultEffort: 'high' } }] }], default: null, routableProviders: ['deepseek'], failures: [] }) },
          agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-v4.1-flash' }), saveSelection: async () => {} },
        },
      })
      t.eq(noopSave.body?.ok, false, 'saveSelection 静默 no-op 时 modelSelect 不报成功')
      t.includes(String(noopSave.body?.message ?? noopSave.body?.error ?? JSON.stringify(noopSave.body)), '没有保存成功', 'no-op 错误说明没保存成功')

      // Stage 0：父会话 Agent.model.select（下一个模型步骤生效）与专家子代理模型路由（startActivation agentOptions）
      t.eq(result.canSelectParentModel, true, 'ai_info 标明父会话模型切换可用')
      const parentSelected = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'parent', provider: 'deepseek', model: 'deepseek-v4-pro', reasoningEffort: 'high' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(parentSelected.body?.ok, true, '父会话模型切换成功')
      t.eq(parentSelected.body?.result?.scope, 'parent', '父会话切换回执 scope=parent')
      t.eq(parentSelected.body?.result?.source, 'agent.model.select', '父会话切换走 Agent.model.select')
      t.eq(parentSelection?.model, 'deepseek-v4-pro', 'agent.model.select 收到新模型选择')
      t.eq(parentSelection?.reasoningEffort, 'high', '父会话切换保留/写入 reasoning effort')
      const childRole = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', role: 'curator', provider: 'deepseek', model: 'deepseek-v4-pro' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(childRole.body?.ok, true, '子代理按角色保存模型路由成功')
      t.eq(childRole.body?.result?.modelRoutes?.childRoles?.curator?.model, 'deepseek-v4-pro', '子代理 curator 路由已存储')
      t.eq(childModelSelection, null, '未指定活动 childId 时不调用 subagents.selectModel')
      const childLive = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', childId: 'child-live', provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(childLive.body?.ok, true, '子代理统一默认路由保存成功')
      t.eq(childLive.body?.result?.modelRoutes?.child?.model, 'deepseek-v4.1-flash', '子代理统一默认路由已存储')
      t.eq(childLive.body?.result?.childId, 'child-live', '指定活动 childId 时调用 subagents.selectModel')
      t.eq(childModelSelection?.selection?.model, 'deepseek-v4.1-flash', '活动子代理收到新的模型选择')
      const persisted = await handlePanelRequest({
        method: 'POST', body: { action: 'settings', sessionId: 'sess-panel', cwd },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(persisted.body?.result?.settings?.modelRoutes?.parent?.model, 'deepseek-v4-pro', '父会话路由持久化到面板设置')
      t.eq(persisted.body?.result?.settings?.modelRoutes?.childRoles?.curator?.model, 'deepseek-v4-pro', '子代理角色路由持久化到面板设置')
      const parentUnavailable = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'parent', provider: 'deepseek', model: 'deepseek-v4-pro' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents: { get: () => null }, services,
      })
      t.eq(parentUnavailable.body?.ok, false, '当前会话没有 Agent.model.select 时父会话切换拒绝')
      // 账号识别与余额是否足够 / 非账号查价目表
      const accountSelect = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', role: 'curator', provider: 'deepseek-account', model: 'deepseek-v4.1-flash', estimatePeak: 20, estimateCurrency: 'CNY' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(accountSelect.body?.result?.account?.kind, 'dsh-account', 'deepseek-account provider 识别为 DSH 自配账号')
      t.eq(accountSelect.body?.result?.balance?.balance, 9.5, '账号路径真实查询余额')
      t.eq(accountSelect.body?.result?.sufficiency?.status, 'insufficient', '余额低于本次估算上限时明确提示不足')
      t.includes(String(accountSelect.body?.result?.sufficiency?.message ?? ''), '余额可能不足', '余额不足文案说明对比结果')
      const accountEnough = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', role: 'curator', provider: 'deepseek-account', model: 'deepseek-v4.1-flash', estimatePeak: 5, estimateCurrency: 'CNY' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(accountEnough.body?.result?.sufficiency?.status, 'sufficient', '余额覆盖估算上限时提示足够')
      const unknownPrice = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', role: 'optimizer', provider: 'deepseek', model: 'mimo-unknown' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(unknownPrice.body?.result?.account?.kind, 'non-account', '非账号 provider 走价目表路径')
      t.eq(unknownPrice.body?.result?.price?.priceKnown, false, '未收录模型 priceKnown=false')
      t.eq(unknownPrice.body?.result?.price?.profile, null, '未收录模型不给出伪造价目')
      const knownPrice = await handlePanelRequest({
        method: 'POST', body: { action: 'modelSelect', sessionId: 'sess-panel', cwd, scope: 'child', role: 'optimizer', provider: 'deepseek', model: 'deepseek-v4.1-flash' },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      t.eq(knownPrice.body?.result?.price?.priceKnown, true, '已收录模型 priceKnown=true')
      t.ok(Array.isArray(knownPrice.body?.result?.price?.profile?.miss), '价目返回 miss 单价数组供前端计算')
      t.eq(accountSelect.body?.result?.account?.isDshAccount, true, '账号识别结果带 isDshAccount 标志')      // 恢复基线：后续 scan/价目断言按初始模型 deepseek-v4.1-flash 进行
      parentSelection = { provider: 'deepseek', model: 'deepseek-v4.1-flash', reasoningEffort: 'high' }
      // Stage 3：delegations / expert_activations 生产读写接线
      recordDelegateRun({ dataDir, cwd, runId: 'run-db-wire', sessionId: 'sess-panel', task: { experts: { curator: true }, requestId: 'req-db-wire', handoffPath: '交接/x.json', handoffSha256: 'sha-db-wire' } })
      recordExpertStarted({ dataDir, cwd, runId: 'run-db-wire', role: 'curator', childId: 'child-db-wire', handoffPath: '交接/x.json' })
      const dbWire = openPluginDb({ dataDir, roots: [cwd] })
      const delegationRow = dbWire.prepare('SELECT run_id, session_id, request_id, status FROM delegations WHERE session_id=? AND request_id=?').get('sess-panel', 'req-db-wire')
      t.eq(delegationRow?.run_id, 'run-db-wire', 'delegations 表写入委托 run')
      let activationRow = dbWire.prepare('SELECT status, role, child_session_id FROM expert_activations WHERE id=?').get('child-db-wire')
      t.eq(activationRow?.status, 'running', 'expert_activations 启动状态 running')
      const trustedRow = dbWire.prepare('SELECT run_id, handoff_sha256, owner_session_id FROM trusted_handoffs WHERE handoff_path = ?').get('交接/x.json')
      t.eq(trustedRow?.run_id, 'run-db-wire', 'trusted_handoffs 表写入冻结交接包')
      t.eq(trustedRow?.handoff_sha256, 'sha-db-wire', 'trusted_handoffs 保存 sha256')
      t.eq(dbWire.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE type = 'expert.started'").get().n >= 1, true, 'audit_events 记录 expert.started')
      closePluginDb(dbWire)
      recordExpertFinalized({ dataDir, cwd, runId: 'run-db-wire', role: 'curator', validator: 'test' })
      const dbWire2 = openPluginDb({ dataDir, roots: [cwd] })
      activationRow = dbWire2.prepare('SELECT status FROM expert_activations WHERE id=?').get('child-db-wire')
      t.eq(activationRow?.status, 'completed', 'expert_activations finalize 后 completed')
      closePluginDb(dbWire2)
      recordExpertReleased({ dataDir, cwd, runId: 'run-db-wire', role: 'curator', childId: 'child-db-wire', reason: 'test-release' })
      const dbWire3 = openPluginDb({ dataDir, roots: [cwd] })
      activationRow = dbWire3.prepare('SELECT status, released_at FROM expert_activations WHERE id=?').get('child-db-wire')
      t.eq(activationRow?.status, 'released', 'expert_activations release 后 released')
      const auditTypes = dbWire3.prepare('SELECT type, COUNT(*) AS n FROM audit_events GROUP BY type').all()
      const auditMap = Object.fromEntries(auditTypes.map((r) => [r.type, Number(r.n)]))
      t.ok(auditMap['expert.verified'] >= 1, 'audit_events 记录 expert.verified')
      t.ok(auditMap['expert.released'] >= 1, 'audit_events 记录 expert.released')
      t.ok(Boolean(activationRow?.released_at), 'expert_activations 记录 released_at')
      closePluginDb(dbWire3)
      bindSession(dataDir, 'sess-panel', '00')
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '样例.txt'), '设定样本\n第二行\n', 'utf8')
      const scanned = await handlePanelRequest({
        method: 'POST', body: { action: 'scan', sessionId: 'sess-panel', cwd },
        config: { dataDir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', twoPhase: 'enforce' }, sessions, agents, services,
      })
      const scanCost = scanned.body?.result?.estimate?.cost ?? null
      t.eq(scanned.status, 200, 'scan 返回 200')
      t.eq(scanCost?.provider, 'deepseek', 'scan 继承宿主会话 provider')
      t.eq(scanCost?.requestedModel, 'deepseek-v4.1-flash', 'scan 继承宿主会话模型')
      t.eq(scanCost?.model, 'deepseek-flash', 'scan 价目映射到官方 Flash')
      t.eq(scanCost?.priceKnown, true, 'scan 预览价目标记 priceKnown')
      t.eq(scanCost?.routeMatched, true, 'scan 预览标记官方路由')
      const dbCost = openPluginDb({ dataDir, roots: [cwd] })
      const estimateRow = dbCost.prepare('SELECT scenario, provider, model, low_cny, high_cny FROM cost_estimates ORDER BY created_at DESC LIMIT 1').get()
      closePluginDb(dbCost)
      t.eq(estimateRow?.scenario, 'scan', 'cost_estimates 表记录 scan 估算')
      t.eq(estimateRow?.model, 'deepseek-flash', 'cost_estimates 保存价目规范模型')
      t.ok(estimateRow?.low_cny != null && estimateRow?.high_cny != null, 'cost_estimates 保存低/高峰 CNY 估算')
    } finally {
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
