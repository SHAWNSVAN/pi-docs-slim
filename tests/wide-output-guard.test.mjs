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

const { wideOutputReason } = await loadEntry();
const blocked = (cmd) => assert.notEqual(wideOutputReason(cmd), null, cmd);
const allowed = (cmd) => assert.equal(wideOutputReason(cmd), null, cmd);

test('wide sed/awk ranges blocked, narrow allowed', () => {
  blocked("sed -n '1,200p' ui/main.gd");
  blocked('sed -n "240,400p" game/session.gd');
  blocked("awk 'NR>=1 && NR<=300' ui/main.gd");
  allowed("sed -n '240,300p' ui/main.gd");
  allowed("sed -n '1,80p' ui/main.gd");
  blocked("sed -n '1,81p' ui/main.gd");
});

test('bare cat blocked; piped/redirected allowed', () => {
  blocked('cat ui/main.gd');
  blocked('cd cyber-yaoi-love && cat project.godot');
  allowed('cat ui/main.gd | head -50');
  allowed('cat a.gd b.gd > /tmp/out.txt');
  allowed('cat ui/main.gd | wc -l');
});

test('large head/tail blocked, small allowed', () => {
  blocked('head -n 500 ui/main.gd');
  blocked('tail -200 log.txt');
  allowed('head -n 50 ui/main.gd');
  allowed('tail -20 log.txt');
});

test('ordinary commands untouched', () => {
  allowed('grep -rn "battle_attack" . --include=*.gd');
  allowed('git diff --stat');
  allowed('git log --oneline -5');
  allowed(undefined);
  allowed(42);
});
