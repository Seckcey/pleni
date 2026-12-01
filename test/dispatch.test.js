import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cleanSettings } from '../src/config.js';
import { DISPATCH_TOOLS, buildWorkerBrief, createTaskDispatcher, listMailboxes } from '../src/dispatch.js';
import { createServer } from '../src/server.js';
import { createSignin } from '../src/signin.js';
import { createMailboxesSource } from '../src/sources/mailbox.js';
import { createStore } from '../src/store.js';

const TEST_KEY = 'test-key-0123456789abcdef_XYZ';
const SIGNIN_COST = { N: 2 ** 10, r: 8, p: 1 };
const PASSWORD = 'correct horse battery';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const FROM_LAPTOP = { host: 'box.example.ts.net', 'tailscale-user-login': 'ada@example.com' };
const TAILSCALE = { remote: { hosts: ['box.example.ts.net'], tailscaleUsers: ['ada@example.com'] } };
const WIFI = () => [{ address: '127.0.0.1', name: 'Wi-Fi' }];
const TASK_ID_RE = /^T-\d{8}-\d{2}-[a-z0-9-]+$/;

const keyCookie = (port, key = TEST_KEY) => `pleni-${port}=${key}`;

function tempDir(t, prefix = 'pleni-dispatch-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makePublicDir(t) {
  const root = tempDir(t, 'pleni-dispatch-pub-');
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>test</title>');
  return publicDir;
}

function makeMailbox(root, { tasks = true, queue = true } = {}) {
  fs.mkdirSync(root, { recursive: true });
  if (tasks) fs.mkdirSync(path.join(root, 'tasks'), { recursive: true });
  if (queue) fs.writeFileSync(path.join(root, 'CODEX-QUEUE.md'), '# Queue\n');
  return root;
}

function makeHq(t, projects = []) {
  const dir = tempDir(t, 'pleni-dispatch-hq-');
  const hq = makeMailbox(path.join(dir, 'hq'));
  fs.mkdirSync(path.join(hq, 'bin'), { recursive: true });
  const list = projects.map(({ id, name, root }) => ({ id, name, mailbox: root }));
  fs.writeFileSync(path.join(hq, 'bin', 'relay-settings.json'), JSON.stringify({
    role: 'hq',
    owner_name: 'Ada',
    projects: list,
  }, null, 2));
  return { dir, hq };
}

function mailboxInput(root) {
  return {
    settings: { sources: { mailbox: { enabled: true } } },
    roots: { mailbox: root },
  };
}

function memorySettings(raw = {}, mailboxRoot = null) {
  const state = {
    settings: cleanSettings(raw),
    file: path.join(os.tmpdir(), 'pleni-dispatch-memory', 'settings.json'),
    roots: { claude: null, claudeDesktop: null, codex: null, mailbox: mailboxRoot },
  };
  return {
    state,
    getSettings: () => state,
    saveSettings(clean) {
      state.settings = clean;
      return state;
    },
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function request(port, { method = 'GET', path: urlPath = '/', headers = {}, body } = {}) {
  const all = { host: `localhost:${port}`, cookie: keyCookie(port), ...headers };
  for (const name of Object.keys(all)) if (all[name] === undefined) delete all[name];
  return new Promise((resolve, reject) => {
    let answered = false;
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: urlPath,
      headers: all,
      agent: false,
    }, (res) => {
      answered = true;
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, json: parseJson(text) });
      });
    });
    req.on('error', (err) => {
      if (!answered) reject(err);
    });
    if (body !== undefined) {
      req.setHeader('content-length', Buffer.byteLength(body));
      req.write(body);
    }
    req.end();
  });
}

const pageReq = (port, urlPath, body, headers = {}) => request(port, {
  method: 'POST',
  path: urlPath,
  headers: { 'content-type': 'application/json', 'x-pleni': 'settings', ...headers },
  body: JSON.stringify(body),
});

function passFrom(res) {
  const cookie = String(res.headers['set-cookie'] ?? '');
  return /^(pleni-\d+=d\.[A-Za-z0-9_-]{43});/.exec(cookie)?.[1] ?? null;
}

async function withPassword() {
  const signin = createSignin({ cost: SIGNIN_COST });
  await signin.setPassword(PASSWORD);
  return signin;
}

async function startDispatchServer(t, { mailboxRoot = null, settings = {}, demo = false, signin = null, lanAddresses = () => [], now = Date.now } = {}) {
  const full = cleanSettings({
    sources: {
      claude: { enabled: false },
      claudeDesktop: { enabled: false },
      codex: { enabled: false },
      grok: { enabled: false },
      antigravity: { enabled: false },
      mailbox: { enabled: !!mailboxRoot, root: mailboxRoot },
    },
    ...settings,
  });
  const memory = memorySettings(full, mailboxRoot);
  const store = createStore({ settings: full, roots: memory.state.roots, demo, now });
  t.after(() => store.close());
  const server = createServer({
    store,
    publicDir: makePublicDir(t),
    version: '9.9.9-test',
    key: TEST_KEY,
    ...(signin ? { signin } : {}),
    lanAddresses,
    lanPort: 0,
    getSettings: memory.getSettings,
    saveSettings: memory.saveSettings.bind(memory),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { server, store, memory, port: server.address().port };
}

async function wifiPhone(t, options = {}) {
  const signin = options.signin ?? await withPassword();
  const started = await startDispatchServer(t, { ...options, signin, lanAddresses: WIFI });
  const on = await pageReq(started.port, '/api/lan', { on: true });
  assert.equal(on.status, 200, on.text);
  const wifi = Number(new URL(on.json.lan.addresses[0].url).port);
  t.after(() => pageReq(started.port, '/api/lan', { on: false }).catch(() => {}));
  const login = await pageReq(wifi, '/api/signin', { secret: PASSWORD }, {
    cookie: undefined,
    'user-agent': IPHONE,
    host: `127.0.0.1:${wifi}`,
    origin: `http://127.0.0.1:${wifi}`,
  });
  assert.equal(login.status, 200, login.text);
  const cookie = passFrom(login);
  assert.ok(cookie);
  return { ...started, signin, wifi, phone: { host: `127.0.0.1:${wifi}`, cookie } };
}

// ---- Unit tests: listMailboxes & createTaskDispatcher ----

test('single mailbox routing: defaults to "default" when box omitted and rejects non-mailbox dirs', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'my-box'));
  const listed = listMailboxes(mailboxInput(root));
  assert.equal(listed.ok, true);
  assert.equal(listed.hq, false);
  assert.equal(listed.boxes.length, 1);
  assert.equal(listed.boxes[0].id, 'default');

  const disabled = listMailboxes({ settings: { sources: { mailbox: { enabled: false } } }, roots: { mailbox: root } });
  assert.equal(disabled.ok, false);
  assert.deepEqual(disabled.boxes, []);
  assert.equal(typeof disabled.error, 'string');

  const dispatcher = createTaskDispatcher({ now: () => new Date(2026, 10, 29, 12, 0).getTime() });
  const ok = dispatcher.dispatch({
    ...mailboxInput(root),
    tool: 'claude',
    title: 'Check single mailbox',
    instructions: 'Run the check and report back.',
  });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(ok.box, 'default');
  assert.match(ok.id, TASK_ID_RE);
  assert.equal(fs.existsSync(path.join(root, 'tasks', ok.id, 'assignment.md')), true);

  const emptyDir = tempDir(t, 'pleni-not-a-box-');
  const rejected = dispatcher.dispatch({
    ...mailboxInput(emptyDir),
    tool: 'claude',
    title: 'Should fail',
    instructions: 'Not a mailbox folder.',
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 409);
  assert.equal(typeof rejected.error, 'string');
  assert.equal(fs.existsSync(path.join(emptyDir, 'tasks')), false);
});

