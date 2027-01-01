    const PanelRoot = (() => {
      const Base = React.Component
      if (typeof Base !== 'function') return WorldbookBody
      class PanelBoundary extends Base {
        constructor(props) {
          super(props)
          this.state = { error: null }
        }
        static getDerivedStateFromError(error) {
          return { error }
        }
        render() {
          if (this.state.error) {
            return h(
              'div',
              { className: 'wb-root', style: { padding: '10px' } },
              h('div', { className: 'wb-warn' }, `世界书面板渲染出错：${this.state.error?.message ?? String(this.state.error)}`),
              h('p', { className: 'wb-hint' }, '刷新页面可以恢复；把这行消息连同「当时在哪个页面」发给插件维护者。'),
            )
          }
          return this.props.children
        }
      }
      return (props) => h(PanelBoundary, null, h(WorldbookBody, props))
    })()

    // 面板发言的独立气泡（2026-12-19）：DSH 0.3 Chat 业务节点 + conversation.chat.node keyed 渲染器。
    // 面板消息是谁说的只由 source.kind='worldbook' 决定；内置 context 行不再渲染它（exclusive 声明）。
    const WORLDBOOK_BUBBLE_NODE_KIND = 'dsh-buildwordbook-worldbook-bubble'
    const WORLDBOOK_BUBBLE_DEFINITION_KIND = 'dsh-buildwordbook/worldbook-message'
    function worldbookContentText(content) {
      if (!Array.isArray(content)) return String(content == null ? '' : content)
      const out = []
      for (const block of content) {
        if (block && block.type === 'text' && typeof block.text === 'string') out.push(block.text)
      }
      return out.join('\n\n')
    }
    function WorldbookMessageNodeView(props) {
      const node = props && props.node ? props.node : null
      const data = node && node.data ? node.data : {}
      const source = data.source && typeof data.source === 'object' ? data.source : {}
      const body = worldbookContentText(data.content)
      const summary = typeof source.summary === 'string' ? source.summary : ''
      const meta = [source.runId ? `run ${source.runId}` : '', source.taskId ? `task ${source.taskId}` : '']
        .filter(Boolean)
        .join(' · ')
      return h('div', {
        className: 'wb-chatRow wb-chatRow--worldbook',
        'data-wb-worldbook-bubble': '1',
        role: 'article',
        'aria-label': tr('世界全书助手消息', 'Worldbook assistant message'),
      },
      h('div', { className: 'wb-chatHead' },
        h('span', { className: 'wb-chatAvatar', 'aria-hidden': 'true' }, '书'),
        h('span', { className: 'wb-chatWho' }, tr('世界全书助手', 'Worldbook assistant')),
        h('span', { className: 'wb-chatBadge' }, tr('受用户委托', 'On behalf of the user')),
        summary ? h('span', { className: 'wb-chatSummary', title: summary }, summary) : null,
      ),
      h('div', { className: 'wb-chatBubble' },
        h('div', { className: 'wb-chatText' }, body || summary),
      ),
      meta ? h('div', { className: 'wb-chatMeta' }, meta) : null)
    }
    const worldbookMessageNodeDefinition = {
      kind: WORLDBOOK_BUBBLE_DEFINITION_KIND,
      target: 'chat',
      match(event) {
        if (!event || event.type !== 'user/message') return null
        if (event.surfaceOp !== 'append') return null
        const data = event.data || {}
        if (!data.source || data.source.kind !== 'worldbook') return null
        const id = data.id == null ? '' : String(data.id)
        return id ? { id, role: 'start', exclusive: true } : null
      },
      start(context, match) {
        const event = match.event || {}
        const data = event.data || {}
        return {
          seq: event.seq,
          time: event.time,
          content: Array.isArray(data.content) ? data.content : [],
          source: data.source || { kind: 'worldbook' },
        }
      },
      update(context) {
        return context.state
      },
      buildViewNode(context) {
        if (context.state == null) return null
        const location = context.start && context.start.location
          ? context.start.location
          : (context.matches && context.matches[0] && context.matches[0].location) || { kind: 'unresolved' }
        return {
          key: context.key,
          kind: WORLDBOOK_BUBBLE_NODE_KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: context.state.seq,
          location,
          visibility: 'visible',
          groupTree: 'input',
          data: context.state,
        }
      },
    }

    function WorldbookTitle() {

      return h('span', { className: 'wb-title' }, h('span', { className: 'wb-dot' }), BASE_NAME)
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx) {

        PLUGIN_CTX = ctx

        LOCALE_CTX = ctx
        try {
          ctx.inject(['remote'], (scope) => {
            REMOTE_SERVICE = scope.remote
          })
        } catch {

        }
        try {
          // DSH 0.4：关联服务键改为 remote:desktopFiles；注入后属性访问仍是 scope.remote.desktopFiles。
          ctx.inject(['remote', 'remote:desktopFiles'], (scope) => {
            DESKTOP_FILES_SERVICE = scope?.remote?.desktopFiles ?? scope?.['remote:desktopFiles'] ?? null
          })
        } catch {

        }
        try {
          // DSH 0.3 兼容：旧键 remote.desktopFiles；新键已注入时不再覆盖。
          ctx.inject(['remote', 'remote.desktopFiles'], (scope) => {
            if (!DESKTOP_FILES_SERVICE) DESKTOP_FILES_SERVICE = scope?.remote?.desktopFiles ?? null
          })
        } catch {

        }
        try {
          // 可选注入：没有 Chat/Conversation 的宿主仍能使用面板；有 Chat 时才注册独立气泡与渲染器。
          ctx.inject(['slots', 'uiConversation'], (scope) => {
            scope.effect(
              () => scope.uiConversation.events.register(worldbookMessageNodeDefinition),
              'worldbook: chat bubble definition',
            )
            scope.slots.inject('conversation.chat.node', () => scope.slots.register({
              name: 'conversation.chat.node',
              key: WORLDBOOK_BUBBLE_NODE_KIND,
            }, WorldbookMessageNodeView))
          })
        } catch {

        }

        ctx.effect(() => {

          const disposeTab = ctx.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            multiple: false,
            keepMounted: true,
            priority: 'extension',
            title: () => BASE_NAME,
            guide: [
              {
                id: 'worldbook',
                order: 100,
                title: () => BASE_NAME,
                description: () => '扫描语料、按峰谷时段执行、交给 agent 生成可分享的世界书',
              },
            ],
          })

          const disposeBody = ctx.slots.inject(TAB_SLOT, () =>

            ctx.slots.register({ name: TAB_SLOT, key: TAB_ID }, PanelRoot),
          )
          const disposeTitle = ctx.slots.inject(TITLE_SLOT, () =>
            ctx.slots.register({ name: TITLE_SLOT, key: TAB_ID }, WorldbookTitle),
          )

          return () => {
            disposeTitle()
            disposeBody()
            disposeTab()
          }
        })
      },
