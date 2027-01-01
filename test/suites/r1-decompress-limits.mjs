// D5.4：ZIP/zstd 解压输出上限、压缩比限制、分享响应体限流。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const load = (rel) => import(`file:///${path.join(ROOT, rel).replace(/\\/g, '/')}`)

function buildSingleZip(name, compressed, declaredSize, method = 8) {
  const nameBuf = Buffer.from(name, 'utf8')
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(method, 8)
  local.writeUInt32LE(0, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(declaredSize, 22)
  local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28)
  const dataOffset = local.length + nameBuf.length
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8); central.writeUInt16LE(method, 10)
  central.writeUInt32LE(0, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(declaredSize, 24)
  central.writeUInt16LE(nameBuf.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32); central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38); central.writeUInt32LE(0, 42)
  const cdOffset = dataOffset + compressed.length
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(central.length + nameBuf.length, 12); eocd.writeUInt32LE(cdOffset, 16); eocd.writeUInt16LE(0, 20)
  return Buffer.concat([local, nameBuf, compressed, central, nameBuf, eocd])
}

export const suite = {
  name: 'r1/解压上限（D5.4 ZIP/zstd/分享响应）',
  layer: 'store',
  kind: 'new',
  batch: 'R1',
  async run(t) {
    const util = await load('src/infrastructure/fs/util.mjs')
    const limits = util.DECOMPRESS_LIMITS
    t.ok(limits && limits.maxZipEntryBytes > 0, '解压上限常量存在')

    const small = Buffer.from('正常 DOCX 内容 '.repeat(100), 'utf8')
    const good = buildSingleZip('word/document.xml', zlib.deflateRawSync(small), small.length)
    const entries = util.readZip(good)
    t.eq(entries[0].read().toString('utf8'), small.toString('utf8'), '正常 ZIP 条目仍可读取')

    const tiny = zlib.deflateRawSync(Buffer.alloc(1024))
    const oversized = buildSingleZip('bomb.bin', tiny, limits.maxZipEntryBytes + 1)
    t.throws(() => util.readZip(oversized), /解压大小超过上限/, 'ZIP 声明解压大小超过上限 → 拒绝（无需真的分配巨量输出）')

    const bigText = Buffer.alloc(2 * 1024 * 1024, 0x61)
    const highRatio = buildSingleZip('ratio.txt', zlib.deflateRawSync(bigText), bigText.length)
    t.throws(() => util.readZip(highRatio), /压缩比超过上限/, 'ZIP 高压缩比条目 → 拒绝')

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-d54-'))
    try {
      const bombRaw = Buffer.alloc(limits.maxZstdOutputBytes + 1024, 0x61)
      const zstdFile = path.join(tmp, 'bomb.zstd')
      fs.writeFileSync(zstdFile, zlib.zstdCompressSync(bombRaw))
      t.throws(() => util.readTextAuto(zstdFile), /zstd 解压输出超过上限/, 'zstd 高膨胀输入 → 拒绝（输出上限）')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }

    const adapters = await load('src/infrastructure/extraction/adapters.mjs')
    let fetched = 0
    const fakeFetch = async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers({ 'content-type': 'application/json', 'content-length': String(33 * 1024 * 1024) }),
      body: new ReadableStream({
        pull(controller) {
          if (fetched >= 33) controller.close()
          else { fetched += 1; controller.enqueue(new Uint8Array(1024 * 1024)) }
        },
      }),
    })
    let shareError = null
    try { await adapters.ingestShare('https://chat.deepseek.com/share/abc', { fetchImpl: fakeFetch }) } catch (error) { shareError = error }
    t.ok(shareError && /超过上限/.test(String(shareError.message)), '分享接口响应体超限 → 拒绝')
    t.ok(fetched <= 33, '分享响应读取会在超限后中止，不无限读取')
  },
}
