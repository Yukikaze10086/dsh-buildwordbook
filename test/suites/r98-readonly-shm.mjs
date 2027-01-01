// r98：只读组计数不触碰任何组库的 -wal/-shm（immutable 快路径 + WAL 临时副本路径）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { ensureWorkspaceV2, groupDirsV2, layoutBase } from '../../src/infrastructure/fs/index.mjs'
import { createContext, withSubject } from '../../src/application/workspace/index.mjs'
import { createGroupV2, listGroupRowsV2, readRegistry, registryGet } from '../../src/infrastructure/workspace/index.mjs'
import { openStoreCached, closeAllStores, countEntriesReadOnly } from '../../src/infrastructure/sqlite/index.mjs'

export const suite = {
  name: 'r98/只读组计数不触碰 SQLite sidecar（-wal/-shm）',
  layer: 'core',
  kind: 'new',
  batch: 'R98',
  async run(t) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-shm-'))
    try {
      const cwd = path.join(base, '会话工作区')
      const dataDir = path.join(base, '插件数据')
      fs.mkdirSync(cwd, { recursive: true }); fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const subject = withSubject({ sessionId: 'session-shm', dataDir }); subject.bind('00')
      const context = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir }, subject, mode: 'rw' })
      const created = createGroupV2(context, { name: '第二组' })
      const row = registryGet(readRegistry(context.paths), created.gid)
      const dirs = groupDirsV2(layoutBase({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' }), row)
      const db = openStoreCached({ file: dirs.store, readOnly: false })
      db.prepare(`INSERT INTO entries(sid, entry_key, group_id, category_code, file_code, name, category_id, section_path, parent_sid, level, ord, file, start_line, end_line, brief, created_at, updated_at, current_rev) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('S1','k1',created.gid,'01','001','测试条目','species','',null,1,1,'种族与生命｜测试条目.txt',1,3,'简介','2026-12-30T00:00:00.000Z','2026-12-30T00:00:00.000Z',1)
      const hash = (file) => fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
      const snap = () => ({ db: hash(dirs.store), wal: hash(`${dirs.store}-wal`), shm: hash(`${dirs.store}-shm`) })
      t.ok(fs.existsSync(`${dirs.store}-wal`) && fs.statSync(`${dirs.store}-wal`).size > 0, '测试前其他组存在非空 WAL（覆盖 WAL 副本路径）')
      const before = snap()
      const rows = listGroupRowsV2(context, { includeArchived: true })
      t.eq(rows.find((g) => g.gid === created.gid)?.entries, 1, '只读计数读到其他组条目数')
      const after = snap()
      t.eq(JSON.stringify(after), JSON.stringify(before), 'WAL 分支不改变其他组 db/wal/shm')
      t.eq(JSON.stringify(rows.map((g) => g.gid).sort()), JSON.stringify(['00', created.gid].sort()), '所有组仍被列出')
      closeAllStores()
      for (const side of ['-wal', '-shm']) { try { fs.rmSync(`${dirs.store}${side}`, { force: true }) } catch { /* ignore */ } }
      t.eq(fs.existsSync(`${dirs.store}-shm`), false, '清理后无 shm，覆盖 immutable 快路径')
      const clean = countEntriesReadOnly({ file: dirs.store, groupId: created.gid })
      t.eq(clean, 1, 'immutable 快路径计数正确')
      t.eq(fs.existsSync(`${dirs.store}-wal`), false, 'immutable 快路径不创建 -wal')
      t.eq(fs.existsSync(`${dirs.store}-shm`), false, 'immutable 快路径不创建 -shm')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}