import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";

// Resident-surface trimming, merged from the standalone lean-tools extension:
// optional/admin tools stay out of the active tool list (their schemas are
// per-request cost), and web-only skills stay out of Godot projects.
const optionalTools = new Set([
  "mcp",
  "ctx_batch", "ctx_index", "ctx_stats", "ctx_doctor", "ctx_upgrade", "ctx_purge",
]);

const godotIrrelevantSkills = new Set(["modern-web-guidance", "chrome-extensions"]);

function isGodotProject(directory: string): boolean {
  for (let root = directory; root !== dirname(root); root = dirname(root)) {
    if (existsSync(join(root, "project.godot"))) return true;
    if (existsSync(join(root, ".git"))) break;
  }
  return false;
}

export default function leanTools(pi: ExtensionAPI) {
  const explicitTools = process.argv.some(
    (arg) => arg === "--tools" || arg.startsWith("--tools="),
  );
  let initialized = false;
  pi.on("before_agent_start", (event, ctx) => {
    if (isGodotProject(ctx.cwd)) {
      const options = event.systemPromptOptions;
      options.skills = options.skills.filter(
        (skill) => !godotIrrelevantSkills.has(skill.name),
      );
    }
    if (initialized || explicitTools) return;
    pi.setActiveTools(pi.getActiveTools().filter((name) => !optionalTools.has(name)));
    initialized = true;
  });
}
