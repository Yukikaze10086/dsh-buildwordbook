// 运行档位与 Host 工具白名单（2026-12-19）。
//
// 面板仍只有三张运行方案卡（轻量 / 全量 / 增量）；内部档位：
//   light                 → 快速模式（quick）：原生工具可用（shell/web 仍禁），不写库、不导出
//   full/incremental 无专家 → 保障模式（guarantee）：全部守卫 + Host 白名单
//   full/incremental + 设定整理专家 → 全力模式（full-power）：整理专家必需，优化专家可选
//   只启用优化专家 → 独立优化任务（optimize）
//
// 白名单严格按 2026-12-19 用户裁决：允许 read / glob / grep / ask_user_question；
// 禁用 web_*；原生 shell 全部禁止；旧 wb_* 与专家新 wb_*/book_* 工具在保障/全力可用。
// 这个模块是纯函数，不依赖 DSH，供 Host 监控、测试与面板/任务书共用。

export const RUN_MODES = Object.freeze(['light', 'full', 'incremental'])

export const TIERS = Object.freeze({
  QUICK: 'quick',
  GUARANTEE: 'guarantee',
  FULL_POWER: 'full-power',
  OPTIMIZE: 'optimize',
})

const MODE_ALIASES = Object.freeze({
  light: 'light',
  quick: 'light',
  轻量: 'light',
  快速: 'light',
  full: 'full',
  全量: 'full',
  incremental: 'incremental',
  increment: 'incremental',
  增量: 'incremental',
})

const READ_TOOLS = Object.freeze(['read', 'glob', 'grep', 'ask_user_question'])

/** 快速模式只读 wb 工具；写库/写成品的 wb_* 一律禁用。 */
const QUICK_WB_READ_TOOLS = Object.freeze([
  'wb_list',
  'wb_search',
  'wb_read',
  'wb_lineage',
  'wb_brief',
  'wb_sources',
  'wb_draft_read',
  'wb_status',
  'wb_validate',
])

const QUICK_NATIVE_WRITE_TOOLS = Object.freeze(['write', 'edit', 'apply_patch'])
const FULL_READ_TOOLS = Object.freeze(['read', 'glob', 'grep', 'ask_user_question'])
/** 优化专家严格只读：只允许这些旧 wb 工具；wb_write/move/delete/restore/groups/draft_write/graph_link/export_* 一律不可见。 */
const OPTIMIZER_WB_READ_TOOLS = Object.freeze([
  'wb_list',
  'wb_search',
  'wb_read',
  'wb_lineage',
  'wb_brief',
  'wb_sources',
  'wb_draft_read',
  'wb_status',
  'wb_validate',
])
/** 内部来源拆块助手：只读 + 草稿；绝不写 canon / 图谱 / 台账。 */
const COMPLETER_WB_TOOLS = Object.freeze([
  'wb_list','wb_search','wb_read','wb_lineage','wb_brief','wb_sources','wb_draft_read','wb_draft_write','wb_status','wb_validate',
])
const ENHANCEMENT_PAGE_BUILDER_WB_TOOLS = Object.freeze([
  'wb_list','wb_search','wb_read','wb_brief','wb_sources','wb_draft_read','wb_status','wb_page_draft_read','wb_page_draft_write',
])
const SOURCE_READER_WB_TOOLS = Object.freeze([
  'wb_list',
  'wb_search',
  'wb_read',
  'wb_sources',
  'wb_brief',
  'wb_draft_write',
  'wb_draft_read',
  'wb_status',
  'wb_validate',
  'wb_ticket',
])
/** 整理专家只允许 canon 编译/草稿/校验相关的显式工具；新增工具不会因 wb_ 前缀自动获得权限。 */
const CURATOR_WB_TOOLS = Object.freeze([
  'wb_list',
  'wb_search',
  'wb_read',
  'wb_lineage',
  'wb_brief',
  'wb_sources',
  'wb_draft_write',
  'wb_draft_read',
  'wb_write',
  'wb_move',
  'wb_delete',
  'wb_restore',
  'wb_status',
  'wb_validate',
  'wb_ticket',
  'wb_expert_start',
  'wb_curate_page_validate',
  'wb_curate_page_finalize',
  'wb_curate_page_plan',
  'wb_curate_report',
  'wb_curate_coverage',
  'wb_curate_audit',
  'wb_curate_finalize',
])
const EXPERT_ROLES = new Set(['curator', 'optimizer', 'helper', 'completer', 'source-reader', 'enhancement-page-builder'])
const SHORT_TIER_LABEL = Object.freeze({
  quick: '快速模式',
  guarantee: '保障模式',
  'full-power': '全力模式',
  optimize: '优化任务',
})

export function normalizeMode(mode) {
  const raw = String(mode ?? '').trim().toLowerCase()
  return MODE_ALIASES[raw] ?? 'full'
}

