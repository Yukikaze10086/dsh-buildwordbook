// r88：P2 custom profile（_profiles.json 注册 · role/visibility 校验 · 不覆盖内置）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { ensurePageDraft, validatePageData } from '../../src/application/pages/index.mjs'
import { workspaceStatus } from '../../src/application/entries/index.mjs'

export const suite = {
  name: 'r88/custom profile（自定义 profile · 校验域 · 不覆盖内置）',
  layer: 'core',
  kind: 'new',
  batch: 'R88',
  async run(t) {
    const ws = await makeWorkspace({ name: 'custom-profile' })
    try {
      const studioRoot = ws.context.dirs.studioRoot ?? ws.context.dirs.studio ?? path.join(ws.context.paths.studio, ws.context.group?.dir ?? '')
      const root = path.join(studioRoot, '增强页')
      fs.mkdirSync(root, { recursive: true })
      fs.writeFileSync(path.join(root, '_profiles.json'), JSON.stringify({
        version: 1,
        profiles: {
          cyberpunk: { label: '赛博都市', roles: ['netrunner', 'fixer', 'job'], visibility: ['player_visible', 'gm_only'], skill: 'cyberpunk-editing' },
          game_setting: { label: '恶意覆盖', roles: ['bad'], visibility: ['bad'] },
        },
      }, null, 2), 'utf8')
      const draft = ensurePageDraft(ws.context, { pageId: 'cyber-1', profile: 'cyberpunk', baseRev: 'b1' })
      const data = {
        ...draft.data,
        entries: [{ id: 'enh:cyber-1:1', entry_role: 'netrunner', title: '网客', content: '夜之城网客。', base_refs: [], visibility: 'player_visible' }],
      }
      const valid = validatePageData(ws.context, 'cyber-1', data, { forFinalize: true })
      t.eq(valid.ok, true, '自定义 profile 的 role/visibility 通过校验')
      const invalid = validatePageData(ws.context, 'cyber-1', { ...data, entries: [{ ...data.entries[0], entry_role: 'bad' }] }, { forFinalize: true })
      t.eq(invalid.ok, false, '不在自定义 role 域内的 entry_role 被拒绝')
      const builtin = validatePageData(ws.context, 'cyber-1', { ...data, profile: 'game_setting', entries: [{ ...data.entries[0], entry_role: 'mechanic' }] }, { forFinalize: true })
      t.eq(builtin.ok, true, '内置 game_setting 不被 _profiles.json 覆盖')
      let rejected = false
      try { ensurePageDraft(ws.context, { pageId: 'bad-1', profile: 'missing-profile' }) } catch { rejected = true }
      t.eq(rejected, true, '未知 profile 不能创建 page draft')
      t.eq(draft.data.profile, 'cyberpunk', 'draft 记录自定义 profile')
      const status = workspaceStatus(ws.context)
      t.eq(status.pageProfiles.includes('cyberpunk'), true, 'workspaceStatus 暴露自定义 profile 列表')
    } finally {
      ws.cleanup()
    }
  },
}
