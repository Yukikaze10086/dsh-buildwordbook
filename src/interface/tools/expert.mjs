// 父代理/优化专家可用的 Host 编排工具实现（2026-12-22）。
//
// 父代理是编排者：它调用 start(role=curator|optimizer) 启动空白专家子代理，并在用户确认后
// start(role=completer)；optimizer 可以调用 start(role=helper) 派生一次性推演助手。工具内部仍走
// DSH 原生 subagents.startActivation；Host 负责交接包、组绑定、服务组、名额释放。
import { bindSession } from '../../application/workspace/index.mjs'
import { buildTask, consumeCompleterGrant, nextPageTask, recordExpertReleased, recordExpertStarted, recordPageBuilderFinished, recordPageBuilderStarted, verifyCompleterGrant, loadPanelSettings, resolveChildModelRoute, templateForProfile } from '../../application/workflows/index.mjs'
import { CODES, wbError } from '../../kernel/index.mjs'
import { findTrustedHandoff, markTrustedHandoffStarted, newRunId, registerTrustedHandoff, rememberTrustedHandoff, readTaskSteps, recordExpertBudget, recordExpertCheckpoint, recordExpertStep, recordExpertWaiting, recordOptimizerRestart, settleExpertWaiting, readExpertRecovery, recordExpertUsage, resumeExpertRun } from '../../application/experts/index.mjs'
import {
  buildManifestSnapshot,
  buildCompleterTaskPrompt,
  buildCuratorTaskPrompt,
  buildOptimizerTaskPrompt,
  loadHandoffFile,
  readCuratorFinalization,
  writeHandoff,
} from '../../application/experts/index.mjs'
import { ensurePageDraft, profileSkillFor } from '../../application/pages/index.mjs'
import { planSourceBudget } from '../../domain/sources/index.mjs'
import { roleOfPreset, UNKNOWN_ROLE } from '../../domain/policy/index.mjs'

const ACTIVE_CHILDREN = new Map()

function fsPortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function hashPortOf(context) {
  const port = context?.ports?.hash
  if (!port?.sha256) throw new Error('缺少哈希端口（context.ports.hash）。')
  return port
}

function startSignal(exec) {
  const signal = exec?.signal
  if (signal && typeof signal.throwIfAborted === 'function') return signal
  // 仅测试桩/嵌入调用可能没有 exec.signal；真实 DSH ToolExecution 必带可取消 signal。
  return new AbortController().signal
}


/** 专家子代理模型路由：读取面板设置 modelRoutes（按角色优先，其次子代理默认）；只设置 agentOptions，不伪造宿主其他字段。 */
function childModelAgentOptions(context, role) {
  try {
    const settings = loadPanelSettings(context.paths).settings
    const route = resolveChildModelRoute(settings, role)
    if (!route || !route.provider || !route.model) return {}
    return {
      agentOptions: {
        provider: route.provider,
        model: route.model,
        ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
      },
    }
  } catch {
    return {}
  }
}

function textOfResult(result) {
  if (typeof result === 'string') return result
  if (!result || typeof result !== 'object') return ''
  if (typeof result.output === 'string') return result.output
  if (typeof result.text === 'string') return result.text
  if (typeof result.content === 'string') return result.content
  const message = result.message ?? result.result ?? null
  if (typeof message === 'string') return message
  if (message && Array.isArray(message.content)) {
    return message.content.map((block) => (typeof block?.text === 'string' ? block.text : '')).filter(Boolean).join('\n')
  }
  try {
    return JSON.stringify(result)
  } catch {
    return ''
  }
}

function callerPreset(presetOfAgent, exec) {
  try {
    return presetOfAgent?.(exec?.agent) ?? null
  } catch {
    return '__unknown__'
  }
}

function verifyTrustedStartHandoff({ cwd, dataDir, handoffPath, context, role = null }) {
  if (!handoffPath) return
  const abs = fsPortOf(context).resolve(cwd, handoffPath)
  const rel = fsPortOf(context).relative(cwd, abs).replace(/\\/g, '/')
  const trusted = findTrustedHandoff(dataDir, rel)
  if (!trusted) {
    throw wbError(CODES.EXPERT_UNAVAILABLE, '交接包没有 Host 可信冻结记录，不能启动专家。', {
      hint: '请通过面板「委托并运行任务」重新生成交接包；不要手工改交接文件或复用旧路径。',
      data: { handoffPath: rel },
    })
  }
  let actual = null
  try {
    actual = hashPortOf(context).sha256(fsPortOf(context).readFileSync(abs))
  } catch {
    actual = null
  }
  if (!actual || actual !== trusted.handoffSha256) {
    throw wbError(CODES.EXPERT_UNAVAILABLE, '交接包内容与 Host 冻结哈希不一致（运行期间被改写）。', {
      hint: '不要编辑交接包；请重新委托并重新启动专家。',
      data: { handoffPath: rel, expected: trusted.handoffSha256 ?? null, actual },
    })
  }
  if (trusted.group && String(trusted.group) !== String(context.groupId)) {
    throw wbError(CODES.GROUP_FORBIDDEN, `交接包属于组 ${trusted.group}，当前组是 ${context.groupId}。`, {
      data: { expected: trusted.group, current: context.groupId, handoffPath: rel },
    })
  }
  if (role === 'curator' && Array.isArray(trusted.startedRoles) && trusted.startedRoles.includes('curator')) {
    throw wbError(CODES.EXPERT_UNAVAILABLE, '该交接包已经启动过整理专家，不能把旧交接包再次当作新一轮接续。', {
      hint: '请重新委托生成新的 runId 与交接包。',
      data: { handoffPath: rel, runId: trusted.runId ?? null },
    })
  }
  rememberTrustedHandoff(abs, trusted.handoffSha256)
  if (role === 'curator' || role === 'optimizer') markTrustedHandoffStarted(dataDir, rel, role)
}