test('HQ routing: reads relay-settings.json, targets hq or listed projects, and rejects unknown or traversal boxes', (t) => {
  const notesDir = makeMailbox(path.join(tempDir(t), 'notes-box'));
  const shopDir = makeMailbox(path.join(tempDir(t), 'shop-box'));
  const { hq } = makeHq(t, [
    { id: 'notes', name: 'Notes', root: notesDir },
    { id: 'shop', name: 'Shop', root: shopDir },
  ]);

  const listed = listMailboxes(mailboxInput(hq));
  assert.equal(listed.ok, true);
  assert.equal(listed.hq, true);
  assert.deepEqual(listed.boxes.map((b) => b.id), ['hq', 'notes', 'shop']);

  const dispatcher = createTaskDispatcher({ now: () => new Date(2026, 10, 29, 12, 0).getTime() });
  const base = mailboxInput(hq);

  const toHq = dispatcher.dispatch({
    ...base,
    box: 'hq',
    tool: 'codex',
    title: 'Coordinate HQ release',
    instructions: 'Check readiness across projects.',
  });
  assert.equal(toHq.ok, true, toHq.error);
  assert.equal(toHq.box, 'hq');
  assert.equal(fs.existsSync(path.join(hq, 'tasks', toHq.id, 'assignment.md')), true);

  const toNotes = dispatcher.dispatch({
    ...base,
    box: 'notes',
    tool: 'claude',
    title: 'Update notes parser',
    instructions: 'Add test coverage for edge cases.',
  });
  assert.equal(toNotes.ok, true, toNotes.error);
  assert.equal(toNotes.box, 'notes');
  assert.equal(fs.existsSync(path.join(notesDir, 'tasks', toNotes.id, 'assignment.md')), true);

  for (const badBox of ['unknown-project', '../escape', '../../etc', 'notes/../shop']) {
    const res = dispatcher.dispatch({
      ...base,
      box: badBox,
      tool: 'claude',
      title: 'Blocked task',
      instructions: 'Must not write anywhere.',
    });
    assert.equal(res.ok, false, badBox);
    assert.equal(res.status, 400, `${badBox}: ${res.status}`);
  }
});

test('task ID sequence and atomic assignment.md format without frontmatter or status.md', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'seq-box'));
  const fixedNow = new Date(2026, 10, 29, 12, 30).getTime();
  const dispatcher = createTaskDispatcher({ now: () => fixedNow });
  const base = mailboxInput(root);

  const first = dispatcher.dispatch({
    ...base,
    title: 'Fix Login Bug!',
    instructions: 'Reproduce the login issue and add a regression test.',
    tool: 'claude',
    priority: '2',
    model: 'sonnet',
    effort: 'high',
  });
  assert.equal(first.ok, true, first.error);
  assert.match(first.id, /^T-20261129-01-[a-z0-9-]+$/);
  assert.match(first.id, TASK_ID_RE);

  const second = dispatcher.dispatch({
    ...base,
    tool: 'codex',
    title: 'Add Dark Mode',
    instructions: 'Support dark mode tokens.',
  });
  assert.equal(second.ok, true, second.error);
  assert.match(second.id, /^T-20261129-02-[a-z0-9-]+$/);
  assert.match(second.id, TASK_ID_RE);

  const taskDir = path.join(root, 'tasks', first.id);
  const files = fs.readdirSync(taskDir);
  assert.deepEqual(files, ['assignment.md'], 'no .tmp files and no status.md');
  assert.equal(fs.existsSync(path.join(taskDir, 'status.md')), false);

  const text = fs.readFileSync(path.join(taskDir, 'assignment.md'), 'utf8');
  assert.equal(text.startsWith('---'), false, 'no YAML frontmatter');
  assert.match(text, /^# Fix Login Bug!\r?\n/);
  assert.match(text, /^- \*\*[^*]+:\*\*/m, 'has bold bullets');
  assert.match(text, /^## \d{4}-\d{2}-\d{2} \d{2}:\d{2}[^\r\n]* — Dispatched$/m);
  assert.ok(text.includes('Reproduce the login issue and add a regression test.'));
});

