// r151：DSH 0.4 面板会话边界（Host 绑定优先 / 严格 id / 不信任请求头 / workingDirectory 投影 / 远程执行主机拒绝）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r151/DSH 0.4 会话边界（owner 选择器 · Host 绑定 · workingDirectory · 远程拒绝）',
  layer: 'panel', kind: 'new', batch: 'R151',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-dsh04-host-'))
    try {
      const cwdA = path.join(tmp, '工作区A'); const cwdB = path.join(tmp, '工作区B'); const cwdMoved = path.join(tmp, '工作区Moved')
      for (const cwd of [cwdA, cwdB, cwdMoved]) ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const dataDir = path.join(tmp, '插件数据'); fs.mkdirSync(dataDir, { recursive: true })
      const config = { dataDir, layout: 'v2', repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', packageDir: ROOT, version: '2.2.1', title: '世界观设定书' }
      const sessA = { id: 'sess-A', header: { id: 'sess-A', cwd: cwdA } }
      const sessB = { id: 'sess-B', header: { id: 'sess-B', cwd: cwdB } }
      const sessions = { get(id) { return id === 'sess-A' ? sessA : (id === 'sess-B' ? sessB : null) }, list() { return [sessA, sessB] } }
      const { handlePanelRequest } = await load('src/interface/panel/index.mjs')
      const call = (extra = {}) => handlePanelRequest({ method: 'POST', config, sessions, ...extra })
      const byBody = await call({ body: { action: 'status', sessionId: 'sess-B' } })
      t.eq(byBody.body.ok, true, 'owner 选择器：合法存活会话 B 可解析')
      t.eq(byBody.body.data.workspace, cwdB, '按选择器使用 B 的工作区')
      t.eq(byBody.body.data.workspaceSource, 'session', '来源仍是 session（不是客户端 cwd）')
      const byHost = await call({ body: { action: 'status', sessionId: 'sess-B' }, hostBoundSessionId: 'sess-A' })
      t.eq(byHost.body.data.workspace, cwdA, 'Host 适配器绑定会话优先于 body.sessionId')
      t.eq(byHost.body.data.sessionId, 'sess-A', '回执身份取 Host 绑定值')
      const headerOnly = await call({ body: { action: 'status' }, request: { headers: { 'x-dsh-session': 'sess-B' }, sessionId: 'sess-B' } })
      t.eq(headerOnly.body.ok, false, '不信任 request 上的 sessionId/伪造请求头')
      t.eq(headerOnly.body.code, 'WORKSPACE_UNRESOLVED', '仅伪造头/请求属性时拒绝')
      const missingId = await call({ body: { action: 'status', sessionId: 'sess-A' }, sessions: { async get() { return { header: { cwd: cwdA } } } } })
      t.eq(missingId.body.ok, false, '会话对象缺少 header.id 时拒绝')
      t.eq(missingId.body.code, 'WORKSPACE_UNRESOLVED', '严格 id 校验失败返回 WORKSPACE_UNRESOLVED')
      const workingDirectory = { get(session) { return session.id === 'sess-A' ? cwdMoved : null }, host() { return undefined } }
      const moved = await call({ body: { action: 'status', sessionId: 'sess-A' }, services: { workingDirectory } })
      t.eq(moved.body.data.workspace, cwdMoved, '0.4 workingDirectory 投影优先于 header.cwd')
      t.eq(moved.body.data.workspaceSource, 'session', '投影会话仍标 session')
      const remote = await call({ body: { action: 'status', sessionId: 'sess-A' }, services: { workingDirectory: { get() { return cwdMoved }, host() { return { id: 'remote-2' } } } } })
      t.eq(remote.body.ok, false, '远程执行主机会话被拒绝')
      t.eq(remote.body.code, 'WORKSPACE_UNRESOLVED', '远程会话返回 WORKSPACE_UNRESOLVED')
      t.eq(remote.body.data.remoteHost, 'remote-2', '诊断记录 remoteHost')
      const fallback = await call({ body: { action: 'status', sessionId: 'sess-A' } })
      t.eq(fallback.body.ok, true, '无 workingDirectory 服务时回退 header.cwd')
      t.eq(fallback.body.data.workspace, cwdA, '回退使用 header.cwd（0.3/测试兼容）')
    } finally { try { closeAllStores() } catch {} fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) }
  },
}
