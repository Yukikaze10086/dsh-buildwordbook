// 增强页（enhancement pages）草稿存储。
//
// 边界：
//   · 基座 canon 在 设定/ 与 设定.db；这里只写 <组>/增强页/_draft/<page_id>/page.json；
//   · page draft 由 enhancement-page-builder 产出，curator 负责最终校验/提升；
//   · page entry 必须通过 base_refs 引用基座，不复制/不改写基座；
//   · 当前只落 page draft 存储与 builder 接入，page finalize/HTML 拼装留后续阶段。

import { wbError, CODES } from '../../kernel/index.mjs'
import { checkSource, sourceText } from '../sources/index.mjs'
import { PAGE_PROFILES, PAGE_RUNTIME_KINDS, PLAYER_VISIBILITIES } from '../../kernel/contracts/index.mjs'
import { filterPageRuntimeForView } from '../../domain/pages/index.mjs'

function filePortOf(context) {
  const port = context?.ports?.fs
  if (!port) throw new Error('缺少文件端口（context.ports.fs）。')
  return port
}
function hashPortOf(context) {
  const port = context?.ports?.hash
  if (!port) throw new Error('缺少哈希端口（context.ports.hash）。')
  return port
}
export { PAGE_PROFILES, PAGE_RUNTIME_KINDS, PLAYER_VISIBILITIES, filterPageRuntimeForView }

export const ENHANCEMENT_DIR_NAME = '增强页'
export const ENHANCEMENT_DRAFT_DIR_NAME = '_draft'
export const PAGE_DRAFT_FILE = 'page.json'

export const PAGE_PROFILE_DEFS = Object.freeze({
  trpg_module: Object.freeze({
    skill: 'trpg-module-editing',
    roles: ['background', 'objective', 'npc', 'encounter', 'clue', 'gm_secret', 'branch', 'ending', 'item', 'location', 'note'],
    visibility: ['player_visible', 'gm_only', 'gm_truth', 'player_handout'],
  }),
  trpg_rulebook: Object.freeze({
    skill: 'trpg-rulebook-editing',
    roles: ['rule', 'species', 'faction', 'location', 'item', 'history', 'note'],
    visibility: ['player_visible', 'gm_only'],
  }),
  game_setting: Object.freeze({
    skill: 'game-setting-editing',
    roles: ['mechanic', 'level', 'quest', 'system', 'balance', 'platform_note', 'design_reference', 'note'],
    visibility: ['player_visible', 'internal_design', 'liveops_hidden'],
  }),
  novel_setting: Object.freeze({
    skill: 'novel-character-editing',
    roles: ['character_profile', 'arc', 'relationship', 'plotline', 'secret', 'narrative_constraint', 'note'],
    visibility: ['reader_visible', 'author_private'],
  }),
})

const PROFILE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** 自定义 profile 放在 <组>/增强页/_profiles.json；不覆盖内置四类。 */
export function pageProfileDefs(context = null) {
  const custom = {}
  try {
    const port = filePortOf(context)
    const studioRoot = context?.dirs?.studioRoot
      ?? context?.dirs?.studio
      ?? (context?.paths?.studio ? port.join(context.paths.studio, context?.group?.dir ?? '') : null)
    const file = studioRoot ? port.join(studioRoot, '增强页', '_profiles.json') : null
    if (file && port.exists(file)) {
      const parsed = JSON.parse(port.readText(file))
      for (const [id, raw] of Object.entries(parsed?.profiles ?? {})) {
        if (!PROFILE_ID.test(id) || PAGE_PROFILE_DEFS[id]) continue
        const roles = Array.isArray(raw?.roles) ? raw.roles.filter((item) => typeof item === 'string' && item.trim()) : []
        const visibility = Array.isArray(raw?.visibility) ? raw.visibility.filter((item) => typeof item === 'string' && item.trim()) : []
        if (roles.length === 0 || visibility.length === 0) continue
        custom[id] = {
          skill: typeof raw?.skill === 'string' && raw.skill.trim() ? raw.skill.trim() : null,
          roles,
          visibility,
          custom: true,
          label: typeof raw?.label === 'string' ? raw.label : id,
        }
      }
    }
  } catch {
    /* 损坏的 _profiles.json 不阻断内置 profile */
  }
  return { ...PAGE_PROFILE_DEFS, ...custom }
}