test('round-trip: dispatched task appears in createMailboxesSource poll() tasks and down events', (t) => {
  const notesDir = makeMailbox(path.join(tempDir(t), 'notes-rt'));
  const { hq } = makeHq(t, [{ id: 'notes', name: 'Notes', root: notesDir }]);
  const dispatcher = createTaskDispatcher({ now: () => new Date(2026, 10, 29, 14, 15).getTime() });

  const loneDispatched = dispatcher.dispatch({
    ...mailboxInput(notesDir),
    tool: 'claude',
    title: 'Verify round trip',
    instructions: 'Confirm mailbox reader indexes this task.',
  });
  assert.equal(loneDispatched.ok, true, loneDispatched.error);

  const loneSource = createMailboxesSource({ root: notesDir, settings: { content: 'snippets' } });
  const loneState = loneSource.poll();
  assert.equal(loneState.ok, true);
  const loneTask = loneState.tasks.find((task) => task.id === loneDispatched.id);
  assert.ok(loneTask, 'dispatched task found in lone mailbox poll');
  assert.equal(loneTask.title, 'Verify round trip');
  const loneEvent = loneState.events.find((ev) => ev.taskId === loneDispatched.id && ev.dir === 'down');
  assert.ok(loneEvent, 'down event found for assignment.md');
  assert.equal(loneEvent.file, `tasks/${loneDispatched.id}/assignment.md`);
  assert.equal(loneEvent.title, 'Dispatched');

  const hqDispatched = dispatcher.dispatch({
    ...mailboxInput(hq),
    box: 'notes',
    tool: 'codex',
    title: 'HQ project round trip',
    instructions: 'Confirm HQ poll sees dispatched project task.',
  });
  assert.equal(hqDispatched.ok, true, hqDispatched.error);

  const hqSource = createMailboxesSource({ root: hq, settings: { content: 'snippets' } });
  const hqState = hqSource.poll();
  assert.equal(hqState.ok, true);
  const notesProject = hqState.hq.projects.find((p) => p.id === 'notes');
  const projectTask = notesProject.mailbox.tasks.find((task) => task.id === hqDispatched.id);
  assert.ok(projectTask, 'dispatched task found in HQ project mailbox');
  assert.equal(projectTask.title, 'HQ project round trip');
  assert.ok(notesProject.mailbox.events.some((ev) => ev.taskId === hqDispatched.id && ev.dir === 'down'));
});

test('DISPATCH_TOOLS supports codex, claude, antigravity, and grok and rejects removed tools', (t) => {
  assert.deepEqual(DISPATCH_TOOLS, ['codex', 'claude', 'antigravity', 'grok']);
  const root = makeMailbox(path.join(tempDir(t), 'tools-box'));
  const dispatcher = createTaskDispatcher({ now: () => new Date(2026, 10, 29, 12, 0).getTime() });
  const base = mailboxInput(root);
  for (const tool of DISPATCH_TOOLS) {
    const res = dispatcher.dispatch({
      ...base,
      tool,
      title: `Task for ${tool}`,
      instructions: `Run using ${tool}.`,
    });
    assert.equal(res.ok, true, `${tool}: ${res.error}`);
  }
  for (const bad of ['kimi', 'gemini']) {
    const res = dispatcher.dispatch({
      ...base,
      tool: bad,
      title: 'Removed tool',
      instructions: 'Should be rejected.',
    });
    assert.equal(res.ok, false, bad);
    assert.equal(res.status, 400, `${bad}: ${res.status}`);
  }
});

test('validation rejects bad inputs (400) and rate-limits over 20 dispatches in 60s (429)', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'limits-box'));
  let clock = new Date(2026, 10, 29, 10, 0).getTime();
  const dispatcher = createTaskDispatcher({ now: () => clock });
  const base = mailboxInput(root);

  const badCases = [
    { tool: 'claude', title: '', instructions: 'Do work' },
    { tool: 'claude', title: '   ', instructions: 'Do work' },
    { tool: 'claude', title: null, instructions: 'Do work' },
    { tool: 'claude', title: 'Valid title', instructions: '' },
    { tool: 'claude', title: 'Valid title', instructions: '   ' },
    { tool: 'claude', title: 'Valid title', instructions: null },
    { tool: 'bash', title: 'Valid title', instructions: 'Do work' },
    { tool: 42, title: 'Valid title', instructions: 'Do work' },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', priority: 'invalid-priority' },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', priority: 999 },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', model: 'bad model; rm -rf' },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', model: 'x'.repeat(200) },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', effort: 'turbo' },
    { tool: 'claude', title: 'Valid title', instructions: 'Do work', effort: 5 },
  ];
  for (const payload of badCases) {
    const res = dispatcher.dispatch({ ...base, ...payload });
    assert.equal(res.ok, false, JSON.stringify(payload));
    assert.equal(res.status, 400, JSON.stringify(payload));
  }

  for (let i = 1; i <= 20; i += 1) {
    const res = dispatcher.dispatch({
      ...base,
      tool: 'claude',
      title: `Task ${i}`,
      instructions: `Instructions ${i}`,
    });
    assert.equal(res.ok, true, `dispatch ${i} should succeed: ${res.error}`);
  }

  const limited = dispatcher.dispatch({
    ...base,
    tool: 'claude',
    title: 'Task 21',
    instructions: 'Should be rate-limited.',
  });
  assert.equal(limited.ok, false);
  assert.equal(limited.status, 429);

  clock += 61_000;
  const recovered = dispatcher.dispatch({
    ...base,
    tool: 'claude',
    title: 'Task 22',
    instructions: 'Works again after 60s.',
  });
  assert.equal(recovered.ok, true, recovered.error);
});

// ---- Server HTTP integration tests ----

test('GET /api/dispatch returns { on, demo, hq, boxes, error } without leaking root paths', async (t) => {
  const notesDir = makeMailbox(path.join(tempDir(t), 'notes-http'));
  const { dir, hq } = makeHq(t, [{ id: 'notes', name: 'Notes', root: notesDir }]);

  const { port } = await startDispatchServer(t, {
    mailboxRoot: hq,
    settings: TAILSCALE,
  });

  const res = await request(port, { path: '/api/dispatch' });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(Object.keys(res.json).sort(), ['boxes', 'demo', 'error', 'hq', 'on']);
  assert.equal(res.json.on, true);
  assert.equal(res.json.demo, false);
  assert.equal(res.json.hq, true);
  assert.equal(res.json.error, null);
  assert.deepEqual(res.json.boxes.map((b) => b.id), ['hq', 'notes']);
  for (const box of res.json.boxes) {
    assert.equal(Object.hasOwn(box, 'root'), false, 'never expose root property');
  }
  assert.equal(res.text.includes(dir), false, 'never leak HQ filesystem path');
  assert.equal(res.text.includes(notesDir), false, 'never leak project filesystem path');

  assert.equal((await request(port, { path: '/api/dispatch', headers: FROM_LAPTOP })).status, 200);
  assert.equal((await request(port, { path: '/api/dispatch', headers: { cookie: undefined } })).status, 401);
  assert.equal((await request(port, { path: '/api/dispatch', headers: { 'x-forwarded-for': '100.64.0.7' } })).status, 403);
  assert.equal((await request(port, { path: '/api/dispatch', headers: { 'tailscale-user-login': 'ada@example.com' } })).status, 403);

  const wf = await wifiPhone(t, { mailboxRoot: hq });
  const wfRes = await request(wf.wifi, { path: '/api/dispatch', headers: wf.phone });
  assert.equal(wfRes.status, 200);
  assert.equal(wfRes.text.includes(dir), false);
});

