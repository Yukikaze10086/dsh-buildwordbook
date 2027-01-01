// 面板「委托并运行任务」的 Host 实现（2.2.2）。
//
// 流程：校验来源 → 生成任务书（buildTask，同时绑定目标组）→ 以 worldbook 身份
//       向当前会话的活 Agent 发言（agent.followup）→ 记委托/发言台账。
//
// 身份红线：
//   · 只用 agent.followup(buildWorldbookMessage(...))，**绝不**调
//     sessionController.prompt / remote.session.prompt（那些落成 source.kind='user'，等于冒充用户）；
//   · 只向“已存在且活着的 Agent”发言；冷会话直接报 AGENT_UNAVAILABLE，不偷偷加载/代答；
//   · 委托不扩权：features.json、确认来源、选组等既有闸门不变，插件消息不构成用户授权。

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { CODES, wbError } from '../../kernel/index.mjs'
import { WORLDBOOK_SOURCE_KIND, buildWorldbookMessage, delegatedInstruction } from '../../domain/experts/index.mjs'
import { resolveRunTier } from '../../domain/policy/index.mjs'
import { portOf } from '../../ports/index.mjs'


function requestIdOf(body) {
  const raw = body?.requestId
  return typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, 200) : null
}

function requireDataDir(config) {
  const dataDir = config?.dataDir
  if (!dataDir || typeof dataDir !== 'string') {
    throw wbError(CODES.CONTROL_DIR_UNSAFE, '插件数据目录缺失，无法记录委托与发言。', {
      hint: '请检查插件配置的 dataDir（必须在工作区之外）；不要用工作区里的文件代替。',
    })
  }
  return dataDir
}

function receiptOf(record, extra = {}) {
  return {
    ok: true,
    spoken: record.spoken === true || (record.spoken !== false && record.status === 'sent'),
    sourceKind: WORLDBOOK_SOURCE_KIND,
    runId: record.runId,
    requestId: record.requestId ?? null,
    sessionId: record.sessionId ?? null,
    status: record.status,
    createdAt: record.createdAt ?? null,
    summary: record.summary ?? null,
    messageId: record.messageId ?? null,
    instruction: record.instruction ?? '',
    taskPath: record.taskPath ?? null,
    group: record.group ?? null,
    mode: record.mode ?? null,
    effectiveMode: record.effectiveMode ?? null,
    modeLabel: record.modeLabel ?? null,
    effectiveLabel: record.effectiveLabel ?? null,
    tier: record.tier ?? null,
    tierLabel: record.tierLabel ?? null,
    experts: record.experts ?? { curator: false, optimizer: false },
    expertsLabel: record.expertsLabel ?? '',
    orchestration: record.orchestration ?? 'message',
    spokenByHost: record.spoken !== false && record.status === 'sent',
    childIds: Array.isArray(record.childIds) ? record.childIds : [],
    handoffPath: record.handoffPath ?? null,
    ledgerPath: record.ledgerPath ?? null,
    precheck: record.precheck ?? null,
    taskChars: record.taskChars ?? null,
    quick: record.quick ?? null,
    ...extra,
  }
}

/**
 * 面板点击「委托并运行任务」：生成任务书并发言一次。
 * @param {object} options
 * @param {object} options.context 面板流水线的 rw context（已带会话绑定）
 * @param {object} options.body 面板请求体（mode / group / requestId）
 * @param {object} options.config 插件配置（含 dataDir）
 * @param {object|null} options.agents Host 的 agents 服务（需要 get(sessionId) → Agent）
 * @returns {object} 回执（同时是面板 result 的数据体）
 */
