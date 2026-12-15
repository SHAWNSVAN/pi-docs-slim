import type { BuildSystemPromptOptions, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// Resident-surface trimming, merged from the standalone lean-tools extension:
// optional/admin tools stay out of the active tool list (their schemas are
// per-request cost), web-only skills stay out of Godot projects, and the
// skill list itself is rendered compactly instead of Pi's verbose XML.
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

// --- Skill list compression -------------------------------------------------
// Format adapted from pi-cache-optimizer (jiangge, MIT): keep every skill's
// name and full description, drop the XML envelope and repeated paths.
// Skills following <root>/<name>/SKILL.md are grouped by root with the path
// rule stated once; anything else keeps its explicit file path. Unlike
// upstream, this writes the structured `skills` section directly (Pi lets a
// custom section override the generated one in place) instead of matching
// and replacing text in the rendered prompt, so a Pi format change can only
// skew the length comparison below, never corrupt the prompt.

type Skill = NonNullable<BuildSystemPromptOptions["skills"]>[number];
type SkillFileReadTool = "read" | "bash" | "indirect";

// Below this many visible skills the verbose block is small enough that
// compression is not worth the format change.
const SKILL_COMPRESSION_MIN_COUNT = 4;

function skillFileReadTool(options: BuildSystemPromptOptions): SkillFileReadTool | undefined {
  const selected = options.selectedTools ?? ["read", "bash", "edit", "write"];
  const hidden = options.hiddenTools ?? [];
  const declared = selected.filter((name) => !hidden.includes(name));
  const readers = ["read", "bash"] as const;
  // A hidden reader is still reachable through another tool, so skills stay
  // but the hint names no tool (same rule Pi's own prompt builder uses).
  return readers.find((tool) => declared.includes(tool))
    ?? (readers.some((tool) => selected.includes(tool)) ? "indirect" : undefined);
}

function skillPreamble(readTool: SkillFileReadTool): string[] {
  return [
    "The following skills provide specialized instructions for specific tasks.",
    readTool === "read"
      ? "Use the read tool to load a skill's file when the task matches its description."
      : readTool === "bash"
        ? "Use bash to load a skill's file when the task matches its description."
        : "Load a skill's file when the task matches its description.",
    "Resolve relative paths against the skill's directory (parent of SKILL.md). Use absolute paths in tool calls.",
  ];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Pi's verbose rendering, reproduced only to decide whether compressing actually shortens the list. */
export function formatSkillsVerbose(skills: Skill[], readTool: SkillFileReadTool): string {
  const lines = [...skillPreamble(readTool), "", "<available_skills>"];
  for (const skill of skills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push(`    <location>${escapeXml(skill.filePath)}</location>`);
    lines.push("  </skill>");
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

export function formatSkillsCompressed(skills: Skill[], readTool: SkillFileReadTool): string {
  const byRoot = new Map<string, Array<{ name: string; description: string }>>();
  const explicit: Array<{ name: string; description: string; filePath: string }> = [];
  for (const skill of skills) {
    const description = skill.description.replace(/\s+/g, " ").trim();
    const skillDir = dirname(skill.filePath);
    const conventional = !skill.filePath.includes("\\")
      && basename(skill.filePath) === "SKILL.md"
      && basename(skillDir) === skill.name;
    if (!conventional) {
      explicit.push({ name: skill.name, description, filePath: skill.filePath });
      continue;
    }
    const root = dirname(skillDir);
    const list = byRoot.get(root) ?? [];
    list.push({ name: skill.name, description });
    byRoot.set(root, list);
  }

  const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const lines = skillPreamble(readTool);
  for (const [root, entries] of [...byRoot.entries()].sort(([a], [b]) => compare(a, b))) {
    lines.push("", `## Skills in ${root}/`, `Each skill file is at ${root}/<name>/SKILL.md`, "");
    for (const entry of entries.sort((a, b) => compare(a.name, b.name))) {
      lines.push(`- ${entry.name}: ${entry.description}`);
    }
  }
  if (explicit.length > 0) {
    lines.push("", "## Skills with explicit file paths", "");
    for (const entry of explicit.sort((a, b) => compare(a.filePath, b.filePath))) {
      lines.push(`- ${entry.name} (file: ${entry.filePath}): ${entry.description}`);
    }
  }
  return lines.join("\n");
}

/**
 * Replace Pi's generated skills section with the compressed rendering.
 * Returns whether the section was written; every guard leaves the prompt
 * exactly as Pi built it.
 */
export function compressSkillList(options: BuildSystemPromptOptions, modelApi?: string): boolean {
  // Upstream measured GPT (Codex transport) taking longer tool trajectories
  // with the compressed list, for higher total task cost; keep native XML there.
  if (modelApi === "openai-codex-responses") return false;
  // A forced prompt bypasses sections entirely.
  if (options.forceSystemPrompt !== undefined) return false;
  // A parent-rendered prompt (pi-subagents customPrompt) may already carry a
  // skill list; adding a second one would cost more than it saves.
  if (options.customPrompt?.includes("<available_skills>")) return false;
  const sections = options.sections;
  if (!sections || typeof sections !== "object") return false;
  // Someone else already owns the skills section; do not clobber it.
  if ("skills" in sections) return false;
  const visible = (options.skills ?? []).filter((skill) => !skill.disableModelInvocation);
  if (visible.length < SKILL_COMPRESSION_MIN_COUNT) return false;
  // Without a reader Pi renders no skill list; writing the section would add one.
  const readTool = skillFileReadTool(options);
  if (!readTool) return false;
  const compressed = formatSkillsCompressed(visible, readTool);
  if (compressed.length >= formatSkillsVerbose(visible, readTool).length) return false;
  sections.skills = compressed;
  return true;
}

// --- Wide-output guard ------------------------------------------------------
// context-mode replaces any tool result over 4,096 bytes with a stub plus a
// ctx_search pointer (fixed threshold, no config). A wide sed/cat therefore
// costs a round trip: the model sees a stub, then re-reads narrower. Block
// the wide forms up front and teach the narrow ones; ctx_execute is exempt
// (only what it prints returns, capped at 16,384) and is the escape hatch
// for genuinely large output. Zero resident cost: a tool_call hook only.
const WIDE_LINE_LIMIT = 80;
const WIDE_REASON =
  "输出大概率超过 4,096 字节，会被 context-mode 切成 stub 白跑一轮。" +
  "改用 read 带 offset/limit 分段读（先 grep -n 定位），或 ctx_execute 只打印需要的结论。";

export function wideOutputReason(command: unknown): string | null {
  if (typeof command !== "string") return null;
  // Redirected or piped into a reducer: output does not land in context whole.
  if (/>/.test(command.replace(/>=|<=/g, "")) || /\|\s*(head|wc|grep\s+-c|tail)\b/.test(command)) return null;
  // Range forms first, on the whole command (awk ranges contain &&).
  const sed = command.match(/\bsed\b[^'"]*['"](\d+)\s*,\s*(\d+)\s*p['"]/);
  if (sed && Number(sed[2]) - Number(sed[1]) + 1 > WIDE_LINE_LIMIT) return WIDE_REASON;
  const awk = command.match(/NR\s*>=\s*(\d+)\s*&&\s*NR\s*<=\s*(\d+)/);
  if (awk && Number(awk[2]) - Number(awk[1]) + 1 > WIDE_LINE_LIMIT) return WIDE_REASON;
  for (const segment of command.split(/&&|;|\|\|/)) {
    const cmd = segment.trim();
    // head/tail with a large line count
    const headTail = cmd.match(/\b(?:head|tail)\b(?:\s+-n\s*|\s+-)(\d+)\b/);
    if (headTail && Number(headTail[1]) > WIDE_LINE_LIMIT) return WIDE_REASON;
    // bare cat of a file (size unknown, usually whole-file dumps)
    if (/^cat\s+(?!-)[^|]+$/.test(cmd)) return WIDE_REASON;
  }
  return null;
}

export default function leanTools(pi: ExtensionAPI) {
  const explicitTools = process.argv.some(
    (arg) => arg === "--tools" || arg.startsWith("--tools="),
  );
  let initialized = false;
  pi.on("tool_call", (event) => {
    if (event.toolName !== "bash") return;
    const reason = wideOutputReason(event.input?.command);
    if (reason) return { block: true, reason };
  });
  pi.on("before_agent_start", (event, ctx) => {
    const options = event.systemPromptOptions;
    if (isGodotProject(ctx.cwd)) {
      options.skills = options.skills.filter(
        (skill) => !godotIrrelevantSkills.has(skill.name),
      );
    }
    compressSkillList(options, ctx.model?.api);
    if (initialized || explicitTools) return;
    pi.setActiveTools(pi.getActiveTools().filter((name) => !optionalTools.has(name)));
    initialized = true;
  });
}
