# AGENTS.md

- 远程通过手机操作：回复中提到的文件与构建产物给出本机绝对路径；启动预览服务时监听 `0.0.0.0` 并附可访问的 `http://<WLAN-IP>:<端口>`。
- 教务接口 `jasInfo` 空校区/空楼栋查询返回的占用不完整，只用于目录，不能推算空闲。
- `coverage.lastCapture` 是原始快照中最晚一次**内容变化**的采集时间，不代表本轮检查时间（看 `data/semester/manifest.json` 的 `startedAt`/`finishedAt`）；网站按北京时间（`Asia/Shanghai`）显示。
- 原始 `rooms.json` 中 `泰达` 校区在前台统一显示为 `泰达中院`。
- 第 9 节是非教学空档但可查询，有记录占用时仍按占用显示。
- `site/bell-schedule.mjs` 是唯一作息来源；不要把钟点时间写入 `term.json` 或 `days/`。
- 无已记录占用不代表教室实际开放或允许自习，非学校官方服务。
- `npm run build:data` 会更新 `coverage.generatedAt`；仅改代码时不要夹带 `data/` 变更。
- 换学期时遇到 `Official term differs from requested range` 应停止发布，先归档旧数据再适配。
