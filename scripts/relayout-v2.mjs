#!/usr/bin/env node
// 布局 v1 → v2 迁移（复制式）：把旧工作区复制到新目录，再重排成组优先。
//
//   node scripts/relayout-v2.mjs --from <旧工作区> --to <新工作区> --dry-run
//   node scripts/relayout-v2.mjs --from <旧工作区> --to <新工作区> --apply
//
// 规则：
//   输入：大肥鱼仓库/投递/<组>/* → 大肥鱼仓库/<组>/投递/*
//         大肥鱼仓库/分享链接/<组>/* → 大肥鱼仓库/<组>/分享链接/*
//         默认组：投递/* → 未分组/投递/*；分享链接/* → 未分组/分享链接/*
//   产出：创作台/设定条目/<组>/* → 工作室/<组>/设定/*
//         成品库/<组>/* → 工作室/<组>/成品/*
//         回收站/<组>/* → 工作室/<组>/工作区/回收站/*
//         草稿/<组>/* → 工作室/<组>/工作区/草稿/*
//         任务书-<gid>-*.md → 工作室/<组>/工作区/任务书.md
//   库：旧根库按 group_id 拆到 工作室/<组>/设定.db
//   引用：条目正文 / 来源清单 / 引用历史 里的 大肥鱼仓库/投递/... 前缀同步改写
//
// 只复制、不动源；新目录必须不存在或为空（--force 可覆盖）。

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { layoutBase, groupDirsV2, ensureGroupDirsV2, ensureWorkspaceV2, DEFAULT_GROUP_DIR } from '../src/infrastructure/fs/index.mjs'
import { writeRegistry } from '../src/infrastructure/workspace/index.mjs'

const args = process.argv.slice(2)
const option = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : null
}
const flag = (name) => args.includes(`--${name}`)

const from = option('from')
const to = option('to')
const dryRun = flag('dry-run') || !flag('apply')
if (!from || !to) {
  console.error('用法：node scripts/relayout-v2.mjs --from <旧工作区> --to <新工作区> [--dry-run|--apply]')
  process.exit(2)
}
if (path.resolve(from) === path.resolve(to)) {
  console.error('--from 与 --to 不能相同：本脚本是复制式迁移')
  process.exit(2)
}
if (fs.existsSync(to) && fs.readdirSync(to).length > 0 && !flag('force')) {
  console.error(`目标目录非空：${to}（加 --force 覆盖）`)
  process.exit(2)
}

const log = (...parts) => console.log(...parts)
let oldStudio = path.join(from, '大肥鱼工作室')
let oldWorkbench = ['创作台', '工作区'].map((name) => path.join(oldStudio, name)).find((dir) => fs.existsSync(dir))
let oldDocs = oldWorkbench ? path.join(oldWorkbench, '设定条目') : path.join(oldStudio, '设定条目')
let oldStore = oldWorkbench ? path.join(oldWorkbench, '设定条目.db') : path.join(oldStudio, '设定条目.db')
let oldResults = ['成品库', '成品'].map((name) => path.join(oldStudio, name)).find((dir) => fs.existsSync(dir))
let oldTrash = path.join(oldStudio, '回收站')
let oldRepo = path.join(from, '大肥鱼仓库')

function readGroups() {
  if (!fs.existsSync(oldStore)) return [{ gid: '00', name: '未分组', dir: '', archived_at: null }]
  const tmp = path.join(osTmp(), `wb-old-${Date.now()}.db`)
  fs.copyFileSync(oldStore, tmp)
  for (const side of ['-wal', '-shm']) if (fs.existsSync(`${oldStore}${side}`)) fs.copyFileSync(`${oldStore}${side}`, `${tmp}${side}`)
  const db = new DatabaseSync(tmp, { readOnly: true })
  const rows = db.prepare('SELECT gid,name,dir,archived_at FROM groups ORDER BY gid').all().map((row) => ({ ...row }))
  db.close()
  for (const side of ['', '-wal', '-shm']) fs.rmSync(`${tmp}${side}`, { force: true })
  return rows
}

function osTmp() {
  return process.env.TEMP || process.env.TMP || '/tmp'
}

function moveFiles(fromDir, toDir) {
  if (!fs.existsSync(fromDir)) return 0
  fs.mkdirSync(toDir, { recursive: true })
  let n = 0
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const src = path.join(fromDir, entry.name)
    const dst = path.join(toDir, entry.name)
    fs.renameSync(src, dst)
    n += 1
  }
  return n
}

