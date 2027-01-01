#!/usr/bin/env node
// 面板 CSS 物理源文件 → client.js 内联块（2026-12-19）。
//
// 用法：
//   node scripts/build-client.mjs           把 client.css 内联进 client.js
//   node scripts/build-client.mjs --check   只校验 client.js 的 CSS 块与 client.css 一致
//
// 约束：
//   · client.css 是面板样式的唯一源文件；client.js 里 const CSS 是构建产物；
//   · client.js 的生成块由 >>> wb-client-css:start / <<< wb-client-css:end 标记；
//   · 两个文件统一 LF；改 client.css 后必须重建并升 CLIENT_BUILD；
//   · 这里只做字符串内联，不引入额外依赖或压缩（样式可读性留给浏览器）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

export const CSS_FILE = 'client.css'
export const CLIENT_FILE = 'client.js'
export const CLIENT_SOURCE_FILE = 'src/interface/client/main.js'
export const CSS_START = '// >>> wb-client-css:start'
export const CSS_END = '// <<< wb-client-css:end'

/** 统一成 LF；CSS 与生成的 JS 模块都按仓库 .editorconfig 走 LF。 */
export function normalizeEol(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n')
}


/** 客户端源码片段的 @include 指令（相对 src/interface/client 目录）。 */
export const CLIENT_INCLUDE_RE = /^[ \t]*\/\/\s*@include\s+([^\s]+)\s*$/

