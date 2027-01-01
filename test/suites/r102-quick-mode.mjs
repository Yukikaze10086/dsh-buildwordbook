// r102：快速模式完整语义（原生写隔离到 快速产物/ · 首行标记 · 20min 工作区操作票 + 1 续 · 收尾校验警告书/全量回退）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { contextForExec } from '../../src/application/workspace/index.mjs'
import { inspectQuickProducts, validateQuickProducts, QUICK_MARKER, QUICK_DIR_NAME, QUICK_MARKER_FILE } from '../../src/application/workflows/index.mjs'
import { claimWorkspaceTicket, renewWorkspaceTicket, releaseWorkspaceTicket, ticketStatus, WORKSPACE_TICKET_TTL_MS } from '../../src/application/tickets/index.mjs'
import { createHostMonitor } from '../../src/infrastructure/host/index.mjs'

export const suite = {
  name: 'r102/快速模式完整语义（产物隔离/标记 · 20min 工作区操作票 · 校验警告书/全量回退）',
  layer: 'panel',
  kind: 'new',
  batch: 'R102',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-quick-mode-'))
    try {
      const cwd = path.join(tmp, '工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sessionA = 'session-quick-a'
      const sessionB = 'session-quick-b'
      const followups = []
      const mkAgent = (id) => ({
        id,
        session: { id, header: { id, cwd } },
        followup(message) { followups.push({ id, message }) },
      })
      const agentA = mkAgent(sessionA)
      const agentB = mkAgent(sessionB)
      const agents = { get(id) { return id === sessionA ? agentA : id === sessionB ? agentB : null } }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents,
      })
      const route = plugin.panelRoutes[0]
      if (!route) { t.ok(false, '面板路由未注册'); return }
      const post = async (body, sid = sessionA) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: sid, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n', 'utf8')
      const scan = await post({ action: 'scan' })
      const entries = scan.data.inventory?.entries ?? []
      const confirm = await post({ action: 'confirm', selected: entries.filter((e) => e.selectable !== false).map((e) => e.id) })
      t.eq(confirm.body.ok, true, '来源确认成功')

      /* ① 快速任务书不再要求 wb_write，改为原生写到隔离目录 */
      const quickTaskResp = await post({ action: 'task', mode: 'light' })
      t.eq(quickTaskResp.body.ok, true, '快速任务书生成成功')
      const quickTask = fs.readFileSync(path.join(cwd, quickTaskResp.data.taskPath), 'utf8')
      t.ok(quickTask.includes('快速产物') && quickTask.includes('原生 write'), '快速任务书指明原生 write 写入快速产物目录')
      t.ok(quickTask.includes(QUICK_MARKER), '快速任务书带首行标记')
      t.eq(/wb_write\{action:"create"[^\n]*快速路径/.test(quickTask), false, '快速任务书不再让模型调用被禁用的 wb_write')
      t.ok(quickTask.includes('警告书') && quickTask.includes('全量运行'), '快速任务书说明校验失败警告书与全量回退')

      /* ② 委托快速任务：领 20min 工作区操作票并写隔离标记文件 */
      followups.length = 0
      const quickA = await post({ action: 'delegate', mode: 'light', experts: { curator: true, optimizer: true }, requestId: 'req-quick-a' })
      t.eq(quickA.body.ok, true, '快速模式 delegate 成功')
      t.eq(quickA.data.tier, 'quick', '档位 quick')
      t.ok(Boolean(quickA.data.quick?.ticketId), '快速任务领取工作区操作票并回传 ticketId')
      const quickDir = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', QUICK_DIR_NAME)
      const markerFile = path.join(quickDir, QUICK_MARKER_FILE)
      t.eq(fs.existsSync(markerFile), true, '快速产物目录/标记文件已创建')
      const marker = JSON.parse(fs.readFileSync(markerFile, 'utf8'))
      t.eq(marker.kind, 'quick', '标记 kind=quick')
      t.eq(marker.verified, false, '标记 verified=false')
      t.ok(quickA.data.quick?.dir?.includes(QUICK_DIR_NAME), '回执带快速目录')
      t.ok(followups.length === 1, '快速任务只发言一次')

      /* ③ 同工作区另一个会话的快速任务被工作区操作票挡住（最高写优先队列） */
      const quickB = await post({ action: 'delegate', mode: 'light', requestId: 'req-quick-b' }, sessionB)
      const codeB = quickB.body?.code ?? quickB.data?.code
      t.eq(codeB, 'TICKET_HELD', '同工作区第二个快速任务被操作票拦下（TICKET_HELD）')
      t.eq(followups.length, 1, '被拦下的快速任务没有发言/不开始生成正文')

      /* ④ 20 分钟票 + 只能续一次（每次 +20 分钟） */
      const ctx = contextForExec(
        { agent: { session: { header: { id: sessionA, cwd } } } },
        { dataDir, cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', layout: 'v2' },
        { mode: 'rw' },
      )
      const status1 = ticketStatus({ context: ctx, sessionId: sessionA })
      const holder = status1.holders.find((h) => h.ticketId === quickA.data.quick.ticketId)
      t.ok(Boolean(holder), 'ticketStatus 能看到快速工作区操作票持有者')
      const renew1 = renewWorkspaceTicket({ context: ctx, sessionId: sessionA })
      t.eq(renew1.renewed, true, '工作区操作票可续一次')
      t.eq(renew1.renewals, 1, '续票计数 1')
      t.eq(renew1.ttl, WORKSPACE_TICKET_TTL_MS * 2, '首次 20min + 续 20min = 40min')
      const renew2 = renewWorkspaceTicket({ context: ctx, sessionId: sessionA })
      t.eq(renew2.renewed, false, '第二次续票被拒')
      t.eq(renew2.reason, 'limit', '续票上限为 1 次')
      releaseWorkspaceTicket({ context: ctx, sessionId: sessionA, committed: false, reason: 'test-done' })
      t.eq(ticketStatus({ context: ctx, sessionId: sessionA }).holders.some((h) => h.ticketId === quickA.data.quick.ticketId), false, '放票后 holder 清空')

      /* ⑤ 放票后另一个会话可委托快速任务；结束后同样释放 */
      const quickB2 = await post({ action: 'delegate', mode: 'light', requestId: 'req-quick-b2' }, sessionB)
      t.eq(quickB2.body.ok, true, '放票后另一会话的快速任务可运行')
      t.ok(Boolean(quickB2.data.quick?.ticketId), '第二个快速任务拿到新票')
      releaseWorkspaceTicket({ context: ctx, sessionId: sessionB, committed: false, reason: 'test-done' })

      /* ⑥ 快速产物标记/隔离检查 */
      const goodFile = path.join(quickDir, '快速草稿.md')
      fs.writeFileSync(goodFile, `${QUICK_MARKER}\n\n# 快速草稿\n\n这是未校验预览。\n`, 'utf8')
      const okReport = inspectQuickProducts(ctx)
      t.eq(okReport.ok, true, '带标记+标题的快速产物通过轻量检查')
      t.eq(okReport.products.length, 1, '只统计快速产物 .md，不把标记/警告书算进去')
      const okValidate = validateQuickProducts(ctx, { runId: quickA.data.runId })
      t.eq(okValidate.ok, true, '正常快速产物不生成警告书')
      t.eq(okValidate.warningFile, null, '无问题时 warningFile=null')

      const badFile = path.join(quickDir, '缺标记.md')
      fs.writeFileSync(badFile, '# 缺标记\n\n没有首行标记。\n', 'utf8')
      const badValidate = validateQuickProducts(ctx, { runId: quickA.data.runId })
      t.eq(badValidate.ok, false, '缺标记的快速产物判为不通过')
      t.ok(Boolean(badValidate.warningFile) && fs.existsSync(badValidate.warningFile), '校验失败生成《警告书》')
      const warningText = fs.readFileSync(badValidate.warningFile, 'utf8')
      t.ok(warningText.includes('快速产物校验警告书'), '警告书标题正确')
      t.ok(warningText.includes('首个') || warningText.includes('首行缺少快速产物标记'), '警告书写明缺标记问题')
      t.ok(warningText.includes('全量回退') && warningText.includes('全量运行'), '警告书给出全量回退步骤')
      t.ok(warningText.includes('不会自动收编') || warningText.includes('不会自动'), '警告书说明快速产物不会自动进入正式流程')

      /* ⑦ status 暴露快速产物摘要，隔离边界不变 */
      const st = await post({ action: 'status' })
      t.eq(st.body.ok, true, 'status 正常')
      t.eq(st.data.quickProducts?.exists, true, 'status.quickProducts.exists=true')
      t.eq(st.data.quickProducts?.productCount, 2, 'status 统计 2 个快速产物')
      t.ok(st.data.quickProducts?.issueCount >= 1, 'status 暴露快速校验问题数')
      t.ok(Array.isArray(st.data.quickProducts?.warningFiles) && st.data.quickProducts.warningFiles.length >= 1, 'status 列出警告书')
      const docsDir = path.join(cwd, '大肥鱼工作室', '未分组', '设定')
      const docsFiles = fs.existsSync(docsDir) ? fs.readdirSync(docsDir) : []
      t.eq(docsFiles.some((name) => /快速草稿|缺标记/.test(name)), false, '快速产物没有写入 设定/')
      const resultDir = path.join(cwd, '大肥鱼工作室', '未分组', '成品')
      const resultFiles = fs.existsSync(resultDir) ? fs.readdirSync(resultDir) : []
      t.eq(resultFiles.length, 0, '快速产物没有写入 成品/')

      /* ⑧ Host onRelease：turn/end 时回调，非 turn/end 只放票不校验 */
      const events = new Map()
      const hctx = {
        tools: { guard(fn) { return () => {} } },
        on(name, handler) { const l = events.get(name) ?? []; l.push(handler); events.set(name, l); return () => {} },
      }
      const monitor = createHostMonitor({ ctx: hctx, dataDir })
      const released = []
      const fakeAgent = { id: 'session-onrelease', session: { id: 'session-onrelease', header: { id: 'session-onrelease' } } }
      monitor.activate({ agent: fakeAgent, sessionId: 'session-onrelease', mode: 'full', messageId: 'm-rel', onRelease: (info) => released.push(info) })
      for (const h of events.get('session/event') ?? []) h({ id: 'session-onrelease' }, { type: 'user/message', data: { id: 'm-rel' } })
      for (const h of events.get('session/event') ?? []) h({ id: 'session-onrelease' }, { type: 'turn/end', data: {} })
      t.eq(released.length, 1, 'turn/end 触发一次 onRelease')
      t.eq(released[0].reason, 'turn-end', 'onRelease 收到 reason=turn-end')
      monitor.dispose()
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
