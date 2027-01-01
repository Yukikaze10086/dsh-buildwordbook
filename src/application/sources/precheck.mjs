// 父会话/面板委托前的只读预检（历史计划 P2 基础）。
// 只检查已确认来源的可读性与重复，不扫描/导入/写任何内容。
import { listSources, resolveSource } from './sources.mjs'

function normalize(value) {
  return String(value ?? '').replace(/[\\/]+/g, '/').replace(/^\.\//, '').trim()
}

export function precheckWorkspace(context) {
  const listed = listSources(context, { limit: 100000 })
  const sources = Array.isArray(listed?.sources) ? listed.sources : []
  const errors = []
  const warnings = []
  const seenPaths = new Map()
  const seenUrls = new Map()
  for (const source of sources) {
    const sourcePath = normalize(source?.path)
    const url = normalize(source?.url)
    if (sourcePath) {
      if (seenPaths.has(sourcePath)) warnings.push(`来源路径重复：${sourcePath}`)
      else seenPaths.set(sourcePath, true)
      if (source?.kind !== 'url' && !url) {
        const resolved = resolveSource(context, sourcePath)
        if (!resolved) errors.push(`已确认来源不可读或不在工作区：${sourcePath}`)
        else {
          try {
            resolved.read()
          } catch (error) {
            errors.push(`已确认来源正文抽取失败：${sourcePath} —— ${error?.message ?? error}`)
          }
        }
      }
    }
    if (url) {
      if (seenUrls.has(url)) warnings.push(`来源 URL 重复：${url}`)
      else seenUrls.set(url, true)
    }
  }
  if (!listed?.hasManifest) errors.push('还没有已确认来源清单。')
  return {
    ok: errors.length === 0,
    hasManifest: Boolean(listed?.hasManifest),
    checked: sources.length,
    errors,
    warnings,
  }
}
