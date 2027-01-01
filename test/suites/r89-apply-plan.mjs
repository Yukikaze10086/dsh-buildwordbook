// r89：历史 apply 前置计划（只读，不改台账/canon）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildApplyPlan } from '../../src/application/apply/index.mjs'
import { nodeFilePort } from '../../src/infrastructure/fs/index.mjs'

export const suite = {
  name: 'r89/apply 前置计划（只读 ready/pending · 不写 canon）',
  layer: 'core',
  kind: 'new',
  batch: 'R89',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-apply-plan-'))
    try {
      const cwd = path.join(tmp, '工作区')
      fs.mkdirSync(cwd, { recursive: true })
      const ledgerFile = path.join(cwd, '台账.json')
      const ledger = {
        runId: 'run-apply',
        items: [
          { id: 'c001', title: '已决条目', kind: 'conflict', status: 'resolved', decision: { option: 'A', label: '正向', text: '采用 A', note: '', decidedAt: '2026-12-26T00:00:00.000Z' } },
          { id: 'c002', title: '待决条目', kind: 'conflict', status: 'open', decision: null },
        ],
      }
      fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2), 'utf8')
      const before = fs.readFileSync(ledgerFile, 'utf8')
      const plan = buildApplyPlan({ cwd, ledgerPath: '台账.json', runId: 'run-apply', context: { ports: { fs: nodeFilePort } } })
      t.eq(plan.ok, true, 'apply 计划生成成功')
      t.eq(plan.readyCount, 1, '已裁决条目进入 ready')
      t.eq(plan.pendingCount, 1, '未裁决条目进入 pending')
      t.eq(plan.ready[0].applied, false, '计划不声称已 apply')
      t.eq(plan.ready[0].requiresUserReview, true, 'apply 仍需用户/宿主确认')
      t.eq(fs.readFileSync(ledgerFile, 'utf8'), before, 'apply 计划不修改台账')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
