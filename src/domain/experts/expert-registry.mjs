// 专家注册表（2026-12-22）：面板专家卡、Host 编排和权限共用同一份元数据。
// 未来新增专家只在这里（或由 Host 通过 registerExpert）登记，不改面板硬编码。
export const EXPERT_REGISTRY_VERSION = 1

const EXPERTS = [
  {
    id: 'worldbook-curator',
    slug: 'curator',
    role: 'curator',
    name: '世界书 · 设定整理专家',
    description: '从用户原始语料清洗整理出规范设定文档；不做结构层判断。',
    order: 90,
    child: 'curator.mjs',
    panel: true,
    defaultEnabled: false,
    keepAlive: 'capacity',
  },
  {
    id: 'worldbook-optimizer',
    slug: 'optimizer',
    role: 'optimizer',
    name: '世界书 · 设定优化专家',
    description: '基于已产出 canon 处理框架、冲突、claim 与使用手册；只产出提案/台账，不改 canon。',
    order: 91,
    child: 'optimizer.mjs',
    panel: true,
    defaultEnabled: false,
    keepAlive: 'always',
  },
  {
    id: 'worldbook-optimizer-helper',
    slug: 'optimizer-helper',
    role: 'helper',
    name: '世界书 · 优化推演助手',
    description: '优化专家派生的一次性只读推演助手：读 canon/证据，返回分析文档；完成后释放。',
    order: 92,
    child: 'optimizer-helper.mjs',
    panel: false,
    defaultEnabled: false,
    keepAlive: 'none',
  },
  {
    id: 'worldbook-completer',
    slug: 'completer',
    role: 'completer',
    name: '世界书 · 设定补齐专家',
    description: '独立生成角色；仅在用户确认补完方向并授权后由父代理启动，按批准范围补完 canon。',
    order: 93,
    child: 'completer.mjs',
    panel: false,
    defaultEnabled: false,
    keepAlive: 'none',
  },
  {
    id: 'worldbook-source-reader',
    slug: 'source-reader',
    role: 'source-reader',
    name: '世界书 · 来源拆块助手',
    description: '内部只读来源拆块助手：按限定的来源与行区间读取，只产出带精确行区间的草稿；不写 canon、不裁决、不启动子代理。',
    order: 94,
    child: 'source-reader.mjs',
    panel: false,
    defaultEnabled: false,
    keepAlive: 'none',
  },
  {
    id: 'worldbook-enhancement-page-builder',
    slug: 'enhancement-page-builder',
    role: 'enhancement-page-builder',
    name: '世界书 · 增强页构建助手',
    description: 'curator 专属的增强页草稿构建子代理：按指定 page_id/profile/base_rev 写增强页草稿；不改基座 canon、不裁决跨页冲突。',
    order: 95,
    child: 'enhancement-page-builder.mjs',
    panel: false,
    defaultEnabled: false,
    keepAlive: 'none',
  },
]

const REGISTRY = new Map(EXPERTS.map((expert) => [expert.id, { ...expert }]))

export function registerExpert(expert) {
  const id = String(expert?.id ?? '').trim()
  if (!id) throw new Error('专家注册需要 id')
  REGISTRY.set(id, { ...(REGISTRY.get(id) ?? {}), ...expert, id })
  return REGISTRY.get(id)
}

export function listExperts({ panel = undefined, includeReserved = false } = {}) {
  return [...REGISTRY.values()]
    .filter((expert) => includeReserved || !expert.reserved)
    .filter((expert) => panel === undefined || Boolean(expert.panel) === Boolean(panel))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .map((expert) => ({ ...expert }))
}

export function expertByRole(role) {
  const wanted = String(role ?? '').trim()
  for (const expert of REGISTRY.values()) {
    if (expert.role === wanted || expert.slug === wanted || expert.id === wanted) return { ...expert }
  }
  return null
}

export function expertPanelList() {
  return listExperts({ panel: true }).map(({ id, slug, role, name, description, defaultEnabled, order }) => ({
    id,
    slug,
    role,
    name,
    description,
    defaultEnabled,
    order,
  }))
}

export function presetDefinitions() {
  return listExperts({ includeReserved: true })
    .filter((expert) => expert.child && !expert.reserved)
    .map((expert) => ({
      id: expert.id,
      name: expert.name,
      description: expert.description,
      order: expert.order,
      child: expert.child,
      role: expert.role,
    }))
}
