# 外部数据语义与 Caveats

- **目录与占用**：`classroomUseStatus/jasInfo` 在 `xqh`/`jxlh` 为空时返回全校目录但占用不完整，禁止据此推算空闲。
- **采集时间 vs 检查时间**：内容未变化的刷新保留旧快照与 `capturedAt`。`data/dataset/coverage.json` 的 `lastCapture` / `firstCapture` 是包内内容采集时间区间；本轮完整检查时间以 `data/semester/manifest.json` 的 `startedAt` / `finishedAt` 为准。`dist/` 不分发 `data/semester/`。
- **校区别名**：原始快照使用 `泰达`，面向用户展示与筛选统一归并为 `泰达中院`（另含 `泰达西院`、`河西`）。
- **第 9 节与候选范围**：第 9 节为非教学空档，但掩码第 9 位仍参与占用/未知校验。推荐候选仅限 `candidateEligible !== false` 且 `resourceKind` 为 `classroom` 或 `unspecified`；未知状态不得判为空闲。
- **考试时间片**：教务将考试拆为 `>13` 的时间片代码，课间未映射代码保守并入相邻节次；代码 `13` 仅在同日存在相邻 `14` 时按时间片处理。具体实现与单测以 `semester-model.mjs` 为准。
- **使用边界**：排课快照可能滞后于临时调课、考试或借用；无已记录占用不保证门已开或允许自习。
