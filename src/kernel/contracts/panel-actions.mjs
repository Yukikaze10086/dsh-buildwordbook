// 2.2.1 WP-01：面板动作、过程别名、只读动作、能力开关顺序的单一来源。
export const PIPELINE_ALIASES = Object.freeze({
  scan: 'scan',
  scan_sources: 'scan',
  confirm: 'confirm',
  task: 'task',
  pipeline: 'pipeline',
  delegate: 'delegate',
  delegate_cancel: 'delegate_cancel',
  import: 'import',
  settings: 'settings',
  progress: 'progress',
  check: 'check',
  regroup: 'regroup',
  onboarding: 'onboarding',
})

export const PANEL_ACTIONS = Object.freeze([
  'status', 'list', 'read', 'write', 'delete', 'export', 'validate', 'features', 'groups', 'locate',
  'revisions', 'adjudicate', 'migrate', 'catalog', 'ai_info', 'page', 'applyPlan', 'optimizerSignal',
  'applyGrant', 'applyExecute', 'completerGrant', 'modelSelect', 'declarations',
])

export const READONLY_PANEL_ACTIONS = Object.freeze([
  'status', 'list', 'read', 'locate', 'features', 'groups', 'validate', 'revisions', 'catalog', 'applyPlan',
])

export const FEATURE_ORDER = Object.freeze(['read', 'search', 'write', 'delete', 'append', 'export', 'mindmap', 'graph', 'evolution', 'validate'])
