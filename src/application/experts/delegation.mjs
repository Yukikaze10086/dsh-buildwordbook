// 面板委托与发言台账（2026-12-15）。
//
// 为什么落在 dataDir 而不是工作区：
//   · 委托/发言记录是“授权与审计”的一部分，工作区是 workspace-write，agent 能改；
//     放进工作区等于让 agent 改授权记录。规则与写票/钥匙一致（见 AGENTS §2.3）。
//
// 本版只做“发送一次 + 取消/查询”的最小状态，不做自动接力（留给后续版本）。

import { portOf } from '../../ports/index.mjs'

const fsPort = portOf('fs')
const hashPort = portOf('hash')

const DELEGATIONS_FILE = 'delegations.json'
const UTTERANCES_FILE = 'utterances.jsonl'
const TRUSTED_HANDOFFS_FILE = 'trusted-handoffsPort.json'
const MAX_DELEGATIONS = 100
const MAX_UTTERANCE_LINES = 200
const trustedHandoffMemory = new Map()

export function delegationPaths(dataDir) {
  if (!dataDir || typeof dataDir !== 'string') return null
  return {
    delegations: fsPort.join(dataDir, DELEGATIONS_FILE),
    utterances: fsPort.join(dataDir, UTTERANCES_FILE),
  }
}

export function newRunId() {
  return `run-${Date.now().toString(36)}-${hashPort.randomUUID().slice(0, 8)}`
}

function readJsonArray(file) {
  try {
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function atomicWrite(file, text) {
  fsPort.mkdirSync(fsPort.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fsPort.writeFileSync(tmp, text, 'utf8')
  fsPort.renameSync(tmp, file)
}

function readDelegations(dataDir) {
  const paths = delegationPaths(dataDir)
  if (!paths) return []
  return readJsonArray(paths.delegations)
}

function writeDelegations(dataDir, list) {
  const paths = delegationPaths(dataDir)
  if (!paths) return
  const capped = list.slice(-MAX_DELEGATIONS)
  atomicWrite(paths.delegations, `${JSON.stringify(capped, null, 2)}\n`)
}

/**
 * 按 requestId 找已处理的委托（HTTP 重试/双击去重）。
 * @param {string} dataDir 插件数据目录
 * @param {string} requestId 客户端生成的幂等键
 * @returns {object|null}
 */
export function findDelegationByRequestId(dataDir, requestId, sessionId = null) {
  const key = String(requestId ?? '').trim()
  if (!key) return null
  const list = readDelegations(dataDir)
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i]
    if (String(row?.requestId ?? '') !== key) continue
    if (sessionId && String(row?.sessionId ?? '') !== String(sessionId)) continue
    return row
  }
  return null
}

/**
 * 当前会话最近一次委托（面板刷新后用来显示“上次委托”状态）。
 * @param {string} dataDir
 * @param {string|null} sessionId
 * @returns {object|null}
 */
export function latestDelegation(dataDir, sessionId = null) {
  const list = readDelegations(dataDir)
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i]
    if (!row) continue
    if (sessionId && String(row.sessionId ?? '') !== String(sessionId)) continue
    return row
  }
  return null
}

/**
 * 记一条“已发言”的委托。
 * @param {string} dataDir
 * @param {object} record
 * @returns {object} 存下来的记录
 */
export function recordDelegation(dataDir, record) {
  const list = readDelegations(dataDir)
  list.push(record)
  writeDelegations(dataDir, list)
  return record
}

/** 按 runId 替换/写入委托记录（用于 pending→sent/failed 的状态推进）。 */
export function replaceDelegation(dataDir, record) {
  const list = readDelegations(dataDir)
  const index = list.findIndex((item) => String(item?.runId ?? '') === String(record?.runId ?? ''))
  if (index >= 0) list[index] = record
  else list.push(record)
  writeDelegations(dataDir, list)
  return record
}

/** 发送前占位失败时移除占位记录，避免把未发出的委托当成已发送。 */
export function removeDelegation(dataDir, runId) {
  const list = readDelegations(dataDir)
  const next = list.filter((item) => String(item?.runId ?? '') !== String(runId ?? ''))
  if (next.length !== list.length) writeDelegations(dataDir, next)
  return next.length !== list.length
}

/**
 * 取消一次未完成的委托（本版没有自动接力，取消只用于标记与 UI 状态；
 * 已经在跑的那一轮仍由用户/宿主停止）。
 * @param {string} dataDir
 * @param {{sessionId?: string|null, runId?: string|null}} options
 * @returns {object|null} 被取消的记录，找不到返回 null
 */
export function cancelDelegation(dataDir, { sessionId = null, runId = null } = {}) {
  // D1：取消委托必须同时属于调用方可信会话；runId 不是跨会话授权。
  if (!sessionId) return null
  const list = readDelegations(dataDir)
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i]
    if (!row) continue
    if (String(row.sessionId ?? '') !== String(sessionId)) continue
    if (runId && String(row.runId ?? '') !== String(runId)) continue
    if (row.status === 'canceled') return row
    row.status = 'canceled'
    row.canceledAt = new Date().toISOString()
    writeDelegations(dataDir, list)
    return row
  }
  return null
}

