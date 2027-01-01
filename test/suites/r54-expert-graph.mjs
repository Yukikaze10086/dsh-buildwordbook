// r54：专家分工更新（2026-12-21）——整理专家不碰结构层；优化专家通过 wb_opt_* 维护 setting_graph。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openStore, closeStore, closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { readSettingGraph } from '../../src/infrastructure/sqlite/index.mjs'
import { writeHandoff } from '../../src/application/experts/index.mjs'
import { toolAllowed } from '../../src/domain/policy/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r54/专家分工更新（整理不碰 setting_graph · 优化图谱工具 · 状态边界）',
  layer: 'panel',
  kind: 'new',
  batch: 'R54',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-expert-graph-'))
    try {
      const cwd = tmp
      const docsDir = '大肥鱼工作室/未分组/设定'
      const groupDir = path.join(cwd, '大肥鱼工作室', '未分组')
      const dbFile = path.join(groupDir, '设定.db')
      fs.mkdirSync(path.join(cwd, docsDir), { recursive: true })
      fs.writeFileSync(path.join(cwd, docsDir, '世界观｜规则｜天使.txt'), '# 天使\n\n简介：有翼并守护人类。\n\n详情：天使有翼，守护人类。\n', 'utf8')
      let db = openStore({ file: dbFile })
      const now = new Date().toISOString()
      const insert = db.prepare(`INSERT INTO entries(
        sid, entry_key, group_id, category_code, file_code, name, category_id, section_path,
        parent_sid, level, ord, file, start_line, end_line, brief, mtime_ms, size, hash,
        created_at, updated_at, deleted_at, current_rev
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      insert.run('SIDG000001', 'c'.repeat(16), '00', '0', '0', '天使', 'world', '', null, 1, 0, '世界观｜规则｜天使.txt', 1, 2, '有翼', 1, 10, 'hg1', now, now, null, 0)
      insert.run('SIDG000002', 'd'.repeat(16), '00', '0', '0', '恶魔', 'species', '', null, 1, 1, '种族｜恶魔｜恶魔.txt', 1, 2, '敌对', 1, 10, 'hg2', now, now, null, 0)
      closeStore(db)

      const handoff = writeHandoff({
        cwd,
        taskPath: '大肥鱼工作室/未分组/工作区/任务书-00-未分组.md',
        runId: 'run-expert-graph',
        group: { gid: '00', name: '未分组' },
        docsDir,
        draftDir: '大肥鱼工作室/未分组/工作区/草稿/拆解',
        sources: [],
        contract: { twoPhase: false, strictValidate: true, citeEnabled: true },
      })
      const handoffPath = handoff.relPath
      const h = handoff.data

      const registered = new Map()
      const optMod = await load('presets/optimizer.mjs')
      optMod.apply({
        systemPrompt: { section: () => {} },
        tools: { register: (tool) => registered.set(tool.name, tool) },
      })
      const fakeExec = { agent: { session: { header: { cwd } } } }
      const call = (name, args) => registered.get(name).execute(args, fakeExec)

      t.ok(registered.has('wb_opt_graph'), '优化专家注册 wb_opt_graph')
      t.ok(registered.has('wb_opt_framework'), '优化专家注册 wb_opt_framework')
      t.ok(registered.has('wb_opt_bind'), '优化专家注册 wb_opt_bind')
      t.ok(registered.has('wb_opt_relation'), '优化专家注册 wb_opt_relation')
      t.ok(registered.has('wb_opt_tag'), '优化专家注册 wb_opt_tag')
      t.ok(registered.has('wb_opt_claim'), '优化专家注册 wb_opt_claim')
      t.eq(toolAllowed('optimize', 'wb_opt_framework', { role: 'optimizer' }), true, '优化专家角色允许 wb_opt_framework')
      t.eq(toolAllowed('full-power', 'wb_opt_framework', { role: 'curator' }), false, '整理专家角色硬拒 wb_opt_*（即使工具可见）')

      const curatorMod = await load('presets/curator.mjs')
      const curatorTools = new Map()
      curatorMod.apply({
        systemPrompt: { section: () => {} },
        tools: { register: (tool) => curatorTools.set(tool.name, tool) },
      })
      t.eq([...curatorTools.keys()].some((name) => name.startsWith('wb_opt_')), false, '整理专家 preset 不注册任何 wb_opt_*')
      t.ok(/不创建\/维护 setting_graph|不写 setting_graph/.test(curatorMod.CURATOR_PROMPT), '整理专家提示明确不碰 setting_graph')
      t.ok(/setting_graph/.test(optMod.OPTIMIZER_PROMPT) && /wb_opt_framework/.test(optMod.OPTIMIZER_PROMPT), '优化专家提示包含 setting_graph 与框架工具')

      // 1) 图谱读取：从 DB 初始化 setting_graph（2 个 setting 节点，0 边）。
      const summary = await call('wb_opt_graph', { handoffPath, action: 'summary' })
      t.eq(summary.ok, true, 'wb_opt_graph summary 成功')
      t.eq(summary.summary?.nodes, 2, '图谱含 2 个 setting 节点')
      t.eq(summary.summary?.edges, 0, '初始没有边')
      const full = await call('wb_opt_graph', { handoffPath, action: 'read' })
      t.eq(full.payload?.nodes?.length, 2, 'wb_opt_graph read 返回完整节点')

      // 2) 框架节点：开放 facets/scope；status=confirmed 必须被拒。
      const f1 = await call('wb_opt_framework', {
        handoffPath,
        name: '主角方',
        facets: { perspective: ['camp'], layer: ['baseline'] },
        scope: '第一卷',
        note: '局部框架',
      })
      t.eq(f1.ok, true, '创建 framework 节点')
      t.eq(f1.framework?.kind, 'framework', '节点 kind=framework')
      t.eq(f1.framework?.status, 'proposed', '优化专家只能写 proposed')
      t.ok(String(f1.framework?.id ?? '').startsWith('f-'), 'framework 自动生成 f- 前缀 id')
      const badStatus = await call('wb_opt_framework', { handoffPath, name: '非法确认', status: 'confirmed' })
      t.eq(badStatus.ok, false, '优化专家不能写 confirmed')
      t.ok(/confirmed/.test(String(badStatus.error ?? '')), '拒绝原因说明 confirmed 需用户/主理人确认')
      const f2 = await call('wb_opt_framework', {
        handoffPath,
        name: '反派方',
        facets: { perspective: ['camp'], layer: ['baseline'] },
      })
      t.eq(f2.ok, true, '创建第二个 framework')

      // 3) 绑定：多对多、可带 mode/scope/confidence；不写 canon。
      const bind1 = await call('wb_opt_bind', {
        handoffPath,
        entrySid: 'SIDG000001',
        frameworkId: f1.framework.id,
        mode: 'known-in',
        scope: '第一卷',
        confidence: 'medium',
      })
      t.eq(bind1.ok, true, '建立 entry↔framework 绑定')
      t.eq(bind1.binding?.kind, 'framework-binding', '绑定边 kind=framework-binding')
      t.eq(bind1.binding?.from, 'sid:SIDG000001', '绑定边 from=sid:<sid>')
      t.eq(bind1.binding?.to, f1.framework.id, '绑定边 to=framework id')
      const bind2 = await call('wb_opt_bind', {
        handoffPath,
        entrySid: 'SIDG000001',
        framework: f2.framework.name,
        mode: 'exception-to',
        status: 'observed',
      })
      t.eq(bind2.ok, true, '同一条目可再绑定另一个框架（多对多）')
      t.eq(bind2.binding?.status, 'observed', '可写 observed 状态')

      // 4) 框架关系：开放 kind + 方向/视角/证据。
      const rel = await call('wb_opt_relation', {
        handoffPath,
        from: f1.framework.id,
        to: f2.framework.id,
        kind: 'opposes',
        direction: 'bidirectional',
        scope: '主线',
        perspective: '客观层',
        evidence: ['世界观｜规则｜天使.txt'],
      })
      t.eq(rel.ok, true, '建立 framework-relation 边')
      t.eq(rel.relation?.kind, 'framework-relation', '框架关系边 kind=framework-relation')
      t.eq(rel.relation?.relation, 'opposes', '开放 kind 保留')
      t.eq(rel.relation?.direction, 'bidirectional', '方向保留')

      // 5) 标签：可挂到节点/条目/边；开放 kind。
      const tag = await call('wb_opt_tag', {
        handoffPath,
        target: 'SIDG000001',
        kind: 'structural-tension',
        status: 'observed',
        note: '保留为故事张力',
        evidence: ['天使'],
      })
      t.eq(tag.ok, true, '建立 setting 节点结构标签')
      t.eq(tag.tag?.target, 'sid:SIDG000001', '标签 target 归一为节点 id')
      t.eq(tag.tag?.kind, 'structural-tension', '标签 kind 开放')

      // 6) 可选静态 claim + 图谱健康报告。
      const claim = await call('wb_opt_claim', {
        handoffPath,
        subject: 'SIDG000001',
        predicate: 'winged',
        value: true,
        scope: '第一卷',
        evidenceRefs: [{ path: '世界观｜规则｜天使.txt', from: 3, to: 3, excerpt: '有翼' }],
        status: 'observed',
      })
      t.eq(claim.ok, true, '建立静态 claim 提案')
      t.eq(claim.claim?.subject, 'sid:SIDG000001', 'claim subject 归一为节点 id')
      t.eq(claim.claim?.predicate, 'winged', 'claim predicate 开放保留')
      t.eq(claim.claim?.status, 'observed', 'claim 状态为 observed')
      const health = await call('wb_opt_graph', { handoffPath, action: 'health' })
      t.eq(health.ok, true, 'wb_opt_graph health 成功')
      t.eq(health.health?.ok, true, '图谱无硬错误')
      t.eq(health.health?.counts?.claims, 1, '健康报告统计 1 条 claim')
      t.ok(health.health?.warnings?.some((w) => w.includes('evidenceRefs')), '缺证据的结构提案进入警告')

      // 7) 持久化与载荷一致性：重新打开库读取 setting_graph。
      closeAllStores()
      db = openStore({ file: dbFile, create: false })
      const graph = readSettingGraph(db)
      t.eq(graph?.payload?.nodes?.filter((node) => node.kind === 'framework').length, 2, 'setting_graph 持久化 2 个 framework 节点')
      t.eq(graph?.payload?.edges?.filter((edge) => edge.kind === 'framework-binding').length, 2, '持久化 2 条 framework-binding')
      t.eq(graph?.payload?.edges?.filter((edge) => edge.kind === 'framework-relation').length, 1, '持久化 1 条 framework-relation')
      t.eq(graph?.payload?.tags?.some((item) => item.kind === 'structural-tension'), true, '持久化结构标签')
      t.eq(graph?.payload?.claims?.length, 1, '持久化 1 条静态 claim')
      t.ok(graph?.rev >= 6, '每次图谱提案都追加 setting_graph rev')
      closeStore(db)
    } finally {
      try {
        closeAllStores()
      } catch {
        /* ignore */
      }
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
