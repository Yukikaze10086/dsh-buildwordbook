// 只读 conformance 用例：空 V2 工作区（生产约束启动）的 wb_list 回执规范化基线。
import { receiptView } from '../support.mjs'

export const id = 'wb-list-empty'
export const description = 'wb_list 在空 V2 工作区的公开回执（默认 + includeDeleted/limit）'
export const covers = { tools: ['wb_list'], panelActions: [] }

export async function run(ctx) {
  const ws = await ctx.makeWorkspace({ name: 'wb-list' })
  const plugin = await ctx.boot(ws)
  const receipts = [
    await ctx.tool(plugin, ws, 'wb_list', {}),
    await ctx.tool(plugin, ws, 'wb_list', { limit: 10, includeDeleted: true }),
  ]
  return { receipts: receipts.map((r) => receiptView(r, ['group', 'total', 'children', 'hasEntries', 'categories', 'next'])) }
}
