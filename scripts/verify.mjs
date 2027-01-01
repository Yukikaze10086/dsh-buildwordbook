#!/usr/bin/env node
// 2.2.1 唯一发布/提测门禁入口（D2）。本地与 CI 共用：node scripts/verify.mjs
// `npm run verify` 只是本入口的别名；不依赖 npm 才能跑。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

const STEPS = [
  ['语法检查', ['scripts/check-syntax.mjs']],
  ['客户端 CSS 构建校验', ['scripts/build-client.mjs', '--check']],
  ['CLIENT_BUILD 指纹守卫', ['scripts/check-client-build.mjs']],
  ['架构边界检查', ['scripts/check-boundaries.mjs']],
  ['宿主 bundle 构建', ['scripts/build-dist.mjs']],
  ['严格测试门禁', ['test/run.mjs', '--strict']],
  ['公共契约快照与全面 conformance', ['test/conformance/run.mjs', '--report', 'test/conformance/parity-report.json']],
  ['文档数字一致', ['scripts/sync-doc-numbers.mjs', '--check']],
  ['doctor 自检', ['scripts/check-doctor.mjs']],
  ['发布包自检', ['scripts/check-package.mjs']],
]

let failed = 0
const startedAt = Date.now()
for (const [label, args] of STEPS) {
  console.log(`\n── ${label} ──`)
  const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', env: process.env })
  if (result.error) {
    failed += 1
    console.error(`✗ ${label} 启动失败：${result.error.message}`)
    continue
  }
  if (result.status !== 0) {
    failed += 1
    console.error(`✗ ${label} 失败（退出码 ${result.status}）`)
    break
  }
}

if (failed > 0) {
  console.error(`\nverify 失败：${failed} 个步骤未通过（${Date.now() - startedAt}ms）`)
  process.exit(1)
}
console.log(`\n✓ verify 全部通过（${STEPS.length} 个步骤，${Date.now() - startedAt}ms）`)