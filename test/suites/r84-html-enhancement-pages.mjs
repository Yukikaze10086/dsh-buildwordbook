// r84：HTML 多增强页 + 玩家/GM 视图过滤 + base_refs 锚点。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace } from '../support/workspace.mjs'
import { commitEntry } from '../../src/application/entries/index.mjs'
import { ensurePageDraft, finalizePageDraft } from '../../src/application/pages/index.mjs'
import { exportWorldbook } from '../../src/application/export/index.mjs'

export const suite = {
  name: 'r84/HTML 多增强页（player/GM 过滤 · base_ref 锚点）',
  layer: 'panel',
  kind: 'new',
  batch: 'R84',
  async run(t) {
    const ws = await makeWorkspace({ name: 'html-enhancement-pages' })
    try {
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      fs.mkdirSync(path.dirname(path.join(ws.cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(ws.cwd, sourcePath), '圣锤\n修道院\n', 'utf8')
      const manifestPath = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
      fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, sources: [{ path: sourcePath, role: 'user-material', group: '00', kind: 'file' }] }, null, 2), 'utf8')
      const base = commitEntry(ws.context, {
        action: 'create',
        target: { name: '圣锤', category: 'artifact' },
        markdown: `# 圣锤\n\n简介：一把圣锤。\n\n详情：传说中能破除封印。\n\n用户原文：\n${sourcePath}#1-1`,
        reason: 'HTML 增强页基座',
      })
      const page = (pageId, visibility, title, content) => {
        const draft = ensurePageDraft(ws.context, { pageId, profile: 'trpg_module', baseRev: 'base-1' })
        fs.writeFileSync(draft.file, JSON.stringify({
          ...draft.data,
          entries: [{
            id: `enh:${pageId}:1`, entry_role: 'objective', title, content,
            base_refs: [`sid:${base.sid}`], visibility,
          }],
        }, null, 2), 'utf8')
        const fin = finalizePageDraft(ws.context, pageId)
        t.eq(fin.ok, true, `${pageId} finalize`)
      }
      page('player-page', 'player_visible', '玩家的任务', '玩家可见的模组内容')
      page('gm-page', 'gm_only', 'GM 的秘密', 'GM_ONLY_SECRET_NEVER_PLAYER')

      const playerOut = exportWorldbook(ws.context, { format: 'html', outDir: ws.context.dirs.results, pageView: 'player' })
      const playerHtml = fs.readFileSync(path.join(ws.cwd, playerOut.path), 'utf8')
      t.includes(playerHtml, '玩家的任务', '玩家版包含 player_visible 页面')
      t.eq(playerHtml.includes('GM_ONLY_SECRET_NEVER_PLAYER'), false, '玩家版不包含 GM 秘密')
      t.includes(playerHtml, 'enh-player-page', 'HTML 有增强页锚点')
      t.includes(playerHtml, `#k-`, 'HTML 有基座条目锚点链接')
      t.includes(playerHtml, '增强页 · player-page', '增强页导航/标题渲染')
      t.includes(playerHtml, 'enhTabs', 'HTML 有增强页 tab 切换条')
      t.includes(playerHtml, 'enhReturn', 'HTML 有返回增强页控件')
      t.includes(playerHtml, 'sessionStorage', 'HTML 返回栈保存页面/滚动状态')
      t.includes(playerHtml, '.enhPage{max-width:900px', '增强页样式限定在 .enhPage 作用域')

      const gmOut = exportWorldbook(ws.context, { format: 'html', outDir: ws.context.dirs.results, pageView: 'gm' })
      const gmHtml = fs.readFileSync(path.join(ws.cwd, gmOut.path), 'utf8')
      t.includes(gmHtml, 'GM_ONLY_SECRET_NEVER_PLAYER', 'GM 版包含 GM 条目')

      const jsonOut = exportWorldbook(ws.context, { format: 'json', outDir: ws.context.dirs.results, pageView: 'player' })
      const json = JSON.parse(fs.readFileSync(path.join(ws.cwd, jsonOut.path), 'utf8'))
      t.eq(Array.isArray(json.enhancementPages), true, 'JSON 也带增强页')
      t.eq(json.enhancementPages.some((p) => p.page_id === 'gm-page'), false, 'JSON player 过滤 GM 页')
    } finally {
      ws.cleanup()
    }
  },
}
