// 按需提炼的**极简知识图谱注入**（`wb_brief`）—— 2026-11-27 用户点名要的那件事。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-core-brief
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。
//
// 2026-12-31 MOD-02（任务化上下文组装，r154）：
//   · taskProfile / scope / audience / storyTime 进入上下文组装，回执回显实际使用值与 filters 说明；
//   · taskProfile 做可解释的检索加权（reasons.taskProfile / profileSignals）；
//   · audience=player/reader 时真正过滤 GM 秘密/保密/player-hidden（正文约定 + setting_graph tags）；
//   · 读取 声明意图.json（只经 sources 公共入口）：未确认/失效声明若只被条目来源区间引用则过滤或降级，
//     节点带 authority / warnings，回执 filters 带 skippedUnconfirmed 等计数；
//   · 截断/预算裁剪时给 yielded 与续读句柄（node.continuation / 顶层 continuationHint）；
//   · 混合检索缓存键加入条目内容/抽取器版本（search.mjs 导出的常量 + 内容指纹）。

import { estimateTokens } from '../sources/index.mjs'
import { wbError, CODES } from '../../kernel/index.mjs'
import { displayId, parseDisplayId } from './identity.mjs'
import { searchEntries, SEARCH_CACHE_VERSION, SEARCH_EXTRACTOR_VERSION, groupContentVersionOf } from './search.mjs'
import { listDeclarations } from '../sources/index.mjs'
import { assertInside, parseBody, parseLocator } from '../../domain/entries/index.mjs'

const DEFAULT_BUDGET = 800
const MAX_NODES = 40
const DEFAULT_TASK_PROFILE = 'worldbuilding'
const TASK_PROFILES = Object.freeze(['novel-dialogue', 'novel-plot', 'trpg-gm', 'trpg-player', 'game-design', 'worldbuilding'])
const AUDIENCES = Object.freeze(['author', 'gm', 'player', 'reader'])
const PROBLEM_DECLARATION_INTENTS = Object.freeze(['proposal', 'question', 'rejection', 'supersession', 'protected_blank'])

/* ───────── taskProfile：可解释的检索加权（只依赖行内 name/brief/section/category，不再额外读盘） ───────── */

const PROFILE_DEFS = Object.freeze({
  'novel-dialogue': {
    priority: ['人物', '关系', '说话风格', '当前认知'],
    categories: { species: 3, organization: 2 },
    keywords: [
      [/人物|角色|性格|人格|说话|语气|口吻|口头禅|称呼|关系|认知|记忆|身份|阵营|立场/, 2, '人物/关系/说话风格'],
    ],
  },
  'novel-plot': {
    priority: ['事件', '目标/动机', '冲突', '伏笔/转折'],
    categories: { history: 3, organization: 1 },
    keywords: [
      [/事件|计划|阴谋|冲突|目标|动机|伏笔|转折|任务|战争|危机|预言|起因|后果|真相|秘密/, 2, '事件/目标/冲突'],
    ],
  },
  'trpg-gm': {
    priority: ['场景', 'NPC', '规则', '秘密'],
    categories: { geography: 3, history: 1, organization: 1 },
    keywords: [
      [/场景|地点|地图|规则|检定|判定|机制|秘密|NPC|怪物|遭遇|地牢|城主|难度|陷阱|房间/, 2, '场景/NPC/规则/秘密'],
    ],
  },
  'trpg-player': {
    priority: ['玩家可见场景', '线索/传闻', '公开手牌'],
    categories: { geography: 2, species: 1, organization: 1 },
    keywords: [
      [/场景|线索|手牌|公开|传闻|目击|任务|玩家|已知|探索|入口|道路/, 2, '玩家可见场景/线索'],
    ],
  },
  'game-design': {
    priority: ['机制', '数值', '依赖', '平衡'],
    categories: { artifact: 3, world: 1 },
    keywords: [
      [/机制|数值|规则|系统|属性|技能|装备|平衡|依赖|消耗|伤害|职业|等级|公式|资源|冷却|概率|产出|成本|上限/, 2, '机制/数值/依赖'],
    ],
  },
  worldbuilding: {
    priority: ['全局事实', '关系', '留白'],
    categories: { world: 3, geography: 2, history: 2, species: 1, organization: 1 },
    keywords: [
      [/世界观|文明|神|魔法|体系|纪元|大陆|国家|城|法则|历史|种族|组织|留白|未定|待定|待考|不详|未解/, 2, '全局事实/关系/留白'],
    ],
  },
})

