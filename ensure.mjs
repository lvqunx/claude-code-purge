#!/usr/bin/env node
// Make sure the claude-purge proxy is running. Used by launcher.mjs and
// directly (`node ensure.mjs`) for a one-shot start.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));

export function readConfig() {
  try {
    let text = fs.readFileSync(path.join(BASE_DIR, 'config.json'), 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export function health(port, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise((resolve) => {
    const req = http.get(
      { host, port, path: '/__claude_purge/health', timeout: timeoutMs },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 && JSON.parse(data).service === 'claude-purge');
          } catch {
            resolve(false);
          }
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
  });
}

export async function ensureProxy({ quiet = false } = {}) {
  const cfg = readConfig();
  const host = cfg.host || '127.0.0.1';
  const port = Number(cfg.port) || 8797;
  if (await health(port, host)) return { ok: true, started: false, port };

  try {
    const child = spawn(process.execPath, [path.join(BASE_DIR, 'server.mjs')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd: BASE_DIR,
    });
    child.unref();
  } catch (err) {
    if (!quiet) console.error('[claude-purge] failed to spawn proxy: ' + err.message);
  }

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (await health(port, host)) return { ok: true, started: true, port };
  }
  if (!quiet) {
    console.error(`[claude-purge] proxy did not become healthy on ${host}:${port}`);
  }
  return { ok: false, started: false, port };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await ensureProxy();
  console.log(
    r.ok
      ? `[claude-purge] proxy ${r.started ? 'started' : 'already running'} on 127.0.0.1:${r.port}`
      : `[claude-purge] proxy unavailable on 127.0.0.1:${r.port}`,
  );
  process.exit(r.ok ? 0 : 1);
}
