// r45：面板 Host 发言（2.2.0 新能力）+ DSH 0.3 客户端适配守卫。
//
// 验的是“插件以自己的身份说话，而不是冒充用户”：
//   · 委托 `delegate` 以 source.kind='worldbook' 向当前会话的活 Agent 发言（agent.followup）；
//   · 消息是 user 角色但不是用户身份：form/notice、summary、runId、author=plugin；
//   · 同 requestId 重试幂等（只发言一次）；没有活 Agent → AGENT_UNAVAILABLE，不偷偷加载；
//   · 委托/发言台账落在插件 dataDir；状态查询能看到上次委托；委托可取消；
//   · 未确认来源时先被既有闸门拦住（不发言）；
//   · 消息身份判定只认 source.kind === 'user'（worldbook 不算用户输入）；
//   · client.js：0.3 的 desktopFiles 优先 + 旧 session.openWorkspacePath 回退；有「委托并运行任务」入口。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r45/面板 Host 发言（worldbook 身份 · 幂等 · 台账 · 0.3 适配）',
  layer: 'panel',
  kind: 'new',
  batch: 'R45',
  async run(t) {
    /* ── ① 发言消息身份（纯函数，不依赖宿主） ──────────────────────── */
    const { buildWorldbookMessage, delegatedInstruction, isHumanMessage, isWorldbookMessage } = await load('src/domain/experts/index.mjs')
    {
      const msg = buildWorldbookMessage({
        text: '按任务书执行。',
        summary: '开始执行世界书任务（全量运行）',
        runId: 'run-test-1',
        taskId: 'taskbook',
      })
      t.eq(msg.role, 'user', '消息角色是 user（DSH 用户角色上下文）')
      t.eq(msg.source?.kind, 'worldbook', 'source.kind = worldbook（不是 user）')
      t.eq(msg.source?.form, 'notice', '上下文形态 notice（一行摘要 + 展开正文）')
      t.eq(msg.source?.author, 'plugin', 'author = plugin（插件自己写的文字）')
      t.eq(msg.source?.runId, 'run-test-1', 'source 带 runId（可审计）')
      t.eq(msg.source?.taskId, 'taskbook', 'source 带 taskId')
      t.eq(msg.source?.summary, '开始执行世界书任务（全量运行）', 'source 带一行 summary')
      t.eq(msg.content?.[0]?.type, 'text', 'content[0] 是 text 块')
      t.ok(typeof msg.id === 'string' && msg.id.length > 8, '消息有稳定 id')
      t.eq(Object.isFrozen(msg), true, '消息已冻结（与 createUserMessage 同契约）')
      t.eq(isHumanMessage(msg), false, 'worldbook 消息不算用户本人输入')
      t.eq(isWorldbookMessage(msg), true, 'isWorldbookMessage 识别世界书发言')
      t.eq(isHumanMessage({ role: 'user', content: [], source: { kind: 'user' } }), true, '只有 source.kind=user 才算用户本人输入')
      t.eq(isHumanMessage({ role: 'user', content: [], source: { kind: 'retry' } }), false, 'retry 消息不算用户输入')
      let threw = false
      try {
        buildWorldbookMessage({ text: '   ', summary: 'x' })
      } catch {
        threw = true
      }
      t.eq(threw, true, '空正文不能发出')
      const wrapped = delegatedInstruction({ instruction: '按任务书执行。', group: { gid: '01', name: '天使卷' }, modeLabel: '全量运行' })
      t.ok(wrapped.startsWith('【世界全书助手 · 面板受用户委托发言】'), '发言正文显式写明委托身份（模型能看到）')
      t.ok(wrapped.includes('目标组 01（天使卷）') && wrapped.includes('方案：全量运行'), '正文带目标组与方案')
      t.ok(wrapped.includes('不是用户本人手打的'), '正文说明不是用户本人键入')
    }

    /* ── ② 走真实面板路由：生成任务书并发言 ────────────────────────── */
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-host-speak-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })

      const sessionId = 'session-host-speak'
      const followups = []
      const agent = {
        id: sessionId,
        session: { header: { id: sessionId, cwd } },
        followup(message) {
          followups.push(message)
        },
      }
      const agents = { get(id) { return id === sessionId ? agent : null } }
      const plugin = await bootPlugin({
        dataDir,
        withConnection: true,
        config: { layout: 'v2' },
        sessions: { async get(id) { return { header: { id, cwd } } } },
        agents,
      })
      const route = plugin.panelRoutes[0]
      t.ok(Boolean(route), '面板路由已注册')
      if (!route) return
      const post = async (body, sid = sessionId) => {
        const response = await route.fetch({ method: 'POST', body: { sessionId: sid, ...body }, headers: {} })
        const json = await response.json()
        return { status: response.status, body: json, data: json?.result ?? json }
      }

      // 未确认来源 → 既有闸门拦住，且没有发言。
      const blocked = await post({ action: 'delegate', mode: 'full', requestId: 'req-blocked' })
      t.eq(blocked.body.ok, false, '没有来源清单时 delegate 被拒（不绕过确认闸门）')
      t.eq(followups.length, 0, '被拒时没有向会话发言')
      t.eq(fs.existsSync(path.join(dataDir, 'delegations.json')), false, '被拒时没有写委托台账')

      // 载入一份来源并确认。
      const inbox = path.join(cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const scan = await post({ action: 'scan' })
      t.eq(scan.body.ok, true, 'scan 成功')
      const entries = scan.data.inventory?.entries ?? []
      const selected = entries.filter((entry) => entry.selectable !== false).map((entry) => entry.id)
      const confirm = await post({ action: 'confirm', selected })
      t.eq(confirm.body.ok, true, 'confirm 成功')

      const reqId = 'req-first-click'
      const delegated = await post({ action: 'delegate', mode: 'full', requestId: reqId })
      t.eq(delegated.body.ok, true, 'delegate 成功')
      t.eq(delegated.data.spoken, true, '回执 spoken=true')
      t.eq(delegated.data.sourceKind, 'worldbook', '回执 sourceKind=worldbook')
      t.ok(String(delegated.data.runId ?? '').startsWith('run-'), '回执带 runId')
      t.ok(String(delegated.data.taskPath ?? '').includes('任务书'), 'delegate 同时生成了任务书')
      t.eq(followups.length, 1, '向会话发言一次')
      const msg = followups[0]
      t.eq(msg?.id, delegated.data.messageId, '发言消息 id 与回执一致')
      t.eq(msg?.role, 'user', '消息 role=user')
      t.eq(msg?.source?.kind, 'worldbook', '消息 source.kind=worldbook（不是 user）')
      t.eq(msg?.source?.author, 'plugin', '消息 author=plugin')
      t.eq(msg?.source?.runId, delegated.data.runId, '消息带 runId')
      t.eq(msg?.source?.form, 'notice', '消息 form=notice')
      t.ok(String(msg?.content?.[0]?.text ?? '').includes('面板受用户委托'), '正文带委托署名')
      t.ok(String(msg?.content?.[0]?.text ?? '').includes('任务书'), '正文指向任务书')

      // 委托/发言台账落在 dataDir（工作区之外）。
      const delegationsFile = path.join(dataDir, 'delegations.json')
      const utterancesFile = path.join(dataDir, 'utterances.jsonl')
      t.eq(fs.existsSync(delegationsFile), true, '委托台账在 dataDir')
      t.eq(fs.existsSync(utterancesFile), true, '发言台账在 dataDir')
      const stored = JSON.parse(fs.readFileSync(delegationsFile, 'utf8'))
      t.eq(stored.length, 1, '台账记了一条委托')
      t.eq(stored[0].runId, delegated.data.runId, '台账 runId 对齐')
      t.eq(stored[0].sessionId, sessionId, '台账记了会话 id')
      t.eq(stored[0].sourceKind, 'worldbook', '台账记了发言身份')
      const utterances = fs.readFileSync(utterancesFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
      t.eq(utterances.length, 1, '发言台账记了一条')
      t.eq(utterances[0].messageId, delegated.data.messageId, '发言台账 messageId 对齐')
      t.eq(utterances[0].runId, delegated.data.runId, '发言台账 runId 对齐')

      // 同 requestId 重试（HTTP 重试/双击）→ 不重复发言。
      const again = await post({ action: 'delegate', mode: 'full', requestId: reqId })
      t.eq(again.body.ok, true, '重复 requestId 仍成功')
      t.eq(again.data.deduplicated, true, '重复 requestId 标 deduplicated')
      t.eq(again.data.runId, delegated.data.runId, '重复 requestId 返回同一 runId')
      t.eq(followups.length, 1, '重复 requestId 没有再次发言')
      t.eq(JSON.parse(fs.readFileSync(delegationsFile, 'utf8')).length, 1, '重复请求不新增台账')

      // 状态查询能看到上次委托。
      const status = await post({ action: 'status' })
      t.eq(status.body.ok, true, 'status 成功')
      t.eq(status.data.delegation?.runId, delegated.data.runId, 'status 带上次委托')
      t.eq(status.data.delegation?.status, 'sent', '上次委托状态 sent')
      t.eq(status.data.delegation?.sourceKind, 'worldbook', 'status 的委托身份 is worldbook')

      // 没有活 Agent → AGENT_UNAVAILABLE，且不发言。
      const noAgent = await post({ action: 'delegate', mode: 'full', requestId: 'req-no-agent' }, 'session-cold')
      t.eq(noAgent.body.ok, false, '冷会话 delegate 被拒')
      t.eq(noAgent.body.code, 'AGENT_UNAVAILABLE', '错误码 AGENT_UNAVAILABLE')
      t.eq(followups.length, 1, '冷会话不向任何会话发言')

      // agent.followup 抛错：映射为 AGENT_UNAVAILABLE，不写委托/发言台账。
      const originalFollowup = agent.followup
      agent.followup = () => { throw new Error('模拟投递失败') }
      let thrown = null
      try {
        thrown = await post({ action: 'delegate', mode: 'full', requestId: 'req-followup-throws' })
      } finally {
        agent.followup = originalFollowup
      }
      t.eq(thrown.body.ok, false, 'followup 抛错时 delegate 被拒')
      t.eq(thrown.body.code, 'AGENT_UNAVAILABLE', 'followup 抛错映射 AGENT_UNAVAILABLE')
      t.eq(followups.length, 1, 'followup 抛错不增加发言')
      t.eq(JSON.parse(fs.readFileSync(delegationsFile, 'utf8')).length, 1, 'followup 抛错不新增委托台账')

      // 取消委托 → 状态变 canceled。
      const canceled = await post({ action: 'delegate_cancel', runId: delegated.data.runId })
      t.eq(canceled.body.ok, true, 'delegate_cancel 成功')
      t.eq(canceled.data.canceled, true, 'canceled=true')
      t.eq(canceled.data.delegation?.status, 'canceled', '取消后 status=canceled')
      const status2 = await post({ action: 'status' })
      t.eq(status2.data.delegation?.status, 'canceled', 'status 反映 canceled')

      // 客户端 0.3 适配 + 发言入口的静态守卫。
      const clientSrc = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
      t.includes(clientSrc, 'desktopFiles', '客户端使用 0.3 的 remote.desktopFiles')
      t.includes(clientSrc, 'openPathViaDesktopFiles', '客户端有 desktopFiles 分支')
      t.includes(clientSrc, 'openWorkspacePath', '客户端保留旧 session.openWorkspacePath 回退')
      t.includes(clientSrc, 'remote.desktopFiles', '客户端可选注入 remote.desktopFiles（旧宿主回调不执行、走回退）')
      t.includes(clientSrc, "run('delegate',", '客户端有委托发言调用点')
      t.includes(clientSrc, "tr('委托并运行任务'", '客户端有「委托并运行任务」按钮')
      t.includes(clientSrc, "tr('生成并复制指令'", '客户端有「生成并复制指令」按钮')
      t.includes(clientSrc, 'copy(COPY_LAUNCH, nextInstruction)', '生成任务书成功后自动复制启动指令')
      t.notOk(clientSrc.includes("copyLabel(COPY_LAUNCH, '复制指令')"), '旧「复制指令」独立按钮已移除')
      t.notOk(clientSrc.includes("tr('委托并开始'"), '旧「委托并开始」按钮已替换')
      t.eq(clientSrc.includes("run('delegate_cancel',"), false, '客户端不再显示取消委托按钮（后端 delegate_cancel 能力保留）')

      // Host 完整注册：没有 agents 可选服务时，工具与面板路由仍应完整注册。
      const pluginNoAgents = await bootPlugin({
        dataDir: path.join(tmp, '插件数据-无agents'),
        withConnection: true,
        config: { layout: 'v2' },
      })
      t.eq(pluginNoAgents.order.length, 20, '没有 agents 服务时仍完整注册 20 个 wb_* 工具')
      t.eq(pluginNoAgents.panelRoutes.length, 1, '没有 agents 服务时仍注册面板路由')
    } finally {
      try {
        closeAllStores()
      } catch {
        /* ignore */
      }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