/** 普通父会话可用的内置 preset；其他未知 preset 一律 fail-closed。 */
export const NORMAL_PARENT_PRESETS = Object.freeze(['standard', 'chat', 'cordis', 'minimal', 'ptc'])
export const UNKNOWN_ROLE = 'unknown'

/** 从可信的 preset id 得到角色；普通父会话返回 null，未知 preset 返回 'unknown'。 */
export function roleOfPreset(presetId) {
  const name = String(presetId ?? '').trim()
  if (name === '__unknown__') return UNKNOWN_ROLE
  if (name === 'worldbook-curator') return 'curator'
  if (name === 'worldbook-optimizer') return 'optimizer'
  if (name === 'worldbook-optimizer-helper') return 'helper'
  if (name === 'worldbook-completer') return 'completer'
  if (name === 'worldbook-source-reader') return 'source-reader'
  if (name === 'worldbook-enhancement-page-builder') return 'enhancement-page-builder'
  if (!name || NORMAL_PARENT_PRESETS.includes(name)) return null
  return UNKNOWN_ROLE
}

/**
 * 专家选择接受对象 / 数组（true / 'curator' / 'optimizer'）或中文名。
 * 兼容旧字段名 clean / cleanup / optimizer；只返回两个稳定键。
 */
export function normalizeExperts(input) {
  const out = { curator: false, optimizer: false }
  if (!input) return out
  if (Array.isArray(input)) {
    for (const item of input) {
      const name = String(item ?? '').trim().toLowerCase()
      if (['curator', 'clean', 'cleanup', '整理', '设定整理', '设置整理'].includes(name)) out.curator = true
      if (['optimizer', 'optimize', '优化', '设定优化'].includes(name)) out.optimizer = true
    }
    return out
  }
  if (typeof input === 'object') {
    out.curator = Boolean(input.curator ?? input.clean ?? input.cleanup ?? input.curation ?? input.整理 ?? input.设定整理)
    out.optimizer = Boolean(input.optimizer ?? input.optimize ?? input.优化 ?? input.设定优化)
  }
  return out
}

/** 解析档位：快速模式永远不带专家；优化专家单独开时是独立优化任务，不冒充全力模式。 */
export function resolveRunTier({ mode = 'full', experts = null } = {}) {
  const normalizedMode = normalizeMode(mode)
  const chosen = normalizeExperts(experts)
  if (normalizedMode === 'light') {
    return {
      mode: normalizedMode,
      tier: TIERS.QUICK,
      tierLabel: SHORT_TIER_LABEL.quick,
      experts: { curator: false, optimizer: false },
      expertsLabel: '',
    }
  }
  if (chosen.curator) {
    const optimizer = Boolean(chosen.optimizer)
    return {
      mode: normalizedMode,
      tier: TIERS.FULL_POWER,
      tierLabel: SHORT_TIER_LABEL[TIERS.FULL_POWER],
      experts: { curator: true, optimizer },
      expertsLabel: optimizer ? '设定整理专家 + 设定优化专家' : '设定整理专家',
    }
  }
  if (chosen.optimizer) {
    return {
      mode: normalizedMode,
      tier: TIERS.OPTIMIZE,
      tierLabel: SHORT_TIER_LABEL.optimize,
      experts: { curator: false, optimizer: true },
      expertsLabel: '设定优化专家',
    }
  }
  return {
    mode: normalizedMode,
    tier: TIERS.GUARANTEE,
    tierLabel: SHORT_TIER_LABEL.guarantee,
    experts: { curator: false, optimizer: false },
    expertsLabel: '',
  }
}

export function tierLabel(tier) {
  return SHORT_TIER_LABEL[tier] ?? SHORT_TIER_LABEL[TIERS.GUARANTEE]
}

function isQuickWbReadTool(name) {
  return QUICK_WB_READ_TOOLS.includes(name)
}

/**
 * 工具是否在该档位允许。所有未列名工具（web_*、pwsh/bash/terminal、原生子代理、
 * 第三方/MCP/宿主工具等）都默认拒绝：严格白名单而不是黑名单。
 */