function safeHelperName(label) {
  const base = String(label ?? '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20)
  return `${base || 'helper'}-${Date.now().toString(36)}`.slice(0, 32)
}

function ensureDirFor(file, fsPort) {
  fsPort.mkdirp(fsPort.dirname(file))
}

function saveRestartRecord({ context, handoffPath, role, runId, reason = 'release' }) {
  try {
    const handoff = handoffPath ? loadHandoffFile(context.cwd, handoffPath) : null
    const saved = recordOptimizerRestart(context, {
      runId,
      handoffPath,
      role,
      reason,
      ledgerPath: handoff?.ledgerPath ?? null,
      curatorReportPath: handoff?.curatorReportPath ?? null,
    })
    return saved?.file ?? null
  } catch {
    return null
  }
}

function trackChild({ context = null, started, role, keepAlive, handoffPath, runId, plan = '', outputPath = null, onResult = null, onError = null, rootSessionId = null, groupId = null, dataDir = null }) {
  const record = {
    childId: started.childId ?? null,
    name: started.name ?? null,
    role,
    keepAlive: Boolean(keepAlive),
    rootSessionId: rootSessionId ?? null,
    groupId: groupId ? String(groupId) : null,
    handoffPath: handoffPath ?? null,
    runId: runId ?? null,
    outputPath,
    startedAt: new Date().toISOString(),
    dispose: typeof started.dispose === 'function' ? started.dispose : null,
    result: started.result ?? null,
  }
  if (context && runId) {
    try {
      recordExpertStep(context, { runId, role, childId: record.childId, name: record.name, status: 'started', handoffPath: record.handoffPath, outputPath, plan, keepAlive })
      recordExpertCheckpoint(context, { runId, role, childId: record.childId, step: 'started', note: String(plan ?? '').slice(0, 200) })
    } catch {
      /* 步骤记录失败不阻断启动 */
    }
    if (role === 'curator' || role === 'optimizer') {
      try {
        recordExpertStarted({
          dataDir,
          cwd: context.cwd,
          runId,
          role,
          childId: record.childId,
          handoffPath: record.handoffPath,
        })
      } catch {
        /* 任务清单记录失败不阻断专家启动 */
      }
    }
  }
  ACTIVE_CHILDREN.set(record.childId ?? record.name, record)
  if (started.result && typeof started.result.then === 'function') {
    Promise.resolve(started.result)
      .then(async (result) => {
        if (typeof onResult === 'function') {
          try {
            await onResult(result)
          } catch {
            /* 文档落盘失败不阻断释放 */
          }
        }
        if (context && runId) {
          try {
            const usage = result?.usage ?? result?.usageStats ?? result?.meta?.usage ?? result?.message?.usage ?? result?.stats?.usage ?? null
            recordExpertUsage(context, { runId, role, childId: record.childId, usage })
          } catch { /* usage 记录失败不阻断 */ }
        }
        if (context && runId && !record.keepAlive) {
          try { recordExpertWaiting(context, { runId, role, childId: record.childId, reason: role === 'enhancement-page-builder' ? 'awaiting-user-review' : 'result-ready' }) } catch { /* wait 记录失败不阻断 */ }
        }
      })
      .catch((error) => {
        if (typeof onError === 'function') {
          try { onError(error) } catch { /* 失败记录不阻断释放 */ }
        }
      })
      .finally(() => {
        if (context && runId && !record.keepAlive) {
          try {
            recordExpertStep(context, { runId, role, childId: record.childId, name: record.name, status: 'completed', handoffPath: record.handoffPath, outputPath })
          } catch {
            /* ignore */
          }
        }
        if (!record.keepAlive) {
          try {
            const p = record.dispose?.()
            if (p && typeof p.catch === 'function') p.catch(() => {})
          } catch {
            /* ignore */
          }
          ACTIVE_CHILDREN.delete(record.childId ?? record.name)
          if (dataDir && rootSessionId) {
            const stillActive = [...ACTIVE_CHILDREN.values()].some((child) => child.rootSessionId === rootSessionId)
            if (!stillActive) {
              try {
                context.ports.runtime.softReleaseServiceGroup({ dataDir, sessionId: rootSessionId, reason: 'expert-chain-complete' })
              } catch {
                /* 服务组软释放失败不影响子代理清理 */
              }
            }
          }
        }
      })
  }
  return record
}

async function startSourceReaderChild({
  subagents,
  exec,
  dataDir,
  context,
  rootSessionId,
  plan = '',
  args = {},
  source,
  from = null,
  to = null,
  sliceHash = null,
  label = 'source-reader',
  name = null,
}) {
  const prompt = [
    '你是世界书内部来源拆块助手（只读来源 + 写草稿）。',
    `来源：${source}`,
    from != null || to != null ? `行区间：${from ?? 1}-${to ?? '文件末尾'}` : '行区间：整个来源（若超过上下文预算，请分块读取并分批写草稿）。',
    sliceHash ? `分片哈希：sha256:${sliceHash}（相同哈希的分片已由父代理去重，不要重复处理）。` : '',
    '请用 wb_sources{action:"text"} / wb_read 读取指定范围，按实体写拆解草稿（wb_draft_write）；每份草稿正文含 `来源：${source}#起-止`。',
    '禁止写 canon（wb_write/wb_move/wb_delete/wb_restore）、图谱、台账、交接包；禁止启动子代理、shell、web。',
    plan ? `父代理规划：\n${plan}` : '',
    '完成后报告已覆盖行区间、草稿名与未解决/省略项。',
  ].filter(Boolean).join('\n\n')
  const started = await subagents.startActivation({
    provider: 'spawn',
    label: '世界书来源拆块助手',
    name: name ?? `${label}-${Date.now().toString(36)}`,
    parent: exec.agent,
    agentPreset: 'worldbook-source-reader',
    prompt: [{ type: 'text', text: prompt }],
    ...childModelAgentOptions(context, 'source-reader'),
    delivery: 'parent', signal: startSignal(exec),
  })
  if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'source-reader 子代理没有返回 childId。')
  try {
    bindSession(dataDir, started.childId, context.groupId)
  } catch {
    /* ignore */
  }
  context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'source-reader', name: started.name ?? name ?? label })
  trackChild({ context, started, role: 'source-reader', keepAlive: false, handoffPath: args.handoffPath ?? null, runId: args.runId ?? null, plan: plan || `来源拆块 ${source}`, rootSessionId, groupId: context.groupId, dataDir })
  return { childId: started.childId, name: started.name ?? name ?? label, source, from, to, sliceHash }
}

