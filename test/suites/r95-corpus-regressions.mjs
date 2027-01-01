// r95：真实语料测试回归（旧版 .doc 抽取、v2 分组链接、角色弱启发式、docx 估算/损坏防御）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext, withSubject } from '../../src/application/workspace/index.mjs'
import { resetPluginRuntime, setPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { scanSources, importSources, confirmSelection } from '../../src/application/workflows/index.mjs'
import { profileFile } from '../../src/application/workflows/index.mjs'
import { estimateSources } from '../../src/application/sources/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { makeDocxBuffer } from '../support/docx.mjs'
import { makeLegacyDocBuffer } from '../support/legacy-doc.mjs'
import { extractDocText } from '../../src/infrastructure/extraction/index.mjs'
import { extractSourceText, fileSizeOf } from '../../src/infrastructure/extraction/index.mjs'
import { extractSpans } from '../../src/application/sources/index.mjs'
import { sourceText } from '../../src/application/sources/index.mjs'
import { precheckWorkspace } from '../../src/application/sources/index.mjs'

export const suite = {
  name: 'r95/真实语料回归（.doc 抽取、v2 链接扫描、角色弱启发式）',
  layer: 'panel',
  kind: 'new',
  batch: 'R95',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-corpus-reg-'))
    const cwd = path.join(tmp, '工作区')
    const dataDir = path.join(tmp, '插件数据')
    fs.mkdirSync(cwd, { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    try {
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      setPluginRuntime({ dataDir, studioDir: '大肥鱼工作室' })
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, mode: 'rw' })
      const inbox = ctx.paths.repoInbox
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '有效语料.txt'), '梦境设定：一段真实中文设定稿。\n', 'utf8')
      const legacyText = '旧版规则书：西塔骰与空域判定。'
      const legacyBuffer = makeLegacyDocBuffer(legacyText)
      fs.writeFileSync(path.join(inbox, '旧版规则.doc'), legacyBuffer)
      fs.writeFileSync(path.join(inbox, '损坏文档.docx'), Buffer.from('not a zip docx'))
      fs.mkdirSync(path.dirname(ctx.paths.linksFile), { recursive: true })
      fs.writeFileSync(ctx.paths.linksFile, 'https://chat.deepseek.com/share/test-link\n不是链接的一行\n', 'utf8')

      const scanned = scanSources(ctx, {})
      t.eq(scanned.ok, true, 'v2 扫描成功')
      t.eq((scanned.inventory.skippedReasons ?? []).length, 0, '.doc 不再进入 skippedReasons')
      const urlEntry = scanned.inventory.entries.find((entry) => entry.kind === 'url')
      t.eq(urlEntry?.gid, '00', 'v2 分组链接归属当前组')
      t.eq(urlEntry?.url, 'https://chat.deepseek.com/share/test-link', 'v2 分组链接被真实扫描')
      t.eq(scanned.inventory.counts.urls, 1, 'v2 counts.urls 统计分组链接')
      t.eq(scanned.inventory.counts.invalid, 1, '非法链接行进 invalid')
      t.includes(String(scanned.inventory.linksFile).replace(/\\/g, '/'), '大肥鱼仓库/未分组/分享链接/链接清单.txt', 'v2 linksFile 指向分组清单')
      const legacyEntry = scanned.inventory.entries.find((entry) => entry.kind === 'file' && entry.label === '旧版规则.doc')
      t.ok(Boolean(legacyEntry), '.doc 进入来源条目')
      t.eq(legacyEntry?.selectable, true, '有效 .doc 可勾选')
      t.eq(legacyEntry?.role, 'unknown', '.doc 正文可抽取，角色待判定')
      t.eq(extractDocText(legacyBuffer).text, legacyText, '.doc 旧版 Word 正文抽取正确')
      const docSpans = extractSpans('用户原文：\n大肥鱼仓库/Trpg规则书/投递/旧版规则.doc#1-20\n', { mode: 'entry' })
      t.eq(docSpans[0]?.path, '大肥鱼仓库/Trpg规则书/投递/旧版规则.doc', '.doc 定位符可解析')
      t.eq(docSpans[0]?.from, 1, '.doc 行区间可解析')
      const confirmedDoc = confirmSelection(ctx, { selected: [legacyEntry.id] })
      t.eq(confirmedDoc.ok, true, '.doc 可提交确认')
      const readDoc = sourceText(ctx, { path: legacyEntry.relPath, maxChars: 1000 })
      t.includes(readDoc.text, legacyText, 'wb_sources.text 可读 .doc 正文')
      t.eq(precheckWorkspace(ctx).ok, true, 'precheck 接受可读 .doc 来源')
      const brokenDocx = scanned.inventory.entries.find((entry) => entry.label === '损坏文档.docx')
      t.eq(brokenDocx?.selectable, false, '损坏 docx 进入清单但不可勾选')
      t.includes((brokenDocx?.warnings ?? []).join('\n'), 'Word 正文抽取失败', '损坏 docx 明确给出抽取失败原因')

      const imported = await importSources(ctx, {
        groups: [{ name: '未分组', files: [{ name: '导入旧版.doc', data: makeLegacyDocBuffer('另一份旧版规则正文。').toString('base64') }] }],
      })
      t.eq(imported.counts.files, 1, 'import 正常接收 .doc')
      t.eq(fs.existsSync(path.join(inbox, '导入旧版.doc')), true, '.doc 导入后落盘')

      const groupsFile = path.join(cwd, '大肥鱼工作室', '.wb', 'groups.json')
      const registry = JSON.parse(fs.readFileSync(groupsFile, 'utf8'))
      registry.groups['01'] = { gid: '01', name: '第二组', dir: '第二组', order: 1, archivedAt: null }
      fs.writeFileSync(groupsFile, JSON.stringify(registry, null, 2), 'utf8')
      const otherInbox = path.join(cwd, '大肥鱼仓库', '第二组', '投递')
      fs.mkdirSync(otherInbox, { recursive: true })
      fs.writeFileSync(path.join(otherInbox, '别组.txt'), '别的组来源。\n', 'utf8')
      const secondScan = scanSources(ctx, {})
      const foreign = secondScan.inventory.entries.find((entry) => entry.kind === 'file' && entry.gid === '01')
      t.ok(Boolean(foreign), '另一组来源进入工作区扫描')
      let foreignError = null
      try {
        confirmSelection(ctx, { selected: [foreign.id] })
      } catch (error) {
        foreignError = error
      }
      t.includes(foreignError?.message ?? '', '不能只把其他组的来源确认进当前组', 'v2 confirm 拒绝仅跨组来源')

      const freshSubject = withSubject({ sessionId: 'r95-unbound', dataDir })
      const autoCtx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, subject: freshSubject, mode: 'rw', autoAlign: true })
      t.eq(autoCtx.group.autoBound, true, 'v2 面板未绑定会话自动对齐组')
      t.eq(freshSubject.boundGid, '00', '全空工作区自动绑定默认组 00')

      const mdFile = path.join(tmp, '密度稿.txt')
      fs.writeFileSync(mdFile, Array.from({ length: 12 }, (_, i) => `# 标题${i}\n- 列表${i}`).join('\n'), 'utf8')
      const profile = profileFile(mdFile)
      t.eq(profile.suspected, 'unknown', 'Markdown 密度弱信号不再直接判 AI 侧')
      t.ok((profile.warnings ?? []).some((line) => line.includes('角色待人工')), '密度弱信号改为待判定警告')

      const docxFile = path.join(tmp, '小文档.docx')
      fs.writeFileSync(docxFile, makeDocxBuffer(['霜城设定只有一段正文。']))
      const estimate = estimateSources({ files: [docxFile], urls: [], extractor: { extractSourceText, fileSizeOf } }).items[0]
      t.eq(estimate.ok, true, 'docx 估算成功')
      t.ok(estimate.tokens < 500, 'docx tokens 按抽取正文估算（不按二进制原文）')
      t.ok(estimate.chars > 0 && estimate.chars < 500, 'docx chars 按抽取正文统计')
    } finally {
      resetPluginRuntime()
      closeAllStores()
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
