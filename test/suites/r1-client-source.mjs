// WP-12：client.js 由 src/interface/client/main.js + client.css 确定性构建；漂移可被 check 检出。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

export const suite = {
  name: 'r1/客户端源码化构建（WP-12）',
  layer: 'infra',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const { buildClientCss, CLIENT_SOURCE_FILE } = await load('scripts/build-client.mjs')
    const sourcePath = path.join(ROOT, CLIENT_SOURCE_FILE)
    t.eq(fs.existsSync(sourcePath), true, '客户端源模板 src/interface/client/main.js 存在')
    const template = fs.readFileSync(sourcePath, 'utf8')
    t.includes(template, '// >>> wb-client-css:start', '源模板带 CSS 构建标记')
    const real = buildClientCss({ root: ROOT, write: false })
    t.eq(real.ok, true, '当前 client.js 与源模板 + client.css 一致')

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-client-src-'))
    try {
      fs.copyFileSync(path.join(ROOT, 'client.css'), path.join(tmp, 'client.css'))
      fs.cpSync(path.join(ROOT, 'src', 'interface', 'client'), path.join(tmp, 'src', 'interface', 'client'), { recursive: true })
      const built = buildClientCss({ root: tmp, write: true })
      t.eq(built.ok, true, '从源模板 + CSS 构建成功')
      t.eq(built.changed, true, '首次构建写出 client.js')
      t.eq(fs.existsSync(path.join(tmp, 'client.js')), true, '构建产物 client.js 存在')
      const recheck = buildClientCss({ root: tmp, write: false })
      t.eq(recheck.ok, true, '重复构建检查通过（确定性）')
      t.eq(recheck.changed, false, '重复构建无变化')
      const partFile = path.join(tmp, 'src', 'interface', 'client', 'sections', 'worldbook-return.js')
      const partOriginal = fs.readFileSync(partFile, 'utf8')
      fs.appendFileSync(partFile, '\n// part-drift', 'utf8')
      const partDrift = buildClientCss({ root: tmp, write: false })
      t.eq(partDrift.ok, false, '子片段改动但未重建时 check 失败')
      fs.writeFileSync(partFile, partOriginal, 'utf8')
      fs.appendFileSync(path.join(tmp, CLIENT_SOURCE_FILE), '\n// drift', 'utf8')
      const drift = buildClientCss({ root: tmp, write: false })
      t.eq(drift.ok, false, '源模板改动但未重建时 check 失败')
      t.includes(String(drift.reason ?? ''), '确定性构建', '漂移错误说明指向确定性构建')
      const mainOriginal = fs.readFileSync(path.join(tmp, CLIENT_SOURCE_FILE), 'utf8')
      fs.writeFileSync(path.join(tmp, CLIENT_SOURCE_FILE), mainOriginal.replace('// @include hooks/index.js', '// @include hooks/index.js\n// @include main.js'), 'utf8')
      const cyclic = buildClientCss({ root: tmp, write: false })
      t.eq(cyclic.ok, false, '循环 include 产物拒绝构建')
      t.includes(String(cyclic.reason ?? ''), '循环依赖', '循环依赖有明确报错')
      fs.writeFileSync(path.join(tmp, CLIENT_SOURCE_FILE), mainOriginal, 'utf8')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
