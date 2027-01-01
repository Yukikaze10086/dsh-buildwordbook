// r68：外部审查后的负向硬边界回归（T01/T02/T03/T04/W01/E01/A02）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { ensureWorkspaceV2 } from '../../src/infrastructure/fs/index.mjs'
import { createContext, withSubject } from '../../src/application/workspace/index.mjs'
import { closeAllStores } from '../../src/infrastructure/sqlite/index.mjs'
import { resolveSource, sourceText, relabelSource, listSources } from '../../src/application/sources/index.mjs'
import { actionAllowed, toolAllowed } from '../../src/domain/policy/index.mjs'
import { invokeTool } from '../../src/interface/tools/index.mjs'
import { writeZip } from '../../src/infrastructure/extraction/index.mjs'
import { findDelegationByRequestId, recordDelegation, registerTrustedHandoff } from '../../src/application/experts/index.mjs'
import { curatorReportDigest, loadHandoffFile, readCuratorFinalization } from '../../src/application/experts/index.mjs'

const sha = (value) => createHash('sha256').update(value).digest('hex')

export const suite = {
  name: 'r68/安全硬边界（来源读取 · action 权限 · 冻结 relabel · ZIP）',
  layer: 'core',
  kind: 'new',
  batch: 'R68',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-security-boundaries-'))
    try {
      const cwd = path.join(tmp, '会话工作区')
      const dataDir = path.join(tmp, '插件数据')
      fs.mkdirSync(cwd, { recursive: true })
      fs.mkdirSync(dataDir, { recursive: true })
      ensureWorkspaceV2({ cwd, repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室' })
      const sourcePath = '大肥鱼仓库/未分组/投递/稿.txt'
      const outsidePath = '大肥鱼仓库/未分组/投递/同名.txt'
      const crossGroupPath = '大肥鱼仓库/第二组/投递/稿.txt'
      const longPath = '大肥鱼仓库/未分组/投递/长行.txt'
      const linkPath = '大肥鱼仓库/未分组/投递/链接越界.txt'
      fs.mkdirSync(path.dirname(path.join(cwd, sourcePath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, sourcePath), '一\n二\n三\n', 'utf8')
      fs.writeFileSync(path.join(cwd, outsidePath), '未确认\n', 'utf8')
      fs.writeFileSync(path.join(cwd, longPath), `${'长'.repeat(700)}\n`, 'utf8')
      const outsideTarget = path.join(tmp, '工作区外来源.txt')
      fs.writeFileSync(outsideTarget, '工作区外\n', 'utf8')
      let linkCreated = false
      try {
        fs.symlinkSync(outsideTarget, path.join(cwd, linkPath), 'file')
        linkCreated = true
      } catch { /* 无符号链接权限时跳过该平台用例 */ }
      fs.mkdirSync(path.dirname(path.join(cwd, crossGroupPath)), { recursive: true })
      fs.writeFileSync(path.join(cwd, crossGroupPath), '跨组\n', 'utf8')
      const manifestPath = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '来源清单.json')
      fs.mkdirSync(path.dirname(manifestPath), { recursive: true })
      const manifest = {
        version: 1,
        sources: [
          { path: sourcePath, role: 'user-material', group: '00', kind: 'file' },
          { path: longPath, role: 'user-material', group: '00', kind: 'file' },
          ...(linkCreated ? [{ path: linkPath, role: 'user-material', group: '00', kind: 'file' }] : []),
          { path: crossGroupPath, role: 'user-material', group: '01', kind: 'file' },
        ],
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
      const subject = withSubject({ sessionId: 'session-security', dataDir })
      subject.bind('00')
      const ctx = createContext({ cwd, config: { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', dataDir, layout: 'v2' }, subject, mode: 'rw' })

      // T01：只有“已确认 + 当前组 + 真实路径仍在仓库内”的来源可读；无 basename 回退。
      t.ok(resolveSource(ctx, sourcePath), '已确认且属于当前组的来源可解析')
      t.eq(resolveSource(ctx, '../outside.txt'), null, '拒绝相对目录穿越')
      t.eq(resolveSource(ctx, path.join(tmp, 'outside.txt')), null, '拒绝绝对路径')
      t.eq(resolveSource(ctx, '稿.txt'), null, '拒绝 basename 回退/未确认路径')
      t.eq(resolveSource(ctx, outsidePath), null, '拒绝未确认来源')
      t.eq(resolveSource(ctx, crossGroupPath), null, '拒绝跨组来源')
      if (linkCreated) t.eq(resolveSource(ctx, linkPath), null, '拒绝指向工作区外的符号链接来源')
      else t.skip('符号链接越界用例', '当前平台无创建符号链接权限')
      let blockedRead = null
      try { sourceText(ctx, { path: outsidePath }) } catch (error) { blockedRead = error }
      t.ok(blockedRead, 'sourceText 拒绝未确认来源')
      const read = sourceText(ctx, { path: sourcePath, from: 1, to: 2 })
      t.includes(read.text, '一\n二', '确认来源按行区间读取')
      const firstChunk = sourceText(ctx, { path: longPath, from: 1, to: 1, maxChars: 200 })
      const secondChunk = sourceText(ctx, { path: longPath, from: 1, to: 1, maxChars: 200, fromChar: firstChunk.nextChar })
      t.eq(firstChunk.nextChar, 200, '超长单行给出字符续读偏移')
      t.ok(secondChunk.truncated && secondChunk.nextChar > firstChunk.nextChar, '长行续读每次至少推进一个字符区间')
      t.ok(listSources(ctx, { limit: 1 }).sources.length === 1 && listSources(ctx, { limit: 1, offset: 1 }).sources.length === 1, '来源 list 支持 offset 翻页')

      // T02/T03：action 级权限，未知工具默认拒绝，completer 在 2.2 只有只读能力。
      t.eq(actionAllowed('wb_sources', { action: 'relabel' }, { role: 'optimizer' }), false, 'optimizer 不能 relabel 来源')
      t.eq(actionAllowed('wb_sources', { action: 'relabel' }, { role: 'curator' }), false, 'curator 不能 relabel 来源')
      t.eq(actionAllowed('wb_sources', { action: 'relabel' }, { tier: 'quick' }), false, '快速模式不能 relabel 来源')
      t.eq(actionAllowed('wb_sources', { action: 'relabel' }, { role: null }), true, '父代理仍可 relabel 来源')
      t.eq(toolAllowed('full-power', 'wb_repair', { role: 'curator' }), false, 'curator 不因 wb_ 前缀获得 repair 权限')
      t.eq(toolAllowed('full-power', 'wb_groups', { role: 'curator' }), false, 'curator 没有分组管理权限')
      t.eq(toolAllowed('full-power', 'wb_opt_conflict', { role: 'curator' }), false, 'curator 没有优化台账权限')
      t.eq(toolAllowed('full-power', 'wb_write', { role: 'curator' }), true, 'curator 保留 canon 编译权限')
        let denied = null
      try {
        await invokeTool(ctx, 'wb_sources', { action: 'relabel', path: sourcePath, role: 'assistant-restate', reason: '越权测试' }, null, { role: 'optimizer' })
      } catch (error) {
        denied = error
      }
      t.ok(denied && String(denied.code) === 'EXPERT_UNAVAILABLE', 'handler 层拒绝专家的 relabel 动作')

      // W01：未完成的交接包冻结了清单哈希时，父代理不能事后 relabel。
      const handoffDir = path.join(cwd, '大肥鱼工作室', '未分组', '工作区', '交接')
      fs.mkdirSync(handoffDir, { recursive: true })
      const reportPath = '大肥鱼工作室/未分组/工作区/交接/整理结果-run-w01.json'
      fs.writeFileSync(path.join(cwd, reportPath), JSON.stringify({ finalized: false }), 'utf8')
      fs.writeFileSync(path.join(handoffDir, '交接-run-w01.json'), JSON.stringify({
        group: { gid: '00' },
        manifestSha256: sha(fs.readFileSync(manifestPath)),
        curatorReportPath: reportPath,
        experts: { optimizer: false },
      }), 'utf8')
      let frozen = null
      try {
        relabelSource(ctx, { path: sourcePath, role: 'assistant-restate', reason: '冻结后修正' })
      } catch (error) {
        frozen = error
      }
      t.ok(frozen && /冻结/.test(String(frozen.message)), '活动交接包冻结时拒绝 relabel')
      t.eq(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).sources[0].role, 'user-material', '冻结拒绝时清单不被改写')
      registerTrustedHandoff(dataDir, {
        handoffPath: '大肥鱼工作室/未分组/工作区/交接/交接-run-w01.json',
        handoffSha256: sha(fs.readFileSync(path.join(handoffDir, '交接-run-w01.json'))),
        runId: 'run-w01',
        group: '00',
        taskPath: '大肥鱼工作室/未分组/工作区/任务书.md',
      })
      const resealed = relabelSource(ctx, { path: sourcePath, role: 'assistant-restate', reason: '预检阶段合法修正' })
      t.eq(resealed.changed, true, '专家未启动前 Host 可事务性重封合法 relabel')
      t.eq(JSON.parse(fs.readFileSync(manifestPath, 'utf8')).sources[0].role, 'assistant-restate', '预检修正写入清单')
      const resealedHandoff = loadHandoffFile(cwd, '大肥鱼工作室/未分组/工作区/交接/交接-run-w01.json')
      t.eq(resealedHandoff.manifestSha256, sha(fs.readFileSync(manifestPath)), '重封后的交接包哈希匹配新清单')
      t.ok(Array.isArray(resealedHandoff.sources) && resealedHandoff.sources.some((source) => source.role === 'assistant-restate'), '重封后的交接包来源角色已更新')
      const handoffAbs = path.join(handoffDir, '交接-run-w01.json')
      const sealedText = fs.readFileSync(handoffAbs, 'utf8')
      fs.writeFileSync(handoffAbs, sealedText.replace('run-w01', 'run-tampered'), 'utf8')
      let tamperedLoad = null
      try { loadHandoffFile(cwd, '大肥鱼工作室/未分组/工作区/交接/交接-run-w01.json') } catch (error) { tamperedLoad = error }
      t.ok(tamperedLoad && /改写/.test(String(tamperedLoad.message)), '运行中改写交接包会被加载器拒绝')
      fs.writeFileSync(handoffAbs, sealedText, 'utf8')
      recordDelegation(dataDir, { runId: 'run-w04-a', requestId: 'same-request', sessionId: 'session-a', status: 'sent' })
      t.eq(findDelegationByRequestId(dataDir, 'same-request', 'session-a')?.runId, 'run-w04-a', '幂等键在会话内命中')
      t.eq(findDelegationByRequestId(dataDir, 'same-request', 'session-b'), null, '同一 requestId 不跨会话去重')
      const oldReport = {
        finalized: true,
        runId: 'run-old',
        finalizedAt: new Date().toISOString(),
        summary: '旧报告',
        entriesCreated: null,
        entriesUpdated: null,
        flags: [],
        sourceIssues: [],
        coverageSummary: { sources: 0, records: 0 },
        draftAudit: null,
      }
      oldReport.finalizeDigest = curatorReportDigest(oldReport)
      fs.writeFileSync(path.join(cwd, reportPath), JSON.stringify(oldReport), 'utf8')
      t.eq(readCuratorFinalization(cwd, reportPath, { expectedRunId: 'run-w01' }), null, '拒绝旧 runId 的整理报告')
      const currentReport = { ...oldReport, runId: 'run-w01', summary: '本轮报告' }
      currentReport.finalizeDigest = curatorReportDigest(currentReport)
      fs.writeFileSync(path.join(cwd, reportPath), JSON.stringify(currentReport), 'utf8')
      t.eq(readCuratorFinalization(cwd, reportPath, { expectedRunId: 'run-w01' })?.runId, 'run-w01', '接受本轮且摘要匹配的整理报告')
      fs.writeFileSync(path.join(cwd, reportPath), JSON.stringify({ ...currentReport, summary: '被改写' }), 'utf8')
      t.eq(readCuratorFinalization(cwd, reportPath, { expectedRunId: 'run-w01' }), null, '拒绝摘要被改写但 digest 未更新的报告')

      // A02：ZIP 只拒绝真正的 '..' 路径段，不跳过合法连续双点文件名。
      const zip = path.join(tmp, 'a..b.zip')
      writeZip({ files: [{ name: 'a..b.txt', data: 'ok' }], outFile: zip })
      t.ok(fs.readFileSync(zip).includes(Buffer.from('a..b.txt')), 'ZIP 保留合法连续双点文件名')
    } finally {
      try { closeAllStores() } catch { /* ignore */ }
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ }
    }
  },
}