test('POST /api/dispatch works directly with default settings when signed in and is blocked (409) in demo mode', async (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'direct-box'));
  const direct = await startDispatchServer(t, { mailboxRoot: root });
  const okRes = await pageReq(direct.port, '/api/dispatch', { tool: 'claude', title: 'Direct', instructions: 'No toggle needed.' });
  assert.equal(okRes.status, 200, okRes.text);
  assert.equal(okRes.json.ok, true);
  assert.equal(fs.existsSync(path.join(root, 'tasks', okRes.json.id, 'assignment.md')), true);

  const demoRoot = makeMailbox(path.join(tempDir(t), 'demo-blocked-box'));
  const demo = await startDispatchServer(t, {
    mailboxRoot: demoRoot,
    demo: true,
  });
  const demoRes = await pageReq(demo.port, '/api/dispatch', { tool: 'claude', title: 'Demo task', instructions: 'Cannot write in demo.' });
  assert.equal(demoRes.status, 409);
  assert.equal(typeof demoRes.json.error, 'string');
  assert.deepEqual(fs.readdirSync(path.join(demoRoot, 'tasks')), []);
});

test('POST /api/dispatch rejects missing/invalid/revoked auth (401) and spoofed headers (403)', async (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'auth-box'));
  const signin = await withPassword();
  const wf = await wifiPhone(t, {
    mailboxRoot: root,
    signin,
    settings: TAILSCALE,
  });
  const revokedCookie = passFrom(await pageReq(wf.port, '/api/signin', { secret: PASSWORD }, {
    cookie: undefined,
    'user-agent': IPHONE,
    ...FROM_LAPTOP,
  }));
  const revokedId = signin.findDevice(revokedCookie.split('=')[1]).id;
  assert.equal((await pageReq(wf.port, '/api/devices', { remove: revokedId })).status, 200);

  const body = { tool: 'claude', title: 'Unauthorized', instructions: 'Must not run.' };
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { cookie: undefined })).status, 401);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { cookie: keyCookie(wf.port, 'wrong-key-0123456789') })).status, 401);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { ...FROM_LAPTOP, cookie: revokedCookie })).status, 401);
  assert.equal((await pageReq(wf.wifi, '/api/dispatch', body, { host: `127.0.0.1:${wf.wifi}`, cookie: keyCookie(wf.wifi) })).status, 401);

  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { 'x-pleni': undefined })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { 'x-forwarded-for': '100.64.0.7' })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { 'tailscale-user-login': 'ada@example.com' })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/dispatch', body, { host: 'other.example.ts.net', 'tailscale-user-login': 'ada@example.com' })).status, 403);

  assert.deepEqual(fs.readdirSync(path.join(root, 'tasks')), []);
});

test('POST /api/dispatch succeeds from localhost, Tailscale, and Wi-Fi, writes assignment.md, and refreshes /api/snapshot', async (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'ok-box'));
  let clock = Date.now();
  const wf = await wifiPhone(t, {
    mailboxRoot: root,
    settings: TAILSCALE,
    now: () => clock,
  });
  let reloads = 0;
  const origReload = wf.store.reload.bind(wf.store);
  wf.store.reload = (...args) => {
    reloads += 1;
    return origReload(...args);
  };

  // Warm the snapshot cache before dispatching so we verify POST /api/dispatch refreshes it.
  const before = await request(wf.port, { path: '/api/snapshot' });
  assert.equal(before.status, 200);
  assert.deepEqual(before.json.tasks, []);

  // 1. Authenticated localhost
  const localRes = await pageReq(wf.port, '/api/dispatch', {
    tool: 'claude',
    title: 'Local task',
    instructions: 'Dispatched from localhost.',
  });
  assert.equal(localRes.status, 200, localRes.text);
  assert.equal(localRes.json.ok, true);
  assert.match(localRes.json.id, TASK_ID_RE);
  assert.equal(fs.existsSync(path.join(root, 'tasks', localRes.json.id, 'assignment.md')), true);
  assert.equal(reloads, 1);

  clock += 11_000;
  const afterLocal = await request(wf.port, { path: '/api/snapshot' });
  assert.equal(afterLocal.status, 200);
  assert.ok(afterLocal.json.tasks.some((task) => task.id === localRes.json.id && task.title === 'Local task'));

  // 2. Verified Tailscale (with valid cookie)
  const tsRes = await pageReq(wf.port, '/api/dispatch', {
    tool: 'codex',
    title: 'Tailscale task',
    instructions: 'Dispatched from Tailscale.',
  }, FROM_LAPTOP);
  assert.equal(tsRes.status, 200, tsRes.text);
  assert.equal(tsRes.json.ok, true);
  assert.match(tsRes.json.id, TASK_ID_RE);
  assert.equal(fs.existsSync(path.join(root, 'tasks', tsRes.json.id, 'assignment.md')), true);
  assert.equal(reloads, 2);

  clock += 11_000;
  const afterTs = await request(wf.port, { path: '/api/snapshot', headers: FROM_LAPTOP });
  assert.equal(afterTs.status, 200);
  assert.ok(afterTs.json.tasks.some((task) => task.id === tsRes.json.id && task.title === 'Tailscale task'));

  // 3. Password-authenticated Wi-Fi
  const wifiRes = await pageReq(wf.wifi, '/api/dispatch', {
    tool: 'claude',
    title: 'Wi-Fi task',
    instructions: 'Dispatched from Wi-Fi.',
  }, wf.phone);
  assert.equal(wifiRes.status, 200, wifiRes.text);
  assert.equal(wifiRes.json.ok, true);
  assert.match(wifiRes.json.id, TASK_ID_RE);
  assert.equal(fs.existsSync(path.join(root, 'tasks', wifiRes.json.id, 'assignment.md')), true);
  assert.equal(reloads, 3);

  clock += 11_000;
  const afterWifi = await request(wf.wifi, { path: '/api/snapshot', headers: wf.phone });
  assert.equal(afterWifi.status, 200);
  assert.ok(afterWifi.json.tasks.some((task) => task.id === wifiRes.json.id && task.title === 'Wi-Fi task'));
});

// ---- Milestone 2: repoFolder, readTask, updateTask, setTaskState, deleteTask & /api/tasks* ----

