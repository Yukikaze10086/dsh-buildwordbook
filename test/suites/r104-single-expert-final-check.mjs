// r104：Host 单专家收尾二次检查（curator 整理报告 / optimizer 优化工作簿 finalize 核对，只审计不改文件）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHostMonitor } from '../../src/infrastructure/host/index.mjs'
import { checkSingleExpertFinalize } from '../../src/infrastructure/host/single-expert-check.mjs'

function makeHost() {
  const events = new Map()
  const ctx = {
    tools: { guard() { return () => {} } },
    on(name, handler) { const list = events.get(name) ?? []; list.push(handler); events.set(name, list); return () => {} },
  }
  return {
    ctx,
    emit(name, ...args) { for (const handler of events.get(name) ?? []) handler(...args) },
  }
}

function writeHandoffJson(cwd, group, name, data) {
  const dir = path.join(cwd, '大肥鱼工作室', group, '工作区', '交接')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
  return file
}

export const suite = {
  name: 'r104/单专家收尾 Host 二次检查（finalize 审计 · 只认本轮 finalized 报告）',
  layer: 'panel',
  kind: 'new',
  batch: 'R104',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-single-expert-check-'))
    try {
      const dataDir = path.join(tmp, 'data')
      fs.mkdirSync(dataDir, { recursive: true })
      const host = makeHost()
      const monitor = createHostMonitor({ ctx: host.ctx, dataDir, studioDir: '大肥鱼工作室' })
      const agent = (id, cwd) => ({ id, session: { id, header: { id, cwd } } })

      /* ① curator：本轮有 finalized 报告 → ok=true，写 finalize-check 审计 */
      const cwd1 = path.join(tmp, 'ws-curator-ok')
      fs.mkdirSync(cwd1, { recursive: true })
      const a1 = agent('session-curator-ok', cwd1)
      monitor.activate({ agent: a1, sessionId: 'session-curator-ok', mode: 'full', experts: { curator: true }, auto: true, role: 'curator' })
      writeHandoffJson(cwd1, '未分组', '整理结果-run-ok.json', { finalized: true, finalizeDigest: 'digest-ok', runId: 'run-ok' })
      host.emit('session/event', { id: 'session-curator-ok' }, { type: 'turn/end', data: {} })
      let state = JSON.parse(fs.readFileSync(path.join(dataDir, 'host-monitor.json'), 'utf8'))
      let last = state.history.filter((row) => row.sessionId === 'session-curator-ok').at(-1)
      t.eq(last?.finalizeCheck?.ok, true, 'curator 本轮 finalized 报告 → 二次检查通过')
      t.eq(last?.finalizeCheck?.role, 'curator', 'finalizeCheck 记录角色 curator')
      t.eq(last?.finalizeCheck?.reason, 'finalized', 'finalizeCheck reason=finalized')
      t.ok(String(last?.finalizeCheck?.file ?? '').endsWith('整理结果-run-ok.json'), 'finalizeCheck 指向实际报告文件')
      const logText = fs.readFileSync(path.join(dataDir, 'host-monitor.jsonl'), 'utf8')
      t.ok(logText.includes('"event":"finalize-check"') && logText.includes('"ok":true'), 'host-monitor.jsonl 记录 finalize-check 事件')

      /* ② curator：报告存在但 finalized=false → 二次检查不通过 */
      const cwd2 = path.join(tmp, 'ws-curator-bad')
      fs.mkdirSync(cwd2, { recursive: true })
      const a2 = agent('session-curator-bad', cwd2)
      monitor.activate({ agent: a2, sessionId: 'session-curator-bad', mode: 'full', experts: { curator: true }, auto: true, role: 'curator' })
      writeHandoffJson(cwd2, '未分组', '整理结果-run-bad.json', { finalized: false, runId: 'run-bad' })
      host.emit('session/event', { id: 'session-curator-bad' }, { type: 'turn/end', data: {} })
      state = JSON.parse(fs.readFileSync(path.join(dataDir, 'host-monitor.json'), 'utf8'))
      last = state.history.filter((row) => row.sessionId === 'session-curator-bad').at(-1)
      t.eq(last?.finalizeCheck?.ok, false, '未 finalized 的报告不能通过 Host 二次检查')
      t.eq(last?.finalizeCheck?.reason, 'finalize-incomplete', 'reason=finalize-incomplete')

      /* ③ optimizer：没有任何优化工作簿 → finalize-missing */
      const cwd3 = path.join(tmp, 'ws-optimizer-missing')
      fs.mkdirSync(cwd3, { recursive: true })
      fs.mkdirSync(path.join(cwd3, '大肥鱼工作室'), { recursive: true })
      const a3 = agent('session-optimizer-missing', cwd3)
      monitor.activate({ agent: a3, sessionId: 'session-optimizer-missing', mode: 'full', experts: { optimizer: true }, auto: true, role: 'optimizer' })
      host.emit('session/event', { id: 'session-optimizer-missing' }, { type: 'turn/end', data: {} })
      state = JSON.parse(fs.readFileSync(path.join(dataDir, 'host-monitor.json'), 'utf8'))
      last = state.history.filter((row) => row.sessionId === 'session-optimizer-missing').at(-1)
      t.eq(last?.finalizeCheck?.ok, false, '没有优化工作簿时二次检查失败')
      t.eq(last?.finalizeCheck?.reason, 'finalize-missing', 'reason=finalize-missing')

      /* ④ optimizer：只认本轮产出（旧文件不算） */
      const cwd4 = path.join(tmp, 'ws-optimizer-stale')
      fs.mkdirSync(cwd4, { recursive: true })
      const staleFile = writeHandoffJson(cwd4, '未分组', '优化工作簿-run-old.json', { finalized: { digest: 'old-digest' }, runId: 'run-old' })
      const oldTime = new Date('2020-01-01T00:00:00.000Z')
      fs.utimesSync(staleFile, oldTime, oldTime)
      const stale = checkSingleExpertFinalize({ cwd: cwd4, role: 'optimizer', since: new Date().toISOString(), studioDir: '大肥鱼工作室' })
      t.eq(stale.ok, false, '旧轮次 finalized 文件不算本轮通过')
      t.eq(stale.reason, 'finalize-not-this-turn', 'reason=finalize-not-this-turn')

      /* ⑤ optimizer：本轮 finalized.digest → 通过 */
      const cwd5 = path.join(tmp, 'ws-optimizer-ok')
      fs.mkdirSync(cwd5, { recursive: true })
      const a5 = agent('session-optimizer-ok', cwd5)
      monitor.activate({ agent: a5, sessionId: 'session-optimizer-ok', mode: 'full', experts: { optimizer: true }, auto: true, role: 'optimizer' })
      writeHandoffJson(cwd5, '未分组', '优化工作簿-run-new.json', { finalized: { digest: 'new-digest' }, runId: 'run-new' })
      host.emit('session/event', { id: 'session-optimizer-ok' }, { type: 'turn/end', data: {} })
      state = JSON.parse(fs.readFileSync(path.join(dataDir, 'host-monitor.json'), 'utf8'))
      last = state.history.filter((row) => row.sessionId === 'session-optimizer-ok').at(-1)
      t.eq(last?.finalizeCheck?.ok, true, 'optimizer 本轮 finalized 工作簿 → 二次检查通过')
      t.eq(last?.finalizeCheck?.digest, 'new-digest', 'finalizeCheck 带 digest')

      /* ⑥ 普通父会话不产生 finalizeCheck；非专家角色跳过 */
      t.eq(checkSingleExpertFinalize({ cwd: cwd5, role: null, since: 0 }), null, '非专家角色不做收尾检查')
      const cwd6 = path.join(tmp, 'ws-normal')
      fs.mkdirSync(cwd6, { recursive: true })
      const a6 = agent('session-normal', cwd6)
      monitor.activate({ agent: a6, sessionId: 'session-normal', mode: 'full', experts: null, auto: true })
      host.emit('session/event', { id: 'session-normal' }, { type: 'turn/end', data: {} })
      state = JSON.parse(fs.readFileSync(path.join(dataDir, 'host-monitor.json'), 'utf8'))
      last = state.history.filter((row) => row.sessionId === 'session-normal').at(-1)
      t.eq(last?.finalizeCheck, null, '普通父会话不产生 finalizeCheck')
      monitor.dispose()
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
