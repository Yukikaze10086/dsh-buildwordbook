// 软删（wb_delete）：进 `回收站/{组}/`（旧工作区是 `草稿/.已删/{组}/`，由布局模块认），可恢复。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-remove
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

import { resolveOrThrow } from './resolve.mjs'
import { displayId } from './identity.mjs'

import { wbError, CODES, warn, nowIso } from '../../kernel/index.mjs'
import { pushReasonWarning, normalizeCategoryId, assertInside } from '../../domain/entries/index.mjs'
import { claimTicket, releaseTicket } from '../tickets/index.mjs'
import { relPath } from '../workspace/index.mjs'
import { withCanonTx } from './write.mjs'
function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function daoPortOf(context) {
  const port = context?.ports?.db ?? null
  if (!port?.dao) throw new Error('缺少数据库端口（context.ports.db.dao）。')
  return port
}


export function deleteEntry(context, { sid = null, name = null, category = null, subPath = null, baseRev = null, hard = false, force = false, reason, actor = {}, ticketId = null } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '删除必须带 reason。', { hint: '例如「这条与东境重复，合并后删掉」。' })
  const db = context.db
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '删除需要库：请以读写模式打开工作区。')
  const groupId = context.groupId

  const row = resolveOrThrow(context, { sid, name, category, subPath })
  if (row.parent_sid) throw wbError(CODES.INVALID_CONTENT, '这是子条目：删子条目请直接改父条目的正文（去掉那一段），或在父条目上操作。')

  const currentRev = Number(row.current_rev ?? 0)
  if (Number(baseRev) !== currentRev) {
    throw wbError(CODES.REV_CONFLICT, `baseRev 与当前 rev 不符：你给 ${baseRev ?? '(未给)'}，现在是 ${currentRev}。`, {
      hint: '先 wb_read 拿最新 rev；删除也要防止覆盖别人的改动。',
      data: { currentRev, sid: row.sid },
    })
  }

  const children = daoPortOf(context).dao.listChildren(db, row.sid)
  if (children.length > 0 && !hard && !force) {
    throw wbError(CODES.HAS_CHILDREN, `「${row.name}」还有 ${children.length} 个子条目。`, {
      hint: '删除会连带软删整棵子树；确认要这样就用 force:true 重来。',
      data: { children: children.length, childNames: children.slice(0, 10).map((c) => c.name) },
    })
  }

  const abs = assertInside(context.paths.docs, row.file, filePortOf(context))

  const ticketSession = String(actor?.sessionId ?? context.sessionId ?? 'default')
  const delTicket = claimTicket({ context, fileRel: row.file, sessionId: ticketSession, targetName: row.name, ticketId })
  if (!delTicket.granted && delTicket.code === 'TICKET_EXPIRED') {
    throw wbError(CODES.TICKET_EXPIRED, `「${row.name}」的工作票 ${ticketId} 已过期，不能继续删除。`, { hint: '重新用 wb_ticket{action:"claim"} 领票并核对最新内容后再操作。', data: { file: row.file, ticketId } })
  }
  if (!delTicket.granted && delTicket.code === 'BASELINE_STALE') {
    throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续删除（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: row.file, ticketId, claimedManifestDigest: delTicket.claimedManifestDigest ?? null, manifestDigest: delTicket.manifestDigest ?? null } })
  }
  if (!delTicket.granted && delTicket.code === 'TICKET_MISMATCH') {
    throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, { hint: '确认 ticketId 是这份文件、这个会话刚领到的票。', data: { file: row.file, ticketId } })
  }
  if (!delTicket.granted) {
    throw wbError(CODES.TICKET_HELD, `「${row.name}」正在被另一个 agent 写入（${delTicket.holder?.sessionId ?? '未知会话'}）。`, {
      hint: `你已进入排队，第 ${delTicket.queuePosition} 位。删除也要等这张票；先去处理别的文件。`,
      data: { ticket: { file: row.file, queuePosition: delTicket.queuePosition, holder: delTicket.holder } },
    })
  }
  const trashDir = String(context.group?.dir ?? '').trim() ? filePortOf(context).join(context.paths.trash, context.group.dir) : context.paths.trash
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  let movedTo = null
  let movedTargetAbs = null
  let committed = false
  try {
    const result = withCanonTx(context, () => {
      if (filePortOf(context).exists(abs)) {
        filePortOf(context).mkdirp(trashDir)
        const target = filePortOf(context).join(trashDir, `${stamp}-${filePortOf(context).basename(abs)}`)
        if (hard) {
          filePortOf(context).unlink(abs)
          movedTo = null
        } else {
          filePortOf(context).rename(abs, target)
          movedTargetAbs = target
          movedTo = relPath(context, target)
        }
      }

      const at = nowIso()
      const txResult = daoPortOf(context).withWriteTx(db, () => {
        if (hard) {
          daoPortOf(context).dao.hardDeleteEntry(db, row.sid)
        } else {
          daoPortOf(context).dao.softDeleteEntry(db, row.sid, at)
        }
        const revision = daoPortOf(context).appendRevision(db, {
          action: 'delete',
          sid: row.sid,
          entry_key: row.entry_key,
          group_id: groupId,
          field: hard ? 'hard' : 'deleted_at',
          before: row.file,
          after: hard ? '(硬删)' : movedTo,
          reason,
          actor: actor.actor ?? 'agent',
          session_id: actor.sessionId ?? null,
          at,
        })
        return { rev: Number(revision.rev ?? currentRev + 1) }
      })
      return { rev: txResult.rev, movedTo }
    })
    committed = true
    const warnings = []
    pushReasonWarning(warnings, reason)
    if (children.length > 0 && (hard || force)) {
      warnings.push(warn('CASCADE_DELETED', `连带软删了 ${children.length} 个子条目。`))
    }
    return { sid: row.sid, displayId: displayId(row), rev: result.rev, movedTo: result.movedTo, hard, warnings }
  } catch (error) {
    if (movedTargetAbs) {
      try { if (filePortOf(context).exists(movedTargetAbs)) filePortOf(context).unlinkSync(movedTargetAbs) } catch { /* 清理回收站副本失败不覆盖原始错误 */ }
    }
    throw error
  } finally {
    releaseTicket({ context, fileRel: row.file, sessionId: ticketSession, committed, targetName: row.name, reason })
  }
}

