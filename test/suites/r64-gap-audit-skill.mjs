// r64：阶段 2/3 缺口必要性与设定演变审计 skill + 优化专家工具接入。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeBundledSkillProvider } from '../../src/infrastructure/host/index.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')

export const suite = {
  name: 'r64/缺口必要性与设定演变审计 skill（阶段 2/3）',
  layer: 'panel',
  kind: 'new',
  batch: 'R64',
  async run(t) {
    const skillRoot = path.join(ROOT, 'skills')
    const provider = makeBundledSkillProvider({ skillRoot, providerName: 'r64-test' })
    const listed = await provider.list()
    const candidate = (listed.candidates ?? []).find((item) => item.name === 'setting-gap-necessity-audit')
    t.ok(Boolean(candidate), '技能发现器能发现 setting-gap-necessity-audit')
    t.ok(Boolean(candidate?.description), 'skill frontmatter 有 description')
    t.ok(Boolean(candidate?.whenToUse), 'skill frontmatter 有 whenToUse')
    const skill = await provider.get(candidate)
    t.ok(Boolean(skill), '可读取 skill 正文')
    const content = skill?.content ?? ''
    t.includes(content, '只读审计', 'skill 明确只读')
    t.includes(content, '只发现，不补完', 'skill 明确只发现不补完')
    t.ok(content.includes('deletionTest') && content.includes('axiomaticTraceability') && content.includes('narrativeNecessity') && content.includes('substitutability'), 'skill 包含四层检验字段')
    t.ok(content.includes('intentionalBlankPossible') && content.includes('readerInferencePossible') && content.includes('ruleConflictPossible') && content.includes('curatorOmissionPossible'), 'skill 包含四类反误判')
    t.ok(content.includes('required-gap') && content.includes('optional-gap') && content.includes('intentional-gap-suspected') && content.includes('uncertain'), 'skill 使用四态保守结论')
    t.ok(content.includes('finding') && content.includes('suggestion') && content.includes('user_decision_required'), 'skill 分离发现/建议/用户裁决')
    t.includes(content, 'setting-evolution-audit', 'skill 预留设定演变审计边界')
    t.ok(content.includes('YAML') && content.includes('evidenceRefs'), 'skill 给出 YAML 输出契约与证据引用')
    t.ok(content.includes('no_findings_reason'), '允许明确无发现')
    t.includes(content, 'wb_opt_gap', '缺口 skill 使用阶段 2 结构化工具')

    const evolutionCandidate = (listed.candidates ?? []).find((item) => item.name === 'setting-evolution-audit')
    t.ok(Boolean(evolutionCandidate), '技能发现器能发现 setting-evolution-audit')
    const evolutionSkill = await provider.get(evolutionCandidate)
    const evolutionContent = evolutionSkill?.content ?? ''
    t.includes(evolutionContent, '基线必须明确', '演变 skill 要求明确基线')
    t.ok(evolutionContent.includes('evolution-observed') && evolutionContent.includes('impact-risk') && evolutionContent.includes('uncertain'), '演变 skill 使用保守结论状态')
    t.ok(evolutionContent.includes('wb_opt_evolution') && evolutionContent.includes('不回滚'), '演变 skill 限定只读、不自动回滚并接入台账')

    const optimizer = fs.readFileSync(path.join(ROOT, 'presets', 'optimizer.mjs'), 'utf8')
    t.includes(optimizer, 'setting-gap-necessity-audit', '优化专家提示词接入缺口审计 skill')
    t.includes(optimizer, 'setting-evolution-audit', '优化专家提示词接入演变审计 skill')
    t.includes(optimizer, '可选专项审计', '缺口审计明确为可选专项')
    t.ok(optimizer.includes('不自动补完') || optimizer.includes('不直接补完'), '优化专家提示词保持不补完边界')
    t.includes(optimizer, 'wb_opt_gap', '优化专家提示词使用阶段 2 缺口工具')
    t.includes(optimizer, 'wb_opt_evolution', '优化专家提示词使用阶段 3 演变工具')
    t.eq((fs.readFileSync(path.join(ROOT, 'src', 'kernel', 'contracts', 'capabilities.mjs'), 'utf8').match(/tool:\s*'wb_/g) ?? []).length, 20, '阶段 2/3 不改变全局 20 工具清单')
  },
}