async function startPageBuilderChild({
  subagents,
  exec,
  dataDir,
  context,
  rootSessionId,
  plan = '',
  args = {},
  pageRunId = null,
  pageId,
  profile,
  baseRev = null,
  templateKey = null,
  label = 'enhancement-page-builder',
  name = null,
}) {
  const draft = ensurePageDraft(context, { pageId, profile, baseRev, templateKey, runId: pageRunId })
  const profileTemplate = templateForProfile(profile, templateKey)
  const profileSkill = profileSkillFor(profile, context)
  const prompt = [
    '你是 curator 的专属增强页构建助手（enhancement-page-builder）。',
    `page_id：${draft.pageId}`,
    `profile：${profile}`,
    `base_rev：${baseRev ?? '（curator 未提供；在 draft 中保留 null）'}`,
    `page draft 文件（相对工作区）：${draft.relFile}`,
    profileTemplate?.text ? `本 profile 的设定集模板：\n${profileTemplate.text}` : '',
    profileSkill ? `本 profile 的专属 skill：${profileSkill}（可用时先加载它，遵循其 entry_role/visibility/base_refs 边界）` : '',
    '只读取基座和已确认来源；只使用 wb_page_draft_read / wb_page_draft_write 修改该 page.json。',
    'page-local 静态事实也留在本页，不自动写进基座；引用基座用 base_refs；不要复制基座正文。',
    '禁止写基座 canon（wb_write/wb_move/wb_delete/wb_restore）、图谱、优化台账、交接包；禁止启动其他子代理、shell、web。',
    '无法确定的冲突/缺基座锚点写入 unresolved，交回 curator/optimizer；不要自行裁决。',
    plan ? `curator 的构建规划：\n${plan}` : '',
    '完成后返回 page draft 路径、entries 摘要和 unresolved；不要声称已 finalize 或写入 canon。',
  ].filter(Boolean).join('\n\n')
  const started = await subagents.startActivation({
    provider: 'spawn',
    label: '世界书增强页构建助手',
    name: name ?? `${label}-${Date.now().toString(36)}`,
    parent: exec.agent,
    agentPreset: 'worldbook-enhancement-page-builder',
    prompt: [{ type: 'text', text: prompt }],
    ...childModelAgentOptions(context, 'enhancement-page-builder'),
    delivery: 'parent', signal: startSignal(exec),
  })
  if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'enhancement-page-builder 子代理没有返回 childId。')
  try {
    bindSession(dataDir, started.childId, context.groupId)
  } catch {
    /* ignore */
  }
  context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'enhancement-page-builder', name: started.name ?? name ?? label })
  trackChild({
    context,
    started,
    role: 'enhancement-page-builder',
    keepAlive: false,
    handoffPath: args.handoffPath ?? null,
    runId: pageRunId ?? args.runId ?? null,
    plan: plan || `增强页 ${draft.pageId}`,
    rootSessionId,
    groupId: context.groupId,
    dataDir,
    onResult: () => {
      if (!pageRunId) return
      try {
        recordPageBuilderFinished({
          dataDir,
          cwd: context.cwd,
          runId: pageRunId,
          pageId: draft.pageId,
          childId: started.childId,
          status: 'awaiting_review',
        })
      } catch {
        /* 失败不阻断释放 */
      }
    },
    onError: (error) => {
      if (!pageRunId) return
      try {
        recordPageBuilderFinished({
          dataDir,
          cwd: context.cwd,
          runId: pageRunId,
          pageId: draft.pageId,
          childId: started.childId,
          status: 'failed',
          errorText: String(error?.message ?? error),
        })
      } catch {
        /* 失败不阻断释放 */
      }
    },
  })
  try {
    if (pageRunId) {
      recordPageBuilderStarted({
        dataDir,
        cwd: context.cwd,
        runId: pageRunId,
        pageId: draft.pageId,
        profile,
        baseRev: baseRev ?? draft.data?.base_snapshot_digest ?? null,
        templateKey,
        childId: started.childId,
      })
    }
  } catch {
    /* page 任务记录失败不阻断 builder 启动 */
  }
  return {
    childId: started.childId,
    name: started.name ?? name ?? label,
    pageId: draft.pageId,
    profile,
    baseRev,
    templateKey,
    draftPath: draft.relFile,
  }
}