function normalizeTaskProfile(value) {
  const raw = value === null || value === undefined ? '' : String(value).trim()
  if (!raw) return DEFAULT_TASK_PROFILE
  if (!TASK_PROFILES.includes(raw)) {
    throw wbError(CODES.INVALID_CONTENT, 'taskProfile 只能是 ' + TASK_PROFILES.join(' / ') + '，收到：' + raw, {
      hint: '不传时默认 worldbuilding；旧调用无需改动。',
      data: { taskProfile: raw, allowed: [...TASK_PROFILES] },
    })
  }
  return raw
}

function normalizeAudience(value, taskProfile) {
  const raw = value === null || value === undefined ? '' : String(value).trim()
  if (raw) {
    if (!AUDIENCES.includes(raw)) {
      throw wbError(CODES.INVALID_CONTENT, 'audience 只能是 ' + AUDIENCES.join(' / ') + '，收到：' + raw, {
        hint: '默认 author；玩家/读者视角用 player / reader。',
        data: { audience: raw, allowed: [...AUDIENCES] },
      })
    }
    return raw
  }
  // 兼容默认 author；trpg 画像未显式给 audience 时使用对应视角（trpg-player 默认 player 才能过滤 GM 秘密）。
  if (taskProfile === 'trpg-player') return 'player'
  if (taskProfile === 'trpg-gm') return 'gm'
  return 'author'
}

function profileBoostOf(row, taskProfile) {
  const def = PROFILE_DEFS[taskProfile] ?? PROFILE_DEFS[DEFAULT_TASK_PROFILE]
  const hay = String(row?.name ?? '') + ' ' + String(row?.brief ?? '') + ' ' + String(row?.section_path ?? '')
  const lower = hay.toLowerCase()
  let factor = 0
  const signals = []
  const category = String(row?.category_id ?? '')
  const categoryBoost = def.categories[category]
  if (categoryBoost) {
    factor += categoryBoost
    signals.push('category:' + category + '+' + categoryBoost)
  }
  for (const entry of def.keywords) {
    if (entry[0].test(lower)) {
      factor += entry[1]
      signals.push('keyword:' + entry[2] + '+' + entry[1])
    }
  }
  return { factor, signals, priority: def.priority }
}

/* ───────── 受众可见性：正文约定 + setting_graph tags ───────── */

const HIDDEN_TAG_RE = /gm[-_ ]?only|gm[-_ ]?secret|player[-_ ]?hidden|player[-_ ]?secret|hidden[-_ ]?from[-_ ]?player|仅\s*gm|gm\s*秘密|gm秘密|玩家不可见|玩家隐藏|对玩家隐藏|保密|secret/i
const HIDDEN_TEXT_PATTERNS = [
  [/player[-_ ]?hidden/i, 'player-hidden'],
  [/player[-_ ]?secret/i, 'player-secret'],
  [/gm[-_ ]?only/i, 'gm-only'],
  [/gm[-_ ]?secret/i, 'gm-secret'],
  [/GM\s*秘密/, 'GM 秘密'],
  [/GM\s*专属/, 'GM 专属'],
  [/仅\s*GM/i, '仅GM'],
  [/玩家不可见|玩家隐藏|对玩家隐藏/, '玩家不可见'],
  [/【保密】|\[保密\]|【GM秘密】|\[GM秘密\]/, '保密标记'],
  [/保密[:：]/, '保密'],
  [/保密/, '保密'],
  [/(?:^|\n)\s*(?:秘密)\s*(?:[:：]|$)/m, '秘密'],
]

function hiddenTextMarker(text) {
  const value = String(text ?? '')
  for (const entry of HIDDEN_TEXT_PATTERNS) if (entry[0].test(value)) return entry[1]
  return null
}

function loadHiddenGraphTags(db, dao) {
  const markers = new Map()
  try {
    if (typeof dao?.readSettingGraph !== 'function') return markers
    const current = dao.readSettingGraph(db)
    const tags = current?.payload?.tags
    if (!Array.isArray(tags)) return markers
    for (const tag of tags) {
      if (!tag || typeof tag !== 'object') continue
      if (String(tag.status ?? '').toLowerCase() === 'rejected') continue
      const kind = String(tag.kind ?? '')
      const id = String(tag.id ?? '')
      const note = String(tag.note ?? '')
      if (!HIDDEN_TAG_RE.test(kind + ' ' + id) && !HIDDEN_TAG_RE.test(note)) continue
      const target = String(tag.target ?? '')
      let sid = null
      if (target.startsWith('sid:')) sid = target.slice(4)
      else if (/^[A-Za-z0-9_-]+$/.test(target)) sid = target
      if (!sid) continue
      markers.set(sid, 'tag:' + (kind || id || 'hidden'))
    }
  } catch { /* 图谱读不到不影响 brief */ }
  return markers
}

