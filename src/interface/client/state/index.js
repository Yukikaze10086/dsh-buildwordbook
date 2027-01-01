    const TAB_SLOT = 'sidebar.right.pane.tab'
    const TITLE_SLOT = 'sidebar.right.pane.tab.title'
    const TAB_ID = 'buildwordbook/pane'
    const TAB_KIND = 'worldbook'

    const BASE_NAME = '世界全书助手'

const CLIENT_BUILD = '2027-01-01.16'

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
    key: 'import',
    emoji: '📥',
    title: '导入',
    tip: '先把料交给我',
    lead: '第一步：先把资料交给我——文件、链接都可以，先别急着研究设置。',
    bullets: [
      '把文件拖进「智能导入」，或直接放到 `大肥鱼仓库/<组>/投递/`（默认组是 `大肥鱼仓库/未分组/投递/`）；链接可一次粘贴多条，或写进同组 `分享链接/链接清单.txt`。',
      '点「检查工作区」建齐目录，再点「生成清单」；每份来源会标出 新增/历史、角色与体量。',
      '展开「待确认清单」核对来源：勾选本次要处理的项（历史项默认已勾选），确认角色后点「提交确认」。这份来源清单是后续「用户原文」的唯一判层依据。',
    ],
  },
  {
    key: 'panel',
    emoji: '🧭',
    title: '面板介绍',
    tip: '按 ① 载入 → ② 执行 → ③ 产出 走',
    lead: '第二步：面板已经按流程排好，你只要从上往下走。',
    bullets: [
      '① 载入：检查工作区 → 智能导入 → 生成清单 → 提交确认；步骤条会高亮当前一步，旁边会提示下一步该点哪里。',
      '② 执行：先看执行概览（清单状态、峰谷时段、价格预期、文件状态）；再选运行方案（轻量/全量/增量）与专家；需要时勾选复核确认；最后「委托并运行任务」或「生成并复制指令」。',
      '③ 产出：第一行「用户裁决」进入台账与裁决二级页；下面四格是世界书 / 设定文档 / 思维导图 / 知识图谱；成品在各自的「成品」目录。',
      '顶栏：引导 · 刷新 · 世界书 · 设置；点顶部「世界全书助手」回首页，双击重看开屏。面板不会自动刷新，agent 写完记得点「刷新」。',
    ],
  },
  {
    key: 'settings',
    emoji: '⚙️',
    title: '设置介绍',
    tip: '这本书要多严，你说了算',
    lead: '第三步：设置页四张卡，分别管“怎么写、开什么能力、面板怎么表现”。',
    bullets: [
      '提示词：决定任务书里注入什么；显示框空 = 使用默认提示词，标签可追加口径；保存 / 恢复 / 清空都在本页，未保存的草稿不会生效。',
      '基础设置管引用原文、引用拓展、思维导图、链接拆解、拆解生成；高级设置管知识图谱、设定演变、设定校验、放开限制，并同步写入工作区能力开关。',
      '面板设置管高峰期警告、工作日志、自动打开、版本迁移、能力开关、维护仓库、诊断信息等；设置统一保存在服务侧，换浏览器也一致。',
    ],
  },
  {
    key: 'run',
    emoji: '🚀',
    title: '开始使用',
    tip: '把任务交给 agent',
    lead: '第四步：选好运行方案，把任务交给 agent；你负责确认来源和裁决，agent 负责写。',
    bullets: [
      '在 ② 执行 选择 轻量/全量/增量，按需勾选整理专家/优化专家；启用专家或全量已有条目时，必须先勾选「我已复核整理方案与断言卡」。',
      '点「委托并运行任务」，面板会以「世界全书助手」身份在当前会话发言并唤醒 agent；控件异常时用「生成并复制指令」兜底。任务书明细写在 `<组>/工作区/任务书.md`。',
      'agent 写完后点「刷新」看 ③ 产出；专家给出优化台账时，进入「台账与裁决」处理「用户裁决」：每条都要选择，D 选项要写自定义说明。',
      '处理不了就停下：校验不过、需要删除/合并/归档、来源不明确，都先回到面板确认；不静默改写，也不伪造用户原文。',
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

