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
// This catches accidental wide forms, not a determined bypass (python -c
// printing a file still works); the block reason is the teaching.
const WIDE_LINE_LIMIT = 80;
const WIDE_REASON =
  "输出大概率超过 4,096 字节，会被 context-mode 切成 stub 白跑一轮。" +
  "改用 read 带 offset/limit 分段读（先 grep -n 定位），或 ctx_execute 只打印需要的结论。";

// Split on &&, ||, ; and newlines outside quotes, so awk ranges and quoted
// text stay intact. Heredoc bodies are data, not commands: drop them.
function splitSegments(command: string): string[] {
  let cmd = command;
  const heredoc = /(?<!<)<<-?(?!<)\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?(?=[\s;|&)]|$)/;
  let m: RegExpMatchArray | null;
  while ((m = cmd.match(heredoc))) {
    const start = cmd.indexOf("\n", m.index);
    if (start === -1) break;
    const end = new RegExp(`^\\s*${m[1]}\\s*$`, "m").exec(cmd.slice(start + 1));
    if (!end) break;
    cmd = cmd.slice(0, start) + cmd.slice(start + 1 + end.index + end[0].length);
  }
  const segments = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      cur += ch;
      if (ch === quote && cmd[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === ";" || ch === "\n") { segments.push(cur); cur = ""; continue; }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      segments.push(cur); cur = ""; i++; continue;
    }
    cur += ch;
  }
  segments.push(cur);
  return segments;
}

// >file / >>file / &>file send stdout to a file; 2>file, 2>&1, >&2 do not.
function stdoutRedirected(segment: string): boolean {
  const s = segment
    .replace(/>=|<=/g, "")
    .replace(/\d+>{1,2}\s*&?\d*/g, "")
    .replace(/>&\d+/g, "");
  const m = s.match(/(?:^|[^0-9&])>>?\s*([^\s|;&]+)/) || s.match(/&>>?\s*([^\s|;&]+)/);
  const target = m?.[1] ?? "";
  if (!target || target.startsWith("(")) return false;
  return !/^\/dev\/(stdout|stderr|tty)$/.test(target.replace(/^['"]|['"]$/g, ""));
}

// head/tail output size: true = wide, false = narrow, null = not head/tail.
function headTailWide(stage: string): boolean | null {
  if (!/^(?:head|tail)\b/.test(stage)) return null;
  const bytes = stage.match(/(?:--bytes[= ]|\s-c\s*)([+-]?\d+)/);
  if (bytes) return bytes[1].startsWith("+") || Number(bytes[1]) > 4096;
  const lines = stage.match(/(?:--lines[= ]|\s-n\s*|\s-)([+-]?\d+)\b/);
  if (!lines) return false; // default 10 lines
  if (lines[1].startsWith("+") || lines[1].startsWith("-")) return true; // to-EOF / all-but-last
  return Number(lines[1]) > WIDE_LINE_LIMIT;
}

function stripPrefix(stage: string): string {
  return stage.trim().replace(/^(?:(?:then|do|else|command|builtin|exec|time|sudo|!)\s+|[\w]+=\S+\s+)+/, "");
}

function stageWide(stage: string): boolean {
  const cmd = stripPrefix(stage);
  // rtk (user extension, runs before packages) rewrites cat/head into
  // `rtk read <file> [--head-lines N]`; bare rtk read is a whole-file dump.
  const rtkRead = cmd.match(/^rtk\s+read\b(.*)$/);
  if (rtkRead) {
    const headLines = (rtkRead[1] ?? "").match(/--head-lines[= ](\d+)/);
    return headLines ? Number(headLines[1]) > WIDE_LINE_LIMIT : true;
  }
  const ht = headTailWide(cmd);
  if (ht !== null) return ht;
  // cat-like whole-file dumps (flags or -- do not make them narrow)
  const catLike = cmd.match(/^(?:cat|nl|tac|less|more|bat)\b(.*)$/);
  if (catLike) {
    const args = (catLike[1] ?? "").replace(/<<-?\s*\S+/g, "").split(/\s+/).filter(Boolean);
    let afterDashDash = false;
    for (const a of args) {
      if (a === "--") { afterDashDash = true; continue; }
      if (afterDashDash || (a !== "-" && !a.startsWith("-"))) return true;
    }
    return false;
  }
  if (/^sed\b/.test(cmd)) {
    const range = cmd.match(/['"]?(\d+)\s*,\s*(\d+|\$)\s*(?:p|!d)\b/);
    if (range) return range[2] === "$" || Number(range[2]) - Number(range[1]) + 1 > WIDE_LINE_LIMIT;
    // No -n and no -i: prints the whole transformed file.
    if (!/\s-[a-zA-Z]*n/.test(cmd) && !/\s-[a-zA-Z]*i/.test(cmd) && !/--in-place/.test(cmd)) {
      const tokens = cmd.split(/\s+/).filter(Boolean);
      return tokens.length > 2; // sed + script + file
    }
    return false;
  }
  if (/^awk\b/.test(cmd)) {
    const range = cmd.match(/(?:NR|FNR)\s*>=?\s*(\d+)\s*&&\s*(?:NR|FNR)\s*<=?\s*(\d+)/);
    if (range) return Number(range[2]) - Number(range[1]) + 1 > WIDE_LINE_LIMIT;
    // Unconditional print over a file is a column-wise cat.
    if (/['"]\s*\{[^}]*\bprint\b/.test(cmd) && !/\b(?:NR|FNR|END)\b/.test(cmd)) {
      const tokens = cmd.split(/\s+/).filter(Boolean);
      return tokens.length > 2;
    }
    return false;
  }
  return false;
}

export function wideOutputReason(command: unknown): string | null {
  if (typeof command !== "string") return null;
  for (const segment of splitSegments(command)) {
    if (!segment.trim() || stdoutRedirected(segment)) continue;
    const stages = segment.split("|").map((s) => s.trim()).filter(Boolean);
    if (stages.length === 0) continue;
    // Scan from the end: the last width limiter (head/tail, sed/awk range,
    // wc, grep -c) decides the output size; a filter (grep pattern) before
    // any limiter means the upstream width does not reach context.
    let decided: boolean | null = null;
    for (let i = stages.length - 1; i >= 0 && decided === null; i--) {
      const stage = stripPrefix(stages[i] ?? "");
      const ht = headTailWide(stage);
      if (ht !== null) { decided = ht; break; }
      if (/^(?:wc|grep\s+(?:-[a-zA-Z]*c|--count))\b/.test(stage)) { decided = false; break; }
      if (/^grep\b/.test(stage)) { decided = false; break; }
      const range = stage.match(/^(?:sed|awk)\b[^|]*?(?:['"]?(\d+)\s*,\s*(\d+|\$)\s*(?:p|!d)\b|(?:NR|FNR)\s*>=?\s*(\d+)\s*&&\s*(?:NR|FNR)\s*<=?\s*(\d+))/);
      if (range) {
        const end = range[2] ?? range[4];
        const start = range[1] ?? range[3];
        decided = end === "$" || Number(end) - Number(start) + 1 > WIDE_LINE_LIMIT;
        break;
      }
      if (!/^(?:sed|awk|tr|sort|uniq|cat|tac|nl|rev|cut|rtk)\b/.test(stage)) break;
    }
    if (decided === null) decided = stageWide(stages[0] ?? "");
    if (decided) return WIDE_REASON;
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
