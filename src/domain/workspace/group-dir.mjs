// 2.2.1 WP-02：组目录名的纯校验（v1/v2 共用；不碰 IO）。
export const DEFAULT_GROUP_DIR = '未分组'
export const RESERVED_GROUP_DIRS = Object.freeze(['未分组', '投递', '分享链接', '设定', '成品', '工作区', '.wb'])
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i

export function isReservedGroupDir(dir) {
  const name = String(dir ?? '').trim()
  return !name || RESERVED_GROUP_DIRS.includes(name)
}

export function assertGroupDir(dir, { allowDefault = false } = {}) {
  const name = String(dir ?? '').trim()
  if (!name) throw new Error('v2 要求每个组都有目录名（默认组是「未分组」）')
  if (!(allowDefault && name === DEFAULT_GROUP_DIR) && RESERVED_GROUP_DIRS.includes(name)) {
    throw new Error(`组目录名是保留字：${name}`)
  }
  if (/[\\/:*?"<>|]/.test(name) || name === '.' || name === '..' || /[. ]$/.test(name) || WINDOWS_RESERVED.test(name)) {
    throw new Error(`组目录名不合法：${name}`)
  }
  return name
}
