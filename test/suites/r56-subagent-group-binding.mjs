// r56：子代理分组绑定继承（DSH header.parentSession → worldbook 组绑定）。
//
// 验收：
//   · 子代理没有自己的 bindings.json 条目时，继承父会话绑定的组；
//   · 继承结果落盘，嵌套子代理可继续从直属父会话继承；
//   · 无父会话且未绑定的普通会话仍 GROUP_REQUIRED（不改变面板人工绑定的语义）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'

const ROOT = new URL('../../', import.meta.url)
const load = (rel) => import(new URL(rel, ROOT).href)

const { createGroup } = await load('src/application/workspace/index.mjs')
const { bindSession, withSubject } = await load('src/application/workspace/index.mjs')
const { openStoreCached, closeAllStores } = await load('src/infrastructure/sqlite/index.mjs')
const dao = await load('src/infrastructure/sqlite/index.mjs')

export const suite = {
  name: 'r56/子代理分组绑定继承（host child group binding）',
  layer: 'tools',
  kind: 'new',
  batch: 'R56',
  async run(t) {
    const ws = await makeWorkspace({ name: 'child-group-binding' })
    try {
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const group = (await plugin.call('wb_groups', { action: 'create', name: '实验组' }, at)).data.created
      t.eq(group.gid, '01', '建好 01 实验组')
      const groupDb = openStoreCached({ file: path.join(ws.cwd, '大肥鱼工作室', group.dir, '设定.db') })
      const db = openStoreCached({ file: ws.paths.store })
      bindSession(ws.dataDir, ws.sessionId, group.gid)

      const childId = 'session-child'
      const grandchildId = 'session-grandchild'
      const childWrite = await plugin.call('wb_write', {
        action: 'create',
        target: { category: 'world', name: '世界泡' },
        markdown: docText({ title: '世界泡', sources: [] }),
        reason: '子代理继承父组写入',
      }, { cwd: ws.cwd, sessionId: childId, parentSession: ws.sessionId })
      t.eq(childWrite.ok, true, '未绑定子代理通过 parentSession 继承并写入 01 组')
      t.eq(dao.countEntries(groupDb, { groupId: group.gid }), 1, '条目进入父会话绑定的 01 组')
      t.eq(dao.countEntries(db, { groupId: '00' }), 0, '00 组没有被子代理污染')
      t.eq(withSubject({ sessionId: childId, dataDir: ws.dataDir, cwd: ws.cwd }).boundGid, group.gid, '继承绑定已落盘到子会话')

      const grandchildWrite = await plugin.call('wb_write', {
        action: 'create',
        target: { category: 'species', name: '天使' },
        markdown: docText({ title: '天使', sources: [] }),
        reason: '嵌套子代理继承上级子会话组',
      }, { cwd: ws.cwd, sessionId: grandchildId, parentSession: childId })
      t.eq(grandchildWrite.ok, true, '嵌套子代理可沿已落盘绑定继续继承')
      t.eq(dao.countEntries(groupDb, { groupId: group.gid }), 2, '嵌套子代理也写入 01 组')

      const orphan = await plugin.call('wb_write', {
        action: 'create',
        target: { category: 'species', name: '无组条目' },
        markdown: docText({ title: '无组条目', sources: [] }),
        reason: '未绑定且无父会话应被拒',
      }, { cwd: ws.cwd, sessionId: 'session-orphan' })
      t.eq(orphan.ok, false, '无父会话且未绑定的会话仍不能写')
      t.eq(orphan.code, 'GROUP_REQUIRED', '返回 GROUP_REQUIRED（不偷偷选组）')

      // 父会话改绑后，已经落盘的子会话绑定不随父漂移；新子会话按新父组继承。
      const secondGroup = (await plugin.call('wb_groups', { action: 'create', name: '第二实验组' }, at)).data.created
      bindSession(ws.dataDir, ws.sessionId, secondGroup.gid)
      t.eq(withSubject({ sessionId: childId, dataDir: ws.dataDir, cwd: ws.cwd }).boundGid, group.gid, '已落盘的子会话绑定保持稳定')
      const child2 = await plugin.call('wb_status', {}, { cwd: ws.cwd, sessionId: 'session-child-2', parentSession: ws.sessionId })
      t.eq(child2.ok, true, '父会话改绑后新子会话可读')
      t.eq(child2.data.group, secondGroup.gid, '新子会话继承改绑后的父组')
      t.ok(fs.existsSync(path.join(ws.cwd, '大肥鱼工作室', group.dir)), '01 组目录仍在')
    } finally {
      closeAllStores()
      ws.cleanup()
    }
  },
}
