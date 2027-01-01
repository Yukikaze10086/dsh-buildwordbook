// r50：专家交接包 / 整理报告 / 设定优化固定台账 / 子插件工具与提示段（2026-12-19）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  DEFAULT_OPTION_C,
  OPTIMIZER_LEDGER_FILE,
  appendOptimizerConflict,
  buildCuratorTaskPrompt,
  buildOptimizerTaskPrompt,
  curatorReportRelPath,
  handoffRelPath,
  ledgerStatus,
  optimizerLedgerRelPath,
  readHandoff,
  readOptimizerLedger,
  writeCuratorReport,
  writeHandoff,
  writeOptimizerSummary,
} from '../../src/application/experts/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r50/专家交接包 · 整理报告 · 优化固定台账 · 专家子插件工具',
  layer: 'panel',
  kind: 'new',
  batch: 'R50',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-expert-ledger-'))
    try {
      const cwd = tmp
      const taskPath = '大肥鱼工作室/未分组/工作区/任务书-00-未分组.md'
      const runId = 'run-test-ledger'
      t.eq(handoffRelPath(taskPath, runId), '大肥鱼工作室/未分组/工作区/交接/交接-run-test-ledger.json', '交接包路径在任务书同级 交接/ 下')
      t.eq(curatorReportRelPath(taskPath, runId), '大肥鱼工作室/未分组/工作区/交接/整理结果-run-test-ledger.json', '整理报告路径在 交接/ 下')
      t.eq(optimizerLedgerRelPath(taskPath), '大肥鱼工作室/未分组/工作区/设定优化工作台账.json', '优化台账固定名放在同工作区')

      const handoff = writeHandoff({
        cwd,
        taskPath,
        runId,
        sessionId: 'session-x',
        group: { gid: '00', name: '未分组' },
        mode: 'full',
        tier: 'full-power',
        tierLabel: '全力模式',
        experts: { curator: true, optimizer: true },
        expertsLabel: '设定整理专家 + 设定优化专家',
        taskChars: 123,
        instruction: 'x',
      })
      t.eq(handoff.absPath, path.join(cwd, handoff.relPath), '交接包写在工作区内')
      t.eq(readHandoff(cwd, handoff.relPath)?.kind, 'worldbook-expert-handoff', '交接包可读且 kind 正确')
      t.eq(readHandoff(cwd, handoff.relPath)?.ledgerPath, '大肥鱼工作室/未分组/工作区/设定优化工作台账.json', '交接包记录固定优化台账路径')
      t.ok(readHandoff(cwd, handoff.relPath)?.curatorReportPath?.endsWith('整理结果-run-test-ledger.json'), '交接包记录整理报告路径')

      const tryWrite = (fn) => {
        try { fn(); return null } catch (error) { return error }
      }
      t.ok(tryWrite(() => writeHandoff({ cwd, taskPath, runId })) === null, '默认参数可写交接包')
      const escape = tryWrite(() => writeCuratorReport({ cwd, reportPath: '../逃出.json', summary: 'x' }))
      t.ok(escape instanceof Error && /越出工作区|工作区相对|交接/.test(escape.message), '整理报告越出工作区/错误目录被拒')
      const badReport = tryWrite(() => writeCuratorReport({ cwd, reportPath: '大肥鱼工作室/任意/整理.json', summary: 'x' }))
      t.ok(badReport instanceof Error, '整理报告必须在 交接/ 目录下')
      const report = writeCuratorReport({
        cwd,
        reportPath: handoff.data.curatorReportPath,
        runId,
        taskPath,
        summary: '清洗 3 份来源，整理 5 个条目',
        entriesCreated: 5,
        entriesUpdated: 1,
        unresolved: ['某设定是否为梦境无原话依据'],
      })
      t.eq(report.ok, true, '整理报告写入成功')
      t.eq(JSON.parse(fs.readFileSync(path.join(cwd, report.reportPath), 'utf8')).kind, 'worldbook-curator-report', '整理报告文件 kind 正确')

      const ledgerPath = handoff.data.ledgerPath
      const conflict1 = appendOptimizerConflict({
        cwd,
        ledgerPath,
        runId,
        title: '秘密部队招募方式的两种叙事处理',
        kind: 'framework',
        severity: 'high',
        entities: ['秘密部队'],
        summary: '同一支部队在不同来源里既有自愿加入也有童兵式描写。',
        evidence: '大肥鱼仓库/未分组/投递/稿.txt#1-5',
        optionA: '知情、自愿、认同后加入，偏理想化的正向处理',
        optionB: '童兵、洗脑、人体改造、强制服从的负向处理',
      })
      t.eq(conflict1.ok, true, '追加第一条优化冲突成功')
      t.eq(conflict1.id, 'c001', '台账条目 id 顺序编号')
      t.ok(conflict1.item.options.C.text.includes('孤立叙事层'), 'C 默认是孤立叙事层设定（无需优化专家强行解释）')
      t.eq(conflict1.item.options.C.text, DEFAULT_OPTION_C, 'C 缺省落默认文案')
      t.eq(conflict1.item.options.D.text, '', 'D 初始为空，保留用户自定义')
      t.eq(conflict1.item.status, 'open', '新条目状态 open（不自动裁决）')
      const conflict2 = appendOptimizerConflict({
        cwd,
        ledgerPath,
        runId,
        title: '时间线顺序冲突',
        kind: 'conflict',
        severity: 'medium',
        summary: '两个来源对同一事件先后顺序相反。',
        optionA: '按更早且多次出现的来源为正',
        optionB: '按后期补充的版本重排',
        optionC: '',
        optionD: '事件发生在两段记忆之间',
      })
      t.eq(conflict2.id, 'c002', '第二条自动编号 c002')
      t.eq(conflict2.item.options.C.text, DEFAULT_OPTION_C, 'C 为空时仍落默认孤立叙事层')
      t.eq(conflict2.item.options.D.text, '事件发生在两段记忆之间', 'D 可由专家填入候选用户解释也可留给用户')
      const ledger = readOptimizerLedger(cwd, ledgerPath)
      t.eq(ledger?.kind, 'worldbook-optimization-ledger', '台账 kind 正确')
      t.eq(ledger?.items?.length, 2, '台账累积两条，不覆盖')
      t.eq(ledgerStatus(ledger).open, 2, '台账统计 open=2')
      const summaryWrite = writeOptimizerSummary({
        cwd,
        ledgerPath,
        runId,
        summary: '发现 2 项待裁决问题',
        workFilter: '负面底色可被承担/旁置，不要求故事必须黑化',
        emotionalTemperature: '压抑中保留微光',
        guides: ['不解释「大人的卡片」原理，只展示承担'],
      })
      t.eq(summaryWrite.ok, true, '优化总结写入成功')
      const ledgerAfter = readOptimizerLedger(cwd, ledgerPath)
      t.eq(ledgerAfter.meta.workFilter, '负面底色可被承担/旁置，不要求故事必须黑化', '台账 meta 写入作品滤镜')
      t.eq(ledgerAfter.meta.guides?.[0], '不解释「大人的卡片」原理，只展示承担', '台账 meta 写入创作指导/留白保护')
      const badLedger = tryWrite(() => appendOptimizerConflict({ cwd, ledgerPath: '大肥鱼工作室/未分组/工作区/不是台账.json', title: 'x', summary: 'y', optionA: 'a', optionB: 'b' }))
      t.ok(badLedger instanceof Error && badLedger.message.includes(OPTIMIZER_LEDGER_FILE), '非固定名台账被拒')
      const outside = tryWrite(() => appendOptimizerConflict({ cwd, ledgerPath: 'C:/Temp/x/设定优化工作台账.json', title: 'x', summary: 'y', optionA: 'a', optionB: 'b' }))
      t.ok(outside instanceof Error, '绝对路径的台账被拒')

      const cp = buildCuratorTaskPrompt({ handoffPath: handoff.relPath, reportPath: handoff.data.curatorReportPath, taskPath, runId, optimizerRequested: true })
      t.ok(cp.includes(handoff.relPath) && cp.includes(handoff.data.curatorReportPath) && cp.includes('wb_curate_finalize') && cp.includes('wb_curate_coverage'), '整理任务提示带交接包/报告路径与严格档工具')
      const op = buildOptimizerTaskPrompt({ handoffPath: handoff.relPath, reportPath: handoff.data.curatorReportPath, ledgerPath, taskPath, runId })
      t.ok(op.includes(ledgerPath) && op.includes('wb_opt_conflict') && op.includes('wb_opt_summary'), '优化任务提示带固定台账路径与工具')
      t.ok(op.includes('C 默认视为孤立叙事层设定') || op.includes('孤立叙事层设定'), '优化任务提示写明 C 默认语义')

      /* ── 子插件（preset scope）加载与工具执行 ─────────────────── */
      const curatorMod = await load('presets/curator.mjs')
      const optimizerMod = await load('presets/optimizer.mjs')
      t.ok(typeof curatorMod.apply === 'function' && typeof optimizerMod.apply === 'function', '两个专家子插件导出 apply')
      const makeCtx = () => {
        const sections = []
        const tools = new Map()
        const ctx = {
          systemPrompt: { section(section) { sections.push(section) } },
          tools: { register(tool) { if (tools.has(tool.name)) throw new Error(`duplicate ${tool.name}`); tools.set(tool.name, tool) } },
        }
        return { ctx, sections, tools }
      }
      const curatorCtx = makeCtx()
      curatorMod.apply(curatorCtx.ctx, {})
      t.eq(curatorCtx.sections.length, 1, '整理子插件注册 1 个角色提示段')
      t.ok(curatorCtx.sections[0].text.includes('设定整理专家') && curatorCtx.sections[0].text.includes('wb_curate_finalize') && curatorCtx.sections[0].text.includes('wb_curate_coverage'), '整理提示段包含严格档角色与工具约束')
      t.ok(curatorCtx.tools.has('wb_curate_report') && curatorCtx.tools.has('wb_curate_coverage') && curatorCtx.tools.has('wb_curate_finalize'), '整理子插件注册报告 + 覆盖 + finalize 工具')
      t.eq(curatorCtx.tools.has('wb_curate_flag'), false, '整理子插件不再注册跨条目 flag 工具（改用 finalize.sourceIssues）')
      const optimizerCtx = makeCtx()
      optimizerMod.apply(optimizerCtx.ctx, {})
      t.eq(optimizerCtx.sections.length, 1, '优化子插件注册 1 个角色提示段')
      t.ok(optimizerCtx.sections[0].text.includes('A 正向') && optimizerCtx.sections[0].text.includes('孤立叙事层'), '优化提示段包含 A/B/C/D 语义')
      t.ok(optimizerCtx.tools.has('wb_opt_prepare') && optimizerCtx.tools.has('wb_opt_disposition') && optimizerCtx.tools.has('wb_opt_coverage') && optimizerCtx.tools.has('wb_opt_conflict') && optimizerCtx.tools.has('wb_opt_summary') && optimizerCtx.tools.has('wb_opt_finalize'), '优化子插件注册候选/处置/覆盖/台账/总结/finalize 六工具')

      const fakeExec = { agent: { session: { header: { cwd } } } }
      fs.mkdirSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递'), { recursive: true })
      fs.writeFileSync(path.join(cwd, '大肥鱼仓库', '未分组', '投递', '稿.txt'), '一\n二\n三\n四\n五\n', 'utf8')
      const handoff2 = writeHandoff({
        cwd,
        taskPath,
        runId: 'run-p0-tools',
        group: { gid: '00', name: '未分组' },
        mode: 'full',
        tier: 'optimize',
        tierLabel: '优化任务',
        experts: { curator: false, optimizer: true },
        expertsLabel: '设定优化专家',
        docsDir: '大肥鱼工作室/未分组/设定',
        draftDir: '大肥鱼工作室/未分组/工作区/草稿/拆解',
        sources: [{ path: '大肥鱼仓库/未分组/投递/稿.txt', role: 'user-material', kind: 'file', group: '00' }],
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const curateTool = curatorCtx.tools.get('wb_curate_report')
      const curateRes = await curateTool.execute({
        reportPath: curatorReportRelPath(taskPath, 'run-tool-report'),
        runId: 'run-tool-report',
        taskPath,
        summary: '通过子插件工具写整理报告',
        unresolved: ['待决 1'],
      }, fakeExec)
      t.eq(curateRes.ok, true, '子插件 wb_curate_report 可执行')
      t.ok(fs.existsSync(path.join(cwd, curatorReportRelPath(taskPath, 'run-tool-report'))), 'wb_curate_report 落盘')

      const conflictTool = optimizerCtx.tools.get('wb_opt_conflict')
      const conflictRes = await conflictTool.execute({
        handoffPath: handoff2.relPath,
        ledgerPath: handoff2.data.ledgerPath,
        runId: handoff2.data.runId,
        title: '子插件工具写入的提案',
        kind: 'narrative-filter',
        severity: 'low',
        summary: '用于验证子插件工具默认 C 与 D 留空',
        optionA: '正向保留',
        optionB: '负向击穿',
        evidenceRefs: [
          { path: '大肥鱼仓库/未分组/投递/稿.txt', from: 1, to: 2, excerpt: '一' },
          { path: '大肥鱼仓库/未分组/投递/稿.txt', from: 3, to: 4, excerpt: '三' },
        ],
      }, fakeExec)
      t.eq(conflictRes.ok, true, '子插件 wb_opt_conflict（带可核验证据）可执行')
      t.ok(fs.existsSync(path.join(cwd, handoff2.data.ledgerPath)), 'wb_opt_conflict 写固定台账')
      const toolLedger = readOptimizerLedger(cwd, handoff2.data.ledgerPath)
      t.eq(toolLedger.items.at(-1).title, '子插件工具写入的提案', '子插件工具条目写入台账')
      t.eq(toolLedger.items.at(-1).options.C.text, DEFAULT_OPTION_C, '子插件工具有默认 C')
      t.eq(toolLedger.items.at(-1).evidenceRefs?.length, 2, '台账条目保存两条已核验 evidenceRefs')
      const summaryTool = optimizerCtx.tools.get('wb_opt_summary')
      const summaryRes = await summaryTool.execute({ handoffPath: handoff2.relPath, summary: '工具总结', guides: ['保留留白'] }, fakeExec)
      t.eq(summaryRes.ok, true, '子插件 wb_opt_summary 可执行')
      t.eq(readOptimizerLedger(cwd, handoff2.data.ledgerPath).meta.guides?.[0], '保留留白', '子插件总结写入指导')

      // 缺失必填参数/路径错误被工具包装为 ok:false，不抛炸 Host。
      const badToolRes = await conflictTool.execute({ handoffPath: handoff2.relPath, ledgerPath: '大肥鱼仓库/不在台账.json', title: 'x', summary: 'y', optionA: 'a', optionB: 'b', evidenceRefs: [] }, fakeExec)
      t.eq(badToolRes.ok, false, '子插件工具捕获错误并回 ok:false')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
