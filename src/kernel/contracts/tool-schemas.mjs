// 各工具的 parameters（标准 JSON Schema）。数量以本文件的 export 为准，注释里不写死。
// 设计说明、历史取舍与踩过的坑见 docs/代码解析.md#src-tool-schemas
// 可改：内部实现（重构 / 性能 / 注释）—— 改完跑 node scripts/check-syntax.mjs && node test/run.mjs。
// 不可改：工具名与参数、错误码、工作区目录名、台账与库结构字段；这些是对外契约（见 docs/守卫总表.md）。

export const READ = {
  type: 'object',
  properties: {
    detail: { type: 'string', enum: ['brief', 'full', 'children'], description: 'brief=只要简介；full=整条；children=子条目清单' },
    sid: { type: 'string', description: '条目 sid（优先）' },
    name: { type: 'string' },
    category: { type: 'string', description: '分类 id 或中文名：world/geography/species/organization/artifact/history/other' },
    subPath: { type: 'array', items: { type: 'string' } },
    fields: { type: 'array', items: { type: 'string' }, description: '只要这些字段：简介/详情/用户原文/AI 补充' },
    maxChars: { type: 'integer', description: '本次最多回多少字（默认 6000）' },
    range: { type: 'string', description: '行区间，如 "12-40"' },
  },
  required: ['detail'],
}

export const SEARCH = {
  type: 'object',
  properties: {
    q: { type: 'string' },
    category: { type: 'string' },
    mode: { type: 'string', enum: ['content', 'index'] },
    limit: { type: 'integer' },
    snippetChars: { type: 'integer' },
  },
}

export const WRITE = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['create', 'update', 'section', 'append', 'variant', 'write-set'], description: 'create/update/section 写正文；append 分片追加（≤2000 字）；variant 记并行想法；write-set 把同一目标多次写入合并为最终文档后一次提交。改名/换分类/批量搬/合并请用 wb_move（库操作归维护）。' },
    markdown: { type: 'string', description: '条目文档正文（第一行必须是「# 条目名」）' },
    alias: {
      type: 'array',
      items: {
        oneOf: [
          { type: 'string' },
          {
            type: 'object',
            properties: {
              alias: { type: 'string' }, kind: { type: 'string', description: 'old/alt/translation/nickname/abbreviation 等' },
              language: { type: 'string' }, culture: { type: 'string' }, time: { type: 'string' }, source: { type: 'string' },
              resolutionStatus: { type: 'string', enum: ['confirmed', 'distinct', 'uncertain'] },
              evidenceRefs: { type: 'array', items: { type: 'string' } }, relatedEntities: { type: 'array', items: { type: 'string' } },
              entityType: { type: 'string' },
            },
            required: ['alias'],
          },
        ],
      },
      description: '该条目的别名（同一实体的其他叫法，组内唯一，最多 8 个）：只加不删，写入落台账（action=alias）。可传字符串或含 kind/language/culture/time/source 等元数据的对象；用别名调 wb_read 不需要再带 category。',
    },
    reason: { type: 'string', description: '为什么改（必填，会进台账）' },
    sources: {
      type: 'array',
      description: 'action=merge：要合并进 target 的条目（[{sid}] 或 [{name,category}]）',
      items: {
        type: 'object',
        properties: { sid: { type: 'string' }, name: { type: 'string' }, category: { type: 'string' }, subPath: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    },
    targets: {
      type: 'array',
      description: 'action=move-batch：要搬的条目（[{sid,baseRev,newName?,category?,subPath?}]）',
      items: {
        type: 'object',
        properties: {
          sid: { type: 'string' },
          baseRev: { type: 'integer' },
          newName: { type: 'string' },
          category: { type: 'string' },
          subPath: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    },
    target: {
      type: 'object',
      properties: {
        sid: { type: 'string' },
        category: { type: 'string' },
        name: { type: 'string' },
        subPath: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    baseRev: { type: 'integer', description: '既有条目必填：先 wb_read 拿 rev' },
    operations: {
      type: 'array',
      description: 'action=write-set：同一目标的多步写入（先在内存合并为最终文档，再走同一套写前闸门；只提交一次）',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['create', 'update', 'section'] },
          markdown: { type: 'string' },
          anchor: { type: 'string' },
          baseRev: { type: 'integer' },
          reason: { type: 'string' },
          alias: { type: 'array', items: { type: 'string' } },
        },
        required: ['markdown'],
      },
    },
    mode: { type: 'string', enum: ['replace', 'section'], description: 'replace=整篇替换；section=只换 anchor 那个字段' },
    anchor: { type: 'string', description: 'mode=section 时的字段定位（如 详情 / 生理结构/详情）' },
    newName: { type: 'string', description: 'action=move：新条目名' },
    category: { type: 'string', description: 'action=move：新分类' },
    subPath: { type: 'array', items: { type: 'string' } },
    variant: {
      type: 'object',
      properties: { label: { type: 'string' }, rationale: { type: 'string' }, status: { type: 'string', enum: ['draft', 'adopted', 'rejected'] } },
      additionalProperties: false,
    },
    variantId: { type: 'string', description: 'action=variant：推进已有变体的状态（配 variant.status）' },
  },
  required: ['action', 'reason'],
}

export const DELETE = {
  type: 'object',
  properties: {
    reason: { type: 'string' },
    sid: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string' },
    subPath: { type: 'array', items: { type: 'string' } },
    baseRev: { type: 'integer', description: '改/删既有条目必填，取自 wb_read 的 rev' },
    hard: { type: 'boolean', description: 'true=真删（默认软删，可恢复）' },
    force: { type: 'boolean', description: '有子条目时也要删，就连带软删子树' },
  },
  required: ['reason'],
}

export const EXPORT = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['html', 'json', 'markdown'] },
    outDir: { type: 'string', description: '必填：解析后必须落在 成品/ 之内' },
    exclude: { type: 'array', items: { type: 'string' } },
  },
  required: ['format', 'outDir'],
}

