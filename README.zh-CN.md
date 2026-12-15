# pi-docs-slim

Pi 常驻面裁剪：docs 指引、可选工具、与项目无关的 skill 都不进每次请求。

上游链：[robzolkos/pi-slim](https://github.com/robzolkos/pi-slim) →
[kunkun9527/pi-docs-slim](https://github.com/kunkun9527/pi-docs-slim) → 本 fork。
完整行为说明看上游；本 README 只写 fork 的改动。

## 安装

```bash
pi install git:github.com/SHAWNSVAN/pi-docs-slim
```

需要 Pi `>=0.87.1`。若装过上游 `pi-slim` / `@ssk_dev/pi-docs-slim` 先卸掉，
两者都注册 `/pi`。

## 相对 kunkun9527/pi-docs-slim 的个人修改

- 融入独立的 lean-tools 扩展（`extensions/lean-tools.ts`）：可选/管理类工具
  （`mcp`、context-mode 的 `ctx_batch/index/stats/doctor/upgrade/purge`）
  在会话开始时移出 active 工具列表，schema 不再是每请求成本。显式
  `--tools` 参数优先。
- Godot 项目（按 `project.godot` 检测，无硬编码路径）里滤掉 web 专属
  skill（`modern-web-guidance`、`chrome-extensions`）。
- skill 列表改为紧凑渲染（格式借鉴
  [pi-cache-optimizer](https://github.com/jiangge/pi-cache-optimizer)，MIT）：
  名字和完整描述保留，去掉 XML 包裹和重复路径。`<root>/<name>/SKILL.md`
  布局的按 root 分组，其余显式列路径。通过 Pi 的结构化 `skills` section
  写入；压不短、Codex transport、forced prompt、或 prompt 已带 skill 列表
  时跳过。
- 文档瘦身；其余都是上游的，看上游 README。

## License

MIT。原版 pi-slim © Rob Zolkos；lean fork © kunkun9527；skill 列表格式
借鉴 pi-cache-optimizer © jiangge。