function moveTree(fromDir, toDir) {
  if (!fs.existsSync(fromDir)) return 0
  fs.mkdirSync(toDir, { recursive: true })
  let n = 0
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const src = path.join(fromDir, entry.name)
    const dst = path.join(toDir, entry.name)
    if (entry.isDirectory()) {
      n += moveTree(src, dst)
      try { fs.rmdirSync(src) } catch { /* 非空/占用就留着 */ }
    } else if (entry.isFile()) {
      fs.renameSync(src, dst)
      n += 1
    }
  }
  return n
}

/** 只搬目录根下的内容，跳过属于其它组的子目录（默认组的成品/草稿/回收站里可能混着组目录）。 */
function moveRootExcept(fromDir, toDir, excludedDirs = []) {
  if (!fs.existsSync(fromDir)) return 0
  fs.mkdirSync(toDir, { recursive: true })
  const excluded = new Set(excludedDirs)
  let n = 0
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (entry.isDirectory() && excluded.has(entry.name)) continue
    const src = path.join(fromDir, entry.name)
    const dst = path.join(toDir, entry.name)
    if (entry.isDirectory()) n += moveTree(src, dst)
    else if (entry.isFile()) {
      fs.renameSync(src, dst)
      n += 1
    }
  }
  return n
}

/** schema v7 setting_graph 按组重建：setting 节点/关系边按组，框架节点按组绑定引用带入。 */
function scopeGraphPayload(payload, gid, liveSids = new Set()) {
  const nodes = Array.isArray(payload?.nodes) ? payload.nodes : []
  const edges = Array.isArray(payload?.edges) ? payload.edges : []
  const tags = Array.isArray(payload?.tags) ? payload.tags : []
  const claims = Array.isArray(payload?.claims) ? payload.claims : []

  const settingNodes = nodes.filter((node) => {
    if (node?.kind !== 'setting') return false
    if (String(node.groupId ?? '') === String(gid)) return true
    const sid = String(node.sid ?? String(node.id ?? '').replace(/^sid:/, ''))
    return liveSids.has(sid) && !node.groupId
  })
  const settingIds = new Set(settingNodes.map((node) => node.id))

  const selectedEdges = edges.filter((edge) => {
    if (edge?.kind === 'setting-relation') {
      return String(edge.groupId ?? '') === String(gid) || (settingIds.has(edge.from) && settingIds.has(edge.to))
    }
    if (edge?.kind === 'framework-binding') return String(edge.groupId ?? '') === String(gid)
    return false
  })
  const frameworkIds = new Set()
  for (const edge of selectedEdges) {
    if (edge.kind === 'framework-binding' && frameworkIds) frameworkIds.add(edge.to)
  }
  for (const edge of edges) {
    if (edge?.kind !== 'framework-binding') continue
    if (String(edge.groupId ?? '') === String(gid)) frameworkIds.add(edge.to)
  }
  // 框架关系只在两端框架都属于本组时带入；避免把另一组的框架关系复制到本组。
  for (const edge of edges) {
    if (edge?.kind === 'framework-relation' && frameworkIds.has(edge.from) && frameworkIds.has(edge.to)) selectedEdges.push(edge)
  }
  const frameworkNodes = nodes.filter((node) => node?.kind === 'framework' && frameworkIds.has(node.id))
  const selectedNodes = [...settingNodes, ...frameworkNodes]
  const selectedNodeIds = new Set(selectedNodes.map((node) => node.id))
  const selectedClaimList = claims.filter((claim) => selectedNodeIds.has(claim?.subject))
  const selectedClaimIds = new Set(selectedClaimList.map((claim) => claim.id))
  const selectedEdgeIds = new Set(selectedEdges.map((edge) => edge.id))
  const selectedTags = tags.filter((tag) => selectedNodeIds.has(tag?.target) || selectedEdgeIds.has(tag?.target) || selectedClaimIds.has(tag?.target))
  return {
    ...payload,
    nodes: selectedNodes,
    edges: selectedEdges,
    tags: selectedTags,
    claims: selectedClaimList,
  }
}

function rewriteText(file, pairs) {
  let text = fs.readFileSync(file, 'utf8')
  let changed = 0
  for (const [before, after] of pairs) {
    if (!before || before === after) continue
    const next = text.split(before).join(after)
    if (next !== text) {
      text = next
      changed += 1
    }
  }
  if (changed) fs.writeFileSync(file, text, 'utf8')
  return changed
}