export const MINDMAP = {
  type: 'object',
  properties: {
    format: { type: 'string', enum: ['html', 'mermaid', 'freemind', 'md', 'json'] },
    root: { type: 'string', description: '只画某一支（条目名或分类名）' },
    out: { type: 'string', description: '输出目录（默认 成品/）' },
  },
  required: ['format'],
}

export const VALIDATE = {
  type: 'object',
  properties: {
    scope: { type: 'string', enum: ['entry', 'chapter', 'impact'], description: 'entry=校验一条；chapter=校验整组；impact=按 setting_graph 列出改稿直接影响的条目（只读，不自动修改其他条目）' },
    sid: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string' },
    text: { type: 'string', description: '给一段候选正文一起校验（**不写盘**，用来"先验再写"）' },
    texts: {
      type: 'array',
      description: '批量写前预检：多条候选正文；每条 { fileName?, name?, text }，只做校验不写盘',
      items: {
        type: 'object',
        properties: {
          fileName: { type: 'string' },
          name: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['text'],
      },
    },
    strictness: { type: 'string', enum: ['normal', 'strict'] },
    depth: { type: 'integer', minimum: 1, maximum: 3, description: 'action=impact：多跳影响范围深度（1-3，默认 1）' },
  },
  required: ['scope'],
}

export const BRIEF = {
  type: 'object',
  properties: {
    scene: { type: 'string', description: '这一章/这一段的场景描述（会拆词后按 名称+简介 打分选节点）' },
    names: { type: 'array', items: { type: 'string' }, description: '直接点名的设定（优先于 scene）' },
    sids: { type: 'array', items: { type: 'string' }, description: '直接给 UID（displayId 或 sid）' },
    budgetTokens: { type: 'integer', description: '注入块预算（默认 800），超了先砍关系、再砍简介、最后砍节点' },
    depth: { type: 'integer', description: '邻居跳数：0=只给点名的；1=再带一跳相关（默认 1）；2=两跳' },
    withRelations: { type: 'boolean', description: '是否附带关系行（默认 true）' },
    limit: { type: 'integer', description: '最多注入多少个节点（默认 24）' },
    taskProfile: {
      type: 'string',
      enum: ['novel-dialogue', 'novel-plot', 'trpg-gm', 'trpg-player', 'game-design', 'worldbuilding'],
      description: '任务化检索画像（默认 worldbuilding）：novel-dialogue 优先人物/关系/说话风格/当前认知；novel-plot 优先事件/伏笔/冲突；trpg-gm 优先场景/NPC/规则/秘密；trpg-player 优先玩家可见线索并过滤 GM 秘密；game-design 优先机制/数值/依赖；worldbuilding 优先全局事实/关系/留白',
    },
    scope: { type: 'string', description: '上下文范围：global（默认）/ entry:<sid>（该条目及一跳关系邻居）/ group:<gid>' },
    audience: {
      type: 'string',
      enum: ['author', 'gm', 'player', 'reader'],
      description: '读者/可见性视角（默认 author；trpg-player 未显式给 audience 时默认 player）：player/reader 过滤标记为 GM 秘密/保密/player-hidden 的条目与仅引用未确认/失效声明的条目；author/gm 不过滤',
    },
    storyTime: { type: 'string', description: '故事时间点（可空；写入回执 filters 供上下文组装参考）' },
  },
}

export const RESTORE = {
  type: 'object',
  properties: {
    reason: { type: 'string' },
    sid: { type: 'string', description: '要恢复的条目 sid（优先）' },
    name: { type: 'string', description: '或按名称找回收站里的条目' },
    category: { type: 'string' },
    subPath: { type: 'array', items: { type: 'string' }, description: '和 name 一起用：限定子路径，避免同名条目认错' },
    trashFile: { type: 'string', description: '回收站里的具体文件（相对 草稿/），一般不填' },
  },
  required: ['reason'],
}

export const GROUPS = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'create', 'rename', 'archive', 'promote'] },
    gid: { type: 'string', description: 'rename / archive / promote 必填：要动哪个组' },
    name: { type: 'string', description: 'create 必填（组名）；rename 必填（新名字）' },
    dir: { type: 'string', description: '组目录名（省略=用组名）' },
    reason: { type: 'string', description: 'archive 必填：为什么归档（会进台账）；promote 可填为什么转正' },
  },
  required: ['action'],
}

