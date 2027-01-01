// 条目相对路径越界守卫（纯函数 + 文件端口）。
import { wbError, CODES } from '../../kernel/index.mjs'

export function assertInside(root, rel, port) {
  if (!port) throw new Error('assertInside 需要文件端口（context.ports.fs）。')
  const base = port.resolve(root)
  const abs = port.resolve(base, rel)
  if (abs !== base && !abs.startsWith(base + port.sep)) {
    throw wbError(CODES.INVALID_NAME, `路径越界：${rel}`, { hint: '名字里出现 .. 或绝对路径；改名字重试。', data: { root: base, resolved: abs } })
  }
  return abs
}
