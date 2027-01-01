// 组合根第二阶段：注入应用层公共入口（跨上下文调用统一走这里）。
import { INFRA_PORTS_READY } from './bootstrap.mjs'
import { installPorts } from './ports/index.mjs'
import * as entries from './application/entries/index.mjs'
import * as sources from './application/sources/index.mjs'
import * as workflows from './application/workflows/index.mjs'
import * as experts from './application/experts/index.mjs'
import * as apply from './application/apply/index.mjs'
import * as workspace from './application/workspace/index.mjs'
import * as tickets from './application/tickets/index.mjs'
import { migrate as migrateWorkspace } from '../scripts/migrate-2.1.0.mjs'

installPorts({ entries: { ...entries }, sources: { ...sources }, workflows: { ...workflows }, experts: { ...experts }, apply: { ...apply }, tickets: { ...tickets }, workspaceApp: { ...workspace }, migration: { migrate: migrateWorkspace } })

export const SERVICE_PORTS_READY = true
