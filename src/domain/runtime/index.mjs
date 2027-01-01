// 2.2.1 WP-02/05：domain/runtime 公共入口。
import { setPluginRuntime, pluginDataDir, pluginRuntime, resetPluginRuntime } from './constants.mjs'
import { createRuntimeState } from './state.mjs'

export { setPluginRuntime, pluginDataDir, pluginRuntime, resetPluginRuntime, createRuntimeState }
