// buildwordbook 2.2.1 —— Host 半边：只做**注册与转发**（施工 §4：≤300 行）。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#index.js
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { INFRA_PORTS_READY } from './src/bootstrap.mjs'
import { SERVICE_PORTS_READY } from './src/bootstrap-services.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { contextForExec } from './src/application/workspace/index.mjs'
import { recoverChangeJournals } from './src/application/entries/index.mjs'
import { assertFeature } from './src/infrastructure/fs/index.mjs'
import { CODES, ok, toReceipt, warn, wbError } from './src/kernel/index.mjs'
import { unlockStatus } from './src/application/apply/index.mjs'
import { handlePanelRequest } from './src/interface/panel/index.mjs'
import { sweepServiceGroups } from './src/infrastructure/runtime/index.mjs'
import { presetDefinitions } from './src/domain/experts/index.mjs'
import { createExpertToolHandlers } from './src/interface/tools/index.mjs'
import { inspectDatabase, repairDatabase } from './src/application/diagnostics/index.mjs'
import { pendingCleanupWarnings, markCleanupNoticesDelivered } from './src/application/workspace/index.mjs'
import { buildWorldbookMessage } from './src/domain/experts/index.mjs'
import { createHostMonitor } from './src/infrastructure/host/index.mjs'
import { roleOfPreset } from './src/domain/policy/index.mjs'
import { setSettingsStore } from './src/application/workflows/index.mjs'
import { setPluginRuntime } from './src/domain/runtime/index.mjs'
import { portOf } from './src/ports/index.mjs'
import { makeBundledSkillProvider } from './src/infrastructure/host/index.mjs'
import { TOOL_CATALOG, catalogByCategory } from './src/kernel/contracts/index.mjs'
import { invokeTool } from './src/interface/tools/index.mjs'
import {
  PERMISSIVE,
  describeRawBody,
  describeRequestKeys,
  logLine,
  normalizeConfig,
  optionalService,
  summarizePanelBodyForLog,
  textOf,
} from './src/infrastructure/host/index.mjs'

export const name = 'worldbook'
export const inject = ['tools']

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SKILL_ROOT = path.join(HERE, 'skills')

