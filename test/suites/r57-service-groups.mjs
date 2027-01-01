// r57：会话服务组（运行时映射；不是内容组）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  SERVICE_GROUPS_FILE,
  ensureServiceGroup,
  listServiceGroups,
  registerServiceMember,
  releaseServiceGroup,
  softReleaseServiceGroup,
  sweepServiceGroups,
  touchServiceGroup,
} from '../../src/infrastructure/runtime/index.mjs'

export const suite = {
  name: 'r57/会话服务组（父/子代理映射 · 软释放 · TTL · 不改内容组）',
  layer: 'panel',
  kind: 'new',
  batch: 'R57',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-service-groups-'))
    try {
      const dataDir = path.join(tmp, 'plugin-data')
      const cwd = path.join(tmp, 'workspace')
      const parent = 'session-parent'
      const child = 'session-child'
      const grandchild = 'session-grandchild'
      const t0 = 1_800_000_000_000
      const root = ensureServiceGroup({ dataDir, cwd, sessionId: parent, contentGroup: '01', now: t0 })
      t.eq(root?.rootSessionId, parent, '根会话建立服务组')
      t.eq(root?.contentGroupIds?.includes('01'), true, '服务组记录内容组引用')
      t.eq(fs.existsSync(path.join(dataDir, SERVICE_GROUPS_FILE)), true, '服务映射写入插件数据目录')

      const childView = ensureServiceGroup({ dataDir, cwd, sessionId: child, parentSession: parent, now: t0 + 1000 })
      t.eq(childView?.rootSessionId, parent, '子代理自动归到父会话服务组')
      t.eq(listServiceGroups(dataDir).length, 1, '子代理不新建独立服务组')
      t.ok(listServiceGroups(dataDir)[0].members[child], '服务组记录子代理成员')

      registerServiceMember({ dataDir, rootSessionId: parent, childSessionId: grandchild, role: 'helper', now: t0 + 2000 })
      t.ok(listServiceGroups(dataDir)[0].members[grandchild], '嵌套子代理成员也登记到根服务组')
      const soft = softReleaseServiceGroup({ dataDir, sessionId: parent, now: t0 + 3000, reason: 'task-complete' })
      t.ok(soft?.softReleasedAt, '任务完成只做软释放标记')
      t.eq(fs.existsSync(path.join(dataDir, SERVICE_GROUPS_FILE)), true, '软释放不删除映射文件')
      const touched = touchServiceGroup({ dataDir, sessionId: child, now: t0 + 4000 })
      t.eq(touched?.softReleasedAt, null, '后续/子代理活动清除软释放标记并刷新活跃时间')
      const sweptEarly = sweepServiceGroups({ dataDir, now: t0 + 24 * 3600 * 1000 - 1 })
      t.eq(sweptEarly.length, 0, '未到 24h 不释放')
      const swept = sweepServiceGroups({ dataDir, now: t0 + 24 * 3600 * 1000 + 5000 })
      t.eq(swept.length, 1, '24h 无互动后释放映射')
      t.eq(listServiceGroups(dataDir).length, 0, '释放后映射表为空')
      t.eq(fs.existsSync(cwd), false, '释放服务组不创建/删除内容工作区')

      const again = ensureServiceGroup({ dataDir, cwd, sessionId: parent, contentGroup: '01', now: t0 + 30 * 3600 * 1000 })
      t.eq(again?.rootSessionId, parent, '释放后下次活跃可重建服务映射')
      t.ok(releaseServiceGroup({ dataDir, sessionId: parent }), '显式释放返回被移除的映射')
      t.eq(listServiceGroups(dataDir).length, 0, '显式释放后映射清空')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
