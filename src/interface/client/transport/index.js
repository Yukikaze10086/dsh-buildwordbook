    const ROUTE = 'api/worldbook'
    function apiTargets() {
      const out = []
      const push = (url) => {
        const value = String(url == null ? '' : url).trim()
        if (value && out.indexOf(value) < 0) out.push(value)
      }
      const trimSlash = (text) => {
        let end = text.length
        while (end > 0 && (text[end - 1] === '/' || text[end - 1] === ' ')) end -= 1
        return text.slice(0, end)
      }
      const looksLikeBase = (key) => {
        const lower = String(key).toLowerCase()
        const words = ['api', 'base', 'origin', 'host', 'server', 'gateway', 'url', 'endpoint']
        for (const word of words) if (lower.indexOf(word) >= 0) return true
        return false
      }
      const visit = (node, depth) => {
        if (!node || typeof node !== 'object' || depth > 4 || out.length >= 2) return
        for (const key of Object.keys(node)) {
          if (out.length >= 2) return
          const value = node[key]
          if (typeof value === 'string' && value.slice(0, 7) === 'http://' && looksLikeBase(key)) {
            push(trimSlash(value) + '/api/worldbook')
          } else if (typeof value === 'string' && value.slice(0, 8) === 'https://' && looksLikeBase(key)) {
            push(trimSlash(value) + '/api/worldbook')
          } else if (value && typeof value === 'object') {
            visit(value, depth + 1)
          }
        }
      }
      try {
        visit(typeof window !== 'undefined' ? window.__DSH_BOOT__ : null, 0)
      } catch {

      }
      try {
        push(new URL('/api/worldbook', window.location.origin).toString())
      } catch {

      }
      push(ROUTE)
      return out
    }
    async function callAction(action, extra = {}, sessionId) {
      const delays = [0, 400, 1200]
      const TIMEOUT_MS = 8000

      const targets = apiTargets()
      let last = null
      for (const delay of delays) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))

        const controller = typeof AbortController === 'function' ? new AbortController() : null
        const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null
        const startedAt = Date.now()

        let sawNonJson = null
        for (const target of targets) {
        try {
          const res = await fetch(target, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, sessionId: sessionId ?? SESSION_ID, ...extra }),
            signal: controller?.signal,
          })
          if (timer) clearTimeout(timer)
          const ms = Date.now() - startedAt
          const text = await res.text().catch(() => '')
          let data = null
          try {
            data = text ? JSON.parse(text) : null
          } catch {
            data = null
          }
          if (!data) {
            sawNonJson = {
              ok: false,
              httpStatus: res.status,
              ms,
              body: String(text).slice(0, 200),
              error: `HTTP ${res.status}（响应不是 JSON：${String(text).slice(0, 80) || '空'}）`,
            }
            continue
          }

          if (data.ok === false && ['UNAUTHORIZED', 'NOT_FOUND', 'INVALID_ACTION'].includes(data.code)) {
            rememberFailure({ action, targets, httpStatus: res.status, code: data.code, error: data.message ?? null })
            return { ...data, httpStatus: res.status }
          }
          clearLastFailure()
          return { ...data, httpStatus: res.status, ms }
        } catch (error) {
          if (timer) clearTimeout(timer)
          const aborted = error?.name === 'AbortError'
          last = {
            ok: false,
            httpStatus: 0,
            ms: Date.now() - startedAt,
            error: aborted ? `请求超时（${TIMEOUT_MS}ms 没有响应）` : (error?.message ?? String(error)),
          }
        }
        }

        if (sawNonJson) {
          last = sawNonJson

          if (sawNonJson.httpStatus && sawNonJson.httpStatus < 500) {
            rememberFailure({ action, targets, httpStatus: sawNonJson.httpStatus, error: sawNonJson.error, body: sawNonJson.body })
            return last
          }
        }
      }
      const finalFailure = last ?? { ok: false, httpStatus: 0, error: '请求失败（没有可用响应）' }
      rememberFailure({ action, targets, httpStatus: finalFailure.httpStatus ?? 0, error: finalFailure.error })
      return finalFailure
    }

    function relPath(p, root) {
      if (typeof p !== 'string' || p === '') return '—'
      const norm = (s) => String(s).replace(/[\\/]+/g, '/').replace(/\/+$/, '')
      const a = norm(p)
      const r = norm(root ?? '')
      if (r) {
        const al = a.toLowerCase()
        const rl = r.toLowerCase()
        if (al === rl) return '.'
        if (al.startsWith(`${rl}/`)) return a.slice(r.length + 1)
      }
      const segs = a.split('/').filter(Boolean)
      const tail = segs.slice(-2).join('/')
      return segs.length > 2 ? `…/${tail}` : tail
    }

    function fmtNum(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '—'
      return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    function fmtBytes(n) {
      if (typeof n !== 'number' || !isFinite(n) || n <= 0) return '—'
      if (n < 1024) return `${n} B`
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${(n / 1024 / 1024).toFixed(2)} MB`
    }

    /** token 以 K 为基础单位，向上 M / B 三级显示；不改估算算法。 */
    function fmtTokens(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '—'
      if (n < 1000) return fmtNum(n)
      if (n < 1000 * 1000) return `${(n / 1000).toFixed(1)}K`
      if (n < 1000 * 1000 * 1000) return `${(n / 1000 / 1000).toFixed(2)}M`
      return `${(n / 1000 / 1000 / 1000).toFixed(2)}B`
    }

    async function writeClipboard(text) {
      if (text === '') return false
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {

      }
      try {
        if (typeof document === 'undefined' || !document.body) return false
        const ta = document.createElement('textarea')
        ta.value = text
        ta.setAttribute('readonly', 'readonly')
        ta.style.position = 'fixed'
        ta.style.top = '-1000px'
        document.body.appendChild(ta)
        ta.select()
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        document.body.removeChild(ta)
        return ok === true
      } catch {
        return false
      }
    }

    function newRequestId() {
      try {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
      } catch {

      }
      return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    }

    const FILE_MANAGER_IDS = ['explorer', 'finder', 'filemanager']

    async function openDirectory(dirPath) {
      if (typeof dirPath !== 'string' || dirPath === '') return { ok: false, reason: '没有可用路径' }
      let ids
      try {
        const res = await fetch('open-in-app/apps', { headers: { accept: 'application/json' } })
        if (!res.ok) return { ok: false, reason: `应用列表 HTTP ${res.status}` }
        const data = await res.json().catch(() => null)
        ids = Array.isArray(data?.apps) ? data.apps : []
      } catch (error) {
        return { ok: false, reason: error?.message ?? '应用列表请求失败' }
      }
      const app = FILE_MANAGER_IDS.find((id) => ids.includes(id))
      if (!app) return { ok: false, reason: '主机没探测到文件管理器' }
      try {
        const res = await fetch('open-in-app/open', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ app, path: dirPath }),
        })
        if (res.ok) return { ok: true }
        let reason = `打开失败 HTTP ${res.status}`
        try {
          const data = await res.json()
          if (data?.message) reason = data.message
        } catch {

        }
        return { ok: false, reason }
      } catch (error) {
        return { ok: false, reason: error?.message ?? '打开请求失败' }
      }
    }

    function dirOf(p) {
      if (typeof p !== 'string' || p === '') return null
      const cut = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
      return cut > 0 ? p.slice(0, cut) : null
    }

    let REMOTE_SERVICE = null
    let DESKTOP_FILES_SERVICE = null
    let PLUGIN_CTX = null

    function getRemote() {
      if (REMOTE_SERVICE) return REMOTE_SERVICE
      try {
        const viaGet = PLUGIN_CTX?.get?.('remote')
        if (viaGet) return viaGet
      } catch {

      }
      return null
    }

    /** DSH 0.3：桌面文件操作迁到 remote.desktopFiles（open / canOpen）；0.2.x 没有它。 */
    function getDesktopFiles() {
      if (DESKTOP_FILES_SERVICE && typeof DESKTOP_FILES_SERVICE.open === 'function') return DESKTOP_FILES_SERVICE
      try {
        const remote = getRemote()
        const api = remote?.desktopFiles
        if (api && typeof api.open === 'function') return api
      } catch {

      }
      return null
    }

    async function openPathViaDesktopFiles(pathToOpen, { reveal = false } = {}) {
      const api = getDesktopFiles()
      if (!api) return null
      try {
        if (typeof api.canOpen === 'function') {
          const can = await api.canOpen()
          if (can && can.ok === true && can.value === false) {
            return { ok: false, reason: '宿主桌面不可用（desktopFiles.canOpen=false）' }
          }
        }
        const res = await api.open(reveal ? { path: pathToOpen, action: 'reveal' } : { path: pathToOpen })
        if (res && res.ok === false) {
          return { ok: false, reason: res.error?.message ?? res.error?.code ?? '桌面文件通道未打开该路径' }
        }
        if (res && res.ok === true) return { ok: true }
        return { ok: false, reason: '桌面文件通道返回了未知结果' }
      } catch (error) {
        return { ok: false, reason: error?.message ?? '桌面文件通道调用失败' }
      }
    }

    async function openPathViaSession(pathToOpen, { reveal = false } = {}) {
      if (typeof pathToOpen !== 'string' || pathToOpen === '') return { ok: false, reason: '没有可用路径' }
      // 0.3 优先：desktopFiles/open（指南 v0.2.3-alpha.3：session/openWorkspacePath 已迁走）。
      const viaDesktop = await openPathViaDesktopFiles(pathToOpen, { reveal })
      if (viaDesktop) return viaDesktop
      // 0.2.x 回退：session Remote 的 openWorkspacePath（只在旧宿主存在）。
      const remote = getRemote()
      const api = remote?.session
      if (!api || typeof api.openWorkspacePath !== 'function' || api.canOpenWorkspacePath?.() === false) {
        return { ok: false, reason: '当前宿主没有可用的桌面文件通道（desktopFiles / session.openWorkspacePath 都不可用）' }
      }
      try {
        const res = await api.openWorkspacePath(reveal ? { path: pathToOpen, action: 'reveal' } : { path: pathToOpen })

        if (res && res.ok === false) {
          return { ok: false, reason: res.error?.message ?? res.error?.code ?? '会话远程未打开该路径' }
        }
        return { ok: true }
      } catch (error) {
        return { ok: false, reason: error?.message ?? '会话远程调用失败' }
      }
    }

    function makeLaunchPrompt(result) {
      const md = result?.taskMdPath
      if (typeof md !== 'string' || md === '') return ''
      if (typeof result.launchPrompt === 'string' && result.launchPrompt !== '') return result.launchPrompt

      return `读取 ${md} 并按其要求完成世界书。`
    }

    function pickPayload(data) {
      if (!data || typeof data !== 'object') return null
      const inner = data.result

      if (inner && typeof inner === 'object') return inner
      if (typeof data.action === 'string') return data
      if ('route' in data) return null
      return data
    }