function rewriteJson(value, pairs) {
  if (typeof value === 'string') {
    let out = value
    for (const [before, after] of pairs) out = out.split(before).join(after)
    return out
  }
  if (Array.isArray(value)) return value.map((item) => rewriteJson(item, pairs))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) out[key] = rewriteJson(item, pairs)
    return out
  }
  return value
}

const groups = readGroups()
const plan = groups.map((group) => {
  const dir = group.gid === '00' ? DEFAULT_GROUP_DIR : String(group.dir || group.name || group.gid)
  return { ...group, dir }
})

log(`源：${from}`)
log(`目标：${to}`)
log(`组：${plan.map((g) => `${g.gid}/${g.name}/${g.dir}`).join('；')}`)

if (dryRun) {
  for (const group of plan) {
    const oldGroupDocs = group.gid === '00' ? oldDocs : path.join(oldDocs, group.dir)
    const count = fs.existsSync(oldGroupDocs) ? fs.readdirSync(oldGroupDocs).filter((f) => f.endsWith('.txt')).length : 0
    log(`  ${group.gid} ${group.name} → 设定/*.txt=${count}；库 ${oldStore} → ${group.dir}/设定.db`)
  }
  log('dry-run：未写任何文件。加 --apply 执行。')
  process.exit(0)
}

fs.mkdirSync(to, { recursive: true })
fs.cpSync(from, to, { recursive: true, force: true })

const base = layoutBase({ cwd: to, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
ensureWorkspaceV2({ cwd: to, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })

// 之后所有搬迁都在**副本**上做，源工作区一个字节不动。
oldStudio = path.join(to, '大肥鱼工作室')
oldWorkbench = ['创作台', '工作区'].map((name) => path.join(oldStudio, name)).find((dir) => fs.existsSync(dir))
oldDocs = oldWorkbench ? path.join(oldWorkbench, '设定条目') : path.join(oldStudio, '设定条目')
oldStore = oldWorkbench ? path.join(oldWorkbench, '设定条目.db') : path.join(oldStudio, '设定条目.db')
oldResults = ['成品库', '成品'].map((name) => path.join(oldStudio, name)).find((dir) => fs.existsSync(dir))
oldTrash = path.join(oldStudio, '回收站')
oldRepo = path.join(to, '大肥鱼仓库')

const registry = { version: 1, groups: {} }
const reports = []

const oldLogs = oldWorkbench ? path.join(oldWorkbench, '工作日志') : null
const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}
const groupMap = oldLogs ? readJson(path.join(oldLogs, '来源分组.json')) : null
const oldManifest = oldLogs ? readJson(path.join(oldLogs, '来源清单.json')) : null
const oldHistory = oldLogs ? readJson(path.join(oldLogs, '引用历史.json')) : null
const globalLinks = (() => {
  const file = path.join(oldRepo, '链接清单.txt')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
})()

// 旧分组表把部分根级分享链接文件归给非默认组；先按归属把它们从根目录搬到对应组，
// 避免 group 00 的 moveFiles 把其它组的文件先吞掉。
const planByGid = new Map(plan.map((g) => [g.gid, g]))
const ownerByOldFile = new Map()
for (const [gid, bucket] of Object.entries(groupMap?.groups ?? {})) {
  for (const file of Array.isArray(bucket?.files) ? bucket.files : []) {
    try {
      const abs = path.resolve(to, String(file).replace(/\\/g, '/'))
      ownerByOldFile.set(abs, gid)
    } catch { /* ignore */ }
  }
}
if (ownerByOldFile.size > 0) {
  for (const sub of ['投递', '分享链接']) {
    const rootDir = path.join(oldRepo, sub)
    if (!fs.existsSync(rootDir)) continue
    for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const src = path.join(rootDir, entry.name)
      const gid = ownerByOldFile.get(path.resolve(src)) ?? '00'
      if (gid === '00') continue
      const owner = planByGid.get(gid)
      if (!owner) continue
      const dstDir = path.join(oldRepo, owner.dir, sub)
      fs.mkdirSync(dstDir, { recursive: true })
      const dst = path.join(dstDir, entry.name)
      if (fs.existsSync(dst)) fs.rmSync(dst, { force: true })
      fs.renameSync(src, dst)
    }
  }
}

