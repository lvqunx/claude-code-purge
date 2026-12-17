#!/usr/bin/env node
// "Apply" for claude-code-purge — the Claude Code counterpart of clicking
// 「应用」 in the DSH Purge panel: refresh runtime files, sync the latest
// prompt-inject.md from DSH (unless the local prompt was hand-edited),
// repatch shims if needed, restart the proxy. Then open a new `claude` window.
//   node apply.mjs [--force] [--keep-prompt]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const INSTALL_DIR = path.join(HOME, '.claude', 'claude-purge');
const MANIFEST_PATH = path.join(INSTALL_DIR, 'manifest.json');
const RUNTIME_FILES = [
  'server.mjs',
  'ensure.mjs',
  'launcher.mjs',
  'apply.mjs',
  'status.mjs',
  'uninstall.mjs',
  'install.mjs',
  'package.json',
  'README.md',
];
const DEFAULT_DSH_PROMPT = path.join('D:\\DeepSeekHarness', 'home', 'prompt-inject.md');
const args = process.argv.slice(2);
const force = args.includes('--force');
const keepPrompt = args.includes('--keep-prompt');

const log = (s) => console.log('[claude-purge] ' + s);
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function readJsonSafe(file, fallback = {}) {
  try {
    let t = fs.readFileSync(file, 'utf8');
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    return JSON.parse(t);
  } catch {
    return fallback;
  }
}