test('repoFolder is saved in assignment.md and parsed by readTask()', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'repo-box'));
  const repoDir = tempDir(t, 'pleni-task-repo-');
  const fixedNow = new Date(2026, 10, 29, 12, 30).getTime();
  const dispatcher = createTaskDispatcher({ now: () => fixedNow });
  const base = mailboxInput(root);

  const created = dispatcher.dispatch({
    ...base,
    tool: 'claude',
    title: 'Wire repo folder',
    instructions: 'Check the target repo folder.',
    priority: '2',
    workerType: 'coder',
    model: 'sonnet',
    effort: 'high',
    repoFolder: repoDir,
  });
  assert.equal(created.ok, true, created.error);

  const taskDir = path.join(root, 'tasks', created.id);
  const md = fs.readFileSync(path.join(taskDir, 'assignment.md'), 'utf8');
  assert.ok(md.includes(`- **Repo folder:** ${repoDir}`), md);

  const res = dispatcher.readTask({ ...base, id: created.id });
  assert.equal(res.ok, true, res.error);
  const parsed = res.task;
  assert.equal(parsed.id, created.id);
  assert.equal(parsed.title, 'Wire repo folder');
  assert.equal(parsed.tool, 'claude');
  assert.equal(parsed.priority, '2');
  assert.equal(parsed.workerType, 'coder');
  assert.equal(parsed.model, 'sonnet');
  assert.equal(parsed.effort, 'high');
  assert.equal(parsed.repoFolder, repoDir);
  assert.ok(parsed.assignmentRaw.includes('- **Assigned:** 2026-11-29 12:30'));
  assert.ok(parsed.instructions.includes('Check the target repo folder.'));

  const withoutRepo = dispatcher.dispatch({
    ...base,
    tool: 'codex',
    title: 'Task without repo',
    instructions: 'No repo folder specified.',
  });
  assert.equal(withoutRepo.ok, true, withoutRepo.error);
  const plainMd = fs.readFileSync(path.join(root, 'tasks', withoutRepo.id, 'assignment.md'), 'utf8');
  assert.equal(plainMd.includes('**Repo folder:**'), false);
  const plainRes = dispatcher.readTask({ ...base, id: withoutRepo.id });
  assert.equal(plainRes.ok, true, plainRes.error);
  assert.equal(Boolean(plainRes.task.repoFolder), false);

  assert.equal(dispatcher.readTask({ ...base, id: '../escape' }).status, 400);
  assert.equal(dispatcher.readTask({ ...base, id: 'T-20261129-99-missing' }).status, 404);

  for (const badRepo of [`${repoDir}\u0000x`, 'x'.repeat(501), 42]) {
    const bad = dispatcher.dispatch({
      ...base,
      tool: 'claude',
      title: 'Bad repo',
      instructions: 'Should fail.',
      repoFolder: badRepo,
    });
    assert.equal(bad.ok, false, String(badRepo));
    assert.equal(bad.status, 400, `${String(badRepo)}: ${bad.status}`);
  }
});

test('updateTask preserves - **Assigned:** and writes assignment.md atomically with zero leftover .tmp', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'update-box'));
  const repoOne = tempDir(t, 'pleni-repo-one-');
  const repoTwo = tempDir(t, 'pleni-repo-two-');
  let clock = new Date(2026, 10, 29, 10, 15).getTime();
  const dispatcher = createTaskDispatcher({ now: () => clock });
  const base = mailboxInput(root);

  const created = dispatcher.dispatch({
    ...base,
    tool: 'claude',
    title: 'Initial task',
    instructions: 'Initial instructions.',
    priority: '3',
    repoFolder: repoOne,
  });
  assert.equal(created.ok, true, created.error);

  const taskDir = path.join(root, 'tasks', created.id);
  const originalText = fs.readFileSync(path.join(taskDir, 'assignment.md'), 'utf8');
  const assignedMatch = /^- \*\*Assigned:\*\* (.+)$/m.exec(originalText);
  assert.ok(assignedMatch);

  clock += 2 * 60 * 60 * 1000;
  const updated = dispatcher.updateTask({
    ...base,
    id: created.id,
    tool: 'codex',
    title: 'Edited task',
    instructions: 'Edited instructions for the worker.',
    priority: '1',
    workerType: 'reviewer',
    model: 'gpt-6.1-sol',
    effort: 'medium',
    repoFolder: repoTwo,
  });
  assert.equal(updated.ok, true, updated.error);

  const files = fs.readdirSync(taskDir);
  assert.equal(files.some((name) => name.endsWith('.tmp')), false, 'no leftover .tmp files');

  const nextText = fs.readFileSync(path.join(taskDir, 'assignment.md'), 'utf8');
  assert.ok(nextText.includes(`- **Assigned:** ${assignedMatch[1]}`), 'preserves original Assigned line');
  assert.ok(nextText.includes(`- **Repo folder:** ${repoTwo}`));
  assert.match(nextText, /^# Edited task\r?\n/);

  const res = dispatcher.readTask({ ...base, id: created.id });
  assert.equal(res.ok, true, res.error);
  const parsed = res.task;
  assert.equal(parsed.title, 'Edited task');
  assert.equal(parsed.tool, 'codex');
  assert.equal(parsed.priority, '1');
  assert.equal(parsed.workerType, 'reviewer');
  assert.equal(parsed.model, 'gpt-6.1-sol');
  assert.equal(parsed.effort, 'medium');
  assert.equal(parsed.repoFolder, repoTwo);
  assert.ok(parsed.assignmentRaw.includes(`- **Assigned:** ${assignedMatch[1]}`));
  assert.ok(parsed.instructions.includes('Edited instructions for the worker.'));

  assert.equal(dispatcher.updateTask({ ...base, id: '../escape', tool: 'claude', title: 'Bad', instructions: 'Bad' }).status, 400);
  assert.equal(dispatcher.updateTask({ ...base, id: 'T-20261129-99-missing', tool: 'claude', title: 'Missing', instructions: 'Missing' }).status, 404);
  assert.equal(dispatcher.updateTask({ ...base, id: created.id, tool: 'claude', title: '', instructions: 'Missing title' }).status, 400);
});