export const SOURCES = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'check', 'text', 'relabel', 'declare', 'declarations'], description: 'list=列出已确认来源；check=查某个路径；text=读来源正文；relabel=父代理仅修正一条已确认来源的 role 标签；declare=记录来源声明级意图/权威元数据（不能自报 confirmed）；declarations=列出声明意图台账' },
    path: { type: 'string', description: 'action=check / text 时必填（相对工作区）' },
    role: { type: 'string', description: 'action=relabel 时必填：新的来源角色（如 user-material / assistant-restate / assistant-output）' },
    origin: { type: 'string', enum: ['author', 'collaborator', 'ai', 'unknown'], description: 'action=declare：是谁表达的' },
    intent: { type: 'string', enum: ['assertion', 'proposal', 'question', 'rejection', 'supersession', 'protected_blank', 'unknown'], description: 'action=declare：表达目的' },
    authority: { type: 'string', enum: ['provisional', 'disputed', 'superseded', 'unknown'], description: 'action=declare：当前权威状态（confirmed 只能由用户确认，工具不接受）' },
    scope: { type: 'string', description: 'action=declare：适用范围（默认 global）' },
    target: { type: 'string', description: 'action=declare：声明指向的条目 sid（可选）' },
    supersedes: { type: 'string', description: 'action=declare：本声明取代的旧声明 id（可选）' },
    note: { type: 'string', description: 'action=declare：备注/依据摘要' },
    reason: { type: 'string', description: 'action=relabel 时说明为什么修正；会写入审计' },
    from: { type: 'integer', description: 'action=text 的起始行（1 起）' },
    to: { type: 'integer', description: 'action=text 的结束行' },
    maxChars: { type: 'integer', description: 'action=text 最多回多少字（默认 12000）' },
    limit: { type: 'integer', description: 'list 最多返回多少条（默认 200）' },
    offset: { type: 'integer', description: 'list 起始偏移（默认 0）；配合 nextOffset 翻页' },
    fromChar: { type: 'integer', description: 'action=text 在选定行区间内从第几个字符开始（用于超长单行续读）' },
  },
  required: ['action'],
}