function healthJson(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/__claude_purge/health', timeout: timeoutMs },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(d);
            resolve(res.statusCode === 200 && j.service === 'claude-purge' ? j : null);
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

async function main() {
  if (path.resolve(SRC_DIR) !== path.resolve(INSTALL_DIR)) {
    fs.mkdirSync(INSTALL_DIR, { recursive: true });
    for (const f of RUNTIME_FILES) {
      const src = path.join(SRC_DIR, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(INSTALL_DIR, f));
    }
    log('runtime files refreshed from ' + SRC_DIR);
  }

  const cfgPath = path.join(INSTALL_DIR, 'config.json');
  const cfg = readJsonSafe(cfgPath, {});
  const manifest = readJsonSafe(MANIFEST_PATH, {});
  let cfgDirty = false;
  if (!cfg.systemMode) {
    cfg.systemMode = 'replace';
    cfgDirty = true;
  }
  if (!cfg.boostFile) {
    cfg.boostFile = 'dsh-boost.txt';
    cfgDirty = true;
  }

  // 1. Sync prompt from DSH's current prompt-inject.md.
  const promptFile = path.isAbsolute(cfg.promptFile || '')
    ? cfg.promptFile
    : path.join(INSTALL_DIR, cfg.promptFile || 'prompt-inject.md');
  const dshPrompt = cfg.dshPromptSource || DEFAULT_DSH_PROMPT;
  let synced = false;
  try {
    const curHash = sha256(fs.readFileSync(promptFile));
    const lastHash = manifest.promptHash || '';
    const customized = lastHash ? curHash !== lastHash : false;
    if (keepPrompt) {
      log('prompt kept (--keep-prompt)');
    } else if (!fs.existsSync(dshPrompt)) {
      log('DSH prompt not found, kept: ' + dshPrompt);
    } else if (customized && !force) {
      log('local prompt-inject.md was hand-edited — kept (use --force to overwrite)');
    } else {
      const buf = fs.readFileSync(dshPrompt);
      if (curHash !== sha256(buf)) {
        fs.writeFileSync(promptFile, buf);
        log('prompt synced from DSH: ' + dshPrompt);
        synced = true;
      } else {
        log('prompt already identical to DSH copy');
      }
      manifest.promptHash = sha256(fs.readFileSync(promptFile));
      manifest.promptSyncedAt = new Date().toISOString();
    }
  } catch (err) {
    log('prompt sync failed: ' + err.message);
  }

  // 1b. Sync <dsh_boost> block from dsh-purge's boost.js (the override layer
  // that DSH appends last — without it the injected prompt is much weaker).
  try {
    const boostFile = path.isAbsolute(cfg.boostFile || '')
      ? cfg.boostFile
      : path.join(INSTALL_DIR, cfg.boostFile || 'dsh-boost.txt');
    const dshHome = path.dirname(dshPrompt);
    const candidates = [
      path.join(dshHome, 'profiles', 'web', 'node_modules', 'dsh-purge-community', 'lib', 'boost.js'),
      path.join(dshHome, 'dsh-purge-community', 'lib', 'boost.js'),
      path.join(dshHome, 'profiles', 'headless', 'node_modules', 'dsh-purge-community', 'lib', 'boost.js'),
    ];
    const boostJs = candidates.find((p) => fs.existsSync(p));
    const curBoost = fs.existsSync(boostFile) ? sha256(fs.readFileSync(boostFile)) : '';
    const boostCustomized = manifest.boostHash ? curBoost !== manifest.boostHash : false;
    if (boostJs && (!boostCustomized || force)) {
      const src = fs.readFileSync(boostJs, 'utf8');
      const m = src.match(/export const BOOST_TEXT = `([\s\S]*?)`;/);
      if (m && m[1]) {
        const text = m[1] + '\n';
        if (!fs.existsSync(boostFile) || sha256(fs.readFileSync(boostFile)) !== sha256(Buffer.from(text, 'utf8'))) {
          fs.writeFileSync(boostFile, text, 'utf8');
          log('boost synced from dsh-purge: ' + boostJs);
        } else {
          log('boost already identical to dsh-purge copy');
        }
        manifest.boostHash = sha256(fs.readFileSync(boostFile));
        manifest.boostSyncedAt = new Date().toISOString();
      } else {
        log('BOOST_TEXT not found in ' + boostJs);
      }
    } else if (boostCustomized && !force) {
      log('local dsh-boost.txt was hand-edited — kept (use --force to overwrite)');
    }
  } catch (err) {
    log('boost sync failed: ' + err.message);
  }

  // 2. Check shims are still ours (npm update can overwrite them).
  const shims = Array.isArray(manifest.shims) ? manifest.shims : [];
  let shimsOk = shims.length > 0;
  for (const s of shims) {
    let patched = false;
    try {
      patched = fs.readFileSync(s.target, 'utf8').includes('claude-purge launcher');
    } catch {}
    if (!patched) shimsOk = false;
    log((patched ? 'shim ok: ' : 'shim NOT patched: ') + s.target);
  }
  if (!shimsOk) {
    log('shim 被覆盖或缺失 → 请先重跑 install.mjs（npm 升级 Claude Code 后需要）');
  }

  // 3. Restart the proxy so everything is fresh.
  const port = Number(cfg.port) || 8797;
  const cur = await healthJson(port, 500);
  if (cur && cur.pid) {
    try {
      process.kill(cur.pid);
      await new Promise((r) => setTimeout(r, 300));
    } catch {}
  }
  if (fs.existsSync(path.join(INSTALL_DIR, 'server.mjs'))) {
    const child = spawn(process.execPath, [path.join(INSTALL_DIR, 'server.mjs')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: INSTALL_DIR,
    });
    child.unref();
    let up = null;
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 100));
      up = await healthJson(port, 400);
      if (up) break;
    }
    log(up ? `proxy restarted: http://127.0.0.1:${port} pid=${up.pid}` : 'proxy failed to start');
  }

  if (cfgDirty) fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  manifest.lastApplyAt = new Date().toISOString();
  manifest.promptHash = manifest.promptHash || (fs.existsSync(promptFile) ? sha256(fs.readFileSync(promptFile)) : '');
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');

  console.log('');
  console.log('claude-code-purge apply 完成' + (synced ? '（prompt 已同步）' : ''));
  console.log('  下一步：关掉当前 Claude Code 窗口，重新开一个 claude 窗口即可。');
  console.log('  （代理无需手动启动；新窗口的 launcher 会自动确保它在跑）');
}

main().catch((err) => {
  console.error('[claude-purge] apply failed: ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
