// WP-02 / D5.2：v1 建组目录名校验与共享 v2 校验器；不得改组表。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/工作区安全（D5.2 v1 组目录校验 · v2 共享校验器）',
  layer: 'core',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const ws = await makeWorkspace({ name: 'wp02-group-dir' })
    try {
      const { createGroup } = await load('src/application/workspace/index.mjs')
      const { openStoreCached } = await load('src/infrastructure/sqlite/index.mjs')
      const dao = await load('src/infrastructure/sqlite/index.mjs')
      const { assertGroupDir, DEFAULT_GROUP_DIR } = await load('src/domain/workspace/index.mjs')
      const db = openStoreCached({ file: ws.paths.store })
      const before = dao.listGroups(db, { includeArchived: true }).length
      let rejected = 0
      for (const bad of ['..', '.', 'CON', 'a.', 'NUL', 'COM1', 'a/b', 'a\\b', '..\\逃逸']) {
        try {
          createGroup({ db, name: `坏目录-${bad}`, dir: bad })
        } catch (error) {
          if (error?.code === 'INVALID_NAME') rejected += 1
        }
      }
      t.eq(rejected, 9, 'D5.2：v1 建组对 .. / . / CON / a. 等 9 个危险目录全部 INVALID_NAME')
      t.eq(dao.listGroups(db, { includeArchived: true }).length, before, 'D5.2：拒绝后组表条目数不变')
      const okGroup = createGroup({ db, name: '正常卷', dir: '正常卷' })
      t.eq(okGroup.dir, '正常卷', 'D5.2：正常目录名仍可建组')
      t.eq(dao.listGroups(db, { includeArchived: true }).length, before + 1, 'D5.2：正常建组只增一条')

      t.throws(() => assertGroupDir('CON'), /组目录名不合法/, 'v2 共享校验器拒绝 CON')
      t.throws(() => assertGroupDir('a.'), /组目录名不合法/, 'v2 共享校验器拒绝结尾点')
      t.throws(() => assertGroupDir('..'), /组目录名不合法/, 'v2 共享校验器拒绝 ..')
      t.throws(() => assertGroupDir(DEFAULT_GROUP_DIR), /保留字/, 'v2 共享校验器默认拒绝保留的默认组目录')
      t.eq(assertGroupDir(DEFAULT_GROUP_DIR, { allowDefault: true }), DEFAULT_GROUP_DIR, '默认组目录仅在 allowDefault 时放行')
    } finally {
      ws.cleanup()
    }
  },
}
