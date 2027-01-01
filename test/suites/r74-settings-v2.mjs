// r74：设置 v2（版本迁移、旧开关退场、专家契约锁定、能力默认值）。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_PANEL_SETTINGS,
  PANEL_SETTINGS_VERSION,
  loadPanelSettings,
  savePanelSettings,
  setSettingsStore,
} from '../../src/application/workflows/index.mjs'
import { FEATURE_ORDER, readFeatures } from '../../src/infrastructure/fs/index.mjs'
import { effectiveRunSettings } from '../../src/application/workflows/index.mjs'

export const suite = {
  name: 'r74/设置 v2（迁移 · 旧开关退场 · 专家契约锁定 · 能力默认）',
  layer: 'panel',
  kind: 'new',
  batch: 'R74',
  async run(t) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-settings-v2-'))
    const store = path.join(tmp, 'panel-settings.json')
    try {
      t.eq(PANEL_SETTINGS_VERSION, 2, '设置版本为 2')
      t.eq(DEFAULT_PANEL_SETTINGS.settingsVersion, 2, '默认对象带 version=2')
      t.eq(Object.prototype.hasOwnProperty.call(DEFAULT_PANEL_SETTINGS, 'unrestricted'), false, '默认设置不再含 unrestricted')
      t.eq(FEATURE_ORDER.includes('unrestricted'), false, 'FEATURE_ORDER 不再含 unrestricted')
      t.eq(FEATURE_ORDER.includes('validate'), true, 'validate 仍是能力开关')

      const featureFile = path.join(tmp, 'features.json')
      fs.writeFileSync(featureFile, JSON.stringify({ validate: false, graph: false }), 'utf8')
      t.eq(readFeatures(featureFile).features.validate, false, '显式 features.validate=false 仍可读取')
      fs.writeFileSync(featureFile, '{}', 'utf8')
      t.eq(readFeatures(featureFile).features.validate, true, 'validate 默认开启')

      setSettingsStore(store)
      // 旧 v1 文件：带 unrestricted / 旧 strictValidate。
      fs.writeFileSync(store, JSON.stringify({ strictValidate: true, unrestricted: true, twoPhase: false }), 'utf8')
      const migrated = loadPanelSettings(null).settings
      t.eq(migrated.settingsVersion, 2, '旧文件加载归一化为 v2')
      t.eq(migrated.strictValidate, true, '旧 strictValidate 保留为非专家默认')
      t.eq(migrated.twoPhase, false, '旧 twoPhase 保留为非专家默认')
      t.eq(migrated.unrestricted, undefined, '旧 unrestricted 被丢弃')

      const rejected = savePanelSettings(null, { unrestricted: true, strictValidate: false })
      t.includes(rejected.rejected, 'unrestricted', '保存旧 unrestricted 被拒绝')
      t.eq(rejected.settings.unrestricted, undefined, '保存结果没有 unrestricted')
      t.eq(rejected.settings.settingsVersion, 2, '保存后仍为 v2')
      t.eq(JSON.parse(fs.readFileSync(store, 'utf8')).settingsVersion, 2, '磁盘写入 version=2')

      const expert = effectiveRunSettings({ twoPhase: false, strictValidate: false, citeEnabled: false, prompt: 'x' }, { experts: { curator: true, optimizer: false } })
      t.eq(expert.twoPhase, true, '专家任务锁定两段式')
      t.eq(expert.strictValidate, true, '专家任务锁定严格校验')
      t.eq(expert.citeEnabled, true, '专家任务锁定引用')
      t.eq(expert.prompt, 'x', '未锁定字段保留')
      const normal = effectiveRunSettings({ twoPhase: false, strictValidate: false, citeEnabled: false }, { experts: { curator: false, optimizer: false } })
      t.eq(normal.twoPhase, false, '普通任务仍可用旧默认')
      t.eq(normal.strictValidate, false, '普通任务 strictValidate 可关')
      t.eq(normal.citeEnabled, false, '普通任务 cite 可关')
      const optimizer = effectiveRunSettings({ twoPhase: false, strictValidate: false }, { experts: { curator: false, optimizer: true } })
      t.eq(optimizer.strictValidate, true, '仅优化专家任务也锁定严格校验')
      setSettingsStore(null)
    } finally {
      setSettingsStore(null)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  },
}