export function toolAllowed(tier, toolName, { role = null } = {}) {
  const name = String(toolName ?? '').trim()
  if (!name) return false
  // D5.6：未知角色 fail-closed，只允许只读查询，写/编排/导出全部拒绝。
  if (role === UNKNOWN_ROLE) return FULL_READ_TOOLS.includes(name) || OPTIMIZER_WB_READ_TOOLS.includes(name)
  if (tier === TIERS.QUICK) {
    return (
      READ_TOOLS.includes(name) ||
      QUICK_NATIVE_WRITE_TOOLS.includes(name) ||
      isQuickWbReadTool(name)
    )
  }
  if (role === 'curator') {
    if (FULL_READ_TOOLS.includes(name)) return true
    // 整理专家只做 canon 编译；显式白名单，未知工具默认拒绝。
    if (CURATOR_WB_TOOLS.includes(name)) return true
    return false
  }
  if (role === 'optimizer') {
    if (FULL_READ_TOOLS.includes(name)) return true
    if (OPTIMIZER_WB_READ_TOOLS.includes(name)) return true
    if (name.startsWith('wb_opt_')) return true
    if (name === 'wb_expert_start') return true
    return false
  }
  if (role === 'helper') {
    if (FULL_READ_TOOLS.includes(name)) return true
    if (OPTIMIZER_WB_READ_TOOLS.includes(name)) return true
    return false
  }
  if (role === 'completer') {
    if (FULL_READ_TOOLS.includes(name)) return true
    if (COMPLETER_WB_TOOLS.includes(name)) return true
    return false
  }
  if (role === 'source-reader') {
    if (FULL_READ_TOOLS.includes(name)) return true
    if (SOURCE_READER_WB_TOOLS.includes(name)) return true
    return false
  }
  if (role === 'enhancement-page-builder') {
    if (FULL_READ_TOOLS.includes(name)) return true
    if (ENHANCEMENT_PAGE_BUILDER_WB_TOOLS.includes(name)) return true
    return false
  }
  // 保障 / 全力 / 独立优化任务：严格只读原生工具 + 全部旧/新 wb 工具与插件任务工具。
  if (FULL_READ_TOOLS.includes(name)) return true
  if (name.startsWith('wb_')) return true
  if (name.startsWith('book_')) return true
  return false
}

/** 按当前可见工具清单求交集，返回 allow mask 名称（DSH allow 只能列已继承工具）。 */
export function allowedVisibleTools(tier, names = [], { role = null } = {}) {
  return [...new Set((Array.isArray(names) ? names : []).map(String).filter((name) => name && toolAllowed(tier, name, { role })))]
}

/**
 * 快速模式下部分 wb 工具只允许只读动作；例如 wb_export_graph 只放 query/stats，不放 export。
 * 参数级守卫（Host monitor）可在工具调用前识别 action；不认识动作时保守拒绝写动作。
 */
export function quickActionAllowed(toolName, args = null, { role = null, tier = null } = {}) {
  if (toolName === 'wb_sources' && String(args?.action ?? '').trim().toLowerCase() === 'relabel') {
    return role === null && tier !== TIERS.QUICK
  }
  if (toolName === 'wb_sources' && String(args?.action ?? '').trim().toLowerCase() === 'declare') {
    // EX-01 声明台账是工作区写入：快速/只读角色（optimizer/helper/source-reader/unknown）一律拒绝；父代理与整理专家可用。
    return tier !== TIERS.QUICK && (role === null || role === 'curator')
  }
  if (toolName === 'wb_repair') return role === null && tier !== TIERS.QUICK
  if (toolName === 'wb_export_graph') {
    if (tier !== TIERS.QUICK) return true
    const action = String(args?.action ?? '').trim().toLowerCase()
    return action === '' || action === 'query' || action === 'stats'
  }
  return true
}

/**
 * 参数级动作授权（handler 与 Host guard 的共同底线）。
 * 角色/动作越权时 handler 必须直接拒绝，Host mask 只是第二道防线。
 */
export function actionAllowed(toolName, args = null, { role = null, tier = null } = {}) {
  const tool = String(toolName ?? '').trim()
  const action = String(args?.action ?? '').trim().toLowerCase()
  if (role === UNKNOWN_ROLE) {
    if (tool === 'wb_sources' && action === 'declare') return false
    return toolAllowed(tier ?? 'full', tool, { role })
  }
  if (tool === 'wb_sources' && action === 'relabel') {
    if (role !== null) return false
    if (tier === TIERS.QUICK) return false
  }
  if (tool === 'wb_sources' && action === 'declare') {
    if (tier === TIERS.QUICK) return false
    if (role !== null && role !== 'curator') return false
    if (role === UNKNOWN_ROLE) return false
  }
  if (tool === 'wb_repair') {
    if (role !== null) return false
    if (tier === TIERS.QUICK) return false
  }
  if (tier === TIERS.QUICK) {
    if (tool === 'wb_sources' && action === 'relabel') return false
    if (tool === 'wb_repair') return false
    if (tool === 'wb_export_graph') return quickActionAllowed(tool, args, { role, tier })
    // D5.6：quick 档 handler 再按统一白名单拒写（不能只依赖 Host mask/guard）。
    return toolAllowed(tier, tool, { role })
  }
  // 专家角色只能走自己显式白名单里的工具；新增工具不会被前缀意外放行。
  if (role && EXPERT_ROLES.has(role) && !toolAllowed(tier ?? 'full', tool, { role })) return false
  return true
}

export const TOOL_POLICY_LABELS = Object.freeze({
  read: 'read / glob / grep',
  ask: 'ask_user_question',
  forbidden: 'web_*、原生 shell、原生写（全量档）、原生子代理、第三方/MCP 工具',
})
