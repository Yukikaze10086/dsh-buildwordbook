// r83：跨页确定性审计（共享 base_refs、visibility、final schema、stale/断链汇总）。
import fs from 'node:fs'
import { makeWorkspace } from '../support/workspace.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import { ensurePageDraft, finalizePageDraft } from '../../src/application/pages/index.mjs'
import { auditEnhancementPages } from '../../src/application/pages/index.mjs'

export const suite = {
  name: 'r83/增强页跨页审计（共享 base_refs · visibility · final schema）',
  layer: 'core',
  kind: 'new',
  batch: 'R83',
  async run(t) {
    const ws = await makeWorkspace({ name: 'enhancement-audit' })
    try {
      const base = commitEntry(ws.context, {
        action: 'create',
        target: { name: '修道院', category: 'geography' },
        markdown: '# 修道院\n\n简介：一座修道院。\n\n详情：位于山谷。\n\n未收录：无。',
        reason: 'audit base',
      })
      const makePage = (pageId, visibility, role) => {
        const draft = ensurePageDraft(ws.context, { pageId, profile: 'trpg_module', baseRev: 'base-1' })
        fs.writeFileSync(draft.file, JSON.stringify({
          ...draft.data,
          entries: [{
            id: `enh:${pageId}:1`, entry_role: role, title: '修道院场景', content: '页面中的修道院。',
            base_refs: [`sid:${base.sid}`], visibility,
          }],
        }, null, 2), 'utf8')
        const fin = finalizePageDraft(ws.context, pageId)
        t.eq(fin.ok, true, `${pageId} finalize`)
        return fin
      }
      makePage('m1', 'gm_only', 'background')
      makePage('m2', 'player_visible', 'objective')
      const audit = auditEnhancementPages(ws.context)
      t.eq(audit.ok, true, '跨页审计无结构错误')
      t.eq(audit.pages.length, 2, '扫描两个正式页')
      t.eq(audit.sharedBaseRefs.length, 1, '发现共享 base_ref')
      t.eq(audit.sharedBaseRefs[0].sid, base.sid, '共享 base_ref 指向基座条目')
      t.eq(audit.sharedBaseRefs[0].pages.sort().join(','), 'm1,m2', '记录引用该基座的两个 page')
      t.eq(audit.pages.find((p) => p.pageId === 'm1').visibility.includes('gm_only'), true, 'visibility 汇总保留 gm_only')
      t.eq(audit.pages.find((p) => p.pageId === 'm2').visibility.includes('player_visible'), true, 'visibility 汇总保留 player_visible')
    } finally {
      ws.cleanup()
    }
  },
}
