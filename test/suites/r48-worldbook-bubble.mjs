// r48：面板发言的独立气泡（2026-12-19）。
//
// 目标是让 source.kind='worldbook' 的 user/message 不再显示为内置的 context 注入行，
// 而是由我们的 ConversationNodeDefinition 独占 claim，并渲染成不带用户气泡语义的
// 「世界全书助手」第三方气泡。这里用最小 React 运行时真正执行 client.js 的模块注册与 apply。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime, expand, findAll, textOf } from '../support/client-runtime.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

export const suite = {
  name: 'r48/面板发言独立气泡（ConversationNode Definition + Chat 渲染器）',
  layer: 'panel',
  kind: 'new',
  batch: 'R48',
  async run(t) {
    const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
    const runtime = createRuntime()
    const require = (id) => {
      if (id === 'react') return runtime.React
      throw new Error(`客户端只允许 require('react')，实际要求：${id}`)
    }
    let captured = null
    const win = {
      __ModuleLoader__: { load(entry) { captured = entry } },
      location: { origin: 'http://127.0.0.1:0' },
      addEventListener() {},
      removeEventListener() {},
    }
    const doc = {
      addEventListener() {},
      removeEventListener() {},
      createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }),
      querySelector: () => null,
      body: { appendChild() {} },
    }
    const storage = { getItem: () => null, setItem() {}, removeItem() {} }
    new Function('window', 'document', 'localStorage', source)(win, doc, storage)
    t.ok(captured && typeof captured.factory === 'function', 'client.js 注册了模块 factory')
    const mod = captured.factory(require)
    t.eq(typeof mod?.apply, 'function', 'factory 返回 apply')

    const definitions = []
    const chatRenderers = []
    const slotsService = {
      inject(_name, fn) {
        fn()
        return () => {}
      },
      register(spec, component) {
        if (spec?.name === 'conversation.chat.node') chatRenderers.push({ spec, component })
        return () => {}
      },
    }
    const uiConversation = {
      events: {
        register(definition) {
          definitions.push(definition)
          return () => {}
        },
      },
    }
    const scope = {
      slots: slotsService,
      uiConversation,
      effect(fn) {
        return typeof fn === 'function' ? fn() : undefined
      },
    }
    const ctx = {
      slots: slotsService,
      sidebarRightTabs: { register() { return () => {}; } },
      sidebarRight: {},
      logger: { info() {}, warn() {}, error() {} },
      effect(fn) { return typeof fn === 'function' ? fn() : undefined; },
      inject(services, callback) {
        if (services.includes('uiConversation') && services.includes('slots')) callback(scope)
        // remote / remote.desktopFiles 在这里不存在，验证可选注入缺失时不阻塞气泡注册。
      },
    }
    mod.apply(ctx)

    const definition = definitions.find((item) => item?.kind === 'dsh-buildwordbook/worldbook-message')
    t.ok(Boolean(definition), '注册了 worldbook-message ConversationNodeDefinition')
    t.eq(definition?.target, 'chat', 'Definition target = chat')
    t.eq(definition?.match({ type: 'user/message', surfaceOp: 'append', data: { id: 'm1', source: { kind: 'worldbook' } } })?.exclusive, true, 'worldbook 用户消息以 exclusive 独占 claim，挤掉内置 context 行')
    t.eq(definition?.match({ type: 'user/message', surfaceOp: 'append', data: { id: 'm2', source: { kind: 'user' } } }), null, '普通用户消息不被气泡 Definition 接管')
    t.eq(definition?.match({ type: 'user/message', surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 }, data: { id: 'm1', source: { kind: 'worldbook' } } }), null, 'replace 副本不当作独立气泡')
    t.eq(definition?.match({ type: 'assistant/message', data: { id: 'a1' } }), null, '助手消息不匹配')

    const renderer = chatRenderers.find((item) => item.spec?.key === 'dsh-buildwordbook-worldbook-bubble')
    t.ok(Boolean(renderer), '注册 conversation.chat.node 命名空间 key 渲染器')
    t.ok(typeof renderer?.spec?.key === 'string' && renderer.spec.name === 'conversation.chat.node', '渲染器槽位名与 key 正确')

    const event = {
      type: 'user/message',
      surfaceOp: 'append',
      seq: 12,
      time: '2026-12-19T03:00:00.000Z',
      data: {
        id: 'mid-bubble-1',
        content: [{ type: 'text', text: '请整理这批设定。\n第二行。' }],
        source: {
          kind: 'worldbook', form: 'notice', author: 'plugin', summary: '开始执行世界书任务（全量运行）',
          runId: 'run-123', taskId: 'taskbook',
        },
      },
    }
    const match = { event, role: 'start', location: { kind: 'unresolved' } }
    const state = definition.start({}, match)
    const node = definition.buildViewNode({ key: 'worldbook:mid-bubble-1', id: 'mid-bubble-1', start: match, matches: [match], state })
    t.eq(node?.kind, 'dsh-buildwordbook-worldbook-bubble', 'buildViewNode 产出命名空间气泡节点')
    t.eq(node?.target, 'chat', '节点 target=chat')
    t.eq(node?.anchorSeq, 12, 'anchorSeq 取消息 seq')
    t.eq(node?.groupTree, 'input', 'groupTree=input（作为独立输入行，不被折叠掉）')
    t.eq(node?.data?.content?.[0]?.text, '请整理这批设定。\n第二行。', '节点数据带正文')

    const tree = expand(renderer.component({ node }), runtime)
    const root = findAll(tree, (el) => el?.props?.className === 'wb-chatRow wb-chatRow--worldbook')[0]
    t.ok(Boolean(root), '组件渲染 .wb-chatRow--worldbook 气泡根')
    t.eq(root?.props?.['data-wb-worldbook-bubble'], '1', '气泡带 data-wb-worldbook-bubble 标识')
    const text = textOf(tree)
    t.ok(text.includes('世界全书助手') && text.includes('受用户委托'), '气泡头写明世界全书助手 / 受用户委托（不是用户气泡）')
    t.ok(text.includes('请整理这批设定。\n第二行。'), '气泡正文保留原文换行')
    t.ok(text.includes('开始执行世界书任务（全量运行）'), '气泡头显示 source.summary')
    t.ok(text.includes('run run-123') && text.includes('task taskbook'), '气泡尾部显示 runId/taskId')

    const css = fs.readFileSync(path.join(ROOT, 'client.css'), 'utf8')
    t.ok(css.includes('.wb-chatRow{') && css.includes('.wb-chatBubble{'), 'client.css 含独立气泡样式（主题令牌）')
    t.ok(source.includes("title: '设定优化工作台账'") && source.includes('wb-optList'), '面板含优化专家固定工作台账的只读呈现区')
    t.ok(css.includes('.wb-optItem{') && css.includes('.wb-optOption{'), 'client.css 含优化台账卡片样式')
  },
}
