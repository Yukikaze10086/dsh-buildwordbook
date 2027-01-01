// 2.2.1 WP-01：端口契约（仅 typedef；v1 只声明真实副作用）。
// 具体实现由 bootstrap 注入；application 只依赖这些端口，不依赖 infrastructure。

/** @typedef {{ read(path: string): Promise<string>, write(path: string, text: string): Promise<void>, append(path: string, text: string): Promise<void>, remove(path: string): Promise<void>, rename(from: string, to: string): Promise<void>, list(dir: string): Promise<import('node:fs').Dirent[]>, stat(path: string): Promise<import('node:fs').Stats> }} FileStore */
/** @typedef {{ workspace: object, plugin: object }} MetaStore */
/** @typedef {{ runs: object, tasks: object, grants: object, tickets: object, bindings: object, signals: object, audit: object, usage: object }} PluginStore */
/** @typedef {{ now(): string }} Clock */
/** @typedef {{ randomId(prefix?: string): string }} RandomSource */
/** @typedef {{ connection: object | null, sessions: object | null, agents: object | null, subagents: object | null, agentPresets: object | null, agentDefaultModel: object | null, modelController: object | null }} Host */
/** @typedef {{ extract(path: string, options?: object): Promise<string> }} Extractor */
/** @typedef {{ renderHtml(input: object): string, renderMindmap(input: object): string, renderGraph(input: object): string }} Renderer */
/** @typedef {{ debug(message: string, meta?: object): void, info(message: string, meta?: object): void, warn(message: string, meta?: object): void, error(message: string, meta?: object): void }} Logger */
/** @typedef {{ append(entry: { at: string, actor?: string, action: string, target?: string, reason?: string, data?: object }): Promise<void> }} AuditSink */

export {}


/** 组合根注入的运行时端口（只存适配器引用，不含业务逻辑）。 */
const runtimePorts = Object.create(null)

export function installPorts(ports = {}) {
  for (const [key, value] of Object.entries(ports)) {
    if (Object.prototype.hasOwnProperty.call(runtimePorts, key) && runtimePorts[key] !== value) {
      throw new Error(`运行时端口已注入，拒绝覆盖：${key}`)
    }
    runtimePorts[key] = value
  }
}

export function portOf(name) {
  const port = runtimePorts[name]
  if (!port) throw new Error(`运行时端口尚未注入：${name}（请确认已加载 bootstrap）`)
  return port
}

export function hasPort(name) {
  return Boolean(runtimePorts[name])
}
