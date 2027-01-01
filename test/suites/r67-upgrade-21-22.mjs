// r67：真实 2.1.1 工作区（schema v6 + V1 布局）升级到 2.2：
//   ① V2-only 运行时拒绝直接打开 V1 工作区（LEGACY_LAYOUT_UNSUPPORTED），且不误建 V2；
//   ② 对副本跑离线 relayout-v2 复制迁移：组级产物/草稿/回收站/任务书不串组；
//   ③ 迁移后的 V2 工作区可打开，并自动 DB schema v6→v7；条目/组/图谱按组保留。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r67/真实 2.1.1 工作区升级 2.2（schema v6→v7 · V1→V2 迁移）',
  layer: 'port',
  kind: 'new',
  batch: 'R67',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-upgrade-21-22-'))
    try {
      const fixture = path.join(ROOT, 'test', 'fixtures', 'upgrade-21', '会话工作区')
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.cpSync(fixture, cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })

      const { withSubject, createContext } = await load('src/application/workspace/index.mjs')
      const { workspaceStatus } = await load('src/application/entries/index.mjs')
      const { closeAllStores } = await load('src/infrastructure/sqlite/index.mjs')

      /* ── ① V1 工作区被拒绝，且拒绝时不误建 V2 ─────────────────── */
      const subject = withSubject({ sessionId: 'session-upgrade21', dataDir })
      subject.bind('00')
      let legacyError = null
      try {
        createContext({
          cwd,
          config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir },
          subject,
          mode: 'rw',
        })
      } catch (error) {
        legacyError = error
      }
      t.eq(legacyError?.code, 'LEGACY_LAYOUT_UNSUPPORTED', '2.1 V1 布局被 LEGACY_LAYOUT_UNSUPPORTED 拒绝')
      t.eq(fs.existsSync(path.join(cwd, '大肥鱼工作室', '.wb', 'layout.json')), false, '拒绝时没有误建 V2 layout 标记')
      t.eq(fs.existsSync(path.join(cwd, '大肥鱼仓库', '未分组')), false, '拒绝时没有误建 V2 默认组目录')
      t.eq(fs.existsSync(path.join(cwd, '大肥鱼工作室', '未分组')), false, '拒绝时没有误建 V2 工作室组目录')
      const legacyDb = path.join(cwd, '大肥鱼工作室', '创作台', '设定条目.db')
      const beforeDb = new DatabaseSync(legacyDb, { readOnly: true })
      t.eq(beforeDb.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value, '6', '拒绝打开不原地升级 schema（仍为 v6）')
      t.eq(beforeDb.prepare('SELECT count(*) AS n FROM entries').get().n, 2, '拒绝打开不动条目')
      beforeDb.close()

      // 模拟 schema v7 的多组 setting_graph 载荷（两版历史）：离线迁移后每组只能保留自己的 setting/边/claim/tag。
      const graphPayload = {
        version: 1,
        nodes: [
          { id: 'sid:NODE00', kind: 'setting', sid: 'NODE00', title: '默认组节点', groupId: '00' },
          { id: 'sid:NODE01', kind: 'setting', sid: 'NODE01', title: '第二组节点', groupId: '01' },
          { id: 'frame:shared', kind: 'framework', name: '共享框架', facets: {}, scope: null, status: 'proposed', note: '' },
        ],
        edges: [
          { id: 'bind:00', kind: 'framework-binding', from: 'sid:NODE00', to: 'frame:shared', groupId: '00', mode: 'applies', status: 'proposed' },
          { id: 'bind:01', kind: 'framework-binding', from: 'sid:NODE01', to: 'frame:shared', groupId: '01', mode: 'applies', status: 'proposed' },
          { id: 'rel:00', kind: 'setting-relation', from: 'sid:NODE00', to: 'sid:NODE00', groupId: '00', core: 'part-of', label: '', status: 'confirmed' },
        ],
        tags: [
          { id: 'tag:00', target: 'sid:NODE00', kind: 'conflict', status: 'proposed' },
          { id: 'tag:01', target: 'sid:NODE01', kind: 'conflict', status: 'proposed' },
          { id: 'tag:frame', target: 'frame:shared', kind: 'framework-uncertain', status: 'proposed' },
        ],
        claims: [
          { id: 'claim:00', subject: 'sid:NODE00', predicate: '属于', value: '默认组', status: 'proposed' },
          { id: 'claim:01', subject: 'sid:NODE01', predicate: '属于', value: '第二组', status: 'proposed' },
        ],
      }
      const graphJson = JSON.stringify(graphPayload)
      const graphDb = new DatabaseSync(legacyDb)
      graphDb.exec(`CREATE TABLE IF NOT EXISTS setting_graph (
        graph_key  TEXT NOT NULL,
        rev        INTEGER NOT NULL,
        payload    TEXT NOT NULL,
        digest     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        actor      TEXT,
        reason     TEXT,
        PRIMARY KEY (graph_key, rev)
      )`)
      const insertGraph = graphDb.prepare('INSERT INTO setting_graph(graph_key, rev, payload, digest, created_at, actor, reason) VALUES (?,?,?,?,?,?,?)')
      // 两版历史：98 是旧版（只含框架），99 是当前版（含两组 setting/边/claim/tag）。
      insertGraph.run(
        'setting-graph', 98, JSON.stringify({ version: 1, nodes: [graphPayload.nodes[2]], edges: [], tags: [], claims: [] }),
        createHash('sha256').update('rev98').digest('hex'), new Date().toISOString(), 'test', '多组图谱旧版',
      )
      insertGraph.run(
        'setting-graph', 99, graphJson, createHash('sha256').update(graphJson).digest('hex'),
        new Date().toISOString(), 'test', '多组图谱夹具',
      )
      graphDb.close()

      // 2.1 多组常见遗留：组级产物/草稿/回收站/任务书仍放在默认组根下
      const artifact = path.join(cwd, '大肥鱼工作室', '成品库', '第二组', '旧产物.txt')
      const draft = path.join(cwd, '大肥鱼工作室', '创作台', '草稿', '第二组', '拆解', '旧草稿.md')
      const trash = path.join(cwd, '大肥鱼工作室', '回收站', '第二组', '旧回收.txt')
      const oldTask = path.join(cwd, '大肥鱼工作室', '任务书-01-第二组.md')
      fs.mkdirSync(path.dirname(artifact), { recursive: true })
      fs.writeFileSync(artifact, '旧产物\n', 'utf8')
      fs.mkdirSync(path.dirname(draft), { recursive: true })
      fs.writeFileSync(draft, '# 旧草稿\n', 'utf8')
      fs.mkdirSync(path.dirname(trash), { recursive: true })
      fs.writeFileSync(trash, '旧回收\n', 'utf8')
      fs.mkdirSync(path.dirname(oldTask), { recursive: true })
      fs.writeFileSync(oldTask, '# 任务书\n来源：大肥鱼仓库/投递/第二组/稿.txt#1-2\n', 'utf8')

      /* ── ② 对副本跑离线 relayout-v2 ─────────────────────────────── */
      const migrated = path.join(tmp, 'migrated')
      closeAllStores()
      const res = spawnSync(
        process.execPath,
        [path.join(ROOT, 'scripts', 'relayout-v2.mjs'), '--from', cwd, '--to', migrated, '--apply'],
        { stdio: 'inherit' },
      )
      t.eq(res.status, 0, `relayout-v2 --apply 成功${res.error ? ` (${res.error.message})` : ''}${res.stderr ? `: ${res.stderr.slice(-300)}` : ''}`)
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '.wb', 'layout.json')), '迁移生成 V2 layout 标记')
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '.wb', 'groups.json')), '迁移生成 V2 组注册表')
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '第二组', '成品', '旧产物.txt')), '第二组成品归位到 第二组/成品')
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '第二组', '工作区', '草稿', '拆解', '旧草稿.md')), '第二组草稿归位到 第二组/工作区/草稿')
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '第二组', '工作区', '回收站', '旧回收.txt')), '第二组回收站归位')
      t.eq(fs.existsSync(path.join(migrated, '大肥鱼工作室', '未分组', '成品', '第二组')), false, '默认组成品下不再残留第二组目录')
      t.eq(fs.existsSync(path.join(migrated, '大肥鱼工作室', '未分组', '工作区', '草稿', '第二组')), false, '默认组草稿下不再残留第二组目录')
      t.ok(fs.existsSync(path.join(migrated, '大肥鱼工作室', '第二组', '工作区', '任务书.md')), '第二组任务书迁入组工作区')
      t.ok(
        fs.readFileSync(path.join(migrated, '大肥鱼工作室', '第二组', '工作区', '任务书.md'), 'utf8').includes('大肥鱼仓库/第二组/投递/稿.txt'),
        '任务书来源路径改为 V2 组路径',
      )

      /* ── ③ 迁移后 V2 打开 + 自动 DB schema v6→v7 + 组/条目/图谱 ──── */
      const dataDir2 = path.join(tmp, '插件数据2')
      fs.mkdirSync(dataDir2, { recursive: true })
      const subject2 = withSubject({ sessionId: 'session-upgrade21-v2', dataDir: dataDir2 })
      subject2.bind('00')
      const v2 = createContext({
        cwd: migrated,
        config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir: dataDir2 },
        subject: subject2,
        mode: 'rw',
      })
      t.eq(v2.layout, 'v2', '迁移后按 V2 布局打开')
      const st2 = workspaceStatus(v2)
      t.eq(st2.counts.entries, 2, '迁移后条目仍为 2')
      t.eq(st2.groups.map((g) => g.gid).join(','), '00,01', '迁移后组仍为 00/01')
      // 第二组库也要能被打开：绑定 01 后再建一次 context，触发它自己的 v6→v7 自动升级
      const subject01 = withSubject({ sessionId: 'session-upgrade21-v2-g01', dataDir: dataDir2 })
      subject01.bind('01')
      const v2g01 = createContext({
        cwd: migrated,
        config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir: dataDir2 },
        subject: subject01,
        mode: 'rw',
      })
      t.eq(v2g01.groupId, '01', '第二组也能以 V2 打开')
      closeAllStores()

      const store00 = path.join(migrated, '大肥鱼工作室', '未分组', '设定.db')
      const store01 = path.join(migrated, '大肥鱼工作室', '第二组', '设定.db')
      for (const [label, file] of [['默认组', store00], ['第二组', store01]]) {
        const db = new DatabaseSync(file, { readOnly: true })
        t.eq(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()?.value, '7', `${label} 库打开后自动升级到 schema v7`)
        t.eq(db.prepare('SELECT count(*) AS n FROM entries').get().n, label === '默认组' ? 2 : 0, `${label} 条目数正确`)
        t.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='setting_graph'").get(), `${label} 库有 setting_graph 表`)
        db.close()
      }
      const raw00 = new DatabaseSync(store00, { readOnly: true })
      // 默认组库保留原 2.1 关系；第二组库由迁移清理自己组行（原关系属于 00，故不保留）
      t.eq(raw00.prepare('SELECT count(*) AS n FROM relations').get().n, 1, '默认组 2.1 关系保留')
      raw00.close()

      const graphOf = (file) => {
        const gdb = new DatabaseSync(file, { readOnly: true })
        try {
          const row = gdb.prepare("SELECT payload FROM setting_graph WHERE graph_key='setting-graph' ORDER BY rev DESC LIMIT 1").get()
          return row ? JSON.parse(row.payload) : null
        } finally {
          gdb.close()
        }
      }
      const graphRevs = (file) => {
        const gdb = new DatabaseSync(file, { readOnly: true })
        try {
          return gdb.prepare("SELECT count(*) AS n FROM setting_graph WHERE graph_key='setting-graph'").get()?.n ?? 0
        } finally {
          gdb.close()
        }
      }
      const g00 = graphOf(store00)
      const g01 = graphOf(store01)
      t.ok(g00 && g01, '迁移后每组仍有 setting_graph 载荷')
      t.ok(graphRevs(store00) >= 2, '迁移保留 setting_graph 多版历史（不是只留单行）')
      t.ok(g00.nodes.some((node) => node.id === 'sid:NODE00') && !g00.nodes.some((node) => node.id === 'sid:NODE01'), '默认组图谱不含第二组 setting 节点')
      t.ok(g01.nodes.some((node) => node.id === 'sid:NODE01') && !g01.nodes.some((node) => node.id === 'sid:NODE00'), '第二组图谱不含默认组 setting 节点')
      t.ok(g00.claims.every((claim) => claim.subject !== 'sid:NODE01') && g01.claims.every((claim) => claim.subject !== 'sid:NODE00'), 'claim 不跨组')
      t.ok(g00.edges.every((edge) => edge.id !== 'bind:01') && g01.edges.every((edge) => edge.id !== 'bind:00'), '绑定边不跨组')
      closeAllStores()
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore cleanup failure */ }
    }
  },
}
