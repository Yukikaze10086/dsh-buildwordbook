// 工作区语料自动发现。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-workspace-corpus
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

const REPO_DIR_NAME = '大肥鱼仓库'
const LINKS_FILE_NAME = '链接清单.txt'
const CONTROL_FILES = new Set([LINKS_FILE_NAME, '链接.txt', '外部链接.txt', '说明.md', 'inventory.json'])

const CORPUS_DIR_NAME = REPO_DIR_NAME
export { LINKS_FILE_NAME, CONTROL_FILES }

export const INGESTIBLE_EXT = new Set([
  '.txt', '.md', '.markdown', '.html', '.htm', '.log', '.docx', '.doc',
  '.jsonl', '.zstd', '.zip',
])

function isNoise(name) {
  return name.startsWith('.') || name.startsWith('~$') || name.endsWith('.tmp')
}

function scanCorpus(cwd, dirName = CORPUS_DIR_NAME, port) {
  if (!port) throw new Error('scanCorpus 需要文件端口。')
  const dir = port.resolve(cwd, dirName)
  if (!port.exists(dir)) return { dir, exists: false, files: [], skipped: [] }

  const files = []
  const skipped = []
  const walk = (current) => {
    let entries
    try {
      entries = port.readdir(current)
    } catch {
      return
    }
    for (const entry of entries) {
      if (isNoise(entry.name)) continue
      const full = port.join(current, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!entry.isFile()) continue
      if (CONTROL_FILES.has(entry.name)) continue
      const ext = port.extname(entry.name).toLowerCase()
      if (INGESTIBLE_EXT.has(ext)) files.push(full)
      else skipped.push(full)
    }
  }
  walk(dir)
  files.sort()
  skipped.sort()
  return { dir, exists: true, files, skipped }
}

export function readLinksFile(cwd, { dir = CORPUS_DIR_NAME, file: fileName = LINKS_FILE_NAME } = {}, port) {
  if (!port) throw new Error('readLinksFile 需要文件端口。')
  const file = port.resolve(cwd, dir, fileName)
  if (!port.exists(file)) return { file, exists: false, urls: [], invalid: [] }

  let raw = ''
  try {
    raw = port.readText(file)
  } catch (error) {
    return { file, exists: true, urls: [], invalid: [`读取失败：${error.message}`] }
  }

  const urls = []
  const invalid = []
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim()
    if (text === '' || text.startsWith('#')) continue
    const match = /https?:\/\/[^\s<>"'）)】]+/.exec(text)
    if (match) {
      urls.push(match[0])
    } else {
      invalid.push(text)
    }
  }

  return { file, exists: true, urls: [...new Set(urls)], invalid }
}

function corpusHint(cwd) {
  return [
    `约定：把设定资料放进工作区里的「${CORPUS_DIR_NAME}/」文件夹；`,
    `要抓的网页写进「${CORPUS_DIR_NAME}/${LINKS_FILE_NAME}」，一行一个链接。`,
  ].join('\n')
}

export function discoverCorpus(cwd, opts = {}, port) {
  if (!port) throw new Error('discoverCorpus 需要文件端口。')
  const corpus = scanCorpus(cwd, opts.dir, port)
  const links = readLinksFile(cwd, opts, port)

  const anyFiles = corpus.files.length > 0
  const anyLinks = links.urls.length > 0
  return {
    cwd,
    corpus,
    links,

    hasWork: anyFiles || anyLinks,
    hint: corpusHint(cwd),
  }
}
