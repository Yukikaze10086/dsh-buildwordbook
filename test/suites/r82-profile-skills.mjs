// r82：增强页 profile 专属 skills（TRPG 规则书/模组、游戏、小说）。
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeBundledSkillProvider } from '../../src/infrastructure/host/index.mjs'
import { profileSkillFor } from '../../src/application/pages/index.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export const suite = {
  name: 'r82/增强页 profile skills（TRPG 规则书 · TRPG 模组 · 游戏 · 小说）',
  layer: 'core',
  kind: 'new',
  batch: 'R82',
  async run(t) {
    const provider = makeBundledSkillProvider({ skillRoot: path.join(ROOT, 'skills'), providerName: 'r82-test' })
    const { candidates } = await provider.list()
    for (const name of ['trpg-rulebook-editing', 'trpg-module-editing', 'game-setting-editing', 'novel-character-editing']) {
      const candidate = candidates.find((item) => item.name === name)
      t.ok(Boolean(candidate), `发现 skill ${name}`)
      const skill = candidate ? await provider.get(candidate) : null
      t.ok(Boolean(skill?.content), `可读取 ${name} 正文`)
      t.includes(skill?.content ?? '', '硬边界', `${name} 写明边界`)
    }
    const cross = candidates.find((item) => item.name === 'enhancement-page-cross-audit')
    t.ok(Boolean(cross), '发现 enhancement-page-cross-audit skill')
    const crossSkill = cross ? await provider.get(cross) : null
    t.includes(crossSkill?.content ?? '', 'wb_opt_page_audit', '跨页审计 skill 接入 optimizer 审计工具')
    t.includes(crossSkill?.content ?? '', '不写 page/canon', '跨页审计 skill 明确只发现不写 canon')
    t.eq(profileSkillFor('trpg_module'), 'trpg-module-editing', 'trpg_module → skill')
    t.eq(profileSkillFor('trpg_rulebook'), 'trpg-rulebook-editing', 'trpg_rulebook → skill')
    t.eq(profileSkillFor('game_setting'), 'game-setting-editing', 'game_setting → skill')
    t.eq(profileSkillFor('novel_setting'), 'novel-character-editing', 'novel_setting → skill')
    t.eq(profileSkillFor('unknown'), null, '未知 profile 无 skill')
  },
}
