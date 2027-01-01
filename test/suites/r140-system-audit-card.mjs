// r140：系统审计卡（只读聚合专家/宿主权限/恢复/冲突事件，不替代日志）+ 客户端 .5 构建。
import fs from 'node:fs'

export const suite = {
  name: 'r140/系统审计卡（只读聚合 Host/权限/恢复/预检/声明事件 · 不替代日志）',
  layer: 'panel',
  kind: 'new',
  batch: 'R140',
  async run(t) {
    const read = (rel) => fs.readFileSync(new URL('../../' + rel, import.meta.url), 'utf8')
    const view = read('src/interface/client/sections/worldbook-view.js')
    const client = read('client.js')
    t.includes(view, "key: 'systemAuditCard'", '视图新增系统审计卡')
    t.ok(/key: 'systemAuditCard',\s*className: '[^']*wb-auditCard[^']*',\s*summary: `系统审计/.test(view), '系统审计卡标题为事件类型数')
    t.includes(view, '只读聚合当前状态中的专家/宿主权限/恢复/冲突事件；不替代诊断日志。', '明确只读且不替代诊断日志')
    t.includes(view, 'Host 监控：', '聚合 Host 监控事件')
    t.includes(view, '工具权限：', '聚合原生访问/权限审计')
    t.includes(view, '最近委托：', '聚合最近委托状态')
    t.includes(view, '优化信号：', '聚合优化完成信号')
    t.includes(view, '委托前预检：', '聚合委托前预检')
    t.includes(view, '专家恢复：', '聚合专家恢复信息')
    t.includes(view, 'apply 恢复：', '聚合 apply 恢复信息')
    t.includes(view, '组释放：', '聚合组释放信息')
    t.includes(view, '快速产物：', '聚合快速产物数量')
    t.includes(view, '声明意图：', '聚合声明待确认数量')
    t.includes(view, "key: 'systemAuditSlot'", '审计卡挂到②执行区')
    t.includes(view, "key: 'systemAuditCard',\n          className: 'wb-hostCard wb-auditCard',\n          summary: `系统审计与 Host 监控 · ${systemAuditRows.length} 类事件`,\n          defaultOpen: false,", '审计卡默认折叠')
    t.includes(client, '系统审计与 Host 监控 · ${systemAuditRows.length} 类事件', '构建产物包含合并的系统审计与 Host 监控卡')
    t.includes(client, '2027-01-01.16', '构建产物构建号为 .12')
  },
}