export function restoreEntry(context, { sid = null, name = null, category = null, subPath = null, trashFile = null, reason, actor = {}, ticketId = null } = {}) {
  if (!String(reason ?? '').trim()) throw wbError(CODES.INVALID_CONTENT, '恢复也必须带 reason。', { hint: '例如「误删，按台账 rev 7 恢复」。' })
  const db = context.db
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '恢复需要库：请以读写模式打开工作区。')
  const groupId = context.groupId

  const categoryId = normalizeCategoryId(category)
  if (category && !categoryId) {
    throw wbError(CODES.INVALID_CONTENT, `分类不合法：${category}`, {
      hint: '合法分类 id 或中文名：world/世界观、geography/世界地理、species/种族与生命、organization/组织与势力、artifact/器物与技术、history/历史与事件、other/其他。',
    })
  }
  const sectionPath = (subPath ?? []).filter(Boolean).join('｜')

  let row = null
  if (sid) row = daoPortOf(context).dao.getEntryBySid(db, sid)
  if (!row && name) {
    const rows = daoPortOf(context).dao.listEntries(db, { groupId, includeDeleted: true })
    row =
      rows.find(
        (item) =>
          item.deleted_at &&
          item.name === String(name).trim() &&
          (!categoryId || item.category_id === categoryId) &&
          (!sectionPath || item.section_path === sectionPath),
      ) ?? null
  }
  if (!row) {
    const deleted = daoPortOf(context).dao.listEntries(db, { groupId, includeDeleted: true }).filter((item) => item.deleted_at)
    throw wbError(CODES.NOT_FOUND, `回收站里没有这条：${sid ?? name ?? '(未指定)'}`, {
      hint: '用 wb_delete 删过的条目才在回收站；硬删(id)不可恢复。',
      data: { candidates: deleted.slice(0, 20).map((item) => ({ sid: item.sid, name: item.name, deletedAt: item.deleted_at })) },
    })
  }
  if (row.group_id !== groupId) {
    throw wbError(CODES.GROUP_FORBIDDEN, `「${row.name}」属于组 ${row.group_id}，当前组是 ${groupId}。`, { hint: '恢复要在它所属的组里做。' })
  }
  if (!row.deleted_at) {
    throw wbError(CODES.INVALID_CONTENT, `「${row.name}」没被删过，不需要恢复。`, { hint: '它现在就在设定条目里。' })
  }

  const abs = assertInside(context.paths.docs, row.file, filePortOf(context))
  if (filePortOf(context).exists(abs)) {
    throw wbError(CODES.INVALID_CONTENT, `目标位置已经有文件：${row.file}`, {
      hint: '不覆盖别人的文件。要么先挪开它，要么用 wb_read 看现在的正文再决定。',
    })
  }

  const trashDir = String(context.group?.dir ?? '').trim() ? filePortOf(context).join(context.paths.trash, context.group.dir) : context.paths.trash
  const baseName = filePortOf(context).basename(row.file)
  const pool = []
  if (trashFile) {

    for (const root of [context.paths.trash, context.dirs.tempDocs]) {
      try {
        pool.push(assertInside(root, trashFile, filePortOf(context)))
      } catch {

      }
    }
  }
  if (filePortOf(context).exists(trashDir)) {
    for (const entry of filePortOf(context).listNames(trashDir)) {
      if (entry === baseName || entry.endsWith(`-${baseName}`)) pool.push(filePortOf(context).join(trashDir, entry))
    }
  }
  const found = pool.filter((file) => filePortOf(context).exists(file)).sort().pop() ?? null
  if (!found) {
    throw wbError(CODES.NOT_FOUND, `回收站里找不到「${row.name}」的文件。`, {
      hint: `去 ${trashDir} 看一眼：可能被手工清理过，那就只能按台账重建。`,
    })
  }
  const restoreSession = String(actor?.sessionId ?? context.sessionId ?? 'default')
  const restoreTicket = claimTicket({ context, fileRel: row.file, sessionId: restoreSession, targetName: row.name, ticketId })
  if (!restoreTicket.granted && restoreTicket.code === 'TICKET_EXPIRED') {
    throw wbError(CODES.TICKET_EXPIRED, `「${row.name}」的工作票 ${ticketId} 已过期，不能继续恢复。`, { hint: '重新用 wb_ticket{action:"claim"} 领票后再恢复。', data: { file: row.file, ticketId } })
  }
  if (!restoreTicket.granted && restoreTicket.code === 'TICKET_MISMATCH') {
    throw wbError(CODES.TICKET_MISMATCH, `工作票 ${ticketId} 与当前文件/会话不匹配。`, { hint: '确认 ticketId 是这份文件、这个会话刚领到的票。', data: { file: row.file, ticketId } })
  }
  if (!restoreTicket.granted && restoreTicket.code === 'BASELINE_STALE') {
    throw wbError(CODES.BASELINE_STALE, `来源清单在领票后发生变化，不能继续恢复（${ticketId}）。`, { hint: '重新读最新来源清单并重新领票。', data: { file: row.file, ticketId, claimedManifestDigest: restoreTicket.claimedManifestDigest ?? null, manifestDigest: restoreTicket.manifestDigest ?? null } })
  }
  if (!restoreTicket.granted) {
    throw wbError(CODES.TICKET_HELD, `「${row.name}」正在被另一个 agent 写入（${restoreTicket.holder?.sessionId ?? '未知会话'}）。`, {
      hint: `你已进入排队，第 ${restoreTicket.queuePosition} 位。恢复也要等这张票。`,
      data: { ticket: { file: row.file, queuePosition: restoreTicket.queuePosition, holder: restoreTicket.holder } },
    })
  }
  let restoreCommitted = false
  try {
    filePortOf(context).mkdirp(filePortOf(context).dirname(abs))
    filePortOf(context).rename(found, abs)

    const at = nowIso()
  const currentRev = Number(row.current_rev ?? 0)
    const result = daoPortOf(context).withWriteTx(db, () => {
      daoPortOf(context).dao.updateEntry(db, row.sid, { deleted_at: null, current_rev: currentRev + 1, updated_at: at })
      const revision = daoPortOf(context).appendRevision(db, {
        action: 'restore',
        sid: row.sid,
        entry_key: row.entry_key,
        group_id: groupId,
        field: 'deleted_at',
        before: relPath(context, found),
        after: row.file,
        reason,
        actor: actor.actor ?? 'agent',
        session_id: actor.sessionId ?? null,
        at,
      })
      return { rev: Number(revision.rev ?? currentRev + 1) }
    })
    restoreCommitted = true
    return {
      sid: row.sid,
      displayId: displayId(row),
      rev: result.rev,
      restoredFrom: relPath(context, found),
      file: row.file,
      relationsRestored: 0,
      warnings: [warn('RELATIONS_LOST', '软删时关系边已被清空，恢复后需要重新建边。')],
    }
  } finally {
    releaseTicket({ context, fileRel: row.file, sessionId: restoreSession, committed: restoreCommitted, targetName: row.name, reason })
  }
}
