// R1-Kernel：WP-01 契约单一来源与 legacy facade 等价。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/Kernel 契约单一来源（错误码/工具/面板/档位/状态词）',
  layer: 'core',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const kErrors = await load('src/kernel/errors.mjs')
    const kEnvelope = await load('src/kernel/envelope.mjs')
    const kTime = await load('src/kernel/time.mjs')
    const kContracts = await load('src/kernel/contracts/index.mjs')
    const kIndex = await load('src/kernel/index.mjs')
    const kPanel = await load('src/kernel/contracts/panel-actions.mjs')
    const kStatus = await load('src/kernel/contracts/statuses.mjs')
    const kSchemas = await load('src/kernel/contracts/tool-schemas.mjs')
    const policy = await load('src/domain/policy/index.mjs')
    const oldEnv = await load('src/kernel/index.mjs')
    const oldCatalog = await load('src/kernel/contracts/index.mjs')
    const oldSchemas = await load('src/kernel/contracts/index.mjs')
    const oldPolicy = await load('src/domain/policy/index.mjs')
    const oldFeatures = await load('src/infrastructure/fs/index.mjs')
    const panelLegacy = await load('src/interface/panel/index.mjs')
    const server = await load('src/interface/panel/index.mjs')

    t.eq(oldEnv.CODES, kErrors.CODES, 'CODES 单一对象（legacy facade = kernel）')
    t.eq(oldEnv.WARNING_CODES, kErrors.WARNING_CODES, 'WARNING_CODES 单一对象')
    t.eq(oldEnv.wbError, kErrors.wbError, 'wbError 单一函数')
    t.eq(oldEnv.ok, kEnvelope.ok, 'ok 单一函数')
    t.eq(oldEnv.fail, kEnvelope.fail, 'fail 单一函数')
    t.eq(oldEnv.warn, kEnvelope.warn, 'warn 单一函数')
    t.eq(oldEnv.toReceipt, kEnvelope.toReceipt, 'toReceipt 单一函数')
    t.eq(oldEnv.nowIso, kTime.nowIso, 'nowIso 单一函数')
    t.eq(kIndex.CODES, kErrors.CODES, 'kernel/index 暴露同一 CODES')
    t.ok(Object.isFrozen(kErrors.CODES), 'CODES 冻结')

    const err = kErrors.wbError('NEEDS_KEY', 'msg', { hint: 'hint', data: { a: 1 }, warnings: [{ code: 'X', message: 'w' }] })
    t.eq(err.toReceipt('act'), kEnvelope.toReceipt('act', err), 'WbError.toReceipt 与 toReceipt 形状一致')

    t.eq(oldCatalog.TOOL_CATALOG, kContracts.TOOL_CATALOG, 'TOOL_CATALOG 单一对象')
    t.eq(oldCatalog.CATEGORIES, kContracts.CATEGORIES, 'CATEGORIES 单一对象')
    t.eq(oldCatalog.PANEL_TOOL, kContracts.PANEL_TOOL, 'PANEL_TOOL 单一对象')
    t.eq(oldSchemas.READ, kSchemas.READ, '工具 schema 单一对象（READ）')
    t.eq(oldSchemas.EXPORT, kSchemas.EXPORT, '工具 schema 单一对象（EXPORT）')
    t.eq(panelLegacy.PANEL_ACTIONS, kPanel.PANEL_ACTIONS, 'PANEL_ACTIONS 单一对象（panel-legacy）')
    t.eq(server.PANEL_ACTIONS, kPanel.PANEL_ACTIONS, 'PANEL_ACTIONS 单一对象（server index）')
    t.eq(panelLegacy.PIPELINE_ALIASES, kPanel.PIPELINE_ALIASES, 'PIPELINE_ALIASES 单一对象')
    t.eq(oldFeatures.FEATURE_ORDER, kPanel.FEATURE_ORDER, 'FEATURE_ORDER 单一对象')
    t.eq([...server.READONLY].sort().join(','), [...kPanel.READONLY_PANEL_ACTIONS].sort().join(','), 'READONLY 由 kernel 只读动作派生')

    t.eq(oldPolicy.RUN_MODES, policy.RUN_MODES, 'RUN_MODES 单一对象（domain/policy）')
    t.eq(oldPolicy.TIERS, policy.TIERS, 'TIERS 单一对象')
    t.eq(oldPolicy.actionAllowed, policy.actionAllowed, 'actionAllowed 单一函数')
    t.eq(oldPolicy.resolveRunTier, policy.resolveRunTier, 'resolveRunTier 单一函数')
    t.eq(policy.RUN_MODES.join(','), 'light,full,incremental', '运行档位枚举不变')

    t.eq(kStatus.CURATOR_COVERAGE_STATUSES.join(','), 'extracted,non-setting,process-omitted,duplicate,pending,blocked', '整理覆盖状态词表不变')
    t.eq(kStatus.OPTIMIZER_DISPOSITIONS.join(','), 'confirmed,dismissed,needs-user', '优化处置词表不变')
    t.eq(kStatus.GRAPH_STATUSES.join(','), 'observed,proposed,confirmed,deprecated', '图谱状态词表不变')
    const wb = await load('src/application/experts/index.mjs')
    t.eq(wb.CURATOR_COVERAGE_STATUSES, kStatus.CURATOR_COVERAGE_STATUSES, 'expert-workbook 复用 kernel 覆盖状态')
    t.eq(wb.OPTIMIZER_DISPOSITIONS, kStatus.OPTIMIZER_DISPOSITIONS, 'expert-workbook 复用 kernel 处置状态')
  },
}
