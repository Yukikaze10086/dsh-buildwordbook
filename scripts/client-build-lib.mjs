// CLIENT_BUILD 守卫（2026-12-05）：改了 client.js 就必须升构建号。
//
// 为什么需要：面板是"每次请求读盘"的，改完不升构建号，用户看到的构建号不变，就无法判断
// 浏览器里跑的是新代码还是旧缓存 —— 排查时等于少一条证据。
// 规则：`client.js` 的 sha256 与 `.client-build.json` 记录的一致 → 通过；
//       不一致时，只有 `CLIENT_BUILD` 也变了才算「升级过」；否则判失败。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const STATE_FILE = '.client-build.json'
const CLIENT_BUILD_RE = /const CLIENT_BUILD\s*=\s*'([^']*)'/

function readClientBuild(clientSource) {
  const match = CLIENT_BUILD_RE.exec(String(clientSource ?? ''))
  return match ? match[1] : null
}

function hashOf(text) {
  return `sha256:${crypto.createHash('sha256').update(String(text)).digest('hex')}`
}

export function checkClientBuild({ root, write = false } = {}) {
  const clientFile = path.join(root, 'client.js')
  const stateFile = path.join(root, STATE_FILE)
  let source = ''
  try {
    source = fs.readFileSync(clientFile, 'utf8')
  } catch (error) {
    return { ok: false, reason: `读不到 client.js：${error.message}` }
  }
  const build = readClientBuild(source)
  const hash = hashOf(source)
  let state = null
  try {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  } catch {
    state = null
  }

  const persist = () => {
    if (!write) return false
    try {
      fs.writeFileSync(stateFile, `${JSON.stringify({ build, hash, file: 'client.js', updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8')
      return true
    } catch {
      return false
    }
  }

  if (!state) {
    if (!write) {
      return { ok: false, build, hash, reason: `${STATE_FILE} 不存在：非写入校验只在指纹已落盘时通过。请由授权者运行 node scripts/check-client-build.mjs --write 先记录基线` }
    }
    if (!persist()) return { ok: false, build, hash, reason: `无法写入 ${STATE_FILE}，基线未落盘` }
    return { ok: true, build, hash, initialized: true, reason: '首次记录构建指纹' }
  }
  if (state.hash === hash) return { ok: true, build, hash, unchanged: true }

  if (write) {
    if (!persist()) return { ok: false, build, hash, reason: `无法写入 ${STATE_FILE}，指纹未落盘` }
    return { ok: true, build, hash, previousBuild: state.build ?? null, bumped: state.build !== build, written: true }
  }
  if (state.build !== build) {
    return {
      ok: false,
      build,
      hash,
      reason: `CLIENT_BUILD 已从 '${state.build ?? '?'}' 升到 '${build}'，但 ${STATE_FILE} 里的指纹尚未落盘 —— 请由授权者运行 node scripts/check-client-build.mjs --write 重记基线`,
    }
  }
  return {
    ok: false,
    build,
    hash,
    reason: `client.js 改过了（指纹与 ${STATE_FILE} 不一致），但 CLIENT_BUILD 还是 '${build}' —— 请升构建号后再提交`,
  }
}
