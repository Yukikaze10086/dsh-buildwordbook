// R4-5：面板设置（七项语义开关 + 提示词注入任务书）
//
// 用户 2026-11-25 第 2 条：基础 = 引用用户原文 / 引用AI拓展 / 先拆解再生成 / 生成思维导图；
// 高级 = 生成知识图谱 / 设定演变史 / 精确性校验。**不暴露 wb_* 能力名**，
// 但其中四项要顺带把 features 打开（否则任务书说"出导图"、agent 那边工具却是关的）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorkspace } from '../support/workspace.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const load = (rel) => import(new URL(rel, new URL('../../', import.meta.url)).href)

const { handlePanelRequest } = await load('src/interface/panel/index.mjs')
const { composePrompt, DEFAULT_TASK_PROMPT, PROMPT_TAGS } = await load('src/application/workflows/index.mjs')
const { DEFAULT_PANEL_SETTINGS, setSettingsStore } = await load('src/application/workflows/index.mjs')

function panelConfig(ws) {
  return { repoDir: '大肥鱼仓库', studioDir: '大肥鱼工作室', title: '世界观设定书', dataDir: ws.dataDir, packageDir: ROOT, version: '2.1.0' }
}

export const suite = {
  name: 'r4/面板设置与提示词注入',
  layer: 'panel',
  kind: 'new',
  batch: 'R4',
  async run(t) {
    /* ── 一组：纯函数（提示词合成） ── */
    {
      t.eq(composePrompt({}).source, 'default', '空提示词 → 用默认提示词')
      t.eq(composePrompt({}).text, DEFAULT_TASK_PROMPT, '默认提示词就是 DEFAULT_TASK_PROMPT')
      const tagsOnly = composePrompt({ promptTags: ['detail'] }).text
      t.match(tagsOnly, /尽量写细/, '只选快速选项也能合成')
      t.ok(tagsOnly.includes(DEFAULT_TASK_PROMPT), '只选快速选项时默认提示词作为正文并在尾部追加片段')
      const both = composePrompt({ prompt: '要能念出来。', promptTags: ['detail', 'concise'] })
      t.match(both.text, /要能念出来。/, '用户文本在')
      t.match(both.text, /尽量写细/, '选中的片段在')
      t.match(both.text, /能一句说清/, '第二个片段也在')
      t.eq(composePrompt({ prompt: '要能念出来。' }).source, 'user', '只填文本 → source=user')
      t.ok(Object.keys(PROMPT_TAGS).length === 4, '四个快速选项（强调详细/关系/来源/精简）')
    }

    /* ── 二组：设置读写 + features 联动 + 任务书注入 ── */
    {
      const ws = await makeWorkspace({ name: 'setting' })
      /**
       * 面板设置**不再存进工作区**（2026-11-26 用户裁决）：默认落在插件代码同层的
       * panel-settings.json。测试里把它指到工作区外的临时文件，才能验证"设置与工作区无关"。
       */
      const settingsStore = path.join(ws.dataDir, 'panel-settings.json')
      setSettingsStore(settingsStore)
      try {
        const config = panelConfig(ws)
        const post = (body) => handlePanelRequest({ method: 'POST', body: { ...body, cwd: ws.cwd, sessionId: ws.sessionId }, config, sessions: ws.sessions })

        const initial = (await post({ action: 'settings' })).body.result
        t.eq(initial.settings.useUserSource, true, '默认引用用户原文')
        t.eq(initial.settings.useAiSupplement, true, '默认引用 AI 拓展')
        t.eq(initial.settings.twoPhase, true, '默认先拆解再生成（强制两段式）')
        t.eq(initial.settings.mindmap, false, '默认不生成导图（高级功能默认关）')
        t.eq(initial.settings.graph, false, '默认不生成图谱')
        t.eq(initial.settings.strictValidate, false, '默认不跑严格校验')
        t.eq(DEFAULT_PANEL_SETTINGS.prompt, '', '默认提示词为空（= 用内置默认）')

        const pipeline = (await post({ action: 'pipeline' })).body.result
        t.ok(typeof pipeline.promptLibrary?.defaultPrompt === 'string' && pipeline.promptLibrary.defaultPrompt.length > 20, '提示词库带默认提示词')
        t.eq(pipeline.promptLibrary.tags.length, 4, '提示词库带四个快速选项')

        /**
         * 回归（用户实测"设置页点不动、提示词空"）：
         * ① `status` 以前回 `settings: {}` —— 面板 mergeResult 时会把整份设置覆盖成空，
         *    于是"点了开关 → 保存成功 → 下一次 status → 又变回未勾选"；
         * ② `promptLibrary` 只在 pipeline 里回、客户端从不合并 → 快速选项与默认提示词都拿不到。
         */
        const statusShot = (await post({ action: 'status' })).body.result
        t.eq(statusShot.settings?.useUserSource, true, 'status 回真实设置（不是空对象）')
        t.eq(statusShot.promptLibrary?.tags?.length, 4, 'status 也带提示词库（面板不必等 pipeline）')
        await post({ action: 'settings', patch: { twoPhase: true } })
        const afterWrite = (await post({ action: 'status' })).body.result
        t.eq(afterWrite.settings?.twoPhase, true, '保存过的设置不会被下一次 status 抹掉')

        // 语义开关 → 能力开关
        const on = (await post({ action: 'settings', patch: { mindmap: true, graph: true, evolution: true, strictValidate: true } })).body.result
        t.includes(on.changed, 'mindmap', 'changed 里有 mindmap')
        t.eq(on.features?.mindmap, true, '开导图 → features.mindmap 同步为 true')
        t.eq(on.features?.graph, true, '开图谱 → features.graph 同步')
        t.eq(on.features?.evolution, true, '开演变史 → features.evolution 同步')
        t.eq(on.features?.validate, true, 'validate 能力默认开启；strictValidate 不再作为它的耦合开关')
        const again = (await post({ action: 'settings', patch: { mindmap: false } })).body.result
        t.eq(again.features?.mindmap, false, '关掉导图 → features.mindmap 也关')

        // 不认识的键被拒
        const bad = (await post({ action: 'settings', patch: { wb_mindmap: true } })).body.result
        t.includes(bad.rejected, 'wb_mindmap', '不认识的键进 rejected（不静默吞掉）')

        // 提示词落盘
        const saved = (await post({ action: 'settings', patch: { prompt: '面向跑团主持人。', promptTags: ['source'] } })).body.result
        t.includes(saved.changed, 'prompt', '提示词保存')
        // 本套件显式 setSettingsStore(...) 到工作区外：配置了外部 store 时不再往工作区写第二份
        // （默认部署没有 store → 写工作区 settings.json + 数据目录镜像，见 r33）
        t.eq(fs.existsSync(path.join(ws.paths.logs, 'settings.json')), false, '配置外部 settingsStore 时不重复写工作区')
        const onDisk = JSON.parse(fs.readFileSync(settingsStore, 'utf8'))
        t.eq(onDisk.prompt, '面向跑团主持人。', '盘上存了提示词')
        t.eq(onDisk.promptTags.join(','), 'source', '盘上存了快速选项')

        // 任务书注入：口径 + 提示词
        const b64 = (text) => Buffer.from(text, 'utf8').toString('base64')
        // V2：先通过面板建组（注册表 + 组目录），再导入到该组。
        const madeFirst = await post({ action: 'groups', create: '第一卷' })
        t.eq(madeFirst.body.ok, true, '面板先建第一卷（V2 注册表）')
        await post({ action: 'import', groups: [{ name: '第一卷', files: [{ name: '稿子.txt', data: b64('北方有霜城。'.repeat(20)) }] }] })
        const scan = (await post({ action: 'scan' })).body.result
        const ids = (scan.inventory.entries ?? []).filter((e) => e.kind !== 'invalid').map((e) => e.id)
        await post({ action: 'confirm', selected: ids })
        const task = await post({ action: 'task', mode: 'full' })
        t.eq(task.body.result?.ok, true, '任务书生成成功')
        const md = fs.readFileSync(path.resolve(ws.cwd, task.body.result?.taskPath ?? ws.paths.task), 'utf8')
        t.includes(md, '## 本次口径', '任务书里有「本次口径」')
        t.includes(md, '## 用户对这本书的要求（提示词）', '任务书里有提示词段')
        t.includes(md, '面向跑团主持人。', '注入了用户提示词')
        t.includes(md, '每条设定都要能指回来源', '注入了「强调来源」那句')
        t.ok(!md.includes('wb_export_mindmap'), '导图已关 → 任务书里不出现导图步骤')
        t.includes(md, 'wb_graph', '图谱已开 → 任务书里出现图谱步骤')

        // 关掉"引用用户原文" → 口径改成不要求溯源
        await post({ action: 'settings', patch: { useUserSource: false } })
        const task2 = await post({ action: 'task', mode: 'full' })
        const md2 = fs.readFileSync(path.resolve(ws.cwd, task2.body.result?.taskPath ?? ws.paths.task), 'utf8')
        t.includes(md2, '不要求**溯源', '关掉「引用用户原文」后口径随之改变')

        /**
         * 设置**以面板（浏览器）为准**（2026-11-26 用户裁决）：
         * 面板把 localStorage 那份随请求带上来，服务端按它合成任务书 ——
         * 即使服务端设置文件没写成 / 写的是旧值，口径也必须跟着面板走。
         */
        await post({ action: 'settings', patch: { mindmap: false, graph: true, useUserSource: true } })
        const withOverride = await post({
          action: 'task',
          mode: 'full',
          settingsOverride: { mindmap: true, graph: false, useUserSource: false },
        })
        t.eq(withOverride.body.result?.ok, true, '带 settingsOverride 也能生成任务书')
        const mdOverride = fs.readFileSync(path.join(ws.cwd, withOverride.body.result?.taskPath ?? ws.paths.task), 'utf8')
        t.includes(mdOverride, 'wb_export_mindmap', '面板说开导图 → 任务书里有导图步骤（覆盖服务端设置）')
        t.ok(!mdOverride.includes('wb_graph'), '面板说关图谱 → 任务书里没有图谱步骤')
        t.includes(mdOverride, '不要求**溯源', '面板说关溯源 → 任务书口径跟着改')

        // 提示词清空 → 回默认提示词
        await post({ action: 'settings', patch: { prompt: '', promptTags: [] } })
        const task3 = await post({ action: 'task', mode: 'full' })
        const md3 = fs.readFileSync(path.join(ws.cwd, task3.body.result?.taskPath ?? ws.paths.task), 'utf8')
        t.includes(md3, DEFAULT_TASK_PROMPT.split('\n')[0], '提示词清空后注入默认提示词')

        // 增强类型已随增强层移除：设置键被拒，任务书不再注入增强类型段。
        const rejectedEnhancement = (await post({ action: 'settings', patch: { prompt: '', promptTags: [], enhancementTypes: ['trpg_module'] } })).body.result
        t.includes(rejectedEnhancement.rejected, 'enhancementTypes', '增强类型设置键已移除并被拒')
        const taskNoEnhance = await post({ action: 'task', mode: 'full' })
        const mdNoEnhance = fs.readFileSync(path.join(ws.cwd, taskNoEnhance.body.result?.taskPath ?? ws.paths.task), 'utf8')
        t.eq(mdNoEnhance.includes('本轮启用的世界书增强类型'), false, '任务书不再注入增强类型段')

        // 保存设置 → 工作区生成对应的提示词设置文件
        const savedPage = await post({
          action: 'settings',
          patch: { prompt: '给主持人看的版本。', promptTags: ['detail'] },
          writeWorkspaceFile: true,
        })
        const promptFileRel = savedPage.body?.result?.promptSettingsFile
        t.includes(String(promptFileRel ?? ''), '提示词设置.json', '保存设置返回工作区提示词设置文件路径')
        t.ok(promptFileRel ? fs.existsSync(path.join(ws.cwd, promptFileRel)) : false, '提示词设置文件真的写在工作区')
        if (promptFileRel) {
          const savedJson = JSON.parse(fs.readFileSync(path.join(ws.cwd, promptFileRel), 'utf8'))
          t.eq(savedJson.prompt, '给主持人看的版本。', '文件内保存一次性提示词')
          t.eq((savedJson.promptTags ?? []).join(','), 'detail', '文件内保存注入片段')
          t.eq('enhancementTypes' in savedJson, false, '文件内不再保存增强类型')
          t.includes(savedJson.defaultPrompt, DEFAULT_TASK_PROMPT.split('\n')[0], '文件内带默认提示词，便于读取')
          t.includes(savedJson.composedPrompt, '尽量写细', '文件内带合成后的提示词')
          const removedPage = await post({
            action: 'settings',
            patch: { prompt: '', promptTags: [] },
            removeWorkspaceFile: true,
          })
          t.includes(String(removedPage.body?.result?.promptSettingsFileRemoved ?? ''), '提示词设置.json', '清空/恢复默认返回已移除的提示词设置文件')
          t.eq(fs.existsSync(path.join(ws.cwd, promptFileRel)), false, '清空/恢复默认会移除过期的提示词设置文件')
        }
        await post({ action: 'settings', patch: { prompt: '', promptTags: [] } })

        // 客户端静态守卫：默认提示词要**回填**进显示框；四段式布局与三个确认动作
        const clientSrc = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
        t.includes(clientSrc, '|| promptLib.defaultPrompt', '提示词显示框回填默认提示词')
        t.includes(clientSrc, 'promptTags.includes(tag.key)', '四种注入预设按勾选状态高亮')
        t.includes(clientSrc, "'aria-pressed': promptTags.includes(tag.key)", '预设按钮暴露 aria-pressed 状态')
        t.includes(clientSrc, 'promptLocked', '提示词页操作有统一进行中锁')
        t.includes(clientSrc, 'removeWorkspaceFile: true', '清空/恢复默认同步清理已生成的工作区提示词设置文件')
        t.includes(clientSrc, "...next.filter((item) => item.kind === 'error')", '新的成功提示替换旧成功提示，不再堆积')
        t.eq(clientSrc.includes('void sendPromptPagePatch({ prompt: nextText'), false, '预设切换不绕过保存按钮自动落盘')
        const cssSrc = fs.readFileSync(path.join(ROOT, 'client.css'), 'utf8')
        t.includes(cssSrc, 'flex:1 1 104px', '窄面板下预设按钮允许换行（最小宽度）')
        t.eq(clientSrc.includes('当前注入：'), false, '不再显示"当前注入"摘要')
        t.eq(clientSrc.includes('最终注入预览'), false, '不再显示"最终注入预览"')
        t.eq(clientSrc.includes('设定集类型模板'), false, '不再显示"设定集类型模板"')
        for (const label of ['清空设置', '恢复默认', '保存设置']) {
          t.includes(clientSrc, label, `提示词页含「${label}」`)
        }
        t.eq(clientSrc.includes('世界书增强类型'), true, '2.2.2 冻结层保留世界书增强类型')
        t.eq(clientSrc.includes('增强页管理'), true, '2.2.2 冻结层保留增强页管理')
        t.eq(clientSrc.includes('刷新模型'), true, '2.2.2 冻结层保留刷新模型按钮')
        t.eq(clientSrc.includes('当前DSH 默认：'), false, '模型卡不再显示当前DSH默认行')
        t.includes(clientSrc, '模型目录来自 DSH 接口', '2.2.2 保留原模型卡说明')
      } finally {
        ws.cleanup()
      }
    }

    /* ── 三组：设置独立存储 + 提示词库（多份） ──────────────────
     * 用户 2026-11-26 裁决：通用设置存在**插件代码同层**的 panel-settings.json，
     * 不跟工作区走；工作区里只留语料与台账（新增/引用次数走本地台账）。
     */
    {
      const ws = await makeWorkspace({ name: 'setting-lib' })
      const store = path.join(ws.dataDir, 'panel-settings.json')
      setSettingsStore(store)
      try {
        const config = panelConfig(ws)
        const post = (body) => handlePanelRequest({ method: 'POST', body: { ...body, cwd: ws.cwd, sessionId: ws.sessionId }, config, sessions: ws.sessions })

        // ① 存两份提示词 + 选中第二份
        const first = await post({ action: 'settings', patch: { prompts: [{ id: 'p1', name: '简洁版', text: '只写规则。' }], activePromptId: 'p1' } })
        t.eq(first.body.result.settings.prompts.length, 1, '提示词库能存一份')
        const second = await post({
          action: 'settings',
          patch: {
            prompts: [
              { id: 'p1', name: '简洁版', text: '只写规则。' },
              { id: 'p2', name: '详细版', text: '机制、代价、例外都写清。' },
            ],
            activePromptId: 'p2',
            prompt: '机制、代价、例外都写清。',
          },
        })
        t.eq(second.body.result.settings.prompts.length, 2, '能同时保存多份提示词')
        t.eq(second.body.result.settings.activePromptId, 'p2', '记住当前选中的那一份')

        // ② 换一个"工作区"再读设置：仍是同一份配置（设置不跟工作区走）
        const other = await makeWorkspace({ name: 'setting-lib-other' })
        try {
          const otherConfig = panelConfig(other)
          const reread = await handlePanelRequest({
            method: 'POST',
            body: { action: 'settings', cwd: other.cwd, sessionId: other.sessionId },
            config: otherConfig,
            sessions: other.sessions,
          })
          t.eq(reread.body.result.settings.prompts.length, 2, '换工作区后提示词库还在（设置存在插件目录，不在工作区）')
          t.eq(reread.body.result.settings.activePromptId, 'p2', '换工作区后选中项也还在')
          t.eq(fs.existsSync(path.join(other.paths.logs, 'settings.json')), false, '新工作区里不会写 settings.json')
        } finally {
          other.cleanup()
        }

        // ③ 非法条目必须被拒（不是静默丢弃）
        const bad = await post({ action: 'settings', patch: { prompts: [{ id: '', name: '坏的', text: 'x' }] } })
        t.includes(bad.body.result.rejected, 'prompts', '非法提示词条目被拒并如实回执')

        /**
         * ④ 提示词会真的进任务书（选中的那份文本 → 任务书）。
         *
         * 2026-12-04：这条原来断言 `src/application/workflows/index.mjs` 里出现 `settings.prompt`
         * —— 那是个**注释**里的子串，注释迁出后恒假，等于一条假断言。改成真行为：
         * 先确认来源（任务书要 phase 到 confirmed），再生成任务书，看选中的提示词有没有落进去。
         */
        t.ok(fs.existsSync(store), '设置落在独立配置文件里（不是工作区）')

        /* ⑤ 工作区里**只**留语料与台账：确认一次来源后，台账落在工作区，设置不落 */
        const b64 = (text) => Buffer.from(text, 'utf8').toString('base64')
        // V2：先在面板建组（注册表 + 目录 + 组库），再导入；确认会自动切到该组。
        const madeLibGroup = await post({ action: 'groups', create: '第一卷' })
        t.eq(madeLibGroup.body.ok, true, '面板先建第一卷（V2 注册表）')
        await post({ action: 'import', groups: [{ name: '第一卷', files: [{ name: '语料.txt', data: b64('北方有雪城。'.repeat(20)) }] }] })
        const scanned = (await post({ action: 'scan' })).body.result
        const ids = (scanned.inventory.entries ?? []).filter((entry) => entry.kind !== 'invalid').map((entry) => entry.id)
        const confirmedLib = await post({ action: 'confirm', selected: ids })
        t.eq(confirmedLib.body.ok, true, '确认来源成功（V2 切到第一卷）')
        const libWork = path.join(ws.cwd, '大肥鱼工作室', '第一卷', '工作区')
        t.ok(fs.existsSync(path.join(libWork, '引用历史.json')), '台账（引用历史）落在组工作区')
        t.eq(fs.existsSync(path.join(libWork, 'settings.json')), false, '设置不落在工作区（只留语料与台账）')

        // ④' 真行为：选中的提示词文本要进任务书（替代原来那条读注释的假断言）
        const task = await post({ action: 'task', mode: 'full' })
        t.eq(task.body.result?.ok, true, '确认来源后能生成任务书')
        t.includes(
          fs.readFileSync(path.resolve(ws.cwd, task.body.result?.taskPath ?? path.join(libWork, '任务书.md')), 'utf8'),
          '机制、代价、例外都写清。',
          '选中的提示词真的写进了任务书',
        )
      } finally {
        ws.cleanup()
      }
    }
  },
}
