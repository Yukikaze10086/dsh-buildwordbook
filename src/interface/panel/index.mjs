// 2.2.1 WP-02~14：interface/panel 公共入口（由模块聚合；跨上下文只从这里导入）。
import { coreActionOf, productFilesOf, productsOf, worldbookOf, mindmapTreeOf, groupProductsOf, REAL_PHASES, phaseOf, statusShape, docsTreeShape, docShape, exportShape, validateShape, featuresShape, shapeAction, legacyGetPayload, versionOf, actionCatalog, PANEL_ACTIONS, PIPELINE_ALIASES } from './actions.mjs'
import { FEATURE_ORDER, READONLY, decodeSessionDirName, fail, handlePanelRequest, openStoreCached, relPath, relativeToWorkspace } from './panel.mjs'

export { coreActionOf, productFilesOf, productsOf, worldbookOf, mindmapTreeOf, groupProductsOf, REAL_PHASES, phaseOf, statusShape, docsTreeShape, docShape, exportShape, validateShape, featuresShape, shapeAction, legacyGetPayload, versionOf, actionCatalog, PANEL_ACTIONS, PIPELINE_ALIASES, FEATURE_ORDER, READONLY, decodeSessionDirName, fail, handlePanelRequest, openStoreCached, relPath, relativeToWorkspace }
