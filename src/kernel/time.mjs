// 2.2.1 WP-01：时间与故障注入开关（原 core/envelope.mjs 尾部并入 kernel/time）。

const FLAGS = new Set(['db-fail', 'lock-hold', 'fs-fail', 'txt-write'])

export function faultOf() {
  const raw = String(process.env.WB_FAULT ?? '').trim()
  if (!raw) return null
  const [flag] = raw.split('=')
  return FLAGS.has(flag) ? flag : null
}

export function faulted(flag, message = 'fault injected') {
  if (faultOf() !== flag) return
  const error = new Error(`${message} (WB_FAULT=${flag})`)
  error.code = 'WB_FAULT'
  error.fault = flag
  throw error
}

export function nowIso() {
  const raw = String(process.env.WB_FAULT ?? '')
  const match = /^clock=(.+)$/.exec(raw)
  if (match) {
    const pinned = new Date(match[1])
    if (!Number.isNaN(pinned.getTime())) return pinned.toISOString()
  }
  return new Date().toISOString()
}
