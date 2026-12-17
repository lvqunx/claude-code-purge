#!/usr/bin/env node
// Uninstall claude-code-purge: restore npm shims, remove per-user autostart,
// stop the proxy. Pass --all to also delete this directory.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(BASE_DIR, 'manifest.json');
const MARKER = 'claude-purge launcher';

let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
} catch {}

// Stop proxy (only if the pid file points at a live process).
try {
  const pid = Number(fs.readFileSync(path.join(BASE_DIR, 'server.pid'), 'utf8'));
  if (pid) {
    process.kill(pid);
    console.log('[claude-purge] stopped proxy pid', pid);
  }
} catch {}

// Restore shims (only when the shim is still ours).
for (const s of manifest?.shims || []) {
  try {
    if (!fs.existsSync(s.target)) continue;
    const cur = fs.readFileSync(s.target, 'utf8');
    if (!cur.includes(MARKER)) {
      console.log('[claude-purge] shim changed by something else, left as is:', s.target);
      continue;
    }
    if (s.backup && fs.existsSync(s.backup)) {
      fs.copyFileSync(s.backup, s.target);
      console.log('[claude-purge] restored', s.target);
    }
  } catch (err) {
    console.error('[claude-purge] restore failed for', s.target, err.message);
  }
}

if (process.platform === 'win32') {
  try {
    execFileSync(
      'reg.exe',
      [
        'delete',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
        '/v',
        manifest?.runValueName || 'ClaudeCodePurge',
        '/f',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
    console.log('[claude-purge] autostart removed');
  } catch {}
}

try {
  const cliCmd = manifest?.cliCmd;
  if (cliCmd && fs.existsSync(cliCmd) && fs.readFileSync(cliCmd, 'utf8').includes('claude-code-purge')) {
    fs.unlinkSync(cliCmd);
    console.log('[claude-purge] removed command', cliCmd);
  }
} catch {}

for (const name of ['start-hidden.vbs', 'manifest.json', 'server.pid']) {
  try {
    fs.unlinkSync(path.join(BASE_DIR, name));
  } catch {}
}

if (process.argv.includes('--all')) {
  fs.rmSync(BASE_DIR, { recursive: true, force: true });
  console.log('[claude-purge] install dir removed');
} else {
  console.log('[claude-purge] uninstalled (files kept; use --all to remove them)');
}