const DEFAULT_CONFIG = { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', title: '世界观设定书', twoPhase: 'enforce', layout: 'auto', strictTickets: true }

async function readPanelBody(request) {
  /** 只认"普通对象"（排掉流 / Buffer / Blob / Request / URLSearchParams 这些"看着像对象"的东西）。 */
  const isPlainObject = (value) => {
    if (!value || typeof value !== 'object') return false
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false
    if (typeof value.getReader === 'function') return false
    if (typeof value.arrayBuffer === 'function' && typeof value.text === 'function') return false
    if (typeof value.append === 'function' && typeof value.getAll === 'function') return false
    const name = value.constructor && value.constructor.name
    return !name || name === 'Object'
  }

  /** JSON 文本或 query 文本 → 对象。 */
  const parseText = (value) => {
    if (typeof value !== 'string') return null
    const text = value.trim()
    if (!text) return null
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      /* 不是 JSON，再试 query 形式 */
    }
    try {
      const params = new URLSearchParams(text)
      const obj = {}
      for (const [key, item] of params) obj[key] = item
      if (Object.keys(obj).length > 0) return obj
    } catch {
      /* 两种都不是 */
    }
    return null
  }

  const toText = (value) => {
    if (typeof value === 'string') return value
    if (ArrayBuffer.isView(value)) return Buffer.from(value).toString('utf8')
    if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value)).toString('utf8')
    return null
  }

  // ① 现成对象（真宿主在别的路径上可能直接给对象）
  if (isPlainObject(request?.body)) return request.body
  for (const key of ['payload', 'data', 'json', 'params']) {
    if (isPlainObject(request?.[key]) && Object.keys(request[key]).length > 0) return request[key]
  }
  // ② 文本 / 字节
  const text = toText(request?.body)
  if (text !== null) {
    const parsed = parseText(text)
    if (parsed) return parsed
  }
  // ③ Web Request 自己会解析：`.json()` 最省事（content-type 由宿主保证）
  if (typeof request?.json === 'function') {
    try {
      const parsed = await request.json()
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      /* 被读过 / 不是 JSON：继续往下试 */
    }
  }
  if (typeof request?.text === 'function') {
    try {
      const parsed = parseText(await request.text())
      if (parsed) return parsed
    } catch {
      /* 同上 */
    }
  }
  // ④ 兜底：自己把流读完（8MB 上限）
  const stream = request?.body
  const readStream = async () => {
    const chunks = []
    let total = 0
    if (stream && typeof stream.getReader === 'function') {
      const reader = stream.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        const piece = Buffer.from(value)
        chunks.push(piece)
        total += piece.length
        if (total > 8 * 1024 * 1024) break
      }
    } else if (stream && typeof stream[Symbol.asyncIterator] === 'function') {
      for await (const chunk of stream) {
        const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        chunks.push(piece)
        total += piece.length
        if (total > 8 * 1024 * 1024) break
      }
    } else {
      return null
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  try {
    const raw = await readStream()
    if (raw) {
      const parsed = parseText(raw)
      if (parsed) return parsed
    }
  } catch {
    /* 流已锁/已消费：只能放弃 */
  }
  return {}
}
function defineTool({ tool, description, parameters, feature = null, handler, render = null, category = null }) {
  return {
    name: tool,
    description,
    parameters,
    category,
    output: { schema: PERMISSIVE, render: (_args, value) => [{ type: 'text', text: render ? render(value) : textOf(value) }] },
    async execute(args = {}, exec) {
      const action = tool
      let context = null
      try {
        context = contextForExec(exec, currentConfig(), { mode: 'rw' })
        if (feature) assertFeature(context.paths.features, feature)
        const data = await handler(context, args ?? {}, exec)
        const extra = Array.isArray(data?.warnings) ? data.warnings.filter((w) => w && typeof w === 'object' && w.code) : []
        return ok(action, data, { warnings: [...context.groupWarnings(), ...(context.proxyWarnings ?? []), ...extra] })
      } catch (error) {
        const receipt = toReceipt(action, error)
        const proxy = context?.proxyWarnings ?? []
        if (proxy.length > 0) receipt.warnings = [...(receipt.warnings ?? []), ...proxy]
        if (context) {
          const unlock = unlockStatus(context)
          if (unlock.unlocked || unlock.failures > 0) {
            receipt.data = { ...(receipt.data ?? {}), unlock }
          }
          if (unlock.unlocked) {
            receipt.hint = [
              receipt.hint,
              `已发钥匙 ${unlock.key}（到 ${unlock.expiresAt} 有效）：现在可以传 args.key 解锁原始读取，去核对是查询幻觉还是记录错误。`,
            ]
              .filter(Boolean)
              .join(' ')
          } else if (unlock.failures > 0) {
            receipt.warnings = [
              ...(receipt.warnings ?? []),
              warn('UNLOCK_PENDING', `传参查询已连续失败 ${unlock.failures} 次；再失败 ${unlock.needed} 次会发钥匙，届时可解锁原始读取。`),
            ]
          }
        }
        return receipt
      }
    },
  }
}

let CONFIG = { ...DEFAULT_CONFIG }
function currentConfig() {
  return CONFIG
}

function buildDefinitions(presetOfAgent, getHostMonitor = () => null) {
  return TOOL_CATALOG.map((entry) => ({
    tool: entry.tool,
    description: entry.desc,
    parameters: entry.schema,
    feature: entry.feature,
    category: entry.category,
    handler: (context, args, exec) => {
      const preset = (() => { try { return presetOfAgent(exec?.agent) } catch { return '__unknown__' } })()
      const sessionId = exec?.agent?.session?.header?.id ?? null
      const active = sessionId ? getHostMonitor()?.activeFor?.(sessionId) : null
      return invokeTool(context, entry.tool, args, exec, { role: roleOfPreset(preset), tier: active?.tier ?? null })
    },
  }))
}

