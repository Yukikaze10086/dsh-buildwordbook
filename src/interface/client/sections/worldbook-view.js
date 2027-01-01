
      /* ══ 一、提示词（布局按用户 2026-11-26 定版：输入框 → 注入片段 → 三个按钮） ══ */
      const promptLib = result.promptLibrary ?? { defaultPrompt: '', tags: [] }
      const promptTags = Array.isArray(panelSettings.promptTags) ? panelSettings.promptTags : []

      const savedPrompts = Array.isArray(panelSettings.prompts) ? panelSettings.prompts : []
      const activePromptId = String(panelSettings.activePromptId ?? '')
      const activePrompt = savedPrompts.find((item) => item.id === activePromptId) ?? null
      const editorText = String(panelSettings.prompt ?? '')
      const newPromptId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      const autoPromptName = (text) => {
        const first = String(text ?? '')
          .split('\n')
          .map((line) => line.trim())
          .find(Boolean)
        return (first ? first.slice(0, 20) : '') || `提示词 ${savedPrompts.length + 1}`
      }
      const savePromptAll = (text, prompts, activeId) => {
        patchLocalSettings({ prompt: text, promptTags, prompts, activePromptId: activeId })
        void savePanelSetting({ prompt: text, promptTags, prompts, activePromptId: activeId }, null, { quiet: true })
      }

      const applyTagToPrompt = (text, piece, on) => {
        const body = String(text ?? '')
        const chunk = String(piece ?? '').trim()
        if (!chunk) return body
        const has = body.includes(chunk)
        if (on) {
          if (has) return body
          const trimmed = body.replace(/\s+$/, '')
          return trimmed ? trimmed + '\n' + chunk : chunk
        }
        if (!has) return body
        return body
          .replace(chunk, '')
          .replace(/\n{3,}/g, '\n\n')
          .replace(/^\s*\n+/, '')
          .replace(/\s+$/, '')
      }

      const promptCard = h(
        Card,
        {
          key: 'prompt',
          title: tr('提示词', 'Prompt'),
          hint: '这段文字会**注入到生成的任务书里**。空 = 用默认提示词 + 契约。设置存在面板自己的配置文件里，不跟工作区走。',
        },

        h('textarea', {
          className: 'wb-input',
          style: { minHeight: '120px' },
          placeholder: '不填 = 用默认提示词 + 契约',
          value: editorText || promptLib.defaultPrompt || '',
          onChange: (ev) => {
            setPromptTouched(true)
            setState((s) => ({ ...s, result: { ...s.result, settings: { ...(s.result?.settings ?? {}), prompt: ev.target.value } } }))
          },
        }),

        h(
          'div',
          { className: 'wb-injectRow', style: { marginTop: '8px' } },
          ...(promptLib.tags ?? []).map((tag) =>
            h(
              'button',
              {
                className: `wb-inject${promptTags.includes(tag.key) ? ' on' : ''}`,
                key: tag.key,
                title: tag.text,
                disabled: busy !== null,
                onClick: () => {
                  const on = !promptTags.includes(tag.key)
                  const nextTags = on ? [...promptTags, tag.key] : promptTags.filter((k) => k !== tag.key)

                  const shown = editorText || promptLib.defaultPrompt || ''
                  const nextText = applyTagToPrompt(shown, tag.text, on)
                  setPromptTouched(true)
                  setPrompt(nextText)
                  setState((s) => ({
                    ...s,
                    result: { ...s.result, settings: { ...(s.result?.settings ?? {}), prompt: nextText, promptTags: nextTags } },
                  }))

                  patchLocalSettings({ prompt: nextText, promptTags: nextTags })
                  void savePanelSetting({ prompt: nextText, promptTags: nextTags }, null, { quiet: true })
                },
              },
              tag.label,
            ),
          ),
          (promptLib.tags ?? []).length === 0
            ? h('span', { className: 'wb-hint', key: 'noTags' }, '提示词库还没加载到（面板数据为空时就是这样）—— 先点右上角「刷新」再来。')
            : null,
        ),

        h(
          'div',
          { className: 'wb-toolbar', style: { marginTop: '8px' } },
          h(
            'button',
            {
              className: 'wb-btn primary',
              disabled: busy !== null,
              title: activePrompt ? `用当前内容覆盖「${activePrompt.name}」` : '保存当前提示词（同时在提示词库里留一份）',
              onClick: () => {
                const text = editorText || promptLib.defaultPrompt || ''
                if (activePrompt) {
                  const next = savedPrompts.map((item) => (item.id === activePrompt.id ? { ...item, text } : item))
                  void savePromptAll(text, next, activePrompt.id)
                  return
                }
                const id = newPromptId()
                void savePromptAll(text, [...savedPrompts, { id, name: autoPromptName(text), text }], id)
              },
            },
            '保存提示词',
          ),
          h(
            'button',
            {
              className: 'wb-btn',
              disabled: busy !== null,
              title: '把输入框恢复成内置默认提示词（已保存的那些不动）',
              onClick: () => {
                setPromptTouched(true)
                setState((s) => ({
                  ...s,
                  result: { ...s.result, settings: { ...(s.result?.settings ?? {}), prompt: promptLib.defaultPrompt ?? '', activePromptId: '' } },
                }))
              },
            },
            '恢复提示词',
          ),
          h(
            'button',
            {
              className: 'wb-btn',
              disabled: busy !== null,
              title: '清空输入框（空 = 用默认提示词 + 契约；已保存的那些不动）',
              onClick: () => {
                setPromptTouched(true)
                setState((s) => ({ ...s, result: { ...s.result, settings: { ...(s.result?.settings ?? {}), prompt: '', activePromptId: '' } } }))
              },
            },
            '清空提示词',
          ),
        ),

        h(
          Fold,
          { key: 'promptLib', style: { marginTop: '8px' }, summary: `提示词库（已存 ${savedPrompts.length} 份）` },
          h(WbDropdown, {
            value: activePromptId,
            wide: true,
            placeholder: '（当前编辑，未归属任何一份）',
            title: '选一份已保存的提示词，立即送进上面的输入框',
            options: [
              { value: '', label: '（当前编辑，未归属任何一份）' },
              ...savedPrompts.map((item) => ({ value: item.id, label: item.name })),
            ],
            onPick: (id) => {
              setPromptTouched(true)
              const picked = savedPrompts.find((item) => item.id === id)
              setState((s) => ({
                ...s,
                result: {
                  ...s.result,
                  settings: { ...(s.result?.settings ?? {}), activePromptId: id || '', ...(picked ? { prompt: picked.text } : {}) },
                },
              }))
            },
          }),
          h(
            'div',
            { className: 'wb-toolbar', style: { marginTop: '8px' } },
            h(
              'button',
              {
                className: 'wb-btn',
                disabled: busy !== null,
                title: '把当前输入框另存为一份新提示词（已有的不动）',
                onClick: () => {
                  const text = editorText || promptLib.defaultPrompt || ''
                  const id = newPromptId()
                  const base = activePrompt ? `${activePrompt.name}（副本）` : autoPromptName(text)
                  void savePromptAll(text, [...savedPrompts, { id, name: base, text }], id)
                },
              },
              '另存为新提示词',
            ),
            h(
              'button',
              {
                className: 'wb-btn',
                disabled: busy !== null || !activePrompt,
                title: activePrompt ? `删除「${activePrompt.name}」` : '先在下拉里选一份',
                onClick: () => {
                  if (!activePrompt) return
                  void savePromptAll(editorText, savedPrompts.filter((item) => item.id !== activePrompt.id), '')
                },
              },
              '删除这份',
            ),
          ),
        ),
      )
        /* ══ 二、维护仓库（二级子页）：路径与维护 / 索引与台账 / 结果（校验并渲染） ══ */
        const pathRows = [
          ['仓库（你的资料）', repoDir],
          ['工作区（agent 的工作区）', products?.workbench ?? null],
          ['设定条目（txt 权威源）', docsDir],
          ['索引与台账（大肥鱼工作室/<组>/设定.db）', products?.storePath ?? null],
          ['草稿', tempDocsDir],
          ['导出文件（大肥鱼工作室/<组>/成品/导出文件）', products?.exportDir ?? null],
          ['工作日志（快照 / 台账 / 归档）', products?.stateDir ?? null],
          ['成品（最终交付）', outDir],
          ['工作室根', studioDir],
        ]
        const storeCounts = products?.store?.store?.counts ?? null
        const maintenanceSection = h(
          Fold,
          { key: 'panel-maintenance', summary: '维护仓库', style: { marginTop: '6px' } },
          sectionHead('h-paths', '路径与维护'),
          h(
            'div',
            { className: 'wb-pathList' },
            ...pathRows.map(([name, p]) =>
              h(
                'div',
                { className: 'wb-pathRow', key: name },
                h(
                  'button',
                  {
                    className: 'wb-btn',
                    disabled: busy !== null || !p,
                    title: p ? `复制绝对路径：${p}` : '状态未就绪，先点「刷新」',
                    onClick: () => void copy(`path:${name}`, p ?? ''),
                  },
                  copyLabel(`path:${name}`, '复制路径'),
                ),
                h('span', { className: 'wb-pathName' }, name),
                h('span', { className: 'wb-pathRel', title: p ?? '' }, p ? relPath(p, workspaceRef.current) : '—'),
              ),
            ),
          ),
          sectionHead('h-store', '索引与台账'),
          h(
            'div',
            { className: 'wb-kv' },
            ...[
              ['当前读取', '设定/*.txt（权威源）'],
              ['索引状态', products?.store?.ok ? '已就绪（库只是目录，删了照读）' : '还没建 —— 第一次写入时自动建'],
              ['条目 / 子条目 / 修订', storeCounts ? `${storeCounts.entries} / ${storeCounts.children} / ${storeCounts.revisions}` : '—'],
              ['当前组', result.group ? `${result.group.gid} · ${result.group.name}` : '—'],
              ['当前阶段（按盘上文件判）', `${PHASE_LABEL[phase] ?? phase}（${phase}）`],
            ].flatMap(([k, v]) => [
              h('div', { className: 'wb-k', key: `k-${k}` }, k),
              h('div', { className: 'wb-v', key: `v-${k}` }, v),
            ]),
          ),
          h(
            'p',
            { className: 'wb-cardHint', style: { margin: '6px 0 0' } },
            '索引不用手动建：第一次写入就建；旧 2.0 工作区的库走 `scripts/migrate-2.1.0.mjs`（旁路库 + 影子校验 + 切换）。',
          ),
          sectionHead('h-result', '结果（校验并渲染）'),
          h(
            'div',
            { className: 'wb-toolbar' },
            h(
              'button',
              { className: 'wb-btn primary', disabled: busy !== null, title: '按条目文档做确定性校验：结构 / 引用 / 同名 / 空字段 / 未归类', onClick: () => void validateAll() },
              busy === 'validate' ? '校验中…' : '校验整组',
            ),
            h('button', { className: 'wb-btn', disabled: busy !== null || !outDir, onClick: () => void openDir(outDir, '打开成品目录') }, '打开成品目录'),
            h('button', { className: 'wb-btn', disabled: true, title: RETIRED.store_import }, '重建索引（2.1 已移除）'),
          ),
          validationText
            ? h(
                Fold,
                { key: 'vr', style: { marginTop: '6px' }, summary: '校验报告 —— 点这里展开/收起' },
                h('pre', { className: 'wb-code', style: { marginTop: '6px', whiteSpace: 'pre-wrap' } }, validationText),
              )
            : h('p', { className: 'wb-hint', key: 'vir' }, '还没有校验报告。点「校验整组」跑一次 —— 零 token，纯脚本。'),
          h(
            'p',
            { className: 'wb-hint', key: 'normal-hint', style: { margin: '6px 0 0' } },
            '路径一律由 Host 现算（客户端不自己拼）；「复制路径」复制的是**绝对路径**，悬停看完整值。',
          ),
        )

        const QA_CHAT_URL = 'https://chat.deepseek.com/share/z1zvy4t5sswwuy27nm'

        const citeOn = panelSettings.citeEnabled !== false
        const basicCard = h(
          Card,
          {
            key: 'basic',
            title: tr('基础设置', 'Basics'),
            hint: '这几项决定这本文书怎么长。开关存在面板自己的配置文件里（插件目录下的 panel-settings.json，不跟工作区走）；专家任务的两段式/严格校验/引用由 2.2 专家契约强制，不受这里的旧开关关闭。',
          },
          h(
            LedGroup,
            {
              key: 'cite',
              label: '开启引用',
              desc: '为设定文档标注来源。打开后可以分别控制「引用原文」与「引用拓展」。',
              checked: citeOn,
              onChange: (v) => setBool('citeEnabled', v),
            },
            h(LedSwitch, {
              key: 'useUserSource',
              label: '引用原文',
              desc: '是否在设定文档里注明来源是用户的原文（即语料定位符：相对路径，可带行区间）。',
              checked: panelSettings.useUserSource !== false,
              disabled: !citeOn,
              onChange: (v) => setBool('useUserSource', v),
            }),
            h(LedSwitch, {
              key: 'useAiSupplement',
              label: '引用拓展',
              desc: '除用户外所有来源的设定补充：AI 推断、朋友给的建议、公开资料等，一律标进「AI 补充：」。',
              checked: panelSettings.useAiSupplement !== false,
              disabled: !citeOn,
              onChange: (v) => setBool('useAiSupplement', v),
            }),
          ),
          h(LedSwitch, {
            key: 'splitLinks',
            label: '链接拆解',
            desc: '打开：识别到 AI 对话分享链接时，自动拆成「用户端 / AI 端」两份存档；关闭：只做本地保存，不拆。',
            checked: panelSettings.splitLinks !== false,
            onChange: (v) => setBool('splitLinks', v),
          }),
          h(LedSwitch, {
            key: 'twoPhase',
            label: '拆解生成',
            desc: '普通任务的默认：关闭 = 工作流 A；开启 = 先拆解再聚合的工作流 B。2.2 专家任务固定开启，不受此开关关闭。',
            checked: panelSettings.twoPhase === true,
            onChange: (v) => setBool('twoPhase', v),
          }),
        )

        const advancedCard = h(
          Card,
          {
            key: 'advanced',
            title: tr('高级设置', 'Advanced'),
            hint: '进阶能力与输出选项；默认关闭。这里的开关影响普通任务默认值与输出能力，不会关闭专家系统的硬校验。',
          },
          h(LedSwitch, {
            key: 'mindmap',
            label: '思维导图',
            desc: '开启后提取关系网，派生一份便于理解的树状思维导图（零 token，脚本生成）。',
            checked: panelSettings.mindmap === true,
            onChange: (v) => setBool('mindmap', v),
          }),
          h(LedSwitch, {
            key: 'graph',
            label: '知识图谱',
            desc: '允许 agent 在完成全部流程后，额外生成一份独立的知识图谱数据库；并在处理语料时就开始考虑关系怎么建。',
            checked: panelSettings.graph === true,
            onChange: (v) => setBool('graph', v),
          }),
          h(LedSwitch, {
            key: 'evolution',
            label: '设定演变',
            desc: '从台账 / 来源事件 / 变体取时间戳，排出「萌发 → 扩充 → 定型」的演变时间线。',
            checked: panelSettings.evolution === true,
            onChange: (v) => setBool('evolution', v),
          }),
          h(LedSwitch, {
            key: 'strictValidate',
            label: '设定校验',
            desc: '普通任务的默认严格校验；2.2 专家任务固定严格，不受此开关关闭。',
            checked: panelSettings.strictValidate === true,
            onChange: (v) => setBool('strictValidate', v),
          }),
          h(LedSwitch, {
            key: 'balanceWarning',
            label: '余额提示',
            desc: '提交清单后自动查询账户余额，与本次预估消耗上限对比；不足时只提示，不阻断任务。',
            checked: panelSettings.balanceWarning !== false,
            onChange: (v) => setBool('balanceWarning', v),
          }),
        )

        const workspaceFeatures = result.features ?? {}
        const FEATURE_ROWS = [
          ['read', '读取', '读目录 / 精确读 / 来源台账（wb_list、wb_read、wb_brief、wb_sources）。'],
          ['search', '搜索', '全文检索与浏览主表（wb_search）。'],
          ['write', '写入', '写终稿与库结构操作（wb_write、wb_move、wb_groups）。'],
          ['delete', '删除', '软删除条目（wb_delete，进回收站可恢复）。'],
          ['append', '追加', '分片追加这一路（wb_write 的 append 动作）的独立开关位。'],
          ['export', '导出', '出世界书成品（wb_export_book）。'],
        ]
        const flipFeature = async (key, next) => {

          setState((s) => ({ ...s, result: mergeResult(s.result, { features: { ...(s.result?.features ?? {}), [key]: next } }) }))
          const data = await run('features', { patch: { [key]: next } })
          const p = pickPayload(data) ?? {}
          if (data?.ok === false || p?.ok === false) {
            setNotice(`能力开关没保存：${p.message ?? p.error ?? data?.message ?? '未知原因'}`)
            return
          }
          const changed = Array.isArray(p.changed) ? p.changed : []
          const rejected = Array.isArray(p.rejected) ? p.rejected : []
          setNotice(
            (changed.length ? `能力已改：${changed.join('、')}` : '服务端值没有变化') +
              (next ? '' : ' —— 关掉的能力，agent 再调对应工具会回 FEATURE_DISABLED。') +
              (rejected.length ? `　·　被拒：${rejected.join('、')}（不在能力白名单）` : ''),
          )
        }
        const featureSection = h(
          Fold,
          { key: 'panel-features', summary: '能力开关 · 本工作区', style: { marginTop: '6px' } },
          ...FEATURE_ROWS.map(([key, label, desc]) =>
            h(LedSwitch, {
              key,
              label,
              desc,
              checked: workspaceFeatures[key] === true,
              onChange: (v) => void flipFeature(key, v),
            }),
          ),
          h(
            'p',
            { className: 'wb-hint', style: { margin: '6px 0 0' } },
            '写进**当前工作区**的 大肥鱼工作室/.wb/features.json（agent 也受同一份约束），不跟浏览器或 panel-settings.json 走，换工作区互不影响。改动即时写盘；点右上角「刷新」可重读当前值。',
          ),
        )

        const diagSection = h(
              Fold,
              { key: 'diag', style: { marginTop: '2px' }, summary: '诊断信息' },
              h(
                'p',
                { className: 'wb-hint', style: { margin: '6px 0 0' } },
                `build ${CLIENT_BUILD}　·　面板设置：服务侧已存 ${Object.keys(localSettings).length} 项（工作区 settings.json + features.json）` +
                  `　·　服务端同步：${
                    !syncInfo
                      ? '还没同步过'
                      : syncInfo.ok
                        ? `成功（${syncInfo.at.slice(11, 19)}，变更 ${syncInfo.changed.length} 项）`
                        : `失败（${syncInfo.message}）`
                  }`,
              ),
              h(
                'div',
                { className: 'wb-toolbar', style: { margin: '6px 0 0' } },
                h(
                  'button',
                  {
                    className: 'wb-btn',
                    disabled: probeBusy,
                    title: '发一次 status 请求，把 HTTP 状态、耗时、回执里的 phase 和 error 原样显示出来',
                    onClick: () => {
                      void (async () => {
                        setProbeBusy(true)
                        const startedAt = Date.now()
                        const data = await send('status')

                        const payload = pickPayload(data) ?? (data && data.route ? data : null)
                        setProbeInfo({
                          at: new Date().toISOString().slice(11, 19),
                          ms: Date.now() - startedAt,
                          httpStatus: data?.httpStatus ?? null,
                          ok: data?.ok === true,
                          code: data?.code ?? null,
                          error: data?.error ?? data?.message ?? null,
                          phase: payload?.phase ?? null,
                          ready: payload?.ready ?? null,
                          workspace: data?.workspace ?? payload?.workspace ?? null,
                          source: data?.workspaceSource ?? payload?.workspaceSource ?? null,
                        })
                        setProbeBusy(false)
                      })()
                    },
                  },
                  probeBusy ? '自检中…' : '自检（面板 → 宿主）',
                ),
              ),
              probeInfo
                ? h(
                    'p',
                    { className: 'wb-hint', style: { margin: '6px 0 0', whiteSpace: 'pre-wrap' } },
                    `自检 ${probeInfo.at}：${probeInfo.ok ? '有回执' : '没拿到可用回执'}　HTTP ${probeInfo.httpStatus ?? '—'}　${probeInfo.ms}ms` +
                      `${probeInfo.code ? `　code ${probeInfo.code}` : ''}` +
                      `\nphase ${probeInfo.phase ?? '（空）'}　ready ${String(probeInfo.ready)}　来源 ${probeInfo.source ?? '（空）'}` +
                      `\n工作区 ${probeInfo.workspace ?? '（空）'}${probeInfo.error ? `\n错误 ${probeInfo.error}` : ''}` +
                      `\n说明：按钮"检查工作区 → 智能导入"的判据就是 phase ≠ idle；phase 空说明回执没到，先重启 DSH 再刷新。`,
                  )
                : null,

              readLastFailure()
                ? h(
                    'p',
                    { className: 'wb-hint', style: { margin: '6px 0 0', whiteSpace: 'pre-wrap', color: 'var(--dsw-alias-text-warning, #b45309)' } },
                    `上次失败（${readLastFailure().at}）：${readLastFailure().action ?? '—'}　HTTP ${readLastFailure().httpStatus ?? '—'}` +
                      `\n试过：${(readLastFailure().targets ?? []).join(' , ') || '（无）'}` +
                      `${readLastFailure().error ? `\n错误：${readLastFailure().error}` : ''}` +
                      `${readLastFailure().body ? `\n原始响应：${String(readLastFailure().body).slice(0, 160)}` : ''}`,
                  )
                : null,
            )

        const migrateLines = Array.isArray(migrateNote?.lines) ? migrateNote.lines : []
        const panelCard = h(
          Card,
          {
            key: 'panel',
            title: tr('面板设置', 'Panel'),
            hint: '这几项只影响面板自己怎么提醒、怎么记日志、怎么升级，不影响 agent 干活；同样存在面板配置文件里。',
          },
          boolRow({ field: 'warnings', label: '高峰期警告', desc: '在高峰期复制执行指令时，弹窗提示可能的开销与建议等待时间（可随手关掉，不阻断操作）。', reverse: true }),
          boolRow({ field: 'logs', label: '工作日志', desc: '生成工作日志文件，便于追踪报错与工具操作（大肥鱼工作室/<组>/工作区/）。', reverse: true }),
          h(
            'div',
            { className: 'wb-field', style: { marginTop: '10px' } },
            h('span', { className: 'wb-fieldLabel' }, '版本迁移'),
            h(
              'div',
              { className: 'wb-toolbar' },
              h(
                'button',
                {
                  className: 'wb-btn',
                  disabled: busy !== null,
                  title: '只读查看 apply 前置计划（不写 canon、不改台账）',
                  onClick: async () => {
                    try {
                      const data = await send('applyPlan', { ledgerPath: optLedger.path, runId: optMeta?.runId ?? null })
                      const p = pickPayload(data) ?? data ?? {}
                      if (data?.ok === false || p?.ok === false) setNotice(`读取 apply 计划失败：${p.error ?? p.message ?? '未知原因'}`)
                      else setNotice(`apply 前置计划：ready ${p.readyCount ?? 0} / pending ${p.pendingCount ?? 0}；只读，不写 canon。`)
                    } catch (error) {
                      setNotice(`读取 apply 计划失败：${error?.message ?? error}`)
                    }
                  },
                },
                '查看 apply 计划',
              ),
              result.delegation?.handoffPath
                ? h(
                    'button',
                    {
                      className: 'wb-btn',
                      disabled: busy !== null,
                      title: '由用户在面板上生成一次性 completer grant；模型不能自报授权',
                      onClick: async () => {
                        try {
                          const data = await send('completerGrant', {
                            handoffPath: result.delegation.handoffPath,
                            runId: result.delegation.runId ?? null,
                            decisionRef: '面板用户点击授权补完专家（一次性授权）',
                          })
                          const p = pickPayload(data) ?? data ?? {}
                          if (data?.ok === false || p?.ok === false || !p.id) setNotice(`生成补完授权失败：${p.error ?? p.message ?? '未知原因'}`)
                          else setNotice(p.spoken
                            ? `补完授权已生成：${p.id}；已通知父代理用该 grantId 启动独立 completer。`
                            : `补完授权已生成：${p.id}；当前没有活跃父代理，请稍后让父代理用该 grantId 启动独立 completer。`)
                        } catch (error) {
                          setNotice(`生成补完授权失败：${error?.message ?? error}`)
                        }
                      },
                    },
                    '授权补完专家',
                  )
                : null,
              h(
                'button',
                {
                  className: 'wb-btn primary',
                  disabled: busy !== null,
                  title: '把这个工作区的目录与旧库文件一键升级到 2.1.0 布局（旁路库 + 影子校验 + 切换，失败自动回滚）',
                  onClick: () =>
                    setAsk({
                      title: '一键迁移到 2.1.0？',
                      body:
                        '面板会在这个工作区上执行正式迁移：\n' +
                        '· 旧库 → 旁路库（不动原文件）→ 影子校验 → 通过后才切换；\n' +
                        '· 任何一步不对会自动回滚，原库仍在原处。\n\n' +
                        '迁移会改动工作区里的库文件，建议先备份。开始吗？',
                      onOk: () => void runMigrate(),
                    }),
                },
                busy === 'migrate' ? '迁移中…' : '一键迁移到 2.1.0',
              ),
              h(
                'button',
                { className: 'wb-btn', disabled: busy !== null, title: '只演练，不写任何文件', onClick: () => void runMigrate(true) },
                '演练（dry-run）',
              ),
            ),
            h('p', { className: 'wb-hint', style: { margin: '6px 0 0' } }, '旧工作区（2.0 及更早）用它升级；已经是 2.1 布局的工作区跑它只会报"无需迁移"。'),
            migrateLines.length
              ? h(
                  Fold,
                  { key: 'migrateLog', style: { marginTop: '6px' }, summary: `迁移日志（${migrateLines.length} 行）` },
                  h('pre', { className: 'wb-code', style: { marginTop: '6px', whiteSpace: 'pre-wrap' } }, migrateLines.join('\n')),
                )
              : null,
          ),
          h(
            'div',
            { className: 'wb-field', style: { marginTop: '10px' } },
            h(
              'a',
              {
                className: 'wb-btn wb-qaLink',
                href: QA_CHAT_URL,
                target: '_blank',
                rel: 'noopener noreferrer',
                title: `在浏览器里打开官方答疑对话：${QA_CHAT_URL}`,
              },
              '问答答疑（打开官方答疑对话 ↗）',
            ),
          ),

          featureSection,
          maintenanceSection,
          diagSection,
        )

        const settingsCards = [basicCard, advancedCard, panelCard]
        const cards = h('div', { className: 'wb-cards' }, settingsCards)

        const askModal = !ask
          ? null
          : h(
              'div',
              {
                className: 'wb-overlay',
                key: 'ask',
                onClick: (ev) => {
                  if (ev.target === ev.currentTarget) setAsk(null)
                },
              },
              h(
                'div',
                { className: 'wb-modal', onClick: (ev) => ev.stopPropagation() },
                h('div', { className: 'wb-modalHead' }, h('span', { className: 'wb-modalTitle' }, ask.title)),
                h('p', { className: 'wb-p', style: { whiteSpace: 'pre-wrap' } }, ask.body),
                h(
                  'div',
                  { className: 'wb-modalFoot' },
                  h('button', { className: 'wb-btn', onClick: () => setAsk(null) }, tr('取消', 'Cancel')),
                  h(
                    'button',
                    {
                      className: 'wb-btn primary',
                      onClick: () => {
                        const ok = ask.onOk
                        setAsk(null)
                        if (ok) ok()
                      },
                    },
                    '确定',
                  ),
                ),
              ),
            )

        return h(
          'div',
          { className: 'wb-root', ref: rootRef },
          inlineStyleFallback,
          header,
          h(
            'div',
            { className: 'wb-body' },

            !result?.ok && result?.phase === undefined
              ? h(
                  'div',
                  { className: 'wb-warn', key: 'stale' },

                  null,
                  `面板数据还没加载到，这里的改动**不会生效**。先点右上角「刷新」。${staleReasonText(result, stateRef.current)}`,
                )
              : null,
            notice ? h('div', { className: 'wb-warn', key: 'notice' }, notice) : null,
            cards,
          ),
          askModal,
        )
      }

      const zones = []
      const recoveryInfo = result?.expertRecovery && typeof result.expertRecovery === 'object' ? result.expertRecovery : null
      if (recoveryInfo) {
        const rc = recoveryInfo
        zones.push(
          h(
            Zone,
            { key: 'expertRecovery', title: `专家恢复信息 · ${rc.runId ?? ''}` },
            h('p', { className: 'wb-hint' }, '以下为上一轮专家编排留下的未完成步骤/检查点/预算记录；可点「② 执行」重新启动专家并使用恢复能力。'),
            h('pre', { className: 'wb-code', style: { whiteSpace: 'pre-wrap' } }, JSON.stringify({
              unfinished: rc.unfinished ?? [], restart: rc.restart ?? null, waiting: rc.waiting ?? null, budget: rc.budget ?? null, checkpoints: rc.checkpoints ?? [],
            }, null, 2)),
          ),
        )
      }



      const checkAndCreate = async () => {
        let data = await run('status', { init: true })
        let r = pickPayload(data) ?? {}
        if (data?.ok === false || r?.ok === false) {
          const why = r.message ?? r.error ?? data?.message ?? '未知原因'
          const hint = r.hint ?? data?.hint ?? ''
          setNotice(`检查工作区失败：${why}${hint ? ` —— ${hint}` : ''}`)
          return
        }

        if (r.ready !== true) {
          const prepared = await run('status', { init: true })
          const pr = pickPayload(prepared) ?? {}
          if (prepared?.ok === false || pr?.ok === false) {
            const why = pr.message ?? pr.error ?? prepared?.message ?? '未知原因'
            const hint = pr.hint ?? prepared?.hint ?? ''
            setNotice(`建工作区失败：${why}${hint ? ` —— ${hint}` : ''}`)
            return
          }
          data = prepared
          r = pr
        }
        const layout = r.layout ?? null
        const created = r.created?.length ?? 0
        const dir = r.workspace ?? workspaceRef.current ?? '（未知目录）'

        if (layout && layout.ready !== true) {
          setNotice(`工作区没建齐：还缺 ${layout.missingLabels?.join('、') ?? '若干目录'} —— ${dir}`)
          return
        }
        setNotice(
          `工作区已就绪：${layout?.total ?? 9} 项目录齐备${created ? `（本次新建 ${created} 项）` : ''}` +
            ` · ${dir}` +
            `${r.workspaceSource ? `（来源 ${r.workspaceSource}）` : ''}`,
        )

        // 建齐后必须把新状态拉回来，否则按钮仍停在「检查工作区」（2026-12-04）
        await refresh()
        heartbeatRef.current?.()
      }

      /**
       * 按钮判据（2026-12-04 改）：**以 `layout.ready` 为准**。
       *
       * 以前是 `phase !== 'idle' || ready`，而 `phase` 只看盘上的清单/任务书，
       * 目录被删光时它仍可能是 workspace_ready —— 于是按钮直接是「智能导入」，
       * 用户没有"把工作区建齐"的入口。现在：服务端给了 layout 就用 layout；
       * 没给（老回执）才退回旧判据。
       */
      const layoutReady = result?.layout?.ready
      const workspaceReadyFlag = result?.ready === true || layoutReady === true
      const wsReady = typeof layoutReady === 'boolean' ? layoutReady : phase !== 'idle' || workspaceReadyFlag

      const groupList = Array.isArray(result.groups) ? result.groups : []
      const currentGid = result.group?.gid ?? null

      const invGroups = Array.isArray(inventory?.groups) ? inventory.groups : []
      const invEntries = invGroups.flatMap((group) => group.entries ?? [])

      const collapsedInvGroups = invGroups.filter((group) => !openGids.includes(group.gid))

      const expandedInvGroups = openGids.map((gid) => invGroups.find((group) => group.gid === gid)).filter(Boolean)

      const renderGroupNode = (group) => {
        const checkable = group.entries.filter((e) => e.selectable !== false)
        const allChecked = checkable.length > 0 && checkable.every((e) => checked[e.id] === true)
        const someChecked = !allChecked && checkable.some((e) => checked[e.id] === true)
        const isDropTarget = dragOverGid === group.gid
        return h(
          'details',
          {
            className: 'wb-dd wb-details wb-grpBox',
            key: `g-${group.gid}`,

            id: `wb-inv-${group.gid}`,

            open: openGids.includes(group.gid),
            onToggle: (ev) => {
              if (ev.target !== ev.currentTarget) return
              const gid = group.gid
              const nextOpen = Boolean(ev.target.open)
              setOpenGids((list) =>
                nextOpen ? [...list.filter((item) => item !== gid), gid] : list.filter((item) => item !== gid),
              )
            },

            onDragOver: (ev) => {
              if (!draggingId) return
              ev.preventDefault()
              if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
              if (dragOverGid !== group.gid) setDragOverGid(group.gid)
            },
            onDragLeave: () => {
              if (dragOverGid === group.gid) setDragOverGid(null)
            },
            onDrop: (ev) => {
              const id = ev.dataTransfer?.getData('text/wb-entry') || draggingId
              ev.preventDefault()
              setDragOverGid(null)
              setDraggingId(null)
              if (id) void doRegroup({ moves: [{ id, gid: group.gid }] })
            },
            style: isDropTarget ? { outline: '2px dashed currentColor', outlineOffset: '2px' } : undefined,
          },
          h(
            'summary',
            { className: 'wb-ddHead' },
            h(
              'span',
              { className: 'wb-ddValue' },
              `组 ${group.gid} · ${group.name}（${group.entries.length} 份` +
                `${group.entries.length ? ` · 新增 ${group.newCount ?? 0} / 历史 ${group.historyCount ?? 0}` : ''}）`,
            ),
            h('span', { className: 'wb-ddChev' }),
          ),
          h(
            'div',
            { className: 'wb-list', style: { marginTop: '6px' } },

            h(
              'div',
              { className: 'wb-row wb-allRow', key: '__selectAll' },
              h('input', {
                type: 'checkbox',
                checked: allChecked,
                disabled: checkable.length === 0 || busy !== null,
                ref: (el) => {
                  if (el) el.indeterminate = someChecked
                },
                title: '全选 / 取消本组（只影响可勾选的来源）',
                onChange: (ev) => {
                  const next = { ...checked }
                  for (const e of checkable) next[e.id] = ev.target.checked
                  syncChecked(next)
                },
              }),
              h('span', { className: 'wb-name' }, `全选本组（${checkable.length} 项）`),
              h('span', { className: 'wb-meta' }, allChecked ? '已全选' : someChecked ? '选了部分' : ''),
              h('span', { style: { flex: 1 } }),
              h(
                'button',
                {
                  className: 'wb-btn',
                  type: 'button',
                  disabled: busy !== null || regroupBusy !== null || group.gid === '00',
                  title: group.gid === '00' ? '默认组 00 不能释放' : '释放该组：仓库来源移到默认组，工作室产物保留并备份',
                  onClick: () => void releaseGroupAction(group.gid),
                },
                '释放此组',
              ),
              h(
                'button',
                {
                  className: 'wb-btn',
                  type: 'button',
                  disabled: busy !== null || regroupBusy !== null,
                  title: '只改组名，不改目录、文件与条目',
                  onClick: () => void renameGroupAction(group.gid, group.name),
                },
                '重命名',
              ),
            ),
            group.entries.length
              ? group.entries.map((entry) =>
                  h(
                    'div',
                    {
                      className: 'wb-row',
                      key: entry.id,
                      draggable: busy === null && entry.selectable !== false,
                      title: '拖到别的组上可以改归类（只改归类，不动文件）',
                      onDragStart: (ev) => {
                        setDraggingId(entry.id)
                        if (ev.dataTransfer) {
                          ev.dataTransfer.effectAllowed = 'move'
                          ev.dataTransfer.setData('text/wb-entry', String(entry.id))
                        }
                      },
                      onDragEnd: () => {
                        setDraggingId(null)
                        setDragOverGid(null)
                      },
                    },
                    h('input', {
                      type: 'checkbox',
                      checked: checked[entry.id] === true,
                      disabled: entry.selectable === false || busy !== null,
                      onChange: (ev) => syncChecked({ ...checked, [entry.id]: ev.target.checked }),
                    }),
                    h('span', { className: `wb-tag${entry.status === 'new' ? ' new' : ''}` }, entry.status === 'new' ? '新增' : '历史'),
                    h('span', { className: 'wb-tag' }, entry.kind === 'file' ? '文件' : entry.kind === 'url' ? '链接' : '无效'),
                    h('span', { className: 'wb-name', title: entry.relPath ?? entry.label }, entry.label),
                    entry.kind === 'file'
                      ? h(WbDropdown, {
                          value: roles[entry.id] ?? (ROLE_OPTIONS.some(([v]) => v === entry.role) ? entry.role : 'user-material'),
                          title: '这条来源的角色 —— 决定它算用户侧还是 AI 侧（「用户原文」只能用用户侧）',
                          options: ROLE_OPTIONS.map(([value, label]) => ({ value, label })),
                          onPick: (next) => setRoles((r) => ({ ...r, [entry.id]: next })),
                        })
                      : h('span', { className: 'wb-tag' }, entry.role ?? '—'),
                    entry.kind === 'file'
                      ? h(
                          'span',
                          { className: 'wb-meta', title: '台账累计引用次数 · 被现有设定条目引用篇数' },
                          `引用 ${entry.times ?? 0} 次 · 被 ${entry.refEntries ?? 0} 条设定引用`,
                        )
                      : null,
                    h('span', { className: 'wb-meta' }, entry.size ?? ''),
                  ),
                )
              : h('p', { className: 'wb-hint' }, isDropTarget ? '松手就归到这个组。' : '这个组还没有来源 —— 把条目拖到这一块上即可归类。'),
          ),
        )
      }

      const syncChecked = (next) => {
        setChecked(next)
        const keys = []
        for (const entry of invEntries) {
          if (next[entry.id] !== true) continue
          if (entry.kind === 'url' && entry.url) keys.push(`url:${entry.url}`)
          else if (entry.kind === 'file' && (entry.relPath || entry.path)) keys.push(`file:${entry.relPath ?? entry.path}`)
        }
        void send('check', { checked: keys })
      }

      const hasPendingInventory = Boolean(inventory) && !inventory?.confirmedAt
      const listOpen = sheetListOpen

      const doRegroup = async ({ createGroup = null, moves = [] } = {}) => {
        if (regroupBusy) return null
        setRegroupBusy(createGroup ? 'create' : 'move')
        const data = await send('regroup', { createGroup, moves })
        setRegroupBusy(null)
        const p = pickPayload(data) ?? data ?? {}
        if (data?.ok === false || p?.ok === false) {
          setNotice(`重组失败：${explainStaleAction(p.message ?? p.error ?? p.hint ?? '未知原因')}`)
          return null
        }
        if (createGroup) {
          setNewGroupName('')
          const made = Array.isArray(p.created) ? p.created[0] : null
          if (made) {

            setOpenGids((list) => [...list.filter((gid) => gid !== made.gid), made.gid])
            setNotice(`已建组 ${made.gid} · ${made.name}：把条目拖到它上面即可归类。`)
          }
        } else if (p.moved) {
          setNotice(`已把 ${p.moved} 条来源挪到新组。`)
        }
        void loadPipeline()
        void refresh()
        return p
      }

      const finishOnboard = () => {
        markOnboardFlag()
        setOnboardClosed(true)
        setOnboardOpen(false)
        setOnboardStep(0)
        void send('onboarding', { seen: true })
      }

      const finishSplash = () => {
        markSplashFlag()
        setSplashClosed(true)
      }

      const openImport = () => {
        setImportHint(null)
        setImportOpen(true)
      }

      const readDroppedFiles = (fileList) =>
        Promise.all(
          Array.from(fileList ?? []).map(
            (f) =>
              new Promise((resolve) => {
                if (typeof FileReader === 'undefined') return resolve({ name: f.name, error: '当前环境没有 FileReader' })
                if (f.size > 12 * 1024 * 1024) return resolve({ name: f.name, error: '超过 12MB' })
                const reader = new FileReader()
                reader.onload = () => resolve({ name: f.name, size: f.size, data: String(reader.result ?? '').split(',')[1] ?? '' })
                reader.onerror = () => resolve({ name: f.name, error: '读取失败' })
                reader.readAsDataURL(f)
              }),
          ),
        )

      const addFilesToGroup = async (groupId, fileList) => {
        if (!fileList || fileList.length === 0) return
        const results = await readDroppedFiles(fileList)
        const good = results.filter((r) => !r.error && r.data)
        setImportGroups((groups) => groups.map((g) => (g.id === groupId ? { ...g, files: [...g.files, ...good] } : g)))
        const bad = results.filter((r) => r.error)

        if (bad.length) {
          const text = `有 ${bad.length} 个文件读不进来：${bad.map((b) => `${b.name}（${b.error}）`).join('、')}`
          setNotice(text)
          setImportHint(text)
        }
      }

      const addImportGroup = () => {
        setImportGroups((groups) => {
          const nextId = groups.reduce((n, g) => Math.max(n, g.id), 0) + 1
          return [{ id: nextId, mode: 'create', name: '', files: [], links: [{ url: '', name: '' }] }, ...groups]
        })
      }

      const createImportGroup = async (group) => {
        if (importBusy) return
        setImportBusy('group')
        try {
          const typed = String(group.name ?? '').trim()
          const data = await send('groups', { create: typed || true })
          const p = data?.data ?? data?.result ?? data ?? {}
          if (data?.ok === false || p?.ok === false) {
            setImportHint(`建组失败：${p.message ?? p.error ?? p.hint ?? '未知原因'}`)
            return
          }
          const created = p.created ?? null
          const name = String(created?.name ?? typed ?? '').trim()
          setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, mode: 'pick', name } : it)))
          setImportHint(name ? `已创建组「${name}」，这个组块现在指向它。` : '已创建新组。')
          void refresh()
        } catch (error) {
          setImportHint(`建组失败：${error?.message ?? String(error)}`)
        } finally {
          setImportBusy(null)
        }
      }

      const submitImport = async () => {
        if (importBusy) return
        setImportBusy('import')

        const blockName = (group) => String(group?.name ?? '').trim() || undefined
        const groups = importGroups
          .filter((g) => (g.files ?? []).length > 0)
          .map((g) => ({ name: blockName(g), files: g.files.map((f) => ({ name: f.name, data: f.data })) }))
        const links = importGroups
          .flatMap((g) =>
            (g.links ?? []).map((l) => ({ url: String(l.url ?? '').trim(), name: String(l.name ?? '').trim(), group: blockName(g) })),
          )
          .filter((l) => l.url)
        const data = await send('import', { groups, links })
        setImportBusy(null)
        const p = pickPayload(data) ?? data ?? {}
        if (data?.ok === false || p?.ok === false) {
          setNotice(`导入失败：${p.message ?? p.error ?? p.hint ?? '未知原因'}`)
          return
        }
        setImportOpen(false)
        setImportHint(null)
        setImportGroups([{ id: 0, mode: 'pick', name: '', files: [], links: [{ url: '', name: '' }] }])
        const added = p.counts?.added ?? p.counts?.links ?? 0
        const dup = p.counts?.duplicates ?? 0
        const dupFiles = p.counts?.duplicateFiles ?? 0
        const skipReasons = (p.skipped ?? []).map((item) => item?.reason).filter(Boolean)
        const splitNote =
          (p.split?.created?.length ?? 0) > 0
            ? `；分享链接已拆成 ${p.split.created.length} 组文件`
            : (p.split?.existing?.length ?? 0) > 0
              ? `；${p.split.existing.length} 条分享链接之前就拆过（不重复抓）`
              : (p.split?.failed?.length ?? 0) > 0
                ? `；${p.split.failed.length} 条分享链接没抓到正文（已只登记 URL）`
                : ''
        setNotice(

          `已导入 ${p.counts?.files ?? 0} 个文件；链接新增 ${added} 条${dup > 0 ? `、重复 ${dup} 条（已跳过）` : ''}${splitNote}` +
            `${dupFiles > 0 ? `；${dupFiles} 个文件在本组里已经有了（已跳过）` : ''}` +
            `${p.counts?.groups ? `，新建 ${p.counts.groups} 个语料组` : ''}` +
            `${skipReasons.length > 0 ? `。有 ${skipReasons.length} 项没导入：${skipReasons[0]}` : ''}` +
            `。${p.next ?? '点「生成清单」把它们列出来。'}`,
        )
        void refresh()
      }

      const releaseGroupAction = async (gid) => {
        const target = String(gid ?? '').trim()
        if (!target || target === '00') {
          setNotice('默认组 00 不能释放：未分组的条目都在它下面。')
          return
        }
        const yes =
          typeof window !== 'undefined' && typeof window.confirm === 'function'
            ? window.confirm(`释放组 ${target}？大肥鱼仓库里该组的来源会移到默认组；大肥鱼工作室里的产物保留原地并生成 ZIP 备份与重建清单。`)
            : true
        if (!yes) return
        const data = await send('groups', { release: target })
        const p = data?.data ?? data?.result ?? data ?? {}
        if (data?.ok === false || p?.ok === false) {
          setNotice(`释放组失败：${p.message ?? p.error ?? data?.message ?? '未知原因'}`)
          return
        }
        setNotice(`已释放组 ${target}：仓库来源已移到默认组；工作室产物保留原地并已生成 ZIP 备份与重建清单。`)
        void refresh()
      }
      const renameGroupAction = async (gid, currentName) => {
        const target = String(gid ?? '').trim()
        if (!target) return
        const nextName = typeof window !== 'undefined' && typeof window.prompt === 'function'
          ? window.prompt('新的组名（只改组名，不改目录与文件）：', currentName ?? '')
          : null
        if (nextName === null || !String(nextName).trim()) return
        const data = await send('groups', { rename: target, name: String(nextName).trim() })
        const p = pickPayload(data) ?? {}
        if (data?.ok === false || p?.ok === false) {
          setNotice(`重命名组失败：${p.message ?? p.error ?? data?.message ?? '未知原因'}`)
          return
        }
        setNotice(p.note ?? `已重命名组 ${target}。`)
        void refresh()
      }

      const runScan = async () => {
        const data = await run('scan', {})
        const p = pickPayload(data) ?? {}
        if (p.ok === false || data?.ok === false) {
          setNotice(`生成清单失败：${p.error ?? data?.message ?? '未知原因'}`)
          return
        }
        setInventoryOpen(true)
        const total = p.inventory?.entries?.length ?? 0
        setNotice(total === 0 ? (p.next ?? '没扫到来源：点「智能导入」把资料放进来，或写进 大肥鱼仓库/链接清单.txt。') : null)
      }

      const submitConfirm = async () => {
        const ids = invEntries.filter((e) => e.selectable !== false && checked[e.id] === true).map((e) => e.id)
        const revoke = invEntries
          .filter((e) => e.selectable !== false && e.checked === true && checked[e.id] !== true)
          .map((e) => e.id)
        if (ids.length === 0 && revoke.length === 0) {
          setNotice('先勾选至少一条来源，再点「提交确认」。')
          return
        }
        const data = await run('confirm', { selected: ids, revoke, roles })
        const p = pickPayload(data) ?? {}
        if (p.ok === false || data?.ok === false) {
          setNotice(`提交确认失败：${p.error ?? p.hint ?? data?.message ?? '未知原因'}`)
          setInventoryOpen(false)
          return
        }
        setInventoryOpen(false)

        setState((s) => ({ ...s, result: { ...s.result, inventory: s.result?.inventory ? { ...s.result.inventory, confirmedAt: new Date().toISOString() } : null } }))

        const added = p.added ?? 0
        const removed = p.removed ?? 0
        const coerced = Array.isArray(p.coercedRoles) ? p.coercedRoles.length : 0
        let budgetNote = ''
        if (panelSettings.balanceWarning !== false) {
          try {
            const ai = pickPayload(await send('ai_info', {})) ?? {}
            const bal = ai.balance
            const cost = result?.estimate?.cost ?? null
            if (bal?.ok) {
              const amount = Number(bal.balance)
              const upper = Number(cost?.peak)
              if (
                Number.isFinite(amount) &&
                Number.isFinite(upper) &&
                cost?.priceKnown !== false &&
                cost?.routeMatched === true &&
                cost?.officialListPrice === true &&
                bal.currency === cost?.currency
              ) {
                if (amount < upper * 1.2) {
                  budgetNote = ` ⚠ 余额 ${amount.toFixed(2)} ${bal.currency} 低于预估上限 ${upper.toFixed(2)} × 1.2，可能中途不足；建议先充值或分阶段运行。`
                }
              }
            }
          } catch {
            /* 余额查询失败不阻断确认；不伪造数值 */
          }
        }
        const targetGroupLabel = p.group?.gid ? `组 ${p.group.gid}${p.group.name ? ` · ${p.group.name}` : ''}` : '当前组'
        setNotice(
          `已确认：本次 ${p.confirmed ?? ids.length} 项${removed > 0 ? `、撤销 ${removed} 项` : ''}` +
            `，来源清单共 ${p.total ?? p.confirmed ?? ids.length} 项（其中本次新增 ${added}）。` +
            (coerced > 0 ? ` ⚠️ ${coerced} 条来源角色未定，已按 user-material 记账，请核对。` : '') +
            `来源清单已写入 ${targetGroupLabel} 的工作区 —— 从此「用户原文」的判层有依据了。` +
            budgetNote,
        )
        void refresh()
      }

      const scanButtonLabel =
        busy === 'scan' ? '扫描中…' : busy === 'confirm' ? '提交中…' : listOpen ? tr('提交确认', 'Confirm selection') : hasPendingInventory ? '打开待确认清单' : tr('生成清单', 'Scan sources')
      const checkedSelectable = invEntries.filter((e) => e.selectable !== false && checked[e.id] === true).length

      const confirmedSeen = Number.isFinite(result.confirmed) ? result.confirmed : Number.isFinite(live?.confirmed) ? live.confirmed : 0
      const stepDone = {
        check: wsReady,
        import: Boolean(result.fileStatus?.total) || invEntries.length > 0,
        scan: hasPendingInventory || Boolean(inventory?.confirmedAt),
        confirm: confirmedSeen > 0,
      }
      const currentStep = !stepDone.check
        ? 'check'
        : confirmedSeen > 0
          ? null
          : hasPendingInventory
            ? 'confirm'
            : stepDone.import
              ? 'scan'
              : 'import'
      const nextStepHint =
        currentStep === 'check'
          ? '下一步：点击「检查工作区」建齐目录'
          : currentStep === 'import'
            ? '下一步：点击「智能导入」放入资料或链接'
            : currentStep === 'scan'
              ? '下一步：点击「生成清单」扫描并计算体量'
              : currentStep === 'confirm'
                ? '下一步：展开「待确认清单」勾选来源，再点「提交确认」'
                : '下一步：在「② 执行」选择运行方案并委托'
      const guideStep = (key, text) => h('span', { className: `wb-step${stepDone[key] ? ' done' : ''}${currentStep === key ? ' current' : ''}`, key, 'aria-current': currentStep === key ? 'step' : undefined }, text)

      zones.push(
        h(
          Zone,
          { key: 'prep', title: '① 载入' },
          h(
            'div',
            { className: 'wb-flow', key: 'guide' },
            h(
              'span',
              { className: 'wb-flowLine' },
              guideStep('check', '① 检查工作区'),
              h('span', { className: 'wb-arrow', key: 'a1' }, '→'),
              guideStep('import', '② 智能导入'),
              h('span', { className: 'wb-arrow', key: 'a2' }, '→'),
              guideStep('scan', '③ 生成清单'),
              h('span', { className: 'wb-arrow', key: 'a3' }, '→'),
              guideStep('confirm', '④ 提交确认'),
            ),
            h('div', { className: 'wb-flowCurrent', key: 'current' }, nextStepHint),
          ),

          h(
            'div',
            { className: 'wb-split', style: { marginTop: '6px' } },
            h(
              'button',
              {
                className: 'wb-btn',
                style: { flex: 1 },
                disabled: busy !== null,
                title: wsReady
                  ? '打开智能导入：导入文件 / 导入链接 / 打开仓库'
                  : '缺什么建什么，一次建齐工作区目录（幂等，不删任何文件）',
                onClick: () => (wsReady ? openImport() : void checkAndCreate()),
              },
              busy === 'status' ? '检查中…' : wsReady ? tr('智能导入', 'Smart import') : tr('检查工作区', 'Check workspace'),
            ),
            h(
              'button',
              {
                className: 'wb-btn primary',

                style: { flex: 1 },
                disabled: busy !== null || (listOpen && checkedSelectable === 0),
                title: listOpen
                  ? '把勾选的来源写成「来源清单」+ 引用台账（判层从此有依据）'
                  : hasPendingInventory
                    ? '展开待确认清单，勾选来源后再点「提交确认」'
                    : '扫 大肥鱼仓库/ 下的资料与链接，生成可勾选的清单，并算出体量与价格',
                onClick: () => {
                  if (listOpen) void submitConfirm()
                  else if (hasPendingInventory) setInventoryOpen(true)
                  else void runScan()
                },
              },
              scanButtonLabel,
            ),

          ),
          h(
            'div',
            { className: `wb-dd${listOpen ? ' on' : ''}`, key: 'invPanel' },
            h(
              'div',
              {
                className: 'wb-ddHead wb-ddHeadBtn',
                'data-pending': hasPendingInventory ? 'true' : 'false',
                role: 'button',
                tabIndex: 0,
                title: hasPendingInventory ? '展开待确认清单（面板内大页，覆盖载入区）' : '还没有待确认清单，先点「生成清单」',
                onClick: () => {
                  if (!hasPendingInventory) return
                  setInventoryOpen((open) => !open)
                },
                onKeyDown: (ev) => {
                  if (!hasPendingInventory) return
                  if (ev.key === 'Enter' || ev.key === ' ') {
                    ev.preventDefault()
                    setInventoryOpen((open) => !open)
                  }
                },
              },
              h(
                'span',
                { className: 'wb-ddValue wb-foldValue' },
                h('span', { className: 'wb-foldTitle' }, '待确认清单'),
                hasPendingInventory
                  ? h('span', { className: 'wb-countBadge', title: `${invEntries.length} 项待确认` }, String(invEntries.length))
                  : h('span', { className: 'wb-inlineMuted' }, '空'),
              ),
              h('span', { className: 'wb-ddChev' }),
            ),
          ),

          h('div', { key: 'loadEnd', ref: loadEndRef, style: { height: 0 } }),
        ),
      )

      const offpeak = result.offpeak ?? live?.offpeak ?? null

      const localOffpeak = (() => {
        const bj = new Date(Date.now() + 8 * 3600 * 1000)
        const day = bj.getUTCDay()
        const hour = bj.getUTCHours() + bj.getUTCMinutes() / 60
        const weekend = day === 0 || day === 6
        const inPeak = !weekend && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18))
        const at = (h, offsetDays = 0) => {
          const t = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() + offsetDays, h, 0, 0)
          return t - 8 * 3600 * 1000
        }
        let changeAt
        if (inPeak) changeAt = hour < 12 ? at(12) : at(18)
        else if (!weekend && hour < 9) changeAt = at(9)
        else if (!weekend && hour >= 12 && hour < 14) changeAt = at(14)
        else {
          let d = 1
          for (; d < 8; d += 1) {
            const w = (day + d) % 7
            if (w !== 0 && w !== 6) break
          }
          changeAt = at(9, d)
        }
        return { isPeak: inPeak, changeAt, weekend, source: 'local' }
      })()

      const shownOffpeak = offpeak ?? localOffpeak
      const estimate = result.estimate ?? null
      const fileStatus = result.fileStatus ?? null
      const progress = result.progress ?? live ?? null
      const sizeBytes = Number.isFinite(estimate?.counts?.bytes) ? estimate.counts.bytes : null
      const totalTokens = Number.isFinite(estimate?.counts?.totalTokens) ? estimate.counts.totalTokens : null
      const priceOverride = modelPriceInfo?.price ?? null
      const overrideProfile = priceOverride?.profile ?? null
      const estimateCounts = estimate?.counts ?? null
      const overrideKnown = priceOverride ? priceOverride.priceKnown !== false : null
      let costOff = Number.isFinite(estimate?.cost?.offpeak) ? estimate.cost.offpeak : null
      let costPeak = Number.isFinite(estimate?.cost?.peak) ? estimate.cost.peak : null
      let peakMultiplier = Number.isFinite(estimate?.cost?.peakMultiplier) ? estimate.cost.peakMultiplier : null
      const costMeta = estimate?.cost ?? null
      let costUnknown = costMeta?.priceKnown === false
      if (priceOverride) {
        costUnknown = overrideKnown !== true
        if (overrideKnown === true && overrideProfile && estimateCounts) {
          const [missOff, missPeak] = overrideProfile.miss ?? [0, 0]
          const [outOff, outPeak] = overrideProfile.out ?? [0, 0]
          const inputTokens = Number(estimateCounts.inputTokens) || 0
          const outputTokens = Number(estimateCounts.outputTokens) || 0
          costOff = Number(((inputTokens / 1e6) * missOff + (outputTokens / 1e6) * outOff).toFixed(4))
          costPeak = Number(((inputTokens / 1e6) * missPeak + (outputTokens / 1e6) * outPeak).toFixed(4))
          peakMultiplier = missOff > 0 ? Number((costPeak / Math.max(costOff, 1e-9)).toFixed(2)) : null
        } else {
          costOff = null
          costPeak = null
          peakMultiplier = null
        }
      }
      const effectiveCurrency = priceOverride?.currency ?? costMeta?.currency
      const costCurrency = effectiveCurrency === 'USD' ? '$' : effectiveCurrency === 'CNY' ? '¥' : effectiveCurrency ? `${effectiveCurrency} ` : '¥'
      const costCaveat = priceOverride && overrideKnown === true
        ? (priceOverride.officialListPrice === true
            ? `（${priceOverride.model ?? priceOverride.requestedModel ?? '所选模型'} 官方价目）`
            : priceOverride.routeMatched === false
              ? `（按 ${priceOverride.model ?? priceOverride.requestedModel ?? '该模型'} 官方列表价估算；第三方中转实际扣费以服务商为准）`
              : '')
        : costMeta && !costUnknown
          ? costMeta.routeMatched === false
            ? `（按 ${costMeta.model ?? costMeta.requestedModel ?? '该模型'} 官方列表价估算；第三方中转实际扣费以服务商为准）`
            : costMeta.officialListPrice === true
              ? `（${costMeta.model ?? costMeta.requestedModel ?? '官方模型'} 官方价目）`
              : ''
          : ''
      const costLow = costOff !== null && costPeak !== null ? Math.min(costOff, costPeak) : null
      const costHigh = costOff !== null && costPeak !== null ? Math.max(costOff, costPeak) : null
      const costText = costUnknown
        ? '无法估算价格'
        : costLow !== null
          ? `${costCurrency}${costLow.toFixed(4)} – ${costCurrency}${costHigh.toFixed(4)}`
          : '生成清单后自动计算'
      const actualUsage = modelInfo?.usage && typeof modelInfo.usage === 'object' ? modelInfo.usage : null
      const actualCost = actualUsage && Number(actualUsage.events ?? 0) > 0 && Number.isFinite(Number(actualUsage.cost)) ? Number(actualUsage.cost) : null
      const actualCurrency = estimate?.cost?.currency === 'USD' || priceOverride?.currency === 'USD' ? '$' : costCurrency
      const actualCostText = actualCost === null
        ? '实际开销：暂无记录'
        : actualUsage?.priceUnknown > 0
          ? `实际开销 ${actualCurrency}${actualCost.toFixed(4)}（${actualUsage.priceUnknown} 次调用未计价）`
          : `实际开销 ${actualCurrency}${actualCost.toFixed(4)}`
      const peakTone = shownOffpeak?.isPeak === true
      const toneClass = peakTone ? 'wb-tonePeak' : 'wb-toneOffpeak'

      const fmtDuration = (ms) => {
        if (!Number.isFinite(ms) || ms < 0) return '—'
        const total = Math.max(0, Math.floor(ms / 1000))
        const hh = Math.floor(total / 3600)
        const mm = Math.floor((total % 3600) / 60)
        const ss = total % 60
        if (hh > 0) return `${hh} 小时 ${mm} 分`
        if (mm > 0) return `${mm} 分 ${ss} 秒`
        return `${ss} 秒`
      }

      const fmtPeriodDuration = (ms) => {
        if (!Number.isFinite(ms) || ms < 0) return '—'
        const total = Math.max(0, Math.floor(ms / 1000))
        return `${Math.floor(total / 3600)}时${Math.floor((total % 3600) / 60)}分`
      }

      const liveRemain = Number.isFinite(shownOffpeak?.changeAt) ? Math.max(0, shownOffpeak.changeAt - Date.now()) : shownOffpeak?.remainMs ?? null
      const liveRemainLabel = Number.isFinite(liveRemain) ? fmtDuration(liveRemain) : '—'
      const periodHeadline = `时段剩余${fmtPeriodDuration(liveRemain)}`

      const confirmedCount = Number.isFinite(progress?.confirmed)
        ? progress.confirmed
        : Number.isFinite(result.confirmed)
          ? result.confirmed
          : 0
      const incrementalDegrades = docsCount === 0 || !bookReady
      const instruction = typeof result.instruction === 'string' ? result.instruction : ''
      const taskPath = typeof result.taskPath === 'string' ? result.taskPath : null
      const delegation = result.delegation && typeof result.delegation === 'object' ? result.delegation : null

      const missingStep =
        !wsReady
          ? '未刷新/未检测工作区'
          : !hasPendingInventory && confirmedCount === 0
            ? '未提交语料/生成清单'
            : hasPendingInventory && !listOpen
              ? '待确认清单已生成 —— 请展开「待确认清单」确认来源'
              : hasPendingInventory && checkedSelectable === 0
                ? '待确认清单待勾选 —— 勾选来源后点「提交确认」'
                : confirmedCount > 0 && !result.decision
                  ? '来源已确认 —— 还没选择运行方案'
                  : confirmedCount > 0 && !instruction
                    ? '方案已选 —— 还没生成并复制指令'
                    : ''
      const panelStatus =
        busy === 'delegate'
          ? '正在以「世界全书助手」身份发言…'
          : busy === 'delegate_cancel'
            ? '正在取消委托…'
            : busy === 'scan'
          ? '正在生成清单…'
          : busy === 'confirm'
            ? '正在提交确认…'
            : busy === 'task'
              ? '正在生成任务书并复制指令…'
              : busy === 'import'
                ? '正在导入…'
                : missingStep || (instruction ? '任务书已生成 —— 可委托并运行任务，也可手动粘贴已复制的指令' : '可以开始执行')
      const agentStatus = progress?.writing ? 'agent 正在写条目' : progress?.headline && confirmedCount > 0 ? progress.headline : ''
      const reportedEvents = Array.isArray(progress?.reported) ? progress.reported.slice(-3) : []

      const modeCards = [
        ['light', '轻量运行', '节省开销，不保证权威'],
        ['full', '全量运行', '全额开销，全部功能开启'],
        [
          'incremental',
          '增量运行',
          incrementalDegrades
            ? '对已有项目增量更新（本地还没有产物 → 本次自动按全量执行）'
            : '对已有项目增量更新',
        ],
      ]
      const expertsForMode = (mode) => (mode === 'light' ? null : {
        curator: Boolean(runExperts.curator),
        optimizer: Boolean(runExperts.optimizer),
      })
      const expertList = Array.isArray(result.experts) && result.experts.length
        ? result.experts
        : [
            { slug: 'curator', role: 'curator', name: '设定整理专家', description: '从原始语料清洗、整理为规范化设定文档。' },
            { slug: 'optimizer', role: 'optimizer', name: '设定优化专家', description: '基于已有设定文档；可单独作为优化任务。' },
          ]
      const releasedGroups = Array.isArray(result.releasedGroups) ? result.releasedGroups : []

      const generateInstruction = async (mode) => {
        const data = await run('task', { mode, experts: expertsForMode(mode) })
        const p = pickPayload(data) ?? {}
        if (p.ok === false || data?.ok === false) {
          setNotice(`生成并复制指令失败：${p.error ?? p.hint ?? data?.message ?? '未知原因'}`)
          return
        }
        const nextInstruction = typeof p.instruction === 'string' ? p.instruction : ''
        let copiedOk = false
        if (nextInstruction !== '') copiedOk = await copy(COPY_LAUNCH, nextInstruction)
        setNotice(
          `${p.degraded ? `${p.modeLabel} 在本地没有可增量的产物 → 已按${p.effectiveLabel}生成` : `已生成${p.effectiveLabel}`}任务书：` +
            `${p.taskPath}${p.group ? `（目标组 ${p.group.gid} · ${p.group.name}，已把当前会话绑到该组）` : ''}` +
            (copiedOk
              ? '；启动指令已复制到剪贴板，粘到当前会话发送即可（或直接点「委托并运行任务」）。'
              : '；但启动指令没有复制成功 —— 展开下面的「指令全文」手动复制。') +
            (p.expertsLabel ? ' 手动兜底不会自动启动 Host 专家子代理，当前会话将按任务书直接执行。' : ''),
        )
        const warningsOn = result.settings?.warnings !== false
        if (copiedOk && warningsOn && peakTone) {
          setPeakAsk({
            headline: `现在是高峰期（还剩 ${liveRemainLabel} 变成半价）`,
            detail:
              '指令已复制，你可以继续。只是这一轮由 agent 落笔，按峰值计费会比低价时段贵。\n\n' +
              '如果不是急着要，建议等倒计时结束再让 agent 执行；面板本身不消耗 token。',
          })
        }
        void refresh()
      }

      const delegateTask = async (mode) => {
        // requestId 在点击时生成一次；callAction 的重试复用同一个 body → 服务端幂等去重
        const requestId = newRequestId()
        const data = await run('delegate', { mode, experts: expertsForMode(mode), requestId })
        const p = pickPayload(data) ?? {}
        if (p.ok === false || data?.ok === false) {
          setNotice(`委托并运行任务失败：${p.error ?? p.hint ?? data?.message ?? '未知原因'}`)
          return
        }
        if (p.orchestration === 'parent-planner') {
          setNotice(
            `${p.deduplicated ? '这次委托已由幂等去重命中' : '已把任务交给父代理编排'}：` +
              `父代理会先阅读任务书、核验来源与工作区状态，再按规则启动${p.expertsLabel ?? '专家'}；` +
              `${p.group?.gid ? `目标组 ${p.group.gid}` : ''}${p.runId ? `，runId ${p.runId}` : ''}。` +
              '专家子代理不会由 Host 自动启动。',
          )
        } else if (p.orchestration === 'subagent') {
          const childCount = Array.isArray(p.childIds) ? p.childIds.length : 0
          setNotice(
            `${p.deduplicated ? '这次委托已由幂等去重命中' : '已启动专家子代理'}：` +
              `${p.expertsLabel ?? '专家'}${childCount ? `（${childCount} 个子代理）` : ''}` +
              `${p.group?.gid ? `，目标组 ${p.group.gid}` : ''}` +
              `${p.runId ? `，runId ${p.runId}` : ''}。` +
              '后台完成后会通知；请等待结果，不要重复点击「委托并运行任务」。',
          )
        } else {
          setNotice(
            `${p.deduplicated ? '这次委托已经发送过（幂等去重，没有重复发言）' : '已以「世界全书助手」身份在当前会话发言'}` +
              `（来源：${p.sourceKind ?? 'worldbook'}，不是用户气泡，也不构成用户授权）：` +
              `${p.summary ?? '开始执行任务'}${p.taskPath ? `；任务书 ${p.taskPath}` : ''}`,
          )
        }
        void refresh()
      }

      const optLedger = result.optimizerLedger && typeof result.optimizerLedger === 'object' ? result.optimizerLedger : null
      const optItems = Array.isArray(optLedger?.items) ? optLedger.items : []
      const optMeta = optLedger?.meta && typeof optLedger.meta === 'object' ? optLedger.meta : {}
      const openAdjudicationItems = optItems.filter((item) => item.status === 'open' || item.status === 'disputed' || !item.decision)
      const planGroupInfo = result.group && typeof result.group === 'object' ? result.group : null
      const planEntryCount = Number(result.counts?.entries ?? 0)
      const planGroupCount = Array.isArray(result.groups) ? result.groups.length : 0
      const planUsesExpert = runMode !== 'light' && Boolean(runExperts?.curator || runExperts?.optimizer)
      const planHighRisk = runMode === 'full' && planEntryCount > 0
      const planGateRequired = planUsesExpert || planHighRisk
      const planExpertLabel = runMode === 'light'
        ? '快速模式（不启用专家）'
        : planUsesExpert
          ? [runExperts?.curator ? '整理专家' : null, runExperts?.optimizer ? '优化专家' : null].filter(Boolean).join(' + ')
          : '无专家（保障模式）'
      const planRiskLines = []
      if (planHighRisk) planRiskLines.push(`高风险断言：全量运行可能在已有 ${planEntryCount} 条条目的工作区重写/覆盖内容，执行前必须复核来源与整理范围。`)
      if (planUsesExpert) planRiskLines.push('专家边界：优化专家只写 observed/proposed 提案、不改 canon；整理结果必须通过严格 finalize 门；合并/删除/归档仍走用户确认与票/事务门。')
      if (hasPendingInventory) planRiskLines.push('已生成清单：历史项默认勾选（= 已确认），只勾本次新增即可，清单保持并集。')
      const planCard = planRiskLines.length === 0 ? null : h(
        'div',
        { className: 'wb-planCard', key: 'curatorPlan', style: { marginTop: '8px', padding: '8px', border: '1px solid var(--dsw-alias-border-primary)', borderRadius: '6px' } },
        h('strong', null, '整理方案与断言卡'),
        ...planRiskLines.map((line, index) => h('div', { className: line.startsWith('高风险断言') ? 'wb-warn' : 'wb-hint', key: index, style: { marginTop: index === 0 ? '4px' : '2px' } }, line)),
      )
      const planConfirmControl = h(
        'label',
        { className: 'wb-planConfirm', key: 'planConfirm', style: { display: 'flex', gap: '6px', alignItems: 'flex-start', marginTop: '8px' } },
        h('input', {
          type: 'checkbox',
          checked: planConfirmed,
          disabled: busy !== null,
          onChange: (ev) => setPlanConfirmed(Boolean(ev.target.checked)),
        }),
        planGateRequired ? '我已复核整理方案与断言卡，确认按此方案执行（必须勾选）' : '我已复核整理方案与断言卡（确认后可执行）',
      )
      const infoZone = h(
        Zone,
        { key: 'info', title: '执行概览', className: 'wb-zone--info' },

        h(
          'div',
          { className: 'wb-grid' },
          h('div', { className: 'wb-k', key: 'k1' }, '清单状态'),
          h(
            'div',
            {
              className: `wb-listStatus wb-listStatus--${confirmedCount > 0 ? 'ok' : hasPendingInventory ? 'pending' : 'empty'}`,
              key: 'v1',
              role: 'status',
              title: confirmedCount > 0 ? `已确认清单 ${confirmedCount} 项，可以进行下一步运行方案选择` : hasPendingInventory ? '待确认清单已生成：展开「待确认清单」勾选来源并提交确认' : '还没有清单：先载入资料并点击「生成清单」',
            },
            h('span', { className: 'wb-statusBadge' }, confirmedCount > 0 ? '已确认' : hasPendingInventory ? '待确认' : '未生成'),
            h(
              'span',
              { className: 'wb-listStatusDetail' },
              confirmedCount > 0
                ? `共 ${confirmedCount} 项`
                : hasPendingInventory
                  ? `共 ${invEntries.length} 项，等待确认`
                  : '先载入资料并生成清单',
            ),
          ),
          h('div', { className: 'wb-k', key: 'k2' }, '当前时段'),
          h(
            'div',
            {
              className: `wb-v ${toneClass}`,
              key: 'v2',
              title: offpeak
                ? `服务端判定 · 北京时间 ${offpeak.hhmm ?? ''}（${offpeak.weekdayLabel ?? ''}）`
                : '本地按北京时间估算（服务端时段还没回来）；规则：工作日 9-12 / 14-18 高峰，其余低价',
            },
            h('span', { className: `wb-timeBadge ${toneClass}` }, periodHeadline),
          ),
          h('div', { className: 'wb-k', key: 'k3' }, '价格预期'),
          h(
            'div',
            { className: `wb-v${costUnknown ? ' wb-priceUnknown' : ''}`, key: 'v3' },
            costText === '生成清单后自动计算' ? h('span', { className: 'wb-placeholder' }, costText) : costText,
            h('div', { className: 'wb-costActual', key: 'costActual', title: costCaveat }, actualCostText),
          ),
          h('div', { className: 'wb-k', key: 'k4' }, '待处理量'),
          h('div', { className: 'wb-v', key: 'v4' }, sizeBytes !== null ? `${fmtBytes(sizeBytes)} · ≈ ${fmtTokens(totalTokens)} token` : h('span', { className: 'wb-placeholder' }, '生成清单后自动计算')),
          h('div', { className: 'wb-k', key: 'k5' }, '文件状态'),
          h(
            'div',
            { className: 'wb-v', key: 'v5' },
            fileStatus ? `历史 ${fileStatus.historical} · 新增 ${fileStatus.fresh}（共 ${fileStatus.total}）` : h('span', { className: 'wb-placeholder' }, '生成清单后自动计算'),
          ),
        ),
        planCard,
        state.error ? h('div', { className: 'wb-warn', key: 'err', style: { marginTop: '8px' } }, state.error) : null,
        result.workspaceSource && result.workspaceSource !== 'session' && result.workspaceSource !== 'explicit'
          ? h(
              'div',
              { className: 'wb-warn', key: 'wssrc', style: { marginTop: '6px' } },
              `工作区来源：${result.workspaceSource === 'client-cache' ? '面板缓存的 cwd（宿主会话服务没给出 cwd）' : result.workspaceSource} —— 如果下面的数据对不上，先切一下会话或重启 DSH。`,
            )
          : null,
        peakTone && costOff !== null && costPeak !== null && !costUnknown
          ? h(
              'div',
              { className: 'wb-warn', key: 'peakWarn', style: { marginTop: '8px' } },
              `⚠ 现在是高峰期：预计 ${costCurrency}${costLow.toFixed(4)} – ${costCurrency}${costHigh.toFixed(4)}；建议等 ${liveRemainLabel} 后再跑。`,
            )
          : null,
        releasedGroups.length
          ? h(
              'div',
              { className: 'wb-warn', key: 'releasedWarn', style: { marginTop: '8px' } },
              `已释放组（产物待清理）：${releasedGroups.map((g) => `${g.name}（${g.gid}）`).join('、')}。` +
                '仓库来源已移到默认组；工作室产物仍在原地，已写 ZIP 备份与重建清单。请在本轮结束时确认是否清理。',
            )
          : null,

        notices.length
          ? h(
              'div',
              { className: 'wb-noticeList', key: 'noticeList' },
              ...notices.map((item) =>
                h(
                  'div',
                  {
                    className: `wb-warn${item.kind === 'error' ? ' wb-noticeError' : ''}`,
                    key: item.id,
                    title: item.kind === 'error' ? '故障未恢复前持续提示；对应操作成功后自动清除' : '',
                  },
                  item.text,
                ),
              ),
            )
          : null,

        h(
          'div',
          {
            className: `wb-statusline${hasPendingInventory || (!confirmedCount && wsReady) ? ' wb-statusline--action' : ''}`,
            key: 'status',
            role: hasPendingInventory ? 'button' : undefined,
            tabIndex: hasPendingInventory ? 0 : undefined,
            title: hasPendingInventory ? '点击展开待确认清单' : (!confirmedCount && wsReady ? '点击定位到载入区' : undefined),
            onClick: () => {
              if (hasPendingInventory) setInventoryOpen(true)
              else if (!confirmedCount && wsReady) {
                try { loadEndRef.current?.scrollIntoView?.({ block: 'nearest' }) } catch { /* noop */ }
              }
            },
            onKeyDown: (ev) => {
              if (hasPendingInventory && (ev.key === 'Enter' || ev.key === ' ')) {
                ev.preventDefault()
                setInventoryOpen(true)
              }
            },
          },
          h('span', { className: 'wb-dot' }),
          h('span', null, panelStatus),
          agentStatus ? h('span', { className: 'wb-meta' }, ` · ${agentStatus}`) : null,
        ),
        reportedEvents.length
          ? h(
              'div',
              { className: 'wb-chips', key: 'rp', title: 'agent 主动写进 工作日志/进度.json 的节点' },
              ...reportedEvents.map((ev, i) => h('span', { className: 'wb-chip active', key: `r${i}` }, ev.label ?? String(ev))),
            )
          : null,
      )

      const modelCatalog = modelInfo?.catalog && typeof modelInfo.catalog === 'object' ? modelInfo.catalog : null
      const modelGroups = Array.isArray(modelCatalog?.groups) ? modelCatalog.groups : []
      const modelOptions = []
      for (const group of modelGroups) {
        for (const item of Array.isArray(group?.models) ? group.models : []) {
          const provider = String(group?.id ?? '').trim()
          const model = String(item?.id ?? '').trim()
          if (!provider || !model) continue
          modelOptions.push({
            value: `${provider}::${model}`,
            label: `${group?.name ?? provider} / ${item?.name ?? model}`,
            provider,
            model,
            reasoningEffort: item?.reasoning?.defaultEffort ?? null,
          })
        }
      }
      const modelDefault = modelInfo?.defaultModel ?? modelCatalog?.default ?? null
      const modelDefaultKey = modelDefault?.provider && modelDefault?.model ? `${modelDefault.provider}::${modelDefault.model}` : ''
      const modelPicked = modelOptions.find((item) => item.value === modelPick) ?? null
      const modelRoutes = modelInfo?.modelRoutes ?? effectiveSettings.modelRoutes ?? {}
      const modelRoleOptions = [
        { value: '__default', label: '子代理统一默认' },
        { value: 'curator', label: '整理专家（curator）' },
        { value: 'optimizer', label: '优化专家（optimizer）' },
        { value: 'source-reader', label: '来源拆块助手（source-reader）' },
        { value: 'enhancement-page-builder', label: '增强页构建助手（enhancement-page-builder）' },
        { value: 'helper', label: '推演助手（helper）' },
        { value: 'completer', label: '补完专家（completer）' },
      ]
      const modelScopeRoute = modelScope === 'parent'
        ? modelRoutes?.parent ?? null
        : modelScope === 'child'
          ? (modelRole === '__default' ? modelRoutes?.child ?? null : modelRoutes?.childRoles?.[modelRole] ?? null)
          : modelDefault
      const modelScopeLabel = modelScope === 'parent'
        ? '当前会话（父会话）'
        : modelScope === 'child'
          ? (modelRole === '__default' ? '专家子代理 · 统一默认' : `专家子代理 · ${modelRole}`)
          : 'DSH 默认'
      const modelSummary = modelInfoBusy ? '模型选项 · 加载中…' : `模型选项 · ${modelScopeLabel}`
      const modelCard = h(
        FoldCard,
        {
          key: 'modelOptionsCard',
          className: 'wb-modelCard',
          summary: modelSummary,
          defaultOpen: false,
        },
        h(
          'div',
          { className: 'wb-modelBox' },
          modelCatalog && modelCatalog.ok === false
            ? h('div', { className: 'wb-warn' }, `模型目录不可用：${modelCatalog.error ?? modelCatalog.message ?? '未知原因'}`)
            : null,
          modelInfo?.error
            ? h('div', { className: 'wb-warn' }, `模型接口读取失败：${modelInfo.error}`)
            : null,
          h(
            WbDropdown,
            {
              value: modelScope,
              wide: true,
              disabled: modelSaving || busy !== null,
              title: '选择模型选择的应用对象：DSH 默认 / 当前父会话（下一个模型步骤生效） / 专家子代理',
              options: [
                { value: 'default', label: 'DSH 默认' },
                { value: 'parent', label: '当前会话（父会话）' },
                { value: 'child', label: '专家子代理' },
              ],
              onPick: (value) => setModelScope(value || 'default'),
            },
          ),
          modelScope === 'child'
            ? h(WbDropdown, {
                value: modelRole,
                wide: true,
                disabled: modelSaving || busy !== null,
                title: '子代理模型：按角色优先，其次统一默认；都没设置时继承宿主/父会话。',
                options: modelRoleOptions,
                onPick: (value) => setModelRole(value || '__default'),
              })
            : null,
          modelScopeRoute
            ? h('div', { className: 'wb-hint' }, `当前${modelScopeLabel}：${modelScopeRoute.provider} / ${modelScopeRoute.model}${modelScopeRoute.reasoningEffort ? `（${modelScopeRoute.reasoningEffort}）` : ''}`)
            : h('div', { className: 'wb-hint' }, `${modelScopeLabel} 还没有设置模型`),
          modelOptions.length > 0
            ? h(WbDropdown, {
                value: modelPick || (modelScopeRoute?.provider && modelScopeRoute?.model ? `${modelScopeRoute.provider}::${modelScopeRoute.model}` : modelDefaultKey),
                wide: true,
                disabled: modelSaving || busy !== null,
                placeholder: '选择一个模型',
                title: '从 DSH 可路由模型目录选择；保存后写入默认选择。',
                options: modelOptions.map((item) => ({ value: item.value, label: item.label })),
                onPick: (value) => setModelPick(value || ''),
              })
            : h('div', { className: 'wb-hint' }, modelInfoBusy ? '读取模型目录中…' : '当前 DSH 模型目录没有可用模型。'),
          h(
            'div',
            { className: 'wb-modelActions' },
            h(
              'button',
              {
                className: 'wb-btn',
                type: 'button',
                disabled: modelInfoBusy || modelSaving,
                title: '重新读取 DSH 当前模型、默认模型与可用模型目录',
                onClick: () => void loadModelInfo(),
              },
              modelInfoBusy ? '读取中…' : '刷新模型',
            ),
            h(
              'button',
              {
                className: 'wb-btn primary',
                type: 'button',
                disabled: modelSaving || busy !== null || !modelPicked
                  || (modelScope === 'default' && modelInfo && modelInfo.canSelectModel === false)
                  || (modelScope === 'parent' && modelInfo && modelInfo.canSelectParentModel === false),
                title: modelScope === 'default'
                  ? '通过 DSH agentDefaultModel.saveSelection 保存默认选择。'
                  : modelScope === 'parent'
                    ? '通过 Agent.model.select 切换当前父会话：从下一个模型步骤生效，不改变 DSH 默认模型。'
                    : '保存专家子代理模型路由：按角色优先，其次子代理统一默认；新启动的子代理会带 agentOptions。',
                onClick: async () => {
                  if (!modelPicked || modelSaving) return
                  setModelSaving(true)
                  try {
                    const estCost = result?.estimate?.cost ?? null
                    const data = await send('modelSelect', {
                      provider: modelPicked.provider,
                      model: modelPicked.model,
                      scope: modelScope,
                      ...(modelScope === 'child' ? { role: modelRole === '__default' ? null : modelRole } : {}),
                      ...(Number.isFinite(Number(estCost?.peak)) ? { estimatePeak: Number(estCost.peak), estimateCurrency: estCost.currency ?? 'CNY' } : {}),
                    })
                    const p = pickPayload(data) ?? data ?? {}
                    if (p?.ok === false) throw new Error(p.message ?? p.error ?? p.hint ?? '模型选择被拒绝')
                    if (p.modelRoutes && typeof p.modelRoutes === 'object') setLocalSettings((prev) => ({ ...prev, modelRoutes: p.modelRoutes }))
                    setModelPriceInfo(p.price ? { price: p.price, scope: modelScope, provider: modelPicked.provider, model: modelPicked.model } : null)
                    const changed = modelScope === 'parent'
                      ? '已切换父会话模型，下一个模型步骤生效'
                      : modelScope === 'child'
                        ? `已保存${modelScopeLabel}模型路由`
                        : '默认选择已保存'
                    const accountNote = p.account?.isDshAccount
                      ? `${p.sufficiency?.message ?? 'DSH 账号令牌已识别，余额状态未知。'}`
                      : p.account?.kind === 'unknown'
                        ? `${p.account.message ?? '无法识别 DSH 账号令牌'}。`
                        : p.price?.priceKnown === false
                          ? '该模型价目表未收录：价格预期显示「无法估算价格」。'
                          : ''
                    setNotice(`${changed}：${modelPicked.provider} / ${modelPicked.model}。${accountNote ? ` ${accountNote}` : ''}${p.liveError ? `（当前活动子代理未切换：${p.liveError}）` : ''}`)
                    await loadModelInfo()
                  } catch (error) {
                    setNotice(`模型选择失败：${error?.message ?? error}`)
                  } finally {
                    setModelSaving(false)
                  }
                },
              },
              modelSaving ? '保存中…' : modelScope === 'parent' ? '切换到父会话' : modelScope === 'child' ? '保存子代理模型' : '保存默认模型',
            ),
          ),
          h('div', { className: 'wb-hint' }, '模型目录来自 DSH 接口。默认 = 写入 DSH 默认选择；父会话 = 切换当前会话（下一个模型步骤生效）；专家子代理 = 按角色保存模型路由，新启动的子代理通过 agentOptions 携带。'),
          modelScope === 'default' && modelInfo && modelInfo.canSelectModel === false
            ? h('div', { className: 'wb-hint' }, '当前 DSH 没有提供 agentDefaultModel.saveSelection：可以查看目录，暂不能在此保存默认选择。')
            : null,
          modelScope === 'parent' && modelInfo && modelInfo.canSelectParentModel === false
            ? h('div', { className: 'wb-hint' }, '当前会话没有可用的 Agent.model.select：请先打开/激活会话，或直接在 DSH 会话栏切换。')
            : null,
        ),
      )
      const decideZone = h(
        Zone,
        { key: 'decide', title: '运行方案（三选一）' },
        modelCard,
        ...modeCards.map(([value, label, desc]) =>
          h(
            'label',
            { className: `wb-choice${runMode === value ? ' sel' : ''}${value === 'incremental' && incrementalDegrades ? ' peak' : ' safe'}`, key: value },
            h('input', {
              type: 'radio',
              name: 'run-mode',
              checked: runMode === value,

              disabled: busy !== null || confirmedCount === 0,
              onChange: () => setRunMode(value),
            }),
            h('span', null, h('strong', null, label), h('span', { className: 'wb-choiceTone' }, desc)),
          ),
        ),

        planConfirmControl,

        h(
          'div',
          { className: 'wb-toolbar', style: { marginTop: '6px' } },
          h(
            'button',
            {
              className: 'wb-btn primary',

              disabled: busy !== null || confirmedCount === 0 || (planGateRequired && !planConfirmed),
              'aria-disabled': confirmedCount === 0 || (planGateRequired && !planConfirmed),
              title:
                confirmedCount === 0
                  ? '还没有确认过的来源：先在「载入」里扫描 → 勾选 → 提交确认，再委托并运行任务'
                  : planGateRequired && !planConfirmed
                    ? '请先复核并勾选「整理方案与断言卡」，确认本次运行方案后再委托'
                  : '生成任务书，并以「世界全书助手」身份在当前会话发言、运行任务（不冒充用户；只发一次，不自动接力）',
              onClick: () => {
                if (confirmedCount === 0) return
                if (planGateRequired && !planConfirmed) return
                void delegateTask(runMode)
              },
            },
            busy === 'delegate' ? '发言中…' : tr('委托并运行任务', 'Delegate & run task'),
          ),
          h(
            'button',
            {
              className: 'wb-btn',
              disabled: busy !== null || confirmedCount === 0 || (planGateRequired && !planConfirmed),
              'aria-disabled': confirmedCount === 0 || (planGateRequired && !planConfirmed),
              title:
                confirmedCount === 0
                  ? '还没有确认过的来源：先在「载入」里扫描 → 勾选 → 提交确认，再生成并复制指令'
                  : planGateRequired && !planConfirmed
                    ? '请先复核并勾选「整理方案与断言卡」，确认本次运行方案后再生成指令'
                  : '生成任务书，并把启动指令复制到剪贴板（不发言，手动粘贴到当前会话发送）',
              onClick: () => {
                if (confirmedCount === 0) return
                if (planGateRequired && !planConfirmed) return
                void generateInstruction(runMode)
              },
            },
            busy === 'task' ? '生成并复制中…' : tr('生成并复制指令', 'Generate & copy instruction'),
          ),
        ),

      )

      const selectedExpertCount = expertList.filter((expert) => Boolean(runExperts[expert.slug ?? expert.role ?? expert.id])).length
      const promptLib = result.promptLibrary ?? { defaultPrompt: '', tags: [], templates: [] }
      const promptTags = Array.isArray(effectiveSettings.promptTags) ? effectiveSettings.promptTags : []
      const promptTagMap = new Map((promptLib.tags ?? []).map((tag) => [tag.key, tag]))
      const promptTemplates = Array.isArray(promptLib.templates) ? promptLib.templates : []
      const enhancementTypeList = promptTemplates.filter((item) => item.key && item.key !== 'general')
      const enhancementTypes = Array.isArray(effectiveSettings.enhancementTypes)
        ? effectiveSettings.enhancementTypes.filter((key) => enhancementTypeList.some((item) => item.key === key))
        : []
      const savedPromptValue = String(effectiveSettings.prompt ?? '')
      const promptBaseText = promptTouched ? prompt : savedPromptValue
      const displayBase = promptBaseText || promptLib.defaultPrompt || ''
      const selectedTagTexts = promptTags.map((key) => promptTagMap.get(key)?.text).filter(Boolean)
      const promptEditorText = [displayBase, ...selectedTagTexts.filter((text) => !displayBase.includes(text))].join('\n')
      const promptLocked = busy !== null || promptBusy
      const savedPrompts = Array.isArray(effectiveSettings.prompts) ? effectiveSettings.prompts : []
      const applyTagToPrompt = (text, piece, on) => {
        const body = String(text ?? '')
        const chunk = String(piece ?? '').trim()
        if (!chunk) return body
        if (body.includes(chunk)) return on ? body : body.replace(chunk, '').replace(/^\s*\n+/, '').replace(/\s+$/, '')
        if (!on) return body
        return body ? `${body.replace(/\s+$/, '')}\n${chunk}` : chunk
      }
      const sendPromptPagePatch = async (patch, options = {}) => {
        try {
          const data = await send('settings', {
            patch,
            ...(options.writeWorkspaceFile ? { writeWorkspaceFile: true } : {}),
            ...(options.removeWorkspaceFile ? { removeWorkspaceFile: true } : {}),
          })
          const p = pickPayload(data) ?? data ?? {}
          if (p?.ok === false) {
            setNotice(`保存提示词设置失败：${p.error ?? p.message ?? '未知原因'}`)
            return null
          }
          const saved = p?.settings ?? p?.result?.settings ?? null
          if (saved && typeof saved === 'object') setLocalSettings((prev) => ({ ...prev, ...saved }))
          return p
        } catch (error) {
          setNotice(`保存提示词设置失败：${error?.message ?? error}`)
          return null
        }
      }
      const expertSummary = `${tr('专家增强', 'Expert enhancement')}${runMode === 'light' ? ' · 快速模式不启用' : selectedExpertCount ? ` · 已选 ${selectedExpertCount}` : ''}`
      const expertZone = h(
        FoldCard,
        { key: 'expertsCard', className: 'wb-expertCard', summary: expertSummary, defaultOpen: false },
        h(
          'div',
          { className: 'wb-expertBox wb-expertBoxPlain' },
          h('div', { className: 'wb-expertHead' }, h('span', null, tr('可用专家', 'Available experts'))),
          expertList.map((expert) => {
            const key = expert.slug ?? expert.role ?? expert.id
            return h(
              'label',
              { className: `wb-expert${runExperts[key] ? ' on' : ''}`, title: expert.description ?? '', key },
              h('input', {
                type: 'checkbox',
                name: `wb-expert-${key}`,
                checked: Boolean(runExperts[key]),
                disabled: busy !== null || runMode === 'light',
                onChange: (event) => setRunExperts((prev) => ({ ...prev, [key]: Boolean(event.target.checked) })),
              }),
              h(
                'span',
                { className: 'wb-expertCopy' },
                h('strong', null, expert.name ?? key),
                h('small', null, expert.description ?? ''),
              ),
            )
          }),
          h(
            'div',
            { className: 'wb-expertFoot' },
            runMode === 'light'
              ? '快速模式不启用专家；切到全量/增量后才能勾选。'
              : '用户勾选的专家是允许且必须使用的名单；未勾选的专家不会暴露给父代理。父代理可调整任务规划，但不能自行增删已勾选专家。',
          ),
        ),
      )
      const managedPages = Array.isArray(result.enhancementPages) ? result.enhancementPages : []
      const pageTasks = Array.isArray(result.pageTasks) ? result.pageTasks : []
      const visiblePages = pageFilter ? managedPages.filter((page) => (page.pageId ?? page.page_id) === pageFilter) : managedPages
      const baseProfileOptions = enhancementTypes.length > 0
        ? enhancementTypes
        : (Array.isArray(result.pageProfiles) && result.pageProfiles.length > 0
          ? result.pageProfiles
          : ['trpg_module', 'trpg_rulebook', 'game_setting', 'novel_setting'])
      const pageProfileOptions = Array.from(new Set([
        ...baseProfileOptions,
        ...managedPages.map((page) => page.profile).filter(Boolean),
      ]))
      const pageManagementZone = h(
        FoldCard,
        {
          key: 'pagesCard',
          className: 'wb-pageCard',
          summary: `${tr('增强页管理', 'Enhancement pages')} · ${managedPages.length}`,
          defaultOpen: false,
          bare: true,
        },
        h(
          'div',
          { className: 'wb-pageList' },
          h(
            'div',
            { className: 'wb-pagePlanForm', key: 'pagePlan' },
            h(
              'div',
              { className: 'wb-pagePlanRow' },
              h('input', {
                className: 'wb-input',
                placeholder: '新增强页 page_id（例如 trpg-m2）',
                value: pagePlanId,
                onChange: (ev) => setPagePlanId(ev.target.value),
              }),
              h(WbDropdown, {
                value: pagePlanProfile,
                wide: true,
                options: pageProfileOptions.map((item) => ({ value: item, label: item })),
                onPick: (id) => setPagePlanProfile(id || 'trpg_module'),
              }),
              h(
                'button',
                {
                  className: 'wb-btn primary',
                  disabled: busy !== null || !pagePlanId.trim(),
                  onClick: async () => {
                    const runId = delegation?.runId ?? ''
                    if (!runId) {
                      setNotice('还没有活跃运行 runId：请先委托一次任务，再登记增强页构建。')
                      return
                    }
                    try {
                      const data = await send('page', {
                        pageAction: 'plan',
                        runId,
                        pageId: pagePlanId.trim(),
                        profile: pagePlanProfile,
                      })
                      const p = pickPayload(data) ?? data ?? {}
                      if (p.ok === false) setNotice(`登记增强页失败：${p.message ?? '未知原因'}`)
                      else {
                        setNotice(`已登记增强页 ${pagePlanId.trim()}，等待整理专家启动构建。`)
                        setPagePlanId('')
                        await refresh()
                      }
                    } catch (error) {
                      setNotice(`登记增强页失败：${error?.message ?? error}`)
                    }
                  },
                },
                '登记构建',
              ),
            ),
            h('div', { className: 'wb-hint' }, '登记后由 curator 在运行中启动 page builder；不会自动写基座。'),
          ),
          h(
            'div',
            { className: 'wb-pageFilter', key: 'pageFilter' },
            h('span', null, '选择页面'),
            h(WbDropdown, {
              value: pageFilter,
              wide: true,
              placeholder: '全部增强页',
              options: [{ value: '', label: `全部增强页（${managedPages.length}）` }, ...managedPages.map((page) => ({ value: page.pageId ?? page.page_id, label: page.title ?? page.pageId ?? page.page_id }))],
              onPick: (id) => setPageFilter(id || ''),
            }),
          ),
          pageTasks.length > 0
            ? h(
              'div',
              { className: 'wb-pageTaskList', key: 'pageTasks' },
              h('div', { className: 'wb-pageTaskHead' }, `本次运行 page 任务（${pageTasks.length}）`),
              ...pageTasks.map((task) => h(
                'div',
                { className: 'wb-pageTaskRow', key: task.taskId },
                h('strong', null, task.pageId ?? task.taskId),
                h('span', { className: `wb-tag${task.status === 'verified' ? ' new' : ''}` }, task.status),
                h('span', { className: 'wb-pageTaskMeta' }, `${task.profile ?? '—'}${task.templateKey ? ` · 模板 ${task.templateKey}` : ''}${task.errorCode ? ` · ${task.errorCode}` : ''}`),
                ['failed', 'stale', 'exhausted'].includes(task.status)
                  ? h(
                    'button',
                    {
                      className: 'wb-btn',
                      disabled: busy !== null,
                      onClick: async () => {
                        try {
                          const runId = delegation?.runId ?? ''
                          if (!runId) {
                            setNotice('没有活跃运行 runId，无法重试 page 任务。')
                            return
                          }
                          const data = await send('page', { pageAction: 'retryTask', runId, taskId: task.taskId })
                          const p = pickPayload(data) ?? data ?? {}
                          if (p.ok === false) setNotice(`重试失败：${p.message ?? '任务状态不允许重试'}`)
                          else {
                            setNotice(`page ${task.pageId ?? task.taskId} 已重新置为 pending，等待 curator 调度。`)
                            await refresh()
                          }
                        } catch (error) {
                          setNotice(`重试失败：${error?.message ?? error}`)
                        }
                      },
                    },
                    '重试',
                  )
                  : null,
                ['pending', 'failed', 'stale', 'exhausted'].includes(task.status)
                  ? h(
                    'button',
                    {
                      className: 'wb-btn primary',
                      disabled: busy !== null,
                      onClick: async () => {
                        try {
                          const runId = delegation?.runId ?? ''
                          if (!runId) {
                            setNotice('没有活跃运行 runId，无法请求启动。')
                            return
                          }
                          if (['failed', 'stale', 'exhausted'].includes(task.status)) {
                            const retryData = await send('page', { pageAction: 'retryTask', runId, taskId: task.taskId })
                            const retryPayload = pickPayload(retryData) ?? retryData ?? {}
                            if (retryPayload.ok === false) {
                              setNotice(`重试失败：${retryPayload.message ?? retryPayload.reason ?? '任务状态不允许重试'}`)
                              return
                            }
                          }
                          const data = await send('page', { pageAction: 'requestBuild', runId, pageId: task.pageId })
                          const p = pickPayload(data) ?? data ?? {}
                          if (p.ok === false) setNotice(`请求启动失败：${p.message ?? p.reason ?? '当前没有活跃父代理'}`)
                          else setNotice(`已请求父代理/curator 启动 page ${task.pageId} 的构建。`)
                        } catch (error) {
                          setNotice(`请求启动失败：${error?.message ?? error}`)
                        }
                      },
                    },
                    ['failed', 'stale', 'exhausted'].includes(task.status) ? '重试并启动' : '启动构建',
                  )
                  : null,
              )),
            )
            : null,
          h(
            'div',
            { className: 'wb-actions', key: 'pageAudit' },
            h(
              'button',
              {
                className: 'wb-btn',
                disabled: busy !== null,
                onClick: async () => {
                  try {
                    const data = await send('page', { pageAction: 'audit' })
                    const p = pickPayload(data) ?? data ?? {}
                    setPageAuditResult({
                      ok: p.ok !== false,
                      pages: Array.isArray(p.pages) ? p.pages : [],
                      sharedBaseRefs: Array.isArray(p.sharedBaseRefs) ? p.sharedBaseRefs : [],
                      errors: Array.isArray(p.errors) ? p.errors : [],
                      warnings: Array.isArray(p.warnings) ? p.warnings : [],
                    })
                    if (p.ok === false) setNotice(`跨页审计发现问题：${(p.errors ?? [])[0] ?? p.message ?? '未知原因'}`)
                    else setNotice(`跨页审计通过：${p.pages?.length ?? 0} 个正式页，${p.sharedBaseRefs?.length ?? 0} 组共享基座引用。`)
                  } catch (error) {
                    setPageAuditResult(null)
                    setNotice(`跨页审计失败：${error?.message ?? error}`)
                  }
                },
              },
            '跨页审计',
          ),
          pageAuditResult
            ? h(
              'div',
              { className: `wb-pageAuditResult${pageAuditResult.ok ? '' : ' bad'}`, key: 'pageAuditResult' },
              h('strong', null, pageAuditResult.ok ? '最近跨页审计：通过' : '最近跨页审计：发现问题'),
              h('span', { className: 'wb-pageTaskMeta' }, `正式页 ${pageAuditResult.pages.length} · 共享基座引用 ${pageAuditResult.sharedBaseRefs.length} · 警告 ${pageAuditResult.warnings.length}`),
              pageAuditResult.errors.length ? h('ul', { className: 'wb-pageAuditList' }, pageAuditResult.errors.slice(0, 8).map((line, index) => h('li', { key: index }, line))) : null,
              pageAuditResult.warnings.length ? h('div', { className: 'wb-hint' }, `警告：${pageAuditResult.warnings.slice(0, 3).join('；')}`) : null,
            )
            : null,
          ),
          visiblePages.length > 0
            ? visiblePages.map((page) => h(
              'div',
              { className: 'wb-pageItem', key: page.pageId ?? page.page_id },
              h(
                'div',
                { className: 'wb-pageHead' },
                h('strong', null, page.title ?? page.pageId ?? page.page_id),
                h('span', { className: `wb-tag${page.status === 'final' ? ' new' : ''}` }, page.status === 'final' ? '已定稿' : '草稿'),
                page.profile ? h('span', { className: 'wb-tag' }, page.profile) : null,
              ),
              h(
                'div',
                { className: 'wb-pageMeta' },
                `${page.pageId ?? page.page_id}${page.revision > 1 ? ` · rev ${page.revision}` : ''} · 条目 ${page.entries ?? 0}${page.templateKey ? ` · 模板 ${page.templateKey}` : ''}${page.hasDraft && page.hasFinal ? ' · 有新草稿待审' : ''}`,
              ),
              (page.hasDraft || !page.hasFinal)
                ? h(
                  'label',
                  { className: 'wb-pageTemplate' },
                  h('span', null, '页面模板'),
                  h(WbDropdown, {
                    value: page.templateKey ?? '',
                    wide: true,
                    placeholder: '按 profile 默认',
                    options: [{ value: '', label: '按 profile 默认' }, ...promptTemplates.map((item) => ({ value: item.key, label: item.label }))],
                    onPick: async (id) => {
                        try {
                          const data = await send('page', { pageId: page.pageId ?? page.page_id, pageAction: 'setTemplate', templateKey: id || null })
                          const p = pickPayload(data) ?? data ?? {}
                          if (p.ok === false) setNotice(`设置页面模板失败：${p.message ?? '未知原因'}`)
                          else {
                            setNotice(`页面 ${page.pageId ?? page.page_id} 模板已更新。`)
                            await refresh()
                          }
                        } catch (error) {
                          setNotice(`设置页面模板失败：${error?.message ?? error}`)
                        }
                    },
                  }),
                )
                : null,
              (page.hasDraft || !page.hasFinal) && Array.isArray(page.entryList) && page.entryList.length > 0
                ? h(
                  Fold,
                  { key: 'pageEntries', summary: `条目可见性（${page.entryList.length}）`, style: { marginTop: '6px' } },
                  h(
                    'div',
                    { className: 'wb-pageEntryList' },
                    page.entryList.map((entry, index) => h(
                      'div',
                      { className: 'wb-pageEntryRow', key: entry.id ?? index },
                      h('span', { className: 'wb-pageEntryName' }, entry.title || entry.id || '未命名'),
                      h(WbDropdown, {
                        value: entry.visibility ?? '',
                        options: (page.visibilityOptions ?? []).map((item) => ({ value: item, label: item })),
                        onPick: async (id) => {
                          try {
                            const data = await send('page', { pageId: page.pageId ?? page.page_id, pageAction: 'setVisibility', entryId: entry.id, visibility: id })
                            const p = pickPayload(data) ?? data ?? {}
                            if (p.ok === false) setNotice(`设置可见性失败：${p.message ?? '未知原因'}`)
                            else {
                              setNotice(`条目可见性已更新为 ${id}。`)
                              await refresh()
                            }
                          } catch (error) {
                            setNotice(`设置可见性失败：${error?.message ?? error}`)
                          }
                        },
                      }),
                      h(
                        'details',
                        { className: 'wb-pageEntryEdit', key: `edit-${entry.id ?? index}`, style: { flexBasis: '100%' } },
                        h('summary', null, '编辑正文'),
                        h('textarea', {
                          className: 'wb-input',
                          defaultValue: entry.content ?? '',
                          onBlur: async (ev) => {
                            const next = String(ev.target.value ?? '').trim()
                            if (!next || next === String(entry.content ?? '').trim()) return
                            try {
                              const data = await send('page', {
                                pageId: page.pageId ?? page.page_id,
                                pageAction: 'setEntryContent',
                                entryId: entry.id,
                                content: next,
                              })
                              const p = pickPayload(data) ?? data ?? {}
                              if (p.ok === false) setNotice(`保存条目正文失败：${p.message ?? '未知原因'}`)
                              else {
                                setNotice('条目正文已更新。')
                                await refresh()
                              }
                            } catch (error) {
                              setNotice(`保存条目正文失败：${error?.message ?? error}`)
                            }
                          },
                        }),
                      ),
                    )),
                  ),
                )
                : null,
              h(
                'div',
                { className: 'wb-actions', key: 'pageActions' },
                h(
                  'button',
                  {
                    className: 'wb-btn',
                    disabled: busy !== null,
                    onClick: async () => {
                      try {
                        const data = await send('page', { pageId: page.pageId ?? page.page_id, pageAction: 'validate' })
                        const p = pickPayload(data) ?? data ?? {}
                        setNotice(p.ok === false ? `增强页校验未通过：${(p.errors ?? [])[0] ?? p.message ?? '未知原因'}` : '增强页校验通过。')
                      } catch (error) {
                        setNotice(`增强页校验失败：${error?.message ?? error}`)
                      }
                    },
                  },
                  '校验',
                ),
                !page.hasFinal
                  ? h(
                    'button',
                    {
                      className: 'wb-btn primary',
                      disabled: busy !== null,
                      onClick: async () => {
                        try {
                          const data = await send('page', { pageId: page.pageId ?? page.page_id, pageAction: 'finalize' })
                          const p = pickPayload(data) ?? data ?? {}
                          if (p.ok === false) setNotice(`增强页定稿被阻止：${(p.errors ?? [])[0] ?? p.message ?? '未知原因'}`)
                          else {
                            setNotice('增强页已定稿。')
                            await refresh()
                          }
                        } catch (error) {
                          setNotice(`增强页定稿失败：${error?.message ?? error}`)
                        }
                      },
                    },
                    '定稿',
                  )
                  : h(
                    'button',
                    {
                      className: 'wb-btn',
                      disabled: busy !== null,
                      onClick: async () => {
                        try {
                          const data = await send('page', { pageId: page.pageId ?? page.page_id, pageAction: 'revisions' })
                          const p = pickPayload(data) ?? data ?? {}
                          const history = Array.isArray(p.history) ? p.history : []
                          setNotice(`增强页 ${page.pageId ?? page.page_id} 历史版本：${history.length} 个。`)
                        } catch (error) {
                          setNotice(`读取增强页历史失败：${error?.message ?? error}`)
                        }
                      },
                    },
                    '历史',
                  ),
              ),
            ))
            : h('div', { className: 'wb-hint' }, managedPages.length > 0 ? '当前选择没有匹配的增强页。' : '还没有增强页。增强页由整理专家通过 page 任务构建，初稿/正式页状态会出现在这里。'),
        ),
      )
      const promptZone = h(
        'div',
        { key: 'promptCard', className: 'wb-promptEditor', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('textarea', {
          className: 'wb-input wb-promptDisplay',
          'aria-label': '提示词显示框',
          style: { minHeight: '140px' },
          placeholder: '留空或清空后使用默认提示词；可直接改写为一次性提示词',
          value: promptEditorText,
          disabled: promptLocked,
          onChange: (ev) => {
            setPromptTouched(true)
            setPrompt(ev.target.value)
          },
        }),
        h(
          'div',
          { className: 'wb-injectRow wb-promptPresets', key: 'promptPresets', style: { marginTop: '2px' } },
          ...(promptLib.tags ?? []).map((tag) => h(
            'button',
            {
              className: `wb-inject${promptTags.includes(tag.key) ? ' on' : ''}`,
              key: tag.key,
              type: 'button',
              'aria-pressed': promptTags.includes(tag.key),
              title: `${tag.label}：${tag.text}（点击追加/移除到提示词尾部）`,
              disabled: promptLocked,
              onClick: () => {
                const on = !promptTags.includes(tag.key)
                const nextTags = on ? [...promptTags, tag.key] : promptTags.filter((key) => key !== tag.key)
                // 初始默认态只切标签，不把默认正文固化成一次性提示词；显示框由 defaultPrompt + 已选标签合成。
                if (!promptTouched && !savedPromptValue) {
                  setLocalSettings((prev) => ({ ...prev, promptTags: nextTags }))
                  return
                }
                const nextText = applyTagToPrompt(promptEditorText, tag.text, on)
                setPromptTouched(true)
                setPrompt(nextText)
                setLocalSettings((prev) => ({ ...prev, prompt: nextText, promptTags: nextTags }))
              },
            },
            tag.label,
          )),
        ),
        h(
          'details',
          { key: 'enhancementTypes', className: 'wb-dd wb-details wb-enhancementTypes' },
          h(
            'summary',
            { className: 'wb-ddHead' },
            h('span', { className: 'wb-ddValue' }, `世界书增强类型${enhancementTypes.length ? `（已选 ${enhancementTypes.length}）` : '（未选）'}`),
            h('span', { className: 'wb-ddChev' }),
          ),
          h(
            'div',
            { className: 'wb-ddBody' },
            ...enhancementTypeList.map((item) => h(
              'label',
              { className: `wb-enhanceType${enhancementTypes.includes(item.key) ? ' on' : ''}`, key: item.key, title: item.text },
              h('input', {
                type: 'checkbox',
                checked: enhancementTypes.includes(item.key),
                disabled: promptLocked,
                onChange: () => {
                  const next = enhancementTypes.includes(item.key)
                    ? enhancementTypes.filter((key) => key !== item.key)
                    : [...enhancementTypes, item.key]
                  setLocalSettings((prev) => ({ ...prev, enhancementTypes: next }))
                },
              }),
              h('span', null, item.label),
            )),
            h('div', { className: 'wb-hint' }, '勾选本次要产出的增强类型；不勾选 = 通用世界书（只用默认提示词 + 契约）。'),
            pageManagementZone,
          ),
        ),
        h(
          'div',
          { className: 'wb-toolbar wb-promptConfirm', key: 'promptConfirm', style: { marginTop: '2px' } },
          h(
            'button',
            {
              className: 'wb-btn',
              disabled: promptLocked,
              title: '清空本页的提示词、注入片段与增强类型（不影响其他设置页）',
              onClick: async () => {
                if (promptLocked) return
                const beforeSettings = localSettings
                const beforePrompt = prompt
                const beforeTouched = promptTouched
                setPromptBusy(true)
                setPrompt('')
                setPromptTouched(false)
                setLocalSettings((prev) => ({ ...prev, prompt: '', promptTags: [], enhancementTypes: [] }))
                try {
                  const p = await sendPromptPagePatch({ prompt: '', promptTags: [], enhancementTypes: [] }, { removeWorkspaceFile: true })
                  if (p) setNotice(`已清空本页设置（提示词回到默认提示词，增强类型已取消）。${p.promptSettingsFileRemoved ? '已移除工作区的提示词设置.json。' : ''}`)
                  else { setLocalSettings(beforeSettings); setPrompt(beforePrompt); setPromptTouched(beforeTouched) }
                } finally { setPromptBusy(false) }
              },
            },
            '清空设置',
          ),
          h(
            'button',
            {
              className: 'wb-btn',
              disabled: promptLocked,
              title: '恢复默认提示词、注入片段与增强类型',
              onClick: async () => {
                if (promptLocked) return
                const beforeSettings = localSettings
                const beforePrompt = prompt
                const beforeTouched = promptTouched
                setPromptBusy(true)
                setPrompt('')
                setPromptTouched(false)
                setLocalSettings((prev) => ({ ...prev, prompt: '', promptTags: [], enhancementTypes: [], bookTemplate: 'general' }))
                try {
                  const p = await sendPromptPagePatch({ prompt: '', promptTags: [], enhancementTypes: [], bookTemplate: 'general' }, { removeWorkspaceFile: true })
                  if (p) setNotice(`已恢复默认设置。${p.promptSettingsFileRemoved ? '已移除工作区的提示词设置.json。' : ''}`)
                  else { setLocalSettings(beforeSettings); setPrompt(beforePrompt); setPromptTouched(beforeTouched) }
                } finally { setPromptBusy(false) }
              },
            },
            '恢复默认',
          ),
          h(
            'button',
            {
              className: 'wb-btn primary',
              disabled: promptLocked,
              title: '保存本页设置，并在工作区生成 提示词设置.json 便于读取',
              onClick: async () => {
                if (promptLocked) return
                setPromptBusy(true)
                try {
                  const userPrompt = promptTouched ? prompt : savedPromptValue
                  const p = await sendPromptPagePatch(
                    { prompt: userPrompt, promptTags, enhancementTypes },
                    { writeWorkspaceFile: true },
                  )
                  if (!p) return
                  setPromptTouched(false)
                  setPrompt('')
                  setNotice(p.promptSettingsFile
                    ? `已保存设置，并写入工作区：${p.promptSettingsFile}`
                    : `已保存设置${p.promptSettingsFileError ? `（工作区文件未写出：${p.promptSettingsFileError}）` : ''}`)
                } finally { setPromptBusy(false) }
              },
            },
            '保存设置',
          ),
        ),
      )
      const mergedPromptPageZone = h(
        FoldCard,
        {
          key: 'promptPageCard',
          className: 'wb-promptCard',
          summary: `世界书提示词与增强 · 增强类型 ${enhancementTypes.length} · 增强页 ${managedPages.length}`,
          defaultOpen: false,
        },
        promptZone,
      )
      const hostMonitor = result.hostMonitor && typeof result.hostMonitor === 'object' ? result.hostMonitor : null
      const hostActive = Array.isArray(hostMonitor?.active) ? hostMonitor.active : []
      const hostHistory = Array.isArray(hostMonitor?.history) ? hostMonitor.history : []
      const precheck = result.precheck && typeof result.precheck === 'object' ? result.precheck : null
      // 系统审计卡（只读）：聚合当前 status 中已有的专家/权限/恢复/冲突事件，不替代诊断日志。
      const auditNativeAccess = result.auditNativeAccess && typeof result.auditNativeAccess === 'object' ? result.auditNativeAccess : null
      const auditDelegation = result.auditDelegation && typeof result.auditDelegation === 'object' ? result.auditDelegation : null
      const auditOptimizerSignal = result.auditOptimizerSignal && typeof result.auditOptimizerSignal === 'object' ? result.auditOptimizerSignal : null
      const auditExpertRecovery = result.auditExpertRecovery && typeof result.auditExpertRecovery === 'object' ? result.auditExpertRecovery : null
      const auditApplyRecovery = Array.isArray(result.auditApplyRecovery) ? result.auditApplyRecovery : []
      const auditReleasedGroups = Array.isArray(result.auditReleasedGroups) ? result.auditReleasedGroups : []
      const auditQuickProducts = Array.isArray(result.auditQuickProducts) ? result.auditQuickProducts : []
      const declarationItemsForAudit = Array.isArray(result.declarations?.items) ? result.declarations.items : []
      const declarationPending = declarationItemsForAudit.filter((item) => item?.authority !== 'confirmed' && item?.status !== 'rejected').length
      const auditValueText = (value, max = 160) => {
        if (value == null) return ''
        const text = typeof value === 'string' ? value : (() => { try { return JSON.stringify(value) } catch { return String(value) } })()
        return text.length > max ? `${text.slice(0, max)}…` : text
      }
      const systemAuditRows = []
      if (hostMonitor) {
        systemAuditRows.push(`Host 监控：guard ${hostMonitor.guardInstalled ? '已安装' : '未安装'} · 活跃 ${hostActive.length} · 历史 ${hostHistory.length}`)
      }
      if (auditNativeAccess) {
        const naCounts = auditNativeAccess.counts && typeof auditNativeAccess.counts === 'object' ? auditNativeAccess.counts : {}
        systemAuditRows.push(auditNativeAccess.available
          ? `工具权限：原生访问审计可用 · 受管 ${naCounts.managed ?? 0} 次 · 受管写入 ${naCounts.writeManaged ?? 0} 次${auditNativeAccess.high ? ' · 已超阈值' : ''}`
          : `工具权限：原生访问审计不可用${auditNativeAccess.reason ? ` · ${auditValueText(auditNativeAccess.reason)}` : ''}`)
      }
      if (auditDelegation) {
        systemAuditRows.push(`最近委托：${auditDelegation.status ?? '—'} · ${auditDelegation.tierLabel || auditDelegation.tier || '—'} · ${auditDelegation.expertsLabel || '无专家'} · ${auditValueText(auditDelegation.summary, 80)}`)
      }
      if (auditOptimizerSignal) {
        systemAuditRows.push(`优化信号：${auditOptimizerSignal.status ?? auditOptimizerSignal.action ?? '—'}${auditOptimizerSignal.id ? ` · ${auditOptimizerSignal.id}` : ''}${auditOptimizerSignal.ledgerPath ? ` · ${auditValueText(auditOptimizerSignal.ledgerPath, 100)}` : ''}`)
      }
      if (precheck) {
        systemAuditRows.push(`委托前预检：${precheck.ok ? '通过' : `发现 ${precheck.errors?.length ?? 0} 项问题`} · 已确认来源 ${precheck.checked ?? 0} · 警告 ${precheck.warnings?.length ?? 0}`)
      }
      if (auditExpertRecovery) {
        systemAuditRows.push(`专家恢复：${auditValueText(auditExpertRecovery, 160)}`)
      }
      if (auditApplyRecovery.length > 0) {
        systemAuditRows.push(`apply 恢复：待处理 ${auditApplyRecovery.length} 项`)
      }
      if (auditReleasedGroups.length > 0) {
        systemAuditRows.push(`组释放：待处理 ${auditReleasedGroups.length} 项`)
      }
      if (auditQuickProducts.length > 0) {
        systemAuditRows.push(`快速产物：${auditQuickProducts.length} 组`)
      }
      if (declarationItemsForAudit.length > 0) {
        systemAuditRows.push(`声明意图：共 ${declarationItemsForAudit.length} 条 · 待确认/待处理 ${declarationPending} 条`)
      }
      const hostActiveRows = hostActive.map((item) => h(
        'div',
        { className: 'wb-hostRow', key: `${item.sessionId ?? ''}:${item.messageId ?? ''}` },
        h('strong', null, item.role ?? item.tierLabel ?? item.mode ?? '任务'),
        h('span', { className: `wb-tag${item.delivered ? ' new' : ''}` }, item.delivered ? '已交付' : '监控中'),
        h('span', { className: 'wb-hostMeta' }, `${item.expertsLabel || (Array.isArray(item.experts) ? item.experts.join(' / ') : typeof item.experts === 'string' ? item.experts : '') || '—'} · 工具 ${item.toolCount ?? 0}`),
      ))
      const systemAuditZone = systemAuditRows.length === 0 ? null : h(
        FoldCard,
        {
          key: 'systemAuditCard',
          className: 'wb-hostCard wb-auditCard',
          summary: `系统审计与 Host 监控 · ${systemAuditRows.length} 类事件`,
          defaultOpen: false,
        },
        h(
          'div',
          { className: 'wb-hostList' },
          h('div', { className: 'wb-hostMeta' }, '只读聚合当前状态中的专家/宿主权限/恢复/冲突事件；不替代诊断日志。'),
          ...systemAuditRows.map((line, index) => h('div', { className: 'wb-hostMeta', key: index }, line)),
          ...hostActiveRows,
          hostMonitor && hostActive.length === 0 ? h('div', { className: 'wb-hint' }, '当前没有活跃的 Host 监控条目。') : null,
        ),
      )


      zones.push(
        h(
          Zone,
          { key: 'go', title: '② 执行' },
          h('div', { key: 'promptCardSlot' }, mergedPromptPageZone),
          h('div', { key: 'expertCardSlot' }, expertZone),
          systemAuditZone ? h('div', { key: 'systemAuditSlot' }, systemAuditZone) : null,
          h('div', { className: 'wb-pair', key: 'pair', style: { marginTop: '8px' } }, infoZone, decideZone),
        ),
      )

      const importUrlRows = new Map()
      const importRowOf = new Map()
      let importFileCount = 0
      let importLinkCount = 0
      let importBlocked = false
      let importRow = 0
      for (const group of importGroups) {
        importFileCount += (group.files ?? []).length
        const links = group.links ?? []
        for (let i = 0; i < links.length; i += 1) {
          importRow += 1
          importRowOf.set(`${group.id}:${i}`, importRow)
          const url = String(links[i]?.url ?? '').trim()
          const badName = String(links[i]?.name ?? '').includes('|') || String(links[i]?.name ?? '').includes('｜')
          if (badName) importBlocked = true
          if (!url) continue
          importLinkCount += 1
          const rows = importUrlRows.get(url) ?? []
          rows.push(importRow)
          importUrlRows.set(url, rows)
          if (rows.length > 1) importBlocked = true
        }
      }

      const importModal = !importOpen
        ? null
        : h(
            'div',
            {
              className: 'wb-overlay',
              key: 'import',
              onClick: (ev) => {
                if (ev.target === ev.currentTarget) setImportOpen(false)
              },
            },
            h(
              'div',
              { className: 'wb-modal', onClick: (ev) => ev.stopPropagation() },
              h(
                'div',
                { className: 'wb-modalHead' },
                h('span', { className: 'wb-modalTitle' }, tr('智能导入', 'Smart import')),
                h('span', { className: 'wb-meta' }, `目标：${relPath(repoDir, workspaceRef.current)}/投递/`),
                h('span', { style: { flex: 1 } }),
                h('button', { className: 'wb-btn', onClick: () => setImportOpen(false) }, '关闭 ✕'),
              ),

              h(
                'div',
                { className: 'wb-actions wb-two', style: { padding: '8px 10px 0' } },
                h('button', { className: 'wb-btn primary', onClick: () => addImportGroup() }, tr('＋ 创建组', '+ New group')),
                h('button', { className: 'wb-btn', disabled: busy !== null || !wsReady, onClick: () => void openDir(repoDir, '打开大肥鱼仓库') }, tr('打开仓库', 'Open folder')),
              ),
              h(
                'div',
                { className: 'wb-modalBody' },
                h('input', {
                  type: 'file',
                  multiple: true,
                  style: { display: 'none' },
                  ref: (el) => {
                    fileInputRef.current = el
                  },
                  onChange: (ev) => {
                    const target = importTargetIdRef.current ?? importGroups[0]?.id
                    void addFilesToGroup(target, ev.target.files)
                    ev.target.value = ''
                  },
                }),

                importHint ? h('div', { className: 'wb-warn', key: 'ihint' }, importHint) : null,
                h(
                  'span',
                  { className: 'wb-hint', style: { margin: 0 } },
                  '一个组块 = 组名 + 文件 + 链接：文件拖进虚线框（或点框选文件），链接写在框下面。',
                ),
                ...importGroups.map((group) =>
                  h(
                    'div',
                    { className: 'wb-grp', key: `g${group.id}` },
                    h(
                      'div',
                      { className: 'wb-grpHead' },

                      group.mode === 'create'
                        ? [
                            h('input', {
                              className: 'wb-input',
                              key: 'newname',
                              style: { flex: 1, minWidth: 0 },
                              placeholder: '新组名（留空 = 自动命名：第 1 组、第 2 组…）',
                              value: group.name,
                              disabled: importBusy !== null,
                              onChange: (ev) =>
                                setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, name: ev.target.value } : it))),
                              onKeyDown: (ev) => {
                                if (ev.key === 'Enter') void createImportGroup(group)
                                if (ev.key === 'Escape') setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, mode: 'pick', name: '' } : it)))
                              },
                            }),
                            h(
                              'button',
                              { className: 'wb-btn primary', key: 'create', disabled: importBusy !== null, onClick: () => void createImportGroup(group) },
                              tr('一键创建', 'Create'),
                            ),
                            h(
                              'button',
                              {
                                className: 'wb-btn',
                                key: 'cancel',
                                disabled: importBusy !== null,
                                onClick: () => setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, mode: 'pick', name: '' } : it))),
                              },
                              tr('取消', 'Cancel'),
                            ),
                          ]
                        : [
                            h(WbDropdown, {
                              key: 'pick',
                              value: group.name,
                              wide: true,
                              title: '选一个已有组；默认组 = 会话当前组',
                              placeholder: tr('默认组（未分组）', 'Default group'),
                              options: [
                                { value: '', label: tr('默认组（未分组）', 'Default group') },
                                ...groupList
                                  .filter((row) => !row.archived)
                                  .map((row) => ({ value: row.name, label: `${row.name}（${row.gid}）` })),

                                ...(group.name && !groupList.some((row) => row.name === group.name)
                                  ? [{ value: group.name, label: group.name }]
                                  : []),
                              ],
                              onPick: (next) =>
                                setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, name: next } : it))),
                            }),
                            h(
                              'button',
                              {
                                className: 'wb-btn',
                                key: 'new',
                                disabled: importBusy !== null,
                                onClick: () => setImportGroups((list) => list.map((it) => (it.id === group.id ? { ...it, mode: 'create', name: '' } : it))),
                              },
                              tr('＋ 新组', '+ New group'),
                            ),
                          ],
                      h(
                        'span',
                        { className: 'wb-meta', style: { whiteSpace: 'nowrap' } },
                        `${(group.files ?? []).length} 文件 · ${(group.links ?? []).filter((l) => String(l?.url ?? '').trim()).length} 链接`,
                      ),
                      h(
                        'button',
                        {
                          className: 'wb-btn',
                          disabled: importGroups.length <= 1,
                          onClick: () => setImportGroups((list) => list.filter((it) => it.id !== group.id)),
                        },
                        tr('删除组', 'Delete group'),
                      ),
                    ),
                    h(
                      'div',
                      {
                        className: 'wb-drop',
                        'data-wb-drop': true,
                        'data-wb-group': String(group.id),
                        onDragOver: (ev) => ev.preventDefault(),

                        onDrop: (ev) => {
                          if (ev.defaultPrevented) return
                          ev.preventDefault()
                          void addFilesToGroup(group.id, ev.dataTransfer?.files)
                        },
                        onClick: () => {
                          importTargetIdRef.current = group.id
                          fileInputRef.current?.click()
                        },
                        title: '把文件拖进来，或点一下选择文件（单文件 ≤12MB）',
                      },
                      (group.files ?? []).length
                        ? h(
                            'div',
                            { className: 'wb-fileList', style: { width: '100%' } },
                            ...(group.files ?? []).map((f, i) =>
                              h(
                                'div',
                                { className: 'wb-row', key: `${f.name}-${i}` },
                                h('span', { className: 'wb-name' }, f.name),
                                h('span', { className: 'wb-meta' }, fmtBytes(f.size ?? 0)),
                                h(
                                  'button',
                                  {
                                    className: 'wb-btn',
                                    onClick: (ev) => {
                                      ev.stopPropagation()
                                      setImportGroups((list) =>
                                        list.map((it) => (it.id === group.id ? { ...it, files: it.files.filter((_, j) => j !== i) } : it)),
                                      )
                                    },
                                  },
                                  '移除',
                                ),
                              ),
                            ),
                          )
                        : h('span', null, '把文件拖到这里（或点一下选择）—— 先列在这里，点「导入」才真正复制进工作区'),
                    ),

                    ...(group.links ?? []).map((link, i) => {

                      const urlText = String(link.url ?? '').trim()
                      const shareMatch = /chat\.deepseek\.com\/share\/([A-Za-z0-9_-]+)/.exec(urlText)
                      const shortTag = shareMatch ? `share/${shareMatch[1]}` : ''
                      const badName = String(link.name ?? '').includes('|') || String(link.name ?? '').includes('｜')
                      const rowNo = importRowOf.get(`${group.id}:${i}`) ?? i + 1
                      const sameUrlRows = importUrlRows.get(urlText) ?? []
                      const duplicated = Boolean(urlText) && sameUrlRows.length > 1

                      const dupRow = duplicated ? (sameUrlRows.find((n) => n !== rowNo) ?? rowNo) : 0

                      const patchLink = (patch) =>
                        setImportGroups((list) =>
                          list.map((it) =>
                            it.id === group.id ? { ...it, links: (it.links ?? []).map((row, j) => (j === i ? { ...row, ...patch } : row)) } : it,
                          ),
                        )
                      return h(
                        'div',
                        { className: 'wb-row', key: `l${i}`, style: { gap: '6px', flexWrap: 'wrap' } },
                        h('input', {
                          className: 'wb-input',
                          style: { flex: 2, borderColor: duplicated ? '#d33' : undefined },
                          placeholder: 'https://…（一行一个链接；可整段粘贴，自动拆成多行）',
                          value: link.url,
                          onChange: (ev) => patchLink({ url: ev.target.value }),
                          onPaste: (ev) => {

                            const text = String(ev.clipboardData?.getData('text') ?? '')
                            const lines = text
                              .split(/\r?\n/)
                              .map((line) => line.trim())
                              .filter(Boolean)
                            if (lines.length <= 1) return
                            ev.preventDefault()
                            setImportGroups((list) =>
                              list.map((it) => {
                                if (it.id !== group.id) return it
                                const rows = (it.links ?? []).map((row, j) => (j === i ? { ...row, url: lines[0] } : row))
                                for (const extra of lines.slice(1)) rows.push({ url: extra, name: '' })
                                return { ...it, links: rows }
                              }),
                            )
                          },
                        }),
                        h('input', {
                          className: 'wb-input',
                          style: { flex: 1, borderColor: badName ? '#d33' : undefined },
                          placeholder: '给它起个名（可不填，不能带竖线）',
                          value: link.name,
                          onChange: (ev) => patchLink({ name: ev.target.value }),
                        }),
                        h(
                          'button',
                          {
                            className: 'wb-btn',
                            onClick: () =>
                              setImportGroups((list) =>
                                list.map((it) => (it.id === group.id ? { ...it, links: (it.links ?? []).filter((_, j) => j !== i) } : it)),
                              ),
                          },
                          '删除',
                        ),
                        shortTag || duplicated || badName
                          ? h(
                              'div',
                              { className: 'wb-hint', style: { flexBasis: '100%', margin: '-2px 0 0 2px' } },
                              [
                                shortTag ? `短标签 ${shortTag}` : '',
                                duplicated ? `第 ${rowNo} 行与第 ${dupRow} 行重复（同一链接只登记一次）` : '',
                                badName ? `第 ${rowNo} 行的名字里有竖线 | / ｜，不能作为显示名` : '',
                              ]
                                .filter(Boolean)
                                .join(' · '),
                            )
                          : null,
                      )
                    }),
                    h(
                      'div',
                      { className: 'wb-toolbar' },
                      h(
                        'button',
                        {
                          className: 'wb-btn',
                          onClick: () =>
                            setImportGroups((list) =>
                              list.map((it) => (it.id === group.id ? { ...it, links: [...(it.links ?? []), { url: '', name: '' }] } : it)),
                            ),
                        },
                        '＋ 加链接',
                      ),
                    ),
                  ),
                ),
                h(
                  'span',
                  { className: 'wb-hint', style: { margin: 0 } },
                  '链接追加进 大肥鱼仓库/<组>/分享链接/链接清单.txt（重复自动跳过），名字记在工作区/链接名称.json；文件与链接都落在本组名下。',
                ),
              ),
              h(
                'div',
                { className: 'wb-modalFoot' },
                h(
                  'span',
                  { className: 'wb-meta' },
                  `待导入：${importFileCount} 个文件 · ${importLinkCount} 条链接`,
                ),
                h('span', { style: { flex: 1 } }),
                h('button', { className: 'wb-btn', onClick: () => setImportOpen(false) }, tr('取消', 'Cancel')),
                h(
                  'button',
                  {
                    className: 'wb-btn primary',

                    disabled: importBusy !== null || importBlocked,
                    onClick: () => void submitImport(),
                  },
                  importBusy === 'import' ? '导入中…' : '导入',
                ),
              ),
            ),
          )

      const produce = (action, extra = {}) => async () => {
        const data = await run(action, extra)
        const p = pickPayload(data) ?? {}
        if (p.ok === false) {
          setNotice(`${action}：${(p.errors ?? [])[0] ?? p.error ?? p.hint ?? '失败'}`)
          return false
        }
        setNotice(p.next ?? `${action} 完成。`)
        void refresh()
        return true
      }
      const regenerateBook = async () => produce('export', { kind: 'book', format: 'html' })()
      const quickDocs = (() => {
        if (!docsQuickOpen) return null
        const rows = []
        for (const cat of docsTree?.categories ?? []) {
          for (const sec of cat.sections ?? []) {
            for (const it of sec.entries ?? []) {
              rows.push(
                h(
                  'div',
                  { className: 'wb-row', key: it.fileName },
                  h('span', { className: 'wb-tag' }, cat.categoryName),
                  h('span', { className: 'wb-name' }, it.entryName),
                  h('button', { className: 'wb-btn', disabled: busy !== null, onClick: () => void openEntryExternally(it.fileName) }, '用编辑器打开'),
                ),
              )
            }
          }
        }
        if (docsBusy) rows.push(h('div', { className: 'wb-meta', key: 'busy' }, '读取中…'))
        if (!docsBusy && rows.length === 0) rows.push(h('p', { className: 'wb-hint', key: 'empty' }, docsErr ?? '设定条目目录里还没有 txt。'))
        return h('div', { className: 'wb-list', key: 'qwin', style: { marginTop: '6px' } }, ...rows)
      })()

      const outGroups = Array.isArray(result.groupProducts) ? result.groupProducts : []
      const outGroup = outGroups.find((g) => String(g.gid ?? '') === String(currentGid ?? '')) ?? null
      const countOf = (flag, fallback) => ((flag ?? fallback) === true ? 1 : 0)
      const fileCounts = {

        book: countOf(outGroup?.book, outputs.book) + countOf(outGroup?.bookJson, outputs.bookJson),

        docs: docsCount,
        map: countOf(outGroup?.mindmap, outputs.mindmap),
        graph: countOf(outGroup?.graph, undefined),
      }
      const countLabel = (n) => (n > 0 ? `共 ${n}` : '无')

      zones.push(
        h(
          Zone,
          { key: 'out', title: '③ 产出' },
          h(
            'div',
            { className: 'wb-out', key: 'adjudicationEntry' },
            h('div', { className: 'wb-outTitle', key: 't' }, '用户裁决：', h('span', { className: openAdjudicationItems.length > 0 ? 'st st--pending' : 'st' }, openAdjudicationItems.length > 0 ? `待裁决 ${openAdjudicationItems.length}` : '已无待裁决')),
            h('button', { className: 'wb-btn wb-btn--link', key: 'open', onClick: () => { setLedgerTab('adjudication'); setView('ledger') } }, '进入裁决'),
            h('div', { className: 'wb-outDesc', key: 'd' }, '设定优化工作台账与用户裁决清单'),
          ),

          h(
            'div',
            { className: 'wb-out', key: 'book' },
            h('div', { className: 'wb-outTitle', key: 't' }, h('span', { className: 'wb-outName' }, '世界书'), h('span', { className: 'st' }, countLabel(fileCounts.book))),
            h('button', { className: 'wb-btn wb-btn--link', key: 'open', disabled: busy !== null || !bookReady, title: !bookReady ? '尚未生成' : '按关联程序打开', onClick: () => void openFile(bookHtmlPath, '打开世界书') }, '打开'),
            h('div', { className: 'wb-outDesc', key: 'd' }, '可分享的世界设定书'),
            h(
              'button',
              {
                className: 'wb-btn wb-btn--ghost',
                key: 'make',
                disabled: busy !== null || docsCount === 0,
                title: docsCount === 0 ? '设定文档为 0 篇' : '融合 + 导出（零 token，脚本派生）',
                onClick: async () => {
                  if (await regenerateBook()) openFolderSoon(outDir, '世界书 HTML')
                },
              },
              '重新生成',
            ),
          ),

          h(
            'div',
            { className: 'wb-out', key: 'docs' },
            h('div', { className: 'wb-outTitle', key: 't' }, h('span', { className: 'wb-outName' }, '设定文档'), h('span', { className: 'st' }, countLabel(fileCounts.docs))),
            h(
              'button',
              {
                className: 'wb-btn wb-btn--link',
                key: 'open',
                disabled: busy !== null || !docsDir,
                title: '列出 大肥鱼工作室/<组>/设定/ 下的 txt，点一条用编辑器打开（写完就已经在盘上了，不是导出）',
                onClick: () => {
                  setDocsQuickOpen((v) => !v)
                  if (!docsTree) void loadDocs()
                },
              },
              docsQuickOpen ? '收起窗口' : '快速打开',
            ),
            h('div', { className: 'wb-outDesc', key: 'd' }, '可独立的设定文档'),
            h('button', { className: 'wb-btn wb-btn--ghost', key: 'dir', disabled: busy !== null || !docsDir, onClick: () => void openDir(docsDir, '打开设定条目目录') }, '打开目录'),
            quickDocs,
          ),

          h(
            'div',
            { className: 'wb-out', key: 'map' },
            h('div', { className: 'wb-outTitle', key: 't' }, h('span', { className: 'wb-outName' }, '思维导图'), h('span', { className: 'st' }, countLabel(fileCounts.map))),
            h('button', { className: 'wb-btn wb-btn--link', key: 'open', disabled: busy !== null || !outputs.mindmap, onClick: () => void openFile(mindmapPath, '打开思维导图') }, '打开'),
            h('div', { className: 'wb-outDesc', key: 'd' }, '可查看思维导图'),
          ),

          h(
            'div',
            { className: 'wb-out', key: 'graph' },
            h('div', { className: 'wb-outTitle', key: 't' }, h('span', { className: 'wb-outName' }, '知识图谱'), h('span', { className: 'st' }, countLabel(fileCounts.graph))),
            h(
              'button',
              {
                className: 'wb-btn wb-btn--link',
                key: 'open',
                disabled: busy !== null || !outGroup?.resultsDir || fileCounts.graph === 0,
                title: fileCounts.graph === 0 ? '尚未生成' : '打开成品目录（图谱是自包含 HTML，面板内不重绘）',
                onClick: () => void openDir(outGroup?.resultsDir, '打开知识图谱目录'),
              },
              '打开目录',
            ),
            h('div', { className: 'wb-outDesc', key: 'd' }, '可共享的知识图谱'),
          ),

          result.settings?.strictValidate === true
            ? h(
                'div',
                { className: 'wb-out', key: 'verify' },
                h('div', { className: 'wb-outTitle', key: 't' }, h('span', { className: 'wb-outName' }, '设定校验'), h('span', { className: 'st' }, '已开启')),
                h(
                  'button',
                  {
                    className: 'wb-btn wb-btn--link',
                    key: 'copy',
                    disabled: busy !== null,
                    title: '复制一段校验指令，粘到会话里让 agent 执行（面板不跑 agent）',
                    onClick: () =>
                      void copy(
                        COPY_VERIFY,
                        '请校验这本文书：wb_validate{scope:"chapter", strictness:"strict"}，' +
                          '并把设定文档与「用户原文」所指的原始语料逐条比对，列出冲突（时间线、数值、身份、地点），' +
                          '按回执里的 workOrder 修到 0 错再结束。',
                      ),
                  },
                  copyLabel(COPY_VERIFY, '复制校验指令'),
                ),
                h('div', { className: 'wb-outDesc', key: 'd' }, '让 agent 检查世界书与设定文档、和原始语料之间是否冲突（时间线 / 数值 / 身份 / 地点）。'),
                h('button', { className: 'wb-btn wb-btn--ghost', key: 'dir', disabled: busy !== null || !outDir, onClick: () => void openDir(outDir, '打开成品目录') }, '打开成品目录'),
              )
            : null,
        ),
      )

      let optimizerZone = null
      if (optLedger && (optItems.length > 0 || optMeta.summary || optMeta.workFilter || optMeta.emotionalTemperature)) {
        const optOptionRows = (item) => ['A', 'B', 'C', 'D']
          .map((key) => {
            const option = item?.options?.[key]
            if (!option || typeof option.text !== 'string' || option.text.trim() === '') return null
            return h(
              'div',
              { className: 'wb-optOption', key },
              h('strong', null, `${key} · ${option.label ?? ''}`),
              h('span', null, option.text),
            )
          })
          .filter(Boolean)
        optimizerZone = (
          h(
            Zone,
            { key: 'optimizer', title: '设定优化工作台账' },
            h(
              'div',
              { className: 'wb-optHead' },
              h('span', { className: 'wb-meta' }, optLedger.path ?? ''),
              h(
                'span',
                { className: 'wb-optCounts' },
                `共 ${optItems.length} 条 · 待裁决 ${optLedger.status?.open ?? 0}` +
                  `${optLedger.status?.disputed ? ` · 争议中 ${optLedger.status.disputed}` : ''}` +
                  `${optLedger.status?.resolved ? ` · 已裁决 ${optLedger.status.resolved}` : ''}`,
              ),
            ),
            optMeta.summary ? h('div', { className: 'wb-optSummary' }, optMeta.summary) : null,
            optMeta.workFilter ? h('div', { className: 'wb-optMeta' }, h('strong', null, '作品滤镜：'), optMeta.workFilter) : null,
            optMeta.emotionalTemperature ? h('div', { className: 'wb-optMeta' }, h('strong', null, '感情温度：'), optMeta.emotionalTemperature) : null,
            optItems.length > 0
              ? h(
                  'div',
                  { className: 'wb-optList' },
                  optItems.map((item) =>
                    h(
                      'details',
                      { className: 'wb-optItem', key: item.id ?? item.title },
                      h(
                        'summary',
                        null,
                        h('span', { className: 'wb-optStatus' }, String(item.status ?? 'open')),
                        h('span', { className: 'wb-optTitle' }, String(item.title ?? '')),
                        h('span', { className: 'wb-meta' }, `${item.id ?? ''} · ${item.severity ?? 'medium'} · ${item.kind ?? 'conflict'}`),
                      ),
                      h(
                        'div',
                        { className: 'wb-optBody' },
                        item.summary ? h('p', { className: 'wb-p' }, String(item.summary)) : null,
                        item.evidence ? h('div', { className: 'wb-optMeta' }, h('strong', null, '依据：'), String(item.evidence)) : null,
                        h('div', { className: 'wb-optOptions' }, optOptionRows(item)),
                      ),
                    ),
                  ),
                )
              : null,
          )
        )
      }

      const declarationData = result.declarations && typeof result.declarations === 'object' ? result.declarations : null
      const declarationItems = Array.isArray(declarationData?.items) ? declarationData.items : []
      if (declarationItems.length > 0) {
        const decideDeclaration = (id, decision) => {
          void (async () => {
            try {
              const res = await send('declarations', { id, decision, basis: decision === 'confirm' ? '面板按钮确认' : '面板按钮驳回' })
              const p = pickPayload(res) ?? res ?? {}
              if (res?.ok === false || p?.ok === false) {
                setNotice(`声明处理失败：${p.error ?? p.hint ?? res?.message ?? '未知原因'}`)
                return
              }
              setNotice(decision === 'confirm' ? '声明已确认。' : '声明已驳回。')
              void refresh()
            } catch (error) {
              setNotice(`声明处理失败：${error?.message ?? error}`)
            }
          })()
        }
        zones.push(
          h(
            Zone,
            { key: 'declarations', title: '声明意图（EX-01）' },
            h('p', { className: 'wb-hint' }, '这些声明由 agent 记录为未确认元数据；用户可以逐条确认或驳回。确认只影响声明台账，不直接写 canon。'),
            h(
              'div',
              { className: 'wb-optList' },
              declarationItems.map((item) =>
                h(
                  'div',
                  { className: 'wb-optItem', key: item.id },
                  h(
                    'div',
                    { className: 'wb-optHead' },
                    h('strong', null, `${item.origin ?? 'unknown'} · ${item.intent ?? 'unknown'} · ${item.authority ?? 'provisional'}`),
                    h('span', { className: 'wb-meta' }, `${item.path ?? ''}${item.from ? `#${item.from}${item.to ? `-${item.to}` : ''}` : ''}`),
                  ),
                  h('div', { className: 'wb-p' }, String(item.note ?? item.reason ?? '')),
                  h(
                    'div',
                    { className: 'wb-toolbar' },
                    h('button', { className: 'wb-btn primary', disabled: busy !== null || item.authority === 'confirmed', onClick: () => decideDeclaration(item.id, 'confirm') }, item.authority === 'confirmed' ? '已确认' : '确认'),
                    h('button', { className: 'wb-btn', disabled: busy !== null || item.status === 'rejected', onClick: () => decideDeclaration(item.id, 'reject') }, item.status === 'rejected' ? '已驳回' : '驳回'),
                    item.confirmation ? h('span', { className: 'wb-meta' }, `处理结果：${item.confirmation.decision ?? ''}（${item.confirmation.by ?? ''}）`) : null,
                  ),
                ),
              ),
            ),
          ),
        )
      }

      const auditBrief = (value) => {
        if (value == null) return ''
        if (typeof value === 'string') return value
        try {
          return JSON.stringify(value)
        } catch {
          return String(value)
        }
      }
      const auditSummaryOf = (item) => {
        if (item.gapAudit) {
          const gap = item.gapAudit
          return [
            `缺口审计 · ${gap.conclusionStatus ?? 'uncertain'} · 置信 ${gap.confidence ?? 'low'}`,
            gap.finding ? `发现：${gap.finding}` : '',
            gap.a || gap.c ? `A→C：${auditBrief(gap.a)} → ${auditBrief(gap.c)}` : '',
            gap.suspectedB ? `疑似 B 功能：${auditBrief(gap.suspectedB)}` : '',
            gap.antiMisjudgment ? `反误判：留白 ${gap.antiMisjudgment.intentionalBlankPossible ?? '?'} / 脑补 ${gap.antiMisjudgment.readerInferencePossible ?? '?'} / 规则冲突 ${gap.antiMisjudgment.ruleConflictPossible ?? '?'} / 漏收 ${gap.antiMisjudgment.curatorOmissionPossible ?? '?'}` : '',
            gap.decisionQuestion ? `待裁决：${gap.decisionQuestion}` : '',
          ].filter(Boolean)
        }
        if (item.evolutionAudit) {
          const evo = item.evolutionAudit
          const changes = Array.isArray(evo.changes)
            ? evo.changes.map((change) => `${change.kind ?? 'change'} ${change.entry ?? ''}：${change.summary ?? ''}`).join('；')
            : ''
          return [
            `演变审计 · ${evo.conclusionStatus ?? 'uncertain'} · 置信 ${evo.confidence ?? 'low'}`,
            evo.baseline ? `基线：${auditBrief(evo.baseline)}` : '',
            evo.finding ? `发现：${evo.finding}` : '',
            changes ? `变更：${changes}` : '',
            evo.decisionQuestion ? `待裁决：${evo.decisionQuestion}` : '',
          ].filter(Boolean)
        }
        return []
      }
      const adjudicationChoicesOf = (item) => {
        const structured = Array.isArray(item?.decisionOptions) ? item.decisionOptions : []
        if (structured.length > 0) {
          return structured.map((row, index) => ({
            id: String(row?.id ?? row?.legacyLetter ?? index),
            letter: row?.legacyLetter ?? null,
            label: String(row?.label ?? row?.id ?? ''),
            text: String(row?.text ?? ''),
            cost: row?.cost ?? null,
            requiresNote: row?.requiresNote === true || row?.userOnly === true || row?.legacyLetter === 'D' || row?.id === 'custom',
          }))
        }
        return ['A', 'B', 'C', 'D'].map((letter) => ({
          id: letter,
          letter,
          label: String(item?.options?.[letter]?.label ?? letter),
          text: String(item?.options?.[letter]?.text ?? ''),
          cost: item?.options?.[letter]?.cost ?? null,
          requiresNote: letter === 'D',
        }))
      }
      const adjudicationNeedsNote = (item, option) => adjudicationChoicesOf(item).find((row) => row.id === option)?.requiresNote === true
      const adjudicationReady = openAdjudicationItems.length > 0 && openAdjudicationItems.every((item) => {
        const picked = adjudicationPick[item.id]
        return Boolean(picked?.option) && (!adjudicationNeedsNote(item, picked.option) || String(picked.note ?? '').trim() !== '')
      })

      let adjudicationZone = null
      if (optLedger && openAdjudicationItems.length > 0) {
        adjudicationZone = (
          h(
            Zone,
            { key: 'adjudication', title: '用户裁决清单' },
            h('div', { className: 'wb-hint', style: { marginTop: 0 } }, '本卡片针对整份裁决清单工作：每条都必须由用户自行选择，优化专家只给选项、不提供默认选择；全部选完后一次性确认。本轮只记录裁决，不 apply、不改 canon。'),
            openAdjudicationItems.map((item) =>
              h(
                'div',
                { className: 'wb-adjItem', key: item.id ?? item.title },
                h('div', { className: 'wb-adjTitle' }, `${item.id ?? ''} · ${item.title ?? ''}`),
                item.summary ? h('div', { className: 'wb-adjSummary' }, String(item.summary)) : null,
                auditSummaryOf(item).length
                  ? h(
                      'div',
                      { className: 'wb-adjAudit' },
                      ...auditSummaryOf(item).map((line, index) => h('div', { key: index }, line)),
                    )
                  : null,
                h(
                  'div',
                  { className: 'wb-adjChoices' },
                  ...adjudicationChoicesOf(item).map((choice) => {
                    const shown = choice.letter ? `${choice.letter} · ${choice.label}` : choice.label
                    const picked = adjudicationPick[item.id] ?? {}
                    return h(
                      'label',
                      { className: `wb-adjChoice${picked.option === choice.id ? ' on' : ''}`, key: choice.id },
                      h('input', {
                        type: 'radio',
                        name: `wb-adj-${item.id}`,
                        checked: picked.option === choice.id,
                        disabled: busy !== null,
                        onChange: () => setAdjudicationPick((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? {}), option: choice.id } })),
                      }),
                      h('span', null, h('strong', null, shown), h('small', null, choice.text + (choice.cost ? `（代价：${choice.cost}）` : ''))),
                    )
                  }),
                ),
                adjudicationNeedsNote(item, adjudicationPick[item.id]?.option)
                  ? h('input', {
                      type: 'text',
                      className: 'wb-adjNote',
                      placeholder: '该选项需要填写说明（必填）',
                      value: adjudicationPick[item.id]?.note ?? '',
                      disabled: busy !== null,
                      onChange: (event) => setAdjudicationPick((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? {}), note: event.target.value } })),
                    })
                  : null,
              ),
            ),
            h(
              'div',
              { className: 'wb-toolbar', style: { marginTop: '8px' } },
              h(
                'button',
                {
                  className: 'wb-btn primary',
                  disabled: busy !== null || !adjudicationReady,
                  title: adjudicationReady ? '一次性确认整份裁决清单' : '必须为每条待裁决项选择选项（D 需要填写说明），本功能不提供默认选择',
                  onClick: async () => {
                    const data = await send('adjudicate', {
                      ledgerPath: optLedger.path,
                      runId: optMeta?.runId ?? null,
                      decisions: adjudicationPick,
                    })
                    const p = pickPayload(data) ?? {}
                    if (data?.ok === false || p?.ok === false) {
                      setNotice(`提交裁决失败：${p.error ?? p.hint ?? data?.message ?? '未知原因'}`)
                      return
                    }
                    setNotice(p.note ?? '整份裁决已确认。')
                    setAdjudicationPick({})
                    void refresh()
                  },
                },
                '确认整份裁决清单',
              ),
              !adjudicationReady
                ? h('span', { className: 'wb-meta' }, '还有条目未选择，或 D 未填写说明；不会替用户预选。')
                : null,
            ),
          )
        )
      }


      const ledgerPageView = h(
        'div',
        { className: 'wb-ledgerPage', key: 'ledgerPage' },
        h(
          'div',
          { className: 'wb-ledgerHead' },
          h('button', { className: 'wb-btn wb-btn--ghost', key: 'back', onClick: goHome }, '← 返回流程'),
          h('h4', { className: 'wb-zoneHead', key: 'title', style: { margin: 0 } }, '台账与裁决'),
        ),
        h(
          'div',
          { className: 'wb-tabs wb-ledgerTabs', key: 'ledgerTabs' },
          h(
            'button',
            { className: `wb-btn wb-tab${ledgerTab === 'ledger' ? ' on' : ''}`, key: 'ledgerTab', type: 'button', onClick: () => setLedgerTab('ledger') },
            '设定优化工作台账',
          ),
          h(
            'button',
            { className: `wb-btn wb-tab${ledgerTab === 'adjudication' ? ' on' : ''}`, key: 'adjudicationTab', type: 'button', onClick: () => setLedgerTab('adjudication') },
            `用户裁决清单${openAdjudicationItems.length > 0 ? `（${openAdjudicationItems.length} 待裁决）` : ''}`,
          ),
        ),
        h(
          'div',
          { className: 'wb-ledgerBody', key: 'ledgerBody' },
          ledgerTab === 'adjudication'
            ? adjudicationZone ?? h('p', { className: 'wb-hint' }, optLedger ? '当前没有待裁决条目。' : '还没有设定优化工作台账。')
            : optimizerZone ?? h('p', { className: 'wb-hint' }, '还没有设定优化工作台账。'),
        ),
      )
      if (view === 'ledger') {
        zones.length = 0
        zones.push(ledgerPageView)
      }

      const signalModalView = !signalModal
        ? null
        : h(
            'div',
            { className: 'wb-overlay', key: 'optimizerSignalModal' },
            h(
              'div',
              { className: 'wb-signalModal' },
              h(
                'div',
                { className: 'wb-signalHead' },
                h('strong', null, signalStep === 'decide' ? '优化完成 · 用户裁决' : signalStep === 'apply' ? 'apply 预览' : 'apply 执行结果'),
                h('span', { className: 'wb-meta' }, signalStep === 'decide'
                  ? `${signalModal.ledgerPath ?? optLedger?.path ?? ''} · 待裁决 ${openAdjudicationItems.length}`
                  : `${signalModal.ledgerPath ?? optLedger?.path ?? ''} · ready ${signalPlan?.readyCount ?? 0} · 可应用 ${signalPlan?.applyableCount ?? 0}`),
                h('span', { style: { flex: 1 } }),
                h(
                  'button',
                  {
                    className: 'wb-btn',
                    disabled: busy !== null,
                    onClick: () => {
                      signalDismissedRef.current = signalModal.id
                      setSignalModal(null)
                      setNotice('已稍后处理；再次打开面板时会重新提示未处理的裁决信号。')
                    },
                  },
                  '稍后处理',
                ),
              ),
              h(
                'div',
                { className: 'wb-signalBody' },
                signalStep === 'apply'
                  ? h(
                      'div',
                      { className: 'wb-applyPreview' },
                      h('div', { className: 'wb-hint' }, `台账 ready ${signalPlan?.readyCount ?? 0} 条，其中可 apply ${signalPlan?.applyableCount ?? 0} 条；没有 patch 的条目只保留裁决。`),
                      (signalPlan?.applyableCount ?? 0) === 0
                        ? h('p', { className: 'wb-hint' }, '已裁决条目没有可自动应用的 patch，当前只能人工处理。')
                        : h(
                            'div',
                            { className: 'wb-applyTargets' },
                            ...(signalPlan?.ready ?? []).filter((item) => item.hasPatch).map((item) =>
                              h(
                                'div',
                                { className: 'wb-applyItem', key: item.id },
                                h('strong', null, `${item.id} · ${item.title}`),
                                h('div', { className: 'wb-meta' }, `选择 ${item.decision?.option} · ${item.decision?.label ?? ''}`),
                                ...(Array.isArray(item.applyTargets) ? item.applyTargets : []).map((target, index) =>
                                  h(
                                    'div',
                                      { className: 'wb-applyTarget', key: index },
                                      h('code', null, `${target.kind} · ${target.pageId ?? ''} · ${target.entryId ?? ''}`),
                                      h('span', { className: 'wb-meta' }, ` expected revision ${target.expected?.pageRevision ?? target.expected?.baseRev ?? target.baseRev ?? '—'}`),
                                      h('div', { className: 'wb-hint' }, (target.ops ?? []).map((op) => `${op.op}: ${op.value}`).join('；')),
                                      target.previewError
                                        ? h('div', { className: 'wb-hint' }, `预览不可用：${target.previewError}`)
                                        : target.preview
                                          ? h(
                                              'div',
                                              { className: 'wb-applyDiff' },
                                              h('pre', null, target.preview.diff || '（正文无文本差异）'),
                                              target.preview.titleDiff ? h('pre', null, target.preview.titleDiff) : null,
                                            )
                                          : null,
                                  ),
                                ),
                              ),
                            ),
                          ),
                    )
                  : signalStep === 'result'
                    ? h(
                        'div',
                        { className: 'wb-applyResult' },
                        h('strong', null, signalResult?.ok ? 'apply 已应用' : (signalResult?.rolledBack ? 'apply 已整批回滚' : 'apply 未执行')),
                        h('div', { className: 'wb-meta' }, `batch ${signalResult?.batchId ?? '—'} · applied ${signalResult?.applied ?? 0} · rolledBack ${signalResult?.rolledBack ? '是' : '否'}${signalResult?.error ? ` · ${signalResult.error}` : ''}`),
                        ...(Array.isArray(signalResult?.results) ? signalResult.results : []).slice(0, 20).map((row, index) =>
                          h(
                            'div',
                            { className: 'wb-applyResultRow', key: index },
                            `${row.targetKey ?? ''} · ${row.field ?? ''} · ${row.status ?? ''}`,
                          ),
                        ),
                      )
                    : openAdjudicationItems.length === 0
                  ? h('p', { className: 'wb-hint' }, '优化专家已完成，没有需要用户裁决的条目。')
                  : openAdjudicationItems.map((item) =>
                    h(
                      'div',
                      { className: 'wb-adjItem', key: item.id ?? item.title },
                      h('div', { className: 'wb-adjTitle' }, `${item.id ?? ''} · ${item.title ?? ''}`),
                      item.summary ? h('div', { className: 'wb-adjSummary' }, String(item.summary)) : null,
                      auditSummaryOf(item).length
                        ? h(
                            'div',
                            { className: 'wb-adjAudit' },
                            ...auditSummaryOf(item).map((line, index) => h('div', { key: index }, line)),
                          )
                        : null,
                      h(
                        'div',
                        { className: 'wb-adjChoices' },
                        ...adjudicationChoicesOf(item).map((choice) => {
                          const shown = choice.letter ? `${choice.letter} · ${choice.label}` : choice.label
                          const picked = adjudicationPick[item.id] ?? {}
                          return h(
                            'label',
                            { className: `wb-adjChoice${picked.option === choice.id ? ' on' : ''}`, key: choice.id },
                            h('input', {
                              type: 'radio',
                              name: `wb-signal-${signalModal.id}-${item.id}`,
                              checked: picked.option === choice.id,
                              disabled: busy !== null,
                              onChange: () => setAdjudicationPick((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? {}), option: choice.id } })),
                            }),
                            h('span', null, h('strong', null, shown), h('small', null, choice.text + (choice.cost ? `（代价：${choice.cost}）` : ''))),
                          )
                        }),
                      ),
                      adjudicationNeedsNote(item, adjudicationPick[item.id]?.option)
                        ? h('input', {
                            type: 'text',
                            className: 'wb-adjNote',
                            placeholder: '该选项需要填写说明（必填）',
                            value: adjudicationPick[item.id]?.note ?? '',
                            disabled: busy !== null,
                            onChange: (event) => setAdjudicationPick((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] ?? {}), note: event.target.value } })),
                          })
                        : null,
                    ),
                  ),
              ),
              h(
                'div',
                { className: 'wb-toolbar', style: { marginTop: '8px' } },
                signalStep === 'decide'
                  ? h(
                      'button',
                      {
                        className: 'wb-btn primary',
                        disabled: busy !== null || (openAdjudicationItems.length > 0 && !adjudicationReady),
                        title: openAdjudicationItems.length > 0 && !adjudicationReady
                          ? '必须为每条待裁决项选择选项（D 需要填写说明），本功能不提供默认选择'
                          : '确认整份裁决清单（只写裁决，不 apply）',
                        onClick: async () => {
                          try {
                            if (openAdjudicationItems.length > 0) {
                              const data = await send('adjudicate', {
                                ledgerPath: optLedger?.path ?? signalModal.ledgerPath,
                                runId: optMeta?.runId ?? signalModal.runId ?? null,
                                decisions: adjudicationPick,
                              })
                              const p = pickPayload(data) ?? {}
                              if (data?.ok === false || p?.ok === false) {
                                setNotice(`提交裁决失败：${p.error ?? p.hint ?? data?.message ?? '未知原因'}`)
                                return
                              }
                            }
                            const planData = await send('applyPlan', {
                              ledgerPath: optLedger?.path ?? signalModal.ledgerPath,
                              runId: optMeta?.runId ?? signalModal.runId ?? null,
                            })
                            const plan = pickPayload(planData) ?? planData ?? {}
                            if (planData?.ok === false || plan.ok === false) {
                              setNotice(`裁决已确认，但读取 apply 计划失败：${plan.error ?? plan.message ?? '未知原因'}`)
                              setAdjudicationPick({})
                              setSignalModal(null)
                              void refresh()
                              return
                            }
                            setAdjudicationPick({})
                            setSignalPlan(plan)
                            setSignalStep('apply')
                            setNotice('裁决已确认；请在弹窗内预览并确认 apply。')
                            void refresh()
                          } catch (error) {
                            setNotice(`提交裁决失败：${error?.message ?? error}`)
                          }
                        },
                      },
                      openAdjudicationItems.length > 0 ? '确认裁决并查看 apply 预览' : '确认并查看 apply 预览',
                    )
                  : signalStep === 'apply'
                    ? h(
                        'button',
                        {
                          className: 'wb-btn primary',
                          disabled: busy !== null,
                          onClick: async () => {
                            try {
                              if ((signalPlan?.applyableCount ?? 0) === 0) {
                                await send('optimizerSignal', { id: signalModal.id, action: 'acknowledged' })
                                setSignalModal(null)
                                setNotice('已裁决，但没有可自动应用的 patch。')
                                void refresh()
                                return
                              }
                              const grantData = await send('applyGrant', {
                                ledgerPath: optLedger?.path ?? signalModal.ledgerPath,
                                runId: optMeta?.runId ?? signalModal.runId ?? null,
                              })
                              const grant = pickPayload(grantData) ?? grantData ?? {}
                              if (grantData?.ok === false || grant.ok === false || !grant.grantId) {
                                setNotice(`创建 apply grant 失败：${grant.error ?? grant.message ?? '未知原因'}`)
                                return
                              }
                              const execData = await send('applyExecute', { grantId: grant.grantId })
                              const result = pickPayload(execData) ?? execData ?? {}
                              setSignalResult(result)
                              setSignalStep('result')
                              if (result.ok === false) setNotice(result.rolledBack ? `apply 失败，已整批回滚：${result.error ?? '未知原因'}` : `apply 未执行：${result.error ?? '未知原因'}`)
                              else setNotice(`apply 已应用 ${result.applied ?? 0} 条。`)
                              await send('optimizerSignal', { id: signalModal.id, action: 'acknowledged' })
                            } catch (error) {
                              setNotice(`apply 失败：${error?.message ?? error}`)
                            }
                          },
                        },
                        (signalPlan?.applyableCount ?? 0) > 0
                          ? `确认应用 ${signalPlan.applyableCount} 条（整批）`
                          : '没有 patch，确认并关闭',
                      )
                    : signalStep === 'result'
                      ? h(
                          'button',
                          {
                            className: 'wb-btn primary',
                            disabled: busy !== null,
                            onClick: () => {
                              setSignalModal(null)
                              setSignalResult(null)
                              void refresh()
                            },
                          },
                          '关闭',
                        )
                      : null,
                signalStep === 'decide' && openAdjudicationItems.length > 0 && !adjudicationReady
                  ? h('span', { className: 'wb-meta' }, '还有条目未选择，或 D 未填写说明；不会替用户预选。')
                  : null,
              ),
            ),
          )

      const peakModal = !peakAsk
        ? null
        : h(
            'div',
            {
              className: 'wb-overlay',
              key: 'peakAsk',
              onClick: (ev) => {
                if (ev.target === ev.currentTarget) setPeakAsk(null)
              },
            },
            h(
              'div',
              { className: 'wb-modal', onClick: (ev) => ev.stopPropagation() },
              h(
                'div',
                { className: 'wb-modalHead' },
                h('span', { className: 'wb-modalTitle' }, '高峰期提醒'),
                h('span', { style: { flex: 1 } }),
                h('button', { className: 'wb-btn', title: '关闭', onClick: () => setPeakAsk(null) }, '✕'),
              ),
              h('p', { className: 'wb-v', style: { fontWeight: 600 } }, peakAsk.headline),
              h('p', { className: 'wb-p', style: { whiteSpace: 'pre-wrap' } }, peakAsk.detail),
              h(
                'div',
                { className: 'wb-modalFoot' },
                h('span', { className: 'wb-meta' }, '可在「设置 → 面板设置 → 高峰期警告」关掉这个提醒。'),
                h('button', { className: 'wb-btn primary', onClick: () => setPeakAsk(null) }, '知道了'),
              ),
            ),
          )

      const onboardStepSafe = Math.max(0, Math.min(ONBOARD_STEPS.length - 1, onboardStep))
      const onboardCurrent = ONBOARD_STEPS[onboardStepSafe]
      const onboardModal = !showOnboard
        ? null
        : h(
            'div',
            {
              className: 'wb-overlay wb-overlayCharm',
              key: 'onboard',
              onClick: (ev) => {
                if (ev.target === ev.currentTarget) finishOnboard()
              },
            },
            h(
              'div',
              { className: 'wb-modal wb-modalCharm', onClick: (ev) => ev.stopPropagation() },
              h(
                'div',
                { className: 'wb-modalHead wb-charmHead' },

                h(
                  'span',
                  { className: 'wb-charmMascot', key: 'mascot', 'aria-hidden': 'true' },
                  h('i', { className: 'wb-charmMascotEye l', key: 'e1' }),
                  h('i', { className: 'wb-charmMascotEye r', key: 'e2' }),
                  h('i', { className: 'wb-charmMascotMouth', key: 'm' }),
                  h('i', { className: 'wb-charmMascotBlush l', key: 'b1' }),
                  h('i', { className: 'wb-charmMascotBlush r', key: 'b2' }),
                ),
                h(
                  'span',
                  { className: 'wb-charmHeadText', key: 'headText' },
                  h(
                    'span',
                    { className: 'wb-modalTitle' },
                    `新手上路 · ${onboardStepSafe + 1}/${ONBOARD_STEPS.length} · ${onboardCurrent.title}`,
                  ),
                  h('span', { className: 'wb-charmSub' }, `${onboardCurrent.emoji ?? '✦'} ${onboardCurrent.tip ?? ''}`),
                ),
                h('span', { style: { flex: 1 } }),
                h('button', { className: 'wb-btn wb-charmSkip', title: '不再显示（随时可从顶栏「引导」重开）', onClick: () => finishOnboard() }, '跳过 ✕'),
              ),
              h(
                'div',
                { className: 'wb-modalBody wb-charmBody', key: 'onboardBody' },

                h(
                  'div',
                  { className: 'wb-stepBar', key: 'stepBar', role: 'tablist', 'aria-label': '新手引导页签' },
                  ...ONBOARD_STEPS.map((step, index) =>
                    h(
                      'span',
                      {
                        className: `wb-stepChip${index === onboardStepSafe ? ' on' : ''}${index < onboardStepSafe ? ' done' : ''}`,
                        key: step.key,
                        role: 'tab',
                        'aria-selected': index === onboardStepSafe,
                        title: `跳到「${step.title}」`,
                        onClick: () => setOnboardStep(index),
                      },
                      `${index < onboardStepSafe ? '✓' : `${index + 1}`} ${step.emoji ?? ''} ${step.title}`.trim(),
                    ),
                  ),
                ),
                h(
                  'div',
                  { className: 'wb-charmBubble', key: 'bubble' },
                  h('p', { className: 'wb-onboardLead', key: 'lead' }, onboardCurrent.lead),
                ),
                h(
                  'ul',
                  { className: 'wb-onboardList wb-charmList', key: 'list' },
                  ...onboardCurrent.bullets.map((text, index) => h('li', { key: `b-${index}` }, text)),
                ),
              ),
              h(
                'div',
                { className: 'wb-modalFoot' },
                h(
                  'span',
                  { className: 'wb-meta wb-charmFootNote' },
                  onboardStepSafe === ONBOARD_STEPS.length - 1 ? '看完就可以开工啦 ✦' : '别怕点错；顶栏「引导」随时能重看',
                ),
                h('span', { style: { flex: 1 } }),
                onboardStepSafe > 0
                  ? h('button', { className: 'wb-btn', onClick: () => setOnboardStep(onboardStepSafe - 1) }, '上一步')
                  : null,
                onboardStepSafe < ONBOARD_STEPS.length - 1
                  ? h('button', { className: 'wb-btn primary', onClick: () => setOnboardStep(onboardStepSafe + 1) }, '下一步')
                  : h('button', { className: 'wb-btn primary', onClick: () => finishOnboard() }, '开始使用'),
              ),
            ),
          )

      const toggleSplashLang = () => setSplashLang((value) => (value === 'zh' ? 'en' : 'zh'))
      const splashScreen = !showSplash
        ? null
        : h(
            'div',
            { className: 'wb-splash', key: 'splash' },
            h('span', { className: 'wb-splashOrb o1', key: 'o1', 'aria-hidden': 'true' }),
            h('span', { className: 'wb-splashOrb o2', key: 'o2', 'aria-hidden': 'true' }),
            h('span', { className: 'wb-splashOrb o3', key: 'o3', 'aria-hidden': 'true' }),
            h(
              'div',
              { className: 'wb-splashBody' },
              splashLang === 'en'
                ? h(
                    'div',
                    { className: 'wb-splashEnPage', key: 'en' },
                    h('p', { key: 'en1' }, 'Your inspiration will sprout, intertwine, and fill me.'),
                    h('p', { key: 'en2' }, 'Will I also be your canvas?'),
                  )
                : h(
                    'div',
                    { className: 'wb-poem', key: 'zh' },
                    h('span', { className: 'wb-l1', key: 'l1' }, '你的灵感也会'),
                    h('span', { className: 'wb-l2', key: 'l2' }, '萌发'),
                    h('span', { className: 'wb-l3', key: 'l3' }, '交织'),
                    h('span', { className: 'wb-l4', key: 'l4' }, '填满我'),
                    h('span', { className: 'wb-l5', key: 'l5' }, '那我也会是你的画布么？'),
                  ),
              h(
                'button',
                { className: 'wb-splashGo', key: 'go', onClick: () => finishSplash() },
                splashLang === 'en' ? 'Shall we begin —' : '让我们开始吧——',
              ),
            ),
            h(
              'div',
              { className: 'wb-splashFoot', key: 'foot' },
              h(
                'button',
                {
                  className: 'wb-splashBrand',
                  key: 'brand',
                  type: 'button',
                  title: '切换中英文 / Switch language',
                  onClick: toggleSplashLang,
                },
                '世界全书助手',
              ),
              h('span', { className: 'wb-splashVer', key: 'ver' }, hostVersion ? ` · v${hostVersion}` : ''),
            ),
          )

      const renderGroupChip = (group) => {
        const isDropTarget = dragOverGid === group.gid
        return h(
          'button',
          {
            className: 'wb-dockChip',
            key: `chip-${group.gid}`,
            type: 'button',
            title: `展开「${group.name}」（${group.entries.length} 份）；也可以把文件拖到这里直接归类`,
            style: isDropTarget ? { outline: '2px dashed currentColor', outlineOffset: '2px' } : undefined,
            onClick: () => setOpenGids((list) => [...list.filter((gid) => gid !== group.gid), group.gid]),
            onDragOver: (ev) => {
              if (!draggingId) return
              ev.preventDefault()
              if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
              if (dragOverGid !== group.gid) setDragOverGid(group.gid)
            },
            onDragLeave: () => {
              if (dragOverGid === group.gid) setDragOverGid(null)
            },
            onDrop: (ev) => {
              const id = ev.dataTransfer?.getData('text/wb-entry') || draggingId
              ev.preventDefault()
              setDragOverGid(null)
              setDraggingId(null)
              if (id) void doRegroup({ moves: [{ id, gid: group.gid }] })
            },
          },
          `组 ${group.gid} · ${group.name}（${group.entries.length}）`,
        )
      }

      const inventorySheet = !listOpen
        ? null
        : h(
            'div',
            { className: 'wb-sheet', key: 'invSheet', style: sheetTop > 0 ? { top: `${sheetTop}px` } : undefined },
            h(
              'div',
              { className: 'wb-sheetHead' },
              h('span', { className: 'wb-sheetTitle' }, '待确认清单'),

              h('span', { className: 'wb-meta', title: '勾 = 已确认来源；取消勾选一条已确认项 = 撤销它' }, `${invEntries.length} 项 · 已勾选 ${checkedSelectable}（取消勾选 = 撤销）`),
              h('span', { style: { flex: 1 } }),
              h('button', { className: 'wb-btn', disabled: busy !== null, title: '回到载入区', onClick: () => setInventoryOpen(false) }, '收起 ✕'),

            ),
            h(
              'div',
              { className: 'wb-sheetMain' },
              expandedInvGroups.length > 0
                ? expandedInvGroups.map((group) => renderGroupNode(group))
                : h(
                    'p',
                    { className: 'wb-hint', style: { margin: '10px 2px' } },
                    '还没有展开的组。点下面的胶囊展开一个 —— 展开的组占满上面这块，组之间可以直接互拖。',
                  ),
            ),
            h(
              'div',
              { className: 'wb-sheetDock' },
              h(
                'div',
                { className: 'wb-dockHead' },
                h('span', { className: 'wb-meta' }, `其余分组（${collapsedInvGroups.length}）`),
                h('span', { style: { flex: 1 } }),
                h('input', {
                  type: 'text',
                  value: newGroupName,
                  placeholder: '新组名…',
                  title: '建一个组，再把条目拖到它上面',
                  style: { flex: '0 1 150px', minWidth: '90px' },
                  disabled: busy !== null || regroupBusy !== null,
                  onChange: (ev) => setNewGroupName(ev.target.value),
                  onKeyDown: (ev) => {
                    if (ev.key === 'Enter' && newGroupName.trim()) void doRegroup({ createGroup: newGroupName })
                  },
                }),
                h(
                  'button',
                  {
                    className: 'wb-btn',
                    type: 'button',
                    disabled: !newGroupName.trim() || busy !== null || regroupBusy !== null,
                    onClick: () => void doRegroup({ createGroup: newGroupName }),
                  },
                  regroupBusy === 'create' ? '建组中…' : '＋ 新建组',
                ),
              ),
              collapsedInvGroups.length > 0
                ? h('div', { className: 'wb-dockChips' }, ...collapsedInvGroups.map((group) => renderGroupChip(group)))
                : h('p', { className: 'wb-hint' }, '所有组都展开了。'),
            ),
          )
