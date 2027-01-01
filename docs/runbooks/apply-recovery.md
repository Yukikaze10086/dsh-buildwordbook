# apply 批次中断恢复 Runbook（D4）

本插件**不宣称 apply 是自动强事务**。每个 apply 批次在第一次写盘前，把整批计划写入：

`<插件数据目录>/apply-journal/<batchId>.json`

计划包含每个目标的 `before` / `after` / `stage`（以及 before/after 哈希）。正常成功/回滚后 journal 标记为 `applied` / `rolled_back`；进程中断或回滚失败会留下 `running` / `rollback_failed` / `recovery_failed`，下一次 `wb_status` 或面板 `status` 的 `applyRecovery` 会列出，并给出 `APPLY_RECOVERY_PENDING` 告警。

## 第一步：停下并确认

1. 暂停会写设定的工具/面板操作；不要重复点 apply，也不要手动删除 journal 或 `plugin-db` 里的批次记录。
2. `wb_status` 查看 `data.applyRecovery`（面板 `status` 也返回 `applyRecovery`）。
3. 记下 `batchId` 与 `source`：
   - `source: journal` / `recoveryAvailable: true`：有持久写入计划，可按下面步骤人工恢复。
   - `source: db` / `recoveryAvailable: false`：只有旧批次记录、没有 journal（例如更早版本遗留或 journal 丢失），**不能自动恢复**；请人工对照 `apply_batches` / `apply_results`、apply journal / `apply_batches` / `apply_results` 与 `设定/` 文本核对，不要宣称已恢复。

## 第二步：列出待恢复批次

```powershell
node scripts/recover-apply.mjs --dataDir <插件数据目录> --workspace <工作区>
```

## 第三步：dry-run 对账

```powershell
node scripts/recover-apply.mjs --dataDir <插件数据目录> --workspace <工作区> --batch <batchId>
```

输出每个目标当前状态相对 `before` / `after` 是 `before` / `after` / `other` / `missing`。dry-run 不改任何文件。

## 第四步：人工恢复（确认后才执行）

```powershell
node scripts/recover-apply.mjs --dataDir <插件数据目录> --workspace <工作区> --batch <batchId> --apply
```

- 恢复会把 journal 中的目标文件按**逆序**恢复到 `before`（原本不存在的归档会删除）。
- 恢复成功：journal 标记 `rolled_back`，返回逐目标 `restored_before` 与恢复后的状态；
- 恢复失败：journal 标记 `recovery_failed`，返回 `failed[]`，**不会谎报成功**；保留现场，先备份 `<数据目录>/apply-journal/` 与工作区，再人工比对。
- 如果批次包含基座 `entry` 目标（条目 txt 文件），恢复只还原条目文本文件；请在之后运行 `wb_status` / 一次读操作触发索引对账，并执行 `wb_validate{scope:"chapter"}` 确认 DB/台账与正文一致；必要时从备份恢复 `设定.db`。

## 第五步：恢复后复核

1. 再跑一次 dry-run，确认目标全部 `before`；
2. `wb_status` 的 `applyRecovery` 不再包含该批次；
3. `wb_validate{scope:"chapter"}` 无新增结构错误；核对 apply journal 与 `设定/` 文件；
4. 把 `batchId`、journal、恢复回执和剩余人工核对项写入交接/故障记录。

## 边界

- 这是**人工恢复工具 + runbook**，不是自动强事务；跨多个文件/条目的断电恢复仍需要人确认现场。
- 没有 journal 的历史批次只能人工核对，不提供“一键恢复”。
