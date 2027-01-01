// r66：设定补完专家初步构建（独立 preset、父代理确认门、角色权限、非优化专家可启动）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bindSession } from '../../src/application/workspace/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { buildManifestSnapshot, writeHandoff } from '../../src/application/experts/index.mjs'
import { toolAllowed } from '../../src/domain/policy/index.mjs'
import { presetDefinitions, expertByRole } from '../../src/domain/experts/index.mjs'
import { createCompleterGrant } from '../../src/application/workflows/index.mjs'
import { registerTrustedHandoff } from '../../src/application/experts/index.mjs'

export const suite = {
  name: 'r66/设定补完专家（独立生成角色 · 用户确认门 · 权限边界）',
  layer: 'panel',
  kind: 'new',
  batch: 'R66',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-completer-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-completer'
      bindSession(dataDir, sessionId, '00')
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const manifestPath = '大肥鱼工作室/未分组/工作区/来源清单.json'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = '大肥鱼工作室/未分组/工作区/草稿/拆解'
      const taskPath = '大肥鱼工作室/未分组/工作区/任务书.md'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({ sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }] }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })
      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      const handoff = writeHandoff({
        cwd, taskPath, runId: 'run-r66', sessionId, group: { gid: '00', name: '未分组' }, mode: 'full',
        tier: 'optimize', tierLabel: '优化任务', experts: { curator: false, optimizer: true }, expertsLabel: '设定优化专家',
        manifestPath, manifestSha256: snapshot.manifestSha256, manifestDigest: snapshot.manifestDigest, docsDir, draftDir, sources: snapshot.sources,
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const handoffAbs = path.join(cwd, handoff.relPath)
      registerTrustedHandoff(dataDir, {
        handoffPath: handoff.relPath,
        handoffSha256: crypto.createHash('sha256').update(fs.readFileSync(handoffAbs)).digest('hex'),
        runId: 'run-r66',
        group: '00',
        taskPath,
        ownerSessionId: sessionId,
      })
      const starts = []
      const subagents = { async startActivation(spec) { starts.push(spec); return { childId: 'completer-child', name: spec.name ?? 'completer', result: Promise.resolve({ output: 'done' }), dispose: async () => {} } } }
      const parent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } }, ctx: { presetId: 'standard' }, followup() {} }
      const optimizer = { id: 'opt-session', session: { id: 'opt-session', header: { id: 'opt-session', cwd, parentSession: sessionId } }, ctx: { presetId: 'worldbook-optimizer' } }
      const plugin = await bootPlugin({
        dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } },
        agents: { get(id) { return id === sessionId ? parent : id === 'opt-session' ? optimizer : null } },
        agentPresets: { async register() { return async () => {} }, async resolve(id) { return { id } }, composedPreset(ctx) { return ctx?.presetId ?? null }, presetForSession() { return null } },
        subagents,
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      t.ok(presetDefinitions().some((def) => def.id === 'worldbook-completer'), '补完专家进入 preset 定义')
      t.eq(expertByRole('completer')?.id, 'worldbook-completer', '注册表存在 completer 角色')
      t.eq(toolAllowed('full-power', 'wb_write', { role: 'completer' }), false, '2.2 暂不开放 completer 的 canon 写入')
      t.eq(toolAllowed('full-power', 'wb_draft_write', { role: 'completer' }), true, 'completer 可写草稿（非 canon）')
      t.eq(toolAllowed('full-power', 'wb_read', { role: 'completer' }), true, 'completer 仍保留只读能力')
      t.eq(toolAllowed('full-power', 'wb_opt_conflict', { role: 'completer' }), false, 'completer 不接触优化台账工具')
      t.eq(toolAllowed('full-power', 'wb_expert_start', { role: 'completer' }), false, 'completer 不能启动子代理')
      const start = (args, agent = parent) => plugin.tools.get('wb_expert_start').execute(args, { agent })
      const denied = await start({ role: 'completer', handoffPath: handoff.relPath, decisionRef: '用户确认', plan: '补完飞行规则' }, parent)
      t.eq(denied.ok, false, '没有可信 grant 时拒绝启动补完专家')
      const wrongCaller = await start({ role: 'completer', handoffPath: handoff.relPath, decisionRef: '用户确认', userConfirmed: true, plan: '补完' }, optimizer)
      t.eq(wrongCaller.ok, false, '优化专家不能启动补完专家')
      const started = await start({ role: 'completer', handoffPath: handoff.relPath, decisionRef: '用户确认：补完飞行规则', userConfirmed: true, plan: '只补飞行机制，不改其他条目' }, parent)
      t.eq(started.ok, false, '参数自报 userConfirmed 仍不能绕过 grant')
      t.eq(started.code, 'EXPERT_UNAVAILABLE', '没有 grant 返回 EXPERT_UNAVAILABLE')
      t.eq(starts.length, 0, '未启动任何补完子代理')
      const grant = createCompleterGrant({
        dataDir, cwd, runId: 'run-r66', sessionId,
        handoffPath: handoff.relPath, decisionRef: '用户确认：补完飞行规则',
      })
      const allowed = await start({ role: 'completer', handoffPath: handoff.relPath, grantId: grant.id, plan: '只补飞行机制，不改其他条目' }, parent)
      t.eq(allowed.error ?? allowed.message ?? null, null, 'grant 启动无错误')
      t.eq(allowed.ok, true, '父代理持有用户 grant 时可启动独立 completer')
      t.eq(starts.length, 1, '真实启动一个补完子代理')
      const reused = await start({ role: 'completer', handoffPath: handoff.relPath, grantId: grant.id, plan: '重试' }, parent)
      t.eq(reused.ok, false, '同一 grant 不能重复使用')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
