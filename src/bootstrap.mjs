// 2.2.1 组合根：把所有 infrastructure 适配器注入 ports 运行时注册表。
// 只有入口/index.js 与测试入口加载本文件；application 不再直接依赖 infrastructure。

// ---- 组合根：运行时端口注入 ----
// 组合根：把所有 infrastructure 适配器注入 ports 运行时注册表。
// 只有入口/index.js 与测试入口加载本文件；application 不再直接依赖 infrastructure。
import { DatabaseSync } from 'node:sqlite'
import { installPorts } from './ports/index.mjs'
import * as fsIndex from './infrastructure/fs/index.mjs'
import * as sqlite from './infrastructure/sqlite/index.mjs'
import * as workspace from './infrastructure/workspace/index.mjs'
import * as runtime from './infrastructure/runtime/index.mjs'
import { createRuntimeState } from './domain/runtime/index.mjs'
import * as pluginDb from './infrastructure/plugin-db/index.mjs'
import * as extraction from './infrastructure/extraction/index.mjs'
import * as render from './infrastructure/render/index.mjs'
import * as host from './infrastructure/host/index.mjs'

const fsPort = Object.assign({}, fsIndex, fsIndex.nodeFilePort)

installPorts({
  fs: fsPort,
  hash: fsIndex.nodeHashPort,
  db: { ...sqlite, dao: sqlite, DatabaseSync },
  workspace: { ...workspace },
  runtime: { ...runtime, state: createRuntimeState() },
  pluginDb: { ...pluginDb },
  extraction: { ...extraction },
  render: { ...render },
  host: { ...host },
})

export const INFRA_PORTS_READY = true