test('setTaskState writes status.md atomically for DONE, CANCELLED, and NEW and reflects in createMailboxesSource().poll()', (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'state-box'));
  let clock = new Date(2026, 10, 29, 11, 0).getTime();
  const dispatcher = createTaskDispatcher({ now: () => clock });
  const base = mailboxInput(root);

  const created = dispatcher.dispatch({
    ...base,
    tool: 'claude',
    title: 'Lifecycle task',
    instructions: 'Track state changes.',
  });
  assert.equal(created.ok, true, created.error);

  const taskDir = path.join(root, 'tasks', created.id);
  const source = createMailboxesSource({ root, settings: { content: 'snippets' }, now: () => clock });

  for (const state of ['DONE', 'CANCELLED', 'NEW']) {
    clock += 11_000;
    const res = dispatcher.setTaskState({ ...base, id: created.id, state });
    assert.equal(res.ok, true, `${state}: ${res.error}`);
    const files = fs.readdirSync(taskDir);
    assert.equal(files.some((name) => name.endsWith('.tmp')), false, 'no leftover .tmp files');
    assert.equal(fs.existsSync(path.join(taskDir, 'status.md')), true);
    const polled = source.poll();
    assert.equal(polled.ok, true);
    const task = polled.tasks.find((entry) => entry.id === created.id);
    assert.ok(task, `${state}: task listed in poll()`);
    assert.equal(task.state, state);
  }

  assert.equal(dispatcher.setTaskState({ ...base, id: '../escape', state: 'DONE' }).status, 400);
  assert.equal(dispatcher.setTaskState({ ...base, id: 'T-20261129-99-missing', state: 'DONE' }).status, 404);
  assert.equal(dispatcher.setTaskState({ ...base, id: created.id, state: 'NOT_A_STATE' }).status, 400);
});

test('deleteTask removes the task folder and rejects ../ traversal (400) and missing tasks (404)', (t) => {
  const notesDir = makeMailbox(path.join(tempDir(t), 'del-notes'));
  const { hq } = makeHq(t, [{ id: 'notes', name: 'Notes', root: notesDir }]);
  const dispatcher = createTaskDispatcher({ now: () => new Date(2026, 10, 29, 12, 0).getTime() });
  const base = mailboxInput(hq);

  const first = dispatcher.dispatch({ ...base, box: 'notes', tool: 'claude', title: 'Delete me', instructions: 'Remove this task.' });
  const second = dispatcher.dispatch({ ...base, box: 'notes', tool: 'codex', title: 'Keep me', instructions: 'Stay intact.' });
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);

  const firstDir = path.join(notesDir, 'tasks', first.id);
  const secondDir = path.join(notesDir, 'tasks', second.id);
  assert.equal(fs.existsSync(firstDir), true);

  for (const badId of ['../escape', '../../etc', 'notes/../shop', '..', '.', '', 'bad id']) {
    const res = dispatcher.deleteTask({ ...base, box: 'notes', id: badId });
    assert.equal(res.ok, false, badId);
    assert.equal(res.status, 400, `${badId}: ${res.status}`);
  }

  const missing = dispatcher.deleteTask({ ...base, box: 'notes', id: 'T-20261129-99-missing' });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);

  const removed = dispatcher.deleteTask({ ...base, box: 'notes', id: first.id });
  assert.equal(removed.ok, true, removed.error);
  assert.equal(fs.existsSync(firstDir), false);
  assert.equal(fs.existsSync(secondDir), true);
  const hqState = createMailboxesSource({ root: hq, settings: { content: 'snippets' } }).poll();
  const notesTasks = hqState.hq.projects.find((p) => p.id === 'notes').mailbox.tasks;
  assert.equal(notesTasks.some((entry) => entry.id === first.id), false);
  assert.equal(notesTasks.some((entry) => entry.id === second.id), true);
});

