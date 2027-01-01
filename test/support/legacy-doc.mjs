// 生成最小 Word 97-2003 二进制 .doc（CFB + FIB + Piece Table），供旧版格式回归使用。
// 只构造正文可抽取所需的最小结构，不依赖 Office/外部文件。
export function makeLegacyDocBuffer(text = '旧版规则书正文。') {
  const body = Buffer.from(String(text), 'utf16le')
  const sector = 512
  const word = Buffer.alloc(4096)
  const table = Buffer.alloc(4096)
  word.writeUInt16LE(0xa5ec, 0)
  word.writeUInt16LE(0x00c1, 2)
  word.writeUInt16LE(0x0409, 6)
  word.writeUInt16LE(0, 0x0a)
  let pos = 0x20
  word.writeUInt16LE(14, pos)
  pos += 2 + 14 * 2
  word.writeUInt16LE(22, pos)
  pos += 2
  const rgLwAt = pos
  word.writeUInt32LE(body.length / 2, rgLwAt + 3 * 4)
  pos += 22 * 4
  word.writeUInt16LE(164, pos)
  pos += 2
  const clxPairAt = pos + 33 * 8
  word.writeUInt32LE(0, clxPairAt)
  word.writeUInt32LE(21, clxPairAt + 4)
  body.copy(word, 2048)
  table[0] = 2
  table.writeUInt32LE(16, 1)
  table.writeUInt32LE(0, 5)
  table.writeUInt32LE(body.length / 2, 9)
  table.writeUInt32LE(2048, 15)

  const dataSectors = [
    ...Array.from({ length: 8 }, (_, i) => i),
    ...Array.from({ length: 8 }, (_, i) => i + 8),
  ]
  const dirSector = 16
  const fatSector = 17
  const buf = Buffer.alloc(sector + 18 * sector, 0)
  buf.writeUInt32LE(0xe011cfd0, 0)
  buf.writeUInt32LE(0xe11ab1a1, 4)
  buf.writeUInt16LE(0x003e, 0x18)
  buf.writeUInt16LE(0x0003, 0x1a)
  buf.writeUInt16LE(0xfffe, 0x1c)
  buf.writeUInt16LE(9, 0x1e)
  buf.writeUInt16LE(6, 0x20)
  buf.writeUInt32LE(0, 0x28)
  buf.writeUInt32LE(1, 0x2c)
  buf.writeUInt32LE(dirSector, 0x30)
  buf.writeUInt32LE(0, 0x34)
  buf.writeUInt32LE(4096, 0x38)
  buf.writeUInt32LE(0xfffffffe, 0x3c)
  buf.writeUInt32LE(0, 0x40)
  buf.writeUInt32LE(0xfffffffe, 0x44)
  buf.writeUInt32LE(0, 0x48)
  for (let i = 0; i < 109; i += 1) buf.writeUInt32LE(0xffffffff, 0x4c + i * 4)
  buf.writeUInt32LE(fatSector, 0x4c)
  word.copy(buf, (0 + 1) * sector)
  table.copy(buf, (8 + 1) * sector)

  const dirAt = (dirSector + 1) * sector
  const writeEntry = (index, name, type, start, size) => {
    const off = dirAt + index * 128
    const nameBytes = Buffer.from(`${name}\0`, 'utf16le')
    nameBytes.copy(buf, off)
    buf.writeUInt16LE(nameBytes.length, off + 64)
    buf[off + 66] = type
    buf.writeUInt32LE(start, off + 116)
    buf.writeBigUInt64LE(BigInt(size), off + 120)
  }
  writeEntry(0, 'Root Entry', 5, 0xfffffffe, 0)
  writeEntry(1, 'WordDocument', 2, 0, 4096)
  writeEntry(2, '0Table', 2, 8, 4096)

  const fatAt = (fatSector + 1) * sector
  for (let i = 0; i < 18; i += 1) buf.writeUInt32LE(0xffffffff, fatAt + i * 4)
  for (let i = 0; i < 8; i += 1) buf.writeUInt32LE(i === 7 ? 0xfffffffe : i + 1, fatAt + i * 4)
  for (let i = 8; i < 16; i += 1) buf.writeUInt32LE(i === 15 ? 0xfffffffe : i + 1, fatAt + i * 4)
  buf.writeUInt32LE(0xfffffffe, fatAt + dirSector * 4)
  buf.writeUInt32LE(0xfffffffd, fatAt + fatSector * 4)
  return buf
}