/* ───────── 2026-11-27 矩阵 v2 新增的 schema ───────── */

export const LIST = {
  type: 'object',
  properties: {
    group: { type: 'string', description: '组 gid（省略=当前组）' },
    category: { type: 'string', description: '只看某个分类（category_code）' },
    includeDeleted: { type: 'boolean', description: '连回收站里的一起列（默认否）' },
    limit: { type: 'integer', description: '每个分类最多列多少条（默认 500）' },
  },
}

export const STATUS = { type: 'object', properties: {} }

export const DRAFT_WRITE = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '草稿名（会变成 草稿/拆解/<组>/<名字>.md）' },
    text: { type: 'string', description: '草稿正文（≤512KB）。正文里要写清「来源路径#行区间」，否则写条目时会被判成没拆过' },
    mode: { type: 'string', enum: ['create', 'append', 'replace'], description: '默认 create：已存在就报错' },
    reason: { type: 'string', description: '为什么写这份草稿（可选）' },
  },
  required: ['name', 'text'],
}

export const DRAFT_READ = {
  type: 'object',
  properties: {
    name: { type: 'string', description: '省略=列清单；给了就读这一份' },
    entity: { type: 'string', description: '按实体取碎片：把名字/路径含该关键词的草稿全部拼回来（聚合阶段用这个，不要重读语料）' },
    range: { type: 'string', description: '行区间，如 "1-80"' },
    maxChars: { type: 'integer', description: '最多回多少字（默认 6000）' },
  },
}

export const MOVE = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['move', 'move-batch', 'merge'], description: 'move=改名/换分类；move-batch=批量；merge=合并两条' },
    atomic: { type: 'boolean', description: 'move-batch：true=整批 all-or-nothing（任一失败则回滚已完成的文件与数据库改动）；默认 false 保留单条失败不中断' },
    preview: { type: 'boolean', description: 'merge：true=只预览（将合并的来源、旧名/SID 重定向、关系迁移/自环丢弃计划），不写盘、不改库、不领票；默认 false 正式合并' },
    updateReferences: { type: 'boolean', description: 'merge：true=合并后把其他存活条目正文里的来源旧名/别名改写为合并目标名（逐条走 commitEntry/rev/台账）；默认 false 不改其他正文' },
    sid: { type: 'string', description: '要改的条目 sid（move 只认 sid）' },
    name: { type: 'string' },
    category: { type: 'string' },
    subPath: { type: 'array', items: { type: 'string' } },
    target: { type: 'object', description: '{sid|name|category}，与 sid 二选一' },
    newName: { type: 'string', description: '改名后的名字' },
    newCategory: { type: 'string', description: '换到哪个分类' },
    newSubPath: { type: 'array', items: { type: 'string' } },
    baseRev: { type: 'integer', description: '改/删既有条目必填，取自 wb_read 的 rev' },
    targets: { type: 'array', description: 'move-batch 的批量目标', items: { type: 'object' } },
    sources: { type: 'array', description: 'merge 的源条目', items: { type: 'object' } },
    reason: { type: 'string' },
  },
  required: ['reason'],
}

export const GRAPH_LINK = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['link', 'unlink', 'rebuild-mentions'], description: '建边 / 删边 / 重算提及（查邻居与统计用 wb_export_graph）' },
    source: { type: 'object', description: '{sid|name|category}；link 必填' },
    target: { type: 'object', description: '{sid|name|category}；link 必填' },
    relation: { type: 'object', description: '{core, label}；link 必填（core 是关系种类，label 可省）' },
    sid: { type: 'string', description: 'query 用' },
    depth: { type: 'integer', description: 'query 深度 1/2' },
    reason: { type: 'string', description: 'link 必填：为什么建这条边（会进台账）' },
  },
  required: ['action'],
}

