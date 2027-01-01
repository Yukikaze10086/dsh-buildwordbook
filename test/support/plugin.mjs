// 测试支撑：用一个**忠实于 Cordis 语义**的假 ctx 把插件 apply 起来。
//
// 关键的一条（这次实机踩到的）：Cordis 里访问没有在 `inject` 声明的服务属性会**直接抛错**，
// 诊断原文是 `cannot get property "dataDir" without inject`。所以这里的 dataDir / skills
// 故意做成“一读就抛”的 getter —— 插件若在 apply() 里裸读它们，本地测试立刻红，
// 而不是等到装进宿主后整行 fiberPhase: failed、工具技能面板一起消失。
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

function undeclared(name) {
  return () => {
    throw new Error(`cannot get property "${name}" without inject`)
  }
}

export async function bootPlugin({ dataDir, config = {}, withSkills = true, withDataDirService = false, withConnection = false, sessions = null, agents = null, agentPresets = null, subagents = null }) {
  // 测试默认走兼容档（两段式 warn）：这些套件验的是结构/面板契约，不是闸门；
  // 闸门本身由 r21 直接用 enforce 档验。真实安装的默认值见 index.js DEFAULT_CONFIG。
  // 既有回归套件多数直接调工具、不带 ticketId：测试默认走兼容档；需要验 claim-first 的套件显式传 strictTickets:true。
  config = { twoPhase: 'warn', strictTickets: false, ...config }
  const mod = await import(pathToFileURL(path.join(ROOT, 'index.js')).href)
  const tools = new Map()
  const order = []
  const guards = []
  const events = new Map()
  /** 注册进来的**工厂**（宿主契约：registerProvider 收工厂） */
  const factories = []
  /** 工厂被调用后得到的 provider 对象 */
  const providers = []
  const logs = []
  /**
   * 面板路由的注册表。
   *
   * 2026-11-27 补：以前假 ctx 不认识 `connection` / `sessions`，于是 `index.js` 里
   * `ctx.inject(['connection'], …)` 那段**从来没被任何测试执行过** —— 路由注册、
   * `Response` 包装、`requestBody: 'buffered'` 三处的错都能一路绿到用户机器上。
   */
  const panelRoutes = []
  const connection = {
    fetch: {
      register(route) {
        panelRoutes.push(route)
      },
    },
  }

  const skillRegistry = {
    registerProvider(factory) {
      factories.push(factory)
      try {
        providers.push(typeof factory === 'function' ? factory() : factory)
      } catch (error) {
        logs.push(`warn provider factory threw: ${error.message}`)
      }
    },
  }

  const ctx = {
    logger: {
      info: (message) => logs.push(`info ${message}`),
      warn: (message) => logs.push(`warn ${message}`),
    },
    tools: {
      register(definition) {
        if (tools.has(definition.name)) throw new Error(`重复注册工具：${definition.name}`)
        tools.set(definition.name, definition)
        order.push(definition.name)
      },
      guard(fn) {
        guards.push(fn)
        return () => { const index = guards.indexOf(fn); if (index >= 0) guards.splice(index, 1) }
      },
    },
    // 未 inject 就抛错的两个服务
    get dataDir() {
      if (withDataDirService) return dataDir
      return undeclared('dataDir')()
    },
    get skills() {
      return undeclared('skills')()
    },
    on(name, handler) {
      const list = events.get(name) ?? []
      list.push(handler)
      events.set(name, list)
      return () => events.set(name, (events.get(name) ?? []).filter((item) => item !== handler))
    },
    inject(services, callback) {
      const scope = {}
      if (services.includes('skills') && withSkills) {
        Object.defineProperty(scope, 'skills', { value: skillRegistry, enumerable: true })
      }
      if (services.includes('dataDir') && withDataDirService) {
        Object.defineProperty(scope, 'dataDir', { value: dataDir, enumerable: true })
      }
      if (services.includes('connection') && withConnection) {
        Object.defineProperty(scope, 'connection', { value: connection, enumerable: true })
      }
      if (services.includes('sessions') && sessions) {
        Object.defineProperty(scope, 'sessions', { value: sessions, enumerable: true })
      }
      if (services.includes('agents') && agents) {
        Object.defineProperty(scope, 'agents', { value: agents, enumerable: true })
      }
      if (services.includes('agentPresets') && agentPresets) {
        Object.defineProperty(scope, 'agentPresets', { value: agentPresets, enumerable: true })
      }
      if (services.includes('subagents') && subagents) {
        Object.defineProperty(scope, 'subagents', { value: subagents, enumerable: true })
      }
      // Cordis 只在请求的服务**全部可用**时才回调
      const available = services.every((name) => {
        if (name === 'skills') return withSkills
        if (name === 'dataDir') return withDataDirService
        if (name === 'connection') return withConnection
        if (name === 'sessions') return Boolean(sessions)
        if (name === 'agents') return Boolean(agents)
        if (name === 'agentPresets') return Boolean(agentPresets)
        if (name === 'subagents') return Boolean(subagents)
        return name in scope
      })
      if (available) callback(scope)
    },
  }

  mod.apply(ctx, { ...config, dataDir })
  return {
    mod,
    tools,
    order,
    factories,
    providers,
    logs,
    panelRoutes,
    emit(name, ...args) { for (const handler of events.get(name) ?? []) handler(...args) },
    guard(exec) { for (const fn of guards) { const denied = fn(exec); if (denied) return denied } return undefined },
    exec: (cwd, sessionId) => ({ agent: { session: { header: { id: sessionId, cwd } } } }),
    async call(tool, args, { cwd, sessionId, parentSession = null }) {
      const definition = tools.get(tool)
      if (!definition) throw new Error(`没有注册工具 ${tool}`)
      return definition.execute(args, {
        agent: {
          session: {
            header: parentSession ? { id: sessionId, cwd, parentSession } : { id: sessionId, cwd },
          },
        },
      })
    },
  }
}
