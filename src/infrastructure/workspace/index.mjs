// 2.2.1 WP-02：infrastructure/workspace 公共入口（组注册表 / v2 组操作）。
import { REGISTRY_FILE, DEFAULT_GROUP_GID, registryFileOf, emptyRegistry, readRegistry, writeRegistry, ensureRegistry, registryList, registryGet, registryByDir, addGroupToRegistry, renameGroupInRegistry, archiveGroupInRegistry, promoteGroupInRegistry, removeGroupFromRegistry } from './groups-registry.mjs'
import { baseOf, listGroupRowsV2, groupOptionsV2, createGroupV2, promoteGroupV2, renameGroupV2, archiveGroupV2, groupCountsV2 } from './groups-v2.mjs'

export { REGISTRY_FILE, DEFAULT_GROUP_GID, registryFileOf, emptyRegistry, readRegistry, writeRegistry, ensureRegistry, registryList, registryGet, registryByDir, addGroupToRegistry, renameGroupInRegistry, archiveGroupInRegistry, promoteGroupInRegistry, removeGroupFromRegistry, baseOf, listGroupRowsV2, groupOptionsV2, createGroupV2, promoteGroupV2, renameGroupV2, archiveGroupV2, groupCountsV2 }