for (const group of plan) {
  const dirs = ensureGroupDirsV2(base, { gid: group.gid, dir: group.dir })
  const inputPairs = group.gid === '00'
    ? [['大肥鱼仓库/投递/', '大肥鱼仓库/未分组/投递/'], ['大肥鱼仓库/分享链接/', '大肥鱼仓库/未分组/分享链接/']]
    : [
        [`大肥鱼仓库/投递/${group.dir}/`, `大肥鱼仓库/${group.dir}/投递/`],
        [`大肥鱼仓库/分享链接/${group.dir}/`, `大肥鱼仓库/${group.dir}/分享链接/`],
        ['大肥鱼仓库/投递/', `大肥鱼仓库/${group.dir}/投递/`],
        ['大肥鱼仓库/分享链接/', `大肥鱼仓库/${group.dir}/分享链接/`],
      ]

  // 输入
  if (group.gid === '00') {
    moveFiles(path.join(oldRepo, '投递'), dirs.inbox)
    moveFiles(path.join(oldRepo, '分享链接'), dirs.links)
  } else {
    moveFiles(path.join(oldRepo, '投递', group.dir), dirs.inbox)
    moveFiles(path.join(oldRepo, '分享链接', group.dir), dirs.links)
  }

  // 链接清单：按 来源分组.json 的 urls 拆到组内
  const meta = groupMap?.groups?.[group.gid]
  const urls = Array.isArray(meta?.urls) && meta.urls.length ? meta.urls : (group.gid === '00' ? globalLinks : [])
  if (urls.length) {
    const lines = ['# 世界全书助手 · 网页链接', '# 一行一个链接；以 # 开头的行会被忽略。', ...urls, '']
    fs.writeFileSync(dirs.linksFile, lines.join('\n'), 'utf8')
  }

  // 来源分组：每个组保存自己的组映射，而不是把旧全局表留给 legacy-logs
  if (meta) {
    const scoped = rewriteJson(meta, inputPairs)
    fs.writeFileSync(
      path.join(dirs.work, '来源分组.json'),
      JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), groups: { [group.gid]: { ...scoped, name: group.name } } }, null, 2) + '\n',
      'utf8',
    )
  }

  // 来源清单：按 sources[].group 拆到组内（缺 group 视为默认组）
  if (oldManifest && Array.isArray(oldManifest.sources)) {
    const scoped = oldManifest.sources.filter((source) => String(source.group ?? '00') === group.gid)
    if (scoped.length) {
      fs.writeFileSync(path.join(dirs.work, '来源清单.json'), JSON.stringify({ ...oldManifest, sources: scoped }, null, 2) + '\n', 'utf8')
    }
  }

  // 引用历史：按来源路径/URL 拆到组内；路径先做同样的前缀改写，否则历史来源对不上
  if (oldHistory && Array.isArray(oldHistory.entries)) {
    const absRoot = path.resolve(from).replace(/\\/g, '/')
    const rewritten = oldHistory.entries.map((entry) => {
      if (!entry.path) return entry
      let p = String(entry.path).replace(/\\/g, '/')
      if (p.startsWith(absRoot + '/')) p = p.slice(absRoot.length + 1)
      for (const [before, after] of inputPairs) p = p.split(before).join(after)
      return { ...entry, path: p, key: entry.kind === 'file' ? `file:${p}` : entry.key }
    })
    const scoped = rewritten.filter((entry) => {
      if (entry.kind === 'url') {
        return (groupMap?.groups?.[group.gid]?.urls ?? []).includes(entry.url)
      }
      const p = String(entry.path ?? '')
      if (group.gid === '00') {
        return p.startsWith('大肥鱼仓库/未分组/') || p.startsWith('分享链接/未分组/') || (!p.startsWith('大肥鱼仓库/') && !p.startsWith('分享链接/'))
      }
      return p.startsWith(`大肥鱼仓库/${group.dir}/`)
    })
    if (scoped.length) {
      fs.writeFileSync(
        path.join(dirs.work, '引用历史.json'),
        JSON.stringify({ version: oldHistory.version ?? 1, updatedAt: oldHistory.updatedAt ?? new Date().toISOString(), entries: scoped }, null, 2) + '\n',
        'utf8',
      )
    }
  }

  // 产出
  const oldGroupDocs = group.gid === '00' ? oldDocs : path.join(oldDocs, group.dir)
  moveFiles(oldGroupDocs, dirs.docs)

  const otherDirs = plan.filter((item) => item.dir !== group.dir).map((item) => item.dir)
  const oldGroupResults = group.gid === '00' ? oldResults : path.join(oldResults, group.dir)
  if (oldGroupResults && fs.existsSync(oldGroupResults)) {
    if (group.gid === '00') moveRootExcept(oldGroupResults, dirs.results, otherDirs)
    else moveTree(oldGroupResults, dirs.results)
  }

  const oldGroupTrash = group.gid === '00' ? oldTrash : path.join(oldTrash, group.dir)
  if (fs.existsSync(oldGroupTrash)) {
    if (group.gid === '00') moveRootExcept(oldGroupTrash, dirs.trash, otherDirs)
    else moveTree(oldGroupTrash, dirs.trash)
  }

  const oldGroupDrafts = group.gid === '00'
    ? (oldWorkbench ? path.join(oldWorkbench, '草稿') : null)
    : (oldWorkbench ? path.join(oldWorkbench, '草稿', group.dir) : null)
  if (oldGroupDrafts && fs.existsSync(oldGroupDrafts)) {
    if (group.gid === '00') moveRootExcept(oldGroupDrafts, dirs.tempDocs, otherDirs)
    else moveTree(oldGroupDrafts, dirs.tempDocs)
  }

  const taskCandidates = group.gid === '00'
    ? [path.join(oldStudio, '任务书-00-00.md'), path.join(oldStudio, '任务书.md')]
    : [path.join(oldStudio, `任务书-${group.gid}-${group.name}.md`), path.join(oldStudio, `任务书-${group.gid}-${group.dir}.md`), path.join(oldStudio, '任务书.md')]
  const oldTask = taskCandidates.find((file) => fs.existsSync(file)) ?? null
  if (oldTask && fs.existsSync(oldTask)) {
    fs.mkdirSync(path.dirname(dirs.task), { recursive: true })
    fs.renameSync(oldTask, dirs.task)
    try {
      const body = fs.readFileSync(dirs.task, 'utf8')
      const next = inputPairs.reduce((text, [before, after]) => text.split(before).join(after), body)
      if (next !== body) fs.writeFileSync(dirs.task, next, 'utf8')
    } catch { /* taskbook text is advisory */ }
  }

  // 库：旧根库复制一份，按组清掉其它行
  if (fs.existsSync(oldStore)) {
    fs.copyFileSync(oldStore, dirs.store)
    for (const side of ['-wal', '-shm']) if (fs.existsSync(`${oldStore}${side}`)) fs.copyFileSync(`${oldStore}${side}`, `${dirs.store}${side}`)
    const db = new DatabaseSync(dirs.store)
    db.prepare('DELETE FROM entries WHERE group_id <> ?').run(group.gid)
    db.prepare('DELETE FROM revisions WHERE group_id IS NOT NULL AND group_id <> ?').run(group.gid)
    db.prepare('DELETE FROM relations WHERE group_id <> ?').run(group.gid)
    try { db.prepare('DELETE FROM aliases WHERE group_id <> ?').run(group.gid) } catch { /* 老库没有 */ }
    try { db.prepare('DELETE FROM variants WHERE group_id <> ?').run(group.gid) } catch { /* 老库没有 */ }
    try { db.prepare('DELETE FROM source_events WHERE group_id <> ?').run(group.gid) } catch { /* 老库没有 */ }
    db.prepare('DELETE FROM groups WHERE gid <> ?').run(group.gid)
    db.prepare('INSERT OR REPLACE INTO groups(gid,name,dir,created_at) VALUES (?,?,?,?)').run(group.gid, group.name, group.dir, new Date().toISOString())
    // schema v7：setting_graph 是整组单载荷，不能只删其它组行；按组重建 payload。
    let graphTable = null
    try { graphTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='setting_graph'").get() } catch { /* old db */ }
    if (graphTable) {
      const rows = db.prepare('SELECT graph_key, rev, payload, created_at, actor, reason FROM setting_graph ORDER BY rev').all()
      if (rows.length > 0) {
        const liveSids = new Set(db.prepare('SELECT sid FROM entries').all().map((row) => String(row.sid)))
        const insert = db.prepare('INSERT INTO setting_graph(graph_key, rev, payload, digest, created_at, actor, reason) VALUES (?,?,?,?,?,?,?)')
        db.prepare('DELETE FROM setting_graph').run()
        for (const row of rows) {
          const payload = JSON.parse(row.payload)
          const scoped = scopeGraphPayload(payload, group.gid, liveSids)
          const json = JSON.stringify(scoped)
          insert.run(row.graph_key, row.rev, json, crypto.createHash('sha256').update(json).digest('hex'), row.created_at, row.actor ?? null, `relayout-v2: scoped to group ${group.gid}`)
        }
      }
    }
    db.exec('VACUUM')
    db.close()
    for (const side of ['-wal', '-shm']) fs.rmSync(`${dirs.store}${side}`, { force: true })
  }

  // 引用改写（条目 + 清单 + 历史）
  let changed = 0
  if (fs.existsSync(dirs.docs)) {
    for (const name of fs.readdirSync(dirs.docs)) {
      if (name.endsWith('.txt')) changed += rewriteText(path.join(dirs.docs, name), inputPairs)
    }
  }
  for (const name of ['来源清单.json', '引用历史.json']) {
    const file = path.join(dirs.work, name)
    if (!fs.existsSync(file)) continue
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      fs.writeFileSync(file, JSON.stringify(rewriteJson(parsed, inputPairs), null, 2) + '\n', 'utf8')
      changed += 1
    } catch { /* 跳过坏 JSON */ }
  }

  const db = new DatabaseSync(dirs.store, { readOnly: true })
  const entries = db.prepare('SELECT COUNT(*) AS n FROM entries').get().n
  db.close()
  registry.groups[group.gid] = { gid: group.gid, name: group.name, dir: group.dir, order: Number(group.gid), archivedAt: group.archived_at ?? null }
  reports.push({ gid: group.gid, name: group.name, dir: group.dir, entries, refsChanged: changed })
}

