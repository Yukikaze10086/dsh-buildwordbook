// R35：注册与构建守卫（2026-12-05）
//
//   ① boot 之后必须把目录里的 **20 个工具全部注册**（顺序、schema、execute 都在）——
//      以前只有"目录里有几个"的断言，没有"真的注册进去了"的断言，漏注册能一路绿到用户机器；
//   ② 改了 client.js 必须升 CLIENT_BUILD 且由授权者 --write 落盘；D3 四场景夹具。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r35/工具注册启动断言 + CLIENT_BUILD 守卫',
  layer: 'infra',
  kind: 'new',
  batch: 'R35',
  async run(t) {
    const { TOOL_CATALOG } = await load('src/kernel/contracts/index.mjs')
    const { checkClientBuild } = await load('scripts/client-build-lib.mjs')

    /* ① 工具注册：20 个，一个不少，顺序与目录一致 */
    const ws = await makeWorkspace({ name: 'boot-registration' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir, withConnection: true })
      const expected = TOOL_CATALOG.map((entry) => entry.tool)
      t.eq(expected.length, 20, '工具目录是 20 个')
      t.eq(plugin.order.length, expected.length, `boot 后注册了 ${expected.length} 个工具（实际 ${plugin.order.length}）`)
      t.eq(plugin.order.join(','), expected.join(','), '注册顺序与 tool-catalog 一致')
      let missingSchema = 0
      let missingExecute = 0
      for (const name of expected) {
        const definition = plugin.tools.get(name)
        if (!definition) continue
        if (!definition.parameters || typeof definition.parameters !== 'object') missingSchema += 1
        if (typeof definition.execute !== 'function') missingExecute += 1
      }
      t.eq(missingSchema, 0, '每个注册项都有 parameters（宿主 schema 契约）')
      t.eq(missingExecute, 0, '每个注册项都有 execute')
      t.eq(plugin.panelRoutes.length, 1, '面板路由也在 boot 时注册了')

      /* ② CLIENT_BUILD 守卫 */
      const real = checkClientBuild({ root: ROOT })
      t.eq(real.ok, true, `仓库当前指纹通过（构建号 ${real.build}）`)

      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-clientbuild-'))
      try {
        const clientFile = path.join(tmp, 'client.js')
        fs.writeFileSync(clientFile, "const CLIENT_BUILD = '2026-01-01.1'\n", 'utf8')

        // 场景 0：无基线时非写入检查必须失败，不得 fail-open
        const absent = checkClientBuild({ root: tmp })
        t.eq(absent.ok, false, '无基线时非写入校验必须失败（不得 fail-open）')
        t.includes(String(absent.reason ?? ''), '--write', '失败原因指出授权写入命令')

        // 基线首次落盘（授权 --write）
        const first = checkClientBuild({ root: tmp, write: true })
        t.eq(first.initialized, true, '首次 --write 记录指纹')
        t.eq(checkClientBuild({ root: tmp }).ok, true, '落盘后非写入校验通过')

        // 场景 1：改内容不升号 → 失败
        fs.writeFileSync(clientFile, "const CLIENT_BUILD = '2026-01-01.1'\n// 改了代码但没升构建号\n", 'utf8')
        const stale = checkClientBuild({ root: tmp })
        t.eq(stale.ok, false, '场景1：client.js 改了但构建号没升 → 判失败')
        t.includes(String(stale.reason ?? ''), 'CLIENT_BUILD', '场景1：失败原因说清要升构建号')

        // 场景 2：升号但指纹未落盘 → 失败
        fs.writeFileSync(clientFile, "const CLIENT_BUILD = '2026-01-01.2'\n// 改了代码但没升构建号\n", 'utf8')
        const bumped = checkClientBuild({ root: tmp })
        t.eq(bumped.ok, false, '场景2：升号但指纹未落盘 → 判失败')
        t.includes(String(bumped.reason ?? ''), '--write', '场景2：失败原因要求 --write 重记基线')

        // 场景 3：授权 --write 落盘后 → 通过
        const wrote = checkClientBuild({ root: tmp, write: true })
        t.eq(wrote.ok, true, '场景3：--write 重记基线成功')
        t.eq(wrote.bumped, true, '场景3：回执标明是升级后写入')
        const afterWrite = checkClientBuild({ root: tmp })
        t.eq(afterWrite.ok, true, '场景3：重记基线后非写入校验通过')

        // 场景 4：落盘后再改内容不升号 → 再次失败
        fs.writeFileSync(clientFile, "const CLIENT_BUILD = '2026-01-01.2'\n// 再改一次但不升构建号\n", 'utf8')
        const staleAgain = checkClientBuild({ root: tmp })
        t.eq(staleAgain.ok, false, '场景4：重记基线后再改内容且不升号 → 又失败')
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
    } finally {
      ws.cleanup()
    }
  },
}
