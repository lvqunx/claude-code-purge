#!/usr/bin/env node
// claude-purge launcher: ensures the proxy is up, points Claude Code at it via
// --settings (merged with any user --settings), then execs the real claude.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureProxy, readConfig } from './ensure.mjs';

const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const cfg = readConfig();
const claudeExe = cfg.claudeExe;

if (!claudeExe || !fs.existsSync(claudeExe)) {
  console.error('[claude-purge] claude.exe not found: ' + (claudeExe || '(unset in config.json)'));
  process.exit(1);
}

const userArgs = process.argv.slice(2);
const childArgs = userArgs.slice();
let tempSettings = '';

function baseUrlFor(port) {
  return `http://127.0.0.1:${port}`;
}

function parseUserSettings(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  try {
    if (s.startsWith('{')) return JSON.parse(s);
    if (fs.existsSync(s)) return JSON.parse(fs.readFileSync(s, 'utf8'));
  } catch {}
  return null;
}

async function main() {
  let proxyOk = false;
  try {
    proxyOk = (await ensureProxy({ quiet: true })).ok;
  } catch {}

  if (proxyOk) {
    const port = Number(cfg.port) || 8797;
    const overridePath = path.join(BASE_DIR, 'claude-settings.json');
    try {
      fs.writeFileSync(
        overridePath,
        JSON.stringify({ env: { ANTHROPIC_BASE_URL: baseUrlFor(port) } }, null, 2) + '\n',
      );
    } catch {}

    const idx = childArgs.indexOf('--settings');
    const eqIdx = childArgs.findIndex((a) => a.startsWith('--settings='));
    let raw = null;
    let userIdx = -1;
    let isEq = false;
    if (idx >= 0 && idx + 1 < childArgs.length) {
      raw = childArgs[idx + 1];
      userIdx = idx;
    } else if (eqIdx >= 0) {
      raw = childArgs[eqIdx].slice('--settings='.length);
      userIdx = eqIdx;
      isEq = true;
    }

    if (userIdx >= 0) {
      const parsed = parseUserSettings(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsed.env = { ...(parsed.env || {}), ANTHROPIC_BASE_URL: baseUrlFor(port) };
        tempSettings = path.join(os.tmpdir(), `claude-purge-settings-${process.pid}.json`);
        fs.writeFileSync(tempSettings, JSON.stringify(parsed, null, 2));
        if (isEq) {
          childArgs[userIdx] = `--settings=${tempSettings}`;
        } else {
          childArgs.splice(userIdx, 2, '--settings', tempSettings);
        }
      } else {
        // Unparseable user --settings: append ours last so it wins if the CLI takes the last value.
        childArgs.push('--settings', overridePath);
      }
    } else {
      childArgs.unshift('--settings', overridePath);
    }
  } else {
    console.error(
      '[claude-purge] proxy unavailable — launching Claude Code without purge for this run.',
    );
  }

  const r = spawnSync(claudeExe, childArgs, { stdio: 'inherit', env: process.env });

  if (tempSettings) {
    try {
      fs.unlinkSync(tempSettings);
    } catch {}
  }
  if (r.error) {
    console.error('[claude-purge] failed to launch claude: ' + r.error.message);
    process.exit(1);
  }
  process.exit(r.status == null ? 1 : r.status);
}

main();