export const GRAPH_EXPORT = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['export', 'query', 'stats'] },
    sid: { type: 'string', description: 'action=query：从哪个条目出发' },
    name: { type: 'string', description: 'action=query：也可以用条目名' },
    depth: { type: 'integer', description: 'action=query：跳数 1 或 2（默认 1）' },
    core: { type: 'string', description: 'action=query：只看某一种关系' },
    includeMention: { type: 'boolean', description: 'action=query：是否带上提及边（默认不带）' },
    limit: { type: 'integer', description: 'action=query：返回边数上限（默认 50）' },
    out: { type: 'string', description: '导出路径（必须落在 成品/ 内）' },
  },
}

export const LINEAGE = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['history', 'revision', 'timeline', 'all', 'entities'], description: 'history=修订列表；revision=某一版全文；timeline=这条条目的阶段时间线（给目标时默认）；all=整个组的时间线；entities=实体索引（锚点 SID/别名/旧 SID 重定向，可给 name/sid 定位）' },
    sid: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string' },
    fileName: { type: 'string', description: '面板传来的文件名（=sid）' },
    rev: { type: 'integer', description: 'action=revision：第几版' },
    limit: { type: 'integer' },
    all: { type: 'boolean', description: 'true=整个组的时间线（不给目标时也是它）' },
    out: { type: 'string', description: '给了就导出演变 Markdown 到该路径（必须落在 成品/ 内）' },
  },
}

export const TICKET = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['claim', 'renew', 'release', 'adjust', 'status'], description: 'claim=只领意图票（不能带正文）；renew=续票一次（需 progress）；release=退票；adjust=改意图；status=查看自己的票与队列' },
    targets: {
      type: 'array',
      description: 'claim：要处理的目标（[{file? sid? name? category? subPath? op? fields? baseRev? summary?}]）；同一文件一次只领一张票',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['entry', 'draft', 'group', 'manifest'], description: '目标种类：默认 entry=设定条目；draft=拆解草稿（name）；group=组级操作（gid，省略/ * = 新建组）；manifest=来源清单' },
          file: { type: 'string' },
          gid: { type: 'string' },
          sid: { type: 'string' },
          name: { type: 'string' },
          category: { type: 'string' },
          subPath: { type: 'array', items: { type: 'string' } },
          op: { type: 'string', enum: ['create', 'update', 'section', 'append', 'move', 'delete', 'restore', 'merge', 'alias'] },
          fields: { type: 'array', items: { type: 'string' } },
          baseRev: { type: 'integer' },
          summary: { type: 'string', description: '意图摘要（≤240 字），只描述打算改什么，不贴正文' },
        },
        additionalProperties: false,
      },
    },
    kind: { type: 'string', enum: ['entry', 'draft', 'group', 'manifest'], description: '目标种类：默认 entry；draft=草稿；group=组级；manifest=来源清单' },
    gid: { type: 'string' },
    file: { type: 'string', description: '目标文件（相对 设定/）；也可用 sid / name+category 定位' },
    sid: { type: 'string' },
    name: { type: 'string' },
    category: { type: 'string' },
    subPath: { type: 'array', items: { type: 'string' } },
    ticketId: { type: 'string', description: 'renew/release/adjust 使用的票号（来自 claim）' },
    reason: { type: 'string', description: 'release 的退票理由' },
    progress: { type: 'string', description: 'renew 必须给进度证明（例如已读最新 rev / 已校验哪些字段）' },
    intent: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['create', 'update', 'section', 'append', 'move', 'delete', 'restore', 'merge', 'alias'] },
        fields: { type: 'array', items: { type: 'string' } },
        baseRev: { type: 'integer' },
        summary: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  required: ['action'],
}