function makeStartTool(deps) {
  return async (context, args = {}, exec) => {
    const { subagents, dataDir, presetOfAgent, hostMonitor } = deps
    const role = String(args.role ?? '').trim().toLowerCase()
    const preset = callerPreset(presetOfAgent, exec)
    if (roleOfPreset(preset) === UNKNOWN_ROLE) {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '当前会话身份无法识别（未知 preset），拒绝启动专家子代理。', { data: { reason: 'unknown-role' } })
    }
    const callerIsOptimizer = preset === 'worldbook-optimizer'
    const callerIsCurator = preset === 'worldbook-curator'
    const callerIsHelper = preset === 'worldbook-optimizer-helper'
    const callerIsCompleter = preset === 'worldbook-completer'
    const callerIsSourceReader = preset === 'worldbook-source-reader'
    const callerIsPageBuilder = preset === 'worldbook-enhancement-page-builder'
    if (callerIsHelper || callerIsCompleter || callerIsSourceReader || callerIsPageBuilder) {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '当前专家角色不能启动新的专家子代理。', {
        hint: 'helper/completer/source-reader/enhancement-page-builder 只执行自身任务；由父代理启动专家，由 optimizer 启动 helper，由 curator 启动增强页构建助手。',
      })
    }
    if (callerIsCurator && !['enhancement-page-builder', 'source-reader'].includes(role)) {
      throw wbError(CODES.EXPERT_UNAVAILABLE, 'curator 只能启动 source-reader 或 enhancement-page-builder（curator 的专属子构建器）。', {
        hint: 'curator 不启动 curator/optimizer/helper；大来源交给 source-reader，增强页交给 enhancement-page-builder。',
      })
    }
    if (callerIsOptimizer && role !== 'helper') {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '优化专家只能启动 helper，不能启动 curator 或新的 optimizer。', {
        hint: '父代理负责启动/重启 optimizer；optimizer 只派生一次性推演 helper。',
      })
    }
    if (!callerIsOptimizer && role === 'helper') {
      throw wbError(CODES.EXPERT_UNAVAILABLE, 'helper 只能由设定优化专家派生。', {
        hint: '请由 optimizer 子代理调用 wb_expert_start(role=helper)。',
      })
    }
    if (!callerIsCurator && role === 'enhancement-page-builder') {
      throw wbError(CODES.EXPERT_UNAVAILABLE, 'enhancement-page-builder 只能由 curator 启动。', {
        hint: '父代理先启动 curator；由 curator 按 page/profile 启动构建助手。',
      })
    }
    if (!['curator', 'optimizer', 'helper', 'completer', 'source-reader', 'enhancement-page-builder'].includes(role)) {
      throw wbError(CODES.INVALID_CONTENT, 'role 只能是 curator / optimizer / helper / completer / source-reader / enhancement-page-builder。')
    }
    if (!subagents || typeof subagents.startActivation !== 'function') {
      throw wbError(CODES.EXPERT_UNAVAILABLE, 'DSH subagents 服务不可用，无法启动专家子代理。')
    }

    // EX-05：专家预算上限与请求/等待复核检查点；超限时拒绝继续启动子代理（不伪造已扣费）。
    let budgetRunId = null
    let priorBudget = null
    let resumeRecord = null
    if (context) {
      const handoffRun = args.handoffPath ? loadHandoffFile(context.cwd, args.handoffPath)?.runId ?? null : null
      budgetRunId = String(args.runId ?? args.pageRunId ?? handoffRun ?? '').trim()
      if (budgetRunId) {
        const prior = (() => { try { return readTaskSteps(context, budgetRunId) } catch { return null } })()
        priorBudget = prior?.budget ?? null
        if (prior?.budget?.status === 'exceeded') {
          throw wbError(CODES.EXPERT_UNAVAILABLE, `专家预算已超限（tokens ${prior.budget.tokens?.spent ?? 0}/${prior.budget.tokens?.limit ?? '∞'}，CNY ${prior.budget.cny?.spent ?? 0}/${prior.budget.cny?.limit ?? '∞'}），拒绝继续启动子代理。`, {
            hint: '请先由用户确认是否调整预算或停止本轮；不要绕过预算继续启动专家。',
            data: { budget: prior.budget },
          })
        }
        try {
          if (['budgetTokens', 'budgetCny', 'spentTokens', 'spentCny'].some((key) => args[key] !== undefined)) {
            recordExpertBudget(context, {
              runId: budgetRunId, role, budgetTokens: args.budgetTokens ?? null, budgetCny: args.budgetCny ?? null,
              spentTokens: args.spentTokens ?? null, spentCny: args.spentCny ?? null,
            })
          }
          recordExpertCheckpoint(context, { runId: budgetRunId, role, step: 'pre-start', note: String(args.plan ?? '').slice(0, 200) })
          settleExpertWaiting(context, { runId: budgetRunId, status: 'settled', note: `start ${role}` })
          if (args.resume === true) {
            try { resumeRecord = resumeExpertRun(context, { runId: budgetRunId, role, note: String(args.resumeNote ?? '') }) } catch { resumeRecord = null }
          }
        } catch (error) {
          if (error?.code) throw error
        }
      }
    }
    if (role === 'source-reader' || role === 'enhancement-page-builder') {
      const check = hostMonitor?.preflightRole?.(role) ?? { ok: false, reason: 'host-monitor-missing' }
      if (!check.ok) {
        throw wbError(CODES.EXPERT_UNAVAILABLE, `Host 监控不可用，拒绝启动 ${role} 子代理。`, {
          hint: '宿主需要提供 tools.guard 自动监控能力后重试，避免专家子代理越权。',
          data: { role, reason: check.reason ?? 'host-guard-unavailable' },
        })
      }
    }
    const parentSession = String(context.sessionId ?? '')
    const service = context.ports.runtime.serviceGroupOf(dataDir, parentSession)
    const rootSessionId = service?.rootSessionId ?? parentSession
    const plan = [String(args.plan ?? '').trim(), resumeRecord ? `从检查点恢复：未完成步骤 ${resumeRecord.recovery?.unfinished?.length ?? 0} 项，检查点 ${resumeRecord.recovery?.checkpoints?.length ?? 0} 条` : ''].filter(Boolean).join('\n')
    let maxActive = Number(subagents.maxActiveSubagents ?? 8) || 8
    if (priorBudget?.status === 'warning' && budgetRunId) {
      const activeRunChildren = [...ACTIVE_CHILDREN.values()].filter((child) => child.runId === budgetRunId).length
      if (activeRunChildren >= 1) {
        throw wbError(CODES.EXPERT_UNAVAILABLE, '专家预算接近上限，当前运行中的专家未结束前不再并发启动。', { hint: '等待现有专家完成或由用户调整预算。', data: { budget: priorBudget, runId: budgetRunId } })
      }
      maxActive = 1
    }
    let completerGrant = null
    if (role === 'completer') {
      const grantId = String(args.grantId ?? '').trim()
      if (!grantId) throw wbError(CODES.EXPERT_UNAVAILABLE, '补完专家需要可信用户 grantId；不能用 userConfirmed 自报授权。', {
        hint: '由专用弹窗/面板为用户生成一次性 grant 后再启动 completer。',
        data: { role: 'completer', grantRequired: true },
      })
      const verified = verifyCompleterGrant({ dataDir, cwd: context.cwd, id: grantId, sessionId: rootSessionId })
      if (!verified.ok) throw wbError(CODES.EXPERT_UNAVAILABLE, `补完专家 grant 不可用：${verified.reason}`, {
        hint: 'grant 必须未消费、未过期、属于当前会话；请由用户重新确认授权。',
        data: { role: 'completer', grantId, reason: verified.reason },
      })
      completerGrant = verified.grant
    }
    if (role === 'source-reader') {
      const source = String(args.source ?? args.path ?? '').trim()
      if (args.autoDispatch === true && !source) {
        const manifestFile = fsPortOf(context).join(context.paths.logs, '来源清单.json')
        let manifest = null
        try { manifest = JSON.parse(fsPortOf(context).readFileSync(manifestFile, 'utf8')) } catch { manifest = null }
        const sources = []
        const sourceTexts = new Map()
        for (const item of manifest?.sources ?? []) {
          if (!item || item.kind === 'url' || item.url || !item.path) continue
          try {
            const abs = fsPortOf(context).resolve(context.cwd, item.path)
            const st = fsPortOf(context).statSync(abs)
            if (!st.isFile()) continue
            const text = fsPortOf(context).readFileSync(abs, 'utf8')
            sourceTexts.set(item.path, text)
            sources.push({ path: item.path, tokens: Math.ceil(st.size / 4), lines: text.split(/\r?\n/).length })
          } catch {
            /* 不阻塞其它来源；不可读的源由 agent 后续核对 */
          }
        }
        const budget = planSourceBudget({
          sources,
          contextWindow: Number(args.contextWindow ?? context.config?.contextWindow) || undefined,
        })
        const slices = []
        const deduplicated = []
        const seenRanges = new Set()
        const seenHashes = new Map()
        let hashPort = null
        try { hashPort = context.ports?.hash ?? null } catch { hashPort = null }
        for (const item of budget.large) {
          const lines = String(sourceTexts.get(item.path) ?? '').split(/\r?\n/)
          for (const chunk of item.chunks ?? []) {
            const rangeKey = String(item.path) + ':' + chunk.from + '-' + chunk.to
            const chunkText = lines.slice(Math.max(0, chunk.from - 1), chunk.to).join('\n')
            const hash = hashPort?.sha256 ? hashPort.sha256(chunkText) : null
            if (seenRanges.has(rangeKey)) { deduplicated.push({ source: item.path, from: chunk.from, to: chunk.to, hash, reason: 'duplicate-range' }); continue }
            seenRanges.add(rangeKey)
            if (hash && seenHashes.has(hash)) { deduplicated.push({ source: item.path, from: chunk.from, to: chunk.to, hash, reason: 'duplicate-hash', duplicateOf: seenHashes.get(hash) }); continue }
            if (hash) seenHashes.set(hash, rangeKey)
            slices.push({ source: item.path, from: chunk.from, to: chunk.to, hash })
          }
        }
        if (slices.length === 0) return { ok: true, role: 'source-reader', autoDispatched: [], deduplicated, dedupedCount: deduplicated.length, group: context.groupId, message: '没有需要自动派发的大来源。' }
        const max = Math.max(1, Math.min(Number(maxActive) || 4, 8))
        const children = []
        for (let i = 0; i < slices.length && i < max; i += 1) {
          const slice = slices[i]
          const child = await startSourceReaderChild({
            subagents,
            exec,
            dataDir,
            context,
            rootSessionId,
            plan: plan || `大来源自动拆块 ${slice.source}#${slice.from}-${slice.to}`,
            args,
            source: slice.source,
            from: slice.from,
            to: slice.to,
            sliceHash: slice.hash ?? null,
            label: 'source-reader',
            name: `reader-${Date.now().toString(36)}-${i + 1}`,
          })
          children.push(child)
        }
        return {
          ok: true,
          role: 'source-reader',
          autoDispatched: children,
          deduplicated,
          dedupedCount: deduplicated.length,
          sliceHashes: slices.map((slice) => ({ source: slice.source, from: slice.from, to: slice.to, hash: slice.hash ?? null })),
          group: context.groupId,
          truncated: slices.length > children.length,
          plannedSlices: slices.length,
          uniqueSlices: slices.length,
        }
      }
      if (!source) {
        throw wbError(CODES.INVALID_CONTENT, 'source-reader 需要 source（已确认来源的相对路径）。', {
          hint: '父代理先在清单里选来源，再按行区间启动拆块助手；不能读未确认来源。',
        })
      }
      const from = Number.isFinite(Number(args.from)) ? Math.max(1, Math.trunc(Number(args.from))) : null
      const to = Number.isFinite(Number(args.to)) ? Math.max(from ?? 1, Math.trunc(Number(args.to))) : null
      const label = String(args.label ?? args.name ?? 'source-reader').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 24) || 'source-reader'
      const name = String(args.name ?? `${label}-${Date.now().toString(36)}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32)
      const child = await startSourceReaderChild({
        subagents, exec, dataDir, context, rootSessionId, plan, args, source, from, to, label, name,
      })
      return {
        ok: true,
        role: 'source-reader',
        childId: child.childId,
        name: child.name,
        source,
        from,
        to,
        group: context.groupId,
      }
    }
    verifyTrustedStartHandoff({ cwd: context.cwd, dataDir, handoffPath: args.handoffPath, context, role })

    if (role === 'enhancement-page-builder') {
      let pageId = String(args.pageId ?? '').trim()
      let profile = String(args.profile ?? '').trim()
      let baseRev = String(args.baseRev ?? '').trim() || null
      let templateKey = String(args.templateKey ?? '').trim() || null
      const pageRunId = args.runId ?? (args.handoffPath ? loadHandoffFile(context.cwd, args.handoffPath)?.runId : null)
      if (args.autoDispatch === true && pageRunId && !pageId) {
        const max = Math.max(1, Math.min(Number(maxActive) || 4, 4))
        const builders = []
        for (let i = 0; i < max; i += 1) {
          const picked = nextPageTask({ dataDir, cwd: context.cwd, runId: pageRunId })
          if (!picked?.task) break
          const nextPageId = String(picked.task.pageId ?? '').trim()
          const nextProfile = String(args.profile ?? picked.task.profile ?? '').trim()
          if (!nextPageId || !nextProfile) break
          const child = await startPageBuilderChild({
            subagents,
            exec,
            dataDir,
            context,
            rootSessionId,
            plan: plan || `并行增强页 ${nextPageId}`,
            args,
            pageRunId,
            pageId: nextPageId,
            profile: nextProfile,
            baseRev: args.baseRev ?? picked.task.baseRev ?? null,
            templateKey: args.templateKey ?? picked.task.templateKey ?? null,
            label: 'enhancement-page-builder',
            name: `builder-${Date.now().toString(36)}-${i + 1}`,
          })
          builders.push(child)
        }
        return { ok: true, role: 'enhancement-page-builder', builders, group: context.groupId }
      }
      if (!pageId && pageRunId) {
        const picked = nextPageTask({ dataDir, cwd: context.cwd, runId: pageRunId })
        if (picked?.task) {
          pageId = String(picked.task.pageId ?? '').trim()
          profile = profile || String(picked.task.profile ?? '').trim()
          baseRev = baseRev ?? picked.task.baseRev ?? null
          templateKey = templateKey ?? picked.task.templateKey ?? null
        }
      }
      if (!pageId) {
        throw wbError(CODES.INVALID_CONTENT, 'enhancement-page-builder 需要 pageId，或需要带已登记的 page 任务的 runId。', {
          hint: 'curator 先 planPageTask 或显式传 pageId；builder 只构建这个 page 的草稿。',
        })
      }
      if (!profile) {
        throw wbError(CODES.INVALID_CONTENT, 'enhancement-page-builder 需要 profile。', {
          hint: 'profile 例如 trpg_module / trpg_rulebook / game_setting / novel_setting。',
        })
      }
      const draft = ensurePageDraft(context, { pageId, profile, baseRev, templateKey, runId: args.runId ?? null })
      const profileTemplate = templateForProfile(profile, templateKey)
      const profileSkill = profileSkillFor(profile, context)
      const prompt = [
        '你是 curator 的专属增强页构建助手（enhancement-page-builder）。',
        `page_id：${draft.pageId}`,
        `profile：${profile}`,
        `base_rev：${baseRev ?? '（curator 未提供；在 draft 中保留 null）'}`,
        `page draft 文件（相对工作区）：${draft.relFile}`,
        profileTemplate?.text ? `本 profile 的设定集模板：\n${profileTemplate.text}` : '',
        profileSkill ? `本 profile 的专属 skill：${profileSkill}（可用时先加载它，遵循其 entry_role/visibility/base_refs 边界）` : '',
        '只读取基座和已确认来源；只使用 wb_page_draft_read / wb_page_draft_write 修改该 page.json。',
        'page-local 静态事实也留在本页，不自动写进基座；引用基座用 base_refs；不要复制基座正文。',
        '禁止写基座 canon（wb_write/wb_move/wb_delete/wb_restore）、图谱、优化台账、交接包；禁止启动其他子代理、shell、web。',
        '无法确定的冲突/缺基座锚点写入 unresolved，交回 curator/optimizer；不要自行裁决。',
        plan ? `curator 的构建规划：\n${plan}` : '',
        '完成后返回 page draft 路径、entries 摘要和 unresolved；不要声称已 finalize 或写入 canon。',
      ].filter(Boolean).join('\n\n')
      const label = String(args.label ?? 'enhancement-page-builder').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 24) || 'enhancement-builder'
      const name = String(args.name ?? `${label}-${Date.now().toString(36)}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32)
      const started = await subagents.startActivation({
        provider: 'spawn',
        label: '世界书增强页构建助手',
        name,
        parent: exec.agent,
        agentPreset: 'worldbook-enhancement-page-builder',
        prompt: [{ type: 'text', text: prompt }],
        ...childModelAgentOptions(context, 'enhancement-page-builder'),
        delivery: 'parent', signal: startSignal(exec),
      })
      if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'enhancement-page-builder 子代理没有返回 childId。')
      try {
        bindSession(dataDir, started.childId, context.groupId)
      } catch {
        /* ignore */
      }
      context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'enhancement-page-builder', name: started.name ?? name })
      trackChild({ context, started, role: 'enhancement-page-builder', keepAlive: false, handoffPath: args.handoffPath ?? null, runId: args.runId ?? null, plan: plan || `增强页 ${draft.pageId}`, rootSessionId, groupId: context.groupId, dataDir })
      try {
        const handoffRunId = pageRunId
        if (handoffRunId) {
          recordPageBuilderStarted({
            dataDir,
            cwd: context.cwd,
            runId: handoffRunId,
            pageId: draft.pageId,
            profile,
            baseRev: baseRev ?? draft.data?.base_snapshot_digest ?? null,
            templateKey,
            childId: started.childId,
          })
        }
      } catch {
        /* page 任务记录失败不阻断 builder 启动 */
      }
      return {
        ok: true,
        role: 'enhancement-page-builder',
        childId: started.childId,
        name: started.name ?? name,
        pageId: draft.pageId,
        profile,
        baseRev,
        templateKey,
        draftPath: draft.relFile,
        group: context.groupId,
      }
    }

    if (role === 'helper') {
      const mode = String(args.context ?? 'fresh').trim().toLowerCase() === 'inherit' ? 'inherit' : 'fresh'
      const name = safeHelperName(args.name ?? args.label ?? 'helper')
      const outputDir = fsPortOf(context).resolve(context.dirs.tempDocs, '..', '优化助手')
      const outputPath = fsPortOf(context).join(outputDir, `${name}.md`)
      const prompt = [
        '你是由设定优化专家派生的一次性只读推演助手。',
        `任务：${String(args.purpose ?? args.label ?? '推演本次优化建议的正面与负面影响').trim()}`,
        plan ? `父代理/优化专家的规划：\n${plan}` : '',
        args.handoffPath ? `交接包：${args.handoffPath}` : '',
        `请只读分析并直接输出 Markdown 文档正文（不要写文件）。Host 会把你的最终回复保存到：${outputPath}`,
        '不要修改 canon、setting_graph、优化台账或手册；不要调用写工具；完成后不要启动其他子代理。',
      ].filter(Boolean).join('\n\n')
      const started = await subagents.startActivation({
        provider: mode === 'inherit' ? 'fork' : 'spawn',
        label: '世界书优化推演助手',
        name,
        parent: exec.agent,
        ...(mode === 'inherit' ? {} : { agentPreset: 'worldbook-optimizer-helper' }),
        prompt: [{ type: 'text', text: prompt }],
        ...childModelAgentOptions(context, 'helper'),
        delivery: 'parent', signal: startSignal(exec),
      })
      if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'helper 子代理没有返回 childId。')
      try {
        bindSession(dataDir, started.childId, context.groupId)
      } catch {
        /* ignore */
      }
      context.ports.runtime.registerServiceMember({
        dataDir,
        rootSessionId,
        childSessionId: started.childId,
        role: 'helper',
        name: started.name ?? name,
      })
      trackChild({
        context,
        started,
        role: 'helper',
        keepAlive: false,
        handoffPath: args.handoffPath ?? null,
        runId: args.runId ?? null,
        plan: plan || String(args.purpose ?? ''),
        rootSessionId,
        groupId: context.groupId,
        dataDir,
        outputPath,
        onResult: async (result) => {
          ensureDirFor(outputPath, fsPortOf(context))
          fsPortOf(context).writeFileSync(outputPath, `${textOfResult(result).trim()}\n`, 'utf8')
        },
      })
      return {
        ok: true,
        role: 'helper',
        mode,
        childId: started.childId,
        name: started.name ?? name,
        outputPath,
        group: context.groupId,
      }
    }

    if (role === 'completer') {
      const handoff = loadHandoffFile(context.cwd, args.handoffPath)
      const targetGroup = handoff?.group?.gid ?? context.groupId
      const runId = handoff?.runId ?? args.runId ?? newRunId()
      const decisionRef = String(args.decisionRef ?? completerGrant?.decision_ref ?? '').trim()
      const prompt = buildCompleterTaskPrompt({
        handoffPath: args.handoffPath,
        taskPath: handoff?.taskPath ?? '',
        runId,
        decisionRef,
        plan,
      })
      const name = String(args.name ?? 'completer').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || 'completer'
      const started = await subagents.startActivation({
        provider: 'spawn',
        label: '世界书设定补完专家',
        name,
        parent: exec.agent,
        agentPreset: 'worldbook-completer',
        prompt: [{ type: 'text', text: prompt }],
        ...childModelAgentOptions(context, 'completer'),
        delivery: 'parent', signal: startSignal(exec),
      })
      if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'completer 子代理没有返回 childId。')
      const consumed = consumeCompleterGrant({ dataDir, cwd: context.cwd, id: args.grantId, sessionId: rootSessionId })
      if (!consumed?.consumed) throw wbError(CODES.EXPERT_UNAVAILABLE, 'completer grant 已被消费。')
      try {
        bindSession(dataDir, started.childId, targetGroup)
      } catch {
        /* ignore */
      }
      context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'completer', name: started.name ?? name })
      trackChild({ context, started, role: 'completer', keepAlive: false, handoffPath: args.handoffPath, runId, plan, rootSessionId, groupId: targetGroup, dataDir })
      return {
        ok: true,
        role: 'completer',
        childId: started.childId,
        name: started.name ?? name,
        runId,
        handoffPath: args.handoffPath,
        decisionRef,
        grantId: String(args.grantId ?? ''),
        group: targetGroup,
      }
    }

    if (role === 'curator') {
      let task = null
      let handoff = null
      let handoffPath = null
      let runId = args.runId ? String(args.runId) : null
      let reportPath = null
      let taskPath = null
      let targetGroup = null
      if (args.handoffPath) {
        handoff = loadHandoffFile(context.cwd, args.handoffPath)
        handoffPath = args.handoffPath
        runId = runId ?? handoff?.runId ?? newRunId()
        reportPath = handoff?.curatorReportPath ?? null
        taskPath = handoff?.taskPath ?? null
        targetGroup = handoff?.group ?? null
        task = {
          taskPath,
          group: targetGroup,
          dirs: { docs: handoff?.docsDir ?? null },
          draftDir: handoff?.draftDir ?? null,
        }
      } else {
        task = buildTask(context, {
          mode: args.mode ?? 'full',
          group: args.group ?? null,
          experts: { curator: true, optimizer: false },
        })
        runId = runId ?? newRunId()
        const snapshot = buildManifestSnapshot({
          cwd: context.cwd,
          manifestPath: task.manifestPath,
          groupId: task.group?.gid ?? null,
        })
        handoff = writeHandoff({
          cwd: context.cwd,
          taskPath: task.taskPath,
          runId,
          sessionId: parentSession,
          group: task.group ?? null,
          mode: task.mode,
          tier: task.tier,
          tierLabel: task.tierLabel,
          experts: { curator: true, optimizer: false },
          expertsLabel: '设定整理专家',
          taskChars: task.taskChars ?? null,
          instruction: plan || task.instruction,
          manifestPath: task.manifestPath,
          manifestSha256: snapshot.manifestSha256,
          manifestDigest: snapshot.manifestDigest,
          docsDir: task.dirs?.docs ?? null,
          draftDir: task.draftDir ?? null,
          sources: snapshot.sources,
          contract: task.contract ?? null,
        })
        handoffPath = handoff.relPath
        reportPath = handoff.data.curatorReportPath
        taskPath = task.taskPath
        targetGroup = task.group ?? null
      }
      const prompt = [
        buildCuratorTaskPrompt({
          handoffPath,
          reportPath,
          taskPath,
          runId,
          optimizerRequested: Boolean(handoff?.experts?.optimizer),
        }),
        plan ? `\n## 父代理规划\n${plan}` : '',
      ].filter(Boolean).join('\n')
      const name = String(args.name ?? 'curator').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || 'curator'
      const started = await subagents.startActivation({
        provider: 'spawn',
        label: '世界书设定整理专家',
        name,
        parent: exec.agent,
        agentPreset: 'worldbook-curator',
        prompt: [{ type: 'text', text: prompt }],
        ...childModelAgentOptions(context, 'curator'),
        delivery: 'parent', signal: startSignal(exec),
      })
      if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'curator 子代理没有返回 childId。')
      try {
        bindSession(dataDir, started.childId, targetGroup?.gid ?? context.groupId)
      } catch {
        /* ignore */
      }
      context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'curator', name: started.name ?? name })
      trackChild({ context, started, role: 'curator', keepAlive: false, handoffPath, runId, plan, rootSessionId, groupId: targetGroup?.gid ?? context.groupId, dataDir })
      return {
        ok: true,
        role: 'curator',
        childId: started.childId,
        name: started.name ?? name,
        runId,
        group: targetGroup ?? null,
        handoffPath,
        reportPath,
        taskPath,
      }
    }

    // optimizer：可复用 curator 的 handoff；独立优化任务没有 handoff 时由 Host 新建。
    let handoff = null
    let handoffPath = args.handoffPath ? String(args.handoffPath) : null
    if (handoffPath) {
      handoff = loadHandoffFile(context.cwd, handoffPath)
    } else {
      const task = buildTask(context, {
        mode: args.mode ?? 'full',
        group: args.group ?? null,
        experts: { curator: false, optimizer: true },
      })
      const runIdNew = args.runId ? String(args.runId) : newRunId()
      const snapshot = buildManifestSnapshot({
        cwd: context.cwd,
        manifestPath: task.manifestPath,
        groupId: task.group?.gid ?? null,
      })
      const written = writeHandoff({
        cwd: context.cwd,
        taskPath: task.taskPath,
        runId: runIdNew,
        sessionId: parentSession,
        group: task.group ?? null,
        mode: task.mode,
        tier: task.tier,
        tierLabel: task.tierLabel,
        experts: { curator: false, optimizer: true },
        expertsLabel: '设定优化专家',
        taskChars: task.taskChars ?? null,
        instruction: plan || task.instruction,
        manifestPath: task.manifestPath,
        manifestSha256: snapshot.manifestSha256,
        manifestDigest: snapshot.manifestDigest,
        docsDir: task.dirs?.docs ?? null,
        draftDir: task.draftDir ?? null,
        sources: snapshot.sources,
        contract: task.contract ?? null,
      })
      handoff = written.data
      handoffPath = written.relPath
      registerTrustedHandoff(dataDir, {
        handoffPath,
        handoffSha256: hashPortOf(context).sha256(fsPortOf(context).readFileSync(fsPortOf(context).resolve(context.cwd, handoffPath))),
        runId: handoff.runId,
        group: handoff.group ?? null,
        taskPath: handoff.taskPath ?? null,
        ownerSessionId: parentSession,
        source: 'expert-start',
      })
    }
    if (handoff?.experts?.curator) {
      const report = readCuratorFinalization(context.cwd, handoff?.curatorReportPath, { expectedRunId: handoff?.runId })
      if (!report || report.finalized !== true) {
        throw wbError(CODES.EXPERT_UNAVAILABLE, '设定整理报告尚未 finalized，不能启动 optimizer。', {
          hint: '先等待 curator 完成并通过 wb_curate_finalize，再读取报告后启动 optimizer。',
          data: { handoffPath, reportPath: handoff?.curatorReportPath ?? null },
        })
      }
    }
    const existing = [...ACTIVE_CHILDREN.values()].find((child) => child.role === 'optimizer' && child.keepAlive && child.rootSessionId === rootSessionId)
    if (existing) {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '当前会话已有一个保活的 optimizer 子代理。', {
        hint: `请用 send_message 向 ${existing.name} 发送后续消息；需要重建时先调用 wb_expert_release。`,
        data: { name: existing.name, childId: existing.childId },
      })
    }
    const runId = handoff?.runId ?? args.runId ?? newRunId()
    const keepAlive = args.keepAlive === false ? false : maxActive >= 3
    const prompt = [
      buildOptimizerTaskPrompt({
        handoffPath,
        reportPath: handoff?.curatorReportPath ?? '',
        ledgerPath: handoff?.ledgerPath ?? '',
        taskPath: handoff?.taskPath ?? '',
        runId,
      }),
      plan ? `\n## 父代理规划\n${plan}` : '',
    ].filter(Boolean).join('\n')
    const name = String(args.name ?? 'optimizer').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || 'optimizer'
    const started = await subagents.startActivation({
      provider: 'spawn',
      label: '世界书设定优化专家',
      name,
      parent: exec.agent,
      agentPreset: 'worldbook-optimizer',
      prompt: [{ type: 'text', text: prompt }],
      ...childModelAgentOptions(context, 'optimizer'),
      delivery: 'parent', signal: startSignal(exec),
    })
    if (!started?.childId) throw wbError(CODES.EXPERT_UNAVAILABLE, 'optimizer 子代理没有返回 childId。')
    const targetGroup = handoff?.group?.gid ?? context.groupId
    try {
      bindSession(dataDir, started.childId, targetGroup)
    } catch {
      /* ignore */
    }
    context.ports.runtime.registerServiceMember({ dataDir, rootSessionId, childSessionId: started.childId, role: 'optimizer', name: started.name ?? name })
    trackChild({ context, started, role: 'optimizer', keepAlive, handoffPath, runId, plan, rootSessionId, groupId: targetGroup, dataDir })
    if (!keepAlive) {
    saveRestartRecord({ context, handoffPath, role: 'optimizer', runId, reason: 'not-kept-alive' })
    }
    return {
      ok: true,
      role: 'optimizer',
      childId: started.childId,
      name: started.name ?? name,
      runId,
      keepAlive,
      warning: keepAlive ? null : `警告：当前 maxActiveSubagents=${maxActive} < 3；optimizer 不保活，释放前已保存重启文档，可能产生重复开销。`,
      handoffPath,
    }
  }
}

