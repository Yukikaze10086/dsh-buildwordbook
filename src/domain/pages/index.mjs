// pure page view filtering (no IO) — shared by application and render infrastructure.
import { PLAYER_VISIBILITIES } from '../../kernel/index.mjs'

/** 导出前裁剪 runtime：玩家版不能带 GM-only 状态/选项，也不保留断掉的转移目标。 */
export function filterPageRuntimeForView(runtime, view = 'all') {
  if (!runtime || typeof runtime !== 'object') return null
  if (view !== 'player') return runtime
  const allowed = new Set(PLAYER_VISIBILITIES)
  if (runtime.visibility && !allowed.has(runtime.visibility)) return null
  const states = (Array.isArray(runtime.states) ? runtime.states : [])
    .filter((state) => !state?.visibility || allowed.has(state.visibility))
    .map((state) => ({
      ...state,
      choices: (Array.isArray(state?.choices) ? state.choices : []).filter((choice) => !choice?.visibility || allowed.has(choice.visibility)),
    }))
  const visible = new Set(states.map((state) => String(state.id ?? '')))
  const cleaned = states.map((state) => ({
    ...state,
    choices: state.choices.filter((choice) => visible.has(String(choice.to ?? ''))),
  }))
  if (!visible.has(String(runtime.initial ?? ''))) return null
  return { ...runtime, states: cleaned }
}
