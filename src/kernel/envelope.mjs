// 2.2.1 WP-01：回执 envelope 的纯形状（kernel）。
import { CODES, WARNING_CODES, WbError } from './errors.mjs'

export function ok(action, data = null, { warnings = [], provenance, hint = '' } = {}) {
  const receipt = { ok: true, action }
  if (data !== null && data !== undefined) receipt.data = data
  if (hint) receipt.hint = hint
  receipt.warnings = warnings
  if (provenance) receipt.provenance = provenance

  if (receipt.data && typeof receipt.data === 'object' && receipt.data.next === undefined) {
    const next = receipt.data.note ?? receipt.data.hint
    if (typeof next === 'string' && next) receipt.data.next = next
  }
  return receipt
}

export function fail(action, code, message, { hint = '', data = null, warnings = [] } = {}) {
  const receipt = { ok: false, action, code, message }
  if (hint) receipt.hint = hint
  if (data !== null && data !== undefined) receipt.data = data
  receipt.warnings = warnings
  return receipt
}

export function warn(code, message, at = null) {
  const w = { code, message }
  if (at) w.at = at

  if (!Object.prototype.hasOwnProperty.call(WARNING_CODES, code)) w.unknown = true
  return w
}

export function toReceipt(action, error) {
  if (error instanceof WbError) return error.toReceipt(action)
  return fail(action, CODES.INTERNAL_ERROR, String(error?.message ?? error).slice(0, 500), {
    hint: '这是兜底错误：先看 warnings 与 hints；仍不行就把这条 message 原样反馈给插件维护者。',
  })
}
