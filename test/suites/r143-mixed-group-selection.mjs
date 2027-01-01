// r143：会话作用域刷新/切换行为（同会话不限制多组 · 手动刷新清勾选 · 会话切换清旧勾选）。
import fs from 'node:fs'

export const suite = {
  name: 'r143/会话作用域勾选（同会话多组合法 · 手动刷新/切换会话清勾选）',
  layer: 'panel',
  kind: 'new',
  batch: 'R143',
  async run(t) {
    const read = (rel) => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8')
    const view = read('src/interface/client/sections/worldbook-view.js')
    const logic = read('src/interface/client/sections/worldbook-logic.js')
    const client = read('client.js')
    t.includes(view, 'const syncChecked = (next) => {', '勾选恢复为不按其他组排他清理')
    t.ok(!view.includes('mixedForeignSelection'), '同会话不再拦截多组混选')
    t.ok(!view.includes('focusGid'), '不再用聚焦组强制清理其他组勾选')
    t.includes(view, "void send('check', { checked: keys })", '勾选写入会话作用域')
    t.includes(logic, "try { await send('check', { checked: [] }) } catch { /* ignore */ }", '手动刷新先清空当前会话勾选')
    t.includes(logic, "if (check) {", '仅手动刷新（check=true）触发清空')
    t.includes(logic, 'const previous = workspaceRef.current', '刷新前保留上一个工作区')
    t.includes(logic, 'const selectionRef = React.useRef(selectionKey)', '记录前一个会话')
    t.includes(logic, 'if (selectionRef.current === selectionKey) return', '会话未变不重复清理')
    t.includes(logic, "try { await send('check', { checked: [] }) } catch { /* ignore */ }", '切换会话也清理新会话勾选')
    t.includes(logic, 'setInventoryOpen(false)', '切换会话关闭清单弹层')
    const refreshAt = logic.indexOf('const refresh = React.useCallback'); const prevAt = logic.indexOf('const previous = workspaceRef.current', refreshAt); const nullAt = logic.indexOf('workspaceRef.current = null', refreshAt); t.ok(refreshAt >= 0 && prevAt > refreshAt && nullAt > prevAt, 'refresh 内先保存 previous 再清空 workspaceRef')
    t.includes(client, '2027-01-01.16', '构建产物构建号为 .12')
    t.ok((logic.match(/setState\(\(s\) => \(\{ \.\.\.s, result: null \}\)\)/g) ?? []).length >= 2, '工作区/会话切换都清空旧任务书 result')
    t.includes(client, 'const syncChecked = (next) => {', '构建产物包含会话作用域勾选')
  },
}
