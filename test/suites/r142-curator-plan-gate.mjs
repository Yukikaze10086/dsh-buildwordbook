// r142：整理方案门 / 断言卡（面板委托前方案确认 · 高风险断言 · 显式勾选）。
import fs from 'node:fs'

export const suite = {
  name: 'r142/整理方案门与断言卡（专家/全量高风险须勾选方案 · 变更即清除确认）',
  layer: 'panel',
  kind: 'new',
  batch: 'R142',
  async run(t) {
    const read = (rel) => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8')
    const view = read('src/interface/client/sections/worldbook-view.js')
    const logic = read('src/interface/client/sections/worldbook-logic.js')
    const client = read('client.js')
    t.includes(view, "key: 'curatorPlan'", '视图提供整理方案卡')
    t.includes(view, '整理方案与断言卡', '卡片标题存在')
    t.includes(view, '专家边界：优化专家只写 observed/proposed 提案、不改 canon', '列出专家权限断言')
    t.includes(view, '高风险断言：全量运行可能在已有 ${planEntryCount} 条条目的工作区重写/覆盖内容', '全量且已有条目时展示高风险断言')
    t.includes(view, 'const planCard = planRiskLines.length === 0 ? null : h(', '方案卡仅在存在风险或清单提醒时显示')
    t.includes(view, '已生成清单：历史项默认勾选（= 已确认），只勾本次新增即可，清单保持并集。', '清单提示合并进方案卡且不重复文件计数')
    t.includes(view, 'const planConfirmControl = h(', '复核勾选独立放在运行方案之后')
    t.includes(view, 'const planGateRequired = planUsesExpert || planHighRisk', '专家或全量高风险启用方案门')
    t.includes(view, '我已复核整理方案与断言卡，确认按此方案执行（必须勾选）', '必须显式勾选确认')
    t.eq((view.match(/if \(planGateRequired && !planConfirmed\) return/g) ?? []).length, 2, '委托与生成指令两条路径都拦截未确认')
    t.eq((view.match(/请先复核并勾选「整理方案与断言卡」/g) ?? []).length, 2, '两个按钮的禁用标题提示未确认状态')
    t.includes(logic, 'const [planConfirmed, setPlanConfirmed] = React.useState(false)', '逻辑层保存方案确认状态')
    t.includes(logic, 'setPlanConfirmed(false)', '切换方案时清除确认')
    t.includes(logic, '}, [selectionKey, runMode, runExperts.curator, runExperts.optimizer])', '会话/方案/专家变化重置确认')
    t.includes(client, 'const planRiskLines = []', '构建产物包含方案风险卡')
    t.includes(client, '请先复核并勾选「整理方案与断言卡」', '构建产物包含方案门提示')
    t.includes(client, '2027-01-01.17', '构建产物构建号为 .12')
  },
}