export async function delegateStart({ context, body = {}, config, agents = null, hostMonitor = null } = {}) {
  const dataDir = requireDataDir(config)
  const requestId = requestIdOf(body)

  // 幂等：同一次点击的 HTTP 重试/双击只发言一次。
  if (requestId) {
    const existing = portOf('experts').findDelegationByRequestId(dataDir, requestId, context?.sessionId ?? null)
    if (existing) return receiptOf(existing, { deduplicated: true })
  }

  const sessionId = context?.sessionId ?? null
  if (!sessionId) {
    throw wbError(CODES.AGENT_UNAVAILABLE, '没有可信会话 id，面板不能向任何会话发言。', {
    hint: '从 DSH 会话里打开世界书面板再点「委托并运行任务」。',
    })
  }
  const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : null
  if (!agent || typeof agent.followup !== 'function') {
    throw wbError(CODES.AGENT_UNAVAILABLE, '当前会话没有活动中的 agent，无法发言。', {
    hint: '先在 DSH 里打开并激活这个会话（或等它加载完）再点「委托并运行任务」；面板不会替用户冷启动会话。',
      data: { sessionId },
    })
  }

  // 先确认活动宿主，再提交任务书/交接包等副作用（W04）。
  const task = portOf('workflows').buildTask(context, {
    mode: body?.mode ?? 'full',
    group: body?.group ?? null,
    settingsOverride: body?.settingsOverride ?? null,
    experts: body?.experts ?? null,
  })
  const precheck = portOf('sources').precheckWorkspace(context)

  const runId = portOf('experts').newRunId()
  const runPlan = resolveRunTier({ mode: task.mode, experts: task.experts ?? body?.experts ?? null })
  const tierLabel = task.tierLabel ?? runPlan.tierLabel
  const tier = task.tier ?? runPlan.tier
  const experts = task.experts ?? runPlan.experts
  const expertsLabel = task.expertsLabel ?? runPlan.expertsLabel
  const cwd = context?.paths?.cwd ?? context?.cwd ?? process.cwd()
  const expertRun = tier === 'full-power' || tier === 'optimize'
  let quickMark = null
  let quickTicket = null
  if (tier === 'quick') {
    // 快速模式：先领 20 分钟工作区操作票（可续一次），再写隔离标记/发消息；被占就停，不生成正文。
    quickTicket = portOf('tickets').claimWorkspaceTicket({
      context,
      sessionId,
      intent: { op: 'quick-workspace', summary: `快速任务 ${runId}（目标组 ${task.group?.gid ?? '?'}）` },
    })
    if (!quickTicket?.granted) {
      throw wbError(CODES.TICKET_HELD, '另一项快速任务正在运行并持有本工作区的操作票；请等它结束后再委托。', {
        hint: `你已进入工作区操作票排队（第 ${quickTicket?.queuePosition ?? '?'} 位）；快速模式同一工作区只允许一个写者，避免快速产物互相覆盖。`,
        data: { ticket: { scope: 'workspace', queuePosition: quickTicket?.queuePosition ?? null, holder: quickTicket?.holder ?? null } },
      })
    }
    quickMark = portOf('workflows').markQuickRun(context, { runId, sessionId, taskPath: task.taskPath, group: task.group ?? null })
  }
  let text = ''
  let promptText = task.instruction
  let message = null
  let summary = `开始执行世界书任务（${task.effectiveLabel}）`
  let orchestration = 'message'
  let spoken = true
  let monitorRecord = null
  let childIds = []
  let handoffPath = null
  let ledgerPath = null
  let handoff = null
  const markSending = () => portOf('experts').replaceDelegation(dataDir, {
    runId,
    requestId,
    sessionId,
    cwd: context?.paths?.cwd ?? null,
    group: task.group ?? null,
    mode: task.mode,
    effectiveMode: task.effectiveMode,
    modeLabel: task.modeLabel ?? null,
    effectiveLabel: task.effectiveLabel ?? null,
    tier,
    tierLabel,
    experts,
    expertsLabel,
    orchestration,
    handoffPath,
    ledgerPath,
    precheck,
    taskPath: task.taskPath ?? null,
    status: 'sending',
    createdAt: new Date().toISOString(),
  })

  const appendPanelLine = (line) => {
    try {
      fs.mkdirSync(dataDir, { recursive: true })
      fs.appendFileSync(path.join(dataDir, 'panel-requests.log'), `${line}\n`, 'utf8')
    } catch {
      /* 日志失败不影响回执 */
    }
  }

  if (expertRun) {
    const sourceSnapshot = portOf('experts').buildManifestSnapshot({
      cwd,
      manifestPath: task.manifestPath,
      groupId: task.group?.gid ?? null,
    })
    handoff = portOf('experts').writeHandoff({
      cwd,
      taskPath: task.taskPath,
      runId,
      sessionId,
      group: task.group ?? null,
      mode: task.mode,
      tier,
      tierLabel,
      experts,
      expertsLabel,
      taskChars: task.taskChars ?? null,
      instruction: task.instruction,
      manifestPath: task.manifestPath,
      manifestSha256: sourceSnapshot.manifestSha256,
      manifestDigest: sourceSnapshot.manifestDigest,
      docsDir: task.dirs?.docs ?? null,
      draftDir: task.draftDir ?? null,
      sources: sourceSnapshot.sources,
      contract: task.contract ?? null,
    })
    handoffPath = handoff.relPath
    ledgerPath = handoff.data.ledgerPath
    const handoffSha256 = crypto.createHash('sha256').update(fs.readFileSync(path.resolve(cwd, handoffPath))).digest('hex')
    portOf('experts').registerTrustedHandoff(dataDir, {
      handoffPath,
      handoffSha256,
      runId,
      group: task.group ?? null,
      taskPath: task.taskPath ?? null,
      ownerSessionId: sessionId,
    })

    // 2026-12-22：父代理编排模式。Host 不再替父代理选择/启动专家；只把
    // 交接包与规划要求发言给当前父会话，由父代理阅读后调用 wb_expert_start。
    orchestration = 'parent-planner'
    const plannerLines = [
      `你是本次世界书任务的父代理与唯一总编排者（runId ${runId}）。`,
      `目标内容组：${task.group?.gid ?? '?'} · ${task.group?.name ?? '?'}；专家：${expertsLabel || '无'}；运行方案：${task.effectiveLabel}。`,
      task.temporaryGroup
        ? `本次已确认来源跨多个组；Host 已创建临时组 ${task.temporaryGroup.gid} · ${task.temporaryGroup.name}（temp），产物独立存放，不写入任何来源组。任务完成后请询问用户是否转正（wb_groups{action:"promote",gid:"${task.temporaryGroup.gid}"}）。`
        : '',
      `请先阅读任务书（${task.taskPath}）、用户给出的工作提示词和交接包（${handoffPath}），判断任务是否符合面板预设；不符合时调整输出格式/任务结构/专家分工，但不得增删已确认来源、不得改 canon、不得改面板运行方案与引文/校验设置。`,
      '请核验来源 role 标签、本地工作区和数据库状态；能安全修正的按插件工具规则修正并留审计，无法修复则停下报告。',
      '规划完成后，使用 DSH 原生子代理激活工具（通过本插件的 wb_expert_start）启动专家子代理；不要自行假定 Host 已自动启动：',
      experts.curator
        ? `  1) 先调用 wb_expert_start({ role: 'curator', handoffPath: '${handoffPath}', plan: '<你的整理规划>' })；`
        : '',
      experts.curator && experts.optimizer
        ? `  2) 收到整理专家完成信号并读取其报告（报告须 finalized）后，再调用 wb_expert_start({ role: 'optimizer', handoffPath: '${handoffPath}', plan: '<你的优化规划>' })；`
        : !experts.curator && experts.optimizer
          ? `  1) 调用 wb_expert_start({ role: 'optimizer', handoffPath: '${handoffPath}', plan: '<你的优化规划>' })；`
          : '',
      '后续裁决清单由 Host 交付用户；用户确认后 Host 会告知你，由你把裁决结果转交 optimizer。',
      '专家子代理是空白新上下文，不继承你的聊天记录；你的计划通过 plan 参数与交接包传递。',
    ].filter(Boolean)
    const plannerInstruction = plannerLines.join('\n')
    text = delegatedInstruction({
      instruction: plannerInstruction,
      group: task.group,
      modeLabel: task.effectiveLabel,
      tierLabel,
      expertsLabel,
    })
    summary = `已委托父代理编排世界书任务（${task.effectiveLabel}）`
    message = buildWorldbookMessage({
      text,
      summary,
      runId,
      taskId: 'taskbook',
      author: 'plugin',
    })
    try {
      markSending()
      agent.followup(message)
    } catch (error) {
      portOf('experts').removeDelegation(dataDir, runId)
      throw wbError(CODES.AGENT_UNAVAILABLE, `向会话发言失败：${error?.message ?? String(error)}`, {
        hint: '会话可能在关闭/交接中；等会话恢复后再试，或改用「生成并复制指令」后手动粘贴。',
        data: { sessionId, taskPath: task.taskPath, handoffPath },
      })
    }
    spoken = true

  } else {
    text = delegatedInstruction({
      instruction: task.instruction,
      group: task.group,
      modeLabel: task.effectiveLabel,
      tierLabel,
      expertsLabel,
    })
    promptText = text
    message = buildWorldbookMessage({
      text,
      summary,
      runId,
      taskId: 'taskbook',
      author: 'plugin',
    })
    try {
      if (hostMonitor && typeof hostMonitor.activate === 'function') {
        monitorRecord = hostMonitor.activate({
          agent,
          sessionId,
          runId,
          mode: task.mode,
          experts,
          messageId: message.id,
          onRelease: tier === 'quick' ? ({ reason }) => {
            let validation = null
            try {
              portOf('tickets').releaseWorkspaceTicket({
                context,
                sessionId,
                committed: reason === 'turn-end',
                reason,
                diff: `快速任务 ${runId} 结束（${reason}）`,
              })
            } catch { /* 放票失败不阻断校验 */ }
            if (reason === 'turn-end') {
              try {
                validation = portOf('workflows').validateQuickProducts(context, { runId })
                appendPanelLine(`${new Date().toISOString()} QUICK-VALIDATE run=${runId} session=${sessionId} ok=${validation.ok} products=${validation.products.length} issues=${validation.issues.length} warning=${validation.warningFile ?? '-'}`)
              } catch (error) {
                appendPanelLine(`${new Date().toISOString()} QUICK-VALIDATE run=${runId} session=${sessionId} error=${String(error?.message ?? error)}`)
              }
            }
          } : null,
        })
      }
    } catch {
      monitorRecord = null
    }
    try {
      markSending()
      agent.followup(message)
    } catch (error) {
      portOf('experts').removeDelegation(dataDir, runId)
      try {
        if (hostMonitor && typeof hostMonitor.release === 'function') hostMonitor.release(sessionId, 'followup-failed')
      } catch {
        /* ignore */
      }
      if (tier === 'quick' && !(hostMonitor && typeof hostMonitor.release === 'function')) {
        try { portOf('tickets').releaseWorkspaceTicket({ context, sessionId, committed: false, reason: 'followup-failed' }) } catch { /* ignore */ }
      }
      throw wbError(CODES.AGENT_UNAVAILABLE, `向会话发言失败：${error?.message ?? String(error)}`, {
        hint: '会话可能在关闭/交接中；等会话恢复后再试，或改用「生成并复制指令」后手动粘贴。',
        data: { sessionId, taskPath: task.taskPath },
      })
    }
  }

  // 控制面 DB：记录本次运行与专家阶段任务；失败不阻断委托。
  try {
    portOf('workflows').recordDelegateRun({ dataDir, cwd: context?.paths?.cwd ?? context?.cwd ?? process.cwd(), runId, sessionId, task: { ...task, handoffPath: typeof handoffPath === 'string' ? handoffPath : null, handoffSha256: typeof handoffSha256 === 'string' ? handoffSha256 : null } })
  } catch {
    /* run 清单记录失败不阻断真实委托 */
  }
  const now = new Date().toISOString()
  const record = {
    runId,
    requestId,
    sessionId,
    cwd: context?.paths?.cwd ?? null,
    group: task.group ?? null,
    mode: task.mode,
    effectiveMode: task.effectiveMode,
    modeLabel: task.modeLabel ?? null,
    effectiveLabel: task.effectiveLabel ?? null,
    tier: runPlan.tier,
    tierLabel,
    experts,
    expertsLabel,
    orchestration,
    spoken,
    childIds,
    handoffPath,
    ledgerPath,
    precheck,
    monitor: monitorRecord ?? null,
    quick: quickMark ? { dir: task.quickDir ?? null, marker: task.quickMarker ?? null, markerFile: quickMark.markerFile ?? null, ticketId: quickTicket?.ticketId ?? null, expiresAt: quickTicket?.expiresAt ?? null, ttlMs: quickTicket?.ttl ?? null } : null,
    taskPath: task.taskPath ?? null,
    taskChars: task.taskChars ?? null,
    instruction: text || promptText,
    summary,
    sourceKind: WORLDBOOK_SOURCE_KIND,
    author: 'plugin',
    messageId: message?.id ?? null,
    status: spoken ? 'sent' : 'delegated',
    createdAt: now,
  }
  portOf('experts').replaceDelegation(dataDir, record)
  if (message) {
    portOf('experts').appendUtterance(dataDir, {
      at: now,
      runId,
      sessionId,
      taskId: 'taskbook',
      messageId: message.id,
      sourceKind: WORLDBOOK_SOURCE_KIND,
      author: 'plugin',
      form: message.source.form,
      summary,
      chars: text.length,
      instruction: text,
    })
  }
  appendPanelLine(
    `${now} DELEGATE run=${runId} session=${sessionId} task=${task.taskPath} chars=${(text || promptText || '').length}` +
      ` orchestration=${orchestration}${childIds.length ? ` children=${childIds.join(',')}` : ''}` +
      `${message ? '' : ' spoken=false'}`,
  )
  return receiptOf(record)
}

/**
 * 面板「取消委托」：标记最近一次（或指定 runId 的）委托为 canceled。
 * 本版没有自动接力；取消只阻止插件再为这次委托发后续消息（当前已发出的一轮由用户/宿主停止）。
 * @param {object} options
 * @param {object} options.context
 * @param {object} options.body
 * @param {object} options.config
 * @returns {object}
 */
export function delegateCancel({ context = null, body = {}, config } = {}) {
  const dataDir = requireDataDir(config)
  const runId = typeof body?.runId === 'string' && body.runId.trim() ? body.runId.trim() : null
  const sessionId = context?.sessionId ?? null
  const record = portOf('experts').cancelDelegation(dataDir, { sessionId, runId })
  return {
    ok: true,
    canceled: Boolean(record),
    delegation: record ? receiptOf(record) : null,
    note: record
      ? '已标记取消：插件不会再为这次委托发下一条消息（当前进行中的一轮请在会话里停止）。'
      : '没有找到可取消的委托。',
  }
}
