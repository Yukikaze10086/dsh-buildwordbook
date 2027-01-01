import fs from 'node:fs'
// 2.2.1 WP-02~14：infrastructure/extraction 公共入口（由模块聚合；跨上下文只从这里导入）。
import { KIND, extractDocxText, extractDocText, extractSourceText, readTextFile, detectMode, SHARE_URL_RE, ingestShare } from './adapters.mjs'
import { writeZip, collectFiles } from './zip.mjs'

export { KIND, extractDocxText, extractDocText, extractSourceText, readTextFile, detectMode, SHARE_URL_RE, ingestShare, writeZip, collectFiles }

export function fileSizeOf(file) {
  try { return fs.statSync(file).size } catch { return null }
}
