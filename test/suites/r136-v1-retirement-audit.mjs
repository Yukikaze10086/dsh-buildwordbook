// r136：V1 退场审计（识别 v2/legacy/mixed/uninitialized · 不修改文件 · 给出就绪判断）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { auditWorkspaceV1Retirement, auditManyV1Retirement } from '../../scripts/audit-v1-retirement.mjs'

export const suite = {
  name: 'r136/V1 退场审计（v2/legacy/mixed/uninitialized 识别 · 只读）',
  layer: 'tools',
  kind: 'new',
  batch: 'R136',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-v1-audit-'))
    try {
      const v2Dir = path.join(tmp, 'v2')
      const legacyDir = path.join(tmp, 'legacy')
      const mixedDir = path.join(tmp, 'mixed')
      const freshDir = path.join(tmp, 'fresh')
      fs.mkdirSync(v2Dir, { recursive: true }); fs.mkdirSync(legacyDir, { recursive: true }); fs.mkdirSync(mixedDir, { recursive: true }); fs.mkdirSync(freshDir, { recursive: true })
      ensureWorkspaceV2({ cwd: v2Dir, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      // 用原始 mkdir 造 V1 夹具（不再 import 已删除的 legacy 模块）
      for (const dir of [legacyDir, mixedDir]) {
        fs.mkdirSync(path.join(dir, '大肥鱼仓库', '投递'), { recursive: true })
        fs.mkdirSync(path.join(dir, '大肥鱼工作室', '创作台', '设定条目'), { recursive: true })
        fs.mkdirSync(path.join(dir, '大肥鱼工作室', '成品库'), { recursive: true })
      }
      fs.mkdirSync(path.join(mixedDir, '大肥鱼工作室', '.wb'), { recursive: true })
      fs.writeFileSync(path.join(mixedDir, '大肥鱼工作室', '.wb', 'layout.json'), JSON.stringify({ layout: 'book-v2' }), 'utf8')
      const v2 = auditWorkspaceV1Retirement(v2Dir)
      t.eq(v2.status, 'v2', 'V2 工作区识别为 v2')
      t.eq(v2.readyForV1Removal, true, 'V2 工作区可安全退场')
      t.eq(v2.hasV2, true, 'v2 检测到 V2 标记')
      t.eq(v2.hasLegacy, false, 'v2 未检测到 V1 目录')
      const legacy = auditWorkspaceV1Retirement(legacyDir)
      t.eq(legacy.status, 'legacy', '旧布局识别为 legacy')
      t.eq(legacy.readyForV1Removal, false, 'legacy 不可退场')
      t.ok(legacy.legacyDirs.length > 0, 'legacy 列出 V1 目录')
      t.includes(legacy.reason, '需要先迁移', 'legacy 给出迁移原因')
      const mixed = auditWorkspaceV1Retirement(mixedDir)
      t.eq(mixed.status, 'mixed', '并存识别为 mixed')
      t.eq(mixed.readyForV1Removal, false, 'mixed 不可退场')
      t.eq(mixed.hasV2, true, 'mixed 有 V2 标记')
      t.eq(mixed.hasLegacy, true, 'mixed 同时有 V1 目录')
      const fresh = auditWorkspaceV1Retirement(freshDir)
      t.eq(fresh.status, 'uninitialized', '空目录识别为 uninitialized')
      t.eq(fresh.readyForV1Removal, true, '空目录无 V1 数据可退场')
      const missing = auditWorkspaceV1Retirement(path.join(tmp, 'nope'))
      t.eq(missing.status, 'missing', '不存在路径识别为 missing')
      t.eq(missing.readyForV1Removal, false, '缺失路径不可退场')
      const many = auditManyV1Retirement([v2Dir, legacyDir])
      t.eq(many.total, 2, '批量审计总数为 2')
      t.eq(many.ready, 1, '批量审计 1 个就绪')
      t.eq(many.notReady, 1, '批量审计 1 个未就绪')
      t.eq(many.allReady, false, '存在 legacy 时 allReady=false')
      t.eq(auditManyV1Retirement([v2Dir, freshDir]).allReady, true, '全部 V2/空目录时 allReady=true')
      /* 只读：不新增文件 */
      const before = fs.readdirSync(v2Dir, { recursive: true }).length
      auditWorkspaceV1Retirement(v2Dir)
      t.eq(fs.readdirSync(v2Dir, { recursive: true }).length, before, '审计不修改工作区')
    } finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) }
  },
}