// 全局状态：features 进 .wb；旧日志其余文件收进 .wb/legacy-logs，避免新工作区里残留旧结构
if (oldLogs && fs.existsSync(oldLogs)) {
  fs.mkdirSync(base.wb, { recursive: true })
  const legacyLogs = path.join(base.wb, 'legacy-logs')
  for (const name of fs.readdirSync(oldLogs)) {
    const src = path.join(oldLogs, name)
    if (!fs.statSync(src).isFile()) continue
    if (name === 'features.json') {
      fs.copyFileSync(src, path.join(base.wb, 'features.json'))
      continue
    }
    fs.mkdirSync(legacyLogs, { recursive: true })
    fs.copyFileSync(src, path.join(legacyLogs, name))
  }
  try { fs.rmSync(oldLogs, { recursive: true, force: true }) } catch { /* 占用就留着 */ }
}

// 旧全局链接清单：拆完后收进 .wb/legacy-logs
const oldGlobalLinksFile = path.join(oldRepo, '链接清单.txt')
if (fs.existsSync(oldGlobalLinksFile)) {
  fs.mkdirSync(path.join(base.wb, 'legacy-logs'), { recursive: true })
  fs.copyFileSync(oldGlobalLinksFile, path.join(base.wb, 'legacy-logs', '链接清单.txt'))
  fs.rmSync(oldGlobalLinksFile, { force: true })
}

