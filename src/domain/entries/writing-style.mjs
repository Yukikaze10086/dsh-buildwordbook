// 具体书写规则（2026-12-24）。
//
// 现有短文档校验管结构/引用/来源，不检查中文标点与具体遣词。本模块先冻结一个
// **可机器判定**的字面规则集：
//   · errors：控制字符/emoji/重复标点/HTML 标签等明显破坏文本的写法；
//   · warnings：中文正文中的半角标点、第一/第二人称、自我说明等风格信号。
//
// 这是“禁用清单”的 v1 基础；专家 finalize 先把它作为审计结果/警告展示，不立即
// 阻断旧数据。等用户确认最终清单后，再把对应项升为硬门，避免未确认的风格规则误杀。

export const WRITING_STYLE_VERSION = 1

const FIELD_RE = /^(简介|详情|用户原文|AI 补充|未收录)\s*[：:]/
const HEADING_RE = /^#{1,6}\s+/
const QUOTE_RE = /^\s*>/
const SOURCE_LINE_RE = /^(?:https?:\/\/\S+|[^：\s]+(?:[\\/][^：\s]+)*(?:\.(?:txt|md|markdown|html|htm|docx|doc|jsonl|zstd|zip))?\s*#\s*\d+)/i

const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200D\uFEFF]/u
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u
const REPEATED_PUNCT_RE = /[!?！？]{2,}|\.{2,}|。{2,}|～{2,}|~{2,}/
const HTML_TAG_RE = /<\/?[A-Za-z][^>]*>/
const HALF_WIDTH_NEAR_CJK_RE = /[\u4e00-\u9fff][,.;:?!()]|[,.;:?!()][\u4e00-\u9fff]/
const FIRST_SECOND_PERSON_RE = /(^|[^\p{L}\p{N}])(我们|我|你们|你)(?=$|[^\p{L}\p{N}])/u
const META_RE = /(本设定集|本设定|本条目|笔者|如上所述)/

function lineOf(text, offset) {
  return String(text).slice(0, offset).split(/\r?\n/).length
}

function excerpt(text) {
  const s = String(text ?? '').trim()
  return s.length > 80 ? `${s.slice(0, 80)}…` : s
}

/**
 * 只检查“中国自然语言正文”行：
 * 跳过标题、字段名行、用户原文区、来源定位行和 blockquote 引文。
 * 返回逐条 { code, severity, line, message, excerpt }。
 */
export function writingStyleIssues(markdown = '') {
  const text = String(markdown ?? '')
  const lines = text.split(/\r?\n/)
  const issues = []
  let field = ''
  const push = (severity, code, index, message, raw) => {
    issues.push({ severity, code, line: index + 1, message, excerpt: excerpt(raw) })
  }
  let inFence = false
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (/^```/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    if (HEADING_RE.test(trimmed)) {
      field = ''
      continue
    }
    const fieldMatch = FIELD_RE.exec(trimmed)
    if (fieldMatch) {
      field = fieldMatch[1]
      // 字段名行只检查字段值部分（如果值和标签同一行）。
      const rest = trimmed.slice(fieldMatch[0].length)
      if (!rest.trim()) continue
      if (field === '用户原文') continue
      const value = rest
      if (CONTROL_RE.test(value)) push('error', 'CONTROL_CHAR', i, '正文包含控制字符/零宽字符', raw)
      if (EMOJI_RE.test(value)) push('error', 'EMOJI', i, '正文包含 emoji/颜文字字符', raw)
      if (REPEATED_PUNCT_RE.test(value)) push('error', 'REPEATED_PUNCT', i, '正文包含重复/装饰性标点', raw)
      if (HTML_TAG_RE.test(value)) push('error', 'HTML_TAG', i, '正文包含 HTML 标签', raw)
      if (HALF_WIDTH_NEAR_CJK_RE.test(value)) push('warning', 'HALF_WIDTH_PUNCT', i, '中文正文中混用半角标点', raw)
      if (FIRST_SECOND_PERSON_RE.test(value)) push('warning', 'FIRST_SECOND_PERSON', i, '正文出现第一/第二人称', raw)
      if (META_RE.test(value)) push('warning', 'META_WORD', i, '正文出现自我说明/套话', raw)
      continue
    }
    if (!trimmed) continue
    if (field === '用户原文' || QUOTE_RE.test(raw) || SOURCE_LINE_RE.test(trimmed)) continue
    // 未知字段的普通行也按正文检查（兼容旧草稿/无字段片段）。
    if (CONTROL_RE.test(raw)) push('error', 'CONTROL_CHAR', i, '正文包含控制字符/零宽字符', raw)
    if (EMOJI_RE.test(raw)) push('error', 'EMOJI', i, '正文包含 emoji/颜文字字符', raw)
    if (REPEATED_PUNCT_RE.test(raw)) push('error', 'REPEATED_PUNCT', i, '正文包含重复/装饰性标点', raw)
    if (HTML_TAG_RE.test(raw)) push('error', 'HTML_TAG', i, '正文包含 HTML 标签', raw)
    if (HALF_WIDTH_NEAR_CJK_RE.test(raw)) push('warning', 'HALF_WIDTH_PUNCT', i, '中文正文中混用半角标点', raw)
    if (FIRST_SECOND_PERSON_RE.test(raw)) push('warning', 'FIRST_SECOND_PERSON', i, '正文出现第一/第二人称', raw)
    if (META_RE.test(raw)) push('warning', 'META_WORD', i, '正文出现自我说明/套话', raw)
  }
  return issues
}

export function auditWritingStyle(markdown = '') {
  const issues = writingStyleIssues(markdown)
  return {
    version: WRITING_STYLE_VERSION,
    errors: issues.filter((x) => x.severity === 'error'),
    warnings: issues.filter((x) => x.severity === 'warning'),
  }
}
