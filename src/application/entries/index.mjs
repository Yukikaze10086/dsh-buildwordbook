// 2.2.1 WP-02~14：application/entries 公共入口（由模块聚合；跨上下文只从这里导入）。
import { appendText, sliceLines } from './append.mjs'
import { buildBrief } from './brief.mjs'
import { evolutionTimeline, entityIndex, revisionHistory, revisionDetail, exportEvolutionMarkdown } from './evolution.mjs'
import { validateName, safeSegment, fileNameOf, entryKeyOf, newSid, ensureCategoryCode, ensureFileCode, displayId, parseDisplayId, contentHash, safeDumpName } from './identity.mjs'
import { assertInside } from '../../domain/entries/index.mjs'
import { listCatalog } from './list.mjs'
import { readEntry } from './read.mjs'
import { listDocFiles, indexFile, prepareForRead, findEntryByFileScan, scanDrift, reconcile } from './reconcile.mjs'
import { deleteEntry, restoreEntry } from './remove.mjs'
import { resolveOrThrow, toCandidate } from './resolve.mjs'
import { searchEntries, escalationFor, resetEscalation } from './search.mjs'
import { workspaceStatus, enhancementPagesOf } from './status.mjs'
import { validateWorldbook, qualityLayersOf } from './validate.mjs'
import { MAX_APPEND_CHARS, commitEntry, commitWriteSet, moveEntry, moveEntries, removeAliases, mergeEntries, recoverChangeJournals } from './write.mjs'

export { entityIndex, qualityLayersOf, recoverChangeJournals, appendText, sliceLines, buildBrief, evolutionTimeline, revisionHistory, revisionDetail, exportEvolutionMarkdown, validateName, safeSegment, fileNameOf, entryKeyOf, assertInside, newSid, ensureCategoryCode, ensureFileCode, displayId, parseDisplayId, contentHash, safeDumpName, listCatalog, readEntry, listDocFiles, indexFile, prepareForRead, findEntryByFileScan, scanDrift, reconcile, deleteEntry, restoreEntry, resolveOrThrow, toCandidate, searchEntries, escalationFor, resetEscalation, workspaceStatus, enhancementPagesOf, validateWorldbook, MAX_APPEND_CHARS, commitEntry, commitWriteSet, moveEntry, moveEntries, removeAliases, mergeEntries }
