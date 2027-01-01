    const TAB_SLOT = 'sidebar.right.pane.tab'
    const TITLE_SLOT = 'sidebar.right.pane.tab.title'
    const TAB_ID = 'buildwordbook/pane'
    const TAB_KIND = 'worldbook'

    const BASE_NAME = '世界全书助手'

const CLIENT_BUILD = '2027-01-01.17'

    const PHASE_LABEL = {
      idle: '未开始',
      workspace_ready: '工作区就绪',
      inventory_ready: '待确认清单已生成',
      confirmed: '已确认来源',
      task_ready: '任务书已生成',
    }

    const COPY_LAUNCH = 'launch'

const COPY_VERIFY = 'verify'

const LAST_FAIL_KEY = 'buildwordbook:last-fail'

function readLocalJson(key, fallback) {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem?.(key) : null
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

const ONBOARD_KEY = 'buildwordbook:onboarded'
function readOnboardFlag() {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem?.(ONBOARD_KEY) === '1'
  } catch {
    return false
  }
}
function markOnboardFlag() {
  try {
    window.localStorage?.setItem?.(ONBOARD_KEY, '1')
  } catch {

  }
}

const SPLASH_KEY = 'buildwordbook:splash'
    const SPLASH_VERSION = '2026-12-22.8'
/**
 * 开屏语言：真实浏览器里随机；测试/无 crypto 的环境固定中文（保证渲染断言确定）。
 * 想固定看某一页：控制台执行 `window.__WB_SPLASH_LANG__ = 'en'` 后刷新。
 */
function pickSplashLang() {
  try {
    const forced = window?.__WB_SPLASH_LANG__
    if (forced === 'zh' || forced === 'en') return forced
    if (window?.crypto && typeof window.crypto.getRandomValues === 'function') return Math.random() < 0.5 ? 'zh' : 'en'
  } catch {
    /* 拿不到 window 就按中文 */
  }
  return 'zh'
}
function readSplashFlag() {
  try {
    return typeof window !== 'undefined' ? window.localStorage?.getItem?.(SPLASH_KEY) : null
  } catch {
    return null
  }
}
function markSplashFlag() {
  try {
    window.localStorage?.setItem?.(SPLASH_KEY, SPLASH_VERSION)
  } catch {

  }
}

function explainStaleAction(text) {
  const message = String(text ?? '')
  if (!message.includes('未知的面板动作')) return text
  return `${message} —— 面板已更新、插件服务端还是启动时加载的旧代码：**重启 DSH（或重载插件）**后才认这个动作；这不是操作失误。`
}

