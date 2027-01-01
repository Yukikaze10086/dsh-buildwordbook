// r145：控制面会话状态（CWD/组/任务书指纹/勾选）· CWD 变动自动释放绑定 · 跨会话隔离。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openPluginDb, closePluginDb, ensureWorkspace, syncSessionState, setSessionGroup, saveSessionChecked, loadSessionChecked, saveSessionTaskbook, getSessionState, findTaskbookSessions } from '../../src/infrastructure/plugin-db/index.mjs'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { bindSession, listBindings } from '../../src/application/workspace/index.mjs'

export const suite = {
  name: 'r145/会话状态控制面 DB（CWD 变动释放绑定 · 任务书指纹 · 勾选跨会话隔离）',
  layer: 'panel',
  kind: 'new',
  batch: 'R145',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-session-state-'))
    try {
      const dataDir = path.join(tmp, '插件数据')
      const cwdA = path.join(tmp, '工作区A')
      const cwdB = path.join(tmp, '工作区B')
      fs.mkdirSync(dataDir, { recursive: true })
      fs.mkdirSync(cwdA, { recursive: true }); fs.mkdirSync(cwdB, { recursive: true })
      const db = openPluginDb({ dataDir, roots: [cwdA, cwdB] })
      const wsA = ensureWorkspace(db, { rootPath: cwdA })
      const wsB = ensureWorkspace(db, { rootPath: cwdB })
      const first = syncSessionState(db, { sessionId: 'session-a', cwd: cwdA, workspaceId: wsA })
      t.eq(first.created, true, '首次记录会话状态')
      t.eq(first.changed, false, '首次不视为 CWD 变动')
      setSessionGroup(db, { sessionId: 'session-a', groupId: '02' })
      saveSessionChecked(db, { sessionId: 'session-a', cwd: cwdA, workspaceId: wsA, checked: ['file:甲.txt', 'url:https://x'] })
      saveSessionTaskbook(db, { sessionId: 'session-a', cwd: cwdA, workspaceId: wsA, taskbookPath: '任务书.md', taskbookSha256: 'abc123', groupId: '02' })
      let state = getSessionState(db, { sessionId: 'session-a' })
      t.eq(state.groupId, '02', 'DB 记录会话组')
      t.eq(state.taskbookSha256, 'abc123', 'DB 记录任务书指纹')
      t.eq(state.checked['file:甲.txt'], true, 'DB 记录会话勾选')
      t.eq(findTaskbookSessions(db, { cwd: cwdA, taskbookSha256: 'abc123' }).length, 1, '可按 CWD+任务书指纹跨会话对比')
      // 另一会话同一工作区：勾选与任务书互不可见
      syncSessionState(db, { sessionId: 'session-b', cwd: cwdA, workspaceId: wsA })
      saveSessionChecked(db, { sessionId: 'session-b', cwd: cwdA, workspaceId: wsA, checked: ['file:乙.txt'] })
      t.eq(loadSessionChecked(db, { sessionId: 'session-a', cwd: cwdA })['file:甲.txt'], true, '会话 A 保留自己的勾选')
      t.eq(loadSessionChecked(db, { sessionId: 'session-b', cwd: cwdA })['file:甲.txt'] ?? false, false, '会话 B 看不到 A 的勾选')
      t.eq(loadSessionChecked(db, { sessionId: 'session-b', cwd: cwdA })['file:乙.txt'], true, '会话 B 只看到自己的勾选')
      // CWD 变动：释放旧组/任务书/勾选
      const moved = syncSessionState(db, { sessionId: 'session-a', cwd: cwdB, workspaceId: wsB })
      t.eq(moved.changed, true, 'CWD 变动被识别')
      t.eq(moved.released.groupId, '02', '释放旧组绑定')
      t.eq(moved.released.taskbookSha256, 'abc123', '释放旧任务书指纹')
      t.eq(moved.released.checkedCount, 2, '释放旧勾选')
      state = getSessionState(db, { sessionId: 'session-a' })
      t.eq(state.cwd, cwdB, '会话状态记录新 CWD')
      t.eq(state.groupId, null, '新 CWD 下组绑定清空')
      t.eq(state.taskbookSha256, null, '新 CWD 下任务书指纹清空')
      t.eq(Object.keys(state.checked).length, 0, '新 CWD 下勾选清空')
      closePluginDb(db)

      // 面板真实路径：同一会话 CWD 变动后 JSON 组绑定自动释放
      ensureWorkspaceV2({ cwd: cwdA, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      ensureWorkspaceV2({ cwd: cwdB, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-cwd-change'
      let currentCwd = cwdA
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd: cwdA } } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd: currentCwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => { const res = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} }); const json = await res.json(); return { body: json, data: json?.result ?? json } }
      bindSession(dataDir, sessionId, '00')
      t.eq(listBindings(dataDir)[sessionId], '00', 'CWD 变动前已有组绑定')
      const stA = await post({ action: 'status' })
      t.eq(stA.body.ok, true, '面板 status 成功')
      t.eq(stA.data.sessionState?.cwd, cwdA, 'status 暴露会话状态与 CWD')
      t.eq(stA.data.sessionState?.groupId, '00', '首次请求把已有 JSON 组绑定同步进控制面 DB')
      currentCwd = cwdB
      const stB = await post({ action: 'status' })
      t.eq(stB.body.ok, true, 'CWD 变动后 status 仍成功')
      t.eq(listBindings(dataDir)[sessionId] ?? null, null, 'CWD 变动后自动释放旧组绑定')
      t.eq(stB.data.sessionState?.cwd, cwdB, '面板状态对齐新 CWD')
      const warns = stB.body.warnings ?? stB.data.warnings ?? []
      t.ok(Array.isArray(warns) && warns.some((w) => w?.code === 'SESSION_WORKSPACE_CHANGED'), '返回 CWD 变动警告')
    } finally {
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}
