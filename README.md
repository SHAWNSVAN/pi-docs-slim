# pi-docs-slim

Resident-surface trimming for Pi: docs guidance, optional tools, and
project-irrelevant skills stay out of every request.

Upstream chain: [robzolkos/pi-slim](https://github.com/robzolkos/pi-slim) →
[kunkun9527/pi-docs-slim](https://github.com/kunkun9527/pi-docs-slim) → this
fork. Full behavior docs live upstream; this README only covers the fork.

## Install

```bash
pi install git:github.com/SHAWNSVAN/pi-docs-slim
```

Requires Pi `>=0.87.1`. Remove upstream `pi-slim` / `@ssk_dev/pi-docs-slim`
first if installed — both register `/pi`.

## Personal changes vs kunkun9527/pi-docs-slim

- Merged the standalone lean-tools extension (`extensions/lean-tools.ts`):
  optional/admin tools (`mcp`, context-mode `ctx_batch/index/stats/doctor/
  upgrade/purge`) are removed from the active tool list at session start, so
  their schemas are not per-request cost. An explicit `--tools` flag wins.
- In Godot projects (detected by `project.godot`, no hardcoded paths),
  web-only skills (`modern-web-guidance`, `chrome-extensions`) are filtered
  out of the system prompt.
- The skill list is rendered compactly (format adapted from
  [pi-cache-optimizer](https://github.com/jiangge/pi-cache-optimizer), MIT):
  names and full descriptions stay, the XML envelope and repeated paths go.
  Skills under `<root>/<name>/SKILL.md` are grouped by root; other paths are
  listed explicitly. Written through Pi's structured `skills` section, and
  skipped when it would not shorten the list, on the Codex transport, for
  forced prompts, or when the prompt already carries a skill list.
- Wide-output guard: bash commands likely to exceed context-mode's fixed
  4,096-byte tool-result cut (wide `sed`/`awk` ranges, bare `cat`, large
  `head`/`tail`) are blocked with a pointer to read offset/limit or
  ctx_execute, instead of costing a stub-and-re-read round trip.
- Slimmed docs; everything else is upstream's — see the upstream README.

## License

MIT. Original pi-slim © Rob Zolkos; lean fork © kunkun9527; skill-list
format adapted from pi-cache-optimizer © jiangge.