/**
 * 追加一条发言记录（只追加、定期截断；给审计与“面板说了什么”用）。
 * @param {string} dataDir
 * @param {object} utterance
 */
export function appendUtterance(dataDir, utterance) {
  const paths = delegationPaths(dataDir)
  if (!paths) return
  try {
    fsPort.mkdirSync(dataDir, { recursive: true })
    fsPort.appendFileSync(paths.utterances, `${JSON.stringify(utterance)}\n`, 'utf8')
    const text = fsPort.readFileSync(paths.utterances, 'utf8')
    const lines = text.split('\n').filter(Boolean)
    if (lines.length > MAX_UTTERANCE_LINES) {
      fsPort.writeFileSync(paths.utterances, `${lines.slice(-MAX_UTTERANCE_LINES).join('\n')}\n`, 'utf8')
    }
  } catch {
    /* 台账失败不回滚已经发出的消息；下次状态查询仍能看到委托记录 */
  }
}

/**
 * 读发言台账（测试/诊断用）。
 * @param {string} dataDir
 * @returns {object[]}
 */
export function readUtterances(dataDir) {
  const paths = delegationPaths(dataDir)
  if (!paths) return []
  try {
    return fsPort
      .readFileSync(paths.utterances, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

function readTrustedHandoffs(dataDir) {
  const paths = delegationPaths(dataDir)
  if (!paths) return []
  const file = fsPort.join(dataDir, TRUSTED_HANDOFFS_FILE)
  try {
    const parsed = JSON.parse(fsPort.readFileSync(file, 'utf8'))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeTrustedHandoffs(dataDir, list) {
  const paths = delegationPaths(dataDir)
  if (!paths) return
  const file = fsPort.join(dataDir, TRUSTED_HANDOFFS_FILE)
  atomicWrite(file, `${JSON.stringify(list.slice(-200), null, 2)}\n`)
}

/** Host 控制面记录：只认本轮由 Host 冻结、且未被改写的交接包。 */
export function registerTrustedHandoff(dataDir, { handoffPath, handoffSha256, runId = null, group = null, taskPath = null, ownerSessionId = null, source = 'host' } = {}) {
  if (!dataDir || !handoffPath || !handoffSha256) return null
  const list = readTrustedHandoffs(dataDir)
  const existing = list.find((item) => item?.handoffPath === String(handoffPath).replace(/\\/g, '/').replace(/^\.\//, '') && item?.runId === runId)
  const row = {
    handoffPath: String(handoffPath).replace(/\\/g, '/').replace(/^\.\//, ''),
    handoffSha256: String(handoffSha256),
    runId,
    group: group?.gid ?? group ?? null,
    taskPath: taskPath ?? null,
    ownerSessionId: ownerSessionId ?? null,
    source,
    startedRoles: Array.isArray(existing?.startedRoles) ? [...existing.startedRoles] : [],
    registeredAt: new Date().toISOString(),
  }
  const index = list.findIndex((item) => item?.handoffPath === row.handoffPath && item?.runId === row.runId)
  if (index >= 0) list[index] = row
  else list.push(row)
  writeTrustedHandoffs(dataDir, list)
  return row
}

export function markTrustedHandoffStarted(dataDir, handoffPath, role) {
  if (!dataDir || !handoffPath || !role) return null
  const list = readTrustedHandoffs(dataDir)
  const key = String(handoffPath).replace(/\\/g, '/').replace(/^\.\//, '')
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const row = list[i]
    if (String(row?.handoffPath ?? '') !== key) continue
    const roles = new Set(Array.isArray(row.startedRoles) ? row.startedRoles : [])
    roles.add(String(role))
    row.startedRoles = [...roles]
    writeTrustedHandoffs(dataDir, list)
    return row
  }
  return null
}

export function listTrustedHandoffs(dataDir) {
  return readTrustedHandoffs(dataDir)
}

export function findTrustedHandoff(dataDir, handoffPath) {
  const key = String(handoffPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
  if (!key) return null
  const list = readTrustedHandoffs(dataDir)
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (String(list[i]?.handoffPath ?? '') === key) return list[i]
  }
  return null
}

/** 同进程控制面缓存：Host 写出的交接包在运行期间被改写时，专家工具加载即可发现。 */
export function rememberTrustedHandoff(handoffPath, handoffSha256) {
  const key = fsPort.resolve(String(handoffPath ?? ''))
  if (!key || !handoffSha256) return
  trustedHandoffMemory.set(key, String(handoffSha256))
}

export function checkTrustedHandoffMemory(handoffPath, handoffSha256) {
  const key = fsPort.resolve(String(handoffPath ?? ''))
  if (!trustedHandoffMemory.has(key)) return { known: false, ok: true }
  return { known: true, ok: trustedHandoffMemory.get(key) === String(handoffSha256) }
}
