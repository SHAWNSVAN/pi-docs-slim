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
  blocked("awk 'FNR>=1 && FNR<=300' ui/main.gd");
  blocked('sed -n 1,500p ui/main.gd'); // unquoted range
  blocked("sed -n '100,$p' ui/main.gd"); // to EOF
  blocked("sed '1,500!d' ui/main.gd");
  allowed("sed -n '240,300p' ui/main.gd");
  allowed("sed -n '1,80p' ui/main.gd");
  blocked("sed -n '1,81p' ui/main.gd");
  allowed("sed -n 's/foo/bar/p' ui/main.gd");
  allowed('sed -i "s/foo/bar/" ui/main.gd');
  blocked("sed 's/foo/bar/' ui/main.gd"); // whole transformed file
  blocked("awk '{print}' ui/main.gd");
  allowed("awk '/error/ {print}' log.txt");
  allowed("awk 'END {print NR}' ui/main.gd");
});

test('bare cat blocked; stderr redirect does not exempt', () => {
  blocked('cat ui/main.gd');
  blocked('cd cyber-yaoi-love && cat project.godot');
  blocked('cd cyber-yaoi-love\ncat ui/main.gd');
  blocked('cat ui/main.gd 2>/dev/null');
  blocked("sed -n '1,500p' ui/main.gd 2>&1");
  blocked('cat ui/main.gd >&2');
  blocked('cat -n ui/main.gd');
  blocked('cat -- ui/main.gd');
  blocked('nl ui/main.gd');
  allowed('cat a.gd b.gd > /tmp/out.txt');
  allowed('cat ui/main.gd > /tmp/out.txt 2>&1');
  allowed('cat <<EOF\nhello\nEOF');
  allowed("cat > /tmp/f.txt <<'EOF'\ncat ui/main.gd\nEOF\necho done");
});

test('pipeline: last limiter or filter decides', () => {
  allowed('cat ui/main.gd | head -50');
  allowed('cat ui/main.gd | wc -l');
  allowed('cat ui/main.gd | grep -n "func "');
  allowed("sed -n '1,500p' ui/main.gd | grep -n pickup");
  allowed("cat ui/main.gd | sed -n '1,10p'");
  blocked('cat ui/main.gd | head -500'); // reducer itself wide
  blocked("sed -n '1,500p' ui/main.gd | tail -n 400");
  blocked("cat ui/main.gd | sed 's/foo/bar/'");
  blocked('cat ui/main.gd | sort');
  blocked('cat a.gd | wc -l; cat b.gd'); // exemption is per segment
});

test('large head/tail blocked, small allowed', () => {
  blocked('head -n 500 ui/main.gd');
  blocked('tail -200 log.txt');
  blocked('head --lines=500 ui/main.gd');
  blocked('head -c 20000 ui/main.gd');
  blocked('tail -n +1 log.txt');
  blocked('head -n -5 ui/main.gd');
  allowed('head -n 50 ui/main.gd');
  allowed('tail -20 log.txt');
  allowed('head -c 2000 ui/main.gd');
});

test('ordinary commands untouched', () => {
  allowed('grep -rn "battle_attack" . --include=*.gd');
  allowed('git diff --stat');
  allowed('git log --oneline -5');
  allowed('echo "a; cat ui/main.gd"');
  allowed(undefined);
  allowed(42);
});

test('rtk-rewritten reads are judged like cat/head', () => {
  blocked('rtk read ui/main.gd');
  blocked('rtk read ui/main.gd --head-lines 500');
  allowed('rtk read ui/main.gd --head-lines 20');
  allowed('rtk git status');
  allowed('rtk grep battle_attack ui/main.gd');
});
