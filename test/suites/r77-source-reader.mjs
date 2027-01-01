// r77：大来源阈值（40%/50%，按实际 contextWindow）+ 内部 source-reader 角色权限。
import { planSourceBudget } from '../../src/domain/sources/index.mjs'
import { expertByRole, expertPanelList, presetDefinitions } from '../../src/domain/experts/index.mjs'
import { actionAllowed, roleOfPreset, toolAllowed } from '../../src/domain/policy/index.mjs'

export const suite = {
  name: 'r77/大来源拆块阈值（40/50%）与 source-reader 角色权限',
  layer: 'core',
  kind: 'new',
  batch: 'R77',
  async run(t) {
    const plan = planSourceBudget({
      contextWindow: 1_000_000,
      sources: [
        { path: 'a.txt', tokens: 100_000, lines: 100 },
        { path: 'b.txt', tokens: 450_000, lines: 900 },
        { path: 'c.txt', tokens: 600_000, lines: 1200 },
      ],
    })
    t.eq(plan.thresholds.splitAboveTokens, 400_000, '40% 拆分线')
    t.eq(plan.thresholds.hardAboveTokens, 500_000, '50% 硬超限线')
    t.eq(plan.items[0].split, false, '10% 来源不拆')
    t.eq(plan.items[1].split, true, '45% 来源应拆')
    t.eq(plan.items[1].hardOver, false, '45% 未到硬超限')
    t.eq(plan.items[2].hardOver, true, '60% 来源硬超限')
    t.ok(plan.items[1].chunks.length >= 2, '超线来源给出多块行区间')
    t.ok(plan.items[1].chunks[0].from === 1 && plan.items[1].chunks[0].to >= 1, '拆块从 1 开始')
    const custom = planSourceBudget({ contextWindow: 200_000, sources: [{ path: 'x', tokens: 90_000 }] })
    t.eq(custom.thresholds.splitAboveTokens, 80_000, '按实际窗口计算 40%')
    t.eq(custom.items[0].split, true, '20 万窗口下 9 万来源需拆')

    t.eq(roleOfPreset('worldbook-source-reader'), 'source-reader', 'preset → source-reader 角色')
    t.eq(expertByRole('source-reader')?.id, 'worldbook-source-reader', '注册表有 source-reader')
    t.ok(presetDefinitions().some((x) => x.id === 'worldbook-source-reader'), 'preset 定义已注册')
    t.eq(expertPanelList().some((x) => x.id === 'worldbook-source-reader'), false, 'source-reader 不出现在用户面板专家卡')
    t.eq(toolAllowed('full-power', 'wb_draft_write', { role: 'source-reader' }), true, 'reader 可写草稿')
    t.eq(toolAllowed('full-power', 'wb_sources', { role: 'source-reader' }), true, 'reader 可读来源')
    t.eq(toolAllowed('full-power', 'wb_write', { role: 'source-reader' }), false, 'reader 不可写 canon')
    t.eq(toolAllowed('full-power', 'wb_opt_prepare', { role: 'source-reader' }), false, 'reader 不可写优化台账')
    t.eq(toolAllowed('full-power', 'wb_expert_start', { role: 'source-reader' }), false, 'reader 不可启动子代理')
    t.eq(actionAllowed('wb_write', { action: 'create' }, { role: 'source-reader', tier: 'full' }), false, 'action 级同样拒绝 canon 写')
  },
}
