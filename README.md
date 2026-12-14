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
- Slimmed docs; everything else is upstream's — see the upstream README.

## License

MIT. Original pi-slim © Rob Zolkos; lean fork © kunkun9527.
