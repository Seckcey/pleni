import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { cleanSettings } from '../src/config.js';
import { listFolders, pickFolderDialog } from '../src/folders.js';
import { createServer } from '../src/server.js';
import { createSignin } from '../src/signin.js';
import { createStore } from '../src/store.js';

const TEST_KEY = 'test-key-0123456789abcdef_XYZ';
const SIGNIN_COST = { N: 2 ** 10, r: 8, p: 1 };
const PASSWORD = 'correct horse battery';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
const FROM_LAPTOP = { host: 'box.example.ts.net', 'tailscale-user-login': 'ada@example.com' };
const TAILSCALE = { remote: { hosts: ['box.example.ts.net'], tailscaleUsers: ['ada@example.com'] } };
const WIFI = () => [{ address: '127.0.0.1', name: 'Wi-Fi' }];

const keyCookie = (port, key = TEST_KEY) => `pleni-${port}=${key}`;

function tempDir(t, prefix = 'pleni-folders-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makePublicDir(t) {
  const root = tempDir(t, 'pleni-folders-pub-');
  const publicDir = path.join(root, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>test</title>');
  return publicDir;
}

function memorySettings(raw = {}) {
  const state = {
    settings: cleanSettings(raw),
    file: path.join(os.tmpdir(), 'pleni-folders-memory', 'settings.json'),
    roots: { claude: null, claudeDesktop: null, codex: null, grok: null, grokbot: null, antigravity: null, mailbox: null },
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

async function startFoldersServer(t, { settings = {}, demo = false, signin = null, lanAddresses = () => [], platform = process.platform, folderPicker = null } = {}) {
  const full = cleanSettings({
    sources: {
      claude: { enabled: false },
      claudeDesktop: { enabled: false },
      codex: { enabled: false },
      grok: { enabled: false },
      antigravity: { enabled: false },
      mailbox: { enabled: false },
    },
    ...settings,
  });
  const memory = memorySettings(full);
  const store = createStore({ settings: full, roots: memory.state.roots, demo });
  t.after(() => store.close());
  const stubPick = folderPicker ?? (async () => ({ ok: true, canceled: true, path: null }));
  const server = createServer({
    store,
    publicDir: makePublicDir(t),
    version: '9.9.9-test',
    key: TEST_KEY,
    platform,
    ...(signin ? { signin } : {}),
    lanAddresses,
    lanPort: 0,
    folderLister: listFolders,
    folderPicker: stubPick,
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
  const started = await startFoldersServer(t, { ...options, signin, lanAddresses: WIFI });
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

// ---- Unit tests: listFolders ----

test('listFolders returns sorted subdirectories, ignores files, and computes parent cleanly', (t) => {
  const root = tempDir(t);
  fs.mkdirSync(path.join(root, 'zeta'));
  fs.mkdirSync(path.join(root, 'Alpha'));
  fs.mkdirSync(path.join(root, 'beta'));
  fs.writeFileSync(path.join(root, 'notes.txt'), 'not a folder');

  const res = listFolders({ dir: root, home: root });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.current, root);
  assert.equal(res.home, root);
  assert.equal(res.parent, path.dirname(root));
  assert.deepEqual(res.entries.map((entry) => entry.name), ['Alpha', 'beta', 'zeta']);
  assert.equal(res.entries[0].path, path.join(root, 'Alpha'));

  // Blank dir on Windows lists drives and reports home for jumping straight there.
  const blankWin = listFolders({ dir: '', platform: 'win32', home: root });
  assert.equal(blankWin.ok, true, blankWin.error);
  assert.equal(blankWin.current, '');
  assert.equal(blankWin.parent, null);
  assert.equal(blankWin.home, root);
  assert.ok(Array.isArray(blankWin.entries));

  // Filesystem root has empty-string parent on Windows or null on POSIX.
  const fsRoot = path.parse(root).root;
  const rootRes = listFolders({ dir: fsRoot });
  assert.equal(rootRes.ok, true, rootRes.error);
  assert.equal(rootRes.parent, process.platform === 'win32' ? '' : null);
});

test('listFolders rejects bad or relative paths with 400 and missing dirs with 404', (t) => {
  const root = tempDir(t);
  const filePath = path.join(root, 'plain.txt');
  fs.writeFileSync(filePath, 'hello');

  for (const bad of ['relative/dir', './here', '../up', 'C:folder', `${root}\u0000x`, 42]) {
    const res = listFolders({ dir: bad, home: root });
    assert.equal(res.ok, false, String(bad));
    assert.equal(res.status, 400, `${String(bad)}: ${res.status}`);
    assert.equal(typeof res.error, 'string');
  }

  const missing = listFolders({ dir: path.join(root, 'does-not-exist') });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
  assert.equal(typeof missing.error, 'string');

  const notDir = listFolders({ dir: filePath });
  assert.equal(notDir.ok, false);
  assert.equal(notDir.status, 404);
});

// ---- Unit tests: pickFolderDialog ----

test('pickFolderDialog passes PLENI_INITIAL_DIR via env (never args), parses SELECTED/CANCELED, and refuses non-win32 with 409', async () => {
  const calls = [];
  const execFile = (stdout, err = null) => (file, args, options, done) => {
    calls.push({ file, args, options });
    setImmediate(() => done(err, stdout, ''));
  };

  // Non-win32 returns 409 without running execFile.
  for (const platform of ['linux', 'darwin']) {
    const res = await pickFolderDialog({ platform, execFile: execFile('SELECTED:/tmp/x\n') });
    assert.equal(res.ok, false, platform);
    assert.equal(res.status, 409, platform);
    assert.equal(typeof res.error, 'string');
  }
  assert.equal(calls.length, 0);

  // Selected folder on win32 passes initialDir in env only.
  const initialDir = "C:\\Users\\ada\\My 'Project'; calc";
  const picked = await pickFolderDialog({
    platform: 'win32',
    initialDir,
    env: { SystemRoot: 'C:\\Windows' },
    execFile: execFile('SELECTED:C:\\Users\\ada\\chosen-app\r\n'),
  });
  assert.equal(picked.ok, true, picked.error);
  assert.equal(picked.canceled, false);
  assert.equal(picked.path, 'C:\\Users\\ada\\chosen-app');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.equal(calls[0].options.env.PLENI_INITIAL_DIR, initialDir);
  assert.equal(calls[0].args.join(' ').includes(initialDir), false, 'initialDir must never be interpolated into args');
  assert.equal(calls[0].args.join(' ').includes('calc'), false);

  // Canceled dialog on win32.
  const canceled = await pickFolderDialog({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    execFile: execFile('CANCELED\r\n'),
  });
  assert.equal(canceled.ok, true, canceled.error);
  assert.equal(canceled.canceled, true);
  assert.equal(canceled.path, null);
});

// ---- HTTP tests: GET /api/folders & POST /api/folders/pick ----

test('GET /api/folders allows localhost, Tailscale, and Wi-Fi, and rejects unauth (401), spoofed headers (403), and demo (409)', async (t) => {
  const root = tempDir(t);
  const sub = path.join(root, 'repo-one');
  fs.mkdirSync(sub);

  const wf = await wifiPhone(t, { settings: TAILSCALE });
  const encoded = encodeURIComponent(root);

  const localRes = await request(wf.port, { path: `/api/folders?path=${encoded}` });
  assert.equal(localRes.status, 200, localRes.text);
  assert.equal(localRes.json.current, root);
  assert.ok(localRes.json.entries.some((f) => f.name === 'repo-one'));

  const tsRes = await request(wf.port, { path: `/api/folders?path=${encoded}`, headers: FROM_LAPTOP });
  assert.equal(tsRes.status, 200, tsRes.text);
  assert.equal(tsRes.json.current, root);

  const wifiRes = await request(wf.wifi, { path: `/api/folders?path=${encoded}`, headers: wf.phone });
  assert.equal(wifiRes.status, 200, wifiRes.text);
  assert.equal(wifiRes.json.current, root);

  assert.equal((await request(wf.port, { path: `/api/folders?path=${encodeURIComponent('relative/path')}` })).status, 400);
  assert.equal((await request(wf.port, { path: `/api/folders?path=${encodeURIComponent(path.join(root, 'missing'))}` })).status, 404);

  assert.equal((await request(wf.port, { path: `/api/folders?path=${encoded}`, headers: { cookie: undefined } })).status, 401);
  assert.equal((await request(wf.wifi, { path: `/api/folders?path=${encoded}`, headers: { host: `127.0.0.1:${wf.wifi}`, cookie: keyCookie(wf.wifi) } })).status, 401);
  assert.equal((await request(wf.port, { path: `/api/folders?path=${encoded}`, headers: { 'x-forwarded-for': '100.64.0.7' } })).status, 403);
  assert.equal((await request(wf.port, { path: `/api/folders?path=${encoded}`, headers: { 'tailscale-user-login': 'ada@example.com' } })).status, 403);
  assert.equal((await request(wf.port, { method: 'POST', path: '/api/folders' })).status, 405);

  const demo = await startFoldersServer(t, { demo: true });
  const demoRes = await request(demo.port, { path: `/api/folders?path=${encoded}` });
  assert.equal(demoRes.status, 409);
  assert.equal(typeof demoRes.json.error, 'string');
});

test('POST /api/folders/pick allows localhost only, blocks Tailscale/Wi-Fi/spoofed (403), unauth (401), and demo (409)', async (t) => {
  const pickedPath = 'C:\\Users\\ada\\picked-project';
  const pickCalls = [];
  const wf = await wifiPhone(t, {
    settings: TAILSCALE,
    platform: 'win32',
    folderPicker: async (opts) => {
      pickCalls.push(opts);
      return { ok: true, canceled: false, path: pickedPath };
    },
  });

  // Localhost allowed.
  const localRes = await pageReq(wf.port, '/api/folders/pick', { path: 'C:\\Users\\ada' });
  assert.equal(localRes.status, 200, localRes.text);
  assert.equal(localRes.json.path, pickedPath);
  assert.equal(pickCalls.length, 1);
  assert.equal(pickCalls[0].initialDir, 'C:\\Users\\ada');

  // Remote Tailscale & Wi-Fi refused with 403 (cannot open native dialog remotely).
  assert.equal((await pageReq(wf.port, '/api/folders/pick', {}, FROM_LAPTOP)).status, 403);
  assert.equal((await pageReq(wf.wifi, '/api/folders/pick', {}, wf.phone)).status, 403);

  // Unauthenticated & spoofed headers & wrong method.
  assert.equal((await pageReq(wf.port, '/api/folders/pick', {}, { cookie: undefined })).status, 401);
  assert.equal((await pageReq(wf.port, '/api/folders/pick', {}, { 'x-forwarded-for': '100.64.0.7' })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/folders/pick', {}, { 'tailscale-user-login': 'ada@example.com' })).status, 403);
  assert.equal((await pageReq(wf.port, '/api/folders/pick', {}, { 'x-pleni': undefined })).status, 403);
  assert.equal((await request(wf.port, { path: '/api/folders/pick' })).status, 405);
  assert.equal(pickCalls.length, 1);

  // Demo mode blocked with 409.
  const demo = await startFoldersServer(t, { demo: true, platform: 'win32' });
  const demoRes = await pageReq(demo.port, '/api/folders/pick', {});
  assert.equal(demoRes.status, 409);
  assert.equal(typeof demoRes.json.error, 'string');
});