const ONBOARD_STEPS = [
  {
    key: 'quick',
    emoji: '⚡',
    title: '插件快速使用',
    tip: '按六步走一遍',
    lead: '第一次用：按 检查工作区 → 智能导入 → 生成清单 → 提交确认 → 委托运行 → 查看产出 走一遍。',
    bullets: [
      '① 先点「检查工作区」把目录建齐；② 再把资料拖进「智能导入」，或直接放到 `大肥鱼仓库/<组>/投递/`（默认组 `大肥鱼仓库/未分组/投递/`）；链接可一次粘贴多条，或写进同组 `分享链接/链接清单.txt`。',
      '③ 点「生成清单」；④ 展开「待确认清单」核对来源与角色，勾好本次要处理的项后点「提交确认」。来源清单是后续「用户原文」的唯一判层依据。',
      '⑤ 到 ② 执行：选运行方案（轻量/全量/增量）；按需勾选整理专家/优化专家；需要时勾选复核确认；点「委托并运行任务」让面板发言并唤醒 agent（异常时用「生成并复制指令」兜底）。',
      '⑥ agent 写完后点「刷新」，在 ③ 产出打开世界书/设定文档/思维导图/知识图谱；有优化台账时从第一行「用户裁决」进入二级页逐条处理。',
    ],
  },
  {
    key: 'load',
    emoji: '📥',
    title: '载入区讲解',
    tip: '先建目录，再导入与确认',
    lead: '① 载入区只做四件事：检查工作区 → 智能导入 → 生成清单 → 提交确认。',
    bullets: [
      '检查工作区：幂等建齐目录，不删文件；先做这一步，后面的导入与清单才有地方落。',
      '智能导入：支持拖文件、一次粘贴多条链接、顺手新建语料组；文件复制进 `大肥鱼仓库/<组>/投递/`，链接进入同组 `分享链接/链接清单.txt`。',
      '生成清单：扫描仓库后打开待确认清单；每条标出 新增/历史、角色、体量与引用情况，这一步只出清单，不写设定。',
      '待确认清单：可全选本组、新建组、拖动归类（只改归类不动文件）；历史项默认已勾选，取消勾选已确认项 = 撤销；角色决定它算用户侧还是 AI 侧。',
      '提交确认：写入 `来源清单.json`、引用台账与来源核对表；清单保持并集，后续可继续增量确认新增来源。',
    ],
  },
  {
    key: 'run',
    emoji: '🚀',
    title: '执行区讲解',
    tip: '先看概览，再选方案与专家',
    lead: '② 执行区先看概览，再选方案/专家，最后委托 agent；面板只负责发任务，不替 agent 写。',
    bullets: [
      '执行概览：清单状态、当前时段、价格预期（最低–最高）、实际开销、待处理量、文件状态；底部状态行可点击展开/定位。',
      '风险与复核卡：只在启用专家、全量已有条目或存在待确认清单时出现；只讲风险与清单提醒，不重复概览里的固定信息。',
      '运行方案：轻量（节省开销，不保证权威）/ 全量（全部功能开启）/ 增量（对已有项目只处理新增或变化；本地还没有产物时会自动按全量执行）。',
      '专家与委托：全量/增量可勾选设定整理专家/优化专家（轻量不启用）；启用专家或全量已有条目时，必须先勾选「我已复核整理方案与断言卡」；点「委托并运行任务」只发一次、不自动接力，要停就在会话里停止。',
      '生成并复制指令：委托不可用时的兜底；同样生成任务书并绑定目标组，但不发言，需要你复制到当前会话发送。',
      'Host 监控与系统审计合并在一张折叠卡；系统审计只读聚合专家/权限/恢复/预检事件，不替代诊断日志。',
    ],
  },
  {
    key: 'output',
    emoji: '📦',
    title: '产出区讲解',
    tip: '先裁决，再看四格产物',
    lead: '③ 产出区：第一行用户裁决，下面四格产物，再往下是可选校验。',
    bullets: [
      '用户裁决：③ 产出第一行进入「台账与裁决」二级页；页签 1 = 设定优化工作台账，页签 2 = 用户裁决清单。',
      '世界书 / 设定文档 / 思维导图 / 知识图谱：每行显示数量与打开/重新生成入口；成品都在对应组的 `成品/` 目录。',
      '用户裁决清单：每条必须由你选择 A/B/C/D 或语义选项；D / 自定义必须填写说明；确认整份后 Host 才会把裁决交回 agent。',
      '设定校验（功能开启后出现）：复制校验指令给 agent 跑 `wb_validate`；面板只给指令，不在面板里跑 agent。',
      '面板不会自动刷新：agent 写完或导出后，点顶栏「刷新」。',
    ],
  },
  {
    key: 'recipe',
    emoji: '🧩',
    title: '想要什么样的设定集？',
    tip: '先定目标，再配方案与提示词',
    lead: '第五页不讲按钮，只讲“我想做哪种书，该怎么配”。下面用一个具体例子。',
    bullets: [
      '例子：你有 3 篇小说稿 + 世界观笔记，想做一本可查的角色/事件设定集，并要求角色关系清楚、前后矛盾处先停下来问你。',
      '来源与角色：检查工作区 → 智能导入 → 生成清单；小说正文标 user-material，AI 旧稿标 assistant-restate/assistant-output；确认后提交。',
      '方案与专家：② 执行选「全量运行」开启整理+优化专家（已有稳定大库只想补新章时改选「增量运行」）；勾选复核方案卡。',
      '提示词：设置 → 提示词，写一句“先梳理时间线与角色关系；冲突处停下让我裁决，不要静默改写”；按需要加「强调详细 / 强调关系 / 强调来源 / 强调精简」标签。',
      '委托与裁决：点「委托并运行任务」；整理专家先清洗来源，优化专家再查重复/冲突/缺口。完成后刷新；若有优化台账，从「用户裁决」逐条选择（冲突项选方案，选不下就选 D 写自定义说明），确认后再让 agent apply。',
      '最后在 ③ 产出打开世界书、设定文档、思维导图、知识图谱；想让设定集更偏“规则书”就加强规则/约束，偏“小说设定集”就加强时间线/人物关系。',
    ],
  },
]
function rememberFailure(detail) {
  try {
    if (typeof window === 'undefined') return
    window.localStorage?.setItem?.(LAST_FAIL_KEY, JSON.stringify({ at: new Date().toISOString().slice(11, 19), ...detail }))
  } catch {

  }
}

