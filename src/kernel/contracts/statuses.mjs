// 2.2.1 WP-01：既有状态词表（只收录当前已有值，不新增枚举）。
export const PROPOSAL_STATUSES = Object.freeze(['observed', 'proposed'])
export const GRAPH_STATUSES = Object.freeze(['observed', 'proposed', 'confirmed', 'deprecated'])
export const CURATOR_COVERAGE_STATUSES = Object.freeze(['extracted', 'non-setting', 'process-omitted', 'duplicate', 'pending', 'blocked'])
export const CURATOR_COVERAGE_CLOSED_STATUSES = Object.freeze(['extracted', 'non-setting', 'process-omitted', 'duplicate'])
export const OPTIMIZER_COVERAGE_STATUSES = Object.freeze(['clean', 'flagged', 'deferred', 'out-of-scope'])
export const OPTIMIZER_DISPOSITIONS = Object.freeze(['confirmed', 'dismissed', 'needs-user'])
export const GAP_CONCLUSION_STATUSES = Object.freeze(['required-gap', 'optional-gap', 'intentional-gap-suspected', 'uncertain'])
export const EVOLUTION_CONCLUSION_STATUSES = Object.freeze(['evolution-observed', 'impact-risk', 'intentional-change', 'uncertain'])
export const EVOLUTION_CHANGE_KINDS = Object.freeze(['added', 'modified', 'removed', 'moved', 'merged', 'other'])
export const PAGE_PROFILES = Object.freeze(['trpg_module', 'trpg_rulebook', 'game_setting', 'novel_setting'])
export const PAGE_RUNTIME_KINDS = Object.freeze(['trpg_state_machine'])
export const PLAYER_VISIBILITIES = Object.freeze(['player_visible', 'player_handout', 'reader_visible'])

export const SEMANTIC_AUDIT_STATUSES = Object.freeze(['clear', 'findings', 'uncertain', 'not-applicable'])
export const SEMANTIC_AUDIT_SEVERITIES = Object.freeze(['low', 'medium', 'high'])
export const SEMANTIC_AUDIT_CERTAINTIES = Object.freeze(['confirmed', 'inferred', 'uncertain'])
export const CURATOR_SEMANTIC_AUDIT_CATEGORIES = Object.freeze(['terminology-disambiguation', 'intent-authority', 'fidelity-risk', 'protected-blank'])
export const OPTIMIZER_SEMANTIC_AUDIT_CATEGORIES = Object.freeze(['fact-conflict', 'condition-difference', 'narrative-tension', 'necessary-gap', 'balance', 'numeric-rule-conflict', 'character-consistency', 'foreshadowing', 'timeline', 'trpg-runnability', 'game-system-dependency', 'protected-blank'])
export const SEMANTIC_AUDIT_CATEGORY_LABELS = Object.freeze({
  'terminology-disambiguation': '术语与实体消歧',
  'intent-authority': '声明意图与权威性',
  'fidelity-risk': '整理保真与条件风险',
  'protected-blank': '有意留白保护',
  'fact-conflict': '事实冲突',
  'condition-difference': '条件差异',
  'narrative-tension': '叙事张力',
  'necessary-gap': '必要缺口',
  'balance': '平衡问题',
  'numeric-rule-conflict': '数值与规则冲突',
  'character-consistency': '人物一致性',
  'foreshadowing': '叙事伏笔',
  'timeline': '世界时间线',
  'trpg-runnability': 'TRPG 可运行性',
  'game-system-dependency': '游戏系统依赖',
})