export function selectChildForRelease(children = [], { rootSessionId = '', name = '', childId = '' } = {}) {
  const root = String(rootSessionId ?? '').trim()
  if (!root) return null
  return [...children].find((child) => child.rootSessionId === root && ((childId && child.childId === childId) || (!childId && name && child.name === name))) ?? null
}

function makeReleaseTool(deps) {
  return async (context, args = {}, exec) => {
    const name = String(args.name ?? '').trim()
    const childId = String(args.childId ?? '').trim()
    const preset = callerPreset(deps.presetOfAgent, exec)
    if (roleOfPreset(preset) === UNKNOWN_ROLE) {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '当前会话身份无法识别（未知 preset），拒绝释放专家子代理。', { data: { reason: 'unknown-role' } })
    }
    // D5.3：释放只能命中调用方会话树的子代理；禁止跨会话按 name/childId 回退。
    const parentSession = String(context?.sessionId ?? '')
    const callerService = parentSession ? context.ports.runtime.serviceGroupOf(deps.dataDir, parentSession) : null
    const callerRootSessionId = callerService?.rootSessionId ?? parentSession
    const record = selectChildForRelease([...ACTIVE_CHILDREN.values()], { rootSessionId: callerRootSessionId, name, childId })
    if (!record) throw wbError(CODES.NOT_FOUND, '没有找到该活跃专家子代理。', { data: { name, childId } })
    if (preset === 'worldbook-curator' || preset === 'worldbook-optimizer-helper' || preset === 'worldbook-completer') {
      throw wbError(CODES.EXPERT_UNAVAILABLE, '当前角色不能释放 optimizer。')
    }
    const restartDoc = record.role === 'optimizer'
      ? saveRestartRecord({ context, handoffPath: record.handoffPath, role: record.role, runId: record.runId, reason: String(args.reason ?? 'manual-release') })
      : null
    if (context && record.runId) {
      try {
        recordExpertStep(context, { runId: record.runId, role: record.role, childId: record.childId, name: record.name, status: 'released', handoffPath: record.handoffPath, outputPath: record.outputPath, reason: String(args.reason ?? 'manual-release') })
      } catch {
        /* ignore */
      }
      if (record.role === 'curator' || record.role === 'optimizer') {
        try {
          recordExpertReleased({
            dataDir: deps.dataDir,
            cwd: context.cwd,
            runId: record.runId,
            role: record.role,
            childId: record.childId,
            reason: String(args.reason ?? 'manual-release'),
          })
        } catch {
          /* 生命周期记录失败不阻断释放 */
        }
      }
    }
    try {
      const disposed = record.dispose?.()
      if (disposed && typeof disposed.catch === 'function') disposed.catch(() => {})
    } catch {
      /* ignore */
    }
    ACTIVE_CHILDREN.delete(record.childId ?? record.name)
    return { ok: true, released: record.name ?? record.childId, role: record.role, restartDoc }
  }
}

export function createExpertToolHandlers(deps) {
  return {
    start: makeStartTool(deps),
    release: makeReleaseTool(deps),
    activeChildren: () => [...ACTIVE_CHILDREN.values()].map(({ dispose, result, ...rest }) => ({ ...rest })),
  }
}

/** 正在占用某内容组的专家子代理（供分组释放拒绝使用；含保活 optimizer）。 */
export function activeExpertGroupIds() {
  return [...new Set([...ACTIVE_CHILDREN.values()].map((child) => child.groupId).filter(Boolean))]
}