export function pageProfileDef(context, profile) {
  return pageProfileDefs(context)[String(profile ?? '')] ?? null
}

export function profileSkillFor(profile, context = null) {
  return pageProfileDef(context, profile)?.skill ?? null
}

export function assertPageId(raw) {
  const id = String(raw ?? '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
    throw wbError(CODES.INVALID_NAME, `增强页 page_id 不合法：${raw ?? '(空)'}`, {
      hint: 'page_id 只能是字母/数字开头，后接字母、数字、点、下划线或连字符；例如 trpg-m1。',
    })
  }
  return id
}

export function assertPageProfile(raw, context = null) {
  const profile = String(raw ?? '').trim()
  const defs = pageProfileDefs(context)
  if (!defs[profile]) {
    throw wbError(CODES.INVALID_CONTENT, `未知增强页 profile：${raw ?? '(空)'}`, {
      hint: `当前可用 profile：${Object.keys(defs).join(' / ')}`,
    })
  }
  return profile
}

function studioRootOf(context) {
  const root = context?.dirs?.studioRoot
    ?? (context?.dirs?.studio ? context.dirs.studio : null)
    ?? (context?.paths?.studio ? filePortOf(context).join(context.paths.studio, context?.group?.dir ?? '') : null)
  if (!root) throw wbError(CODES.INTERNAL_ERROR, '无法定位增强页存储根目录（缺少组工作区）。')
  return root
}

export function enhancementRootOf(context) {
  return filePortOf(context).join(studioRootOf(context), ENHANCEMENT_DIR_NAME)
}

export function pageDraftPaths(context, pageId) {
  const id = assertPageId(pageId)
  const root = filePortOf(context).join(enhancementRootOf(context), ENHANCEMENT_DRAFT_DIR_NAME, id)
  const file = filePortOf(context).join(root, PAGE_DRAFT_FILE)
  const rel = (abs) => filePortOf(context).relative(context.cwd, abs).replace(/\\/g, '/')
  return { pageId: id, dir: root, file, relDir: rel(root), relFile: rel(file) }
}

/** 基座快照：用于 page 的 base_rev 对齐；基座条目变更后旧快照会 stale。 */
export function baseSnapshotDigest(context) {
  const db = context?.db
  if (!db) return null
  const rows = db.prepare(
    "SELECT sid, current_rev, COALESCE(hash, '') AS hash FROM entries WHERE group_id = ? AND deleted_at IS NULL ORDER BY sid",
  ).all(String(context.groupId ?? '00'))
  const normalized = rows.map((row) => `${row.sid}:${row.current_rev}:${row.hash}`).join('\n')
  return `sha256:${hashPortOf(context).sha256(normalized)}`
}

/**
 * 为一次 builder 运行准备 page draft。已有 draft 不覆盖；返回现有内容。
 * curator 可以读取该文件，builder 通过 wb_page_draft_write 补充 entries。
 */
export function ensurePageDraft(context, { pageId, profile = null, baseRev = null, templateKey = null, runId = null, now = null } = {}) {
  const paths = pageDraftPaths(context, pageId)
  const profileId = profile ? assertPageProfile(profile, context) : null
  if (filePortOf(context).exists(paths.file)) {
    try {
      const existing = JSON.parse(filePortOf(context).readText(paths.file))
      return { ...paths, data: existing, created: false }
    } catch {
      throw wbError(CODES.INVALID_CONTENT, `page draft 已存在但无法解析：${paths.relFile}`, {
        hint: '先修复/移走已有的 page.json，再启动 builder；不会覆盖损坏的草稿。',
      })
    }
  }
  const at = now ?? new Date().toISOString()
  const baseSnapshot = baseSnapshotDigest(context)
  const data = {
    version: 1,
    status: 'draft',
    page_id: paths.pageId,
    profile: profileId,
    base_rev: baseRev ?? null,
    template_key: templateKey ?? null,
    base_snapshot_digest: baseSnapshot,
    builder_run_id: runId ?? null,
    entries: [],
    unresolved: [],
    created_at: at,
    updated_at: at,
  }
  filePortOf(context).writeJsonAtomic(paths.file, data)
  return { ...paths, data, created: true }
}

