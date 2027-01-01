// R0：WP-00 门禁基础（D2/D3 相关判定、quarantine、边界脚本、bootstrap 开关）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r0/门禁基础（strict/quarantine/边界/bootstrap）',
  layer: 'infra',
  kind: 'new',
  batch: 'R0',
  async run(t) {
    const { evaluateRun, readQuarantine } = await load('test/run.mjs')
    const { analyzeSource, checkBoundaries } = await load('scripts/check-boundaries.mjs')
    const boot = await load('src/bootstrap.mjs')

    /* D2：空断言/未豁免 skip 在 strict 下非 0；豁免与过期 */
    const zeroRecords = [{ name: 'z', status: 'pass', pass: 0, fail: 0, skip: 0, skips: [] }]
    const zeroStrict = evaluateRun(zeroRecords, { strict: true, quarantine: { active: [] } })
    t.eq(zeroStrict.exitCode, 1, 'strict：零断言套件退出码为 1')
    t.eq(zeroStrict.issues[0]?.code, 'ZERO_ASSERTIONS', 'strict：报出 ZERO_ASSERTIONS')
    t.eq(evaluateRun(zeroRecords, { strict: false, quarantine: { active: [] } }).exitCode, 0, '非 strict：旧口径零断言不阻断')

    const skipRecord = [{ name: 's', status: 'pass', pass: 2, fail: 0, skip: 1, skips: [{ label: 'known', reason: 'fixture' }] }]
    t.eq(evaluateRun(skipRecord, { strict: true, quarantine: { active: [] } }).exitCode, 1, 'strict：未豁免 skip 退出码为 1')
    t.eq(evaluateRun(skipRecord, { strict: false, quarantine: { active: [] } }).exitCode, 0, '非 strict：未豁免 skip 沿用旧口径不阻断')
    const waiver = { id: 'w1', suite: 's', label: 'known', reason: 'fixture', owner: 'test', expiresAt: '2099-01-01' }
    const waived = evaluateRun(skipRecord, { strict: true, quarantine: { active: [waiver] } })
    t.eq(waived.exitCode, 0, 'strict：命中有效豁免的 skip 可通过')
    t.eq(waived.totals.waived, 1, '豁免计数 1')
    t.eq(waived.totals.unwaived, 0, '未豁免计数 0')
    const skipOnly = [{ name: 's', status: 'skipped', pass: 0, fail: 0, skip: 1, skips: [{ label: 'known', reason: 'fixture' }] }]
    t.eq(evaluateRun(skipOnly, { strict: true, quarantine: { active: [waiver] } }).exitCode, 1, 'strict：仅 skip 的零断言套件即使有豁免仍失败')

    const tmpQ = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-quarantine-'))
    try {
      const qf = path.join(tmpQ, 'quarantine.json')
      fs.writeFileSync(qf, JSON.stringify({ version: 1, waivers: [
        { ...waiver, id: 'expired', expiresAt: '2020-01-01' },
        { ...waiver, id: 'active', expiresAt: '2099-01-01' },
      ] }), 'utf8')
      const q = readQuarantine(qf, { now: Date.parse('2026-12-28T00:00:00Z') })
      t.eq(q.active.length, 1, 'quarantine：未过期条目进入 active')
      t.eq(q.expired.length, 1, 'quarantine：过期条目进入 expired')
      t.eq(q.active[0].id, 'active', 'quarantine：active 匹配正确')
    } finally {
      fs.rmSync(tmpQ, { recursive: true, force: true })
    }
    const realQ = readQuarantine(path.join(ROOT, 'test', 'quarantine.json'))
    t.ok(realQ.waivers.length >= 4, 'quarantine：登记了 4 条基线 skip 豁免')
    t.ok(realQ.waivers.every((w) => w.owner && w.expiresAt && w.reason), 'quarantine：每条都有 owner/expiresAt/reason')

    /* 架构边界脚本：负向夹具 + 当前基线 */
    t.ok(analyzeSource({ relFile: 'src/kernel/a.mjs', source: "import fs from 'node:fs'" }).some((v) => v.rule === 'FORBIDDEN_NODE_BUILTIN'), '边界：kernel 不得 import node:fs')
    t.ok(analyzeSource({ relFile: 'src/domain/entries/a.mjs', source: "import x from '../../infrastructure/fs/index.mjs'" }).some((v) => v.rule === 'FORBIDDEN_LAYER_DEPENDENCY'), '边界：domain 不得 import infrastructure')
    t.ok(analyzeSource({ relFile: 'src/application/a.mjs', source: "import db from 'node:sqlite'" }).some((v) => v.rule === 'FORBIDDEN_NODE_BUILTIN'), '边界：application 不得 import node:sqlite')
    t.ok(analyzeSource({ relFile: 'src/interface/x.mjs', source: "import { x } from '../infrastructure/fs/index.mjs'" }).some((v) => v.rule === 'FORBIDDEN_LAYER_DEPENDENCY'), '边界：interface 不得 import infrastructure')
    t.ok(analyzeSource({ relFile: 'src/domain/entries/a.mjs', source: "import x from '../sources/deep.mjs'" }).some((v) => v.rule === 'DEEP_CROSS_CONTEXT_IMPORT'), '边界：跨上下文深层导入失败')
    t.eq(analyzeSource({ relFile: 'src/domain/entries/a.mjs', source: "import x from '../sources/index.mjs'" }).length, 0, '边界：跨上下文经 index.mjs 允许')
    t.eq(analyzeSource({ relFile: 'src/infrastructure/fs/index.mjs', source: "import { x } from './infrastructure/fs/index.mjs'\nexport { x }\n" }).length, 0, '边界：旧路径纯薄 facade 可转导出目标层')
    const boundary = checkBoundaries()
    t.eq(boundary.ok, true, '边界：当前仓库无新增违规')
    t.ok(boundary.files >= 1, '边界：实际扫描了 src 模块')

    /* 组合根端口注入；迁移期 WB_IMPL_MODE 开关已移除 */
    t.eq(boot.INFRA_PORTS_READY, true, 'bootstrap 注入运行时端口')
    t.eq(boot.readImplMode, undefined, 'WB_IMPL_MODE 迁移开关已移除')
    t.eq(boot.createRuntime, undefined, '旧 createRuntime 迁移通道已移除')

    /* 统一门禁与 CI */
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    t.eq(pkg.scripts.verify, 'node scripts/verify.mjs', 'package.json verify 指向唯一入口')
    t.eq(pkg.scripts.prepack, 'node scripts/verify.mjs', 'prepack 与 verify 同入口')
    const verifySrc = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
    t.includes(verifySrc, "'--strict'", 'verify 使用 test/run.mjs --strict')
    t.includes(verifySrc, 'scripts/check-boundaries.mjs', 'verify 含边界检查')
    t.includes(verifySrc, 'test/conformance/run.mjs', 'verify 含 conformance')
    const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
    t.includes(ci, 'node scripts/verify.mjs', 'CI 调用同一 verify 入口')
  },
}
