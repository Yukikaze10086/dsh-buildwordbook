// 面板裁决与受控 apply 黑盒用例：adjudicate/applyPlan/applyGrant/applyExecute/optimizerSignal。
import fs from 'node:fs'
import path from 'node:path'
import { panelView, receiptView } from '../support.mjs'

export const id = 'panel-apply-flow'
export const description = '面板动作：adjudicate + applyPlan + applyGrant + applyExecute + optimizerSignal（含一次性 grant 防重复执行）'
export const covers = { tools: [], panelActions: ['adjudicate', 'applyPlan', 'applyGrant', 'applyExecute', 'optimizerSignal'] }

const ANGEL = '# 天使\n简介：有翼的天使。\n详情：来自天界。'
const ANGEL_NEW = '# 天使\n简介：有翼的天使。\n详情：来自天界，守望人间。'

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({
    name: 'panel-apply-flow',
    settings: [{ name: '天使', category: 'species', text: ANGEL }],
  })
  const plugin = await ctx.boot(ws)
  const panel = (action, body = {}) => ctx.panel(ws, action, body)
  const sid = ws.seeds[0].sid
  ctx.token(sid, 'SID_ANGEL')

  const ledgerRel = '大肥鱼工作室/未分组/工作区/优化台账.json'
  const ledgerAbs = path.join(ws.cwd, ledgerRel)
  fs.mkdirSync(path.dirname(ledgerAbs), { recursive: true })
  fs.writeFileSync(ledgerAbs, JSON.stringify({
    version: 1,
    runId: 'run-conformance',
    meta: { runId: 'run-conformance' },
    items: [{
      id: 'item-1',
      title: '强化天使',
      kind: 'quality',
      status: 'open',
      options: {
        A: { label: '采用', text: '更新天使详情' },
        B: { label: '保持', text: '不改' },
      },
      applyOptions: {
        A: {
          reason: '按用户裁决更新',
          targets: [{
            kind: 'entry',
            sid,
            expected: { baseRev: 1 },
            ops: [{ op: 'replace_content', value: ANGEL_NEW }],
          }],
        },
      },
    }],
  }, null, 2), 'utf8')

  const adjudicate = await panel('adjudicate', { ledgerPath: ledgerRel, runId: 'run-conformance', decisions: { 'item-1': 'A' } })
  const applyPlan = await panel('applyPlan', { ledgerPath: ledgerRel, runId: 'run-conformance' })
  const applyGrant = await panel('applyGrant', { ledgerPath: ledgerRel, runId: 'run-conformance' })
  const grantId = applyGrant.body?.data?.grantId
  const applyExecute = await panel('applyExecute', { grantId })
  const readAfter = await ctx.tool(plugin, ws, 'wb_read', { detail: 'full', sid })
  const replay = await panel('applyExecute', { grantId })
  const readAfterReplay = await ctx.tool(plugin, ws, 'wb_read', { detail: 'full', sid })
  const signal = await panel('optimizerSignal', { id: 'signal-none' })

  const view = (response, dataKeys) => panelView(response, dataKeys)
  const planData = applyPlan.body?.data ?? {}
  const planSummary = {
    ...view(applyPlan, ['ok', 'ledgerPath', 'runId', 'total', 'readyCount', 'applyableCount', 'pendingCount', 'pending', 'note']),
    ready: (planData.ready ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      kind: item.kind,
      status: item.status,
      decision: item.decision,
      applyable: item.applyable,
      targetKinds: (item.applyTargets ?? []).map((t) => t.kind),
      hasPreview: Boolean(item.applyTargets?.[0]?.preview?.diff),
      previewDiff: item.applyTargets?.[0]?.preview?.diff ?? null,
    })),
  }
  const ledgerAfter = JSON.parse(fs.readFileSync(ledgerAbs, 'utf8'))
  return {
    adjudicate: view(adjudicate, ['ok', 'ledgerPath', 'count', 'decisions', 'spoken', 'messageId', 'pending', 'note']),
    applyPlan: planSummary,
    applyGrant: view(applyGrant, ['ok', 'grantId', 'expiresAt', 'ledgerPath', 'itemIds', 'options', 'ready', 'missing']),
    applyExecute: view(applyExecute, ['ok', 'batchId', 'grantId', 'applied', 'rolledBack', 'results', 'pages']),
    readAfter: receiptView(readAfter, ['markdown', 'rev', 'ref']),
    replay: view(replay, ['ok', 'error', 'code', 'rolledBack', 'applied', 'results']),
    readAfterReplay: receiptView(readAfterReplay, ['markdown', 'rev', 'ref']),
    optimizerSignal: view(signal, ['id', 'status', 'updated', 'acknowledgedAt']),
    checks: {
      adjudicated: adjudicate.body?.ok === true && adjudicate.body?.data?.count === 1,
      planReady: applyPlan.body?.ok === true && planData.readyCount === 1 && planData.applyableCount === 1,
      grantCreated: applyGrant.body?.ok === true && Boolean(grantId),
      applied: applyExecute.body?.ok === true && applyExecute.body?.data?.applied === 1 && applyExecute.body?.data?.rolledBack === false,
      contentUpdated: readAfter.ok === true && readAfter.data?.markdown === ANGEL_NEW && readAfter.data?.rev === 2,
      replayRejected: replay.body?.data?.ok === false && replay.body?.data?.code === 'INVALID_CONTENT',
      replayNoSideEffect: readAfterReplay.ok === true && readAfterReplay.data?.markdown === ANGEL_NEW && readAfterReplay.data?.rev === 2,
      signalAcknowledged: signal.body?.ok === true && signal.body?.data?.id === 'signal-none',
      ledgerResolved: ledgerAfter.items?.[0]?.status === 'resolved' && ledgerAfter.items?.[0]?.decision?.option === 'A',
    },
  }
}