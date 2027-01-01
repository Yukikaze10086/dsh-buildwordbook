// r79：世界书提示词系统 → 设定集类型模板（任务书注入）。
import { BOOK_TEMPLATES, DEFAULT_PANEL_SETTINGS, composePrompt, promptLibrary } from '../../src/application/workflows/index.mjs'

export const suite = {
  name: 'r79/提示词系统·设定集类型模板（TRPG/游戏/小说注入）',
  layer: 'panel',
  kind: 'new',
  batch: 'R79',
  async run(t) {
    t.eq(DEFAULT_PANEL_SETTINGS.bookTemplate, 'general', '默认模板 general')
    t.eq(Object.keys(BOOK_TEMPLATES).length, 5, '内置五类模板')
    t.ok(BOOK_TEMPLATES.trpg_module.text.includes('增强页'), 'TRPG 模组模板指向增强页')
    t.ok(BOOK_TEMPLATES.game_setting.text.includes('游戏设定集'), '游戏模板存在')
    t.ok(BOOK_TEMPLATES.novel_setting.text.includes('人物'), '小说模板覆盖人物')
    const specificTexts = ['trpg_rulebook', 'trpg_module', 'game_setting', 'novel_setting'].map((key) => BOOK_TEMPLATES[key].text)
    t.eq(new Set(specificTexts).size, 4, '四个专项模板正文互不相同')
    t.ok(specificTexts.every((text) => text.split('\n').length >= 4), '每个专项模板都是多行、可区分的提示词')
    const lib = promptLibrary()
    t.eq(lib.templates.length, 5, 'promptLibrary 返回模板列表')
    t.eq(lib.tags.length, 4, 'promptLibrary 保留四个注入片段')
    const general = composePrompt({})
    t.eq(general.source, 'default', '无模板时默认提示词不变')
    const trpg = composePrompt({ bookTemplate: 'trpg_module' })
    t.includes(trpg.text, '增强页', 'TRPG 模板注入')
    t.eq(trpg.source, 'template', '来源标记 template')
    const combined = composePrompt({ prompt: '给跑团主持人用。', promptTags: ['detail'], bookTemplate: 'game_setting' })
    t.includes(combined.text, '游戏设定集', '模板 + 用户提示词 + 片段合并')
    t.includes(combined.text, '给跑团主持人用。', '用户提示词保留')
    t.eq(combined.source, 'user', '有用户文本时 source=user')
  },
}