test('HTTP routes GET /api/tasks and POST /api/tasks/update|state|delete work across localhost, Tailscale, Wi-Fi, and enforce 401/403/409', async (t) => {
  const root = makeMailbox(path.join(tempDir(t), 'tasks-http'));
  const repoDir = tempDir(t, 'pleni-http-repo-');
  let clock = new Date(2026, 10, 29, 13, 0).getTime();
  const wf = await wifiPhone(t, { mailboxRoot: root, settings: TAILSCALE, now: () => clock });

  const created = await pageReq(wf.port, '/api/dispatch', {
    tool: 'claude',
    title: 'HTTP task',
    instructions: 'Initial HTTP instructions.',
    priority: '2',
    repoFolder: repoDir,
  });
  assert.equal(created.status, 200, created.text);
  const taskId = created.json.id;
  const taskPath = `/api/tasks?id=${encodeURIComponent(taskId)}`;

  // GET /api/tasks?id=... validates missing/bad/unknown ids and reads on localhost, Tailscale, and Wi-Fi without leaking mailbox root paths.
  assert.equal((await request(wf.port, { path: '/api/tasks' })).status, 400);
  assert.equal((await request(wf.port, { path: '/api/tasks?id=..%2Fescape' })).status, 400);
  assert.equal((await request(wf.port, { path: '/api/tasks?id=T-20261129-99-missing' })).status, 404);

  for (const [port, headers] of [
    [wf.port, {}],
    [wf.port, FROM_LAPTOP],
    [wf.wifi, wf.phone],
  ]) {
    const res = await request(port, { path: taskPath, headers });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.text.includes(root), false, 'never expose mailbox root path');
    const found = res.json.task;
    assert.ok(found, 'task returned by GET /api/tasks');
    assert.equal(found.id, taskId);
    assert.equal(found.title, 'HTTP task');
    assert.equal(found.repoFolder, repoDir);
  }

  // POST /api/tasks/update across localhost, Tailscale, Wi-Fi.
  const upLocal = await pageReq(wf.port, '/api/tasks/update', {
    id: taskId,
    tool: 'codex',
    title: 'Updated via localhost',
    instructions: 'Local edit.',
    priority: '1',
    repoFolder: repoDir,
  });
  assert.equal(upLocal.status, 200, upLocal.text);
  const upTs = await pageReq(wf.port, '/api/tasks/update', {
    id: taskId,
    tool: 'claude',
    title: 'Updated via Tailscale',
    instructions: 'Tailscale edit.',
    priority: '2',
  }, FROM_LAPTOP);
  assert.equal(upTs.status, 200, upTs.text);
  const upWifi = await pageReq(wf.wifi, '/api/tasks/update', {
    id: taskId,
    tool: 'claude',
    title: 'Updated via Wi-Fi',
    instructions: 'Wi-Fi edit.',
    priority: '3',
  }, wf.phone);
  assert.equal(upWifi.status, 200, upWifi.text);

  // POST /api/tasks/state across localhost, Tailscale, Wi-Fi.
  assert.equal((await pageReq(wf.port, '/api/tasks/state', { id: taskId, state: 'DONE' })).status, 200);
  assert.equal((await pageReq(wf.port, '/api/tasks/state', { id: taskId, state: 'CANCELLED' }, FROM_LAPTOP)).status, 200);
  assert.equal((await pageReq(wf.wifi, '/api/tasks/state', { id: taskId, state: 'NEW' }, wf.phone)).status, 200);

  clock += 11_000;
  const detail = await request(wf.port, { path: taskPath });
  assert.equal(detail.status, 200, detail.text);
  assert.equal(detail.json.task.title, 'Updated via Wi-Fi');
  assert.equal(detail.json.task.state, 'NEW');
  const snapRes = await request(wf.port, { path: '/api/snapshot' });
  assert.ok(snapRes.json.tasks.some((task) => task.id === taskId && task.title === 'Updated via Wi-Fi' && task.state === 'NEW'));

  // Unauthenticated (401) and spoofed/CSRF (403).
  assert.equal((await request(wf.port, { path: taskPath, headers: { cookie: undefined } })).status, 401);
  assert.equal((await request(wf.wifi, { path: taskPath, headers: { host: `127.0.0.1:${wf.wifi}`, cookie: keyCookie(wf.wifi) } })).status, 401);
  assert.equal((await request(wf.port, { path: taskPath, headers: { 'x-forwarded-for': '100.64.0.7' } })).status, 403);
  for (const [endpoint, body] of [
    ['/api/tasks/update', { id: taskId, tool: 'claude', title: 'No', instructions: 'No' }],
    ['/api/tasks/state', { id: taskId, state: 'DONE' }],
    ['/api/tasks/delete', { id: taskId }],
  ]) {
    assert.equal((await pageReq(wf.port, endpoint, body, { cookie: undefined })).status, 401);
    assert.equal((await pageReq(wf.wifi, endpoint, body, { host: `127.0.0.1:${wf.wifi}`, cookie: keyCookie(wf.wifi) })).status, 401);
    assert.equal((await pageReq(wf.port, endpoint, body, { 'x-forwarded-for': '100.64.0.7' })).status, 403);
    assert.equal((await pageReq(wf.port, endpoint, body, { 'tailscale-user-login': 'ada@example.com' })).status, 403);
    assert.equal((await pageReq(wf.port, endpoint, body, { 'x-pleni': undefined })).status, 403);
    assert.equal((await request(wf.port, { path: endpoint })).status, 405);
  }

  // POST /api/tasks/delete works across localhost, Tailscale, Wi-Fi, and rejects traversal/missing.
  assert.equal((await pageReq(wf.port, '/api/tasks/delete', { id: '../escape' })).status, 400);
  assert.equal((await pageReq(wf.port, '/api/tasks/delete', { id: 'T-20261129-99-missing' })).status, 404);
  assert.equal((await pageReq(wf.wifi, '/api/tasks/delete', { id: taskId }, wf.phone)).status, 200);
  assert.equal(fs.existsSync(path.join(root, 'tasks', taskId)), false);
  assert.equal((await request(wf.port, { path: taskPath })).status, 404);

  const second = await pageReq(wf.port, '/api/dispatch', { tool: 'claude', title: 'Del TS', instructions: 'Delete via TS.' });
  assert.equal((await pageReq(wf.port, '/api/tasks/delete', { id: second.json.id }, FROM_LAPTOP)).status, 200);
  const third = await pageReq(wf.port, '/api/dispatch', { tool: 'claude', title: 'Del local', instructions: 'Delete local.' });
  assert.equal((await pageReq(wf.port, '/api/tasks/delete', { id: third.json.id })).status, 200);

  // Demo mode blocks all mutating task endpoints with 409 without touching files on disk.
  const demoRoot = makeMailbox(path.join(tempDir(t), 'tasks-demo-box'));
  const demoDispatcher = createTaskDispatcher({ now: () => clock });
  const seeded = demoDispatcher.dispatch({ ...mailboxInput(demoRoot), tool: 'claude', title: 'Seeded', instructions: 'Keep safe.' });
  const demo = await startDispatchServer(t, { mailboxRoot: demoRoot, demo: true, now: () => clock });
  assert.equal((await request(demo.port, { path: `/api/tasks?id=${encodeURIComponent(seeded.id)}` })).status, 404);
  assert.equal((await pageReq(demo.port, '/api/tasks/update', { id: seeded.id, tool: 'claude', title: 'Hack', instructions: 'Hack' })).status, 409);
  assert.equal((await pageReq(demo.port, '/api/tasks/state', { id: seeded.id, state: 'DONE' })).status, 409);
  assert.equal((await pageReq(demo.port, '/api/tasks/delete', { id: seeded.id })).status, 409);
  assert.equal(fs.existsSync(path.join(demoRoot, 'tasks', seeded.id, 'assignment.md')), true);
});

