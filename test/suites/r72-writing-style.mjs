// r72：具体书写规则 v1（标点/控制字符/emoji/人称/自我说明）与引文豁免。
import { auditWritingStyle, writingStyleIssues, WRITING_STYLE_VERSION } from '../../src/domain/entries/index.mjs'

export const suite = {
  name: 'r72/具体书写规则 v1（标点 · 控制字符 · 人称 · 引文豁免）',
  layer: 'core',
  kind: 'new',
  batch: 'R72',
  async run(t) {
    t.eq(WRITING_STYLE_VERSION, 1, '规则版本 1')
    const good = [
      '# 天幕',
      '简介：天幕是一层规则边界，只在该世界生效。',
      '详情：天幕在夜间开启，代价由使用者承担。',
      '用户原文：',
      '大肥鱼仓库/未分组/投递/稿.txt#1-2',
      '',
      '> 引文里可以有 emoji 😀 和 ... 以及我你，不检查。',
    ].join('\n')
    const goodAudit = auditWritingStyle(good)
    t.eq(goodAudit.errors.length, 0, '正常正文无硬错误')
    t.eq(goodAudit.warnings.length, 0, '正常正文无警告')

    const bad = [
      '# 条目',
      '简介：我！很强大！！',
      '详情：这里有😀、<b>标签</b>、... 和半角,逗号，还有本设定集。',
    ].join('\n')
    const badAudit = auditWritingStyle(bad)
    const errCodes = badAudit.errors.map((x) => x.code)
    t.includes(errCodes, 'REPEATED_PUNCT', '重复标点报错')
    t.includes(errCodes, 'EMOJI', 'emoji 报错')
    t.includes(errCodes, 'HTML_TAG', 'HTML 标签报错')
    const warnCodes = badAudit.warnings.map((x) => x.code)
    t.includes(warnCodes, 'HALF_WIDTH_PUNCT', '中文旁半角标点警告')
    t.includes(warnCodes, 'FIRST_SECOND_PERSON', '第一/第二人称警告')
    t.includes(warnCodes, 'META_WORD', '自我说明警告')

    const control = writingStyleIssues('简介：正常\u200B字')
    t.includes(control.map((x) => x.code), 'CONTROL_CHAR', '零宽字符报错')

    const sourceOnly = [
      '# 条目',
      '简介：正常。',
      '详情：正常。',
      '用户原文：',
      '路径/来源.txt#1-3',
      '> 引文... ！！ 😀 我你 本设定集',
    ].join('\n')
    const srcAudit = auditWritingStyle(sourceOnly)
    t.eq(srcAudit.errors.length, 0, '用户原文引用区不报硬错误')
    t.eq(srcAudit.warnings.length, 0, '用户原文引用区不报风格警告')
    t.eq(badAudit.errors[0].line >= 2, true, '错误带行号')
  },
}
