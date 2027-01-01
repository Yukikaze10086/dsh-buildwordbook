// r101：工作票进阶（30min 排队 TTL · 结构化意图 · 核销后 Host 通知下一位并带前序 diff）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { closePluginDb, loadWorkTicketStore, openPluginDb } from '../../src/infrastructure/plugin-db/index.mjs'
import { nodeFilePort, nodeHashPort } from '../../src/infrastructure/fs/index.mjs'
import * as pluginDb from '../../src/infrastructure/plugin-db/index.mjs'
import { portOf } from '../../src/ports/index.mjs'

const load = (rel) => import(new URL(rel, new URL('../../', import.meta.url)).href)

export const suite = {
  name: 'r101/工作票进阶（结构化意图 · 30min 排队 TTL · Host 通知带前序 diff）',
  layer: 'core',
  kind: 'new',
  batch: 'R101',
  async run(t) {
    const { claimTicket, releaseTicket, WAITING_TTL_MS } = await load('src/application/tickets/index.mjs')
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-tickets-adv-'))
    const dataDir = path.join(tmp, 'data')
    const wsDir = path.join(tmp, 'ws')
    fs.mkdirSync(path.join(wsDir, 'docs'), { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
    const stub = { config: { dataDir }, paths: { docs: path.join(wsDir, 'docs'), cwd: wsDir }, cwd: wsDir, ports: { fs: nodeFilePort, hash: nodeHashPort, pluginDb } }
    try {
      const state = portOf('runtime').state
      const notified = []
      state.hostAgents = { get(id) { return { followup(message) { notified.push({ id, message }) } } } }
      t.eq(WAITING_TTL_MS, 30 * 60 * 1000, '排队等待 TTL 为 30 分钟（排队不占票）')
      const first = claimTicket({ context: stub, fileRel: '条目甲.txt', sessionId: 'sess-A', targetName: '条目甲', intent: { op: 'update', fields: ['详情'], baseRev: 3, summary: '更新详情与代价' } })
      t.eq(first.granted, true, '会话 A 领票成功')
      const queued = claimTicket({ context: stub, fileRel: '条目甲.txt', sessionId: 'sess-B', targetName: '条目甲', intent: { op: 'update', fields: ['详情'], summary: '补充例外' } })
      t.eq(queued.granted, false, '会话 B 被占后进入排队')
      const db = openPluginDb({ dataDir, roots: [wsDir] })
      let store = null
      try { store = loadWorkTicketStore(db) } finally { closePluginDb(db) }
      const entry = Object.values(store.files).find((item) => item.holder?.sessionId === 'sess-A')
      t.eq(entry?.holder?.intentMeta?.op, 'update', 'holder 意图带结构化 op')
      t.eq((entry?.holder?.intentMeta?.fields ?? []).join(','), '详情', 'holder 意图带结构化字段')
      t.eq(entry?.waiting?.[0]?.intentMeta?.summary, '补充例外', '排队者意图也被记录')
      const released = releaseTicket({ context: stub, fileRel: '条目甲.txt', sessionId: 'sess-A', committed: true, targetName: '条目甲', reason: '改详情', diff: '-旧行\n+新行', contentHash: 'sha256:abc' })
      t.eq(released.promoted, 'sess-B', '核销后队首 B 晋升为预备')
      t.eq(notified.length, 1, '下一位在线时收到一次 Host worldbook 通知')
      t.eq(notified[0].id, 'sess-B', '只通知被晋升的会话')
      const text = notified[0].message?.content?.[0]?.text ?? ''
      t.includes(text, '工作票', '通知正文标明工作票身份')
      t.includes(text, '改详情', '通知带前序 reason')
      t.includes(text, '-旧行', '通知带前序 diff')
      t.eq(notified[0].message?.source?.kind, 'worldbook', '通知 source.kind=worldbook（不冒充用户）')
      const bAgain = claimTicket({ context: stub, fileRel: '条目甲.txt', sessionId: 'sess-B', targetName: '条目甲' })
      t.eq(bAgain.granted, true, 'B 收到通知后可按票重试写入')
      state.hostAgents = null
    } finally {
      try { portOf('runtime').state.hostAgents = null } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}