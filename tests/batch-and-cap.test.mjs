import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const entry = resolve(here, '../extensions/lean-tools.ts');

// Same loader fallback as skill-compression.test.mjs.
async function loadEntry() {
  try {
    return await import(pathToFileURL(entry));
  } catch {
    const npmEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_(?:prefix|global_prefix|local_prefix)$/i.test(key)));
    const root = process.env.PI_CODING_AGENT_DIR || join(execFileSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['root', '-g'],
      { encoding: 'utf8', env: npmEnv },
    ).trim(), '@earendil-works/pi-coding-agent');
    const jitiPath = join(root, 'node_modules/jiti/lib/jiti.mjs');
    if (!existsSync(jitiPath)) throw new Error('jiti not found');
    const { createJiti } = await import(pathToFileURL(jitiPath));
    return createJiti(import.meta.url, { moduleCache: false }).import(entry);
  }
}

const { BATCH_GUIDANCE, injectBatchGuidance, capWideResult } = await loadEntry();
const bytes = (s) => new TextEncoder().encode(s).length;
const lines = (n, prefix = 'line') =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i + 1} ${'x'.repeat(40)}`).join('\n');

test('batch guidance injected once, guards respected', () => {
  const options = { sections: {}, selectedTools: ['read', 'bash', 'edit', 'write'] };
  assert.equal(injectBatchGuidance(options), true);
  assert.equal(options.sections.tool_batching, BATCH_GUIDANCE);
  assert.match(BATCH_GUIDANCE, /只读 bash/);
  assert.match(BATCH_GUIDANCE, /codegraph_explore/);
  assert.match(BATCH_GUIDANCE, /edit/);
  assert.equal(injectBatchGuidance(options), false); // no clobber / no duplicate
  assert.equal(injectBatchGuidance({ sections: {}, forceSystemPrompt: 'x' }), false);
  assert.equal(injectBatchGuidance({ selectedTools: ['read'] }), false); // no sections
  assert.equal(injectBatchGuidance({ sections: {}, selectedTools: ['edit'] }), false);
});

test('small results and other tools pass through', () => {
  assert.equal(capWideResult('read', lines(10)), null);
  assert.equal(capWideResult('bash', lines(500)), null);
  assert.equal(capWideResult('ctx_search', lines(500)), null);
});

test('wide read capped under context-mode cut with line numbers and hint', () => {
  const out = capWideResult('read', lines(300), 101);
  assert.ok(out !== null);
  assert.ok(bytes(out) <= 3800, `capped to ${bytes(out)} bytes`);
  assert.match(out, /300 行/);
  assert.match(out, /^101\|line 1 /m); // startLine offset applied
  assert.match(out, /省略 \d+ 行/);
  assert.match(out, /read offset=\d+ limit=80/);
  assert.match(out, /400\|line 300 /); // tail keeps last line, numbered
  // retained lines byte-exact after prefix
  assert.match(out, /^102\|line 2 x{40}$/m);
});

test('ctx_execute favors tail, no read hint', () => {
  const text = lines(299) + '\nFINAL CONCLUSION';
  const out = capWideResult('ctx_execute', text);
  assert.ok(out !== null);
  assert.ok(bytes(out) <= 3800);
  assert.match(out, /FINAL CONCLUSION/);
  assert.doesNotMatch(out, /read offset=/);
});

test('single huge line and CJK text stay under byte cap', () => {
  const huge = capWideResult('read', 'x'.repeat(20000));
  assert.ok(huge !== null && bytes(huge) <= 3800);
  const cjk = capWideResult('read', Array.from({ length: 200 }, (_, i) => `第${i + 1}行中文内容测试`).join('\n'));
  assert.ok(cjk !== null && bytes(cjk) <= 3800, `cjk capped to ${bytes(cjk ?? '')} bytes`);
});
