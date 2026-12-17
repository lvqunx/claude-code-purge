#!/usr/bin/env node
// Print claude-purge health, config and shim status.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));

function readJson(file, fallback = null) {
  try {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function getHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/__claude_purge/health', timeout: 800 },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            resolve(res.statusCode === 200 ? JSON.parse(d) : null);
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

const cfg = readJson(path.join(BASE_DIR, 'config.json'), {});
const port = Number(cfg.port) || 8797;
const h = await getHealth(port);
const manifest = readJson(path.join(BASE_DIR, 'manifest.json'), null);

console.log('claude-code-purge status');
console.log('  install dir :', BASE_DIR);
console.log('  proxy       :', h ? `UP  http://127.0.0.1:${port}  pid=${h.pid}` : `DOWN (port ${port})`);
if (h) {
  console.log('  upstream    :', h.upstream);
  console.log('  enabled     :', h.enabled);
  console.log('  prompt chars:', h.promptChars);
  console.log('  stats       :', JSON.stringify(h.stats));
}
console.log('  prompt file :', cfg.promptFile || 'prompt-inject.md');
console.log('  upstream cfg:', cfg.upstreamUrl || 'auto', '| fallback:', cfg.fallbackUpstream || '');

if (manifest?.shims?.length) {
  for (const s of manifest.shims) {
    let patched = false;
    try {
      patched = fs.readFileSync(s.target, 'utf8').includes('claude-purge launcher');
    } catch {}
    console.log(`  shim        : ${s.target} -> ${patched ? 'patched' : 'original/overwritten'}`);
  }
}
if (process.platform === 'win32') {
  try {
    const out = (await import('node:child_process')).execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ClaudeCodePurge'],
      { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const line = out.split(/\r?\n/).find((l) => l.includes('ClaudeCodePurge'));
    console.log('  autostart   :', line ? line.trim().replace(/\s+/g, ' ') : 'missing');
  } catch {
    console.log('  autostart   : missing');
  }
}