/* ───────── 声明意图（EX-01）：只经 sources 公共入口读取 ───────── */

function normalizeSourcePath(value) {
  return String(value ?? '').replace(/\\/g, '/').replace(/^\.\//, '').trim().toLowerCase()
}

function rangesOverlap(a, b) {
  if (a.from === null || a.from === undefined || a.to === null || a.to === undefined) return true
  if (b.from === null || b.from === undefined || b.to === null || b.to === undefined) return true
  return Number(a.from) <= Number(b.to) && Number(b.from) <= Number(a.to)
}

function problemOfDeclaration(decl) {
  if (!decl || typeof decl !== 'object') return null
  const authority = String(decl.authority ?? 'unknown').trim()
  const intent = String(decl.intent ?? 'unknown').trim()
  const status = String(decl.status ?? '').trim()
  if (status === 'rejected') return { kind: 'rejected', authority: 'rejected', intent }
  if (authority === 'superseded') return { kind: 'superseded', authority, intent }
  if (authority === 'disputed') return { kind: 'disputed', authority, intent }
  if (authority !== 'confirmed' && PROBLEM_DECLARATION_INTENTS.includes(intent)) {
    return { kind: 'unconfirmed-' + intent, authority: authority || 'provisional', intent }
  }
  return null
}

function declarationInScope(decl, groupId, sid) {
  const scope = String(decl.scope ?? 'global').trim()
  if (!scope || scope === 'global') return true
  if (scope.startsWith('entry:')) return scope.slice(6).trim() === String(sid)
  if (scope.startsWith('group:')) return scope.slice(6).trim() === String(groupId)
  return true
}

function declarationMatchesCitation(decl, citation) {
  const declPath = normalizeSourcePath(decl.path)
  const citPath = normalizeSourcePath(citation.path ?? citation.url)
  if (!declPath || !citPath || declPath !== citPath) return false
  return rangesOverlap(decl, citation)
}

/** 从条目正文的「用户原文」块取出来源定位符（路径 + 行区间）。 */
function citationsOf(text, fileName = '') {
  let body
  try { body = parseBody(String(text ?? ''), { fileName }) } catch { return [] }
  if (!body?.head) return []
  const citations = []
  for (const block of [body.head, ...(body.head.children ?? [])]) {
    for (const rawLine of String(block.sourceBlock ?? '').split(/\r?\n/)) {
      let line = rawLine.trim()
      if (!line || line.startsWith('>')) continue
      // 去掉 docText 的 @ts 时间戳注解与行尾空白；定位符本身仍交给 parseLocator。
      line = line.replace(/\s+@ts=\S+\s*$/, '').trim()
      if (!line) continue
      const loc = parseLocator(line)
      if (loc.ok && (loc.path || loc.url)) citations.push({ path: loc.path ?? loc.url, from: loc.from, to: loc.to })
    }
  }
  return citations
}

/* ───────── 混合检索缓存（按 db 连接 + 内容/抽取器版本） ───────── */

const BRIEF_CACHE_KEY = Symbol.for('worldbook.briefHybridCache.v1')

function briefCacheOf(db) {
  try {
    let cache = db[BRIEF_CACHE_KEY]
    if (!cache) {
      cache = new Map()
      Object.defineProperty(db, BRIEF_CACHE_KEY, { value: cache, enumerable: false, configurable: true })
    }
    return cache
  } catch { return null }
}

function cloneScored(items) {
  return items.map((item) => ({
    row: item.row,
    score: item.score,
    hits: item.hits,
    reasons: { ...item.reasons, aliases: Array.isArray(item.reasons?.aliases) ? [...item.reasons.aliases] : [] },
  }))
}

function briefOf(row) {
  const fromField = String(row.brief ?? '').trim()
  if (fromField) return clip(fromField, 60)
  const text = String(row.body ?? row.markdown ?? '')
  const line = text
    .split('\n')
    .map((item) => item.trim())
    .find((item) => item.startsWith('简介：'))
  if (line) return clip(line.replace(/^简介：/, ''), 60)
  return clip(text.replace(/^#.*\n?/, '').trim(), 60)
}

function clip(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? value.slice(0, Math.max(0, max - 1)) + '…' : value
}

export function buildBrief(context, args = {}) {
  const db = context.db
  const dao = context?.ports?.db?.dao ?? null
  if (!dao) throw wbError(CODES.INTERNAL_ERROR, '缺少数据库端口（context.ports.db.dao）。')
  if (!db) throw wbError(CODES.INTERNAL_ERROR, '极简注入需要库：请以读写模式打开工作区。')
  const groupId = context.groupId
  const budget = Math.max(20, Math.min(8000, Number(args.budgetTokens) || DEFAULT_BUDGET))
  const limit = Math.max(1, Math.min(MAX_NODES, Number(args.limit) || 24))
  const withRelations = args.withRelations !== false
  const taskProfile = normalizeTaskProfile(args.taskProfile)
  const audience = normalizeAudience(args.audience, taskProfile)
  const scopeRequested = args.scope === null || args.scope === undefined ? 'global' : (String(args.scope).trim() || 'global')
  const storyTime = args.storyTime === null || args.storyTime === undefined ? null : (String(args.storyTime).trim() || null)
  const restrictedAudience = audience === 'player' || audience === 'reader'

  /* ── 过滤上下文（作用域 / 受众可见性 / 声明权威） ── */
  const stats = {
    filtered: 0,
    filteredByVisibility: 0,
    filteredByAuthority: 0,
    filteredByScope: 0,
    skippedUnconfirmed: 0,
    downgradedByAuthority: 0,
  }

  let scopeAllows = () => true
  const scopeInfo = { requested: scopeRequested, kind: 'global', target: null, enforced: false }
  if (scopeRequested !== 'global') {
    if (scopeRequested.startsWith('entry:')) {
      const rawSid = scopeRequested.slice(6).trim()
      const seedSid = parseDisplayId(rawSid)?.sid ?? rawSid
      const allowed = new Set([seedSid])
      try {
        for (const relation of dao.listRelations(db, { groupId, sid: seedSid, limit: 80 })) {
          const otherSid = relation.source_sid === seedSid ? relation.target_sid : relation.source_sid
          if (otherSid) allowed.add(otherSid)
        }
      } catch { /* 关系读不到时至少保留入口条目 */ }
      scopeAllows = (row) => allowed.has(row.sid)
      scopeInfo.kind = 'entry'
      scopeInfo.target = seedSid
      scopeInfo.enforced = true
      scopeInfo.allowed = allowed.size
    } else if (scopeRequested.startsWith('group:')) {
      const gid = scopeRequested.slice(6).trim()
      scopeAllows = (row) => String(row.group_id ?? groupId) === gid
      scopeInfo.kind = 'group'
      scopeInfo.target = gid
      scopeInfo.enforced = true
    } else {
      scopeInfo.kind = 'custom'
      scopeInfo.note = '未识别的 scope 前缀：按 global 候选池处理，仅回显。'
    }
  }

  const hiddenTags = restrictedAudience ? loadHiddenGraphTags(db, dao) : new Map()
  const textCache = new Map()
  const textOf = (row) => {
    if (!row?.sid) return ''
    if (textCache.has(row.sid)) return textCache.get(row.sid)
    let text = ''
    try {
      if (row.file) {
        const abs = assertInside(context.paths.docs, row.file, context.ports.fs)
        text = context.ports.fs.readText(abs)
      }
    } catch { /* 读不到正文时按无正文处理 */ }
    textCache.set(row.sid, text)
    return text
  }

  let declarations = []
  try {
    const listed = listDeclarations(context)
    declarations = Array.isArray(listed?.items) ? listed.items : []
  } catch { declarations = [] }
  const problemDeclarations = []
  for (const decl of declarations) {
    const problem = problemOfDeclaration(decl)
    if (problem) problemDeclarations.push({ decl, problem })
  }

  const visibilityIssueOf = (row) => {
    const tagMarker = hiddenTags.get(row.sid)
    if (tagMarker) return tagMarker
    return hiddenTextMarker(textOf(row))
  }

  const authorityOfRow = (row) => {
    if (!problemDeclarations.length) return { matched: [], clean: 0, citations: 0 }
    const citations = citationsOf(textOf(row), String(row.file ?? ''))
    if (!citations.length) return { matched: [], clean: 0, citations: 0 }
    const matched = []
    let clean = 0
    for (const citation of citations) {
      const hits = problemDeclarations.filter(({ decl }) => declarationInScope(decl, groupId, row.sid) && declarationMatchesCitation(decl, citation))
      if (hits.length) {
        for (const hit of hits) matched.push({ ...hit, citation })
      } else {
        clean += 1
      }
    }
    return { matched, clean, citations: citations.length }
  }

  const picked = []
  const seen = new Set()
  const overflow = [] // 因 limit 未进入 picked 的候选（yielded）
  const baseReasons = (extra = {}) => ({
    literalName: 0,
    termHits: 0,
    aliasHits: 0,
    bigramHits: 0,
    graphNeighbor: 0,
    aliases: [],
    ...extra,
  })

  const evaluate = (row, why, detail = null) => {
    if (!row || row.deleted_at) return null
    if (!scopeAllows(row)) {
      stats.filteredByScope += 1
      stats.filtered += 1
      return null
    }
    const profile = profileBoostOf(row, taskProfile)
    const baseScore = typeof detail?.score === 'number' ? detail.score : (why === 'neighbor' ? 2 : (why === 'scene' ? 0 : 1))
    const reasons = baseReasons(detail?.reasons ? { ...detail.reasons, aliases: Array.isArray(detail.reasons.aliases) ? [...detail.reasons.aliases] : [] } : {})
    const item = {
      row,
      why,
      score: baseScore + profile.factor,
      reasons: { ...reasons, taskProfile: profile.factor, profileSignals: profile.signals },
      authority: 'confirmed',
      warnings: [],
    }

    // 可见性：audience=player/reader 时真正过滤（作者/ GM 视角不过滤）。
    if (restrictedAudience) {
      const marker = visibilityIssueOf(row)
      if (marker) {
        stats.filteredByVisibility += 1
        stats.filtered += 1
        return null
      }
    }

    // 权威/时效：superseded/disputed/未确认的 proposal 等声明。
    const authority = authorityOfRow(row)
    if (authority.matched.length > 0) {
      const primary = authority.matched[0]
      const warningCodes = [...new Set(authority.matched.map((hit) => hit.problem.kind + '-declaration'))]
      item.authority = primary.problem.authority || primary.problem.kind
      item.warnings.push(...warningCodes)
      const onlyProblemCitations = authority.clean === 0
      if (restrictedAudience) {
        if (onlyProblemCitations) {
          stats.filteredByAuthority += 1
          stats.skippedUnconfirmed += 1
          stats.filtered += 1
          return null
        }
        item.score -= 4
        item.reasons.authorityPenalty = 4
        item.warnings.push('authority-downgraded')
        stats.downgradedByAuthority += 1
      }
    }
    return item
  }

  const commit = (item) => {
    if (!item || seen.has(item.row.sid)) return false
    seen.add(item.row.sid)
    picked.push(item)
    return true
  }

  for (const sid of Array.isArray(args.sids) ? args.sids : []) {
    const row = dao.getEntryBySidInGroup(db, parseDisplayId(sid)?.sid ?? String(sid), groupId)
    if (row && !row.deleted_at) commit(evaluate(row, 'sid'))
  }
  for (const name of Array.isArray(args.names) ? args.names : []) {
    const rows = dao.listEntries(db, { groupId })
    const hit = rows.find((row) => row.name === String(name).trim() || displayId(row) === String(name).trim())
    if (hit) commit(evaluate(hit, 'name'))
  }

  let sceneCacheHit = false
  if (picked.length === 0 && args.scene) {
    // MOD-02：混合检索 = 字面（名称/简介）+ 中文 n-gram + 别名 + 图谱邻接，带可解释分数（每项 reasons 可审计）。
    const scene = String(args.scene).trim()
    const sceneLower = scene.toLowerCase()
    const cache = briefCacheOf(db)
    const contentVersion = groupContentVersionOf(db, groupId) ?? 'n/a'
    const cacheKey = [SEARCH_CACHE_VERSION, SEARCH_EXTRACTOR_VERSION, 'scene', groupId, contentVersion, limit, scene].join('|')
    let baseScored = cache?.get(cacheKey) ?? null
    if (baseScored) {
      sceneCacheHit = true
      baseScored = cloneScored(baseScored)
    } else {
      const bigrams = new Set()
      for (let index = 0; index + 2 <= scene.length; index += 1) {
        const gram = scene.slice(index, index + 2)
        if (!/[\s,，。;；、/|]/.test(gram)) bigrams.add(gram.toLowerCase())
      }
      const terms = scene
        .split(/[\s,，。;；、/|]+/)
        .map((term) => term.trim())
        .filter((term) => term.length >= 2)
      const rows = dao.listEntries(db, { groupId })
      const aliasesOf = (row) => {
        try { return (dao.listAliases(db, { groupId, sid: row.sid }) ?? []).map(String) } catch { return [] }
      }
      const scored = rows.map((row) => {
        const name = String(row.name ?? '')
        const brief = String(row.brief ?? '')
        const aliases = aliasesOf(row)
        const hay = (name + ' ' + brief + ' ' + aliases.join(' ')).toLowerCase()
        let literalName = 0
        let termHits = 0
        let aliasHits = 0
        let bigramHits = 0
        if (name && sceneLower.includes(name.toLowerCase())) literalName = 1
        for (const term of terms) if (hay.includes(term.toLowerCase())) termHits += 1
        for (const alias of aliases) {
          const lower = alias.toLowerCase()
          if (lower && (sceneLower.includes(lower) || lower.includes(sceneLower))) aliasHits += 1
        }
        for (const gram of bigrams) if (hay.includes(gram)) bigramHits += 1
        const score = literalName * 8 + termHits * 3 + aliasHits * 4 + bigramHits
        return { row, score, hits: score, reasons: { literalName, termHits, aliasHits, bigramHits, graphNeighbor: 0, aliases } }
      }).filter((item) => item.score > 0)
      // 图谱邻接：命中项的一跳关系邻居加分，并作为候选进入上下文组装。
      const bonus = new Map()
      for (const item of scored.slice(0, Math.max(limit, 8))) {
        try {
          for (const relation of dao.listRelations(db, { groupId, sid: item.row.sid, limit: 24 })) {
            const otherSid = relation.source_sid === item.row.sid ? relation.target_sid : relation.source_sid
            if (!otherSid || otherSid === item.row.sid) continue
            bonus.set(otherSid, (bonus.get(otherSid) ?? 0) + 2)
          }
        } catch { /* 关系读取失败不影响字面召回 */ }
      }
      for (const item of scored) {
        const extra = bonus.get(item.row.sid) ?? 0
        if (extra > 0) { item.score += extra; item.hits = item.score; item.reasons.graphNeighbor = extra }
      }
      for (const [otherSid, extra] of bonus.entries()) {
        if (scored.some((item) => item.row.sid === otherSid)) continue
        const row = dao.getEntryBySidInGroup(db, otherSid, groupId)
        if (!row || row.deleted_at) continue
        scored.push({ row, score: extra, hits: extra, reasons: { literalName: 0, termHits: 0, aliasHits: 0, bigramHits: 0, graphNeighbor: extra, aliases: aliasesOf(row) } })
      }
      scored.sort((a, b) => b.score - a.score)
      baseScored = scored
      if (cache) {
        cache.set(cacheKey, cloneScored(scored))
        while (cache.size > 16) cache.delete(cache.keys().next().value)
      }
    }

    const items = []
    for (const item of baseScored) {
      const evaluated = evaluate(item.row, 'scene', { score: item.score, reasons: item.reasons })
      if (evaluated) items.push(evaluated)
    }
    items.sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)
      || String(a.row.name ?? '').localeCompare(String(b.row.name ?? ''), 'zh-CN')
      || String(a.row.sid ?? '').localeCompare(String(b.row.sid ?? ''), 'zh-CN'))
    for (const item of items.slice(0, limit)) commit(item)
    for (const item of items.slice(limit)) overflow.push(item)
  }
  if (picked.length === 0) {
    const rows = dao.listEntries(db, { groupId })
    throw wbError(CODES.NOT_FOUND, '没有可注入的设定：给 scene 关键词，或直接给 names / sids。', {
      hint: rows.length ? '先用 wb_list 看有哪些条目，再把本章相关的几个名字传进来。' : '这一组还没有条目。',
      data: {
        candidates: rows.slice(0, 20).map((row) => ({ sid: row.sid, name: row.name, displayId: displayId(row) })),
        filters: { audience, taskProfile, scope: scopeRequested, storyTime, ...stats },
      },
    })
  }

  const depth = Math.max(0, Math.min(2, Number(args.depth ?? 1)))
  if (depth >= 1 && picked.length > 0) {
    const seeds = picked.map((item) => item.row.sid)
    for (const sid of seeds) {
      if (picked.length >= limit) break
      for (const relation of dao.listRelations(db, { groupId, sid, limit: 40 })) {
        if (picked.length >= limit) break
        const otherSid = relation.source_sid === sid ? relation.target_sid : relation.source_sid
        if (seen.has(otherSid)) continue
        const row = dao.getEntryBySidInGroup(db, otherSid, groupId)
        if (row && !row.deleted_at) commit(evaluate(row, 'neighbor', { score: 2, reasons: baseReasons({ graphNeighbor: 2 }) }))
      }
    }
  }

  const edges = []
  if (withRelations) {
    for (const item of picked) {
      for (const relation of dao.listRelations(db, { groupId, sid: item.row.sid, limit: 60 })) {
        const otherSid = relation.source_sid === item.row.sid ? relation.target_sid : relation.source_sid
        if (!seen.has(otherSid)) continue
        const key = relation.source_sid + '|' + relation.core + '|' + relation.target_sid
        if (edges.some((edge) => edge.key === key)) continue
        edges.push({ key, ...relation })
      }
    }
  }

  const nameOf = (sid) => {
    const row = picked.find((item) => item.row.sid === sid)?.row
    return row ? row.name : sid
  }
  const render = (nodes, withEdge, briefMax) => {
    const lines = []
    for (const item of nodes) {
      const row = item.row
      lines.push('[' + displayId(row) + '] ' + row.name + '｜' + clip(briefOf(row), briefMax))
    }
    if (withEdge && edges.length) {
      lines.push('')
      for (const edge of edges) {
        const label = edge.label ? ':' + edge.label : ''
        lines.push(nameOf(edge.source_sid) + ' --[' + edge.core + label + ']--> ' + nameOf(edge.target_sid))
      }
    }
    return lines.join('\n')
  }

  let nodes = picked.slice(0, limit)
  let withEdge = withRelations
  let briefMax = 60
  let text = render(nodes, withEdge, briefMax)
  let tokens = estimateTokens(text)
  const dropped = { edges: 0, nodes: 0, briefs: 0 }

  if (tokens > budget && edges.length) {
    dropped.edges = edges.length
    withEdge = false
    text = render(nodes, withEdge, briefMax)
    tokens = estimateTokens(text)
  }

  while (tokens > budget && briefMax > 16) {
    briefMax = Math.max(16, Math.floor(briefMax / 2))
    dropped.briefs += 1
    text = render(nodes, withEdge, briefMax)
    tokens = estimateTokens(text)
  }

  while (tokens > budget && nodes.length > 1) {
    nodes = nodes.slice(0, Math.max(1, Math.floor(nodes.length / 2)))
    dropped.nodes += picked.length - nodes.length
    text = render(nodes, withEdge, briefMax)
    tokens = estimateTokens(text)
  }

  /* ── 截断 / yielded / 续读句柄 ── */
  const yieldedItems = [...picked.slice(nodes.length), ...overflow]
  const yielded = yieldedItems.map((item) => ({
    sid: item.row.sid,
    displayId: displayId(item.row),
    name: item.row.name,
    why: item.why,
    score: item.score ?? null,
    continuation: { tool: 'wb_read', detail: 'full', sid: item.row.sid },
  }))
  const yieldedSeen = new Set()
  const dedupedYielded = []
  for (const item of yielded) {
    if (yieldedSeen.has(item.sid)) continue
    yieldedSeen.add(item.sid)
    dedupedYielded.push(item)
  }
  // yielded 既是数组（可直接遍历/看长度），也带 count/nodes/sids 方便程序读取。
  dedupedYielded.count = dedupedYielded.length
  dedupedYielded.nodes = dedupedYielded.slice()
  dedupedYielded.sids = dedupedYielded.map((item) => item.sid)

  const anyBriefTrimmed = nodes.some((item) => clip(briefOf(item.row), briefMax) !== briefOf(item.row))
  const truncated = dropped.edges > 0 || dropped.briefs > 0 || dropped.nodes > 0
    || picked.length > nodes.length || overflow.length > 0 || anyBriefTrimmed
  const firstContinuation = dedupedYielded[0]?.continuation ?? (nodes[0] ? { tool: 'wb_read', detail: 'full', sid: nodes[0].row.sid } : null)
  const continuationHint = truncated && firstContinuation
    ? '输出已按预算/上限截断（dropped=' + JSON.stringify(dropped) + '，yielded=' + dedupedYielded.length + '）；细节用 ' + firstContinuation.tool + '{detail:"' + firstContinuation.detail + '", sid:"' + firstContinuation.sid + '"} 续读。'
    : null

  const filters = {
    taskProfile,
    scope: scopeRequested,
    audience,
    storyTime,
    profile: {
      id: taskProfile,
      priority: PROFILE_DEFS[taskProfile]?.priority ?? [],
      categories: PROFILE_DEFS[taskProfile]?.categories ?? {},
      note: 'taskProfile 权重叠加到混合检索分数；每个节点 reasons.taskProfile / profileSignals 可审计。',
    },
    visibility: {
      applied: restrictedAudience,
      policy: restrictedAudience ? 'filter' : 'allow-all',
      markers: ['正文: GM/秘密/保密/玩家不可见/player-hidden/gm-only', 'setting_graph tags: gm-only/secret/player-hidden'],
      filtered: stats.filteredByVisibility,
      hiddenTagCount: hiddenTags.size,
    },
    authority: {
      audienceRestricted: restrictedAudience,
      declarations: declarations.length,
      problematicDeclarations: problemDeclarations.length,
      filtered: stats.filteredByAuthority,
      skippedUnconfirmed: stats.skippedUnconfirmed,
      downgraded: stats.downgradedByAuthority,
      policy: restrictedAudience ? 'filter-unconfirmed-only / downgrade-mixed' : 'annotate-only',
    },
    scopeFilter: {
      requested: scopeRequested,
      kind: scopeInfo.kind,
      target: scopeInfo.target ?? null,
      enforced: Boolean(scopeInfo.enforced),
      ...(scopeInfo.allowed ? { allowed: scopeInfo.allowed } : {}),
      ...(scopeInfo.note ? { note: scopeInfo.note } : {}),
      filtered: stats.filteredByScope,
    },
    filtered: stats.filtered,
    filteredByVisibility: stats.filteredByVisibility,
    filteredByAuthority: stats.filteredByAuthority,
    skippedUnconfirmed: stats.skippedUnconfirmed,
    downgradedByAuthority: stats.downgradedByAuthority,
    filteredByScope: stats.filteredByScope,
  }

  const searchInfo = {
    mode: 'hybrid',
    factors: ['literal-name', 'terms', 'aliases', 'chinese-bigrams', 'graph-neighbors', 'taskProfile:' + taskProfile, 'audience:' + audience],
    explainable: true,
    taskProfile,
    scope: scopeRequested,
    audience,
    storyTime,
    cache: {
      version: SEARCH_CACHE_VERSION,
      extractor: SEARCH_EXTRACTOR_VERSION,
      hit: sceneCacheHit,
    },
  }

  const nodeList = nodes.map((item) => {
    const row = item.row
    const fullBrief = briefOf(row)
    const shownBrief = clip(fullBrief, briefMax)
    const nodeTruncated = truncated || shownBrief !== fullBrief
    return {
      sid: row.sid,
      displayId: displayId(row),
      name: row.name,
      brief: shownBrief,
      why: item.why,
      rev: row.current_rev ?? null,
      file: row.file ?? null,
      score: item.score ?? null,
      reasons: item.reasons ?? null,
      authority: item.authority ?? 'confirmed',
      warnings: Array.isArray(item.warnings) ? item.warnings : [],
      truncated: nodeTruncated,
      ...(nodeTruncated ? { continuation: { tool: 'wb_read', detail: 'full', sid: row.sid, displayId: displayId(row) } } : {}),
    }
  })

  return {
    text,
    tokens,
    budgetTokens: budget,
    nodes: nodeList,
    edges: withEdge ? edges.map((edge) => ({ from: nameOf(edge.source_sid), to: nameOf(edge.target_sid), core: edge.core, label: edge.label ?? null })) : [],
    dropped,
    yielded: dedupedYielded,
    truncated,
    continuationHint,
    taskProfile,
    scope: scopeRequested,
    audience,
    storyTime,
    filters,
    search: searchInfo,
    rules: [
      '这份注入只是"语义锚点"：描写具体细节前，必须用 wb_read 拿 UID 对应的正文，禁止凭空补设定。',
      '摘要里没有的内容一律视为未知；不确定就查，查不到就用模糊语言带过，不要编。',
      'AI 不得自行补设定：注入块只给锚点与分数，任何未在条目正文出现的事实都不能写进设定。',
    ],
    hint:
      tokens > budget
        ? '即便砍到最小仍超出预算：减少 names 数量，或调低 limit。'
        : '把 text 直接贴进任务书/章节指令开头；agent 需要细节时再按 displayId 调 wb_read。',
  }
}



