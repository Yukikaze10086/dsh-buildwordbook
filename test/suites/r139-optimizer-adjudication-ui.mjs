// r139：优化台账裁决/apply UI 与委托前预检展示回归（防“已实现”被文档/构建回退）。
import fs from 'node:fs'

export const suite = {
  name: 'r139/优化台账裁决与 apply UI + 委托前预检（无默认选择 · 整批预览/执行 · 预检展示）',
  layer: 'panel',
  kind: 'new',
  batch: 'R139',
  async run(t) {
    const read = (rel) => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8')
    const view = read('src/interface/client/sections/worldbook-view.js')
    const client = read('client.js')
    t.includes(view, '确认整份裁决清单', '视图提供整份确认裁决按钮')
    t.includes(view, '确认裁决并查看 apply 预览', '优化信号弹窗先裁决再进入 apply 预览')
    t.includes(view, '本功能不提供默认选择', '裁决不提供默认选择')
    t.includes(view, '该选项需要填写说明（必填）', '需要说明的选项要求自定义说明')
      t.includes(view, 'adjudicationChoicesOf', '读取结构化 decisionOptions 的语义选项')
    t.includes(view, 'send(\'applyPlan\'', '裁决后读取 apply 前置计划')
    t.includes(view, 'send(\'applyGrant\'', 'apply 前创建受控 grant')
    t.includes(view, 'send(\'applyExecute\'', 'apply 通过 grant 执行')
    t.includes(view, 'apply 已整批回滚', 'apply 失败展示整批回滚结果')
    t.includes(view, 'send(\'optimizerSignal\'', 'apply 结果后确认优化信号')
    t.includes(view, '预检：', '面板展示委托前预检状态')
    t.includes(view, 'precheck.errors', '预检问题数来自预检错误列表')
    t.includes(client, '确认整份裁决清单', '构建产物包含裁决 UI')
    t.includes(client, 'apply 已整批回滚', '构建产物包含 apply 回滚结果文案')
  },
}