test('dispatch auto-stages worker brief/start for start_requests boxes, reads worker report/log, and bulk deletes', async (t) => {
  const dir = tempDir(t, 'pleni-dispatch-auto-');
  const hq = makeMailbox(path.join(dir, 'hq'));
  const claudeBox = makeMailbox(path.join(dir, 'claude'));
  fs.mkdirSync(path.join(claudeBox, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(claudeBox, 'bin', 'relay-settings.json'), JSON.stringify({ start_requests: true, worker_tools: ['claude'] }));
  fs.mkdirSync(path.join(hq, 'bin'), { recursive: true });
  fs.writeFileSync(
    path.join(hq, 'bin', 'relay-settings.json'),
    JSON.stringify({
      role: 'hq',
      start_requests: true,
      projects: [{ id: 'claude', name: 'Claude Code', mailbox: claudeBox }],
    }),
  );

  const repoDir = path.join(dir, 'app');
  const nonGitDir = path.join(dir, 'plain');
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(nonGitDir, { recursive: true });

  const sha = '0123456789abcdef0123456789abcdef01234567';
  const dispatcher = createTaskDispatcher({
    now: () => Date.UTC(2026, 10, 30, 12, 0, 0),
    readHeadSha: (p) => (path.resolve(p) === path.resolve(repoDir) ? sha : null),
  });
  const base = mailboxInput(hq);

  const badGit = dispatcher.dispatch({ ...base, box: 'claude', tool: 'claude', title: 'No git', instructions: 'Fail cleanly.', repoFolder: nonGitDir });
  assert.equal(badGit.ok, false);
  assert.equal(badGit.status, 409);

  const first = dispatcher.dispatch({
    ...base,
    box: 'claude',
    tool: 'claude',
    model: 'claude-sonnet-4-6',
    effort: 'high',
    title: 'Auto stage one',
    instructions: 'Implement feature.',
    repoFolder: repoDir,
  });
  assert.equal(first.ok, true);
  assert.equal(first.box, 'claude');

  const taskDir = path.join(claudeBox, 'tasks', first.id);
  const statusMd = fs.readFileSync(path.join(taskDir, 'status.md'), 'utf8');
  const briefMd = fs.readFileSync(path.join(taskDir, 'workers', 'W1-brief.md'), 'utf8');
  const startMd = fs.readFileSync(path.join(taskDir, 'workers', 'W1-start.md'), 'utf8');
  assert.match(statusMd, /\*\*Current state:\*\* QUEUED/);
  assert.match(briefMd, new RegExp(`\\*\\*Repo folder:\\*\\* ${repoDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(briefMd, new RegExp(`\\*\\*Base commit:\\*\\* ${sha}`));
  assert.match(briefMd, /\*\*Tool:\*\* claude/);
  assert.match(startMd, /\/ W1\b/);
  assert.match(startMd, /\*\*New worktree:\*\* yes/);

  fs.writeFileSync(path.join(taskDir, 'workers', 'W1-report.md'), '# Report\nAll done.\n');
  fs.writeFileSync(path.join(taskDir, 'workers', 'W1.log'), 'line 1\nline 2\n');
  fs.mkdirSync(path.join(claudeBox, '.relay'), { recursive: true });
  fs.writeFileSync(path.join(claudeBox, '.relay', 'state.json'), JSON.stringify({
    starts: { [`${first.id}/W1`]: { task: first.id, worker: 'W1', state: 'refused', message: 'Worker startup blocked' } },
  }));

  const read = dispatcher.readTask({ ...base, box: 'claude', id: first.id });
  assert.equal(read.task.startState, 'refused');
  assert.equal(read.task.startError, 'Worker startup blocked');
  assert.match(read.task.workerReport, /All done\./);
  assert.match(read.task.workerLog, /line 2/);

  const second = dispatcher.dispatch({
    ...base,
    box: 'claude',
    tool: 'claude',
    title: 'Auto stage two',
    instructions: 'Keep me.',
    repoFolder: repoDir,
  });
  const third = dispatcher.dispatch({
    ...base,
    box: 'hq',
    tool: 'codex',
    title: 'HQ keep me',
    instructions: 'Keep HQ task.',
    spawnWorker: false,
  });

  const badBatch = dispatcher.deleteTasks({ ...base, tasks: [] });
  assert.equal(badBatch.ok, false);
  assert.equal(badBatch.status, 400);
  const delRes = dispatcher.deleteTasks({
    ...base,
    tasks: [
      { box: 'claude', id: first.id },
      { box: 'hq', id: third.id },
    ],
  });
  assert.equal(delRes.deletedCount, 2);
  assert.equal(fs.existsSync(taskDir), false);
  assert.equal(fs.existsSync(path.join(hq, 'tasks', third.id)), false);
  assert.equal(fs.existsSync(path.join(claudeBox, 'tasks', second.id)), true);
});

test('buildWorkerBrief omits assignment.md Read-first and readTask surfaces worktree, branch, and W1.log.err fallback', (t) => {
  const dir = tempDir(t, 'pleni-dispatch-brief-');
  const hq = makeMailbox(path.join(dir, 'hq'));
  const claudeBox = makeMailbox(path.join(dir, 'claude'));
  const repo = path.join(dir, 'sample-repo');
  fs.mkdirSync(repo, { recursive: true });
  const worktreeDir = path.join(dir, '_worktrees', 'claude', 'T-20261130-01-brief', 'sample-repo');

  const brief = buildWorkerBrief({
    taskId: 'T-20261130-01-brief',
    targetRoot: claudeBox,
    worktreeDir,
    repoFolder: repo,
    headSha: 'abc1234',
    clean: {
      tool: 'antigravity',
      workerType: '',
      model: 'gemini-4-neon-high',
      effort: 'high',
      title: 'Fix header link',
      instructions: 'Update the header link.',
    },
  });
  assert.equal(brief.includes('## Read first'), false);
  assert.equal(brief.includes('assignment.md'), false);
  assert.match(brief, /\*\*Branch:\*\* claude\/T-20261130-01-brief/);

  fs.mkdirSync(path.join(hq, 'bin'), { recursive: true });
  fs.writeFileSync(
    path.join(hq, 'bin', 'relay-settings.json'),
    JSON.stringify({ role: 'hq', projects: [{ id: 'claude', name: 'Claude Code', mailbox: claudeBox }] }),
  );
  const dispatcher = createTaskDispatcher();
  const base = mailboxInput(hq);
  const created = dispatcher.dispatch({
    ...base,
    box: 'claude',
    tool: 'grok',
    title: 'Inspect error fallback',
    repoFolder: repo,
    instructions: 'Check log error fallback.',
    spawnWorker: false,
  });
  assert.equal(created.ok, true, created.error);

  const wDir = path.join(claudeBox, 'tasks', created.id, 'workers');
  fs.mkdirSync(wDir, { recursive: true });
  fs.writeFileSync(path.join(wDir, 'W1-brief.md'), brief, 'utf8');
  fs.writeFileSync(
    path.join(wDir, 'W1.run.json'),
    JSON.stringify({ state: 'failed (not signed in)', tool: 'grok', note: 'Run grok login first.' }),
    'utf8',
  );
  fs.writeFileSync(path.join(wDir, 'W1.log.err'), 'Not signed in. Run grok login.\n', 'utf8');

  const detail = dispatcher.readTask({
    ...base,
    box: 'claude',
    id: created.id,
  });
  assert.equal(detail.ok, true);
  assert.equal(detail.task.worktree, worktreeDir);
  assert.equal(detail.task.branch, 'claude/T-20261130-01-brief');
  assert.equal(detail.task.workerLog, 'Not signed in. Run grok login.\n');
  assert.equal(detail.task.workerLogErr, 'Not signed in. Run grok login.\n');
  assert.equal(detail.task.startError, 'Run grok login first.');
});
