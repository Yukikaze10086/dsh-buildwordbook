// r97：MOD-02 大库索引搜索性能与 group/revision 缓存失效（10k 条目）。
import { makeWorkspace } from '../support/workspace.mjs'
import { searchEntries } from '../../src/application/entries/index.mjs'

export const suite = {
  name: 'r97/大库搜索性能与缓存（10k 条目 · 修订失效 · 延迟）',
  layer: 'core',
  kind: 'new',
  batch: 'R97',
  async run(t) {
    const ws = await makeWorkspace({ name: 'search-perf-10k' })
    try {
      const context = ws.context
      const db = context.db
      const at = '2026-12-29T00:00:00.000Z'
      db.exec('BEGIN IMMEDIATE')
      try {
        const insert = db.prepare(`INSERT INTO entries(
          sid, entry_key, group_id, category_code, file_code, name, category_id, section_path,
          parent_sid, level, ord, file, start_line, end_line, brief, created_at, updated_at, current_rev
        ) VALUES (?, ?, '00', '01', '001', ?, 'species', '', NULL, 1, ?, ?, 1, 3, ?, ?, ?, 1)`)
        for (let i = 1; i <= 10000; i += 1) {
          const n = String(i).padStart(5, '0')
          insert.run(`P${n}`, `k-${n}`, `目标条目${i}`, i, `种族与生命｜目标条目${i}.txt`, `简介 ${i}`, at, at)
        }
        db.exec('COMMIT')
      } catch (error) {
        try { db.exec('ROLLBACK') } catch { /* ignore */ }
        throw error
      }

      const t0 = performance.now()
      const first = searchEntries(context, { mode: 'index', q: '目标条目9999', limit: 20 })
      const firstMs = performance.now() - t0
      t.eq(first.total, 1, '10k 条目中命中目标条目')
      t.eq(first.rows?.[0]?.name, '目标条目9999', '命中条目名正确')
      t.ok(firstMs < 5000, `首次 10k 索引搜索在 5s 内（${Math.round(firstMs)}ms）`)

      const t1 = performance.now()
      for (let i = 0; i < 5; i += 1) searchEntries(context, { mode: 'index', q: '目标条目9999', limit: 20 })
      const cachedMs = (performance.now() - t1) / 5
      t.ok(cachedMs < 1000, `缓存命中后单次搜索在 1s 内（均值 ${Math.round(cachedMs)}ms）`)
      t.ok(cachedMs <= firstMs + 50, `缓存命中不慢于首次（${Math.round(cachedMs)}ms <= ${Math.round(firstMs)}ms+50）`)

      const at2 = '2026-12-29T00:01:00.000Z'
      db.prepare("UPDATE entries SET name = ?, current_rev = current_rev + 1, updated_at = ? WHERE sid = 'P09999'").run('修订后的目标', at2)
      const after = searchEntries(context, { mode: 'index', q: '修订后的目标', limit: 20 })
      const stale = searchEntries(context, { mode: 'index', q: '目标条目9999', limit: 20 })
      t.eq(after.total, 1, '修订后缓存按 group/revision 失效并命中新名称')
      t.eq(stale.total, 0, '旧名称不再命中（缓存已失效，不是旧快照）')
      const count = searchEntries(context, { mode: 'index', limit: 1 })
      t.eq(count.total, 10000, '10k 顶层条目总数正确')
    } finally {
      ws.cleanup()
    }
  },
}
