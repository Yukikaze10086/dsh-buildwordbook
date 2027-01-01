// r152：授权残余（W02 持久化可信交接 / T02 declare 角色矩阵）+ DSH 0.4 客户端 sessionId 主路径。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { writeHandoff, loadHandoffFile, registerTrustedHandoff } from '../../src/application/experts/index.mjs'
import { setPluginRuntime, resetPluginRuntime } from '../../src/domain/runtime/index.mjs'
import { toolAllowed, actionAllowed } from '../../src/domain/policy/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href)

export const suite = {
  name: 'r152/授权残余（持久化交接信任 · declare 动作矩阵 · 客户端会话主路径）',
  layer: 'panel', kind: 'new', batch: 'R152',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-security-residuals-'))
    try {
      const cwd = tmp
      const dataDir = path.join(tmp, '插件数据'); fs.mkdirSync(dataDir, { recursive: true })
      const base = { cwd, taskPath: '大肥鱼工作室/未分组/工作区/任务书.md', sessionId: 'session-security', group: { gid: '00', name: '未分组' }, mode: 'full', tier: 'full-power', experts: { curator: true, optimizer: false }, expertsLabel: '设定整理专家', docsDir: '大肥鱼工作室/未分组/设定', draftDir: '大肥鱼工作室/未分组/工作区/草稿/拆解', sources: [] }
      const h1 = writeHandoff({ ...base, runId: 'run-trust-1' })
      fs.mkdirSync(path.dirname(path.join(cwd, h1.relPath)), { recursive: true })
      const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
      resetPluginRuntime(); setPluginRuntime({ dataDir })
      registerTrustedHandoff(dataDir, { handoffPath: h1.relPath, handoffSha256: sha(h1.absPath), runId: 'run-trust-1', group: '00' })
      const okH = loadHandoffFile(cwd, h1.relPath)
      t.eq(okH.runId, 'run-trust-1', '已登记可信交接可加载')
      const h2 = writeHandoff({ ...base, runId: 'run-trust-2' })
      let threw = false
      try { loadHandoffFile(cwd, h2.relPath) } catch (e) { threw = String(e?.message ?? e).includes('没有 Host 可信冻结记录') }
      t.eq(threw, true, '已有可信记录时未登记交接包被拒（重启后不是只靠内存）')
      const original = fs.readFileSync(h1.absPath, 'utf8')
      fs.writeFileSync(h1.absPath, original + '\n', 'utf8')
      threw = false
      try { loadHandoffFile(cwd, h1.relPath) } catch (e) { threw = String(e?.message ?? e).includes('不一致') || String(e?.message ?? e).includes('改写') }
      t.eq(threw, true, '可信交接受篡改后被拒')
      resetPluginRuntime()
      t.eq(toolAllowed('full', 'wb_sources', { role: 'curator' }), true, 'curator 可见 wb_sources')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: null, tier: 'full' }), true, '父代理可用 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: 'curator', tier: 'full' }), true, '整理专家可用 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: 'optimizer', tier: 'full' }), false, '优化专家不允许 declare 写入')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: 'helper', tier: 'full' }), false, 'helper 不允许 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: 'source-reader', tier: 'full' }), false, '来源拆块不允许 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: 'unknown', tier: 'full' }), false, '未知角色不允许 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declare' }, { role: null, tier: 'quick' }), false, '快速模式不允许 declare')
      t.eq(actionAllowed('wb_sources', { action: 'declarations' }, { role: 'optimizer', tier: 'full' }), true, '优化专家仍可只读 declarations')
      const logic = fs.readFileSync(path.join(ROOT, 'src/interface/client/sections/worldbook-logic.js'), 'utf8')
      t.includes(logic, 'const sidOf = () => sessionId ?? domSessionId(elRef.current) ?? SESSION_ID', '客户端优先槽位 props.sessionId')
      const indexSrc = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8')
      t.includes(indexSrc, 'hostBoundSessionId: null', 'index 显式声明当前 Host 不提供绑定会话')
      t.includes(indexSrc, "ctx.inject(['workingDirectory']", 'index 注入 0.4 workingDirectory 服务')
    } finally { resetPluginRuntime(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) }
  },
}
