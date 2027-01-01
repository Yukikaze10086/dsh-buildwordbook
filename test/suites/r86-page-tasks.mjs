// r86：P0-3 page task manifest（builder start lease → page finalize verified receipt）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listPageTasks, nextPageTask, planPageTask, recordPageBuilderFinished, recordPageBuilderStarted, recordPageFinalized, retryPageTask } from '../../src/application/workflows/index.mjs'
import { openPluginDb, closePluginDb } from '../../src/infrastructure/plugin-db/index.mjs'

export const suite = {
  name: 'r86/P0-3 page task manifest（lease · verified receipt）',
  layer: 'panel',
  kind: 'new',
  batch: 'R86',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-page-tasks-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      const runId = 'run-page-tasks'
      const started = recordPageBuilderStarted({ dataDir, cwd, runId, pageId: 'trpg-m1', profile: 'trpg_module', baseRev: 'base-1', childId: 'builder-1' })
      t.eq(started?.taskId, `${runId}:page:trpg-m1`, 'page task id 使用 runId:page:pageId')
      t.eq(started?.lease?.ok, true, 'page task lease 成功')
      const finalized = recordPageFinalized({ dataDir, cwd, runId, pageId: 'trpg-m1', artifactPath: '大肥鱼工作室/未分组/增强页/trpg-m1/page.json', digest: 'sha256:abc' })
      t.eq(finalized?.ok, true, 'page finalized 记录成功')
      const planned = planPageTask({ dataDir, cwd, runId, pageId: 'trpg-m2', profile: 'trpg_module', baseRev: 'b2' })
      t.eq(planned?.ok, true, '登记待构建 page 任务成功')
      const next = nextPageTask({ dataDir, cwd, runId })
      t.eq(next?.task?.pageId, 'trpg-m2', 'nextPageTask 取到下一个 page 任务')
      t.eq(next?.task?.profile, 'trpg_module', 'nextPageTask 带出 profile')
      const taskList = listPageTasks({ dataDir, cwd, runId })
      t.eq(taskList.length, 2, 'listPageTasks 返回 run 内全部 page 任务')
      t.eq(taskList.find((task) => task.pageId === 'trpg-m2')?.status, 'pending', '任务列表展示 pending page 任务')
      const leaseRun = 'run-page-lease-recovery'
      recordPageBuilderStarted({ dataDir, cwd, runId: leaseRun, pageId: 'lease-page', profile: 'trpg_module', childId: 'builder-lease' })
      t.eq(nextPageTask({ dataDir, cwd, runId: leaseRun })?.task, null, '未过期租约期间不重复派发')
      const recovered = nextPageTask({ dataDir, cwd, runId: leaseRun, now: new Date(Date.now() + 31 * 60 * 1000).toISOString() })
      t.eq(recovered?.task?.pageId, 'lease-page', '租约过期后 nextPageTask 自动恢复该 page')
      t.eq(recovered?.task?.status, 'stale', '过期租约被标记 stale 后重新可执行')
      const retried = retryPageTask({ dataDir, cwd, runId: leaseRun, taskId: recovered.task.taskId })
      t.eq(retried?.ok, true, 'retryPageTask 显式重试 stale page 任务')
      t.eq(nextPageTask({ dataDir, cwd, runId: leaseRun })?.task?.pageId, 'lease-page', '重试后的 page 任务重新可被调度')
      const reviewRun = 'run-page-review'
      recordPageBuilderStarted({ dataDir, cwd, runId: reviewRun, pageId: 'review-page', profile: 'trpg_module', childId: 'builder-review' })
      const reviewFinish = recordPageBuilderFinished({ dataDir, cwd, runId: reviewRun, pageId: 'review-page', childId: 'builder-review', status: 'awaiting_review' })
      t.eq(reviewFinish?.status, 'awaiting_review', 'builder 正常结束后任务进入 awaiting_review')
      t.eq(nextPageTask({ dataDir, cwd, runId: reviewRun })?.task, null, 'awaiting_review 不被重复调度')
      const failedRun = 'run-page-failed'
      recordPageBuilderStarted({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', profile: 'trpg_module', childId: 'builder-failed' })
      const failedFinish = recordPageBuilderFinished({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', childId: 'builder-failed', status: 'failed', errorText: 'boom' })
      t.eq(failedFinish?.status, 'failed', 'builder 异常结束后任务进入 failed')
      t.eq(nextPageTask({ dataDir, cwd, runId: failedRun })?.task?.pageId, 'failed-page', 'failed page 任务可再次调度')
      recordPageBuilderStarted({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', profile: 'trpg_module', childId: 'builder-failed-2' })
      recordPageBuilderFinished({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', childId: 'builder-failed-2', status: 'failed', errorText: 'boom2' })
      recordPageBuilderStarted({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', profile: 'trpg_module', childId: 'builder-failed-3' })
      recordPageBuilderFinished({ dataDir, cwd, runId: failedRun, pageId: 'failed-page', childId: 'builder-failed-3', status: 'failed', errorText: 'boom3' })
      t.eq(nextPageTask({ dataDir, cwd, runId: failedRun })?.task, null, '尝试次数耗尽后不再自动调度')
      const exhaustedTask = listPageTasks({ dataDir, cwd, runId: failedRun }).find((task) => task.pageId === 'failed-page')
      t.eq(exhaustedTask?.status, 'exhausted', '尝试耗尽标记 exhausted')
      const retryExhausted = retryPageTask({ dataDir, cwd, runId: failedRun, taskId: exhaustedTask.taskId })
      t.eq(retryExhausted?.ok, true, '用户可显式重置 exhausted 任务')
      t.eq(nextPageTask({ dataDir, cwd, runId: failedRun })?.task?.pageId, 'failed-page', '重置后任务可再次调度')
      const db = openPluginDb({ dataDir, roots: [cwd] })
      try {
        const task = db.prepare('SELECT id, kind, status FROM tasks WHERE id = ?').get(`${runId}:page:trpg-m1`)
        t.eq(task?.kind, 'enhancement-page', '任务 kind=enhancement-page')
        const receipts = db.prepare('SELECT status, validator, artifact_digest FROM task_receipts WHERE task_id = ?').all(`${runId}:page:trpg-m1`)
        t.ok(receipts.some((row) => row.status === 'verified'), '写入 verified receipt')
        t.ok(receipts.some((row) => row.validator === 'page.finalize'), 'receipt validator=page.finalize')
        const pending = db.prepare("SELECT id, status FROM tasks WHERE id = ?").get(`${runId}:page:trpg-m2`)
        t.eq(pending?.status, 'pending', '登记任务处于 pending，等待 curator 启动 builder')
      } finally {
        closePluginDb(db)
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
