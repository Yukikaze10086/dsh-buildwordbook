// 验收 E 组（分组）+ F 组（时间戳）—— V2 布局/组注册表/每组件库语义。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

const ROOT = new URL('../../', import.meta.url)
const load = (rel) => import(new URL(rel, ROOT).href)

const { bindSession } = await load('src/application/workspace/index.mjs')
const { closeAllStores } = await load('src/infrastructure/sqlite/index.mjs')

function listDirs(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
}

function readRegistry(cwd) {
  return JSON.parse(fs.readFileSync(path.join(cwd, '大肥鱼工作室', '.wb', 'groups.json'), 'utf8'))
}

export const suite = {
  name: 'r3/验收E-分组+F-时间戳',
  layer: 'tools',
  kind: 'new',
  batch: 'R3',
  async run(t) {
    /* ── 30 / 31：V2 默认组 未分组 + 建组即注册表/目录/组库 ──────────── */
    {
      const ws = await makeWorkspace({ name: 'groups-v2' })
      try {
        const plugin = await bootPlugin({ dataDir: ws.dataDir })
        const at = { cwd: ws.cwd, sessionId: ws.sessionId }
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定')), '验收30 默认组 未分组/设定 已建')
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递')), '验收30 默认组 未分组/投递 已建')
        t.eq(readRegistry(ws.cwd).groups['00'].dir, '未分组', '验收30 组注册表有默认组 00（dir=未分组）')
        t.eq(listDirs(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定')), [], '验收30 默认组设定目录一开始为空')

        const made = await plugin.call('wb_groups', { action: 'create', name: '第一卷' }, at)
        t.eq(made.ok, true, '验收31 建组成功')
        t.eq(made.data.created.gid, '01', '验收31 建组拿到组码 01')
        t.eq(made.data.created.dir, '第一卷', '验收31 组目录名 第一卷')
        t.eq(readRegistry(ws.cwd).groups['01'].name, '第一卷', '验收31 注册表写入新组')
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '第一卷', '设定')), '验收31 建组即建组目录（V2）')
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼仓库', '第一卷', '投递')), '验收31 建组即建输入目录（V2）')
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '第一卷', '设定.db')), '验收31 每组建独立组库')

        bindSession(ws.dataDir, ws.sessionId, '01')
        const written = await plugin.call('wb_write', {
          action: 'create',
          target: { category: 'species', name: '天使' },
          markdown: docText({ title: '天使' }),
          reason: '第一卷首投',
        }, at)
        t.eq(written.ok, true, '验收31 首次投料写入成功')
        t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '第一卷', '设定', '种族与生命｜天使.txt')), '验收31 文件落在 第一卷/设定 里')
        t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', '种族与生命｜天使.txt')), false, '验收31 不串到未分组')

        /* 验收 32：导出到 组目录/成品/，且只含该组 */
        const exported = await plugin.call('wb_export_book', { format: 'html', outDir: '大肥鱼工作室/第一卷/成品' }, at)
        t.eq(exported.ok, true, '验收32 组内导出成功')
        t.eq(exported.data.path, '大肥鱼工作室/第一卷/成品/世界书.html', '验收32 落到 组/成品/')
        const html = fs.readFileSync(path.join(ws.cwd, '大肥鱼工作室', '第一卷', '成品', '世界书.html'), 'utf8')
        t.includes(html, '天使', '验收32 组内成品含该组条目')
      } finally {
        closeAllStores()
        ws.cleanup()
      }
    }

    /* ── 29 / 33：清单按组隔离 + 跨组一律 FORBIDDEN ────── */
    {
      const ws = await makeWorkspace({ name: 'groups-iso' })
      try {
        const plugin = await bootPlugin({ dataDir: ws.dataDir })
        const at = { cwd: ws.cwd, sessionId: ws.sessionId }
        const g1 = (await plugin.call('wb_groups', { action: 'create', name: '第一卷' }, at)).data.created
        const g2 = (await plugin.call('wb_groups', { action: 'create', name: '第二卷' }, at)).data.created
        const session1 = `${ws.sessionId}-g1`
        const session2 = `${ws.sessionId}-g2`
        bindSession(ws.dataDir, session1, g1.gid)
        bindSession(ws.dataDir, session2, g2.gid)

        const one = await plugin.call('wb_write', { action: 'create', target: { category: 'species', name: '天使' }, markdown: docText({ title: '天使' }), reason: '第一卷' }, { cwd: ws.cwd, sessionId: session1 })
        const two = await plugin.call('wb_write', { action: 'create', target: { category: 'species', name: '蛛女' }, markdown: docText({ title: '蛛女' }), reason: '第二卷' }, { cwd: ws.cwd, sessionId: session2 })
        t.eq(one.ok && two.ok, true, '两个组各写一条都成功（P0-7 码不撞）')

        const index1 = await plugin.call('wb_search', { mode: 'index', limit: 50 }, { cwd: ws.cwd, sessionId: session1 })
        const index2 = await plugin.call('wb_search', { mode: 'index', limit: 50 }, { cwd: ws.cwd, sessionId: session2 })
        t.eq(index1.data.rows.map((row) => row.name), ['天使'], '验收29 组 01 的清单只有自己那一条')
        t.eq(index2.data.rows.map((row) => row.name), ['蛛女'], '验收29 组 02 的清单只有自己那一条')
        t.neq(index1.data.rows[0].displayId.slice(0, 2), index2.data.rows[0].displayId.slice(0, 2), '两组的组码不同')
        t.eq(listDirs(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定')), [], '验收29 未分组不受组 01/02 影响')

        const cross = await plugin.call('wb_read', { detail: 'full', sid: two.data.sid }, { cwd: ws.cwd, sessionId: session1 })
        t.eq(cross.ok, false, '验收33 跨组读被拒')
        // V2 每组件库：组 01 的库里没有组 02 的条目行，读不到 → NOT_FOUND；若同库命中他组则 GROUP_FORBIDDEN。
        t.ok(['NOT_FOUND', 'GROUP_FORBIDDEN'].includes(cross.code), `验收33 跨组读取回明确拒绝码（${cross.code}）`)
        t.eq((cross.data?.rows ?? []).length, 0, '验收33 不返回任何跨组正文')

        /* 34：删组 = 归档 + 组内递归软删 + 目录保留 */
        const beforeDir = path.join(ws.cwd, '大肥鱼工作室', g2.dir)
        t.ok(fs.existsSync(beforeDir), '验收34 删组前目录在')
        const archived = await plugin.call('wb_groups', { action: 'archive', gid: g2.gid, reason: '这一卷不写了' }, at)
        t.eq(archived.ok, true, '验收34 归档组成功')
        t.ok(archived.data.archived.softDeleted >= 1, '验收34 组内条目递归软删')
        t.ok(fs.existsSync(beforeDir), '验收34 目录保留（不删用户文件）')
        t.eq(Boolean(readRegistry(ws.cwd).groups[g2.gid].archivedAt), true, '验收34 注册表标记归档')
        const stillBound = await plugin.call('wb_read', { detail: 'full', sid: two.data.sid }, { cwd: ws.cwd, sessionId: session2 })
        t.eq(stillBound.ok, false, '验收34 归档组不能再读')
        t.ok(['GROUP_FORBIDDEN', 'NOT_FOUND'].includes(stillBound.code), '验收34 归档组给的是明确错误码')
      } finally {
        closeAllStores()
        ws.cleanup()
      }
    }

    /* ── 35 / 36：时间戳三源与"拒绝假时间线" ────────────── */
    {
      const ws = await makeWorkspace({ name: 'timeline', features: { evolution: true, read: true, write: true, export: true } })
      try {
        const plugin = await bootPlugin({ dataDir: ws.dataDir })
        const at = { cwd: ws.cwd, sessionId: ws.sessionId }
        // 来源①：正文里的 @ts（最精确）；来源②：写入产生的台账 at；来源③：变体 created_at
        const created = await plugin.call('wb_write', {
          action: 'create',
          target: { category: 'species', name: '天使' },
          markdown: docText({ title: '天使', ts: '2025-12-01' }),
          reason: '第一版',
        }, at)
        await plugin.call('wb_write', {
          action: 'update',
          target: { sid: created.data.sid },
          baseRev: 1,
          markdown: docText({ title: '天使', detail: '第二版。', ts: '2026-02-01' }),
          reason: '第二版扩写',
        }, at)
        await plugin.call('wb_write', {
          action: 'variant',
          target: { sid: created.data.sid },
          variant: { label: '另一种', rationale: '备选方向', status: 'draft' },
          reason: '记变体',
        }, at)

        const timeline = await plugin.call('wb_lineage', { sid: created.data.sid }, at)
        t.eq(timeline.ok, true, '验收35 时间线生成成功')
        const ats = timeline.data.timeline.map((item) => String(item.at))
        t.eq(ats.slice().sort((a, b) => a.localeCompare(b)), ats, '验收35 时间线按 at 升序')
        t.eq(ats.some((at) => at.startsWith('2025-12-01')), true, '验收35 含第一个 @ts')
        t.eq(ats.some((at) => at.startsWith('2026-02-01')), true, '验收35 含第二个 @ts')
        t.eq(timeline.data.timeline[0].stage, '萌发', '验收35 首条是「萌发」')
        t.eq(timeline.data.timeline.at(-1).stage, '定型', '验收35 末条是「定型」')

        /* 36：没有精确时间戳 → 拒绝 */
        const bare = await plugin.call('wb_write', {
          action: 'create',
          target: { category: 'species', name: '无时间戳' },
          markdown: ['# 无时间戳', '简介：没有任何 @ts。', '详情：也没有来源事件。', '用户原文：', '大肥鱼仓库/未分组/投递/稿子.txt'].join('\n') + '\n',
          reason: '刻意不给时间戳',
        }, at)
        const db = ws.context.db
        db.prepare('DELETE FROM revisions WHERE sid=?').run(bare.data.sid)
        const entryRow = db.prepare('SELECT entry_key FROM entries WHERE sid=?').get(bare.data.sid)
        db.prepare('DELETE FROM source_events WHERE entry_key=?').run(entryRow.entry_key)
        const noSource = await plugin.call('wb_lineage', { sid: bare.data.sid }, at)
        t.eq(noSource.ok, false, '验收36 无时间戳 → 失败')
        t.eq(noSource.code, 'NO_TIMESTAMP_SOURCE', '验收36 回 NO_TIMESTAMP_SOURCE')
        t.ok(Array.isArray(noSource.data?.options) && noSource.data.options.length === 3, '验收36 给三条出路')

        /* 37：关开关 → 不产出文件（V2 features 在 .wb/features.json） */
        fs.writeFileSync(ws.paths.features, JSON.stringify({ evolution: false, read: true, write: true, export: true }, null, 2), 'utf8')
        const off = await plugin.call('wb_lineage', { sid: created.data.sid, out: '大肥鱼工作室/未分组/成品/演变时间线.md' }, at)
        t.eq(off.code, 'FEATURE_DISABLED', '验收37 关掉 evolution → FEATURE_DISABLED')
        t.eq(fs.existsSync(path.join(ws.paths.results, '演变时间线.md')), false, '验收37 没有产出文件')
        fs.writeFileSync(ws.paths.features, JSON.stringify({ evolution: true, read: true, write: true, export: true }, null, 2), 'utf8')
        const written = await plugin.call('wb_lineage', { sid: created.data.sid, out: '大肥鱼工作室/未分组/成品/演变时间线.md' }, at)
        t.eq(written.ok, true, '验收37 打开后能导出')
        t.ok(fs.existsSync(path.join(ws.paths.results, '演变时间线.md')), '验收37 文件已落地')
        const exported = await plugin.call('wb_export_book', { format: 'html', outDir: '大肥鱼工作室/未分组/成品' }, at)
        t.eq(exported.ok, true, '验收37 关过 evolution 不影响其它导出')
      } finally {
        closeAllStores()
        ws.cleanup()
      }
    }

    /* ── 默认组行为：未绑定会话落默认组 00（未分组）─────────────── */
    {
      const ws = await makeWorkspace({ name: 'default-group' })
      try {
        // 解除绑定：V2 契约是"未绑定不偷偷写默认组 00"，必须等面板对齐/绑定。
        ws.subject.unbind()
        const plugin = await bootPlugin({ dataDir: ws.dataDir })
        const written = await plugin.call('wb_write', { action: 'create', target: { category: 'species', name: '天使' }, markdown: docText({ title: '天使' }), reason: '未绑定写' }, { cwd: ws.cwd, sessionId: ws.sessionId })
        t.eq(written.ok, false, '未绑定会话不能偷偷写默认组 00')
        t.eq(written.code, 'GROUP_REQUIRED', '未绑定会话回 GROUP_REQUIRED')
        t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '未分组', '设定', '种族与生命｜天使.txt')), false, '未绑定失败时没有落盘')
        t.eq(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', '设定')), false, '不会在工作室根下建旧式 设定/ 目录')
        t.eq(readRegistry(ws.cwd).groups['00'].dir, '未分组', '默认组仍在注册表里')
      } finally {
        closeAllStores()
        ws.cleanup()
      }
    }
  },
}
