// D1：面板只认宿主会话服务确认的身份/工作区；伪造 session/cwd 的读、写、删除、委托、bind 被拒；locate/bind/delegate 自限。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace, docText } from '../support/workspace.mjs'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/D1 面板可信身份',
  layer: 'panel',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const ws = await makeWorkspace({ name: 'd1-a' })
    const ws2 = await makeWorkspace({ name: 'd1-b' })
    try {
      const { handlePanelRequest } = await load('src/interface/panel/index.mjs')
      const { bindSession, listBindings } = await load('src/application/workspace/index.mjs')
      const { recordDelegation } = await load('src/application/experts/delegation.mjs')
      const { delegateCancel } = await load('src/infrastructure/host/delegate.mjs')
      const config = { ...ws.config, packageDir: ROOT, version: '2.2.1', title: '世界观设定书' }
      const sessions = ws.sessions
      const panel = (body, method = 'POST', extra = {}) => handlePanelRequest({ method, body, config, sessions, ...extra })
      const ok = await panel({ action: 'status', sessionId: ws.sessionId, cwd: ws.cwd })
      t.eq(ok.body.ok, true, 'D1：正常可信会话 status 可用')
      const created = await panel({ action: 'write', mode: 'create', target: { category: 'species', name: 'D1条目' }, markdown: docText({ title: 'D1条目', detail: 'D1 身份夹具。' }), reason: 'D1 夹具', sessionId: ws.sessionId, cwd: ws.cwd })
      t.eq(created.body.ok, true, 'D1：正常可信会话可写')
      const sid = created.body.data?.sid
      t.ok(Boolean(sid), 'D1：写入返回 sid')

      const forged = [
        ['read', { action: 'read', sid }],
        ['write', { action: 'write', mode: 'create', target: { category: 'species', name: '不应写入D1' }, markdown: docText({ title: '不应写入D1' }), reason: '伪造' }],
        ['delete', { action: 'delete', sid, baseRev: 1, reason: '伪造' }],
        ['delegate', { action: 'delegate', runId: 'forged-run', mode: 'full' }],
        ['bind', { action: 'groups', bind: '01' }],
      ]
      for (const [label, payload] of forged) {
        const res = await panel({ sessionId: 'ghost-session', cwd: ws.cwd, ...payload })
        t.eq(res.body.ok, false, `D1：伪造 session 的 ${label} 被拒`)
        t.eq(res.body.code, 'WORKSPACE_UNRESOLVED', `D1：伪造 session 的 ${label} 返回 WORKSPACE_UNRESOLVED`)
      }
      const noSession = await panel({ action: 'status', cwd: ws.cwd })
      t.eq(noSession.body.ok, false, 'D1：只有 cwd 没有会话的请求被拒')
      t.eq(noSession.body.code, 'WORKSPACE_UNRESOLVED', 'D1：无会话请求返回 WORKSPACE_UNRESOLVED')

      // 伪造的写/删没有落到盘上
      const after = await panel({ action: 'list', sessionId: ws.sessionId, cwd: ws.cwd })
      const rows = after.body.data?.rows ?? after.body.result?.rows ?? []
      t.eq(rows.some((row) => row.name === 'D1条目'), true, 'D1：伪造删除后原条目仍在')
      t.eq(rows.some((row) => row.name === '不应写入D1'), false, 'D1：伪造写入没有产生条目')

      // 合法会话 + 伪造 cwd/cwdExplicit：cwd 被忽略，工作区仍取可信会话
      const spoofCwd = await panel({ action: 'status', sessionId: ws.sessionId, cwd: ws2.cwd, cwdExplicit: true })
      t.eq(spoofCwd.body.ok, true, 'D1：合法会话 + 伪造 cwd 仍按可信会话处理')
      t.eq(spoofCwd.body.workspace, ws.cwd, 'D1：工作区来自可信会话而非 body.cwd')
      t.eq(spoofCwd.body.workspaceSource ?? spoofCwd.body.data?.workspaceSource, 'session', 'D1：workspaceSource 只能是 session')

      // locate 只返回自身绑定，不泄露全量 bindings
      bindSession(ws.dataDir, ws.sessionId, '00')
      bindSession(ws.dataDir, 'other-session', '01')
      const loc = await panel({ action: 'locate', sessionId: ws.sessionId, cwd: ws.cwd }, 'GET')
      const locData = loc.body.data ?? loc.body.result ?? {}
      t.eq(locData.bindings && Object.prototype.hasOwnProperty.call(locData.bindings, ws.sessionId), true, 'D1：locate 返回自己的绑定')
      t.eq(locData.bindings && Object.prototype.hasOwnProperty.call(locData.bindings, 'other-session'), false, 'D1：locate 不返回他人绑定')

      // bind 只改自己，不改他人
      const otherBefore = listBindings(ws.dataDir)['other-session']
      const made = await panel({ action: 'groups', create: 'D1第二卷', sessionId: ws.sessionId, cwd: ws.cwd })
      const gid = made.body.data?.created?.gid
      t.ok(Boolean(gid), 'D1：可信会话可建组')
      const bound = await panel({ action: 'groups', bind: gid, sessionId: ws.sessionId, cwd: ws.cwd })
      t.eq(bound.body.ok, true, 'D1：可信会话可绑定自己的组')
      const bindings = listBindings(ws.dataDir)
      t.eq(bindings[ws.sessionId], gid, 'D1：只改调用方自己的绑定')
      t.eq(bindings['other-session'], otherBefore, 'D1：他人绑定保持不变')
      const forgedBind = await panel({ action: 'groups', bind: '00', sessionId: 'ghost-session', cwd: ws.cwd })
      t.eq(forgedBind.body.ok, false, 'D1：伪造会话不能改绑')

      // delegateCancel 仅能取消自己会话的委托（runId 不是跨会话授权）
      recordDelegation(ws.dataDir, { runId: 'run-d1-victim', sessionId: 'victim-session', status: 'sent', createdAt: new Date().toISOString() })
      const attackerCancel = delegateCancel({ context: { sessionId: 'attacker-session', cwd: ws.cwd }, body: { runId: 'run-d1-victim', sessionId: 'victim-session' }, config: { ...config, dataDir: ws.dataDir } })
      t.eq(attackerCancel.canceled, false, 'D1：他人不能按 runId 取消本会话的委托')
      const ownerCancel = delegateCancel({ context: { sessionId: 'victim-session', cwd: ws.cwd }, body: { runId: 'run-d1-victim' }, config: { ...config, dataDir: ws.dataDir } })
      t.eq(ownerCancel.canceled, true, 'D1：委托所属会话可取消自己的委托')
    } finally {
      ws.cleanup(); ws2.cleanup()
    }
  },
}
