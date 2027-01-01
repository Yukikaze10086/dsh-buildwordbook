// 全面 conformance 夹具：显式 V2 工作区 + 生产约束配置（strictTickets / twoPhase enforce）。
// 所有写操作只发生在隔离临时目录；不触碰真实工作区或宿主 profile。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const FEATURES_ALL = Object.freeze({
  read: true, search: true, write: true, delete: true, append: true,
  export: true, mindmap: true, graph: true, evolution: true, validate: true,
})

const REPO_DIR = '大肥鱼仓库'
const STUDIO_DIR = '大肥鱼工作室'

/** 显式 V2 临时工作区：ensureWorkspaceV2 + 隔离 dataDir + 夹具种子。 */
export async function makeV2Workspace({ name = 'ws', features = FEATURES_ALL, inbox = [], settings = [], bind = '00', extraFiles = [] } = {}) {
  const { ensureWorkspaceV2 } = await load('src/infrastructure/fs/index.mjs')
  const { closeAllStores } = await load('src/infrastructure/sqlite/index.mjs')
  const { contextForExec, bindSession } = await load('src/application/workspace/index.mjs')
  const { commitEntry } = await load('src/application/entries/index.mjs')

  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-conf-' + name + '-'))
  const cwd = path.join(base, '会话工作区')
  const dataDir = path.join(base, '插件数据')
  fs.mkdirSync(cwd, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })
  ensureWorkspaceV2({ cwd, repoDir: REPO_DIR, studioDir: STUDIO_DIR, now: () => '2026-01-01T00:00:00.000Z' })

  const featuresFile = path.join(cwd, STUDIO_DIR, '.wb', 'features.json')
  fs.writeFileSync(featuresFile, JSON.stringify(features, null, 2) + '\n', 'utf8')

  for (const item of inbox) {
    const rel = typeof item === 'string' ? item : item.path
    const text = typeof item === 'string' ? '' : item.text
    const abs = path.join(cwd, REPO_DIR, '未分组', '投递', rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, text, 'utf8')
  }
  for (const item of extraFiles) {
    const abs = path.join(cwd, item.path)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, item.text, 'utf8')
  }

  const sessionId = 'session-conf-' + name
  if (bind) bindSession(dataDir, sessionId, String(bind))
  const config = { repoDir: REPO_DIR, studioDir: STUDIO_DIR, dataDir, twoPhase: 'enforce', strictTickets: true, layout: 'v2' }

  const seeds = []
  if (settings.length > 0) {
    const exec = { agent: { session: { header: { id: sessionId, cwd } } } }
    for (const seed of settings) {
      const context = contextForExec(exec, config, { mode: 'rw' })
      const result = commitEntry(context, {
        action: 'create',
        target: { category: seed.category, name: seed.name, subPath: seed.subPath ?? [] },
        markdown: seed.text,
        reason: seed.reason ?? 'conformance 夹具种子条目',
        actor: { actor: 'user', sessionId, origin: 'fixture' },
      })
      if (result && result.ok === false) throw new Error('夹具种子条目失败：' + JSON.stringify(result))
      seeds.push({ name: seed.name, sid: result?.sid ?? null, displayId: result?.displayId ?? null, file: result?.file ?? null })
    }
  }

  const sessions = {
    async get(id) {
      return id === sessionId ? { id: sessionId, header: { id: sessionId, cwd } } : null
    },
    list() {
      return [{ header: { id: sessionId, cwd }, id: sessionId, cwd }]
    },
  }

  const cleanup = () => {
    try { closeAllStores() } catch { /* 已关闭 */ }
    try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* Windows 锁文件时留系统临时目录清理 */ }
  }

  return {
    base, cwd, dataDir, sessionId, sessions, config, featuresFile, seeds,
    groupRoot: path.join(cwd, STUDIO_DIR, '未分组'),
    cleanup,
  }
}