// 旧根库：已按组拆分，原件收进 .wb/legacy-db 备查，然后清空旧工作台
if (fs.existsSync(oldStore)) {
  const legacyDb = path.join(base.wb, 'legacy-db')
  fs.mkdirSync(legacyDb, { recursive: true })
  for (const side of ['', '-wal', '-shm']) {
    const src = `${oldStore}${side}`
    if (fs.existsSync(src)) fs.renameSync(src, path.join(legacyDb, `设定条目.db${side}`))
  }
}

// 清掉空的旧目录（递归：创作台/设定条目/<组> 这类空壳也清）
function pruneEmptyTree(dir) {
  if (!dir || !fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) pruneEmptyTree(path.join(dir, entry.name))
  }
  try {
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir)
  } catch { /* 占用/非空 */ }
}
for (const dir of [oldWorkbench, oldResults, oldTrash]) pruneEmptyTree(dir)
for (const sub of ['投递', '分享链接']) pruneEmptyTree(path.join(oldRepo, sub))

writeRegistry(base, registry)

log('\n迁移完成：')
for (const row of reports) log(`  ${row.gid} ${row.name}（${row.dir}）条目 ${row.entries}，引用改写 ${row.refsChanged} 个文件`)
log(`  注册表：${path.join(base.wb, 'groups.json')}`)
