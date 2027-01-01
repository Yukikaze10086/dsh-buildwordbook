// 2.2+ 中性路径名常量（不包含任何 V1 工作区布局/回退逻辑）。
// V1 旧布局（创作台/成品库/设定条目.db）只允许离线迁移脚本在脚本内私有定义，运行时不得引用。
import path from 'node:path'

export const REPO_DIR_NAME = '大肥鱼仓库'
export const REPO_INBOX_NAME = '投递'
export const REPO_LINKS_DIR_NAME = '分享链接'
export const LINKS_FILE_NAME = '链接清单.txt'
export const RESULTS_DIR_NAME = '成品'
export const STORE_SNAPSHOT_FILE_NAME = '设定条目.db'
export const RESULTS_BOOK_HTML = '世界书.html'
export const RESULTS_BOOK_JSON = '世界书.json'
export const RESULTS_MINDMAP_HTML = '世界书思维导图.html'
export const RESULTS_MINDMAP_MD = '世界书思维导图.md'
export const RESULTS_MINDMAP_JSON = '世界书思维导图.json'
export const RESULTS_GRAPH_HTML = '知识图谱.html'
export const RESULTS_EVOLUTION_MD = '演变时间线.md'

/** 相对工作区的展示路径（回执/水印用），只依赖 paths.cwd。 */
export function relativeToWorkspace(paths, file) {
  if (!file) return ''
  return path.relative(paths.cwd, file).split(path.sep).join('/')
}