/** 展开 main.js 模板中的 @include，按依赖顺序返回片段源码；同时检测循环依赖。 */
export function expandClientTemplate({ root = ROOT } = {}) {
  const clientRoot = path.join(root, 'src', 'interface', 'client')
  const entry = path.join(root, CLIENT_SOURCE_FILE)
  const stack = []
  const order = []
  const seen = new Set()
  const expand = (fileAbs) => {
    const rel = path.relative(clientRoot, fileAbs).split(path.sep).join('/')
    if (stack.includes(rel)) throw new Error(`客户端片段存在循环依赖：${[...stack, rel].join(' -> ')}`)
    if (seen.has(rel)) throw new Error(`客户端片段被重复 include：${rel}`)
    seen.add(rel)
    if (stack.length > 64) throw new Error('客户端片段嵌套过深（>64）')
    stack.push(rel)
    order.push(rel)
    const raw = normalizeEol(fs.readFileSync(fileAbs, 'utf8'))
    const lines = raw.split('\n')
    const out = []
    for (const line of lines) {
      const m = CLIENT_INCLUDE_RE.exec(line)
      if (!m) { out.push(line); continue }
      const target = path.resolve(path.dirname(fileAbs), m[1])
      if (!target.startsWith(clientRoot + path.sep)) throw new Error(`客户端片段越界：${m[1]}`)
      out.push(expand(target))
    }
    stack.pop()
    return out.join('\n')
  }
  const source = expand(entry)
  return { ok: true, source, files: [...new Set(order)] }
}
/** 把 CSS 源文本安全放进 JS 模板字符串里（保证运行时 CSS 文本与源文件一致）。 */
export function escapeTemplateLiteral(text) {
  return normalizeEol(text)
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${')
}

/** 由 CSS 源文本生成带标记的完整 client.js 块（不含末尾换行）。 */
export function renderCssBlock(cssSource) {
  const css = normalizeEol(cssSource)
  const escaped = escapeTemplateLiteral(css)
  return `${CSS_START}\nconst CSS = \`\n${escaped}\`\n${CSS_END}`
}

function blockBounds(normalizedClient) {
  const start = normalizedClient.indexOf(CSS_START)
  if (start < 0) return { ok: false, reason: `client.js 缺少 CSS 起始标记：${CSS_START}` }
  const end = normalizedClient.indexOf(CSS_END, start)
  if (end < 0) return { ok: false, reason: `client.js 缺少 CSS 结束标记：${CSS_END}` }
  const endLineBreak = normalizedClient.indexOf('\n', end)
  return {
    ok: true,
    start,
    end: endLineBreak < 0 ? normalizedClient.length : endLineBreak,
    block: normalizedClient.slice(start, endLineBreak < 0 ? normalizedClient.length : endLineBreak),
  }
}

/**
 * 构建/校验客户端 CSS 内联。
 * @param {object} options
 * @param {string} options.root 插件根目录
 * @param {boolean} options.write true=写回 client.js；false=只校验
 * @returns {{ok: boolean, changed: boolean, cssBytes: number, cssChars: number, clientBytes: number, reason?: string}}
 */
export function buildClientCss({ root = ROOT, write = false } = {}) {
  const cssPath = path.join(root, CSS_FILE)
  const clientPath = path.join(root, CLIENT_FILE)
  const sourcePath = path.join(root, CLIENT_SOURCE_FILE)
  let cssRaw
  let clientRaw = ''
  let sourceRaw
  try {
    cssRaw = fs.readFileSync(cssPath, 'utf8')
    // 2.2.1 WP-12：浏览器源码模板 src/interface/client/main.js 是唯一源；client.js 是确定性构建产物。
    if (!fs.existsSync(sourcePath)) {
      return { ok: false, changed: false, cssBytes: 0, cssChars: 0, clientBytes: 0, reason: '缺少客户端源模板 src/interface/client/main.js；不再用 client.js 自比对回退' }
    }
    sourceRaw = expandClientTemplate({ root }).source
    if (fs.existsSync(clientPath)) clientRaw = fs.readFileSync(clientPath, 'utf8')
  } catch (error) {
    return { ok: false, changed: false, cssBytes: 0, cssChars: 0, clientBytes: 0, reason: `读取源文件失败：${error.message}` }
  }

  const css = normalizeEol(cssRaw)
  const source = normalizeEol(sourceRaw)
  const hasCrlf = /\r/.test(cssRaw) || /\r/.test(sourceRaw)
  if (!css.trim()) {
    return { ok: false, changed: false, cssBytes: Buffer.byteLength(css), cssChars: css.length, clientBytes: Buffer.byteLength(clientRaw), reason: 'client.css 为空，拒绝生成空样式块' }
  }
  const bounds = blockBounds(source)
  if (!bounds.ok) {
    return { ok: false, changed: false, cssBytes: Buffer.byteLength(css), cssChars: css.length, clientBytes: Buffer.byteLength(clientRaw), reason: bounds.reason }
  }
  const wantedBlock = renderCssBlock(css)
  const nextRaw = source.slice(0, bounds.start) + wantedBlock + source.slice(bounds.end)
  const expected = nextRaw.endsWith('\n') ? nextRaw : `${nextRaw}\n`
  try {
    // 客户端片段由 @include 拼装，模板/片段本身不是独立模块；这里对最终产物做语法校验。
    new Function(expected)
  } catch (error) {
    return { ok: false, changed: false, cssBytes: Buffer.byteLength(css), cssChars: css.length, clientBytes: Buffer.byteLength(expected), reason: `客户端构建产物语法错误：${error.message}` }
  }
  const client = normalizeEol(clientRaw)
  const changed = hasCrlf || client !== expected
  const info = {
    cssBytes: Buffer.byteLength(css),
    cssChars: css.length,
    clientBytes: Buffer.byteLength(expected),
  }
  if (write) {
    if (client !== expected) fs.writeFileSync(clientPath, expected, 'utf8')
    return { ok: true, changed: client !== expected, ...info }
  }
  if (hasCrlf) {
    return { ok: false, changed: true, ...info, reason: 'client.css / 客户端源模板存在 CRLF；请改源文件后运行 node scripts/build-client.mjs' }
  }
  if (client !== expected) {
    return { ok: false, changed: true, ...info, reason: 'client.js 与 client.css + src/interface/client/main.js 的确定性构建不一致；请编辑源模板后运行 node scripts/build-client.mjs' }
  }
  return { ok: true, changed: false, ...info }
}

function main() {
  const argv = process.argv.slice(2)
  const check = argv.includes('--check')
  const result = buildClientCss({ root: ROOT, write: !check })
  if (!result.ok) {
    console.error(`✗ ${result.reason}`)
    process.exit(1)
  }
  if (check) {
    console.log(`✓ 面板 CSS 构建校验通过（client.css 与 client.js 的 const CSS 一致；${result.cssChars} 字符 / ${result.cssBytes} 字节）`)
  } else {
    console.log(`✓ 已从 client.css 内联面板样式（${result.cssChars} 字符 / ${result.cssBytes} 字节；${result.changed ? 'client.js 已更新' : 'client.js 无变化'}）`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