export function apply(ctx, config) {
  CONFIG = normalizeConfig(ctx, config, { defaults: DEFAULT_CONFIG, packageDir: HERE })

  CONFIG.log = (level, message) => logLine(ctx, level, message)

  setSettingsStore(path.join(CONFIG.dataDir, 'panel-settings.json'))
  setPluginRuntime({ dataDir: CONFIG.dataDir ?? null, repoDir: CONFIG.repoDir, studioDir: CONFIG.studioDir })
  try {
    const recovered = recoverChangeJournals({ dataDir: CONFIG.dataDir ?? null, log: (message) => CONFIG.log('warn', `[worldbook] ${message}`) })
    if (recovered.recovered > 0) CONFIG.log('warn', `[worldbook] 已恢复 ${recovered.recovered} 个未完成的跨文件变更集`)
  } catch { /* 恢复失败不阻断插件启动；日志保留 */ }

  let workingDirectory = null
  /** DSH Host 可选服务（只读查询用；不存在时由调用方 fail-open）。 */
  const dshServices = {
    get deepseekAccount() {
      try { return ctx.get?.('deepseekAccount') ?? ctx.deepseekAccount ?? null } catch { return null }
    },
    get modelController() {
      try { return ctx.get?.('modelController') ?? ctx.modelController ?? null } catch { return null }
    },
    get agentDefaultModel() {
      try { return ctx.get?.('agentDefaultModel') ?? ctx.agentDefaultModel ?? null } catch { return null }
    },
    get tokenMeter() {
      try { return ctx.get?.('tokenMeter') ?? ctx.tokenMeter ?? null } catch { return null }
    },
    get workingDirectory() {
      try { return workingDirectory ?? ctx.get?.('workingDirectory') ?? ctx.workingDirectory ?? null } catch { return workingDirectory ?? null }
    },
  }

  let agentPresets = null
  let subagents = null
  let hostMonitor = null
  const presetOfAgent = (agent) => {
    try {
      return agentPresets?.composedPreset?.(agent.ctx)
        ?? agentPresets?.presetForSession?.(agent.session)
        ?? null
    } catch {
      return '__unknown__'
    }
  }
  try {
    hostMonitor = createHostMonitor({
      ctx,
      dataDir: CONFIG.dataDir ?? null,
      log: (level, message) => logLine(ctx, level, message),
      presetOfAgent,
      studioDir: CONFIG.studioDir ?? '大肥鱼工作室',
    })
    if (typeof ctx.effect === 'function') {
      try {
        ctx.effect(() => () => hostMonitor?.dispose?.(), 'worldbook: host monitor')
      } catch {
        /* 无注销钩子的嵌入 ctx 仍使用其服务自身的生命周期 */
      }
    }
  } catch (error) {
    logLine(ctx, 'warn', `[worldbook] Host 监控初始化失败（面板仍可用，但本次委托不会自动加工具白名单）：${error?.message ?? error}`)
  }

  if (CONFIG.dataDir) {
    try {
      const timer = setInterval(() => {
        try {
          sweepServiceGroups({ dataDir: CONFIG.dataDir })
        } catch {
          /* 清理失败不阻断 Host */
        }
      }, 10 * 60 * 1000)
      if (typeof timer.unref === 'function') timer.unref()
      if (typeof ctx.effect === 'function') {
        try {
          ctx.effect(() => () => clearInterval(timer), 'worldbook: service-group ttl')
        } catch {
          /* 嵌入 ctx 无注销钩子时靠 unref */
        }
      }
    } catch {
      /* 定时器创建失败不影响插件 */
    }
  }

  const definitions = buildDefinitions(presetOfAgent, () => hostMonitor).map((spec) => defineTool(spec))
  for (const definition of definitions) ctx.tools.register(definition)

  const registerSkills = (skillCtx) => {
    try {
      const skills = optionalService(skillCtx, 'skills')
      if (!skills || typeof skills.registerProvider !== 'function') return
      skills.registerProvider(() => makeBundledSkillProvider({ skillRoot: SKILL_ROOT, providerName: 'worldbook-bundle' }))
    } catch (error) {
      logLine(ctx, 'warn', `[worldbook] 技能 provider 注册失败：${error.message}`)
    }
  }
  if (typeof ctx.inject === 'function') ctx.inject(['skills'], registerSkills)

  let sessions = null
  if (typeof ctx.inject === 'function') {
    ctx.inject(['sessions'], (scope) => {
      sessions = optionalService(scope, 'sessions')
    })
    ctx.inject(['workingDirectory'], (scope) => {
      workingDirectory = optionalService(scope, 'workingDirectory')
    })
  }
// Host 发言需要当前会话的活 Agent（agent.followup）；服务缺席时只影响「委托并运行任务」。
  let agents = null
  let expertToolsMounted = false
  let cleanupWarningOff = null
  const installCleanupWarnings = () => {
    if (!agents || cleanupWarningOff || typeof ctx.on !== 'function') return
    try {
      cleanupWarningOff = ctx.on('session/event', (session, event) => {
        if (event?.type !== 'turn/end') return
        const header = session?.header ?? session?.session?.header ?? null
        if (!header?.id || header.parentSession) return
        const cwd = header.cwd ?? session?.cwd ?? null
        if (!cwd) return
        const pending = pendingCleanupWarnings(cwd, { repoDir: CONFIG.repoDir, studioDir: CONFIG.studioDir })
        if (!pending.length) return
        const agent = typeof agents.get === 'function' ? agents.get(header.id) : null
        if (!agent || typeof agent.followup !== 'function') return
        const names = pending.map((group) => `${group.name}（${group.gid}）`).join('、')
        const message = buildWorldbookMessage({
          text:
            `已释放组产物待清理：${names}。` +
            `仓库来源已移到默认组；工作室产物仍在原地，并已生成 ZIP 备份与重建清单。` +
            `请在结束前确认是否清理对应工作室产物（不会自动删除文件）。` +
            `备份与重建清单见 大肥鱼工作室/回收站/已释放组-.../。`,
          summary: '已释放组产物待清理',
          taskId: 'cleanup',
          author: 'plugin',
        })
        try {
          agent.followup(message)
          markCleanupNoticesDelivered(cwd, { repoDir: CONFIG.repoDir, studioDir: CONFIG.studioDir }, new Date().toISOString())
        } catch {
          /* 发言失败时保留 pending，下次轮末再试 */
        }
      })
    } catch {
      cleanupWarningOff = null
    }
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agents'], (scope) => {
      agents = optionalService(scope, 'agents')
      try { portOf('runtime').state.hostAgents = agents } catch { /* runtime state unavailable */ }
      installCleanupWarnings()
    })
    ctx.inject(['subagents'], (scope) => {
      subagents = optionalService(scope, 'subagents')
      if (!subagents || expertToolsMounted) return
      expertToolsMounted = true
      const handlers = createExpertToolHandlers({ subagents, dataDir: CONFIG.dataDir, presetOfAgent, hostMonitor })
      const expertSchemas = {
        wb_expert_start: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: ['curator', 'optimizer', 'helper', 'completer', 'source-reader', 'enhancement-page-builder'], description: '要启动的角色：父代理启动 curator/optimizer/source-reader；optimizer 只能启动 helper；curator 可启动 source-reader/enhancement-page-builder；completer 仅用户确认后' },
            plan: { type: 'string', description: '父代理/optimizer 的任务规划或推演重点（会附在子代理提示词里）' },
            group: { type: 'string', description: 'curator 的目标内容组 gid（省略=当前组）' },
            mode: { type: 'string', enum: ['full', 'incremental'], description: 'curator 运行方案，默认 full' },
            handoffPath: { type: 'string', description: 'optimizer 启动时 curator 的交接包路径；helper 可选；completer 必填' },
            pageId: { type: 'string', description: 'enhancement-page-builder 专用：增强页 page_id（例如 trpg-m1）' },
            profile: { type: 'string', description: 'enhancement-page-builder 专用：增强页 profile（trpg_module/trpg_rulebook/game_setting/novel_setting）' },
            baseRev: { type: 'string', description: 'enhancement-page-builder 专用：本次引用的基座版本/快照标识' },
            templateKey: { type: 'string', description: 'enhancement-page-builder 专用：该 page 覆盖的模板 key（省略按 profile）' },
            source: { type: 'string', description: 'source-reader 专用：已确认来源的相对路径' },
            from: { type: 'integer', description: 'source-reader 专用：起始行（1 起）' },
            to: { type: 'integer', description: 'source-reader 专用：结束行（含）' },
            autoDispatch: { type: 'boolean', description: '自动派发：source-reader 按大来源预算批量拆块；enhancement-page-builder 批量启动当前 run 的待构建 page' },
            budgetTokens: { type: 'number', description: 'EX-05：本轮专家链 token 预算上限（可选）' },
            budgetCny: { type: 'number', description: 'EX-05：本轮专家链 CNY 预算上限（可选）' },
            spentTokens: { type: 'number', description: 'EX-05：调用方提供的已用 token 增量/累计（由结果 usage 自动累加优先）' },
            spentCny: { type: 'number', description: 'EX-05：调用方提供的已用 CNY' },
            resume: { type: 'boolean', description: 'EX-05：从任务步骤/检查点恢复专家运行（记录恢复事件并带入剩余范围）' },
            resumeNote: { type: 'string', description: 'EX-05：恢复说明' },
            userConfirmed: { type: 'boolean', description: 'completer 专用：用户是否已明确确认补完方向并授权' },
            decisionRef: { type: 'string', description: 'completer 专用：用户确认/裁决引用（不能为空）' },
            grantId: { type: 'string', description: 'completer 专用：可信用户一次性 grantId' },
            contextWindow: { type: 'number', description: 'source-reader 自动派发时使用的上下文窗口 token 数；省略取宿主配置' },
            context: { type: 'string', enum: ['fresh', 'inherit'], description: 'helper 上下文：fresh 冷启动（默认）/ inherit 继承 optimizer 已完成上下文' },
            purpose: { type: 'string', description: 'helper 的分析/推演任务' },
            label: { type: 'string', description: '子代理标签（可选）' },
            name: { type: 'string', description: '子代理名称（小写字母/数字/连字符）' },
            keepAlive: { type: 'boolean', description: 'optimizer 是否保活；缺省按 maxActiveSubagents>=3 自动决定' },
          },
          required: ['role'],
        },
        wb_expert_release: {
          type: 'object',
          properties: {
            name: { type: 'string', description: '要释放的子代理名' },
            childId: { type: 'string', description: '或子代理 childId' },
            reason: { type: 'string' },
          },
        },
      }
      ctx.tools.register(defineTool({
        tool: 'wb_expert_start',
        description: '父代理/优化专家专用：启动专家子代理（DSH 原生 startActivation）。父代理可启动 curator/optimizer；optimizer 仅可启动一次性 helper（context=fresh|inherit，Host 将输出写入 工作区/草稿/优化助手/<name>.md）；helper/curator 完成后自动释放，optimizer 按 maxActiveSubagents 决定是否保活。父代理仅在 userConfirmed=true 且带 decisionRef 时启动 completer。',
        parameters: expertSchemas.wb_expert_start,
        handler: (context, args, exec) => handlers.start(context, args, exec),
      }))
      ctx.tools.register(defineTool({
        tool: 'wb_expert_release',
        description: '父代理专用：释放活跃的专家子代理（optimizer/helper）；释放 optimizer 时把重启恢复信息合并保存到 交接/任务步骤-<runId>.json 的 restart 字段。',
        parameters: expertSchemas.wb_expert_release,
        handler: (context, args, exec) => handlers.release(context, args, exec),
      }))
      ctx.tools.register(defineTool({
        tool: 'wb_repair',
        description: '父代理专用：数据库体检/修复。action=inspect 做 integrity_check；action=repair 先备份为 .bak-<时间>，能读旧库时重建新库并复制共同列，失败则保留原库和新库并停下报告（不开放 shell）。',
        parameters: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['inspect', 'repair'], description: 'inspect=只体检；repair=备份后尝试重建恢复' },
            force: { type: 'boolean', description: 'repair 时即使体检通过也强制备份重建（默认否）' },
          },
          required: ['action'],
        },
        handler: (context, args, exec) => {
          const role = roleOfPreset(presetOfAgent(exec?.agent))
          if (role !== null) {
            throw wbError(CODES.EXPERT_UNAVAILABLE, 'wb_repair 只能由父代理执行，专家子代理不能执行数据库修复。')
          }
          const action = String(args?.action ?? 'inspect')
          if (action === 'repair') return repairDatabase(context, { force: args?.force === true })
          if (action === 'inspect') return inspectDatabase(context)
          throw wbError(CODES.INVALID_CONTENT, 'wb_repair action 只能是 inspect / repair。')
        },
      }))
    })
  }

  // 专家 preset（2026-12-19）：由 Host 直接向 DSH registry 注册，子插件文件用绝对 file URL
  // （registry 的 baseUrl 是 profile 根，不是插件目录，相对路径不可用）。preset 内的子插件/工具
  // 在 preset scope 生效，不污染 20 个全局 wb_* 的 Host 注册。
  const expertPresetDefs = presetDefinitions()
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agentPresets'], (scope) => {
      agentPresets = optionalService(scope, 'agentPresets') ?? scope.agentPresets ?? null
      const defs = expertPresetDefs.map((def) => ({
        id: def.id,
        name: def.name,
        description: def.description,
        order: def.order,
        plugins: [
          { id: 'expert-core', name: pathToFileURL(path.join(HERE, 'presets', def.child)).href, config: {} },
          {
            id: 'tool-fs',
            name: '@deepseek-ai/dsh-tool-fs',
            config: { read: true, readImage: false, write: false, edit: false, applyPatch: false },
          },
          {
            id: 'tool-fs-search',
            name: '@deepseek-ai/dsh-tool-fs-search',
            config: { sampleOverCapGlobResults: false },
          },
          { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
        ],
      }))
      const register = async function* () {
        for (const def of defs) {
          try {
            yield await scope.agentPresets.register(def)
            try {
              await scope.agentPresets.resolve(def.id)
            } catch (error) {
              logLine(ctx, 'warn', `[worldbook] 专家 preset ${def.id} 注册后不可用：${error?.message ?? error}`)
            }
          } catch (error) {
            logLine(ctx, 'warn', `[worldbook] 专家 preset ${def.id} 注册失败：${error?.message ?? error}`)
          }
        }
      }
      if (typeof scope.effect === 'function') {
        scope.effect(register, 'worldbook: expert presets')
      } else {
        void (async () => {
          for await (const dispose of register()) {
            if (typeof dispose === 'function') scope.on?.('dispose', () => void dispose())
          }
        })()
      }
    })
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      CONFIG.panelRoute = {
        path: '/api/worldbook',
        registered: false,
        error: null,
        service: null,
        entry: typeof __FACTORIES === 'undefined' ? 'source' : 'bundle',
      }
      try {
        CONFIG.panelRoute.service = typeof scope?.connection?.fetch?.register === 'function' ? 'connection.fetch' : 'missing'
        scope.connection.fetch.register({
          path: '/api/worldbook',
          methods: ['GET', 'POST'],
          requestBody: 'buffered',
          fetch: async (request) => {
            const method = String(request?.method ?? 'GET').toUpperCase()
            const body = await readPanelBody(request)
            try {
              const file = path.join(CONFIG.dataDir, 'panel-requests.log')
              fs.mkdirSync(CONFIG.dataDir, { recursive: true })
              const shown = summarizePanelBodyForLog(body)
              const parsedKeys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).join(',') || '（空）' : '（非对象）'
              fs.appendFileSync(
                file,
                `${new Date().toISOString()} ${method} body=${describeRawBody(request)} keys=${describeRequestKeys(request)} parsedKeys=${parsedKeys} parsed=${JSON.stringify(shown).slice(0, 2000)}\n`,
                'utf8',
              )
              if (fs.statSync(file).size > 400_000) fs.writeFileSync(file, '', 'utf8')
            } catch {
              /* 日志写不进去不影响面板 */
            }
    // DSH 0.4 connection.fetch 精确路由只传 Request，无 per-request 会话绑定；显式不传 hostBoundSessionId。
    const result = await handlePanelRequest({ method, body, request, config: CONFIG, sessions, agents, hostMonitor, services: dshServices, hostBoundSessionId: null })
            if (typeof Response === 'function') {
              return new Response(JSON.stringify(result.body), {
                status: result.status,
                headers: { 'content-type': 'application/json; charset=utf-8' },
              })
            }
            return result
          },
        })
        CONFIG.panelRoute.registered = true
      } catch (error) {
        CONFIG.panelRoute.error = error?.message ?? String(error)
        logLine(ctx, 'warn', `[worldbook] 面板路由注册失败：${error.message}`)
      }

      try {
        fs.mkdirSync(CONFIG.dataDir, { recursive: true })
        const route = CONFIG.panelRoute
        fs.appendFileSync(
          path.join(CONFIG.dataDir, 'panel-boot.log'),
          `${new Date().toISOString()} entry=${route.entry} registered=${route.registered} service=${route.service} error=${route.error ?? '-'} dataDir=${CONFIG.dataDir}\n`,
          'utf8',
        )
      } catch {
        /* 启动标记写不进去不影响启动 */
      }
    })
  }

  const byCategory = catalogByCategory()
  logLine(
    ctx,
    'info',
    `[worldbook] 已注册 ${TOOL_CATALOG.length} 个工具（${byCategory.length} 类：${byCategory.map((group) => `${group.label} ${group.tools.length}`).join(' / ')}）+ 面板通道；组绑定在 ${CONFIG.dataDir}`,
  )
}

export { DEFAULT_CONFIG }
