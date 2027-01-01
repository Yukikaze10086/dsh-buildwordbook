      const sessionId = props?.sessionId ?? null
      if (sessionId && sessionId !== SESSION_ID) SESSION_ID = sessionId

      const [elRef] = React.useState(() => ({ current: null }))
      const rootRef = (el) => {
        elRef.current = el ?? null
      }

      // DSH 0.4：槽位注入的 props.sessionId 是主路径；DOM data 属性仅是旧宿主回退，避免多个保活面板串会话。
      const sidOf = () => sessionId ?? domSessionId(elRef.current) ?? SESSION_ID

      const [workspaceRef] = React.useState(() => ({ current: null }))

      const send = (action, extra = {}) =>
        callAction(
          action,
          {
            cwd: workspaceRef.current ?? undefined,
            ...extra,
          },
          sidOf(),
        )

      const liveSession = domSessionId(elRef.current)
      const selectionKey = String(sessionId ?? liveSession ?? SESSION_ID ?? 'default')
      const savedRunPrefs = RUN_PREFS.get(selectionKey) ?? null

      const [state, setState] = React.useState({ busy: null, error: null, phase: 'idle', result: null })

      const [live, setLive] = React.useState(null)

      const [, setClockTick] = React.useState(0)

      const heartbeatRef = React.useRef(null)
      const lastProgressSnapRef = React.useRef(null)

      /**
       * 面板设置（2026-12-05 用户裁决：**服务侧统一保存，全局一份**）。
       *
       * 以前设置只写浏览器 localStorage：面板看着"开着"，但 agent 读的是工作区
       * `settings.json` / `features.json`（复位工作区就丢了）→ 回落默认全关，
       * 于是出现"面板明明开着、agent 说没开"。现在只有**一个写入口**：
       * `send('settings', { patch })` → 服务端原子写 settings.json + 联动 features.json
       * （并在数据目录留一份镜像）。localStorage 不再读写。
       */
      const [localSettings, setLocalSettings] = React.useState({})

      /** 打开面板时从服务端拉一次真实设置（浏览器缓存里没有权威值）。 */
      const loadServerSettings = React.useCallback(async () => {
        try {
          const data = await send('settings')
          const p = pickPayload(data) ?? data ?? {}
          if (p?.ok === false) return
          const next = p?.settings ?? p?.result?.settings ?? null
          if (next && typeof next === 'object') setLocalSettings(next)
        } catch {
          /* 拉不到就用回执里已有的 settings，UI 不会空 */
        }
      }, [])

      const patchLocalSettings = React.useCallback((patch) => {
        setLocalSettings((prev) => ({ ...prev, ...patch }))
        void (async () => {
          try {
            const data = await send('settings', { patch })
            const p = pickPayload(data) ?? data ?? {}
            if (p?.ok === false) {
              setNotice(`设置没存上：${p.error ?? p.message ?? '未知原因'}`)
              return
            }
            if (p?.settings && typeof p.settings === 'object') setLocalSettings(p.settings)
          } catch (error) {
            setNotice(`设置没存上：${error?.message ?? String(error)}`)
          }
        })()
      }, [])
      const [syncInfo, setSyncInfo] = React.useState(null)

      const [probeInfo, setProbeInfo] = React.useState(null)
      const [probeBusy, setProbeBusy] = React.useState(false)
      const [checked, setChecked] = React.useState({})

      const [roles, setRoles] = React.useState({})

      const [inventoryOpen, setInventoryOpen] = React.useState(false)

      const [openGids, setOpenGids] = React.useState([])

      const shellRef = React.useRef(null)
      const loadEndRef = React.useRef(null)
      const bodyScrollRef = React.useRef(null)
      const [sheetTop, setSheetTop] = React.useState(0)

      React.useEffect(() => {
        const last = openGids[openGids.length - 1]
        if (!last) return
        try {
          const el = typeof document !== 'undefined' ? document.getElementById(`wb-inv-${last}`) : null
          if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
        } catch {

        }
      }, [openGids.join(',')])

      const [runMode, setRunMode] = React.useState(() => savedRunPrefs?.runMode ?? 'full')
      const [planConfirmed, setPlanConfirmed] = React.useState(false)
      const [runExperts, setRunExperts] = React.useState(() => ({
        curator: Boolean(savedRunPrefs?.runExperts?.curator),
        optimizer: Boolean(savedRunPrefs?.runExperts?.optimizer),
      }))
      const [modelInfo, setModelInfo] = React.useState(null)
      const [modelInfoBusy, setModelInfoBusy] = React.useState(false)
      const [modelPick, setModelPick] = React.useState('')
      const [modelScope, setModelScope] = React.useState('default')
      const [modelRole, setModelRole] = React.useState('__default')
      const [modelPriceInfo, setModelPriceInfo] = React.useState(null)
      const [modelSaving, setModelSaving] = React.useState(false)

      const [docsQuickOpen, setDocsQuickOpen] = React.useState(false)

      const [importOpen, setImportOpen] = React.useState(false)

      const [importGroups, setImportGroups] = React.useState([{ id: 0, mode: 'pick', name: '', files: [], links: [{ url: '', name: '' }] }])
      const [importBusy, setImportBusy] = React.useState(null)

      const [importHint, setImportHint] = React.useState(null)

      const [newGroupName, setNewGroupName] = React.useState('')
      const [regroupBusy, setRegroupBusy] = React.useState(null)
      const [draggingId, setDraggingId] = React.useState(null)
      const [dragOverGid, setDragOverGid] = React.useState(null)

      const [prodTab, setProdTab] = React.useState('book')

      React.useEffect(() => {
        const prev = RUN_PREFS.get(selectionKey) ?? {}
        RUN_PREFS.set(selectionKey, { ...prev, runMode, runExperts })
      }, [selectionKey, runMode, runExperts])
      React.useEffect(() => {
        setPlanConfirmed(false)
      }, [selectionKey, runMode, runExperts.curator, runExperts.optimizer])

      const [wbTab, setWbTab] = React.useState('book')
      const [wbGid, setWbGid] = React.useState(null)

      const [pageQuery, setPageQuery] = React.useState('')
      const pageHitRef = React.useRef(-1)

      const fileInputRef = useBox(null)
      const importTargetIdRef = useBox(null)
      const [prompt, setPrompt] = React.useState('')
      const [promptTouched, setPromptTouched] = React.useState(false)
      const [promptBusy, setPromptBusy] = React.useState(false)

      const [promptName, setPromptName] = React.useState('')
      const [pagePlanId, setPagePlanId] = React.useState('')
      const [pagePlanProfile, setPagePlanProfile] = React.useState('trpg_module')
      const [pageFilter, setPageFilter] = React.useState('')
      const [pageAuditResult, setPageAuditResult] = React.useState(null)

      const [worldbook, setWorldbook] = React.useState(null)
      const [signalModal, setSignalModal] = React.useState(null)
      const signalDismissedRef = React.useRef(null)
      const [signalStep, setSignalStep] = React.useState('decide')
      const [signalPlan, setSignalPlan] = React.useState(null)
      const [signalResult, setSignalResult] = React.useState(null)

      const [view, setView] = React.useState('flow')
      const [ledgerTab, setLedgerTab] = React.useState('ledger')

      const [products, setProducts] = React.useState(null)

      const [hostVersion, setHostVersion] = React.useState(null)

      const [fileMode, setFileMode] = React.useState(false)
      const [docsTree, setDocsTree] = React.useState(null)
      const [docsBusy, setDocsBusy] = React.useState(false)
      const [docsErr, setDocsErr] = React.useState(null)
      const [docFile, setDocFile] = React.useState(null)
      const [revs, setRevs] = React.useState(null)

      const [copied, setCopied] = React.useState(null)

      const [notices, setNotices] = React.useState([])
      const [adjudicationPick, setAdjudicationPick] = React.useState({})
      const noticeSeq = React.useRef(0)
      const noticeKey = `wb-notices:${selectionKey}`
      const notice = notices.length ? notices[0].text : null
      const setNotice = React.useCallback((value) => {
        if (value === null) {
          setNotices((prev) => prev.filter((item) => item.kind === 'error'))
          return
        }
        const text = String(value)
        const isError = /失败|错误|没存上|没保存|没跑起来|没生效|无法|拒绝|不通过|没有匹配|没匹配|没有找到|校验失败|未通过/.test(text)
        setNotices((prev) => {
          if (isError) {
            const head = text.split(/[：:]/)[0]
            const match = head.match(/^(?:已|正在)?(.+?)(?:失败|错误|没存上|没保存|没跑起来|没生效|无法|拒绝|不通过|没有匹配|没匹配|没有找到|未通过)/)
            const actionKey = (match?.[1] ?? head).trim()
            const entry = { id: ++noticeSeq.current, kind: 'error', text, actionKey }
            return [entry, ...prev.filter((item) => item.text !== text)].slice(0, 50)
          }
          const recovered = []
          const next = prev.filter((item) => {
            if (item.kind !== 'error') return true
            const key = String(item.actionKey ?? '')
            if (key && (text.includes(key) || (key === '设置' && text.includes('保存')) || (key === '委托' && text.includes('委派')))) {
              recovered.push(key)
              return false
            }
            return true
          })
          const suffix = recovered.length ? `（已恢复：${[...new Set(recovered)].join('、')}）` : ''
          return [{ id: ++noticeSeq.current, kind: 'success', text: `${text}${suffix}` }, ...next.filter((item) => item.kind === 'error')].slice(0, 50)
        })
      }, [])
      React.useEffect(() => {
        try {
          const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(noticeKey) : null
          const parsed = raw ? JSON.parse(raw) : []
          if (Array.isArray(parsed)) {
            setNotices(parsed.filter((item) => item && typeof item.text === 'string' && item.kind === 'error').slice(0, 50))
            noticeSeq.current = Math.max(0, ...parsed.map((item) => Number(item.id) || 0))
          }
        } catch {
          /* 持久化读取失败不影响当前提示 */
        }
      }, [noticeKey])
      React.useEffect(() => {
        try {
          if (typeof localStorage !== 'undefined') {
            const persisted = notices.filter((item) => item && item.kind === 'error').slice(0, 50)
            if (persisted.length) localStorage.setItem(noticeKey, JSON.stringify(persisted))
            else localStorage.removeItem(noticeKey)
          }
        } catch {
          /* 浏览器禁用 localStorage 时只保留内存 */
        }
      }, [noticeKey, notices])

      const [ask, setAsk] = React.useState(null)

      const [peakAsk, setPeakAsk] = React.useState(null)

      const [onboardOpen, setOnboardOpen] = React.useState(false)
      const [onboardClosed, setOnboardClosed] = React.useState(false)

      const [splashClosed, setSplashClosed] = React.useState(false)
      /** 开屏语言：进面板时定一次；左下角「世界全书助手」点击切换，不随重渲染乱跳。 */
      const [splashLang, setSplashLang] = React.useState(pickSplashLang)
      const [onboardStep, setOnboardStep] = React.useState(0)
      const [migrateNote, setMigrateNote] = React.useState(null)

      const [, tick] = React.useState(0)

      React.useEffect(() => {

        const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

        const sessionSeen = { current: typeof document !== 'undefined' ? domSessionId(elRef.current) : null }
        const t = setInterval(() => {
          if (hidden()) return
          const next = domSessionId(elRef.current)
          if (next === sessionSeen.current) return
          sessionSeen.current = next
          tick((n) => n + 1)
        }, 1000)
        const onVisible = () => {
          if (typeof document === 'undefined' || document.visibilityState !== 'visible') return
          tick((n) => n + 1)
        }
        if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisible)
        return () => {
          clearInterval(t)
          if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisible)
        }
      }, [])

      React.useEffect(() => {
        if (!importOpen) return undefined
        const onKeyDown = (ev) => {
          if (ev.key !== 'Escape') return
          const dirty = importGroups.some(
            (group) =>
              (group.files ?? []).length > 0 ||
              (group.links ?? []).some((link) => String(link?.url ?? '').trim() || String(link?.name ?? '').trim()),
          )
          if (dirty && typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (!window.confirm('还有没导入的内容，确定关掉吗？')) return
          }
          setImportOpen(false)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [importOpen, importGroups])

      /**
       * 智能导入里的文件拖拽（2026-12-04 修：拖拽劫持把宿主拖拽层卡死）。
       *
       * 旧实现：window 上 **capture** 监听 4 个拖拽事件，**无条件** `preventDefault()`
       * 且区域外也 `stopPropagation()`。后果：宿主（DSH）自己的拖拽状态机收不到
       * dragenter/dragleave/drop，计数永远回不到 0 → 全屏拖拽遮罩关不掉，只能重启 DSH。
       *
       * 新契约：
       *   · **只在 `.wb-drop` 区域里接管**；区域外一个字节都不碰（宿主原生行为照旧）；
       *   · 区域内的 dragenter/dragover 才 preventDefault（允许 drop），并挡住宿主（它的遮罩不弹）；
       *   · drop / 拖出区域 / 弹窗关闭 时，**主动给宿主补一次 dragleave + dragend**，
       *     把它的计数复位 —— "导入结束恢复原生行为"就是这一步；
       *   · 补发用 `Event` 而不是 `DragEvent`：宿主只做计数/显隐，不需要 dataTransfer。
       */
      React.useEffect(() => {
        if (!importOpen) return undefined
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return undefined
        const TYPES = ['dragenter', 'dragover', 'dragleave', 'drop']
        const zoneOf = (target) =>
          target && typeof target.closest === 'function' ? target.closest('.wb-drop, [data-wb-drop]') : null

        /** 让宿主把"正在拖拽"的计数复位（它没收到我们的 drop/leave，只能在这里补）。 */
        const resetHostDrag = () => {
          try {
            const target = typeof document !== 'undefined' ? document.documentElement : null
            if (!target || typeof target.dispatchEvent !== 'function' || typeof Event !== 'function') return
            for (const type of ['dragleave', 'dragend']) {
              target.dispatchEvent(new Event(type, { bubbles: true, cancelable: false }))
            }
          } catch {
            /* 宿主实现变了也不该把面板带崩 */
          }
        }

        let tookOver = false
        const onDrag = (ev) => {
          const zone = zoneOf(ev.target)
          // 区域外：完全不干预（这是卡死的根因，别再加 preventDefault / stopPropagation）
          if (!zone) return

          if (ev.type === 'dragenter' || ev.type === 'dragover') {
            if (typeof ev.preventDefault === 'function') ev.preventDefault()
            if (typeof ev.stopPropagation === 'function') ev.stopPropagation()
            if (ev.type === 'dragover' && ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'
            tookOver = true
            return
          }
          if (ev.type === 'dragleave') {
            // 拖出虚线框：把宿主复位，它下次还能正常接管
            if (tookOver) resetHostDrag()
            return
          }
          if (ev.type === 'drop') {
            if (typeof ev.preventDefault === 'function') ev.preventDefault()
            if (typeof ev.stopPropagation === 'function') ev.stopPropagation()
            const gid = Number(zone.getAttribute ? zone.getAttribute('data-wb-group') : NaN)
            if (!Number.isFinite(gid)) {
              setImportHint('请把文件拖到组下面的虚线框内 —— 松手在框外不算导入。')
              resetHostDrag()
              return
            }
            setImportHint(null)
            void addFilesToGroup(gid, ev.dataTransfer?.files)
            resetHostDrag()
          }
        }
        for (const type of TYPES) window.addEventListener(type, onDrag, true)
        return () => {
          for (const type of TYPES) window.removeEventListener(type, onDrag, true)
          // 弹窗关闭 / 面板卸载时也复位一次：拖到一半按 Esc、或直接点关闭，遮罩不能留着
          if (tookOver) resetHostDrag()
        }
      }, [importOpen])

      React.useEffect(() => {
        if (!liveSession) return
        if (SEEN_SESSION === null) {
          SEEN_SESSION = liveSession
          return
        }
        if (SEEN_SESSION === liveSession) return
        SEEN_SESSION = liveSession
        setChecked({})
        setInventoryOpen(false)
        setDocsQuickOpen(false)

        setWbGid(null)
        const nextPrefs = RUN_PREFS.get(selectionKey) ?? null
        setRunMode(nextPrefs?.runMode ?? 'full')
        setRunExperts({
          curator: Boolean(nextPrefs?.runExperts?.curator),
          optimizer: Boolean(nextPrefs?.runExperts?.optimizer),
        })
        workspaceRef.current = null

        void loadPipeline()
        setWorldbook(null)
        setNotice(null)
        setState({ busy: null, error: null, phase: 'idle', result: null })
        void refresh()
        void loadServerSettings()
        // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh 已由 SEEN_SESSION 去重
      }, [liveSession])

      const copy = React.useCallback(async (kind, text) => {
        const ok = await writeClipboard(String(text ?? ''))
        setCopied(ok ? kind : `fail:${kind}`)
        setTimeout(() => setCopied((c) => (c === kind || c === `fail:${kind}` ? null : c)), 2000)
        return ok
      }, [])

      const applyResult = React.useCallback((data) => {
        if (!data) return
        const p = pickPayload(data)

        const learned = data.workspace ?? p?.workspace
        if (typeof learned === 'string' && learned !== '') workspaceRef.current = learned

        const inferred = Array.isArray(data.warnings) ? data.warnings.find((warning) => warning?.code === 'WORKSPACE_INFERRED') : null
        if (inferred) setNotice(inferred.message ?? String(inferred))
        setState((s) => ({
          ...s,
          busy: null,
          phase: p?.phase ?? s.phase,

          result: mergeResult(s.result, p),
          error: data.ok === false ? explainStaleAction(data.error ?? p?.error ?? data.message ?? '执行失败') : null,
        }))
        const entries = p?.inventory?.entries
        if (Array.isArray(entries)) {
          const next = {}
          for (const e of entries) next[e.id] = e.checked === true
          setChecked(next)

          setRoles((r) => {
            const merged = { ...r }
            for (const e of entries) {
              if (merged[e.id] === undefined) merged[e.id] = e.role ?? e.suspectedRole ?? 'user-material'
            }
            return merged
          })
        }
      }, [])

      const run = React.useCallback(
        async (action, extra) => {

          const why = RETIRED[action]
          if (why) {
            setState((s) => ({ ...s, busy: null }))
            setNotice(`「${action}」在 2.1 已移除：${why}`)
            return { ok: false, action, code: 'ACTION_RETIRED', result: { ok: false, error: why, code: 'ACTION_RETIRED' } }
          }
          setState((s) => ({ ...s, busy: action, error: null }))

          const data = await send(action, extra)
          applyResult(data)
          return data
        },
        [applyResult, workspaceRef],
      )

      const loadModelInfo = React.useCallback(async () => {
        setModelInfoBusy(true)
        try {
          const data = await send('ai_info', {})
          const p = pickPayload(data) ?? data ?? {}
          setModelInfo(p)
          const current = p.defaultModel ?? p.catalog?.default ?? null
          setModelPick(current?.provider && current?.model ? `${current.provider}::${current.model}` : '')
        } catch (error) {
          setModelInfo({ ok: false, error: String(error?.message ?? error) })
        } finally {
          setModelInfoBusy(false)
        }
      }, [])

      /**
        * 拉一次面板状态。
       *
       * `check: true` = **顺带做一次工作区体检**（顶栏「刷新」走的这条路）：
       * 服务端收到 `status{init:true}` 才会幂等建齐缺的目录。普通打开面板**不体检**，
       * 这样"工作室被删了"不会被悄悄建回来、按钮也才可能停在「检查工作区」（2026-12-04）。
       */
      const refresh = React.useCallback(async ({ check = false } = {}) => {

        const previous = workspaceRef.current
        if (check) {
          try { await send('check', { checked: [] }) } catch { /* ignore */ }
          setChecked({})
        }
        workspaceRef.current = null
        const data = await send('status', check ? { init: true } : {})
        const p = pickPayload(data)
        const seenVersion = typeof data?.version === 'string' ? data.version : (typeof p?.version === 'string' ? p.version : null)
        if (seenVersion) setHostVersion(seenVersion)
        const learned = data?.workspace ?? p?.workspace
        if (typeof learned === 'string' && learned !== '') workspaceRef.current = learned

        if (typeof learned === 'string' && learned !== '' && previous !== null && previous !== learned) {
          setChecked({})
          setInventoryOpen(false)
          setDocFile(null)
          setDocsTree(null)
          setWorldbook(null)
          setWbGid(null)
          setState((s) => ({ ...s, result: null }))
          void loadBook()
          void loadDocs()
          void loadPipeline()
          setNotice(`已按当前会话切到工作区：${learned}（旧绑定、任务书指纹与清单勾选已释放）`)
        }
        if (p?.sessionState?.taskbookStale) {
          setState((s) => ({ ...s, result: null }))
          setNotice('检测到任务书已被其他会话改写或删除，旧任务书状态已释放；请重新生成任务书。')
        }
        setState((s) => ({
          ...s,

          phase: p?.phase ?? s.phase,

          result: mergeResult(s.result, p),
          error: data.ok === false ? explainStaleAction(data.message ?? data.error) : null,
        }))
        const entries = p?.inventory?.entries
        if (Array.isArray(entries)) {
          const next = {}
          for (const e of entries) next[e.id] = e.checked === true
          setChecked(next)
          setRoles((r) => {
            const merged = { ...r }
            for (const e of entries) {
              if (merged[e.id] === undefined) merged[e.id] = e.role ?? e.suspectedRole ?? 'user-material'
            }
            return merged
          })
        }

        if (!promptTouched && typeof p?.prompt === 'string') setPrompt(p.prompt)

        heartbeatRef.current?.()
        void loadModelInfo()
      }, [promptTouched, loadModelInfo])

      const validateAll = React.useCallback(async () => {
        const data = await run('validate', { scope: 'chapter' })
        const p = pickPayload(data) ?? {}
        if (p.ok === false && !p.text) {
          setNotice(`校验失败：${p.error ?? p.hint ?? '未知原因'}`)
          return
        }
        setState((s) => ({ ...s, result: { ...s.result, validationText: p.text ?? null } }))
        setNotice(p.ok === false ? '校验完成：有问题，见报告。' : '校验通过。')
      }, [run])

      const loadBook = React.useCallback(async () => {
        try {

          const sid = sidOf()
          const parts = [`sessionId=${encodeURIComponent(sid ?? '')}`]

          if (workspaceRef.current) parts.push(`cwd=${encodeURIComponent(workspaceRef.current)}`)
          const target = `${ROUTE}?${parts.join('&')}`
          const res = await fetch(target, { headers: { accept: 'application/json' } })
          const data = await res.json()
          setWorldbook(data?.worldbook ?? null)

          setProducts(data?.products ?? null)
          setHostVersion(typeof data?.version === 'string' ? data.version : null)

          const learned = data?.products?.cwd ?? data?.selectedCwd
          if (typeof learned === 'string' && learned !== '') workspaceRef.current = learned
        } catch {
          setWorldbook(null)
          setProducts(null)
        }
      }, [])

      const bootRef = React.useRef(false)
      React.useEffect(() => {
        if (bootRef.current) return
        bootRef.current = true
        void (async () => {
          // 面板每次挂载（含切会话后重新挂载）都先清空本会话勾选，对齐新的会话作用域。
          try { await send('check', { checked: [] }) } catch { /* ignore */ }
          await refresh()
          await loadBook()
        })()
      }, [refresh, loadBook])

      const loadPipeline = React.useCallback(async () => {
        const data = await send('pipeline')
        const p = pickPayload(data)
        if (p?.ok) {
          setState((s) => ({
            ...s,
            result: mergeResult(s.result, {

              ok: true,
              offpeak: p.offpeak ?? s.result?.offpeak ?? null,
              settings: p.settings ?? s.result?.settings,
              promptLibrary: p.promptLibrary ?? s.result?.promptLibrary,

              ...(p.inventory ? { inventory: p.inventory } : {}),
              confirmed: p.confirmed ?? s.result?.confirmed ?? 0,
              hasManifest: p.hasManifest === true,
            }),
          }))
        }
      }, [])

      React.useEffect(() => {
        void loadPipeline()
      }, [loadPipeline])

      const selectionRef = React.useRef(selectionKey)
      React.useEffect(() => {
        if (selectionRef.current === selectionKey) return
        selectionRef.current = selectionKey
        setChecked({})
        setInventoryOpen(false)
        setState((s) => ({ ...s, result: null }))
        void (async () => {
          try { await send('check', { checked: [] }) } catch { /* ignore */ }
          await refresh()
          await loadPipeline()
        })()
      }, [selectionKey, refresh, loadPipeline])
      React.useEffect(() => {
        if (view !== 'book') return
        let alive = true
        const gid = wbGid ?? (result.group?.gid ?? null)
        ;(async () => {
          try {
            const sid = sidOf()
            const parts = [`sessionId=${encodeURIComponent(sid ?? '')}`]
            if (workspaceRef.current) parts.push(`cwd=${encodeURIComponent(workspaceRef.current)}`)
            if (gid) parts.push(`group=${encodeURIComponent(gid)}`)
            const res = await fetch(`${ROUTE}?${parts.join('&')}`, { headers: { accept: 'application/json' } })
            const data = await res.json()
            if (!alive) return
            setWorldbook(data?.worldbook ?? null)
            setProducts(data?.products ?? null)
            setHostVersion(typeof data?.version === 'string' ? data.version : null)
          } catch {
            if (alive) {
              setWorldbook(null)
              setProducts(null)
            }
          }
          const docsData = await send('list', { group: gid ?? undefined })
          if (!alive) return
          const r = docsData?.result ?? {}
          setDocsTree(r.tree ? { ...r.tree, docsDir: r.docsDir ?? null, exists: r.exists !== false } : { total: 0, categories: [], docsDir: null, exists: true })
          setDocFile(null)
        })()
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [view, wbTab, wbGid])

      const HEARTBEAT_KEYS = [
        'headline',
        'nowMs',
        'offpeak',
        'milestones',
        'counts',
        'lastWriteAt',
        'productAt',
        'writing',
        'confirmed',
        'hasInventory',
        'reported',
        'progressPath',
        'optimizerSignal',
      ]
      React.useEffect(() => {
        let alive = true
        const pull = async () => {
          const data = await send('progress')
          if (!alive) return
          const p = pickPayload(data)
          if (!p?.ok) return
          // 心跳每 20 秒拉一次；数据没变时不要 setState，避免整块面板（包括
          // 运行方案/专家勾选）被无意义地重渲染、看起来像在自动重置。
          const offpeakCore = p.offpeak
            ? {
                isPeak: p.offpeak.isPeak,
                changeAt: p.offpeak.changeAt,
                isHoliday: p.offpeak.isHoliday,
                isWeekend: p.offpeak.isWeekend,
                hhmm: p.offpeak.hhmm,
                weekdayLabel: p.offpeak.weekdayLabel,
              }
            : null
          const snapshot = JSON.stringify({ ...p, nowMs: undefined, offpeak: offpeakCore })
          if (snapshot === lastProgressSnapRef.current) return
          lastProgressSnapRef.current = snapshot
          setLive(p)
          setState((s) => {

            if (!s.result) return s
            const patch = { progress: p }
            for (const key of HEARTBEAT_KEYS) {
              if (p[key] !== undefined) patch[key] = p[key]
            }

            if (p.inventory) patch.inventory = p.inventory
            return { ...s, result: { ...s.result, ...patch } }
          })
        }
        void pull()

        const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

        const clockTimer = { id: null }
        const startClock = () => {
          if (clockTimer.id) clearInterval(clockTimer.id)
          clockTimer.id = setInterval(() => {
            if (hidden()) return
            setClockTick((n) => (n + 1) % 1000000)
          }, 1000)
        }
        startClock()
        const progressTimer = setInterval(() => {
          if (hidden()) return
          void pull()
        }, 20000)

        heartbeatRef.current = () => {
          void pull()
          startClock()
          setClockTick((n) => (n + 1) % 1000000)
        }

        const onVisible = () => {
          if (typeof document === 'undefined' || document.visibilityState !== 'visible') return
          setClockTick((n) => (n + 1) % 1000000)
          void pull()
        }
        if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisible)
        return () => {
          alive = false
          if (clockTimer.id) clearInterval(clockTimer.id)
          heartbeatRef.current = null
          clearInterval(progressTimer)
          if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisible)
        }
      }, [])

      const stateRef = useBox(null)
      const result = state.result ?? {}
      stateRef.current = result

      // 2027-01-01：不再在面板加载时自动弹出裁决/apply 预览弹窗；只在用户显式点击时打开。

      const dataMissing = !result?.ok && result?.phase === undefined
      React.useEffect(() => {
        if (!dataMissing) return
        const last = readLastFailure()
        console.warn('[worldbook] 面板数据未加载', {
          phase: result?.phase ?? null,
          code: result?.code ?? last?.code ?? null,
          httpStatus: result?.httpStatus ?? last?.httpStatus ?? null,
          message: result?.message ?? last?.error ?? null,
          workspace: result?.workspace ?? null,
          lastFailureAt: last?.at ?? null,
          hint: '先点右上角「刷新」；仍为空就看 面板设置 → 诊断信息 → 自检。',
        })
      }, [dataMissing, result?.code, result?.phase, result?.message])

      const sheetInventory = result.inventory
      const sheetHasPending = Boolean(sheetInventory) && !sheetInventory?.confirmedAt
      const sheetListOpen = sheetHasPending && inventoryOpen
      const sheetEntryCount = Array.isArray(sheetInventory?.entries) ? sheetInventory.entries.length : 0

      React.useEffect(() => {
        if (!sheetListOpen) return
        const measure = () => {
          try {
            const shell = shellRef.current
            const anchor = loadEndRef.current
            if (!shell || !anchor || typeof anchor.getBoundingClientRect !== 'function') return
            const top = anchor.getBoundingClientRect().bottom - shell.getBoundingClientRect().top
            if (Number.isFinite(top) && top > 0) setSheetTop(Math.round(top))
          } catch {

          }
        }
        const body = bodyScrollRef.current
        if (body) body.scrollTop = 0
        measure()
        const onResize = () => measure()
        try {
          window.addEventListener?.('resize', onResize)
        } catch {

        }
        return () => {
          try {
            window.removeEventListener?.('resize', onResize)
          } catch {

          }
        }
      }, [sheetListOpen, sheetEntryCount])

      const onboardSeenOnServer = result?.onboarding?.seen
      const showOnboard =
        onboardOpen || (!onboardClosed && onboardSeenOnServer === false && !readOnboardFlag())

      const showSplash = !splashClosed && readSplashFlag() !== SPLASH_VERSION
      const phase = state.phase
      const busy = state.busy

      const discovery = result.discovery ?? {}
      const inventory = result.inventory

      const launchPrompt = makeLaunchPrompt(result)
      const taskMdPath = result.taskMdPath ?? null
      const copyLabel = (kind, text) =>
        copied === kind ? '✅ 已复制' : copied === `fail:${kind}` ? '复制失败，请手动选中' : text

      const openDir = React.useCallback(async (dir, label) => {
        if (typeof dir !== 'string' || dir === '') {
          setNotice(`${label}：还不知道路径（先执行一次脚本）`)
          return
        }
        setNotice(null)
        const r = await openDirectory(dir)
        if (r.ok) return
        const ok = await writeClipboard(dir)
        setNotice(ok ? `${label}：打不开文件管理器（${r.reason}），已把路径复制到剪贴板` : `${label}：打不开（${r.reason}）——${dir}`)
      }, [])

      const autoOpenTimers = React.useState(() => ({ current: new Set() }))[0]
      React.useEffect(() => () => {
        for (const t of autoOpenTimers.current) clearTimeout(t)
        autoOpenTimers.current.clear()
      }, [autoOpenTimers])

      const AUTO_OPEN_DELAY_MS = 3000
      const openFolderSoon = (dir, what) => {
        if (typeof dir !== 'string' || dir === '') return

        if (effectiveSettings.autoOpen === false) {
          setNotice(`已生成：${what}（「自动打开文件夹」已在设置里关闭）`)
          return
        }
        setNotice(`已生成：${what}。${AUTO_OPEN_DELAY_MS / 1000} 秒后自动打开它所在的文件夹…`)
        const timer = setTimeout(() => {
          autoOpenTimers.current.delete(timer)
          void openDir(dir, `自动打开${what}所在文件夹`)
        }, AUTO_OPEN_DELAY_MS)
        autoOpenTimers.current.add(timer)
      }

      const openFile = React.useCallback(async (file, label) => {
        if (typeof file !== 'string' || file === '') {
          setNotice(`${label}：还不知道路径（先执行一次生成）`)
          return
        }
        setNotice(null)
        const viaRemote = await openPathViaSession(file)
        if (viaRemote.ok) return
        const dir = dirOf(file)
        const [copied, dirRes] = await Promise.all([
          writeClipboard(file),
          dir ? openDirectory(dir) : Promise.resolve({ ok: false, reason: '没有所在目录' }),
        ])
        const parts = [`${label}：按关联程序打开失败（${viaRemote.reason}）`]
        parts.push(dirRes.ok ? '已打开它所在的文件夹' : `文件夹也没打开（${dirRes.reason}）`)
        parts.push(copied ? '完整路径已复制到剪贴板' : file)
        setNotice(parts.join('；'))
      }, [])

      const loadDocs = React.useCallback(async () => {
        setDocsBusy(true)
        setDocsErr(null)
        const res = await send('list')
        setDocsBusy(false)
        if (res.ok === false) {
          setDocsTree(null)
          setDocsErr(res.error ?? '读取设定条目目录失败')
          return null
        }
        const r = res.result ?? {}

        const hasItems = (r.items?.length ?? 0) > 0
        if (!r.tree && hasItems) {
          setDocsErr(
            `后端版本过旧：list_shortdocs 回了 ${r.items.length} 条 items、却没回 tree` +
              `（当前后端版本 ${hostVersion ?? '未知'}）。请**重启 DSH** 让后端代码生效。`,
          )
        }
        const tree = r.tree ?? { total: r.total ?? 0, categories: [] }
        setDocsTree({ ...tree, docsDir: r.docsDir ?? null, exists: r.exists !== false })
        return { ...tree, raw: r }

      }, [hostVersion])

      const openDoc = React.useCallback(async (fileName) => {
        if (!fileName) return
        setDocsBusy(true)
        const res = await send('read', { fileName })
        setDocsBusy(false)
        if (res.ok === false) {
          setDocFile(null)

          setDocsErr(res.error ?? res.result?.error ?? '读取失败')
          return null
        }
        setDocFile(res.result ?? null)
        setDocsErr(null)
        return res.result ?? null
      }, [])

      const firstDocOf = (tree) => tree?.categories?.[0]?.sections?.[0]?.entries?.[0]?.fileName ?? null

      const enterDocView = async () => {
        setFileMode(true)
        const tree = docsTree ?? (await loadDocs())
        if (!docFile) {
          const first = firstDocOf(tree)
          if (first) void openDoc(first)
        }
      }

      const exitDocView = () => setFileMode(false)

      const refreshWorldbook = async () => {
        setDocsBusy(true)
        const data = await run('export', { kind: 'book', format: 'html' })
        const p = pickPayload(data) ?? {}
        if (p.ok === false) {
          setNotice(`生成世界书：${(p.errors ?? [])[0] ?? p.hint ?? p.message ?? '失败'}`)
        } else if (p.empty === true) {
          setNotice(p.hint ?? '还没有条目文档。')
        }
        await loadBook()
        const tree = await loadDocs()
        if (fileMode) {
          const keep = docFile?.fileName ?? firstDocOf(tree)
          if (keep) await openDoc(keep)
        }
        setDocsBusy(false)
      }

      const toggleView = (target) => {
        void loadBook()
        setView((v) => (v === target ? 'flow' : target))
      }

      const goHome = () => {
        setView('flow')
        setFileMode(false)
        setInventoryOpen(false)
      }

      const inlineStyleFallback = metaStylesheetInstalled() ? null : h('style', null, CSS)

      const header = h(
        'div',
        { className: 'wb-bar' },

        h(
          'button',
          {
            className: 'wb-title wb-titleBtn',
            type: 'button',
            title: '单击回到首页（默认流程页）；双击重看开屏',
            'aria-label': '回到首页',
            onClick: () => goHome(),
            onDoubleClick: () => {
              try {
                window.localStorage?.removeItem?.(SPLASH_KEY)
              } catch {

              }
              setSplashClosed(false)
            },
          },
          h('span', { className: 'wb-dot' }),
          BASE_NAME,
        ),

        h('span', {
          className: 'wb-meta wb-versionMeta',
          title: '插件版本（跟随当前运行的代码沙箱）',
        }, hostVersion ? `v${hostVersion}` : ''),
        h(
          'button',
          {
            className: 'wb-btn',
            title: '再看一遍新手引导（快速使用 / 载入 / 执行 / 产出 / 设定集怎么做）',
            onClick: () => {
              setOnboardStep(0)
              setOnboardOpen(true)
            },
          },
          tr('引导', 'Guide'),
        ),
              h('button', { className: 'wb-btn', disabled: busy !== null, title: '重查工作区状态、成品与模型目录；缺目录会顺手建齐（幂等，不删文件）', onClick: () => void refresh({ check: true }) }, tr('刷新', 'Refresh')),
        h(
          'button',
          {
            className: `wb-btn${view === 'book' ? ' primary' : ''}`,
            disabled: busy !== null,
            title: view === 'book' ? '再点一次返回流程' : '浏览产物：世界书 / 设定条目 / 思维导图 / 知识图谱',
            onClick: () => toggleView('book'),
          },
          tr('世界书', 'Worldbook'),
        ),
        h(
          'button',
          {
            className: `wb-btn${view === 'settings' ? ' primary' : ''}`,
            disabled: busy !== null,
            title: view === 'settings' ? '再点一次返回流程' : '索引、校验、路径、规则',
            onClick: () => toggleView('settings'),
          },
          tr('设置', 'Settings'),
        ),
      )

      const repoDir = result.repo ?? discovery.corpusDir ?? null
      const studioDir = result.studio ?? null
      const docsDir = result.docsDir ?? null
      const tempDocsDir = result.tempDocsDir ?? null
      const outDir = result.resultsDir ?? null
      const bookHtmlPath = result.resultsBookHtml ?? null
      const mindmapPath = result.resultsMindmap ?? null
      const docsCount = result.docs?.count ?? 0

      const validationText = typeof result.validationText === 'string' ? result.validationText : null
      const outputs = result.outputs ?? {}
      const bookReady = outputs.preview === true || outputs.book === true

      const settings = result.settings ?? {}

      const effectiveSettings = { ...settings, ...localSettings }

      const hasInventory = Array.isArray(inventory?.entries) && inventory.entries.length > 0

      const docsTriedRef = React.useState(() => ({ current: false }))[0]
      React.useEffect(() => {
        if (view !== 'book' || docsTriedRef.current) return
        docsTriedRef.current = true
        void loadDocs()
      }, [view, loadDocs])

      if (view === 'book') {

        const mindmapOn = result.features?.mindmap === true
        const graphOn = result.features?.graph === true
        const gp = Array.isArray(result.groupProducts) ? result.groupProducts : []
        const viewGid = wbGid ?? (result.group?.gid ?? null) ?? gp[0]?.gid ?? '00'
        const viewGroup = gp.find((g) => g.gid === viewGid) ?? null
        const groupSelect = (value, onChange, suffix = '') =>
          h(WbDropdown, {

            value,
            wide: true,
            title: '选哪个组（只看，不改当前组）',
            options: (gp.length ? gp : [{ gid: value, name: '还没有组' }]).map((g) => ({
              value: g.gid,
              label: `${g.gid} · ${g.name}${suffix ? `（${suffix}）` : ''}`,
            })),
            onPick: onChange,
          })
        const tabBtn = (key, label, on = true) =>
          h(
            'button',
            {
              className: `wb-btn${wbTab === key ? ' primary' : ''}`,
              key,
              disabled: !on,
              title: on ? `看${label}` : `「${label}」是高级功能，已在设置里关闭`,
              onClick: () => setWbTab(key),
            },
            label,
          )

        const runPageSearch = (query, next = false) => {
          const root = elRef.current
          if (!root) return
          const pane = root.querySelector('[data-wb-pane]')
          if (!pane) return
          const items = Array.from(pane.querySelectorAll('[data-wb-key]'))
          for (const item of items) item.classList.remove('wb-hit')
          const q = String(query ?? '').trim()
          pageHitRef.current = -1
          if (!q) {
            setNotice(null)
            return
          }
          const hits = items.filter((item) => (item.textContent ?? '').includes(q))
          if (hits.length === 0) {
            setNotice(`当前页没有匹配「${q}」的内容`)
            return
          }
          for (const item of hits) item.classList.add('wb-hit')
          const index = next ? (pageHitRef.current + 1) % hits.length : 0
          pageHitRef.current = index
          try {
            hits[index].scrollIntoView({ block: 'center', behavior: 'smooth' })
          } catch {
            hits[index].scrollIntoView()
          }
          setNotice(null)
        }

        const searchRow = (key, groupHint) =>
          h(
            'div',
            { className: 'wb-searchRow', key },
            h(
              'div',
              { className: 'wb-searchBox' },
              h('input', {
                type: 'search',
                value: pageQuery,
                placeholder: '在当前页搜索关键词，回车跳到下一处',
                'aria-label': '在当前页搜索',
                onChange: (ev) => {
                  setPageQuery(ev.target.value)
                  runPageSearch(ev.target.value, false)
                },
                onKeyDown: (ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault()
                    runPageSearch(pageQuery, true)
                  }
                },
              }),
            ),
            h('div', { className: 'wb-searchGroup' }, groupSelect(viewGid, (gid) => setWbGid(gid), groupHint)),
          )

        const bookPane = h(
          'div',
          { 'data-wb-pane': true },

          searchRow('bar', tr('世界书', 'Worldbook')),
          !worldbook
            ? h(
                'div',
                { className: 'wb-empty', key: 'empty' },
                '这个组还没有可查看的世界书。',
                h('br'),
                '在 ③ 产出 里「重新生成」，或在 ② 执行里让 agent 写完后导出。',
              )
            : h(
                'div',
                { key: 'body' },
                h(
                  'div',
                  { className: 'wb-meta' },
                  `${worldbook.title ?? ''} · 设定域 ${(worldbook.sections ?? []).length} · 条目 ${(worldbook.sections ?? []).reduce((n, s) => n + (s.entries?.length ?? 0), 0)}`,
                ),
                ...(worldbook.sections ?? []).map((section, si) =>
                  h(
                    'section',
                    { key: si },
                    h('h3', { className: 'wb-secName' }, section.name ?? `第 ${si + 1} 节`),
                    ...(section.entries ?? []).map((entry, ei) =>
                      h(
                        'article',
                        { className: 'wb-entry', key: ei, 'data-wb-key': true },
                        h('h4', { className: 'wb-zoneHead' }, entry.title ?? entry.key ?? ''),
                        h('div', { className: 'wb-meta' }, entry.key ?? ''),
                        entry.summary ? h('div', { className: 'wb-canon' }, h('span', { className: 'wb-label' }, '简介'), entry.summary) : null,
                        h('div', { className: 'wb-canon' }, h('span', { className: 'wb-label' }, '详情'), entry.detail ?? ''),
                        h(
                          'div',
                          { className: 'wb-meta' },
                          `来源 ${(entry.sources ?? []).map((s) => s.title ?? s.path ?? s.url ?? '未命名').join('、') || '（缺失）'}` +
                            ((entry.quotes ?? []).length ? ` · 引用 ${entry.quotes.length} 条` : '') +
                            ((entry.aiSupplement ?? []).length ? ` · AI 补充 ${entry.aiSupplement.length} 条` : ''),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
        )

        const docsPane = h(
          'div',
          { 'data-wb-pane': true },

          searchRow('bar1', '设定条目'),

          h('div', { className: 'wb-bar2 wb-bar2Fill', key: 'bar2' },
            h(WbDropdown, {
              value: docFile?.fileName ?? '',
              wide: true,
              placeholder: '目录',
              title: docsTree?.docsDir ? `设定条目目录：${docsTree.docsDir}` : '设定条目目录',
              groups: (docsTree?.categories ?? []).map((cat) => ({
                label: `${cat.categoryName}（${cat.count}）`,
                items: cat.sections.flatMap((sec) =>
                  sec.entries.map((it) => ({
                    value: it.fileName,
                    label: `${sec.sectionName ? `${sec.sectionName}｜` : ''}${it.entryName}`,
                  })),
                ),
              })),
              onPick: (fn) => {
                if (!fn) return
                void openDoc(fn)
              },
            }),
          ),

          h(
            'div',
            { className: 'wb-toolbar', key: 'bar3', style: { marginTop: '6px' } },
            h('span', { className: 'wb-meta' }, `${(docsTree?.categories ?? []).reduce((n, c) => n + (c.sections ?? []).reduce((m, s) => m + (s.entries?.length ?? 0), 0), 0)} 篇`),
          ),
          !docFile
            ? h(
                'div',
                { className: 'wb-empty', key: 'empty' },
                docsBusy ? '读取中…' : (docsErr ?? '还没有选中文件。用上面的「目录」选一篇。'),
              )
            : h(
                'div',
                { className: 'wb-fileView', key: 'body' },
                h(
                  'div',
                  { className: 'wb-field', style: { marginBottom: '6px' } },
                  h('div', { className: 'wb-meta' }, docFile.relPath ?? docFile.fileName ?? ''),
                  h(
                    'div',
                    { className: 'wb-hint' },
                    `${docFile.categoryName ?? ''}${docFile.sectionPath?.length ? `｜${docFile.sectionPath.join('｜')}` : ''}` +
                      ` · ${docFile.lines ?? 0} 行 · ${docFile.chars ?? 0} 字`,
                  ),
                ),
                ...splitDocBlocks(docFile.text ?? '').map((b, i) =>

                  h('div', { key: `b${i}`, 'data-wb-key': true }, renderDocBlock(b, `b${i}`)),
                ),

              ),
        )

        const mapPane = h(
          'div',
          { 'data-wb-pane': true },

          searchRow('bar', '思维导图'),
          !products?.mindmap?.tree
            ? h(
                'div',
                { className: 'wb-empty', key: 'empty' },
                '这个组还没有思维导图。',
                h('br'),
                mindmapOn ? '在 ③ 产出 里「重新生成」。' : '「思维导图」是高级功能，先在 ⚙ 设置 → 高级功能打开。',
              )
            : h(
                'div',
                { className: 'wb-tree', key: 'body' },
                h(
                  'div',
                  { className: 'wb-meta' },
                  `${products.mindmap.tree.title ?? '世界书思维导图'} · 大类 ${products.mindmap.tree.counts?.categories ?? '—'} · 条目 ${products.mindmap.tree.counts?.entries ?? '—'}`,
                ),
                ...(products.mindmap.tree.categories ?? []).map((cat, ci) =>
                  h(
                    'div',
                    { key: ci },
                    h('div', { className: 'wb-treeCat' }, `${cat.name ?? cat.id ?? ''}（${cat.sections?.length ?? 0} 个子分类）`),
                    ...(cat.sections ?? []).map((sec, si) =>
                      h(
                        'div',
                        { className: 'wb-treeSec', key: si },
                        h('div', { className: 'wb-name' }, sec.name ?? ''),
                        ...(sec.entries ?? []).map((entry, ei) => h('div', { className: 'wb-treeEntry', key: ei, 'data-wb-key': true }, entry.title ?? entry.key ?? '')),
                      ),
                    ),
                  ),
                ),
              ),
        )

        const graphPane = h(
          'div',
          { 'data-wb-pane': true },

          searchRow('bar', '知识图谱'),
          viewGroup?.graph === true
            ? h('div', { className: 'wb-ok', key: 'ok', 'data-wb-key': true }, `已生成：${relPath(viewGroup.resultsDir, workspaceRef.current)}/知识图谱.html`)
            : h(
                'div',
                { className: 'wb-empty', key: 'empty' },
                '这个组还没有知识图谱。',
                h('br'),
                graphOn ? '在 ③ 产出 → 知识图谱 里「重新生成」。' : '「知识图谱」是高级功能，先在 ⚙ 设置 → 高级功能打开。',
              ),
          h(
            'p',
            { className: 'wb-hint', key: 'note' },
            '图谱是自包含 HTML（脚本派生，零 token），面板内不重绘；它就在上面那条路径下，用文件管理器打开即可。',
          ),
        )

        return h(
          'div',
          { className: 'wb-root', ref: rootRef },
          inlineStyleFallback,
          header,
          h(
            'div',
            { className: 'wb-tabs', key: 'tabs' },
            tabBtn('book', tr('世界书', 'Worldbook')),
            tabBtn('docs', '设定条目'),
            tabBtn('map', '思维导图', mindmapOn || products?.mindmap?.tree != null),
            tabBtn('graph', '知识图谱', graphOn || viewGroup?.graph === true),
          ),
          h(
            'div',
            { className: 'wb-body' },
            notice ? h('div', { className: 'wb-warn', key: 'notice' }, notice) : null,
            wbTab === 'book' ? bookPane : wbTab === 'docs' ? docsPane : wbTab === 'map' ? mapPane : graphPane,
          ),
        )
      }
      if (view === 'settings') {

        const sectionHead = (key, text) => h('div', { className: 'wb-ddGroupLabel', key, style: { marginTop: '10px', marginBottom: '2px' } }, text)

        const panelSettings = effectiveSettings
        const savePanelSetting = async (patch, revert = null, options = {}) => {
          const data = await send('settings', { patch })
          const p = pickPayload(data) ?? data ?? {}
          if (data?.ok === false || p?.ok === false) {

            const why = p.message ?? p.error ?? '未知原因'
            const hint = p.hint ?? data?.hint ?? ''

            if (typeof revert === 'function') revert()
            setSyncInfo({ ok: false, at: new Date().toISOString(), message: why })
            if (!options.quiet) setNotice(`设置没保存：${why}${hint ? ` —— ${hint}` : ''}`)
            return
          }
          if (Array.isArray(p.rejected) && p.rejected.length > 0) {
            if (typeof revert === 'function') revert()
            if (!options.quiet) setNotice(`这几项没生效：${p.rejected.join('、')}`)
            return
          }
          setState((s) =>
            mergeResult && p.features
              ? { ...s, result: mergeResult(s.result, { settings: p.settings ?? {}, features: p.features }) }
              : { ...s, result: mergeResult(s.result, { settings: p.settings ?? {} }) },
          )

          setSyncInfo({ ok: true, at: new Date().toISOString(), changed: p.changed ?? [], file: p.file ?? null })
          if (!options.quiet) setNotice(`已保存：${(p.changed ?? []).join('、') || '无变化'}`)
        }

        const flip = (field, next) => {

          patchLocalSettings({ [field]: next })

          void savePanelSetting({ [field]: next }, null, { quiet: true })
        }

        const setBool = (key, value) => flip(key, value)

        const runMigrate = async (dryRun = false) => {
          const data = await send('migrate', { dryRun })
          const p = pickPayload(data) ?? data ?? {}
          const lines = Array.isArray(p.lines) ? p.lines : []
          setMigrateNote({ ok: p.ok === true, code: p.code ?? null, lines, dryRun, at: new Date().toISOString() })
          if (data?.ok === false && lines.length === 0) {
            setNotice(`迁移没跑起来：${p.message ?? p.error ?? data?.message ?? '未知原因'}`)
            return
          }
          setNotice(
            p.ok === true
              ? `迁移完成${dryRun ? '（演练，未写文件）' : ''}：${lines.length} 行日志`
              : `迁移未完成（退出码 ${p.code ?? '?'}）：展开「迁移日志」看原因`,
          )
        }

        const boolRow = ({ field, label, desc, reverse = false, danger = false, confirm = null }) =>
          h(LedSwitch, {
            key: field,
            label,
            desc,
            danger,
            checked: reverse ? panelSettings[field] !== false : panelSettings[field] === true,
            onChange: (next) => {
              if (confirm && next) {

                setAsk({ title: confirm.title, body: confirm.body, onOk: () => setBool(field, true) })
                return
              }
              setBool(field, next)
            },
          })
