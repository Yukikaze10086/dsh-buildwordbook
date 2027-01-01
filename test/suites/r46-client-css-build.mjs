// r46：面板 CSS 物理拆分 + 构建期内联（2026-12-19）。
//
// 唯一源文件是根目录 client.css；scripts/build-client.mjs 把它内联到 client.js 的
// 标记块（const CSS），由 DSH 0.3 的 meta().stylesheets['client.css'] 安装。
// 这里守住：源文件存在、LF 约定、构建块一致、构建工具的 check/write 行为、
// 包清单与脚本入口不被改丢。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CSS_END,
  CSS_FILE,
  CSS_START,
  CLIENT_FILE,
  buildClientCss,
  normalizeEol,
  renderCssBlock,
} from '../../scripts/build-client.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

export const suite = {
  name: 'r46/面板 CSS 源文件拆分与构建内联',
  layer: 'panel',
  kind: 'new',
  batch: 'R46',
  async run(t) {
    const cssPath = path.join(ROOT, CSS_FILE)
    const clientPath = path.join(ROOT, CLIENT_FILE)
    const cssRaw = fs.readFileSync(cssPath, 'utf8')
    const clientRaw = fs.readFileSync(clientPath, 'utf8')
    const css = normalizeEol(cssRaw)
    const client = normalizeEol(clientRaw)

    t.ok(css.includes('.wb-root{'), 'client.css 是真实面板源样式（含 .wb-root）')
    t.ok(css.includes('node scripts/build-client.mjs'), 'client.css 头部写明构建入口')
    t.ok(css.length > 2000, 'client.css 体量是完整面板样式（不是占位文件）')
    t.eq(/\r/.test(cssRaw), false, 'client.css 使用 LF（.editorconfig 约定）')
    t.eq(/\r/.test(clientRaw), false, 'client.js 使用 LF（.editorconfig 约定）')

    const check = buildClientCss({ root: ROOT, write: false })
    t.eq(check.ok, true, `client.js 内联块与 client.css 一致（${check.reason ?? 'ok'}）`)

    const start = client.indexOf(CSS_START)
    const endMarker = client.indexOf(CSS_END, start)
    const endLine = client.indexOf('\n', endMarker)
    const block = client.slice(start, endLine < 0 ? client.length : endLine)
    t.ok(start >= 0 && endMarker > start, 'client.js 有唯一的 CSS 构建标记块')
    t.eq(client.indexOf(CSS_START, start + CSS_START.length), -1, 'CSS 起始标记只有一处')
    t.eq(block, renderCssBlock(css), 'client.js 的 CSS 块是 client.css 的逐字内联')
    t.includes(client, "'client.css': { text: () => CSS }", 'meta.stylesheets 仍以 client.css 为键返回内联 CSS')
    t.includes(client, "const inlineStyleFallback = metaStylesheetInstalled() ? null : h('style', null, CSS)", '旧宿主仍保留组件内联样式回退')

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    t.eq(pkg.files?.includes(CSS_FILE), true, 'package.json files 包含 client.css（发布包带物理源文件）')
    t.eq(pkg.scripts?.['build:client'], 'node scripts/build-client.mjs', 'package.json 暴露 build:client')
    t.eq(pkg.scripts?.['check:client-css'], 'node scripts/build-client.mjs --check', 'package.json 暴露 check:client-css')
    t.eq(pkg.scripts?.verify, 'node scripts/verify.mjs', 'verify 走统一入口')
    t.eq(pkg.scripts?.prepack, 'node scripts/verify.mjs', 'prepack 走统一 verify 入口')
    const verifyScript = fs.readFileSync(path.join(ROOT, 'scripts', 'verify.mjs'), 'utf8')
    t.includes(verifyScript, 'scripts/build-client.mjs', 'verify 入口串入 CSS 构建一致性检查')
    t.includes(verifyScript, "'--check'", 'verify 入口对 CSS 做只读校验')

    // 构建工具的纯行为：改源文件后 check 必须红，write 只替换标记块、保留前后代码。
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-client-css-'))
    try {
      const tempCss = path.join(tmp, CSS_FILE)
      const tempClient = path.join(tmp, CLIENT_FILE)
      const cssV1 = '.x{color:red}\n'
      fs.writeFileSync(tempCss, cssV1, 'utf8')
      const tempSource = path.join(tmp, 'src', 'interface', 'client', 'main.js')
      fs.mkdirSync(path.dirname(tempSource), { recursive: true })
      fs.writeFileSync(tempSource, `// head\n${renderCssBlock(cssV1)}\n// tail\n`, 'utf8')
      fs.writeFileSync(tempClient, `// head\n${renderCssBlock(cssV1)}\n// tail\n`, 'utf8')
      t.eq(buildClientCss({ root: tmp, write: false }).ok, true, '临时副本初始一致时 check 通过')
      fs.writeFileSync(tempCss, '.x{color:blue}\n', 'utf8')
      t.eq(buildClientCss({ root: tmp, write: false }).ok, false, '源 CSS 改动后未重建 → check 失败')
      const wrote = buildClientCss({ root: tmp, write: true })
      t.eq(wrote.ok, true, 'write 构建成功')
      const next = fs.readFileSync(tempClient, 'utf8')
      t.includes(next, '.x{color:blue}', '重建把新 CSS 写进 client.js')
      t.ok(next.startsWith('// head\n') && next.endsWith('// tail\n'), '重建只替换标记块，不吞前后代码')
      t.eq(buildClientCss({ root: tmp, write: false }).ok, true, '重建后 check 恢复通过')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    }
  },
}