/** 生产约束启动：withConnection 让面板路由真实注册；bootPlugin 默认兼容档会被显式配置覆盖。 */
export async function bootV2Plugin(ws, { withConnection = true, agents = null, agentPresets = null, subagents = null, config = {} } = {}) {
  const { bootPlugin } = await load('test/support/plugin.mjs')
  return bootPlugin({
    dataDir: ws.dataDir,
    withConnection,
    sessions: ws.sessions,
    agents,
    agentPresets,
    subagents,
    config: { layout: 'v2', twoPhase: 'enforce', strictTickets: true, ...config },
  })
}

/** 工具调用（黑盒入口 plugin.call）。 */
export function callTool(plugin, ws, tool, args = {}) {
  return plugin.call(tool, args, { cwd: ws.cwd, sessionId: ws.sessionId })
}

/** 面板动作（黑盒入口 handlePanelRequest）；所有动作走 POST，等价于面板路由收到请求。 */
export async function callPanel(ws, action, body = {}, { services = null, agents = null } = {}) {
  const { handlePanelRequest } = await load('src/interface/panel/index.mjs')
  const merged = { sessionId: ws.sessionId, action, ...(body ?? {}) }
  const result = await handlePanelRequest({
    method: 'POST',
    body: merged,
    request: null,
    config: ws.config,
    sessions: ws.sessions,
    agents: agents ?? ws.agents ?? null,
    services: services ?? ws.services ?? null,
    hostBoundSessionId: null,
  })
  return result
}

/** 读取工作区文件是否存在（只用于断言状态/危险副作用未发生）。 */
export function existsIn(ws, rel) {
  return fs.existsSync(path.join(ws.cwd, rel))
}

export function readIn(ws, rel) {
  return fs.readFileSync(path.join(ws.cwd, rel), 'utf8')
}

export function listIn(ws, rel) {
  const abs = path.join(ws.cwd, rel)
  if (!fs.existsSync(abs)) return []
  return fs.readdirSync(abs).sort()
}
/** 结构化观测投影：只保留显式列出的字段。 */
export function pick(source, keys = []) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = source[key]
  }
  return out
}

export function warningCodes(list) {
  return (Array.isArray(list) ? list : []).map((item) => (item && typeof item === 'object' ? item.code : null)).filter(Boolean)
}

export function receiptView(receipt, dataKeys = []) {
  const out = {}
  if (!receipt || typeof receipt !== 'object') return receipt
  out.ok = receipt.ok
  if (receipt.code) out.code = receipt.code
  if (receipt.action) out.action = receipt.action
  if (Array.isArray(receipt.warnings)) out.warnings = warningCodes(receipt.warnings)
  if (dataKeys.length) out.data = pick(receipt.data ?? {}, dataKeys)
  return out
}

export function panelView(response, dataKeys = [], resultKeys = []) {
  const body = response?.body ?? {}
  const out = { status: response?.status, ok: body.ok }
  if (body.action) out.action = body.action
  if (body.code) out.code = body.code
  if (typeof body.message === 'string' && body.message) out.message = body.message
  if (Array.isArray(body.warnings)) out.warnings = warningCodes(body.warnings)
  if (dataKeys.length) out.data = pick(body.data ?? {}, dataKeys)
  if (resultKeys.length) out.result = pick(body.result ?? {}, resultKeys)
  return out
}

/** 领票助手（黑盒：wb_ticket claim）；返回 ticketId 供后续写工具使用。 */
export async function claimTicket(ctx, plugin, ws, target) {
  const receipt = await ctx.tool(plugin, ws, 'wb_ticket', { action: 'claim', targets: [target] })
  const granted = receipt?.data?.granted?.[0] ?? null
  if (!receipt?.ok || !granted?.ticketId) {
    throw new Error('领票失败：' + JSON.stringify({ ok: receipt?.ok, code: receipt?.code, granted }))
  }
  return { receipt, ticketId: granted.ticketId, file: granted.file, granted }
}
