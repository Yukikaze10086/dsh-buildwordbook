// 「清单条目 → 来源清单 sources[]」的唯一映射规则（2026-12-02）。
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { SOURCE_ROLES } from '../../domain/sources/index.mjs'

export const VALID_ROLES = Object.freeze(Object.values(SOURCE_ROLES))

const VALID_ROLE_SET = new Set(VALID_ROLES)

export function sourceKeyOf(cwd, item, port = null) {
  if (!port) throw new Error('sourceKeyOf 需要文件端口（context.ports.fs）。')
  const raw = String(item?.url ?? item?.relPath ?? item?.path ?? '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return `url:${raw.toLowerCase()}`
  const abs = port.isAbsolute(raw) ? raw : port.resolve(String(cwd ?? ''), raw)
  return `file:${abs.replace(/\\/g, '/').toLowerCase()}`
}

export function roleOf(entry, roles = {}) {
  const chosen = roles?.[entry?.id]
  if (VALID_ROLE_SET.has(chosen)) return { role: chosen, coerced: false, original: chosen }
  const own = entry?.role
  if (VALID_ROLE_SET.has(own)) return { role: own, coerced: false, original: own }
  return { role: 'user-material', coerced: true, original: own ?? null }
}

export function sourcesFromEntries(entries, { roles = {}, groupId = null } = {}) {
  return (Array.isArray(entries) ? entries : []).map((entry) => {
    const { role } = roleOf(entry, roles)
    return {
      path: entry.relPath ?? entry.path ?? entry.url,

      role,
      confirmed: true,
      group: entry.gid ?? groupId,
      kind: entry.kind,
      fingerprint: entry.fingerprint ?? null,
      label: entry.label,
      url: entry.url ?? null,
    }
  })
}

export function coercedRoleEntries(entries, roles = {}) {
  return (Array.isArray(entries) ? entries : [])
    .map((entry) => ({ entry, info: roleOf(entry, roles) }))
    .filter((item) => item.info.coerced)
    .map(({ entry, info }) => ({
      id: entry.id ?? null,
      label: entry.label ?? entry.relPath ?? entry.path ?? null,
      original: info.original,
      role: info.role,
    }))
}
