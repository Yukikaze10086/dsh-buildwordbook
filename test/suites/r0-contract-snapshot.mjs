// R0：公共契约快照一致性（19 工具 / 20 面板动作 / 错误码）。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r0/公共契约快照（19 工具 · 20 面板动作 · 错误码）',
  layer: 'infra',
  kind: 'new',
  batch: 'R0',
  async run(t) {
    const { checkContractSnapshot } = await load('scripts/generate-contracts-snapshot.mjs')
    const result = await checkContractSnapshot()
    t.eq(result.ok, true, `契约快照与运行时一致${result.ok ? '' : '：' + result.reason}`)
    const snap = result.actual
    t.eq(snap.toolsCount, 20, '工具数 20')
    t.eq(snap.tools.length, 20, '快照列出 20 个工具')
    t.eq(snap.panelActionsCount, 23, '2.2.2 面板动作数 23（含冻结 page/completerGrant）')
    t.eq(snap.panelActions.length, 23, '2.2.2 快照列出 23 个面板动作')
    t.ok(snap.tools.every((item) => item.schema && typeof item.schema === 'object'), '每个工具都带 schema')
    t.ok(snap.tools.filter((item) => Array.isArray(item.actions)).length >= 3, '带 actions 的工具已进快照')
    t.ok(snap.errorCodes.includes('NEEDS_KEY') && snap.errorCodes.includes('REV_CONFLICT'), '错误码含关键安全码')
    t.ok(snap.warningCodes.includes('WORKSPACE_FROM_CACHE'), '告警码进快照')
    t.eq(snap.featureOrder.length, 10, '能力开关顺序 10 项')
    t.ok(snap.knownMetadataDrift.some((x) => x.includes('wb_lineage')), '记录已知元数据漂移')
  },
}
