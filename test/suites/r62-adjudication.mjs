// r62：用户整份裁决清单确认（无默认选项、Host 向父会话发言、不 apply）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { appendOptimizerConflict } from '../../src/application/experts/index.mjs'
import { openPluginDb, closePluginDb } from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r62/用户裁决清单（整份确认 · 无默认 · Host 发言给父代理）',
  layer: 'panel',
  kind: 'new',
  batch: 'R62',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-adjudicate-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionId = 'session-adjudicate'
      const followups = []
      const agent = { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd } }, followup(message) { followups.push(message) } }
      const plugin = await bootPlugin({ dataDir, withConnection: true, config: { layout: 'v2' }, sessions: { async get(id) { return { header: { id, cwd } } } }, agents: { get() { return agent } } })
      const route = plugin.panelRoutes[0]
      const post = async (body) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId, ...body }, headers: {} })
        const json = await response.json()
        return { body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const scan = await post({ action: 'scan' })
      await post({ action: 'confirm', selected: scan.data.inventory.entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      const task = await post({ action: 'task', mode: 'full' })
      const status = await post({ action: 'status' })
      const ledgerPath = status.data?.optimizerLedger?.path
      t.ok(Boolean(ledgerPath), 'status 返回优化台账路径')
      appendOptimizerConflict({ cwd, ledgerPath, runId: task.data?.runId ?? 'r62', title: '第一条', summary: 's1', evidence: 'e1', optionA: '正向A', optionB: '负向B' })
      appendOptimizerConflict({ cwd, ledgerPath, runId: task.data?.runId ?? 'r62', title: '第二条', summary: 's2', evidence: 'e2', optionA: '正向A2', optionB: '负向B2' })
      const status2 = await post({ action: 'status' })
      const items = status2.data?.optimizerLedger?.items ?? []
      t.eq(items.length, 2, '台账有两条待裁决')
      t.eq(items[0].issueType, 'conflict', 'EX-02 台账条目带 issueType')
      t.ok(Array.isArray(items[0].decisionOptions) && items[0].decisionOptions.length === 4, 'EX-02 按问题类型生成结构化裁决选项')
      t.eq(items[0].decisionOptions.map((o) => o.id).join(','), 'keep-forward,keep-negative,isolate-narrative,custom', '冲突类型选项使用语义 id（非固定 A/B/C/D）')
      t.eq(items[0].decisionOptions.every((o) => o.isDefault === false), true, 'EX-02 不存在默认自动选择')
      t.eq(items[0].decisionOptions.find((o) => o.id === 'custom')?.requiresNote, true, '自定义选项必须填写说明')

      const missing = await post({ action: 'adjudicate', ledgerPath, decisions: { c001: { option: 'A' } } })
      t.eq(missing.body.ok, false, '没有为整份清单选完时拒绝')
      const missingText = JSON.stringify(missing.body)
      t.ok(missingText.includes('默认选择') || missingText.includes('还没有由用户选择'), '错误说明不提供默认选择')
      t.eq(followups.length, 0, '未完成确认不向父代理发言')

      const confirmed = await post({ action: 'adjudicate', ledgerPath, decisions: { c001: { option: 'keep-forward' }, c002: { option: 'custom', note: '用户自定义：保留为叙事层' } } })
      t.eq(confirmed.body.ok, true, '整份清单确认成功')
      t.eq(confirmed.data?.count, 2, '回执记录 2 条裁决')
      t.eq(confirmed.data?.spoken, true, 'Host 向父代理发言')
      t.eq(followups.length, 1, '父代理收到一条裁决交付消息')
      const msg = Array.isArray(followups[0]?.content)
        ? followups[0].content.map((block) => block?.text ?? '').join('\n')
        : String(followups[0]?.content ?? followups[0]?.text ?? '')
      t.ok(msg.includes('用户已完成设定优化裁决') && msg.includes(ledgerPath), '发言告知用户已完成裁决并带台账路径')
      const ledger = JSON.parse(fs.readFileSync(path.join(cwd, ledgerPath), 'utf8'))
      t.eq(ledger.items.every((item) => item.status === 'resolved' && item.decision?.source === 'user'), true, '台账条目写入用户裁决')
      t.eq(ledger.items.find((item) => item.id === 'c002')?.decision?.note, '用户自定义：保留为叙事层', 'D 自定义说明写入')
      t.eq(ledger.items.find((item) => item.id === 'c001')?.decision?.optionId, 'keep-forward', 'EX-02 语义 id 裁决生效')
      t.eq(ledger.items.find((item) => item.id === 'c001')?.decision?.option, 'A', 'EX-02 语义 id 映射回兼容字母供 apply 使用')
      t.eq(ledger.items.find((item) => item.id === 'c002')?.decision?.optionId, 'custom', 'EX-02 custom 语义 id 生效')
      t.ok(ledger.meta?.lastAdjudication?.confirmed === true, '台账记录整份裁决元数据')
      t.eq(ledger.meta?.completion?.userDecision, 'resolved', 'E02 用户裁决后 completion.userDecision=resolved')
      t.eq(ledger.meta?.completion?.applied, false, 'E02 裁决后尚未 apply，completion.applied=false')
      t.eq(confirmed.data?.decisionFile ?? null, null, '不再另写裁决记录副本')
      const adjDb = openPluginDb({ dataDir, roots: [cwd] })
      const approvalCount = Number(adjDb.prepare("SELECT COUNT(*) AS n FROM approvals WHERE kind = 'adjudication'").get().n)
      const adjAudit = Number(adjDb.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE type = 'adjudication.confirmed'").get().n)
      closePluginDb(adjDb)
      t.eq(approvalCount, 2, 'approvals 表记录两条用户裁决授权')
      t.eq(adjAudit, 1, 'audit_events 记录整套裁决审计')
      const adjHandoffDir = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '交接')
      t.eq(fs.existsSync(adjHandoffDir) ? fs.readdirSync(adjHandoffDir).some((file) => file.startsWith('裁决记录-')) : false, false, '交接目录不落重复裁决记录')
      t.eq(fs.existsSync(path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '设定', '任何自动生成条目.txt')), false, '本轮不做 apply，不自动写 canon')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
