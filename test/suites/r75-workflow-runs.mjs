// r75：运行/任务清单接线（delegate 建 run+tasks；start 租约；finalize 写 verified；完成 run）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  recordDelegateRun,
  recordExpertStarted,
  recordExpertFinalized,
} from '../../src/application/workflows/index.mjs'
import { closePluginDb, openPluginDb, getRun, listTasks, resumableTasks } from '../../src/infrastructure/plugin-db/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'

export const suite = {
  name: 'r75/运行任务清单接线（run · expert tasks · 租约 · verified receipt · 完成）',
  layer: 'panel',
  kind: 'new',
  batch: 'R75',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-workflow-runs-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      setPluginRuntime({ dataDir })
      const task = {
        mode: 'full',
        tier: 'full-power',
        experts: { curator: true, optimizer: true },
        group: { gid: '00' },
        taskPath: '任务书.md',
        instruction: '整理世界书',
        contract: { twoPhase: true, strictValidate: true, citeEnabled: true },
      }
      const made = recordDelegateRun({ dataDir, cwd, runId: 'run-e2e', sessionId: 'sess-1', task })
      t.eq(made.ok, true, 'delegate 建 run 成功')
      t.eq(made.tasks.length, 2, '同时建 curator/optimizer 两个任务')

      let db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(getRun(db, 'run-e2e').status, 'running', 'run 进入 running')
      let tasks = listTasks(db, 'run-e2e')
      t.eq(tasks.length, 2, '两个专家任务落库')
      t.eq(resumableTasks(db, 'run-e2e').candidates.map((x) => x.title), ['curator'], '依赖使 optimizer 初始不可调度')
      closePluginDb(db)

      const started = recordExpertStarted({ dataDir, cwd, runId: 'run-e2e', role: 'curator', childId: 'child-c', handoffPath: '交接/h.json' })
      t.eq(started.ok, true, 'curator 启动可租约')
      t.eq(started.lease.status, 'running', 'curator 任务 running')
      const blocked = recordExpertStarted({ dataDir, cwd, runId: 'run-e2e', role: 'optimizer', childId: 'child-o', handoffPath: '交接/h.json' })
      t.eq(blocked.ok, false, 'curator 未 verified 时 optimizer 不能租约')
      t.eq(blocked.lease?.status, 'blocked', 'optimizer 被依赖阻塞')

      const finalizedCurator = recordExpertFinalized({
        dataDir, cwd, runId: 'run-e2e', role: 'curator', validator: 'curator.finalize',
        artifactPaths: ['整理报告.json'], digest: 'sha256:curator',
      })
      t.eq(finalizedCurator.receipt.status, 'verified', 'curator finalize 写 verified')
      const startedOptimizer = recordExpertStarted({ dataDir, cwd, runId: 'run-e2e', role: 'optimizer', childId: 'child-o', handoffPath: '交接/h.json' })
      t.eq(startedOptimizer.ok, true, 'curator verified 后 optimizer 可租约')
      const finalizedOptimizer = recordExpertFinalized({
        dataDir, cwd, runId: 'run-e2e', role: 'optimizer', validator: 'optimizer.finalize',
        artifactPaths: ['优化工作簿.json'], digest: 'sha256:optimizer',
      })
      t.eq(finalizedOptimizer.receipt.status, 'verified', 'optimizer finalize 写 verified')

      db = openPluginDb({ dataDir, roots: [cwd] })
      t.eq(getRun(db, 'run-e2e').status, 'completed', '全部专家 verified 后 run 完成')
      tasks = listTasks(db, 'run-e2e')
      t.eq(tasks.every((x) => x.status === 'verified'), true, '所有专家任务 verified')
      t.eq(resumableTasks(db, 'run-e2e').candidates.length, 0, '无剩余可调度任务')
      closePluginDb(db)
      resetPluginRuntime()
    } finally {
      resetPluginRuntime()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
