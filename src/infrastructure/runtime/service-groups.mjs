// 会话服务组（2026-12-22）：运行时服务映射，不是 groups 表里的内容组。
//
// 记录根会话、cwd、服务的内容组、创建的子代理会话、最近活动时间与权限边界。
// 它只负责让同一会话树里的专家/helper 找到父会话的工作区与内容组，并在
// 任务结束/24h 无互动后释放映射；不删除内容组、文件或条目。
import fs from 'node:fs'
import path from 'node:path'

export const SERVICE_GROUPS_FILE = 'service-groups.json'
export const SERVICE_GROUP_TTL_MS = 24 * 60 * 60 * 1000

function nowMs(now) {
  if (typeof now === 'number' && Number.isFinite(now)) return now
  if (typeof now === 'function') {
    const value = now()
    return typeof value === 'number' ? value : Date.parse(value) || Date.now()
  }
  return Date.now()
}

function fileOf(dataDir) {
  return path.join(dataDir, SERVICE_GROUPS_FILE)
}

function readStore(dataDir) {
  const file = fileOf(dataDir)
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && raw.groups && typeof raw.groups === 'object') return raw
  } catch {
    /* 首次使用或坏文件：重新建立 */
  }
  return { version: 1, groups: {} }
}

function writeStore(dataDir, store) {
  fs.mkdirSync(dataDir, { recursive: true })
  const file = fileOf(dataDir)
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

function findService(store, sessionId) {
  const id = String(sessionId ?? '')
  if (!id) return null
  for (const group of Object.values(store.groups)) {
    if (group.rootSessionId === id) return group
    if (group.members && Object.prototype.hasOwnProperty.call(group.members, id)) return group
  }
  return null
}

function cleanContentGroups(value) {
  if (Array.isArray(value)) return [...new Set(value.map((item) => String(item ?? '').trim()).filter(Boolean))]
  const one = String(value ?? '').trim()
  return one ? [one] : []
}

function ensureMember(group, sessionId, meta = {}, at = Date.now()) {
  if (!group.members || typeof group.members !== 'object') group.members = {}
  const id = String(sessionId ?? '')
  if (!id) return
  const previous = group.members[id] ?? {}
  group.members[id] = {
    ...previous,
    ...meta,
    sessionId: id,
    joinedAt: previous.joinedAt ?? new Date(at).toISOString(),
    lastActiveAt: new Date(at).toISOString(),
  }
}

/** 为活跃会话建立/刷新服务组；子会话自动挂到父会话的服务组。 */
export function ensureServiceGroup({
  dataDir,
  cwd = null,
  sessionId,
  parentSession = null,
  contentGroup = null,
  role = null,
  name = null,
  now = Date.now(),
} = {}) {
  if (!dataDir || !sessionId) return null
  const at = nowMs(now)
  const store = readStore(dataDir)
  const id = String(sessionId)
  const parentId = parentSession ? String(parentSession) : null
  let group = findService(store, id)
  if (!group && parentId) {
    const parentGroup = findService(store, parentId)
    if (parentGroup) {
      group = parentGroup
    } else {
      // 父会话尚未建服务组：以父会话为根建立，再把当前子会话挂进去。
      group = {
        serviceId: `svc:${parentId}`,
        rootSessionId: parentId,
        cwd: cwd ?? null,
        contentGroupIds: [],
        members: {},
        createdAt: new Date(at).toISOString(),
        lastActiveAt: new Date(at).toISOString(),
        softReleasedAt: null,
        releasedAt: null,
      }
      store.groups[parentId] = group
      ensureMember(group, parentId, { role: null, name: null, parentSession: null }, at)
    }
  }
  if (!group) {
    group = {
      serviceId: `svc:${id}`,
      rootSessionId: id,
      cwd: cwd ?? null,
      contentGroupIds: [],
      members: {},
      createdAt: new Date(at).toISOString(),
      lastActiveAt: new Date(at).toISOString(),
      softReleasedAt: null,
      releasedAt: null,
    }
    store.groups[id] = group
  }
  if (cwd && !group.cwd) group.cwd = String(cwd)
  if (contentGroup) group.contentGroupIds = cleanContentGroups([...(group.contentGroupIds ?? []), contentGroup])
  group.softReleasedAt = null
  group.lastActiveAt = new Date(at).toISOString()
  ensureMember(group, id, { role, name, parentSession: parentId }, at)
  writeStore(dataDir, store)
  return group
}

/** 子代理加入/刷新父会话服务组（Host 启动子代理时调用）。 */
export function registerServiceMember({ dataDir, rootSessionId, childSessionId, role = null, name = null, now = Date.now() } = {}) {
  if (!dataDir || !rootSessionId || !childSessionId) return null
  const at = nowMs(now)
  const store = readStore(dataDir)
  const group = store.groups[String(rootSessionId)] ?? findService(store, rootSessionId)
  if (!group) return null
  ensureMember(group, childSessionId, { role, name, parentSession: group.rootSessionId }, at)
  group.lastActiveAt = new Date(at).toISOString()
  group.softReleasedAt = null
  writeStore(dataDir, store)
  return group
}

/** 通过父会话/子会话/根会话查找服务组；顺便刷新活跃时间。 */
export function touchServiceGroup({ dataDir, sessionId, parentSession = null, contentGroup = null, now = Date.now() } = {}) {
  if (!dataDir || !sessionId) return null
  const at = nowMs(now)
  const store = readStore(dataDir)
  let group = findService(store, sessionId)
  if (!group && parentSession) group = findService(store, parentSession)
  if (!group) return null
  if (contentGroup) group.contentGroupIds = cleanContentGroups([...(group.contentGroupIds ?? []), contentGroup])
  group.lastActiveAt = new Date(at).toISOString()
  group.softReleasedAt = null
  ensureMember(group, sessionId, { parentSession: parentSession ? String(parentSession) : null }, at)
  writeStore(dataDir, store)
  return group
}

export function serviceGroupOf(dataDir, sessionId) {
  if (!dataDir || !sessionId) return null
  return findService(readStore(dataDir), sessionId)
}

export function listServiceGroups(dataDir) {
  if (!dataDir) return []
  return Object.values(readStore(dataDir).groups)
}

/**
 * 任务完成后的软释放：只标记，不删除映射；有活跃成员/近期活动时由 touch 清除标记。
 * 真正移除由 sweepServiceGroups 在 TTL 到期后执行。
 */
export function softReleaseServiceGroup({ dataDir, sessionId, now = Date.now(), reason = 'task-complete' } = {}) {
  if (!dataDir || !sessionId) return null
  const at = nowMs(now)
  const store = readStore(dataDir)
  const group = findService(store, sessionId)
  if (!group) return null
  group.softReleasedAt = new Date(at).toISOString()
  group.softReleaseReason = String(reason ?? '')
  group.lastActiveAt = new Date(at).toISOString()
  writeStore(dataDir, store)
  return group
}

/** 24h 无互动的服务组释放映射（不删除内容组/文件/条目）。 */
export function sweepServiceGroups({ dataDir, now = Date.now(), ttlMs = SERVICE_GROUP_TTL_MS } = {}) {
  if (!dataDir) return []
  const at = nowMs(now)
  const store = readStore(dataDir)
  const released = []
  for (const [key, group] of Object.entries(store.groups)) {
    const last = Date.parse(group.lastActiveAt ?? group.createdAt ?? '') || 0
    if (at - last < ttlMs) continue
    released.push({ ...group })
    delete store.groups[key]
  }
  if (released.length > 0) writeStore(dataDir, store)
  return released
}

export function releaseServiceGroup({ dataDir, sessionId, now = Date.now(), reason = 'manual' } = {}) {
  if (!dataDir || !sessionId) return null
  const store = readStore(dataDir)
  const group = findService(store, sessionId)
  if (!group) return null
  delete store.groups[group.rootSessionId]
  writeStore(dataDir, store)
  return { ...group, releasedAt: new Date(nowMs(now)).toISOString(), releaseReason: String(reason ?? '') }
}
