// r85：P2 最小 TRPG 动态状态机（page runtime 校验 + HTML 播放器）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import { ensurePageDraft, finalizePageDraft, validatePageDraft, validatePageData } from '../../src/application/pages/index.mjs'
import { exportWorldbook } from '../../src/application/export/index.mjs'

export const suite = {
  name: 'r85/P2 动态状态机（TRPG page runtime 校验 · HTML 播放器）',
  layer: 'panel',
  kind: 'new',
  batch: 'R85',
  async run(t) {
    const ws = await makeWorkspace({ name: 'trpg-player' })
    try {
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      fs.mkdirSync(path.dirname(path.join(ws.cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, sourcePath), '模组\n', 'utf8')
      const base = commitEntry(ws.context, {
        action: 'create', target: { name: '修道院', category: 'geography' },
        markdown: `# 修道院\n\n简介：一处地点。\n\n详情：位于山谷。\n\n用户原文：\n${sourcePath}#1-1`,
        reason: 'player base',
      })
      const draft = ensurePageDraft(ws.context, { pageId: 'm-player', profile: 'trpg_module', baseRev: 'b1' })
      const runtime = {
        kind: 'trpg_state_machine',
        initial: 'start',
        variables: { hasKey: false, bonus: 1, inventory: [] },
        states: [
          { id: 'start', title: '抵达', text: '你抵达修道院。', choices: [{ label: '进入', to: 'inside', effects: { hasKey: true, inventory: { op: 'addItem', value: 'key' } } }] },
          { id: 'inside', title: '大厅', text: '大厅里有一把圣锤。', choices: [{ label: '拿起', to: 'end' }, { label: '组合路径', to: 'end', whenAny: [{ hasKey: true }, { bonus: { op: 'gte', value: 1 } }] }, { label: '检定', roll: { sides: 6, target: 4, bonusVar: 'bonus', successTo: 'end', failTo: 'inside' } }, { label: '查看秘密', to: 'gm' }] },
          { id: 'end', title: '结局', text: '你取得了圣锤。', choices: [] },
          { id: 'gm', title: 'GM 秘密', text: 'GM_RUNTIME_SECRET_NEVER_PLAYER', visibility: 'gm_only', choices: [] },
        ],
      }
      const data = {
        ...draft.data,
        entries: [{ id: 'enh:m-player:1', entry_role: 'note', title: '场景', content: '模组场景。', base_refs: [`sid:${base.sid}`], visibility: 'player_visible' }],
        runtime,
      }
      fs.writeFileSync(draft.file, JSON.stringify(data, null, 2), 'utf8')
      const valid = validatePageDraft(ws.context, 'm-player', { forFinalize: true })
      t.eq(valid.ok, true, '合法 runtime 通过校验')
      const bad = validatePageData(ws.context, 'm-player', { ...data, runtime: { ...runtime, initial: 'missing' } }, { forFinalize: true })
      t.eq(bad.ok, false, 'runtime.initial 不存在失败')
      const bad2 = validatePageData(ws.context, 'm-player', { ...data, runtime: { ...runtime, states: [{ id: 'a', title: 'A', text: 'A', choices: [{ label: 'x', to: 'nope' }] }], initial: 'a' } }, { forFinalize: true })
      t.eq(bad2.ok, false, 'runtime 转移目标不存在失败')
      const fin = finalizePageDraft(ws.context, 'm-player')
      t.eq(fin.ok, true, 'runtime page finalize')
      const out = exportWorldbook(ws.context, { format: 'html', outDir: ws.context.dirs.results, pageView: 'player' })
      const html = fs.readFileSync(path.join(ws.cwd, out.path), 'utf8')
      t.includes(html, 'enh-player-m-player', 'HTML 有动态播放器容器')
      t.includes(html, 'data-enh-player-start', 'HTML 有开始播放按钮')
      t.includes(html, 'enh-runtime-m-player', 'HTML 内嵌 runtime JSON')
      t.includes(html, 'data-enh-player-view', 'HTML 有状态视图')
      t.includes(html, 'data-enh-player-save', 'HTML 有动态播放保存按钮')
      t.includes(html, 'hasKey', 'runtime 变量进入播放器')
      t.includes(html, 'addItem', 'runtime 物品栏效果进入播放器')
      t.includes(html, 'bonusVar', 'runtime 骰子检定进入播放器')
      t.includes(html, 'whenAny', 'runtime whenAny 条件进入播放器')
      t.eq(html.includes('GM_RUNTIME_SECRET_NEVER_PLAYER'), false, '玩家版 runtime 不包含 GM-only 状态')
      t.eq(html.includes('查看秘密'), false, '玩家版 runtime 不包含指向 GM 状态的选项')
      const gmOut = exportWorldbook(ws.context, { format: 'html', outDir: ws.context.dirs.results, pageView: 'gm' })
      const gmHtml = fs.readFileSync(path.join(ws.cwd, gmOut.path), 'utf8')
      t.includes(gmHtml, 'GM_RUNTIME_SECRET_NEVER_PLAYER', 'GM 版 runtime 包含 GM 状态')
    } finally {
      ws.cleanup()
    }
  },
}
