// r51：整理专家严格档（覆盖账本 / 引文核验 / 严格 Lint / 草稿对账 / sourceIssues / finalize 门）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  buildManifestSnapshot,
  finalizeCurator,
  readCuratorFinalization,
  readCuratorWorkbook,
  recordCuratorCoverage,
  writeHandoff,
} from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r51/整理专家严格档（覆盖账本 · 引文核验 · 严格 Lint · 草稿对账 · sourceIssues · finalize）',
  layer: 'panel',
  kind: 'new',
  batch: 'R51',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-curator-strict-'))
    try {
      const cwd = tmp
      const groupArea = '大肥鱼工作室/未分组/工作区'
      const docsDir = '大肥鱼工作室/未分组/设定'
      const draftDir = `${groupArea}/草稿/拆解`
      const manifestPath = '大肥鱼工作室/.wb/logs/来源清单.json'
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const taskPath = `${groupArea}/任务书-00-未分组.md`
      const runId = 'run-curator-strict'

      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使住在天界\n天使守护人类\n夜间会换羽\n换羽时虚弱\n不能被人类看见\n', 'utf8')
      fs.mkdirSync(path.dirname(path.join(cwd, manifestPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, manifestPath), JSON.stringify({
        sources: [{ path: sourcePath, role: 'user-material', confirmed: true, group: '00', kind: 'file' }],
      }, null, 2), 'utf8')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.mkdirSync(path.join(cwd, draftDir), { recursive: true })

      const snapshot = buildManifestSnapshot({ cwd, manifestPath, groupId: '00' })
      t.eq(snapshot.sources?.length, 1, '来源快照含 1 个已确认来源')
      t.eq(snapshot.sources[0]?.lineCount, 6, '来源快照记录行数')
      t.ok(Boolean(snapshot.sources[0]?.sha256), '来源快照记录 SHA-256')
      const handoff = writeHandoff({
        cwd,
        taskPath,
        runId,
        sessionId: 'session-curator-strict',
        group: { gid: '00', name: '未分组' },
        mode: 'full',
        tier: 'full-power',
        tierLabel: '全力模式',
        experts: { curator: true, optimizer: false },
        expertsLabel: '设定整理专家',
        manifestPath,
        manifestSha256: snapshot.manifestSha256,
        manifestDigest: snapshot.manifestDigest,
        docsDir,
        draftDir,
        sources: snapshot.sources,
        contract: { twoPhase: true, strictValidate: true, citeEnabled: true },
      })
      const handoffPath = handoff.relPath
      const h = handoff.data

      // 整理子插件工具（伪 preset ctx）：后续尽量通过真实工具入口调用。
      const mod = await load('presets/curator.mjs')
      const registered = new Map()
      mod.apply({
        systemPrompt: { section: () => {} },
        tools: { register: (tool) => registered.set(tool.name, tool) },
      })
      const fakeExec = { agent: { session: { header: { cwd } } } }
      const call = async (name, args) => registered.get(name).execute(args, fakeExec)
      t.eq(registered.has('wb_curate_flag'), false, '整理专家不再注册跨条目 flag 工具')

      // 1) 未登记覆盖 → finalize blocked，不写完成态。
      const blocked0 = await call('wb_curate_finalize', { handoffPath, summary: '首次尝试' })
      t.eq(blocked0.ok, false, '未覆盖来源时 finalize 被阻塞')
      t.eq(blocked0.blocked, true, 'blocked=true')
      t.ok(blocked0.errors?.some((e) => e.includes('没有覆盖记录')), '报错指出来源没有覆盖记录')
      t.eq(readCuratorFinalization(cwd, h.curatorReportPath), null, 'blocked 不写 finalized 报告')

      // 2) 覆盖账本工具：登记 1-6 行；先登记 pending 仍会阻塞，再登记 closed 状态。
      const covTool = await call('wb_curate_coverage', { handoffPath, source: sourcePath, from: 1, to: 6, status: 'extracted' })
      t.eq(covTool.ok, true, 'wb_curate_coverage 工具写入覆盖记录')
      const wb1 = readCuratorWorkbook(cwd, h)
      t.eq(wb1.data.coverage.length, 1, '覆盖账本含一条记录')
      let threw = false
      try {
        recordCuratorCoverage({ cwd, handoff: h, source: sourcePath, from: 1, to: 6, status: 'non-setting', note: '' })
      } catch {
        threw = true
      }
      t.eq(threw, true, '非 extracted 状态缺 note 被拒')
      threw = false
      try {
        recordCuratorCoverage({ cwd, handoff: h, source: sourcePath, from: 1, to: 7, status: 'extracted' })
      } catch {
        threw = true
      }
      t.eq(threw, true, '覆盖区间越界被拒')

      // 3) 先写一个引文错误的条目 + 正确草稿；finalize 应因引文核验失败被拦。
      const docFile = '世界观｜规则｜天使.txt'
      const validBody = '# 天使\n\n简介：有翼并守护人类的存在。\n\n详情：天使有翼，住在天界，守护人类；夜间换羽时虚弱，不能被人类看见。\n\n用户原文：\n' + sourcePath + '#1-6\n\n> 这是伪造引文\n'
      fs.writeFileSync(path.join(cwd, docsDir, docFile), validBody, 'utf8')
      fs.writeFileSync(path.join(cwd, draftDir, '拆解-稿.md'), '### 天使\n来源：' + sourcePath + '#1-6\n天使有翼；住在天界；守护人类。\n', 'utf8')
      const blockedQuote = await call('wb_curate_finalize', { handoffPath, summary: '引文错误尝试' })
      t.eq(blockedQuote.ok, false, '引文与来源不一致时 finalize 阻塞')
      t.ok(blockedQuote.errors?.some((e) => e.includes('引文') || e.includes('逐字')), '错误指出引文未逐字出现')

      // 4) 修正引文；此时草稿覆盖正确；再加一份未用草稿 → orphan 阻塞。
      const fixedBody = validBody.replace('> 这是伪造引文', '> 天使有翼')
      fs.writeFileSync(path.join(cwd, docsDir, docFile), fixedBody, 'utf8')
      fs.writeFileSync(path.join(cwd, draftDir, '未用草稿.md'), '### 无关笔记\n没有任何来源定位符。\n', 'utf8')
      const blockedOrphan = await call('wb_curate_finalize', { handoffPath, summary: '孤儿草稿尝试' })
      t.eq(blockedOrphan.ok, false, '未消费的新草稿让 finalize 阻塞')
      t.ok(blockedOrphan.errors?.some((e) => e.includes('未用草稿') || e.includes('未申报')), '错误指出孤儿草稿')

      // 5) 严格分类：other 分类在专家严格档被拦。
      fs.writeFileSync(path.join(cwd, docsDir, '其他｜未归类｜杂物.txt'), '# 杂物\n\n简介：暂时放这里。\n\n详情：没有确定分类的杂物。\n\n用户原文：\n' + sourcePath + '#1-2\n', 'utf8')
      const blockedOther = await call('wb_curate_finalize', {
        handoffPath,
        summary: '未分类尝试',
        discardedDrafts: [{ name: '未用草稿', reason: '笔记草稿不进入设定' }],
      })
      t.eq(blockedOther.ok, false, 'other 分类在严格档被阻塞')
      t.ok(blockedOther.errors?.some((e) => e.includes('other') || e.includes('未归类')), '错误指出 other 分类')
      fs.unlinkSync(path.join(cwd, docsDir, '其他｜未归类｜杂物.txt'))

      // 6) sourceIssues：只收源级异常；非法类型/空 note 被 finalize 阻止，不写完成态。
      const badIssues = await call('wb_curate_finalize', {
        handoffPath,
        summary: '非法 sourceIssues 尝试',
        discardedDrafts: [{ name: '未用草稿', reason: '笔记草稿不进入设定' }],
        sourceIssues: [{ source: sourcePath, from: 1, to: 2, kind: 'conflict', note: '' }],
      })
      t.eq(badIssues.ok, false, 'sourceIssues 结构非法时 finalize 阻塞')
      t.ok(badIssues.errors?.some((e) => e.includes('sourceIssues')), '错误指出 sourceIssues 不合法')
      t.eq(readCuratorFinalization(cwd, h.curatorReportPath), null, 'sourceIssues 失败不写 finalized 报告')

      // 6.5) MOD-03 语义审计：全部类别登记后才允许 finalize；未登记会被阻塞。
      const auditCategories = ['terminology-disambiguation', 'intent-authority', 'fidelity-risk', 'protected-blank']
      const auditRes = await call('wb_curate_audit', {
        handoffPath,
        audits: auditCategories.map((category) => ({ category, status: 'clear', note: `覆盖 ${category}：本批语料未发现需升级的问题` })),
      })
      t.eq(auditRes.ok, true, 'wb_curate_audit 登记全部语义审计类别')
      t.eq(auditRes.count, 4, '整理语义审计写入 4 类')
      // 7) 修正通过：丢弃孤儿草稿 + 合法 sourceIssues + 完整覆盖 + 引文/严格 Lint 全部通过。
      const sourceIssues = [
        { id: 's001', source: sourcePath, from: 1, to: 6, kind: 'ambiguous', note: '有翼与换羽/虚弱的关系可在优化阶段进一步判断' },
      ]
      const okFinal = await call('wb_curate_finalize', {
        handoffPath,
        summary: '清洗完成：6 行来源全部覆盖，1 个疑点待优化',
        entriesCreated: 1,
        entriesUpdated: 0,
        notes: '来源已按规则整理',
        discardedDrafts: [{ name: '未用草稿', reason: '笔记草稿不进入设定' }],
        sourceIssues,
      })
      t.eq(okFinal.ok, true, '全部严格关卡通过后 finalize 成功')
      t.eq(okFinal.finalized, true, '回执 finalized=true')
      t.ok(Boolean(okFinal.finalizeDigest), '回执带 finalizeDigest')
      const finalReport = JSON.parse(fs.readFileSync(path.join(cwd, h.curatorReportPath), 'utf8'))
      t.eq(finalReport.finalized, true, '报告写 finalized=true')
      t.eq(finalReport.finalizeDigest, okFinal.finalizeDigest, '报告与回执 digest 一致')
      t.eq(finalReport.semanticAudit?.categories?.['terminology-disambiguation']?.status, 'clear', '报告包含整理语义审计')
      t.eq(finalReport.semanticAudit?.findingCount, 0, '报告语义审计发现数为 0')
      t.eq(finalReport.sourceIssues?.length, 1, '报告包含 sourceIssues')
      t.eq(finalReport.sourceIssues?.[0]?.kind, 'ambiguous', '报告保留 sourceIssues 的源级类型')
      t.eq(finalReport.draftAudit?.discarded?.[0], '未用草稿', '报告记录丢弃草稿')
      t.eq(readCuratorFinalization(cwd, h.curatorReportPath)?.finalized, true, 'Host 可读的 finalize 报告就绪')
      t.eq(okFinal.completion?.run, 'completed', 'completion 区分运行完成')
      t.eq(okFinal.completion?.contentAudit, 'expert-reviewed', 'completion 标明内容经专家复核')
      t.eq(okFinal.completion?.semanticAudit, 'completed', 'completion 标明语义审计完成')
      t.eq(okFinal.completion?.applied, false, 'completion 标明尚未用户裁决/落实')
      t.eq(finalReport.reverseCoverage?.stats?.records, 1, 'E03 报告含覆盖反向关联统计')
      t.eq(finalReport.reverseCoverage?.records?.[0]?.linkedEntries?.includes(docFile), true, 'E03 extracted 区间反向关联到条目文档')
      t.eq(finalReport.reverseCoverage?.entries?.[docFile]?.length, 1, 'E03 生成条目→来源反向索引')

      // 8) 快照变更后 finalize 失败（模拟来源在运行中被改）。
      fs.writeFileSync(path.join(cwd, sourcePath), '天使有翼\n天使住在天界\n天使守护人类\n夜间会换羽\n换羽时虚弱\n不能被人类看见\n新增一行\n', 'utf8')
      // 变更来源会同时让范围越界/快照失败；用一个新 run 的 handoff 以便观察快照失败；先验证 verify 直接返回失败。
      const { verifyHandoffSnapshot } = await import(pathToFileURL(path.join(ROOT, 'src/application/experts/index.mjs')).href)
      const snapCheck = verifyHandoffSnapshot(cwd, h)
      t.eq(snapCheck.ok, false, '来源被改动后快照校验失败')
      t.ok(snapCheck.issues.some((issue) => issue.includes('已变更')), '快照错误指出来源已变更')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
