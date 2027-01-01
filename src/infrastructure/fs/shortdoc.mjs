// 2.2.1：条目文档解析/校验逻辑已下沉到 domain/entries/shortdoc.mjs；本文件保留导出兼容基础设施旧引用。
import {
  SEPARATOR, CATEGORIES, CATEGORY_IDS, LEGACY_CATEGORY_NAMES, categoryById, migrateCategoryId,
  normalizeCategoryId, FIELD_RE, MAX_CHILDREN, MAX_SUB_DEPTH, parseFileName, parseLocator,
  looksLikeLocator, parseBody, buildRoleResolver, validateShortdoc, scanShortdocs, renderScanReport,
} from '../../domain/entries/index.mjs'

export {
  SEPARATOR, CATEGORIES, CATEGORY_IDS, LEGACY_CATEGORY_NAMES, categoryById, migrateCategoryId,
  normalizeCategoryId as normalizeCategory, FIELD_RE, MAX_CHILDREN, MAX_SUB_DEPTH, parseFileName, parseLocator,
  looksLikeLocator, parseBody, buildRoleResolver, validateShortdoc, scanShortdocs, renderScanReport,
}
