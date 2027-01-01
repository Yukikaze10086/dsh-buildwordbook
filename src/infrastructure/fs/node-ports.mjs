// Node 文件适配器：application 通过 context.ports.fs 使用，禁止直接 import node:fs。
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { safeControlFile } from './control-plane.mjs'
import { acquireLock, withWriteLease } from './lock.mjs'
import { readTextAuto } from './util.mjs'
export const nodeHashPort = {
  randomHex(bytes = 9) { return crypto.randomBytes(bytes).toString('hex') },
  randomInt(min, max) { return crypto.randomInt(min, max) },
  sha256(value) { return crypto.createHash('sha256').update(value).digest('hex') },
  sha1(value) { return crypto.createHash('sha1').update(value).digest('hex') },
  randomUUID() { return crypto.randomUUID() },
}

export const nodeFilePort = {
  sep: path.sep,
  posix: { join: path.posix.join, dirname: path.posix.dirname, basename: path.posix.basename, extname: path.posix.extname, normalize: path.posix.normalize, relative: path.posix.relative },
  join(...parts) { return path.join(...parts) },
  resolve(...parts) { return path.resolve(...parts) },
  isAbsolute(target) { return path.isAbsolute(target) },
  extname(target) { return path.extname(target) },
  exists(target) { return fs.existsSync(target) },
  existsSync(target) { return fs.existsSync(target) },
  readdirSync(dir) { return fs.readdirSync(dir, { withFileTypes: true }) },
  homedir() { return os.homedir() },
  mkdirp(dir) { fs.mkdirSync(dir, { recursive: true }) },
  writeText(target, text) { fs.writeFileSync(target, text, 'utf8') },
  appendFileSync(target, data, options) { fs.appendFileSync(target, data, options ?? 'utf8') },
  unlink(target) { fs.unlinkSync(target) },
  rename(from, to) { fs.renameSync(from, to) },
  dirname(target) { return path.dirname(target) },
  parse(target) { return path.parse(target) },
  listNames(dir) { return fs.readdirSync(dir) },
  readdir(target) { return fs.readdirSync(target, { withFileTypes: true }) },
  statMtime(target) { return fs.statSync(target).mtimeMs },
  stat(target) { const s = fs.statSync(target); return { mtimeMs: s.mtimeMs, size: s.size } },
  basename(target, ext) { return path.basename(target, ext) },
  posixBasename(target) { return path.posix.basename(target) },
  relative(from, to) { return path.relative(from, to) },
  readText(target) { return fs.readFileSync(target, 'utf8') },
  readTextAuto(target) { return readTextAuto(target) },
  readFileSync(target, options) { return fs.readFileSync(target, options) },
  mkdirSync(dir, options) { return fs.mkdirSync(dir, options) },
  writeFileSync(target, data, options) { return fs.writeFileSync(target, data, options) },
  unlinkSync(target) { return fs.unlinkSync(target) },
  rmSync(target, options) { return fs.rmSync(target, options) },
  copyFileSync(from, to) { return fs.copyFileSync(from, to) },
  statSync(target) { return fs.statSync(target) },
  realpathSync(target) { return fs.realpathSync(target) },
  renameSync(from, to) { return fs.renameSync(from, to) },
  openSync(target, flags) { return fs.openSync(target, flags) },
  fsyncSync(fd) { return fs.fsyncSync(fd) },
  closeSync(fd) { return fs.closeSync(fd) },
  readSync(fd, buffer, offset, length, position) { return fs.readSync(fd, buffer, offset, length, position) },
  safeControlFile(context, name) { return safeControlFile(context, name) },
  acquireLock(options) { return acquireLock(options) },
  withWriteLease(lockFile, fn) { return withWriteLease(lockFile, fn) },
  writeJsonAtomic(target, data) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, target)
  },
}
