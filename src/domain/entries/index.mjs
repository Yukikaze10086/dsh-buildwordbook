import { SEPARATOR, CATEGORIES, CATEGORY_IDS, LEGACY_CATEGORY_NAMES, categoryById, migrateCategoryId, normalizeCategory as sdNormalizeCategory, FIELD_RE, MAX_CHILDREN, MAX_SUB_DEPTH, parseFileName, parseLocator, looksLikeLocator, parseBody, buildRoleResolver, validateShortdoc, scanShortdocs, renderScanReport } from './shortdoc.mjs'
// 2.2.1 WP-02~14：domain/entries 公共入口（由模块聚合；跨上下文只从这里导入）。
import { normalizeCategory, validateEntriesDocument } from './model.mjs'
import { assertInside } from './path-safety.mjs'
import { outlineOf, sliceLines, replaceField, briefOf } from './outline.mjs'
import { reasonQuality, pushReasonWarning } from './reason.mjs'
import { WRITING_STYLE_VERSION, writingStyleIssues, auditWritingStyle } from './writing-style.mjs'

export { assertInside, normalizeCategory, validateEntriesDocument, outlineOf, sliceLines, replaceField, briefOf, reasonQuality, pushReasonWarning, WRITING_STYLE_VERSION, writingStyleIssues, auditWritingStyle }

export { SEPARATOR, CATEGORIES, CATEGORY_IDS, LEGACY_CATEGORY_NAMES, categoryById, migrateCategoryId, FIELD_RE, MAX_CHILDREN, MAX_SUB_DEPTH, parseFileName, parseLocator, looksLikeLocator, parseBody, buildRoleResolver, validateShortdoc, scanShortdocs, renderScanReport, sdNormalizeCategory as normalizeCategoryId }
