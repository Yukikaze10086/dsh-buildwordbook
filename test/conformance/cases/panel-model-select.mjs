// 面板模型选择黑盒用例：modelSelect（真实 handlePanelRequest + 宿主模型服务桩）。
import { panelView } from '../support.mjs'

export const id = 'panel-model-select'
export const description = '面板动作：modelSelect（默认模型保存读回、重复选择 changed=false、目录外模型拒绝）'
export const covers = { tools: [], panelActions: ['modelSelect'] }

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({ name: 'panel-model-select' })
  let selection = { provider: 'deepseek', model: 'deepseek-chat' }
  const services = {
    modelController: {
      async catalog() {
        return {
          groups: [
            { id: 'deepseek', models: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] },
          ],
        }
      },
    },
    agentDefaultModel: {
      currentSelection: () => selection,
      saveSelection: (next) => { selection = next },
    },
  }
  const panel = (body) => ctx.panel(ws, 'modelSelect', body, { services })
  const selected = await panel({ provider: 'deepseek', model: 'deepseek-reasoner' })
  const same = await panel({ provider: 'deepseek', model: 'deepseek-reasoner' })
  const rejected = await panel({ provider: 'deepseek', model: 'not-in-catalog' })
  const missing = await panel({ model: 'deepseek-reasoner' })
  const view = (response, dataKeys) => panelView(response, dataKeys)
  const keys = ['ok', 'scope', 'selection', 'changed', 'source', 'modelRoutes', 'account', 'price']
  return {
    selected: view(selected, keys),
    same: view(same, [...keys, 'modelRoutes']),
    rejected: view(rejected, []),
    missing: view(missing, []),
    selectionAfter: selection,
    checks: {
      selectedSaved: selected.body?.ok === true && selected.body?.data?.selection?.model === 'deepseek-reasoner' && selected.body?.data?.changed === true,
      repeatNoChange: same.body?.ok === true && same.body?.data?.changed === false,
      outOfCatalogRejected: rejected.body?.ok === false && rejected.body?.code === 'INVALID_CONTENT',
      missingProviderRejected: missing.body?.ok === false && missing.body?.code === 'INVALID_CONTENT',
      selectionUnchangedByRejects: selection.provider === 'deepseek' && selection.model === 'deepseek-reasoner',
    },
  }
}
