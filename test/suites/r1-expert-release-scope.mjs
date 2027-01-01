// D5.3：专家释放按调用方 rootSessionId 收敛，不跨会话按 name/childId 回退。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/专家释放会话收敛（D5.3）',
  layer: 'tools',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const { selectChildForRelease } = await load('src/interface/tools/expert.mjs')
    const records = [
      { childId: 'child-A-opt', name: 'opt-a', role: 'optimizer', rootSessionId: 'root-A' },
      { childId: 'child-A-cur', name: 'cur-a', role: 'curator', rootSessionId: 'root-A' },
      { childId: 'child-B-opt', name: 'opt-b', role: 'optimizer', rootSessionId: 'root-B' },
    ]
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-B', childId: 'child-A-opt' }), null, 'D5.3：父 B 按 childId 不能释放父 A 的 optimizer')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-B', name: 'opt-a' }), null, 'D5.3：父 B 按 name 不能释放父 A 的 optimizer')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-B', name: 'opt-a', childId: 'child-B-opt' })?.childId, 'child-B-opt', 'D5.3：name/childId 混用时仍只命中调用方会话内的 childId')
    t.eq(selectChildForRelease(records, { rootSessionId: '', childId: 'child-A-opt' }), null, 'D5.3：无调用方 rootSessionId 时拒绝')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-A', childId: 'child-A-opt' })?.childId, 'child-A-opt', 'D5.3：父 A 按 childId 可释放自己的 optimizer')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-A', name: 'opt-a' })?.childId, 'child-A-opt', 'D5.3：父 A 按 name 可释放自己的 optimizer')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-B', childId: 'child-B-opt' })?.childId, 'child-B-opt', 'D5.3：父 B 可释放自己的 optimizer')
    t.eq(selectChildForRelease(records, { rootSessionId: 'root-B', childId: 'child-A-cur' }), null, 'D5.3：跨会话释放 curator 同样拒绝')
  },
}
