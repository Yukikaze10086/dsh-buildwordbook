// r80：增强页 P0-6/P0-2（base_refs 校验 · base snapshot · draft→final 拒绝覆盖）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import {
  ensurePageDraft,
  finalizePageDraft,
  pageRevisionHistory,
  readPageDraft,
  validatePageDraft,
  validatePageData,
} from '../../src/application/pages/index.mjs'
import { precheckWorkspace } from '../../src/application/sources/index.mjs'

export const suite = {
  name: 'r80/增强页 P0（base_refs · base snapshot · page finalize · 不覆盖）',
  layer: 'core',
  kind: 'new',
  batch: 'R80',
  async run(t) {
    const ws = await makeWorkspace({ name: 'enhancement-finalize' })
    try {
      const sourceAbs = path.join(ws.context.paths.repo, '投递', '稿.txt')
      fs.mkdirSync(path.dirname(sourceAbs), { recursive: true })
      fs.writeFileSync(sourceAbs, '第一行\n第二行\n', 'utf8')
      const sourceRel = path.relative(ws.cwd, sourceAbs).replace(/\\/g, '/')
      const manifestFile = path.join(ws.context.paths.logs, '来源清单.json')
      fs.mkdirSync(path.dirname(manifestFile), { recursive: true })
      fs.writeFileSync(manifestFile, JSON.stringify({ version: 1, sources: [{ path: sourceRel, role: 'user-material', group: String(ws.context.groupId), kind: 'file' }] }, null, 2), 'utf8')
      const precheck = precheckWorkspace(ws.context)
      t.eq(precheck.ok, true, '父会话预检：已确认来源可读')
      t.eq(precheck.checked, 1, '父会话预检统计已确认来源数')
      const base = commitEntry(ws.context, {
        action: 'create',
        target: { name: '圣锤', category: 'artifact' },
        markdown: '# 圣锤\n\n简介：一把圣锤。\n\n详情：传说中能破除封印。\n\n未收录：无。',
        reason: '增强页基座测试',
      })
      t.ok(base.sid, '基座条目建立')
      const draft = ensurePageDraft(ws.context, { pageId: 'trpg-m1', profile: 'trpg_module', baseRev: 'handoff-base-1' })
      const data = {
        ...draft.data,
        entries: [
          {
            id: 'enh:trpg-m1:quest-01',
            entry_role: 'objective',
            title: '夺取圣锤',
            content: '本模组中玩家需要从修道院取得圣锤。',
            base_refs: [`sid:${base.sid}`],
            visibility: 'gm_only',
            source_refs: [`${sourceRel}#1-2`],
          },
        ],
      }
      fs.writeFileSync(draft.file, JSON.stringify(data, null, 2), 'utf8')
      const valid = validatePageDraft(ws.context, 'trpg-m1', { forFinalize: true })
      t.eq(valid.ok, true, '合法 page draft 通过校验')
      t.eq(valid.data.entries[0].base_refs.length, 1, 'base_refs 保留')
      t.ok(String(valid.currentBase).startsWith('sha256:'), 'base snapshot digest 生成')
      const unconfirmed = validatePageData(ws.context, 'trpg-m1', { ...data, entries: [{ ...data.entries[0], source_refs: ['大肥鱼仓库/未分组/投递/不存在.txt#1'] }] }, { forFinalize: true })
      t.eq(unconfirmed.ok, false, '未确认来源的 source_refs 被拒绝')
      t.ok(unconfirmed.errors.some((line) => line.includes('SOURCE_NOT_CONFIRMED')), '报 SOURCE_NOT_CONFIRMED')
      const outOfRange = validatePageData(ws.context, 'trpg-m1', { ...data, entries: [{ ...data.entries[0], source_refs: [`${sourceRel}#1-99`] }] }, { forFinalize: true })
      t.eq(outOfRange.ok, false, '越界 source_refs 被拒绝')
      t.ok(outOfRange.errors.some((line) => line.includes('行区间越界')), '报行区间越界')
      const excerptOk = validatePageData(ws.context, 'trpg-m1', { ...data, entries: [{ ...data.entries[0], source_refs: [{ path: sourceRel, from: 1, to: 2, excerpt: '第一行' }] }] }, { forFinalize: true })
      t.eq(excerptOk.ok, true, '正确的 source_ref excerpt 通过校验')
      const excerptBad = validatePageData(ws.context, 'trpg-m1', { ...data, entries: [{ ...data.entries[0], source_refs: [{ path: sourceRel, from: 1, to: 2, excerpt: '不存在的引文' }] }] }, { forFinalize: true })
      t.eq(excerptBad.ok, false, '区间内不存在的 excerpt 被拒绝')
      t.ok(excerptBad.errors.some((line) => line.includes('excerpt 未在区间内逐字出现')), '报 excerpt 未逐字出现')

      const finalized = finalizePageDraft(ws.context, 'trpg-m1', { finalizedBy: 'curator', notes: 'P0 test' })
      t.eq(finalized.ok, true, 'page finalize 成功')
      t.ok(fs.existsSync(path.join(ws.cwd, finalized.pagePath)), '正式页写入 <组>/增强页/<page_id>/page.json')
      t.eq(JSON.parse(fs.readFileSync(path.join(ws.cwd, finalized.pagePath), 'utf8')).status, 'final', '正式页 status=final')
      const second = finalizePageDraft(ws.context, 'trpg-m1')
      t.eq(second.ok, false, '已存在正式页拒绝静默覆盖')
      const revisionDraft = { ...data, entries: [{ ...data.entries[0], content: '第二版修订内容。' }] }
      fs.writeFileSync(draft.file, JSON.stringify(revisionDraft, null, 2), 'utf8')
      const revision = finalizePageDraft(ws.context, 'trpg-m1', { allowRevision: true, notes: '第二版修订' })
      t.eq(revision.ok, true, '显式 allowRevision 生成新版')
      t.eq(revision.revision, 2, '新版 revision=2')
      t.ok(fs.existsSync(path.join(ws.cwd, revision.archivedRevisionPath)), '旧版归档到 revisions/')
      const history = pageRevisionHistory(ws.context, 'trpg-m1')
      t.eq(history.length, 2, 'revision 历史包含旧版与当前版')
      t.eq(history.filter((item) => item.current).length, 1, '历史只有一条 current')

      const badDraft = ensurePageDraft(ws.context, { pageId: 'trpg-bad', profile: 'trpg_module', baseRev: 'x' })
      const bad = { ...badDraft.data, entries: [{ ...data.entries[0], id: 'enh:trpg-bad:1', base_refs: ['sid:NO_SUCH_SID'] }] }
      fs.writeFileSync(badDraft.file, JSON.stringify(bad, null, 2), 'utf8')
      const invalid = validatePageDraft(ws.context, 'trpg-bad', { forFinalize: true })
      t.eq(invalid.ok, false, '不存在的 base_ref 失败')
      t.ok(invalid.errors.some((line) => line.includes('BROKEN_BASE_REF')), '报 BROKEN_BASE_REF')

      const staleDraft = ensurePageDraft(ws.context, { pageId: 'trpg-stale', profile: 'trpg_module', baseRev: 'old' })
      const updated = commitEntry(ws.context, {
        action: 'update',
        target: { sid: base.sid },
        baseRev: base.rev,
        markdown: '# 圣锤\n\n简介：一把圣锤。\n\n详情：传说中能破除封印，且会反噬。\n\n未收录：无。',
        reason: '更新基座，验证 page 快照 stale',
      })
      t.ok(updated.rev > base.rev, '基座已更新')
      const stale = validatePageDraft(ws.context, 'trpg-stale', { forFinalize: true })
      t.eq(stale.ok, false, '基座变化后 draft 快照 stale')
      t.ok(stale.errors.some((line) => line.includes('BASE_REV_STALE')), '报 BASE_REV_STALE')
      t.eq(readPageDraft(ws.context, 'trpg-stale').exists, true, 'stale draft 仍保留')
    } finally {
      ws.cleanup()
    }
  },
}
