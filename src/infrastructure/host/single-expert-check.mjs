// Host 单专家 turn/end 二次检查（2026-12-30）。
//
// 工具 finalize 仍是主门；这里只做 Host 侧收尾核对：curator 必须产出本轮
// `整理结果-<runId>.json`（finalized=true），optimizer 必须产出本轮
// `优化工作簿-<runId>.json`（finalized.digest 为字符串）。
// 找不到或不是本轮产出的，只记录 host-monitor.jsonl / history，不伪造报告、不修改任何文件。
import fs from 'node:fs'
import path from 'node:path'

const HANDOFF_DIR = '交接'
const ROLE_PREFIX = { curator: '整理结果-', optimizer: '优化工作簿-' }

function collectHandoffFiles(root, prefix) {
  const out = []
  const seen = new Set()
  const walk = (dir, depth) => {
    if (depth < 0) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (!entry || entry.isSymbolicLink?.()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === HANDOFF_DIR) {
          try {
            for (const name of fs.readdirSync(full)) {
              if (!name.startsWith(prefix) || !name.endsWith('.json')) continue
              const file = path.join(full, name)
              if (seen.has(file)) continue
              seen.add(file)
              try { out.push({ file, mtimeMs: fs.statSync(file).mtimeMs }) } catch { /* skip */ }
            }
          } catch { /* skip */ }
        } else {
          walk(full, depth - 1)
        }
      }
    }
  }
  walk(root, 4)
  return out
}

function isFinalized(role, data) {
  if (!data || typeof data !== 'object') return false
  if (role === 'curator') return data.finalized === true && typeof data.finalizeDigest === 'string' && data.finalizeDigest.length > 0
  if (role === 'optimizer') return Boolean(data.finalized && typeof data.finalized === 'object' && typeof data.finalized.digest === 'string' && data.finalized.digest.length > 0)
  return false
}

/**
 * @param {{ cwd?: string|null, role?: string|null, since?: string|number|null, studioDir?: string, now?: string }} options
 */
export function checkSingleExpertFinalize({ cwd = null, role = null, since = null, studioDir = '大肥鱼工作室', now = new Date().toISOString() } = {}) {
  const prefix = ROLE_PREFIX[role]
  if (!prefix) return null
  const checkedAt = now
  if (!cwd) return { ok: false, role, reason: 'cwd-unavailable', file: null, checkedAt }
  const root = path.join(cwd, studioDir)
  if (!fs.existsSync(root)) return { ok: false, role, reason: 'studio-missing', file: null, checkedAt }
  const files = collectHandoffFiles(root, prefix).sort((a, b) => b.mtimeMs - a.mtimeMs)
  if (files.length === 0) return { ok: false, role, reason: 'finalize-missing', file: null, checkedAt }
  const sinceMs = since == null ? 0 : (typeof since === 'number' ? since : Date.parse(since))
  const latest = files[0]
  let data = null
  try { data = JSON.parse(fs.readFileSync(latest.file, 'utf8')) } catch { data = null }
  if (!data) return { ok: false, role, reason: 'finalize-unreadable', file: latest.file, checkedAt }
  if (!isFinalized(role, data)) return { ok: false, role, reason: 'finalize-incomplete', file: latest.file, checkedAt }
  if (Number.isFinite(sinceMs) && sinceMs > 0 && latest.mtimeMs + 1000 < sinceMs) {
    return { ok: false, role, reason: 'finalize-not-this-turn', file: latest.file, checkedAt }
  }
  return { ok: true, role, reason: 'finalized', file: latest.file, digest: role === 'curator' ? data.finalizeDigest : data.finalized.digest, checkedAt }
}
