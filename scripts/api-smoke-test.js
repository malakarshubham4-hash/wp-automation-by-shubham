const { spawn } = require('child_process');
const assert = require('assert');
const os = require('os');
const path = require('path');

const PORT = 34567;
const API_KEY = 'test-key';
let logs = '';
const child = spawn(process.execPath, ['src/server.js'], {
  env: {
    ...process.env,
    PORT: String(PORT),
    API_KEY,
    SKIP_WA_START: '1',
    DATA_DIR: path.join(os.tmpdir(), 'bot-maharaj-smoke-' + Date.now())
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
child.stdout.on('data', d => { logs += d.toString(); });
child.stderr.on('data', d => { logs += d.toString(); });

const base = `http://127.0.0.1:${PORT}`;
const headers = { 'content-type': 'application/json', 'x-api-key': API_KEY };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(base + '/health'); if (r.ok) return; } catch (_) {}
    if (child.exitCode !== null) throw new Error('server exited early: ' + logs);
    await wait(250);
  }
  throw new Error('server did not start: ' + logs);
}
async function json(path, opts = {}) {
  const r = await fetch(base + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
  const body = await r.json();
  assert(r.ok, `${path} failed: ${JSON.stringify(body)}`);
  return body;
}

(async () => {
  try {
    await waitForServer();
    assert((await fetch(base + '/docs.html')).ok, 'docs failed');
    await json('/api/status');
    const presets = await json('/api/presets');
    assert(presets.presets.length >= 7, 'missing presets');
    await json('/api/presets/apply', { method: 'POST', body: JSON.stringify({ preset: 'restaurant' }) });
    await json('/api/contacts', { method: 'POST', body: JSON.stringify({ phone: '919999999999', name: 'Test Lead', tags: ['lead'], status: 'new' }) });
    await json('/api/contacts');
    await json('/api/analytics');
    await json('/api/templates', { method: 'POST', body: JSON.stringify({ name: 'Smoke', text: 'Hi {{name}}' }) });
    await json('/api/tasks', { method: 'POST', body: JSON.stringify({ title: 'Call lead', phone: '919999999999' }) });
    await json('/api/followups', { method: 'POST', body: JSON.stringify({ phone: '919999999999', nextFollowUpAt: '2026-05-18 11:00' }) });
    await json('/api/integrations', { method: 'PUT', body: JSON.stringify({ zapierWebhook: '' }) });
    console.log('API smoke test OK');
  } finally { child.kill('SIGTERM'); }
})().catch(err => { child.kill('SIGTERM'); console.error(err); process.exit(1); });
