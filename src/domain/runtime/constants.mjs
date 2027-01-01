// 同进程插件运行时上下文（不持久化）。
// 用于让 preset 子插件/专家工具拿到 Host 的 dataDir，而不把控制面路径写进 handoff。

const RUNTIME = {
  dataDir: null,
  repoDir: '大肥鱼仓库',
  studioDir: '大肥鱼工作室',
}

export function setPluginRuntime(next = {}) {
  if (next && Object.prototype.hasOwnProperty.call(next, 'dataDir')) {
    RUNTIME.dataDir = next.dataDir ? String(next.dataDir) : null
  }
  if (next && next.repoDir) RUNTIME.repoDir = String(next.repoDir)
  if (next && next.studioDir) RUNTIME.studioDir = String(next.studioDir)
  return { ...RUNTIME }
}

export function pluginDataDir() {
  return RUNTIME.dataDir
}

export function pluginRuntime() {
  return { ...RUNTIME }
}

export function resetPluginRuntime() {
  RUNTIME.dataDir = null
}
