// r157：EX-05 真实用量/恢复消费 + E04 optimizer helper 触发准则。
import { makeWorkspace } from '../support/workspace.mjs'
import {
  recordExpertStep, recordExpertUsage, recordExpertWaiting, readExpertRecovery, resumeExpertRun,
} from '../../src/application/experts/index.mjs'
import { OPTIMIZER_PROMPT } from '../../presets/optimizer.mjs'

export const suite = {
  name: 'r157/EX-05 用量与恢复消费 + E04 helper 准则',
  layer: 'tools', kind: 'new', batch: 'R157',
  async run(t) {
    const ws = await makeWorkspace({ name: 'expert-usage-resume' })
    try {
      const ctx = ws.context
      const runId = 'run-r157'
      recordExpertStep(ctx, { runId, role: 'helper', childId: 'child-1', name: 'helper-1', status: 'started', plan: '核对数值' })
      recordExpertUsage(ctx, { runId, role: 'helper', childId: 'child-1', usage: { inputTokens: 100, outputTokens: 50, costCny: 0.2 } })
      recordExpertUsage(ctx, { runId, role: 'helper', childId: 'child-1', usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, cost_cny: 0.2 } })
      const rec = readExpertRecovery(ctx, runId)
      t.eq(rec?.budget?.tokens?.spent, 300, 'EX-05 usage 累加真实 tokens（150+150）')
      t.ok(Math.abs(Number(rec?.budget?.cny?.spent ?? 0) - 0.4) < 1e-9, 'EX-05 usage 累加真实 CNY')
      t.eq(rec?.checkpoints?.filter((item) => item.step === 'usage').length, 2, 'EX-05 每次 usage 写检查点')
      t.eq(rec?.unfinished?.length, 1, '未完成 helper 步骤留在 recovery.unfinished')
      recordExpertWaiting(ctx, { runId, role: 'helper', childId: 'child-1', reason: 'result-ready' })
      const resumed = resumeExpertRun(ctx, { runId, role: 'helper', note: 'Host 重启后恢复' })
      t.eq(resumed?.checkpoint?.step, 'resumed', 'EX-05 resumeExpertRun 写出恢复检查点')
      t.ok(resumed?.recovery?.waiting?.reason === 'result-ready', 'EX-05 恢复消费保留等待复核信息')
      const after = readExpertRecovery(ctx, runId)
      t.ok(after?.checkpoints?.some((item) => item.step === 'resumed'), 'EX-05 恢复事件可从任务步骤复核')
      const prompt = String(OPTIMIZER_PROMPT ?? '')
      t.ok(prompt.includes('E04 helper 触发准则'), 'E04 优化提示段包含 helper 触发准则')
      t.ok(prompt.includes('最多并行 3 个') && prompt.includes('不得让它替代用户裁决'), 'E04 准则限定范围/并发/授权边界')
    } finally { ws.cleanup() }
  },
}
