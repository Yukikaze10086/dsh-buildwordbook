#!/usr/bin/env node
// V1 兼容层退场审计（2026-12-30）：识别工作区是否仍为 V1 / V2 / 混合布局，给出退场就绪判断。
// 不修改任何文件；只在所有工作区均为 V2（或空）时才建议删除 V1 运行时兼容分支。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function auditWorkspaceV1Retirement(root) {
  const dir = String(root ?? '').trim()
  if (!dir) return { root: dir, status: 'missing', readyForV1Removal: false, reason: 'empty path' }
  if (!fs.existsSync(dir)) return { root: dir, status: 'missing', readyForV1Removal: false, reason: 'workspace path does not exist' }
  const studio = path.join(dir, '大肥鱼工作室')
  const v2Marker = path.join(studio, '.wb', 'layout.json')
  const groupsMarker = path.join(studio, '.wb', 'groups.json')
  const hasV2 = fs.existsSync(v2Marker) || fs.existsSync(groupsMarker)
  const legacyDirs = ['创作台', '工作日志', '设定条目', '成品库'].filter((name) => fs.existsSync(path.join(studio, name)))
  const legacyRepoFlat = fs.existsSync(path.join(dir, '大肥鱼仓库', '投递'))
  const hasLegacy = legacyDirs.length > 0 || legacyRepoFlat
  let layout = null
  if (fs.existsSync(v2Marker)) {
    try { layout = JSON.parse(fs.readFileSync(v2Marker, 'utf8'))?.layout ?? null } catch { layout = 'unreadable' }
  }
  let status = 'v2'
  if (hasV2 && hasLegacy) status = 'mixed'
  else if (hasLegacy) status = 'legacy'
  else if (!hasV2) status = 'uninitialized'
  const readyForV1Removal = status === 'v2' || status === 'uninitialized'
  return {
    root: dir,
    status,
    readyForV1Removal,
    layout,
    hasV2,
    hasLegacy,
    legacyDirs,
    legacyRepoFlat,
    reason: readyForV1Removal
      ? (status === 'v2' ? '已是 V2 工作区；没有检测到 V1 目录' : '尚未初始化的目录；无 V1 数据')
      : (status === 'mixed' ? '检测到 V2 与 V1 目录并存：先完成/核对迁移，不能删 V1' : '仍是 V1 工作区：需要先迁移到 V2 才能退场'),
  }
}

export function auditManyV1Retirement(roots = []) {
  const items = (Array.isArray(roots) ? roots : [roots]).map(auditWorkspaceV1Retirement)
  const ready = items.filter((item) => item.readyForV1Removal).length
  return { items, total: items.length, ready, notReady: items.length - ready, allReady: items.length > 0 ? ready === items.length : false }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const roots = process.argv.slice(2)
  if (roots.length === 0) {
    console.error('用法：node scripts/audit-v1-retirement.mjs <工作区路径> [...]')
    process.exit(2)
  }
  const report = auditManyV1Retirement(roots)
  console.log(JSON.stringify(report, null, 2))
  process.exit(report.allReady ? 0 : 1)
}