const readLastFailure = () => readLocalJson(LAST_FAIL_KEY, null)
function clearLastFailure() {
  try {
    window.localStorage?.removeItem?.(LAST_FAIL_KEY)
  } catch {

  }
}

    const ROLE_OPTIONS = [
      ['user-material', '用户资料'],
      ['assistant-restate', 'AI 整理'],
      ['assistant-output', 'AI 输出'],
      ['assistant-reasoning', 'AI 推理'],
      ['conversation', '对话记录'],
      ['exclude', '排除'],
    ]

    const RETIRED = {
      estimate: '2.1 不做 token / 费用预估：峰谷时段与计费规则整体移除。',
      check_offpeak: '2.1 移除了峰谷时段与计费规则。',
      prompt: '2.1 的生成指令由插件自带的 SKILL 与工具契约承担，不再往工作区存提示词。',
      defer: '2.1 没有「择期执行」状态机。',
      run: '旧的 2.0 run 动作已退役；面板发言使用 delegate 动作（以 worldbook 身份向当前会话发言一次，不冒充用户）。',
      store_import: '旧库导入走 scripts/migrate-2.1.0.mjs（旁路库 + 影子校验 + 切换），面板不执行。',
      clear_temp_docs: '草稿/ 里是被拒收与截断抢救的原文 —— 删它等于删证据。',
      export_entry: '2.1 只导出整组（单条导出会绕开校准与台账）：单条 txt 直接在 `大肥鱼工作室/<组>/设定/` 里。',
      export_ai_library: 'AI文库是 2.0 施工里的死码，2.1 不保留。',
    }

    

    const SESSION_ATTR = '[data-sidebar-right-session]'

    function domSessionId(el) {
      try {
        const owner = el && el.closest ? el.closest(SESSION_ATTR) : null
        const id = owner && owner.dataset ? owner.dataset.sidebarRightSession : null
        return typeof id === 'string' && id !== '' ? id : null
      } catch {
        return null
      }
    }

    let SESSION_ID = null

    function staleReasonText(result, state) {
      const code = result?.code ?? state?.errorCode ?? ''
      const http = result?.httpStatus ?? 0
      const detail = result?.message ?? state?.error ?? ''
      if (http === 401 || code === 'UNAUTHORIZED') return '原因：未登录/会话失效 —— 先在本窗口重新登录，再刷新。'
      if (http === 404 || code === 'NOT_FOUND' || code === 'INVALID_ACTION') {
        return '原因：宿主还没加载新版插件（路由 404）—— 重启 DSH 后再刷新。'
      }
      if (code === 'WORKSPACE_UNRESOLVED') return '原因：没定位到工作区 —— 把这个会话开在世界书工作区目录里，或点「检查工作区」。'
  if (code === 'AGENT_UNAVAILABLE') {
    return '原因：当前会话没有活动中的 agent，面板无法发言 —— 先在 DSH 里打开并激活这个会话，再点「委托并运行任务」；也可以点「生成并复制指令」后手动粘贴。'
  }
  if (code === 'EXPERT_UNAVAILABLE') {
    return '原因：专家 preset 或子代理服务当前不可用 —— 确认 DSH 已重启/重载本插件并启用 subagent；也可以取消专家勾选后走保障模式或手动任务。'
  }
      if (code === 'FEATURE_DISABLED') return '原因：相关能力被关掉了 —— 去「设置 → 面板设置 → 能力开关」里打开。'
      if (detail) {
        const meta = [http ? `HTTP ${http}` : null, result?.ms ? `${result.ms}ms` : null]
          .filter(Boolean)
          .join(' · ')
        return `原因：${detail}${code ? `（${code}）` : ''}${meta ? `〔${meta}〕` : ''}`
      }
      const raw = result?.body ? ` 原始响应：${String(result.body).slice(0, 120)}` : ''
      const why = result?.error ? ` 错误原文：${String(result.error).slice(0, 160)}` : ''
      const authHint =
        Number(result?.httpStatus) === 401
          ? '这是**鉴权没过**：请求被拦在插件路由之前（401 unauthorized）。请用 DSH 给出的那个带 token 的地址打开页面，别自己手敲 127.0.0.1 端口。'
          : '宿主可能还没重启，或插件没加载（重启 DSH 后再点刷新）。'
      return `原因：请求发出去了但没有拿到可用数据（${result?.httpStatus ? `HTTP ${result.httpStatus}` : '无响应'}${result?.ms ? ` · ${result.ms}ms` : ''}）。${authHint}${why}${raw}`
    }

    let SEEN_SESSION = null
    /** 每个会话记住最近一次「运行方案 / 专家 / 目标组」选择，面板重挂时不回默认。 */
    const RUN_PREFS = new Map()

    function splitDocBlocks(text) {
      const lines = String(text ?? '').split(/\r?\n/)
      const blocks = []
      const FIELD_RE = /^(简介|详情|用户原文|来源|AI\s?补充)\s*[：:]\s*(.*)$/

      let cur = null
      let field = null

      const pushField = (name, from) => {
        field = { kind: 'field', name, from, to: from, lines: [] }
        cur.fields.push(field)
      }

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const no = i + 1

        if (/^#\s+/.test(line)) {
          cur = { kind: 'entry', name: line.replace(/^#\s+/, '').trim(), from: no, to: no, fields: [], lead: [] }
          blocks.push(cur)
          field = null
          continue
        }
        if (/^##\s+/.test(line)) {
          cur = { kind: 'child', name: line.replace(/^##\s+/, '').trim(), from: no, to: no, fields: [], lead: [] }
          blocks.push(cur)
          field = null
          continue
        }
        if (!cur) continue
        cur.to = no
        const m = FIELD_RE.exec(line)
        if (m) {
          const raw = m[1].replace(/\s/g, '')
          const name = raw === '来源' ? '用户原文' : raw === 'AI补充' ? 'AI 补充' : raw
          pushField(name, no)
          field.lines.push(m[2])
          continue
        }
        if (field) {
          field.lines.push(line)
          field.to = no
        } else {
          cur.lead.push(line)
        }
      }

      for (const b of blocks) {
        for (const f of b.fields) {
          while (f.lines.length && f.lines[0].trim() === '') f.lines.shift()
          while (f.lines.length && f.lines[f.lines.length - 1].trim() === '') f.lines.pop()
        }
        b.fields = b.fields.filter((f) => f.lines.length > 0)
      }
      return blocks
    }

    function renderFieldLines(lines) {
      const out = []
      let buf = []
      const flush = () => {
        if (!buf.length) return
        out.push(h('p', { className: 'wb-prose', key: `p${out.length}` }, buf.join('\n')))
        buf = []
      }
      for (const line of lines) {
        const t = line.trim()
        if (t.startsWith('>')) {
          flush()
          out.push(h('div', { className: 'wb-quote', key: `q${out.length}` }, t.replace(/^>\s?/, '')))
          continue
        }

        if (/^https?:\/\/\S+$/.test(t) || /^[^\s].*#\d+/.test(t) || /\.(txt|md|docx|html?|jsonl|zip)$/i.test(t)) {
          flush()
          out.push(h('code', { className: 'wb-locator', key: `l${out.length}` }, t))
          continue
        }
        buf.push(line)
      }
      flush()
      return out
    }

    function renderDocBlock(b, key) {
      const badge = h('span', { className: 'wb-lines', title: '在文件里的行区间（改的时候直接说第几行）' }, `L${b.from}-${b.to}`)
      if (b.kind === 'field') {
        return h(
          'div',
          { className: 'wb-fieldBlk', key },
          h('span', { className: 'wb-fieldBlkName' }, b.name),
          ...renderFieldLines(b.lines),
          badge,
        )
      }
      return h(
        'div',
        { className: 'wb-blk', key },
        h(
          'div',
          { className: 'wb-blkHead' },
          h('span', { className: `wb-blkName${b.kind === 'child' ? ' sub' : ''}` }, b.name),
          badge,
        ),
        b.lead.length ? h('p', { className: 'wb-prose' }, b.lead.join('\n')) : null,
        ...b.fields.map((f, i) => renderDocBlock(f, `${key}-f${i}`)),
      )
    }

    function mergeResult(prev, next) {
      if (!prev) return next
      if (!next) return prev
      const out = { ...next }
      for (const k of Object.keys(prev)) {
        if (out[k] === undefined) out[k] = prev[k]
      }
      return out
    }

