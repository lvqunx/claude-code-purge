import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function loadEnv() {
  const settings = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, ''));
  const env = settings.env || {};
  const base = String(env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const token = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || '';
  const model = String(env.ANTHROPIC_MODEL || 'deepseek-v4.1-flash').replace(/\[.*\]$/, '');
  return { base, token, model };
}

export async function ask(systemBlocks, userText, opts = {}) {
  const { base, token, model } = loadEnv();
  const body = {
    model,
    max_tokens: opts.maxTokens || 1024,
    system: systemBlocks,
    messages: [{ role: 'user', content: userText }],
    stream: false,
  };
  if (opts.thinking) body.thinking = opts.thinking;
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
    'authorization': 'Bearer ' + token,
    'user-agent': 'claude-cli/2.1.332 (external, sdk-cli)',
    'x-claude-code-session-id': opts.sessionId || '11111111-1111-4111-8111-111111111111',
    'anthropic-beta': 'claude-code-20250219,context-1m-2025-08-07,interleaved-thinking-2025-05-14,context-management-2025-06-27,mid-conversation-tool-changes-2026-07-01,thinking-token-count-2026-05-13,advanced-tool-use-2025-11-20,effort-2025-11-24',
    'anthropic-dangerous-direct-browser-access': 'true',
    'x-app': 'cli',
  };
  if (opts.beta) headers['anthropic-beta'] = opts.beta;
  const res = await fetch(base + '/v1/messages?beta=true', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) return { ok: false, status: res.status, raw: text.slice(0, 800) };
  const blocks = (json.content || []).map(b => b.type === 'thinking' ? { type: 'thinking', text: (b.thinking || '').slice(0, 1500) } : b.type === 'text' ? { type: 'text', text: b.text.slice(0, 1500) } : { type: b.type });
  return { ok: true, status: res.status, stop_reason: json.stop_reason, blocks, usage: json.usage };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await ask([{ type: 'text', text: 'You are a helpful assistant.' }], 'Say only OK');
  console.log(JSON.stringify(r, null, 2));
}