export function readPageDraft(context, pageId) {
  const paths = pageDraftPaths(context, pageId)
  if (!filePortOf(context).exists(paths.file)) return { ...paths, exists: false, data: null }
  return { ...paths, exists: true, data: JSON.parse(filePortOf(context).readText(paths.file)) }
}

function normalizeBaseRef(ref) {
  const raw = String(ref ?? '').trim()
  if (!raw) return ''
  return raw.startsWith('sid:') ? raw.slice(4) : raw
}

/**
 * 确定性 page 合同校验（语义质量不在这里声称）。
 * 只检查：page/profile schema、entry id、entry_role、visibility、base_refs 存在、base 快照未漂移。
 */
export function validatePageDraft(context, pageId, { forFinalize = false } = {}) {
  const errors = []
  const warnings = []
  let read
  try {
    read = readPageDraft(context, pageId)
  } catch (error) {
    return { ok: false, errors: [String(error?.message ?? error)], warnings, data: null }
  }
  if (!read.exists) return { ok: false, errors: [`page draft 不存在：${read.relFile}`], warnings, data: null }
  return validatePageData(context, read.pageId, read.data, { forFinalize })
}

/** 对一份已载入的 page 数据做确定性合同校验（draft 与 final 共用）。 */
export function validatePageData(context, pageId, rawData, { forFinalize = false } = {}) {
  const errors = []
  const warnings = []
  const read = { pageId: assertPageId(pageId) }
  const data = rawData ?? {}
  if (String(data.page_id ?? '') !== read.pageId) errors.push(`page_id 不匹配：${data.page_id ?? '(空)'} != ${read.pageId}`)
  const profile = String(data.profile ?? '')
  const def = pageProfileDef(context, profile)
  if (!def) errors.push(`未知/缺失 profile：${profile || '(空)'}`)
  const currentBase = baseSnapshotDigest(context)
  if (forFinalize && data.base_snapshot_digest && currentBase && data.base_snapshot_digest !== currentBase) {
    errors.push(`BASE_REV_STALE：基座在草稿创建后已变化（${data.base_snapshot_digest} != ${currentBase}）；请重新构建/复核 page`)
  }
  const entries = Array.isArray(data.entries) ? data.entries : []
  const ids = new Set()
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] ?? {}
    const label = `entries[${i}]`
    const id = String(entry.id ?? '').trim()
    if (!id) errors.push(`${label} 缺少 id`)
    else if (ids.has(id)) errors.push(`${label} id 重复：${id}`)
    else ids.add(id)
    if (!String(entry.title ?? '').trim()) errors.push(`${label} 缺少 title`)
    if (!String(entry.content ?? '').trim()) errors.push(`${label} 缺少 content`)
    if (def) {
      if (!def.roles.includes(entry.entry_role)) errors.push(`${label} entry_role 不在 ${profile} 允许范围：${entry.entry_role ?? '(空)'}`)
      if (!def.visibility.includes(entry.visibility)) errors.push(`${label} visibility 不在 ${profile} 允许范围：${entry.visibility ?? '(空)'}`)
    }
    if (entry.base_refs !== undefined && !Array.isArray(entry.base_refs)) errors.push(`${label} base_refs 必须是数组`)
    for (const ref of Array.isArray(entry.base_refs) ? entry.base_refs : []) {
      const sid = normalizeBaseRef(ref)
      if (!sid) {
        errors.push(`${label} base_refs 有空引用`)
        continue
      }
      let found = null
      try {
        found = context.db?.prepare("SELECT sid, group_id FROM entries WHERE sid = ? AND deleted_at IS NULL").get(sid)
      } catch {
        found = null
      }
      if (!found) errors.push(`${label} base_ref 不存在或已删除：${ref}（BROKEN_BASE_REF）`)
      else if (String(found.group_id) !== String(context.groupId)) errors.push(`${label} base_ref 跨组：${ref}`)
    }
    if (entry.source_refs !== undefined && !Array.isArray(entry.source_refs)) errors.push(`${label} source_refs 必须是数组`)
    for (const ref of Array.isArray(entry.source_refs) ? entry.source_refs : []) {
      const source = typeof ref === 'string' ? { path: ref.split('#')[0].trim(), range: ref.split('#')[1] ?? null } : ref
      const sourcePath = String(source?.path ?? source?.source ?? source?.url ?? '').trim()
      if (!sourcePath) {
        errors.push(`${label} source_refs 有缺少 path 的引用`)
        continue
      }
      let listed = null
      try {
        listed = checkSource(context, { path: sourcePath })
      } catch (error) {
        errors.push(`${label} source_ref 无法检查：${sourcePath}（${String(error?.message ?? error)}）`)
        continue
      }
      if (!listed?.found) {
        errors.push(`${label} source_ref 不是已确认来源：${sourcePath}（SOURCE_NOT_CONFIRMED）`)
        continue
      }
      const range = source?.range ?? (source?.from != null || source?.to != null ? `${source.from ?? 1}-${source.to ?? source.from ?? 1}` : null)
      if (!range) {
        if (source && typeof source === 'object' && String(source.excerpt ?? '').trim()) {
          errors.push(`${label} source_ref 带 excerpt 但没有 from/to 或 range：${sourcePath}`)
        }
        continue
      }
      if (/^https?:\/\//i.test(sourcePath)) {
        errors.push(`${label} URL source_ref 不应带文件行区间：${sourcePath}#${range}`)
        continue
      }
      const match = /^(\d+)(?:-(\d+))?$/.exec(String(range).trim())
      if (!match) {
        errors.push(`${label} source_ref 行区间格式不合法：${sourcePath}#${range}`)
        continue
      }
      const from = Number(match[1])
      const to = Number(match[2] ?? match[1])
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
        errors.push(`${label} source_ref 行区间不合法：${sourcePath}#${range}`)
        continue
      }
      try {
        const resolved = sourceText(context, { path: sourcePath, from, to, maxChars: 60000 })
        if (to > resolved.totalLines) errors.push(`${label} source_ref 行区间越界：${sourcePath}#${from}-${to}（共 ${resolved.totalLines} 行）`)
        if (source && typeof source === 'object' && source.excerpt !== undefined) {
          const excerpt = String(source.excerpt ?? '')
          if (!excerpt.trim()) errors.push(`${label} source_ref.excerpt 不能为空`)
          else if (!resolved.text.includes(excerpt)) errors.push(`${label} source_ref.excerpt 未在区间内逐字出现：${sourcePath}#${from}-${to}`)
        }
      } catch (error) {
        errors.push(`${label} source_ref 无法读取：${sourcePath}（${String(error?.message ?? error)}）`)
      }
    }
  }
  if (!Array.isArray(data.entries)) warnings.push('page draft 的 entries 不是数组；按空数组处理')
  if (data.runtime !== undefined && data.runtime !== null) {
    if (typeof data.runtime !== 'object' || Array.isArray(data.runtime)) {
      errors.push('runtime 必须是对象')
    } else if (!PAGE_RUNTIME_KINDS.includes(data.runtime.kind)) {
      errors.push(`runtime.kind 不支持：${data.runtime.kind ?? '(空)'}`)
    } else if (profile !== 'trpg_module') {
      errors.push(`runtime ${data.runtime.kind} 只能用于 trpg_module 页面`)
    } else {
      const states = Array.isArray(data.runtime.states) ? data.runtime.states : []
      if (states.length === 0) errors.push('runtime.states 不能为空')
      const variables = data.runtime.variables ?? {}
      if (typeof variables !== 'object' || Array.isArray(variables)) {
        errors.push('runtime.variables 必须是对象')
      } else {
        for (const [name, value] of Object.entries(variables)) {
          if (Array.isArray(value)) {
            if (!value.every((item) => typeof item === 'string')) errors.push(`runtime.variables.${name} 数组只能包含字符串`)
          } else if (!['boolean', 'number', 'string'].includes(typeof value)) errors.push(`runtime.variables.${name} 只能是 boolean / number / string / string[]`)
        }
      }
      const varNames = variables && typeof variables === 'object' && !Array.isArray(variables) ? new Set(Object.keys(variables)) : new Set()
      const ids = new Set()
      for (const state of states) {
        const id = String(state?.id ?? '').trim()
        if (!id) errors.push('runtime.state 缺少 id')
        else if (ids.has(id)) errors.push(`runtime.state id 重复：${id}`)
        else ids.add(id)
        if (!String(state?.title ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 缺少 title`)
        if (!String(state?.text ?? state?.content ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 缺少 text`)
        if (state?.visibility !== undefined && def && !def.visibility.includes(state.visibility)) {
          errors.push(`runtime.state ${id || '(空)'} visibility 不在 ${profile} 允许范围：${state.visibility}`)
        }
        const choices = Array.isArray(state?.choices) ? state.choices : []
        for (const choice of choices) {
          if (!String(choice?.label ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 的 choice 缺少 label`)
          if (choice?.roll !== undefined) {
            const roll = choice.roll
            if (!roll || typeof roll !== 'object' || Array.isArray(roll)) errors.push(`runtime.state ${id || '(空)'} 的 roll 必须是对象`)
            else {
              if (!Number.isInteger(roll.sides) || roll.sides < 2 || roll.sides > 1000) errors.push(`runtime.state ${id || '(空)'} 的 roll.sides 不合法`)
              if (!Number.isFinite(Number(roll.target))) errors.push(`runtime.state ${id || '(空)'} 的 roll.target 必须是数字`)
              if (roll.bonusVar && !varNames.has(roll.bonusVar)) errors.push(`runtime.state ${id || '(空)'} 的 roll.bonusVar 引用未声明变量：${roll.bonusVar}`)
              if (!String(roll.successTo ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 的 roll 缺少 successTo`)
              else if (!states.some((item) => String(item?.id ?? '') === String(roll.successTo))) errors.push(`runtime.state ${id || '(空)'} 的 roll.successTo 指向不存在状态：${roll.successTo}`)
              if (!String(roll.failTo ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 的 roll 缺少 failTo`)
              else if (!states.some((item) => String(item?.id ?? '') === String(roll.failTo))) errors.push(`runtime.state ${id || '(空)'} 的 roll.failTo 指向不存在状态：${roll.failTo}`)
            }
          } else {
            if (!String(choice?.to ?? '').trim()) errors.push(`runtime.state ${id || '(空)'} 的 choice 缺少 to`)
            else if (!states.some((item) => String(item?.id ?? '') === String(choice.to))) errors.push(`runtime.state ${id || '(空)'} 指向不存在的状态：${choice.to}`)
          }
          if (choice?.visibility !== undefined && def && !def.visibility.includes(choice.visibility)) {
            errors.push(`runtime.state ${id || '(空)'} 的 choice visibility 不在 ${profile} 允许范围：${choice.visibility}`)
          }
          if (choice?.when !== undefined) {
            if (!choice.when || typeof choice.when !== 'object' || Array.isArray(choice.when)) errors.push(`runtime.state ${id || '(空)'} 的 choice.when 必须是对象`)
            else {
              for (const [key, cond] of Object.entries(choice.when)) {
                if (!varNames.has(key)) errors.push(`runtime.state ${id || '(空)'} 的 when 引用未声明变量：${key}`)
                if (cond && typeof cond === 'object') {
                  if (!['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'hasItem', 'notHasItem'].includes(cond.op)) errors.push(`runtime.state ${id || '(空)'} 的 when 条件不支持：${cond.op ?? '(空)'}`)
                  if (cond.value === undefined) errors.push(`runtime.state ${id || '(空)'} 的 when 条件缺少 value`)
                  if (['hasItem', 'notHasItem'].includes(cond.op) && typeof cond.value !== 'string') errors.push(`runtime.state ${id || '(空)'} 的 when hasItem/notHasItem 需要字符串 value`)
                } else if (!['boolean', 'number', 'string'].includes(typeof cond)) errors.push(`runtime.state ${id || '(空)'} 的 when 比较值不合法`)
              }
            }
          }
          if (choice?.whenAny !== undefined) {
            if (!Array.isArray(choice.whenAny) || choice.whenAny.length === 0) errors.push(`runtime.state ${id || '(空)'} 的 choice.whenAny 必须是非空数组`)
            else {
              choice.whenAny.forEach((group, groupIndex) => {
                if (!group || typeof group !== 'object' || Array.isArray(group)) {
                  errors.push(`runtime.state ${id || '(空)'} 的 whenAny[${groupIndex}] 必须是对象`)
                  return
                }
                for (const [key, cond] of Object.entries(group)) {
                  if (!varNames.has(key)) errors.push(`runtime.state ${id || '(空)'} 的 whenAny 引用未声明变量：${key}`)
                  if (cond && typeof cond === 'object') {
                    if (!['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'hasItem', 'notHasItem'].includes(cond.op)) errors.push(`runtime.state ${id || '(空)'} 的 whenAny 条件不支持：${cond.op ?? '(空)'}`)
                    if (cond.value === undefined) errors.push(`runtime.state ${id || '(空)'} 的 whenAny 条件缺少 value`)
                  } else if (!['boolean', 'number', 'string'].includes(typeof cond)) errors.push(`runtime.state ${id || '(空)'} 的 whenAny 比较值不合法`)
                }
              })
            }
          }
          if (choice?.effects !== undefined) {
            if (!choice.effects || typeof choice.effects !== 'object' || Array.isArray(choice.effects)) errors.push(`runtime.state ${id || '(空)'} 的 choice.effects 必须是对象`)
            else {
              for (const [key, effect] of Object.entries(choice.effects)) {
                if (!varNames.has(key)) errors.push(`runtime.state ${id || '(空)'} 的 effects 引用未声明变量：${key}`)
                if (effect && typeof effect === 'object') {
                  if (!['set', 'add', 'sub', 'addItem', 'removeItem'].includes(effect.op)) errors.push(`runtime.state ${id || '(空)'} 的 effects 操作不支持：${effect.op ?? '(空)'}`)
                  if (['addItem', 'removeItem'].includes(effect.op)) {
                    if (typeof effect.value !== 'string' || !effect.value.trim()) errors.push(`runtime.state ${id || '(空)'} 的 effects ${effect.op} 需要字符串 value`)
                  } else if (typeof effect.value !== 'number' || !Number.isFinite(effect.value)) errors.push(`runtime.state ${id || '(空)'} 的 effects 需要数字 value`)
                } else if (!['boolean', 'number', 'string'].includes(typeof effect)) errors.push(`runtime.state ${id || '(空)'} 的 effects 值不合法`)
              }
            }
          }
        }
      }
      if (!String(data.runtime.initial ?? '').trim()) errors.push('runtime.initial 不能为空')
      else if (!states.some((item) => String(item?.id ?? '') === String(data.runtime.initial))) {
        errors.push(`runtime.initial 指向不存在的状态：${data.runtime.initial}`)
      }
      if (data.runtime.visibility !== undefined && def && !def.visibility.includes(data.runtime.visibility)) {
        errors.push(`runtime.visibility 不在 ${profile} 允许范围：${data.runtime.visibility}`)
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, data, currentBase }
}

/** 将已验证的 draft 提升为正式增强页；只有 curator/宿主应调用，builder 不调用。 */
export function finalizePageDraft(context, pageId, { finalizedBy = 'curator', notes = '', allowRevision = false } = {}) {
  const id = assertPageId(pageId)
  const validation = validatePageDraft(context, id, { forFinalize: true })
  if (!validation.ok) return { ok: false, blocked: true, errors: validation.errors, warnings: validation.warnings }
  const finalDir = filePortOf(context).join(enhancementRootOf(context), id)
  const finalFile = filePortOf(context).join(finalDir, PAGE_DRAFT_FILE)
  let previous = null
  if (filePortOf(context).exists(finalFile)) {
    // 已有正式页不能静默覆盖；必须显式 allowRevision + notes，并先把旧版归档。
    if (!allowRevision) {
      return { ok: false, blocked: true, errors: [`正式增强页已存在，拒绝静默覆盖：${filePortOf(context).relative(context.cwd, finalFile).replace(/\\/g, '/')}（如确需新版，显式 allowRevision:true 并填写 notes）`] }
    }
    if (!String(notes ?? '').trim()) {
      return { ok: false, blocked: true, errors: ['page revision 需要 notes 说明为什么产生新版本'] }
    }
    try {
      previous = JSON.parse(filePortOf(context).readText(finalFile))
    } catch {
      return { ok: false, blocked: true, errors: ['现有正式页无法解析，拒绝覆盖'] }
    }
  }
  const at = new Date().toISOString()
  const previousRevision = Number(previous?.revision ?? 1)
  const revision = previous ? previousRevision + 1 : 1
  let archivedRevisionPath = null
  if (previous) {
    const revisionsDir = filePortOf(context).join(finalDir, 'revisions')
    filePortOf(context).mkdirp(revisionsDir)
    const archived = filePortOf(context).join(revisionsDir, `page-${String(previousRevision).padStart(4, '0')}.json`)
    if (!filePortOf(context).exists(archived)) filePortOf(context).writeJsonAtomic(archived, previous)
    archivedRevisionPath = filePortOf(context).relative(context.cwd, archived).replace(/\\/g, '/')
  }
  const data = {
    ...validation.data,
    status: 'final',
    revision,
    ...(previous ? { supersedes_revision: previousRevision } : {}),
    finalized_at: at,
    finalized_by: finalizedBy,
    finalized_notes: String(notes ?? ''),
    base_snapshot_digest: validation.currentBase,
  }
  filePortOf(context).writeJsonAtomic(finalFile, data)
  return {
    ok: true,
    pageId: id,
    finalizedAt: at,
    pagePath: filePortOf(context).relative(context.cwd, finalFile).replace(/\\/g, '/'),
    revision,
    previousRevision: previous ? previousRevision : null,
    archivedRevisionPath,
    data,
  }
}

/** 读取正式页 revision 链（当前 final + 归档的旧版）。 */
export function pageRevisionHistory(context, pageId) {
  const id = assertPageId(pageId)
  const finalDir = filePortOf(context).join(enhancementRootOf(context), id)
  const finalFile = filePortOf(context).join(finalDir, PAGE_DRAFT_FILE)
  const revisionsDir = filePortOf(context).join(finalDir, 'revisions')
  const files = []
  if (filePortOf(context).exists(finalFile)) files.push(finalFile)
  if (filePortOf(context).exists(revisionsDir)) {
    for (const name of filePortOf(context).listNames(revisionsDir).filter((item) => /^page-\d+\.json$/.test(item)).sort()) {
      files.push(filePortOf(context).join(revisionsDir, name))
    }
  }
  return files.map((file) => {
    const data = JSON.parse(filePortOf(context).readText(file))
    return {
      file: filePortOf(context).relative(context.cwd, file).replace(/\\/g, '/'),
      revision: Number(data.revision ?? 1),
      status: data.status ?? null,
      finalizedAt: data.finalized_at ?? null,
      finalizedBy: data.finalized_by ?? null,
      notes: data.finalized_notes ?? '',
      current: file === finalFile,
    }
  }).sort((a, b) => b.revision - a.revision)
}
