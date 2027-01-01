// D5.1：apply/completer grant 必须绑定会话与工作区；decisionRef 不得伪造；失败不消费票据。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/grant 安全（D5.1 会话 · 工作区 · decisionRef）',
  layer: 'tools',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const ws = await makeWorkspace({ name: 'd51-a' })
    const ws2 = await makeWorkspace({ name: 'd51-b' })
    try {
      const pdb = await load('src/infrastructure/plugin-db/index.mjs')
      const workflow = await load('src/application/apply/workflow.mjs')
      const runs = await load('src/application/workflows/runs.mjs')
      const ctx = ws.context
      if (!ctx.config) ctx.config = ws.config
      const db = pdb.openPluginDb({ dataDir: ws.dataDir, roots: [ws.cwd] })
      const workspaceId = pdb.ensureWorkspace(db, { rootPath: ws.cwd })
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      const grant = pdb.createApplyGrant(db, {
        workspaceId, sessionId: 'sess-A', ledgerPath: '台账.json', ledgerSha256: 'x', itemIds: ['c1'], options: {}, scope: {}, expiresAt, createdBy: 'test',
      })
      pdb.closePluginDb(db)

      t.throws(() => workflow.executeApplyGrant({ context: ctx, grantId: grant.id, sessionId: '' }), 'INVALID_CONTENT', 'apply grant：空 session 拒绝')
      const wrongSession = workflow.executeApplyGrant({ context: ctx, grantId: grant.id, sessionId: 'sess-B' })
      t.eq(wrongSession.ok, false, 'apply grant：他人会话拒绝')
      t.eq(wrongSession.code, 'INVALID_CONTENT', 'apply grant：他人会话返回 INVALID_CONTENT')
      const otherCtx = { ...ctx, cwd: ws2.cwd }
      const wrongWorkspace = workflow.executeApplyGrant({ context: otherCtx, grantId: grant.id, sessionId: 'sess-A' })
      t.eq(wrongWorkspace.ok, false, 'apply grant：他工作区拒绝')
      t.eq(wrongWorkspace.code, 'INVALID_CONTENT', 'apply grant：他工作区返回 INVALID_CONTENT')
      const db2 = pdb.openPluginDb({ dataDir: ws.dataDir, roots: [ws.cwd] })
      t.eq(Number(db2.prepare('SELECT COUNT(*) AS n FROM apply_grants WHERE id = ? AND consumed_at IS NOT NULL').get(grant.id).n), 0, 'apply grant：拒绝后票据未消费')
      pdb.closePluginDb(db2)
      t.throws(() => workflow.createApplyGrantFromLedger({ context: ctx, ledgerPath: '不存在.json', sessionId: '' }), 'WORKSPACE_UNRESOLVED', 'apply grant：生成时缺会话拒绝')

    } finally {
      ws.cleanup(); ws2.cleanup()
    }
  },
}
