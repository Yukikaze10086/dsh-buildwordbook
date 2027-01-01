// r154：MOD-02 任务化上下文组装（taskProfile / scope / audience / storyTime / 权威过滤 / 续读 / 搜索缓存）。
import fs from 'node:fs'
import path from 'node:path'
import { makeWorkspace, docText } from '../support/workspace.mjs'
import { bootPlugin } from '../support/plugin.mjs'
import { readSettingGraph, writeSettingGraph, emptySettingGraphPayload } from '../../src/infrastructure/sqlite/index.mjs'

const SOURCE_A = '大肥鱼仓库/未分组/投递/稿子.txt'
const SOURCE_B = '大肥鱼仓库/未分组/投递/稿子B.txt'

export const suite = {
  name: 'r154/MOD-02 任务化上下文组装（taskProfile · audience · 权威 · 续读 · 缓存）',
  layer: 'tools',
  kind: 'new',
  batch: 'R154',
  async run(t) {
    const ws = await makeWorkspace({ name: 'mod02-context', features: { read: true, write: true, search: true, graph: true } })
    try {
      const logs = path.join(ws.cwd, '大肥鱼工作室', '未分组', '工作区')
      fs.mkdirSync(logs, { recursive: true })
      const inbox = path.join(ws.cwd, '大肥鱼仓库', '未分组', '投递')
      fs.mkdirSync(inbox, { recursive: true })
      fs.writeFileSync(path.join(inbox, '稿子.txt'), Array.from({ length: 10 }, (_, i) => '来源甲第' + (i + 1) + '行。').join('\n') + '\n', 'utf8')
      fs.writeFileSync(path.join(inbox, '稿子B.txt'), '来源乙第1行，独立且未声明。\n来源乙第2行。\n', 'utf8')
      fs.writeFileSync(path.join(logs, '来源清单.json'), JSON.stringify({
        version: 1,
        generatedAt: new Date().toISOString(),
        cwd: ws.cwd,
        sources: [
          { path: SOURCE_A, role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:aaaa', label: '稿子.txt', url: null },
          { path: SOURCE_B, role: 'user-material', confirmed: true, group: '00', kind: 'file', fingerprint: 'sha256:bbbb', label: '稿子B.txt', url: null },
        ],
      }), 'utf8')
      const plugin = await bootPlugin({ dataDir: ws.dataDir })
      const at = { cwd: ws.cwd, sessionId: ws.sessionId }
      const call = (tool, args) => plugin.call(tool, args, at)

      /* ── 1. 新参数 schema ── */
      const briefSchema = plugin.tools.get('wb_brief').parameters
      const props = briefSchema.properties
      t.ok(Array.isArray(props.taskProfile?.enum) && props.taskProfile.enum.includes('novel-dialogue'), 'schema：taskProfile 枚举含 novel-dialogue')
      t.ok(props.taskProfile?.enum?.includes('trpg-player') && props.taskProfile.enum.includes('game-design') && props.taskProfile.enum.includes('worldbuilding'), 'schema：taskProfile 枚举覆盖 trpg-player/game-design/worldbuilding')
      t.ok(Array.isArray(props.audience?.enum) && props.audience.enum.includes('player') && props.audience.enum.includes('reader'), 'schema：audience 枚举含 player/reader')
      t.eq(props.audience?.enum?.includes('author') && props.audience.enum.includes('gm'), true, 'schema：audience 枚举含 author/gm')
      t.eq(props.scope?.type, 'string', 'schema：scope 是字符串')
      t.eq(props.storyTime?.type, 'string', 'schema：storyTime 是字符串（可空）')

      /* ── 2. 创建基础条目 ── */
      const make = async (category, name, summary, detail, sources = [SOURCE_B]) => call('wb_write', {
        action: 'create',
        target: { category, name },
        markdown: docText({ title: name, summary, detail, sources }),
        reason: 'r154 测试基线：' + name,
      })
      const person = await make('species', '人物甲', '人物性格与说话风格：冷静、话少，称呼师兄。', '当前认知里只信任师兄。')
      const mechanic = await make('artifact', '机制甲', '战斗机制与数值：伤害公式、技能冷却、资源消耗。', '依赖属性与等级。')
      const secret = await make('species', '秘密反派', '看起来只是普通商人。', 'GM 秘密：他其实是幕后黑手。')
      const tagged = await make('species', '标签秘密', '普通守门人。', '真实身份由设定图谱标记。')
      const proposal = await make('species', '提议条目', '来自未确认提议的设定。', '作者只是提出一个可能性。', [SOURCE_A + '#1-2'])
      const mixed = await make('species', '混合条目', '同时引用未确认提议与独立来源。', '部分内容仍是提议。', [SOURCE_A + '#1-2', SOURCE_B])
      const superseded = await make('species', '已失效条目', '依据已被取代的旧说法。', '权威状态 superseded。', [SOURCE_A + '#3-4'])
      const cacheEntry = await make('species', '缓存条目', '甲乙丙丁戊己，用于缓存失效测试。', '初版正文。')
      t.eq(person.ok && mechanic.ok && secret.ok && tagged.ok && proposal.ok && mixed.ok && superseded.ok && cacheEntry.ok, true, '基础条目建立成功')
      t.ok(Boolean(person.data?.sid) && Boolean(mixed.data?.sid), '条目回执带 sid')

      /* ── 3. 声明意图：未确认 proposal / superseded ── */
      const declProposal = await call('wb_sources', { action: 'declare', path: SOURCE_A, from: 1, to: 2, origin: 'author', intent: 'proposal', authority: 'provisional', scope: 'global', note: '未确认提议', reason: 'r154' })
      const declSuperseded = await call('wb_sources', { action: 'declare', path: SOURCE_A, from: 3, to: 4, origin: 'author', intent: 'assertion', authority: 'superseded', scope: 'global', note: '已被取代替换', reason: 'r154' })
      t.eq(declProposal.ok && declSuperseded.ok, true, '声明意图记录成功（provisional proposal / superseded）')

      /* ── 4. setting_graph tag 标记 GM 秘密 ── */
      const db = ws.context.db
      const currentGraph = readSettingGraph(db)
      const payload = currentGraph?.payload ? JSON.parse(JSON.stringify(currentGraph.payload)) : emptySettingGraphPayload()
      payload.tags = [...(payload.tags ?? []), { id: 'tag:sid:' + tagged.data.sid + ':gm-only', target: 'sid:' + tagged.data.sid, kind: 'gm-only', status: 'proposed', note: '仅 GM 可见', evidence: [] }]
      writeSettingGraph(db, payload, { actor: 'test', reason: 'r154 设置 gm-only tag' })

      /* ── 5. taskProfile 影响排序与 reasons ── */
      const dialogue = await call('wb_brief', { scene: '人物甲与机制甲', taskProfile: 'novel-dialogue', depth: 0, budgetTokens: 800 })
      t.eq(dialogue.ok, true, 'novel-dialogue brief 可用')
      t.eq(dialogue.data.taskProfile, 'novel-dialogue', '回执回显 taskProfile')
      t.eq(dialogue.data.scope, 'global', '回执回显 scope')
      t.eq(dialogue.data.audience, 'author', '回执回显 audience（默认 author）')
      t.eq(dialogue.data.storyTime, null, '回执回显 storyTime（默认 null）')
      t.eq(dialogue.data.nodes[0]?.name, '人物甲', 'novel-dialogue 优先人物条目')
      const dialoguePerson = dialogue.data.nodes.find((n) => n.name === '人物甲')
      t.ok((dialoguePerson?.reasons?.taskProfile ?? 0) > 0, 'reasons 带 taskProfile 加权因子')
      t.ok(Array.isArray(dialoguePerson?.reasons?.profileSignals) && dialoguePerson.reasons.profileSignals.length > 0, 'reasons 带可解释 profileSignals')
      const design = await call('wb_brief', { scene: '人物甲与机制甲', taskProfile: 'game-design', depth: 0, budgetTokens: 800 })
      t.eq(design.data.nodes[0]?.name, '机制甲', 'game-design 优先机制/数值条目（排序随 taskProfile 改变）')
      t.ok((design.data.nodes[0]?.reasons?.taskProfile ?? 0) > 0, 'game-design 节点 reasons.taskProfile 为正')
      t.ok(dialogue.data.search.factors.some((f) => String(f).includes('taskProfile:novel-dialogue')), 'search.factors 标注 taskProfile 因素')
      t.ok(Array.isArray(dialogue.data.filters.profile.priority) && dialogue.data.filters.profile.priority.length > 0, 'filters 说明 taskProfile 优先级')

      /* ── 6. audience 可见性过滤（正文 + setting_graph tag） ── */
      const authorSecret = await call('wb_brief', { names: ['秘密反派'], depth: 0, audience: 'author' })
      t.ok(authorSecret.data.nodes.some((n) => n.name === '秘密反派'), 'author 不过滤 GM 秘密条目')
      const playerSecret = await call('wb_brief', { names: ['秘密反派', '人物甲'], depth: 0, audience: 'player' })
      t.eq(playerSecret.ok, true, 'player 视角仍有公开条目可注入')
      t.eq(playerSecret.data.nodes.some((n) => n.name === '秘密反派'), false, 'player 过滤正文标记 GM 秘密的条目')
      t.ok((playerSecret.data.filters.filteredByVisibility ?? 0) >= 1, 'filters.filteredByVisibility 计数')
      t.ok((playerSecret.data.filters.filtered ?? 0) >= 1, 'filters.filtered 总计数')
      t.eq(playerSecret.data.filters.visibility.applied, true, 'filters.visibility.applied=true')
      t.eq(playerSecret.data.filters.audience, 'player', 'filters 回显 audience')
      t.ok(!playerSecret.data.text.includes('秘密反派'), '注入文本不含被过滤秘密条目')
      const readerSecret = await call('wb_brief', { names: ['秘密反派', '人物甲'], depth: 0, audience: 'reader' })
      t.eq(readerSecret.data.nodes.some((n) => n.name === '秘密反派'), false, 'reader 同样过滤 GM 秘密条目')
      const tagPlayer = await call('wb_brief', { names: ['标签秘密', '人物甲'], depth: 0, audience: 'player' })
      t.eq(tagPlayer.data.nodes.some((n) => n.name === '标签秘密'), false, 'player 过滤 setting_graph gm-only tag 条目')
      const tagAuthor = await call('wb_brief', { names: ['标签秘密'], depth: 0, audience: 'author' })
      t.ok(tagAuthor.data.nodes.some((n) => n.name === '标签秘密'), 'author 不过滤 tag 标记条目')
      const gmSecret = await call('wb_brief', { names: ['秘密反派'], depth: 0, audience: 'gm' })
      t.ok(gmSecret.data.nodes.some((n) => n.name === '秘密反派'), 'gm 视角不过滤秘密')
      const trpgPlayer = await call('wb_brief', { scene: '秘密反派与人物甲', taskProfile: 'trpg-player', depth: 0 })
      t.eq(trpgPlayer.data.audience, 'player', 'trpg-player 未给 audience 时实际使用 player')
      t.eq(trpgPlayer.data.nodes.some((n) => n.name === '秘密反派'), false, 'trpg-player 默认过滤 GM 秘密')

      /* ── 7. 权威/时效：未确认/失效声明过滤与降级 ── */
      const authorProposal = await call('wb_brief', { names: ['提议条目'], depth: 0, audience: 'author' })
      const authorProposalNode = authorProposal.data.nodes.find((n) => n.name === '提议条目')
      t.ok(Boolean(authorProposalNode), 'author 保留未确认声明条目')
      t.eq(authorProposalNode?.authority, 'provisional', '节点回显 authority=provisional')
      t.ok(authorProposalNode?.warnings?.some((w) => String(w).includes('unconfirmed')), '节点 warnings 标注 unconfirmed 声明')
      const readerProposal = await call('wb_brief', { names: ['提议条目'], depth: 0, audience: 'reader' })
      t.eq(readerProposal.code, 'NOT_FOUND', 'reader 过滤仅引用未确认提案的条目')
      t.ok((readerProposal.data?.filters?.skippedUnconfirmed ?? 0) >= 1, 'filters.skippedUnconfirmed 计数')
      t.ok((readerProposal.data?.filters?.filteredByAuthority ?? 0) >= 1, 'filters.filteredByAuthority 计数')
      const readerSuperseded = await call('wb_brief', { names: ['已失效条目'], depth: 0, audience: 'reader' })
      t.eq(readerSuperseded.code, 'NOT_FOUND', 'reader 过滤仅引用 superseded 声明的条目')
      const readerMixed = await call('wb_brief', { names: ['混合条目'], depth: 0, audience: 'reader' })
      t.eq(readerMixed.ok, true, '混合引用条目保留（降级而非丢弃）')
      const mixedNode = readerMixed.data.nodes.find((n) => n.name === '混合条目')
      t.eq(mixedNode?.authority, 'provisional', '降级节点回显 authority')
      t.ok(mixedNode?.warnings?.includes('authority-downgraded'), '降级节点 warnings 标注 authority-downgraded')
      t.eq(mixedNode?.reasons?.authorityPenalty, 4, '降级节点 reasons.authorityPenalty=4')
      t.ok((readerMixed.data.filters.downgradedByAuthority ?? 0) >= 1, 'filters.downgradedByAuthority 计数')
      t.eq(mixedNode?.warnings?.some((w) => String(w).includes('unconfirmed')), true, '降级节点 warnings 带 unconfirmed 声明码')

      /* ── 8. scope 生效与回执 ── */
      const scoped = await call('wb_brief', { names: ['人物甲', '机制甲'], scope: 'entry:' + person.data.sid, depth: 0 })
      t.eq(scoped.data.scope, 'entry:' + person.data.sid, '回执回显实际 scope')
      t.eq(scoped.data.nodes.some((n) => n.name === '人物甲'), true, 'scope=entry:<sid> 保留入口条目')
      t.eq(scoped.data.nodes.some((n) => n.name === '机制甲'), false, 'scope=entry:<sid> 过滤范围外条目')
      t.ok((scoped.data.filters.filteredByScope ?? 0) >= 1, 'filters.filteredByScope 计数')
      t.ok(scoped.data.filters.scopeFilter.enforced === true, 'filters.scopeFilter.enforced=true')

      /* ── 9. 截断 / yielded / 续读句柄 ── */
      const cut = await call('wb_brief', { names: ['人物甲', '机制甲'], limit: 1, depth: 0, budgetTokens: 800 })
      t.eq(cut.data.truncated, true, 'limit 截断回执 truncated=true')
      t.ok(Array.isArray(cut.data.yielded) && cut.data.yielded.length >= 1, '截断产出 yielded 数组（含被裁节点）')
      t.ok(Boolean(cut.data.yielded[0]?.sid) && cut.data.yielded[0]?.continuation?.tool === 'wb_read', 'yielded 条目带 wb_read 续读句柄')
      t.ok(String(cut.data.continuationHint ?? '').includes('wb_read'), '回执顶层给 continuationHint（指向 wb_read）')
      const cutNode = cut.data.nodes[0]
      t.ok(cutNode?.truncated === true, '截断时节点带 truncated=true')
      t.eq(cutNode?.continuation?.tool, 'wb_read', '节点续读句柄 tool=wb_read')
      t.eq(cutNode?.continuation?.detail, 'full', '节点续读句柄 detail=full')
      t.ok(Boolean(cutNode?.continuation?.sid), '节点续读句柄带 sid')
      t.ok(cut.data.dropped && typeof cut.data.dropped === 'object', '保留 dropped 字段')
      const tight = await call('wb_brief', { names: ['人物甲', '机制甲'], budgetTokens: 20, depth: 0 })
      t.ok(tight.data.truncated === true && tight.data.dropped.nodes + tight.data.dropped.edges + tight.data.dropped.briefs > 0, '紧预算裁剪回执 truncated 且 dropped>0')
      t.ok(String(tight.data.continuationHint ?? '').length > 0, '紧预算裁剪也带 continuationHint')

      /* ── 10. wb_search content 命中带 sid/rev；index 也带 ── */
      const contentSearch = await call('wb_search', { q: '人物性格', mode: 'content' })
      const contentHit = contentSearch.data.hits.find((h) => h.name === '人物甲')
      t.ok(Boolean(contentHit?.sid) && typeof contentHit?.rev === 'number', 'content 命中带 sid 与 rev')
      t.eq(contentHit?.sid, person.data.sid, 'content 命中 sid 对应条目')
      const indexSearch = await call('wb_search', { mode: 'index', q: '人物甲' })
      t.ok(Boolean(indexSearch.data.rows[0]?.sid) && typeof indexSearch.data.rows[0]?.rev === 'number', 'index 命中带 sid 与 rev')
      t.ok(Boolean(contentSearch.data.hits.every((h) => 'sid' in h && 'rev' in h)), '所有 content 命中都有 sid/rev 字段')

      /* ── 11. 正文摘要变化 → 混合检索缓存失效 ── */
      const c1 = await call('wb_brief', { scene: '甲乙丙丁戊己', depth: 0, taskProfile: 'worldbuilding' })
      t.ok(c1.data.nodes.some((n) => n.name === '缓存条目'), '正文摘要初版可命中')
      const c1Node = c1.data.nodes.find((n) => n.name === '缓存条目')
      t.eq(c1.data.search.cache.hit, false, '首次检索缓存未命中')
      const c2 = await call('wb_brief', { scene: '甲乙丙丁戊己', depth: 0, taskProfile: 'worldbuilding' })
      t.eq(c2.data.search.cache.hit, true, '相同内容第二次命中混合检索缓存')
      const updated = await call('wb_write', {
        action: 'update',
        target: { sid: cacheEntry.data.sid },
        baseRev: c1Node.rev,
        markdown: docText({ title: '缓存条目', summary: '庚辛壬癸子丑，用于缓存失效测试。', detail: '更新后的正文。', sources: [SOURCE_B] }),
        reason: 'r154：更新正文摘要以验证缓存失效',
      })
      t.eq(updated.ok, true, '更新缓存条目正文成功')
      const c3 = await call('wb_brief', { scene: '甲乙丙丁戊己', depth: 0, taskProfile: 'worldbuilding' })
      t.eq(c3.code, 'NOT_FOUND', '正文摘要变化后旧缓存失效（旧锚点词不再命中）')
      const c4 = await call('wb_brief', { scene: '庚辛壬癸子丑', depth: 0, taskProfile: 'worldbuilding' })
      t.ok(c4.data.nodes.some((n) => n.name === '缓存条目'), '新正文摘要可命中')
      t.eq(c4.data.search.cache.hit, false, '失效后重建新缓存键')
      t.eq(c4.data.search.cache.version.length > 0 && c4.data.search.cache.extractor.length > 0, true, 'search.cache 暴露内容/抽取器版本')

      /* ── 12. 旧调用兼容与非法参数 ── */
      const legacy = await call('wb_brief', { scene: '人物甲与机制甲', budgetTokens: 400 })
      t.eq(legacy.ok, true, '旧调用（仅 scene/budgetTokens）兼容')
      t.eq(legacy.data.taskProfile, 'worldbuilding', '旧调用默认 taskProfile=worldbuilding')
      t.eq(legacy.data.audience, 'author', '旧调用默认 audience=author')
      t.eq(legacy.data.scope, 'global', '旧调用默认 scope=global')
      t.eq(legacy.data.storyTime, null, '旧调用默认 storyTime=null')
      t.eq(legacy.data.search?.mode, 'hybrid', '保留 search.mode=hybrid')
      t.eq(legacy.data.search?.explainable, true, '保留 search.explainable=true')
      t.ok(legacy.data.text.includes('人物甲'), '保留 text 注入块')
      t.ok(Array.isArray(legacy.data.nodes) && legacy.data.nodes.every((n) => typeof n.score === 'number' && n.reasons && typeof n.reasons.graphNeighbor === 'number'), '保留 nodes 的 score/reasons 结构')
      t.ok(Array.isArray(legacy.data.edges), '保留 edges 字段')
      t.ok(Array.isArray(legacy.data.rules) && legacy.data.rules.length >= 2, '保留 rules 字段')
      const badProfile = await call('wb_brief', { names: ['人物甲'], taskProfile: 'nope' })
      t.eq(badProfile.code, 'INVALID_CONTENT', '非法 taskProfile 被拒（INVALID_CONTENT）')
      const badAudience = await call('wb_brief', { names: ['人物甲'], audience: 'nobody' })
      t.eq(badAudience.code, 'INVALID_CONTENT', '非法 audience 被拒（INVALID_CONTENT）')
      const withStory = await call('wb_brief', { names: ['人物甲'], storyTime: '第三纪 102 年', scope: 'global', audience: 'reader' })
      t.eq(withStory.data.storyTime, '第三纪 102 年', 'storyTime 原样回显')
      t.eq(withStory.data.filters.storyTime, '第三纪 102 年', 'filters 回显 storyTime')
    } finally {
      ws.cleanup()
    }
  },
}
