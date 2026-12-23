// HTTP server: a strict host gate, safe headers, the page files and the JSON API.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanOrchestrator,
  cleanSettings,
  isNodeKey,
  isRelayKey,
  loadSettings,
  renameWithRetry,
  resolveRoots,
  saveSettings as saveSettingsFile,
  settingsFile,
} from './config.js';
import { stripBom } from './jsonl.js';
import { snapshotTag } from './model.js';
import { githubRepo } from './repos.js';
import { openLimits, openSession } from './open.js';
import { newAgent } from './newagent.js';
import { GITHUB_MESSAGES, createGithub } from './github.js';
import { MODELS_MESSAGES, createModelSaver, readClaudeModels, readCodexModels } from './models.js';
import { demoClaudeModels, demoGithub, demoModels, demoUsage } from './demo.js';
import { createSender, sendLogFile } from './send.js';
import {
  ANSWER_MESSAGES,
  HOOK_HEADER,
  HOOK_PATH,
  NO_DECISION,
  askKey,
  askView,
  createAsks,
  createHookSaver,
  hookKeyFile,
  hookKeyMatches,
  loadOrCreateHookKey,
  readHookSetup,
} from './answers.js';
import { createLan, isHomeAddress } from './lan.js';
import { SIGNIN_MESSAGES, createSignin, deviceName } from './signin.js';
import { createUsage } from './usage.js';
import { DISPATCH_MESSAGES, createTaskDispatcher, listMailboxes } from './dispatch.js';
import { listFolders, pickFolderDialog } from './folders.js';
import { FIXED_LAB_BOXES, createWorkspace } from './workspace.js';

const BIND_HOST = '127.0.0.1';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOOPBACK = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const DEVICE_ID = /^[A-Za-z0-9_-]{12}$/;
// Connections that came in on a home-network address (src/lan.js), whatever Host header they send.
const homeSockets = new WeakSet();
// Each server's state, so stopping Pleni can also stop its Wi-Fi listeners.
const apps = new WeakMap();
// A Tailscale machine name, <machine>.<tailnet>.ts.net, and a Tailscale login such as ada@example.com.
const TS_HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/;
const KNOCK_LOGIN = /^[^\s@]{1,128}@[^\s@]{1,125}$/;
const MAX_KNOCKS = 5;
const MAX_BODY_BYTES = 64 * 1024;
// A settings save holds the project list too: up to 100 folder paths and 100 repositories in all.
const MAX_SETTINGS_BYTES = 256 * 1024;
// A hook call holds the tool's whole input, which can be a large file Claude Code wants to write.
const MAX_HOOK_BYTES = 4 * 1024 * 1024;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const PACKAGE_FILE = new URL('../package.json', import.meta.url);
const APP_DIR = fileURLToPath(new URL('../', import.meta.url));
// A branch name in .git/HEAD: plain path parts, none starting with a dot (so never "..").
const GIT_REF = /^ref: (refs\/(?:(?!\.)[A-Za-z0-9._-]+\/)*(?!\.)[A-Za-z0-9._-]+)$/;
const GIT_SHA = /^[0-9a-f]{40}$/;

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src-elem 'self'",
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const BASE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

const JSON_TYPE = 'application/json; charset=utf-8';
const HTML_TYPE = 'text/html; charset=utf-8';

const PAGE_FILES = new Map([
  ['/', { dir: '', name: 'index.html', type: HTML_TYPE }],
  ['/app.js', { dir: '', name: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/qr.js', { dir: '', name: 'qr.js', type: 'text/javascript; charset=utf-8' }],
  ['/map-layout.js', { dir: '', name: 'map-layout.js', type: 'text/javascript; charset=utf-8' }],
  ['/find.js', { dir: '', name: 'find.js', type: 'text/javascript; charset=utf-8' }],
  ['/styles.css', { dir: '', name: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/favicon.ico', { dir: 'brand', name: 'favicon.ico', type: 'image/x-icon' }],
]);

const BRAND_NAME = /^[a-z0-9][a-z0-9._-]*\.(png|svg|ico|webp)$/;
// Names such as "nul.png" or "com1.svg" are devices, not files, on Windows.
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/;
const BRAND_TYPES = { png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', webp: 'image/webp' };
const API_GET = new Set([
  '/api/health',
  '/api/snapshot',
  '/api/session',
  '/api/devices',
  '/api/github',
  '/api/github/repos',
  '/api/models',
  '/api/usage',
  '/api/dispatch',
  '/api/relay',
  '/api/tasks',
  '/api/folders',
]);
// Only the health check answers without signing in: it says nothing but "Pleni is running". Signing
// in itself (POST /api/signin) is how a browser gets in.
const OPEN_API = new Set(['/api/health']);
const READ_ONLY = ['GET', 'HEAD'];
// The page address carries the key as "/?t=<key>" once; after that the browser sends it as a cookie.
const KEY_PARAM = 't';
const KEY_BYTES = 32;

const MESSAGES = {
  host: 'Pleni does not answer requests for this address.',
  noKey: 'Pleni needs you to sign in. Type Pleni\'s password, or open the full address Pleni printed when it started; the part after "?t=" is its key.',
  notFound: 'There is nothing here.',
  method: 'This kind of request is not allowed here.',
  badKey: 'That session key is not valid.',
  badSince: 'The "since" value must be a whole number.',
  noSession: 'Pleni could not find that session.',
  notPage: 'Settings can only be saved from the Pleni page.',
  notJson: 'Settings must be sent as JSON.',
  tooBig: 'The settings are too big to save.',
  badBody: 'Pleni could not read those settings.',
  saveFailed: 'Pleni could not save the settings.',
  reloadFailed: 'The settings were saved, but Pleni could not use them yet.',
  internal: 'Something went wrong inside Pleni.',
  badMove: 'Pleni could not read that move.',
  goneMove: 'That session is not on the map any more.',
  loopMove: 'A session cannot report to one of its own helpers.',
  moveRemote: 'Sign in from this computer, Tailscale, or your Wi-Fi to move tiles.',
  foldersRemote: 'Sign in from this computer, Tailscale, or your Wi-Fi to browse folders.',
  foldersDemo: 'Folder browsing is off in the demo.',
  pickLocal: 'The desktop folder window opens only on the host computer. Pick from the folder list below instead.',
  reposRemote: 'Sign in from this computer, Tailscale, or your Wi-Fi to list GitHub repositories.',
  taskNotFound: 'That task could not be found.',
  badDismiss: 'Pleni could not read which notice to dismiss.',
  badWatch: 'Pleni could not read that. Only a session or the relay can be watched.',
  badHide: 'Pleni could not read that. Only a Claude Code, Codex, Grok, Grok Bot or Antigravity CLI session can be hidden.',
  goneHide: 'That session is not on the map any more, so there is nothing to hide.',
  goneWatch: 'That tile is not on the map any more.',
  openRemote: 'A session can be opened in a window only on the computer that runs Pleni, not from another device.',
  newRemote: 'A new agent can be started only on the computer that runs Pleni, not from another device.',
  sendRemote: 'A message can be sent from Pleni only on the computer that runs it, not from another device.',
  relayRemote: 'Sign in from this computer, Tailscale, or your Wi-Fi to control the relay.',
  relayDemo: 'The mailbox relay is off in the demo.',
  hookRefused: 'Only Claude Code on this computer, with the secret Pleni gave it, may ask here.',
  badAnswering: 'Pleni could not read that. Only a main Claude Code session on the map can send its questions here.',
  goneAnswering: 'That session is not on the map any more.',
  mergeRemote: 'A pull request can be merged from Pleni only on the computer that runs it, not from another device.',
  devicesRemote: "Pleni's key and its list of devices show only on the computer that runs Pleni.",
  passwordRemote: "Pleni's password can be set only on the computer that runs Pleni, not from another device.",
  lanRemote: 'Wi-Fi access can be turned on or off only on the computer that runs Pleni, not from another device.',
  lanPassword: 'Set a password first. Phones and computers on your Wi-Fi sign in with it.',
  lanAddress: 'That is not one of this computer\'s home-network addresses now. Look again in Settings, then Devices.',
  lanNone: 'This computer is not on a Wi-Fi or home network now, so there is no address to open Pleni on.',
  keyOnWifi: "Pleni's key does not work on the Wi-Fi address, because that address has no padlock. Type Pleni's password instead.",
  lanDemo: 'The demo does not open to your Wi-Fi.',
  badRemove: 'Pleni could not read which device to sign out.',
  goneDevice: 'That device is not signed in any more.',
  hostPage: 'Pleni does not answer requests for this address yet.\n\nIf this is your own device: on the computer that runs Pleni, open Pleni, go to Settings, then Devices, and choose Allow next to this device. Then reload this page.\n',
  homePage: 'Pleni does not answer on this address now.\n\nOn the computer that runs Pleni, open Pleni, go to Settings, then Devices, and check that "Open Pleni on this Wi-Fi" is on. Then open the Wi-Fi address it shows there.\n',
};

// A new random key.
export function newKey() {
  return crypto.randomBytes(KEY_BYTES).toString('base64url');
}

const KEY_RE = /^[A-Za-z0-9_-]{16,}$/;
// Windows can hold a file for a moment, mostly just after you sign in (virus scanners, backup
// tools), so reading the key is tried again for about ten seconds before Pleni gives up.
const KEY_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const KEY_TRIES = 20;
const KEY_PAUSE_MS = 500;

// The key file sits next to the settings file.
export function keyFile(settingsPath) {
  return path.join(path.dirname(settingsPath), 'key');
}

// What the key file holds: { key }, { missing: true } when there is none yet, or
// { problem: 'damaged' | <error code> }. `read` and the waits are there for tests.
export function readKeyFile(file, { tries = KEY_TRIES, pause = KEY_PAUSE_MS, read = fs.readFileSync } = {}) {
  for (let attempt = 1; ; attempt++) {
    let text;
    try {
      text = read(file, 'utf8');
    } catch (err) {
      // ENOTDIR: a file stands where the folder should be, so there is no key file either.
      if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { missing: true };
      if (attempt < tries && KEY_RETRY_CODES.has(err?.code)) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
        continue;
      }
      return { problem: err?.code || 'unknown' };
    }
    const kept = String(text).trim();
    return KEY_RE.test(kept) ? { key: kept } : { problem: 'damaged' };
  }
}

// Why Pleni will not start with this key file. It stops instead of making a new key, because a
// new key would change its address on every device.
export function keyFileError(file, problem) {
  const text = problem === 'damaged'
    ? `Pleni's key file is damaged: ${file}\n` +
      'Pleni did not make a new key, because that would change its address. To make a new key on ' +
      'purpose, start Pleni once with --new-key. Each browser then needs the new key once.'
    : `Pleni could not read its key file (${problem}): ${file}\n` +
      'Pleni did not make a new key, so your bookmarks keep working. Try again in a minute. If this ' +
      'keeps happening, check that no other program holds that file.';
  const err = new Error(text);
  err.code = 'PLENI_KEY_FILE';
  return err;
}

// The key kept in the key file, so Pleni's address stays the same after a restart. Pleni makes a
// key only when there is none yet, or when `renew` asks for one (--new-key). A key file it cannot
// read, or that is damaged, is never replaced: that throws keyFileError. If a new key cannot be
// saved it still works, but only until Pleni stops: { key, saved: false }.
export function loadOrCreateKey(file, { renew = false, tries, pause } = {}) {
  if (!renew) {
    const found = readKeyFile(file, { tries, pause });
    if (found.key) return { key: found.key, saved: true };
    if (!found.missing) throw keyFileError(file, found.problem);
  }
  const key = newKey();
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, `${key}\n`, { mode: 0o600 });
    renameWithRetry(temp, file);
    return { key, saved: true };
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Nothing was written.
    }
    return { key, saved: false };
  }
}

// getSettings() -> { settings, file, roots }; saveSettings(clean) saves and returns the same shape.
// Without them, settings are read from and saved to the usual settings file.
// `key` is the secret every API request needs (see keyAllowed); a new one is made when it is left out.
// `platform` and `spawnProcess` are for Open in PowerShell (see src/open.js), `github` for live
// GitHub status (see src/github.js), `modelSaver` for the Models page (see src/models.js),
// `sender` for Send (see src/send.js), `usage` for the Usage popup (see src/usage.js),
// `workspace` for the relay workspace (see src/workspace.js), and `asks` and `hookSaver` for
// answering questions (see src/answers.js); tests replace them. `hookKey` is the secret Claude
// Code's hooks send; without it, no hook call is answered. `signin` keeps the password and the
// signed-in devices (src/signin.js; in memory only when left out), and `lanAddresses` and `lanPort`
// let tests stand in for this computer's Wi-Fi addresses and port (src/lan.js).
export function createServer({ store, getSettings, saveSettings, publicDir = PUBLIC_DIR, version = readVersion(), build = readBuild(), key = newKey(), platform = process.platform, spawnProcess = null, github = null, modelSaver = null, sender = null, asks = null, hookSaver = null, hookKey = null, signin = null, lanAddresses = null, lanPort = null, usage = null, dispatcher = null, workspace = null, folderLister = null, folderPicker = null, now = undefined }) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    throw new Error('The server key must be at least 16 letters, digits, "-" or "_".');
  }
  const fallback = getSettings && saveSettings ? null : fileSettings(settingsFile());
  const app = {
    store,
    publicDir,
    version,
    build,
    key,
    keyHash: hashKey(key),
    readSettings: getSettings ?? fallback.get,
    writeSettings: saveSettings ?? fallback.save,
    platform,
    spawnProcess,
    opens: openLimits(),
    github: github ?? createGithub(),
    models: modelSaver ?? createModelSaver(),
    sender: sender ?? createSender(spawnProcess ? { spawn: spawnProcess } : {}),
    dispatcher: dispatcher ?? createTaskDispatcher({ now, platform }),
    workspace: workspace ?? createWorkspace({ platform }),
    listFolders: folderLister ?? listFolders,
    pickFolder: folderPicker ?? pickFolderDialog,
    asks: null,
    hookSaver: hookSaver ?? createHookSaver(),
    hookKey: typeof hookKey === 'string' && hookKey ? hookKey : null,
    usage: null,
    knocks: new Map(),
    signin: signin ?? createSignin(),
    lan: null,
  };
  app.usage = usage ?? createUsage({
    getRoots: () => app.readSettings().roots,
    getSettings: () => app.readSettings().settings,
  });
  app.asks = asks ?? createAsks({ onChange: () => store.setAsks?.(app.asks.list()) });
  const answer = (req, res) => {
    handle(app, req, res).catch(() => {
      if (res.headersSent) res.destroy();
      else sendError(req, res, 500, MESSAGES.internal);
    });
  };
  const server = http.createServer(answer);
  // The Wi-Fi listeners answer the same way; their connections are marked, so the gates treat them
  // as other devices whatever they send.
  app.lan = createLan({
    makeServer: () => {
      const home = http.createServer(answer);
      home.on('connection', (socket) => homeSockets.add(socket));
      return home;
    },
    isOn: () => app.readSettings().settings?.remote?.lan === true && app.signin.passwordInfo().set && app.store.demo !== true,
    allowed: () => app.readSettings().settings?.remote?.lanAddresses ?? [],
    port: () => lanPort ?? server.address()?.port ?? 0,
    ...(lanAddresses ? { addresses: lanAddresses } : {}),
  });
  apps.set(server, app);
  server.on('listening', () => void app.lan.start());
  // No session waits for an answer from a Pleni that has stopped, and its Wi-Fi addresses close.
  server.on('close', () => {
    app.asks.close();
    void app.lan.close();
    void app.workspace?.close?.();
  });
  return server;
}

export async function start({ port, configFile, demo = false, open = false, renewKey = false } = {}) {
  const file = configFile ? path.resolve(configFile) : settingsFile();
  const appWorkspace = demo ? null : createWorkspace();
  const settings = fileSettings(file, appWorkspace ? appWorkspace.hqRoot : null);
  const first = settings.get();
  if (first.error) process.stderr.write(`${first.error}\n`);
  // Demo mode gets a throw-away key, so trying the demo never touches the real one. The key comes
  // first: a key file that cannot be used stops Pleni before anything else starts.
  const kept = demo ? { key: newKey(), saved: false } : loadOrCreateKey(keyFile(file), { renew: renewKey });
  const { key } = kept;
  if (appWorkspace) appWorkspace.ensure(first.settings);
  // The secret Claude Code's hooks send when Pleni answers questions (src/answers.js).
  const hookKey = demo ? null : loadOrCreateHookKey(hookKeyFile(file));
  // Loaded here, not at the top, so createServer works without the sources.
  const { createStore } = await import('./store.js');
  // Dismissed notices are kept next to the settings, so every device sees the same; the demo keeps
  // them only while it runs.
  const store = createStore({ settings: first.settings, roots: first.roots, demo, relay: demo || appWorkspace.installed, stateDir: demo ? null : path.dirname(file) });
  // The password and the signed-in devices sit next to the settings; the demo keeps its own in memory.
  const signin = demo ? createSignin() : createSignin({ file });
  const server = createServer({ store, getSettings: settings.get, saveSettings: settings.save, key, hookKey, signin, workspace: appWorkspace });
  try {
    await listen(server, port ?? first.settings.port);
  } catch (err) {
    await closeStore(store);
    throw err;
  }
  const url = `http://localhost:${server.address().port}/?${KEY_PARAM}=${key}`;
  let closing = null;
  const close = () => (closing ??= shutdown(server, store));
  if (open) openBrowser(url);
  const remote = demo ? [] : first.settings.remote.hosts.map((h) => `https://${h}/`);
  // The Wi-Fi addresses, once their listeners have started (when Wi-Fi access is on).
  const lan = apps.get(server).lan;
  await lan.refresh();
  return { server, url, key, keySaved: kept.saved, remote, home: lan.urls(), close };
}

// The command that opens a web page in the default browser, without a shell.
export function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]];
  if (platform === 'darwin') return ['open', [url]];
  return ['xdg-open', [url]];
}

// ---- request handling ----

async function handle(app, req, res) {
  const host = parseHost(req.headers.host);
  if (!hostAllowed(app, host, req, app.readSettings())) return refuseHost(app, req, res, host);
  const [pathname, query] = splitUrl(req.url);
  const methods = allowedMethods(pathname);
  if (!methods) return sendError(req, res, 404, MESSAGES.notFound);
  if (!methods.includes(req.method)) {
    return sendError(req, res, 405, MESSAGES.method, { Allow: methods.join(', ') });
  }
  // Claude Code's hooks cannot carry the page's key; they carry their own secret instead.
  if (pathname === HOOK_PATH) return postHook(app, req, res, host);
  if (pathname === '/api/signin') return postSignIn(app, req, res, host);
  const who = pathname.startsWith('/api/') && !OPEN_API.has(pathname) ? signedIn(app, req) : null;
  if (pathname.startsWith('/api/') && !OPEN_API.has(pathname) && !who) {
    return sendError(req, res, 401, MESSAGES.noKey);
  }
  if (req.method === 'POST') {
    if (pathname === '/api/signout') return postSignOut(app, req, res, host, who);
    if (pathname === '/api/password') return postPassword(app, req, res, host, who);
    if (pathname === '/api/lan') return postLan(app, req, res, host, who);
    if (pathname === '/api/devices') return postDevices(app, req, res, host, who);
    if (pathname === '/api/placement') return postPlacement(app, req, res, host, who);
    if (pathname === '/api/dismiss') return postDismiss(app, req, res, host);
    if (pathname === '/api/watch') return postWatch(app, req, res, host);
    if (pathname === '/api/hide') return postHide(app, req, res, host);
    if (pathname === '/api/open') return postOpen(app, req, res, host, who);
    if (pathname === '/api/new') return postNewAgent(app, req, res, host, who);
    if (pathname === '/api/send') return postSend(app, req, res, host, who);
    if (pathname === '/api/answer') return postAnswer(app, req, res, host, who);
    if (pathname === '/api/answering') return postAnswering(app, req, res, host, who);
    if (pathname === '/api/hooks') return postHooks(app, req, res, host, who);
    if (pathname === '/api/github/merge') return postMerge(app, req, res, host, who);
    if (pathname === '/api/models') return postModels(app, req, res, host, who);
    if (pathname === '/api/dispatch') return postDispatch(app, req, res, host, who);
    if (pathname === '/api/relay') return postRelay(app, req, res, host, who);
    if (pathname === '/api/tasks/update') return postTaskUpdate(app, req, res, host, who);
    if (pathname === '/api/tasks/state') return postTaskState(app, req, res, host, who);
    if (pathname === '/api/tasks/delete') return postTaskDelete(app, req, res, host, who);
    if (pathname === '/api/folders/pick') return postPickFolder(app, req, res, host, who);
    return postSettings(app, req, res, host, who);
  }
  if (pathname.startsWith('/brand/')) return sendBrand(app, req, res, pathname.slice('/brand/'.length));
  if (pathname === '/' && new URLSearchParams(query).has(KEY_PARAM)) return takeKey(app, req, res, query);
  if (PAGE_FILES.has(pathname)) return sendPageFile(app, req, res, PAGE_FILES.get(pathname));
  if (pathname === '/api/health') return sendJson(req, res, 200, { ok: true, version: app.version });
  if (pathname === '/api/snapshot') return sendSnapshot(app, req, res);
  if (pathname === '/api/session') return sendSession(app, req, res, new URLSearchParams(query));
  if (pathname === '/api/send') return sendSendInfo(app, req, res, host, who, new URLSearchParams(query));
  if (pathname === '/api/hooks') return sendHooks(app, req, res, host, who);
  if (pathname === '/api/devices') return sendDevices(app, req, res, host, who);
  if (pathname === '/api/github') return sendGithub(app, req, res, host, who, new URLSearchParams(query));
  if (pathname === '/api/github/repos') return sendGithubRepos(app, req, res, host, who, new URLSearchParams(query));
  if (pathname === '/api/models') return sendModels(app, req, res, host, who);
  if (pathname === '/api/usage') return sendUsage(app, req, res, new URLSearchParams(query));
  if (pathname === '/api/dispatch') return sendDispatch(app, req, res, host, who);
  if (pathname === '/api/relay') return sendRelay(app, req, res, host, who);
  if (pathname === '/api/tasks') return sendTaskDetail(app, req, res, host, who, new URLSearchParams(query));
  if (pathname === '/api/folders') return sendFolders(app, req, res, host, who, new URLSearchParams(query));
  return sendJson(req, res, 200, await settingsPayload(app, app.readSettings()));
}

function allowedMethods(pathname) {
  if (['/api/settings', '/api/models', '/api/send', '/api/hooks', '/api/devices', '/api/dispatch', '/api/relay'].includes(pathname)) return ['GET', 'HEAD', 'POST'];
  if (['/api/placement', '/api/dismiss', '/api/watch', '/api/hide', '/api/open', '/api/new', '/api/github/merge', '/api/answer', '/api/answering', '/api/signin', '/api/signout', '/api/password', '/api/lan', '/api/tasks/update', '/api/tasks/state', '/api/tasks/delete', '/api/folders/pick', HOOK_PATH].includes(pathname)) return ['POST'];
  if (PAGE_FILES.has(pathname) || API_GET.has(pathname)) return READ_ONLY;
  if (/^\/brand\/[^/]+$/.test(pathname)) return READ_ONLY;
  return null;
}

// The raw path is matched as it is: no decoding and no dot-segment clean-up, so tricks such as
// "/brand/%2e%2e/x" or "/brand/../x" never reach a file.
function splitUrl(url = '') {
  const mark = url.indexOf('?');
  return mark === -1 ? [url, ''] : [url.slice(0, mark), url.slice(mark + 1)];
}

// ---- host gate ----

function parseHost(value) {
  if (typeof value !== 'string') return null;
  const host = value.trim().toLowerCase();
  const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/.exec(host);
  return match ? { host, name: match[1] } : null;
}

// Only the loopback names, or a listed remote name reached by a listed Tailscale login. A
// connection on a Wi-Fi address may use only that address itself. Checking the Host header this
// way also blocks DNS rebinding: a web page cannot make its own name point at this computer.
function hostAllowed(app, host, req, state) {
  if (!host) return false;
  if (homeSockets.has(req.socket)) return host.name === plainAddress(req.socket.localAddress) && app.lan.serving(host.name);
  if (LOCAL_HOSTS.has(host.name)) return true;
  const remote = state?.settings?.remote ?? {};
  const hosts = lowerList(remote.hosts);
  if (!hosts.includes(host.name) && !hosts.includes(host.host)) return false;
  const login = req.headers['tailscale-user-login'];
  return typeof login === 'string' && lowerList(remote.tailscaleUsers).includes(login.trim().toLowerCase());
}

// A turned-away visit through Tailscale is kept (in memory, the last few), so Settings can offer to
// allow that device. A browser that opens a page gets plain words; the API keeps its JSON error.
function refuseHost(app, req, res, host) {
  // Anyone on the Wi-Fi can send Tailscale's headers, so only a visit to 127.0.0.1 (which tailscale
  // serve passes on) can be a turned-away Tailscale device.
  if (!homeSockets.has(req.socket)) noteKnock(app, host, req);
  if (String(req.url ?? '').startsWith('/api/')) return sendError(req, res, 403, MESSAGES.host);
  const page = homeSockets.has(req.socket) ? MESSAGES.homePage : MESSAGES.hostPage;
  return send(req, res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, page);
}

// "::ffff:192.168.1.5" (IPv4 in IPv6 form) -> "192.168.1.5".
function plainAddress(address) {
  return typeof address === 'string' && address.startsWith('::ffff:') ? address.slice(7) : address;
}

// Only a visit that came through Tailscale counts: a <machine>.<tailnet>.ts.net name, which no web
// site can point at this computer, and the Tailscale login that Tailscale adds.
function noteKnock(app, host, req, now = Date.now()) {
  const login = req.headers['tailscale-user-login'];
  if (!host || !TS_HOST.test(host.name) || typeof login !== 'string') return;
  const who = login.trim().toLowerCase();
  if (!KNOCK_LOGIN.test(who)) return;
  const id = `${host.name}|${who}`;
  app.knocks.delete(id);
  app.knocks.set(id, { host: host.name, login: who, at: now });
  while (app.knocks.size > MAX_KNOCKS) app.knocks.delete(app.knocks.keys().next().value);
}

function lowerList(list) {
  return Array.isArray(list) ? list.filter((item) => typeof item === 'string').map((item) => item.toLowerCase()) : [];
}

// ---- key gate ----
// The host gate stops web sites, but any program or other account on this computer can reach
// 127.0.0.1 and send any header it likes, including Tailscale's. So every API request must also
// carry Pleni's key, which only the person who started Pleni has seen, or the pass of a device
// that signed in with the password (src/signin.js).

// One cookie name per port, so two Plenis on one computer do not overwrite each other's key.
function cookieName(req) {
  return `pleni-${req.socket.localPort}`;
}

function hashKey(text) {
  return crypto.createHash('sha256').update(String(text)).digest();
}

// Hashing first gives two buffers of the same length, so the comparison takes the same time
// whatever the guess is.
function keyMatches(app, text) {
  return typeof text === 'string' && text.length > 0 && crypto.timingSafeEqual(hashKey(text), app.keyHash);
}

// 'key', the signed-in device ({ id, name, ... }) whose pass the cookie holds, or null. On a Wi-Fi
// address only a device's pass works: the address has no padlock, and the key, unlike a pass,
// cannot be signed out.
function signedIn(app, req) {
  const value = readCookie(req.headers.cookie, cookieName(req));
  if (!homeSockets.has(req.socket) && keyMatches(app, value)) return 'key';
  return app.signin.findDevice(value);
}

// The key itself, or a pasted sign-in link that holds it ("...?t=<key>").
function keyInText(app, text) {
  const t = text.trim();
  if (keyMatches(app, t)) return true;
  const m = /(?:^|[?&])t=([A-Za-z0-9_-]{16,})(?:[&#]|$)/.exec(t);
  return !!m && keyMatches(app, m[1]);
}

function passCookie(req, value, seconds = COOKIE_SECONDS) {
  return `${cookieName(req)}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Strict`;
}

function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const mark = part.indexOf('=');
    if (mark !== -1 && part.slice(0, mark).trim() === name) return part.slice(mark + 1).trim();
  }
  return null;
}

// "/?t=<key>": a right key becomes a cookie the page's own scripts cannot read (HttpOnly) and that
// other sites cannot make the browser send (SameSite=Strict). It lasts a year, so a device signs in
// once while the key stays the same. Either way the browser is sent on to "/", so the key does not
// stay in the address bar.
const COOKIE_SECONDS = 365 * 24 * 60 * 60;
function takeKey(app, req, res, query) {
  const headers = { Location: '/' };
  const right = keyMatches(app, new URLSearchParams(query).get(KEY_PARAM));
  if (right && !homeSockets.has(req.socket)) headers['Set-Cookie'] = passCookie(req, app.key);
  return send(req, res, 303, headers, '');
}

// The sign-in box: { secret }, Pleni's password, or its key (or a sign-in link that holds it). Either
// way the browser gets a pass of its own in its cookie, which Settings lists and can sign out. Every
// wrong try counts toward the wait (src/signin.js); the key always works.
async function postSignIn(app, req, res, host) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const secret = typeof body.secret === 'string' ? body.secret : '';
  const isKey = keyInText(app, secret);
  if (isKey && homeSockets.has(req.socket)) return sendError(req, res, 401, MESSAGES.keyOnWifi);
  let via = 'key';
  if (!isKey) {
    const result = await app.signin.checkPassword(secret);
    if (!result.ok) return sendError(req, res, result.status, result.error, result.wait ? { 'Retry-After': String(result.wait) } : {});
    via = 'password';
  }
  const { pass } = app.signin.addDevice({ name: deviceName(req.headers['user-agent']), via });
  return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': passCookie(req, pass) });
}

// Sign out this browser: its pass stops working at once, and its cookie is cleared.
async function postSignOut(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  if (who && who !== 'key') app.signin.removeDevice(who.id);
  return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': passCookie(req, '', 0) });
}

// ---- static files ----

async function sendPageFile(app, req, res, entry) {
  const body = await readInside(path.join(app.publicDir, entry.dir), entry.name);
  if (!body) return sendError(req, res, 404, MESSAGES.notFound);
  const headers = { 'Content-Type': entry.type };
  if (entry.type === HTML_TYPE) headers['Content-Security-Policy'] = CSP;
  return send(req, res, 200, headers, body);
}

async function sendBrand(app, req, res, name) {
  const match = BRAND_NAME.exec(name);
  if (!match || WINDOWS_DEVICE.test(name)) return sendError(req, res, 404, MESSAGES.notFound);
  const body = await readInside(path.join(app.publicDir, 'brand'), name);
  if (!body) return sendError(req, res, 404, MESSAGES.notFound);
  return send(req, res, 200, { 'Content-Type': BRAND_TYPES[match[1]] }, body);
}

// Reads `name` only if, after following links, it is a plain file directly inside `dir`.
async function readInside(dir, name) {
  try {
    const [realDir, realFile] = await Promise.all([
      fs.promises.realpath(dir),
      fs.promises.realpath(path.join(dir, name)),
    ]);
    if (path.dirname(realFile) !== realDir) return null;
    const stat = await fs.promises.stat(realFile);
    return stat.isFile() ? await fs.promises.readFile(realFile) : null;
  } catch {
    return null;
  }
}

// ---- API ----

// Uses the JSON and ETag the store already made, when it made them.
async function sendSnapshot(app, req, res) {
  const snap = await app.store.snapshot();
  // A held plan or prompt the person answered in the session's own window is let go; the next
  // snapshot no longer shows it.
  app.asks.settle(snap?.nodes);
  const body = typeof snap?.json === 'string' ? snap.json : JSON.stringify(snap ?? null);
  const etag = typeof snap?.etag === 'string' ? snap.etag : snapshotTag(snap);
  // The page shows which Pleni answers, and notices when an update has restarted it.
  const about = { 'X-Pleni-Version': app.version, ...(app.build ? { 'X-Pleni-Build': app.build } : {}) };
  if (etagMatches(req.headers['if-none-match'], etag)) return send(req, res, 304, { ETag: etag, ...about });
  return send(req, res, 200, { 'Content-Type': JSON_TYPE, ETag: etag, ...about }, body);
}

function etagMatches(header, etag) {
  if (typeof header !== 'string') return false;
  const bare = (tag) => tag.trim().replace(/^W\//, '');
  return header.split(',').some((tag) => tag.trim() === '*' || bare(tag) === bare(etag));
}

async function sendSession(app, req, res, params) {
  const key = params.get('key');
  if (!isNodeKey(key)) return sendError(req, res, 400, MESSAGES.badKey);
  const sinceText = params.get('since');
  let since = null;
  if (sinceText !== null && sinceText !== '') {
    if (!/^\d{1,15}$/.test(sinceText)) return sendError(req, res, 400, MESSAGES.badSince);
    since = Number(sinceText);
  }
  const detail = await app.store.detail(key, since);
  if (!detail) return sendError(req, res, 404, MESSAGES.noSession);
  return sendJson(req, res, 200, detail);
}

async function settingsPayload(app, state) {
  const snapshot = await app.store.snapshot();
  // Hidden sessions are not on the map, but Settings still names them.
  const all = [...(Array.isArray(snapshot?.nodes) ? snapshot.nodes : []), ...(Array.isArray(snapshot?.hiddenSessions) ? snapshot.hiddenSessions : [])];
  const nodes = all.map(({ key, title, platform, kind }) => ({ key, title, platform, kind }));
  return { settings: state.settings, file: state.file, roots: state.roots, nodes, platform: app.platform };
}

// The key cookie is checked before this. A web page on another site cannot add the X-Pleni header
// without the browser asking first, and that request is refused, so the header plus the Origin
// check also stops cross-site saves.
// Who may open Pleni from another device changes only on this computer, and Wi-Fi access only with
// its own switch (POST /api/lan), so another device keeps the remote settings as they are. The
// project list (names and folders on this computer) changes only on this computer too, and never in
// the demo, whose projects are made up.
async function postSettings(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host, MAX_SETTINGS_BYTES);
  if (body === undefined) return undefined;
  const clean = cleanSettings(body);
  const currentState = app.readSettings();
  const { remote, projectList } = currentState.settings;
  const allowed = Boolean(controlSession(app, host, req, currentState, who));
  clean.remote = allowed ? { ...clean.remote, lan: remote.lan, lanAddresses: remote.lanAddresses } : structuredClone(remote);
  if (!allowed || app.store.demo) clean.projectList = structuredClone(projectList);
  return saveAndReload(app, req, res, clean, (state) => settingsPayload(app, state));
}

// "Reports to" from the menu or a drag on the map: { key, reportsTo: node key | 'you' | null }.
// null goes back to automatic. It is saved as the person's choice for that session (people[key]).
async function postPlacement(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.moveRemote);
  const key = typeof body.key === 'string' ? body.key : '';
  const boss = body.reportsTo === null ? null : typeof body.reportsTo === 'string' ? body.reportsTo : undefined;
  const movable = (k) => isNodeKey(k) && k !== 'you' && !k.startsWith('project:') && !k.startsWith('tool:');
  const canBeBoss = (k) => k === 'you' || (isNodeKey(k) && !k.startsWith('tool:'));
  if (!movable(key) || boss === undefined || (boss !== null && !canBeBoss(boss))) {
    return sendError(req, res, 400, MESSAGES.badMove);
  }
  const nodes = new Map((app.store.snapshot()?.nodes ?? []).map((n) => [n.key, n]));
  const named = boss !== null && boss !== 'you';
  if (!nodes.has(key) || (named && !nodes.has(boss))) return sendError(req, res, 404, MESSAGES.goneMove);
  if (named && isUnder(nodes, boss, key)) return sendError(req, res, 400, MESSAGES.loopMove);
  const next = structuredClone(state.settings);
  const own = { ...(next.people[key] ?? {}) };
  if (boss === null) delete own.reportsTo;
  else own.reportsTo = boss;
  if (Object.keys(own).length) next.people[key] = own;
  else delete next.people[key];
  return saveAndReload(app, req, res, cleanSettings(next), () => ({ ok: true }));
}

// "Hide from the map" from a session's side panel: { key, hide: true } saves people[key].role =
// 'hidden', the same as Settings' Role "Hide it", and answers { ok: true, role } with the role it
// had before (null for none). Undo sends { key, hide: false, role } to put that role back. Hiding
// only changes Pleni's settings: no session file is touched.
const HIDE_KEY = /^(claude|codex|grok|grokbot|antigravity):/;
const UNHIDE_ROLES = new Set(['superintendent', 'coordinator', 'lead', 'worker']);
async function postHide(app, req, res, host) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const key = typeof body.key === 'string' ? body.key : '';
  const role = body.role ?? null;
  if (!isNodeKey(key) || !HIDE_KEY.test(key) || typeof body.hide !== 'boolean' || (role !== null && !UNHIDE_ROLES.has(role))) {
    return sendError(req, res, 400, MESSAGES.badHide);
  }
  const next = structuredClone(app.readSettings().settings);
  const own = { ...(next.people[key] ?? {}) };
  const before = own.role ?? null;
  if (body.hide) {
    const node = (app.store.snapshot()?.nodes ?? []).find((n) => n.key === key);
    if (!node) return sendError(req, res, 404, MESSAGES.goneHide);
    if (!['session', 'agent', 'reviewer'].includes(node.kind)) return sendError(req, res, 400, MESSAGES.badHide);
    own.role = 'hidden';
  } else if (before === 'hidden') {
    if (role) own.role = role;
    else delete own.role;
  }
  if (Object.keys(own).length) next.people[key] = own;
  else delete next.people[key];
  return saveAndReload(app, req, res, cleanSettings(next), () => ({ ok: true, role: body.hide && before !== 'hidden' ? before : null }));
}

// "Tell me if this stops working" from a tile's side panel: { key, watch: true | false }. Only a
// session or a relay (HQ's, a lone mailbox's, or a project mailbox's relay:<box>) can be watched;
// it is saved with the person's other choices (people[key]).
async function postWatch(app, req, res, host) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const key = typeof body.key === 'string' ? body.key : '';
  const relay = isRelayKey(key);
  const watchable = relay || (isNodeKey(key) && !['you', 'project:', 'mailbox:'].some((start) => key.startsWith(start)));
  if (!watchable || typeof body.watch !== 'boolean') return sendError(req, res, 400, MESSAGES.badWatch);
  const node = (app.store.snapshot()?.nodes ?? []).find((n) => n.key === key);
  if (!node) return sendError(req, res, 404, MESSAGES.goneWatch);
  if (relay ? node.kind !== 'relay' : !['session', 'agent', 'reviewer'].includes(node.kind)) return sendError(req, res, 400, MESSAGES.badWatch);
  const next = structuredClone(app.readSettings().settings);
  const own = { ...(next.people[key] ?? {}) };
  if (body.watch) own.watch = true;
  else delete own.watch;
  if (Object.keys(own).length) next.people[key] = own;
  else delete next.people[key];
  return saveAndReload(app, req, res, cleanSettings(next), () => ({ ok: true }));
}

// Dismiss a "Needs you" notice: { id: '<key>|<kind>', at: <its time> }, or { id, at: null } to
// bring it back. It stays hidden until something newer happens.
const NOTICE_ID = /^[^\s|\p{Cc}]{1,250}\|(needs|error|question|review|alert|paused|halted|note|stopped)$/u;
async function postDismiss(app, req, res, host) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const { id, at } = body;
  const time = at === null || (Number.isFinite(at) && at >= 0 && at <= 8.64e15);
  if (typeof id !== 'string' || !NOTICE_ID.test(id) || !time) return sendError(req, res, 400, MESSAGES.badDismiss);
  if (typeof app.store.dismiss !== 'function') return sendError(req, res, 500, MESSAGES.internal);
  app.store.dismiss(id, at);
  return sendJson(req, res, 200, { ok: true });
}

// Open in PowerShell: { key: 'claude:<session id>' | 'codex:<thread id>' }. src/open.js makes the
// other checks: the setting is on, Pleni runs on Windows, the session is on the map, and no other
// window has it open.
async function postOpen(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.openRemote);
  const result = await openSession({
    key: body.key,
    settings: state.settings,
    roots: state.roots ?? {},
    store: app.store,
    limits: app.opens,
    platform: app.platform,
    ...(app.spawnProcess ? { spawn: app.spawnProcess } : {}),
  });
  if (result.ok) return sendJson(req, res, 200, { ok: true });
  return sendError(req, res, result.status, result.error);
}

// New agent: { from: '<session key>', tool: 'claude' | 'codex', name }. Control sessions only;
// src/newagent.js makes the other checks.
async function postNewAgent(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.newRemote);
  const result = await newAgent({
    from: body.from,
    tool: body.tool,
    name: body.name,
    settings: state.settings,
    roots: state.roots ?? {},
    store: app.store,
    limits: app.opens,
    platform: app.platform,
    ...(app.spawnProcess ? { spawn: app.spawnProcess } : {}),
  });
  if (result.ok) return sendJson(req, res, 200, { ok: true });
  return sendError(req, res, result.status, result.error);
}

// Send a message: GET /api/send?key=<key> answers what the page shows before a send ({ problem,
// running, last, mode }), and POST /api/send { key, text, id } sends one message as a hidden turn of
// that session. Control sessions only; src/send.js makes the other checks. The message goes to the
// program's standard input and is not kept.
function sendSendInfo(app, req, res, host, who, params) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.sendRemote);
  const result = app.sender.info({ key: params.get('key'), settings: state.settings, store: app.store, platform: app.platform });
  if (result.ok) return sendJson(req, res, 200, result.info);
  return sendError(req, res, result.status, result.error);
}

async function postSend(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.sendRemote);
  const result = await app.sender.send({
    key: body.key,
    text: body.text,
    id: body.id,
    settings: state.settings,
    roots: state.roots ?? {},
    store: app.store,
    logFile: sendLogFile(state.file ?? settingsFile()),
    platform: app.platform,
  });
  if (result.ok) return sendJson(req, res, 200, result.repeat ? { ok: true, repeat: true } : { ok: true });
  return sendError(req, res, result.status, result.error);
}

// ---- answering questions (src/answers.js) ----

// A call from one of Claude Code's hooks. Only from this computer, with the secret Pleni gave the
// hooks. Pleni holds the question when the person answers for that session ("Answer its questions in
// Pleni") or when the turn is one Pleni sent, while answering is on and session text is shown; any
// other call gets no decision at once, so Claude Code asks in its own window as before.
async function postHook(app, req, res, host) {
  if (!app.hookKey || !isLocalRequest(host, req) || !hookKeyMatches(req.headers[HOOK_HEADER.toLowerCase()], app.hookKey)) {
    return sendError(req, res, 403, MESSAGES.hookRefused);
  }
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return sendError(req, res, 415, MESSAGES.notJson);
  if (Number(req.headers['content-length']) > MAX_HOOK_BYTES) return void sendTooBig(req, res);
  let raw;
  try {
    raw = await readBody(req, MAX_HOOK_BYTES);
  } catch (err) {
    if (err.code === 'TOO_BIG') return void sendTooBig(req, res);
    throw err;
  }
  let input = null;
  try {
    input = JSON.parse(stripBom(raw.toString('utf8')));
  } catch {
    // A call Pleni cannot read gets no decision.
  }
  const { settings } = app.readSettings();
  const key = askKey(input);
  const view = askView(input);
  const mine = key && (settings.people?.[key]?.answer === true || app.sender.running?.(key) === true);
  if (app.store.demo || settings.actions?.answers !== true || settings.content !== 'snippets' || !view || !mine) {
    return sendNoDecision(req, res);
  }
  const held = app.asks.hold({ key, input, view, waitMs: settings.answers.waitMinutes * 60 * 1000 });
  // Claude Code gave up on the call (its own time limit, or the turn ended): nobody waits any more.
  if (held.id) res.on('close', () => {
    if (!res.writableEnded) app.asks.release(held.id);
  });
  const body = await held.answer;
  if (res.destroyed || res.writableEnded) return undefined;
  return body === NO_DECISION ? sendNoDecision(req, res) : sendJson(req, res, 200, body);
}

// No decision: an empty answer, which Claude Code reads as a hook that says nothing, so the session
// asks in its own window (or, in a turn without a window, refuses what it would have asked).
function sendNoDecision(req, res) {
  send(req, res, 200, {}, '');
}

// The person's answer to a held question: { id, answer }, or { id, release: true } to let the
// session ask in its own window instead. Control sessions only.
async function postAnswer(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  if (!controlSession(app, host, req, app.readSettings(), who)) return sendError(req, res, 403, ANSWER_MESSAGES.remote);
  const result = body.release === true ? app.asks.release(body.id) : app.asks.answer(body.id, body.answer);
  if (result.ok) return sendJson(req, res, 200, { ok: true });
  return sendError(req, res, result.status, result.error);
}

// "Answer its questions in Pleni" for a main Claude Code session on the map: { key, on }. It is
// saved with the person's other choices (people[key].answer). Control sessions only.
const ANSWER_KEY = /^claude:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
async function postAnswering(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, ANSWER_MESSAGES.remote);
  const key = typeof body.key === 'string' ? body.key : '';
  if (!ANSWER_KEY.test(key) || typeof body.on !== 'boolean') return sendError(req, res, 400, MESSAGES.badAnswering);
  const node = (app.store.snapshot()?.nodes ?? []).find((n) => n.key === key);
  if (!node) return sendError(req, res, 404, MESSAGES.goneAnswering);
  if (node.kind !== 'session' || node.readOnly === true) return sendError(req, res, 400, MESSAGES.badAnswering);
  const next = structuredClone(state.settings);
  const own = { ...(next.people[key] ?? {}) };
  if (body.on) own.answer = true;
  else delete own.answer;
  if (Object.keys(own).length) next.people[key] = own;
  else delete next.people[key];
  return saveAndReload(app, req, res, cleanSettings(next), () => ({ ok: true }));
}

// Settings: whether Pleni's hooks are in Claude Code's settings.json, and the lines Connect adds.
// Control sessions only: it names a file on this computer.
function sendHooks(app, req, res, host, who) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, ANSWER_MESSAGES.hooksRemote);
  const base = { on: state.settings.actions?.answers === true, demo: app.store.demo === true, port: req.socket.localPort };
  if (app.store.demo) return sendJson(req, res, 200, { ...base, ok: true, error: null, file: null, found: false, connected: false, stale: false, lines: null });
  const setup = readHookSetup({ root: state.roots?.claude ?? null, port: req.socket.localPort, secret: app.hookKey ?? '' });
  return sendJson(req, res, 200, { ...base, ...setup });
}

// Connect ({ connect: true }) adds Pleni's hooks to Claude Code's settings.json, and Disconnect
// ({ connect: false }) takes them out; each keeps a copy of the file in Pleni's backups folder first.
// Answering is on only while connected.
async function postHooks(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, ANSWER_MESSAGES.hooksRemote);
  if (typeof body.connect !== 'boolean') return sendError(req, res, 400, MESSAGES.badBody);
  if (app.store.demo) return sendError(req, res, 409, ANSWER_MESSAGES.demo);
  if (body.connect && !app.hookKey) return sendError(req, res, 409, MESSAGES.hookRefused);
  const where = { root: state.roots?.claude ?? null, backupDir: path.join(path.dirname(state.file ?? settingsFile()), 'backups') };
  const result = body.connect
    ? app.hookSaver.connect({ ...where, port: req.socket.localPort, secret: app.hookKey })
    : app.hookSaver.disconnect(where);
  if (!result.ok) return sendError(req, res, result.status, result.error);
  if (!body.connect) app.asks.close();
  const next = structuredClone(state.settings);
  next.actions.answers = body.connect;
  return saveAndReload(app, req, res, cleanSettings(next), () => ({ ok: true, backup: result.backup ?? null }));
}

// Live pull request status for the GitHub repositories on the map, when settings.github.live is on.
// `merge` says whether this page may offer Merge: the setting is on and the request is an
// authorized control session. `?fresh=1` is the Look again button.
async function sendGithub(app, req, res, host, who, params) {
  const state = app.readSettings();
  const { github } = state.settings;
  const base = { on: github.live, merge: github.live && github.merge && Boolean(controlSession(app, host, req, state, who)), method: github.mergeMethod };
  if (!github.live) return sendJson(req, res, 200, { ...base, error: null, repos: [] });
  const repos = reposOnMap(app);
  const answer = app.store.demo ? demoGithub(repos) : await app.github.status({ repos, fresh: params.get('fresh') === '1' });
  return sendJson(req, res, 200, { ...base, ...answer });
}

// Merge: { repo: 'owner/name', number, head: '<commit id the page showed>' }. Control sessions only;
// src/github.js looks again and makes the other checks.
async function postMerge(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.mergeRemote);
  const { github } = state.settings;
  if (!github.live) return sendError(req, res, 403, GITHUB_MESSAGES.off);
  if (!github.merge) return sendError(req, res, 403, GITHUB_MESSAGES.mergeOff);
  if (app.store.demo) return sendError(req, res, 409, GITHUB_MESSAGES.demo);
  const result = await app.github.merge({
    repo: body.repo,
    number: body.number,
    head: body.head,
    method: github.mergeMethod,
    known: new Set(reposOnMap(app)),
  });
  if (result.ok) return sendJson(req, res, 200, { ok: true });
  return sendError(req, res, result.status, result.error);
}

// The Models page: { edit, here, demo, codex, claude }, what Codex's and Claude Code's settings say
// about models and effort (src/models.js). `edit` is settings.models.edit; saving works only when
// `here` (control session) is true as well.
function sendModels(app, req, res, host, who) {
  const state = app.readSettings();
  const base = { edit: state.settings.models?.edit === true, here: Boolean(controlSession(app, host, req, state, who)), demo: app.store.demo === true };
  if (app.store.demo) return sendJson(req, res, 200, { ...base, codex: demoModels(), claude: demoClaudeModels() });
  const codex = readCodexModels({ root: state.roots?.codex ?? null, seen: modelsOnMap(app.store, 'codex') });
  const claude = readClaudeModels({ root: state.roots?.claude ?? null, seen: modelsOnMap(app.store, 'claude') });
  return sendJson(req, res, 200, { ...base, codex, claude });
}

// The Usage popup: { demo, at, tools: { claude, codex, grok, grokbot, antigravity } }, tokens used in the
// last 7 days and Codex plan limits (src/usage.js). Read-only, so any signed-in device may read
// it. `?fresh=1` skips the 30-second reuse. The demo answers made-up numbers.
async function sendUsage(app, req, res, params) {
  if (app.store.demo) return sendJson(req, res, 200, { demo: true, ...demoUsage(Date.now()) });
  const answer = await app.usage.read({ fresh: params.get('fresh') === '1' });
  return sendJson(req, res, 200, { demo: false, ...answer });
}

// Save to Codex or Save to Claude Code: { app: 'codex' | 'claude', tag, sergeant?, worker?, types?,
// add? }. Control sessions only and with settings.models.edit on; src/models.js makes the other
// checks and keeps a copy of each file it changes, in a "backups" folder next to Pleni's settings.
async function postModels(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MODELS_MESSAGES.remote);
  if (state.settings.models?.edit !== true) return sendError(req, res, 403, MODELS_MESSAGES.off);
  if (app.store.demo) return sendError(req, res, 409, MODELS_MESSAGES.demo);
  const which = body.app === 'claude' ? 'claude' : 'codex';
  const result = app.models.save({
    app: which,
    root: state.roots?.[which] ?? null,
    backupDir: path.join(path.dirname(state.file ?? settingsFile()), 'backups'),
    tag: body.tag,
    changes: { sergeant: body.sergeant, worker: body.worker, types: body.types, add: body.add },
  });
  if (result.ok) return sendJson(req, res, 200, { ok: true, files: result.files, backups: result.backups });
  return sendError(req, res, result.status, result.error);
}

// The models of one tool's sessions on the map, most used first, leaving out Codex's reviewers.
function modelsOnMap(store, platform) {
  const count = new Map();
  for (const n of store.snapshot()?.nodes ?? []) {
    if (n?.platform !== platform || n.kind === 'reviewer' || typeof n.model !== 'string') continue;
    count.set(n.model, (count.get(n.model) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([model]) => model);
}

// The GitHub repositories of the sessions on the map (node.github, not counting reviewers), then
// every repository of each of the person's projects, in list order (so pull requests that cloud
// sessions opened in a project's repository show even when no session here works in it).
function reposOnMap(app) {
  const seen = new Set();
  const repos = [];
  const add = (repo) => {
    if (typeof repo !== 'string' || !repo) return;
    const low = repo.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    repos.push(repo);
  };
  for (const n of app.store.snapshot()?.nodes ?? []) {
    if (n && typeof n.github === 'string' && n.kind !== 'reviewer') add(n.github);
  }
  if (!app.store.demo) {
    for (const project of app.readSettings().settings.projectList ?? []) {
      for (const entry of project?.repos ?? []) add(entry?.repo);
      for (const f of project?.folders ?? []) {
        if (f && typeof f.path === 'string' && f.path) add(githubRepo(f.path, { platform: app.platform }));
      }
    }
  }
  return repos;
}

// What Settings shows under Devices, for control sessions: the Tailscale addresses, the key
// (hidden on plain HTTP Wi-Fi), the devices turned away lately (newest first, each with whether
// it is allowed now), the password, Wi-Fi access, and the signed-in devices.
function sendDevices(app, req, res, host, who) {
  const state = app.readSettings();
  const session = controlSession(app, host, req, state, who);
  if (!session) return sendError(req, res, 403, MESSAGES.devicesRemote);
  const { settings } = state;
  const hosts = lowerList(settings?.remote?.hosts);
  const logins = lowerList(settings?.remote?.tailscaleUsers);
  const knocks = [...app.knocks.values()].reverse().map((k) => ({ ...k, allowed: hosts.includes(k.host) && logins.includes(k.login) }));
  return sendJson(req, res, 200, {
    addresses: hosts.map((h) => `https://${h}/`),
    key: session === 'lan' ? null : app.key,
    knocks,
    password: app.signin.passwordInfo(),
    lan: app.lan.state(),
    devices: app.signin.devices(),
    devicesProblem: app.signin.devicesProblem(),
    demo: app.store.demo === true,
  });
}

// Sign out a device from Settings: { remove: '<device id>' }, or { remove: 'all' } for every one.
// Its pass stops working at once. Control sessions only.
async function postDevices(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  if (!controlSession(app, host, req, app.readSettings(), who)) return sendError(req, res, 403, MESSAGES.devicesRemote);
  const all = body.remove === 'all';
  if (!all && (typeof body.remove !== 'string' || !DEVICE_ID.test(body.remove))) return sendError(req, res, 400, MESSAGES.badRemove);
  const { removed, saved } = all ? app.signin.removeAllDevices() : app.signin.removeDevice(body.remove);
  if (!all && !removed) return sendError(req, res, 404, MESSAGES.goneDevice);
  if (!saved) return sendError(req, res, 500, SIGNIN_MESSAGES.removeUnsaved);
  return sendJson(req, res, 200, { ok: true, removed });
}

// Pleni's password: { password: '<new one>' } sets or changes it, { password: null } removes it, and
// { unlock: true } turns it back on after too many wrong tries. Control sessions only. Wi-Fi access
// needs a password, so it starts or stops with it.
async function postPassword(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  if (!controlSession(app, host, req, app.readSettings(), who)) return sendError(req, res, 403, MESSAGES.passwordRemote);
  let result;
  if (body.unlock === true) result = app.signin.unlock();
  else if (body.password === null) result = app.signin.removePassword();
  else if (typeof body.password === 'string') result = await app.signin.setPassword(body.password);
  else return sendError(req, res, 400, MESSAGES.badBody);
  if (!result.ok) return sendError(req, res, result.status, result.error);
  await app.lan.refresh();
  return sendJson(req, res, 200, { ok: true, password: app.signin.passwordInfo(), lan: app.lan.state() });
}

// "Open Pleni on this Wi-Fi": { on: true, address } adds one of this computer's home-network
// addresses (the likeliest one when left out) to remote.lanAddresses and turns remote.lan on;
// { on: false } turns it off and forgets the addresses. The Wi-Fi listeners start or stop with it.
// Control sessions only, never in the demo, and on only with a password.
async function postLan(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.lanRemote);
  if (typeof body.on !== 'boolean' || (body.address !== undefined && typeof body.address !== 'string')) return sendError(req, res, 400, MESSAGES.badBody);
  if (app.store.demo) return sendError(req, res, 409, MESSAGES.lanDemo);
  if (body.on && !app.signin.passwordInfo().set) return sendError(req, res, 409, MESSAGES.lanPassword);
  const next = structuredClone(state.settings);
  next.remote.lan = body.on;
  if (!body.on) next.remote.lanAddresses = [];
  else {
    const present = app.lan.present();
    const address = body.address ?? present[0]?.address;
    if (!address) return sendError(req, res, 409, MESSAGES.lanNone);
    if (!present.some((a) => a.address === address)) return sendError(req, res, 409, MESSAGES.lanAddress);
    next.remote.lanAddresses = [...next.remote.lanAddresses.filter((a) => a !== address), address];
  }
  return saveAndReload(app, req, res, cleanSettings(next), async () => {
    await app.lan.refresh();
    return { ok: true, lan: app.lan.state() };
  });
}

// ---- task dispatch (src/dispatch.js) ----

// Lists the mailboxes that can receive a new task, without exposing folder paths.
function sendDispatch(app, req, res, host, who) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  const listed = listMailboxes({ settings: state.settings, roots: state.roots, platform: app.platform });
  return sendJson(req, res, 200, {
    on: !app.store.demo,
    demo: app.store.demo === true,
    hq: listed.hq,
    boxes: (listed.boxes ?? []).map(({ id, name }) => ({ id, name })),
    error: listed.ok ? null : listed.error,
  });
}

// Writes one new task into the chosen mailbox.
async function postDispatch(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  if (app.store.demo) return sendError(req, res, 409, DISPATCH_MESSAGES.demo);
  const result = await app.dispatcher.dispatch({
    settings: state.settings,
    roots: state.roots,
    box: body.box,
    tool: body.tool,
    workerType: body.workerType,
    model: body.model,
    effort: body.effort,
    priority: body.priority,
    title: body.title,
    instructions: body.instructions,
    repoFolder: body.repoFolder,
  });
  if (result.ok) {
    await app.store.reload?.(state.settings, state.roots);
    return sendJson(req, res, 200, { ok: true, id: result.id, box: result.box, boxName: result.boxName, file: result.file });
  }
  return sendError(req, res, result.status, result.error);
}

// Reads one task's details and markdown files for the task drawer.
async function sendTaskDetail(app, req, res, host, who, params) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  const id = params.get('id') || '';
  const box = params.get('box') || '';
  if (app.store.demo) {
    const tasks = app.store.snapshot()?.tasks;
    const t = Array.isArray(tasks)
      ? tasks.find((item) => item && item.id === id && (!box || (item.box || 'hq') === box))
      : null;
    if (!t) return sendError(req, res, 404, MESSAGES.taskNotFound);
    return sendJson(req, res, 200, {
      ok: true,
      demo: true,
      task: {
        id: t.id,
        box: t.box || 'hq',
        boxName: t.boxName || 'HQ',
        title: t.title,
        state: t.state,
        priority: '3',
        tool: 'codex',
        workerType: '',
        model: '',
        effort: '',
        repoFolder: '',
        worktree: '',
        branch: '',
        instructions: 'Sample task in demo mode.',
        assignmentRaw: `# ${t.title}\n`,
        statusRaw: t.state ? `**Current state:** ${t.state}\n` : '',
        questionsRaw: '',
        handoffRaw: '',
        workerLogErr: '',
        workers: t.workers || [],
      },
    });
  }
  const result = await app.dispatcher.readTask({ settings: state.settings, roots: state.roots, box, id });
  if (result.ok) return sendJson(req, res, 200, result);
  return sendError(req, res, result.status, result.error);
}

// Updates a task's assignment details in its mailbox.
async function postTaskUpdate(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  if (app.store.demo) return sendError(req, res, 409, DISPATCH_MESSAGES.demo);
  const result = await app.dispatcher.updateTask({
    settings: state.settings,
    roots: state.roots,
    box: body.box,
    id: body.id,
    title: body.title,
    instructions: body.instructions,
    tool: body.tool,
    priority: body.priority,
    workerType: body.workerType,
    model: body.model,
    effort: body.effort,
    repoFolder: body.repoFolder,
  });
  if (result.ok) {
    await app.store.reload?.(state.settings, state.roots);
    return sendJson(req, res, 200, { ok: true, id: result.id, box: result.box, boxName: result.boxName });
  }
  return sendError(req, res, result.status, result.error);
}

// Changes a task's state in its mailbox.
async function postTaskState(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  if (app.store.demo) return sendError(req, res, 409, DISPATCH_MESSAGES.demo);
  const result = await app.dispatcher.setTaskState({
    settings: state.settings,
    roots: state.roots,
    box: body.box,
    id: body.id,
    state: body.state,
  });
  if (result.ok) {
    await app.store.reload?.(state.settings, state.roots);
    return sendJson(req, res, 200, { ok: true, id: result.id, box: result.box, state: result.state });
  }
  return sendError(req, res, result.status, result.error);
}

// Deletes one task folder or a batch of task folders from their mailboxes.
async function postTaskDelete(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, DISPATCH_MESSAGES.remote);
  if (app.store.demo) return sendError(req, res, 409, DISPATCH_MESSAGES.demo);
  if (Array.isArray(body.tasks)) {
    const result = await app.dispatcher.deleteTasks({
      settings: state.settings,
      roots: state.roots,
      tasks: body.tasks,
    });
    if (result.ok) {
      await app.store.reload?.(state.settings, state.roots);
      return sendJson(req, res, 200, result);
    }
    return sendError(req, res, result.status, result.error);
  }
  const result = await app.dispatcher.deleteTask({
    settings: state.settings,
    roots: state.roots,
    box: body.box,
    id: body.id,
  });
  if (result.ok) {
    await app.store.reload?.(state.settings, state.roots);
    return sendJson(req, res, 200, { ok: true, id: result.id, box: result.box });
  }
  return sendError(req, res, result.status, result.error);
}

// ---- folder and GitHub repo pickers (src/folders.js, src/github.js) ----

// Lists subfolders inside a path (or drives/home when blank) for picking project or task folders.
async function sendFolders(app, req, res, host, who, params) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.foldersRemote);
  if (app.store.demo) return sendError(req, res, 409, MESSAGES.foldersDemo);
  const result = await app.listFolders({ dir: params.get('path') ?? '', platform: app.platform });
  if (result.ok) return sendJson(req, res, 200, result);
  return sendError(req, res, result.status, result.error);
}

// Opens a desktop folder picker window on the host computer only.
async function postPickFolder(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  if (!who || !isLocalRequest(host, req)) return sendError(req, res, 403, MESSAGES.pickLocal);
  if (app.store.demo) return sendError(req, res, 409, MESSAGES.foldersDemo);
  const result = await app.pickFolder({ initialDir: typeof body.path === 'string' ? body.path : '', platform: app.platform });
  if (result.ok) return sendJson(req, res, 200, result);
  return sendError(req, res, result.status, result.error);
}

// Lists the person's GitHub repositories via gh (or sample entries in demo mode).
async function sendGithubRepos(app, req, res, host, who, params) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.reposRemote);
  if (app.store.demo) {
    return sendJson(req, res, 200, {
      ok: true,
      demo: true,
      at: Date.now(),
      repos: [
        { repo: '8west/billing-api', description: 'Billing service', private: false },
        { repo: '8west/web-app', description: 'Customer web app', private: true },
      ],
      error: null,
    });
  }
  return sendJson(req, res, 200, await app.github.repos({ fresh: params.get('fresh') === '1' }));
}

// ---- workspace relay control (src/workspace.js) ----

const RELAY_ACTIONS = new Set(['start', 'stop', 'clearHalt', 'checkTools', 'enroll']);

function demoRelayStatus(settings) {
  return {
    ok: true,
    demo: true,
    clone: true,
    supported: true,
    running: true,
    halted: false,
    orchestrator: settings.orchestrator,
    boxes: [
      { id: 'hq', name: 'HQ', tool: 'codex', running: true, pid: null, halted: false, haltReason: null, pending: 0, coordinator: true, planner: true },
      ...FIXED_LAB_BOXES.map((b) => ({ ...b, running: true, pid: null, halted: false, haltReason: null, pending: 0, coordinator: true, planner: false })),
    ],
    tools: {
      checkedAt: 0,
      items: [
        { id: 'codex', name: 'Codex', cmd: 'codex', installed: true, version: '0.170.0', signedIn: true, summary: 'Signed in with ChatGPT.', loginCommand: 'codex login', updateCommand: 'npm install -g @openai/codex@latest' },
        { id: 'claude', name: 'Claude Code', cmd: 'claude', installed: true, version: '2.1.0', signedIn: true, summary: 'Signed in with your Claude subscription.', loginCommand: 'claude auth login', updateCommand: 'claude update' },
        { id: 'antigravity', name: 'Antigravity', cmd: 'agy', installed: true, version: '1.5.0', signedIn: true, summary: 'Signed in to Antigravity.', loginCommand: 'agy', updateCommand: 'agy update' },
        { id: 'grok', name: 'Grok', cmd: 'grok', installed: true, version: '1.0.50', signedIn: true, summary: 'Signed in to Grok.', loginCommand: 'grok login', updateCommand: 'grok update' },
      ],
    },
  };
}

async function sendRelay(app, req, res, host, who) {
  const state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.relayRemote);
  if (app.store.demo) return sendJson(req, res, 200, demoRelayStatus(state.settings));
  return sendJson(req, res, 200, await app.workspace.status(state.settings));
}

async function postRelay(app, req, res, host, who) {
  const body = await readJsonPost(req, res, host);
  if (body === undefined) return undefined;
  let state = app.readSettings();
  if (!controlSession(app, host, req, state, who)) return sendError(req, res, 403, MESSAGES.relayRemote);
  const hasAction = body.action !== undefined;
  const hasOrch = body.orchestrator !== undefined;
  if (!hasAction && !hasOrch) return sendError(req, res, 400, MESSAGES.badBody);
  if (hasAction && (typeof body.action !== 'string' || !RELAY_ACTIONS.has(body.action))) {
    return sendError(req, res, 400, MESSAGES.badBody);
  }
  if (hasOrch && !isPlainObject(body.orchestrator)) return sendError(req, res, 400, MESSAGES.badBody);
  if (hasAction && app.store.demo) return sendError(req, res, 409, MESSAGES.relayDemo);

  if (hasOrch) {
    const next = structuredClone(state.settings);
    next.orchestrator = cleanOrchestrator({ ...next.orchestrator, ...body.orchestrator });
    try {
      state = (await app.writeSettings(cleanSettings(next))) ?? app.readSettings();
    } catch {
      return sendError(req, res, 500, MESSAGES.saveFailed);
    }
    try {
      await app.store.reload(state.settings, state.roots);
    } catch {
      return sendError(req, res, 500, MESSAGES.reloadFailed);
    }
    if (!app.store.demo) await app.workspace.ensure(state.settings);
  }

  if (!hasAction) {
    const status = app.store.demo ? demoRelayStatus(state.settings) : await app.workspace.status(state.settings);
    return sendJson(req, res, 200, status);
  }

  let result;
  if (body.action === 'start') result = await app.workspace.start(state.settings);
  else if (body.action === 'stop') result = await app.workspace.stop(state.settings);
  else if (body.action === 'checkTools') result = await app.workspace.checkTools(state.settings);
  else if (body.action === 'enroll') result = await app.workspace.enroll(state.settings);
  else result = await app.workspace.clearHalt(body.box === undefined || body.box === null ? 'all' : body.box, state.settings);

  if (result?.ok === false) return sendError(req, res, result.status, result.error);
  try {
    await app.store.reload?.(state.settings, state.roots);
  } catch {
    // Relay status already succeeded; snapshot refresh catches up on next poll.
  }
  return sendJson(req, res, 200, result);
}

// 'local', 'tailscale', 'lan', or null: whether a signed-in request may run control actions.
// Wi-Fi visits need a password device pass (never Pleni's key) from a home or loopback peer.
// Spoofed proxy headers on localhost return null.
function controlSession(app, host, req, state, who) {
  if (!who) return null;
  const remoteAddress = req.socket?.remoteAddress ?? '';
  if (homeSockets.has(req.socket)) {
    const local = plainAddress(req.socket?.localAddress);
    if (
      host &&
      host.name === local &&
      app.lan.serving(host.name) &&
      who !== 'key' &&
      (isHomeAddress(plainAddress(remoteAddress)) || LOOPBACK.test(remoteAddress))
    ) {
      return 'lan';
    }
    return null;
  }
  if (isLocalRequest(host, req)) return 'local';
  if (LOOPBACK.test(remoteAddress) && host && !LOCAL_HOSTS.has(host.name)) {
    const remote = state?.settings?.remote ?? {};
    const hosts = lowerList(remote.hosts);
    const login = req.headers['tailscale-user-login'];
    if (
      (hosts.includes(host.name) || hosts.includes(host.host)) &&
      typeof login === 'string' &&
      lowerList(remote.tailscaleUsers).includes(login.trim().toLowerCase())
    ) {
      return 'tailscale';
    }
  }
  return null;
}

// A hook call comes only from this computer: a request from another device or through a proxy is
// refused.
function isLocalRequest(host, req) {
  return !homeSockets.has(req.socket) && LOOPBACK.test(req.socket?.remoteAddress ?? '') && Boolean(host) && LOCAL_HOSTS.has(host.name) &&
    req.headers['tailscale-user-login'] === undefined && req.headers['x-forwarded-for'] === undefined;
}

// True when `key` is `top` or sits somewhere below it on the map.
function isUnder(nodes, key, top) {
  const seen = new Set();
  for (let at = key; at && !seen.has(at); at = nodes.get(at)?.parent ?? null) {
    if (at === top) return true;
    seen.add(at);
  }
  return false;
}

async function saveAndReload(app, req, res, clean, answer) {
  let state;
  try {
    state = (await app.writeSettings(clean)) ?? app.readSettings();
  } catch {
    return sendError(req, res, 500, MESSAGES.saveFailed);
  }
  try {
    await app.store.reload(state.settings, state.roots);
  } catch {
    return sendError(req, res, 500, MESSAGES.reloadFailed);
  }
  return sendJson(req, res, 200, await answer(state));
}

// The checks every change must pass: the X-Pleni header, the same origin, JSON and the size limit.
// On a failed check it sends the error itself and returns undefined.
async function readJsonPost(req, res, host, limit = MAX_BODY_BYTES) {
  const fail = (status, message) => void sendError(req, res, status, message);
  if (req.headers['x-pleni'] !== 'settings') return fail(403, MESSAGES.notPage);
  const origin = req.headers.origin;
  if (origin !== undefined && originHost(origin) !== host.host) return fail(403, MESSAGES.notPage);
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) return fail(415, MESSAGES.notJson);
  if (Number(req.headers['content-length']) > limit) return void sendTooBig(req, res);
  let raw;
  try {
    raw = await readBody(req, limit);
  } catch (err) {
    if (err.code === 'TOO_BIG') return void sendTooBig(req, res);
    throw err;
  }
  let body;
  try {
    body = JSON.parse(stripBom(raw.toString('utf8')));
  } catch {
    return fail(400, MESSAGES.badBody);
  }
  if (!isPlainObject(body)) return fail(400, MESSAGES.badBody);
  return body;
}

function originHost(origin) {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return null;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      req.removeAllListeners('data');
      req.resume();
      reject(Object.assign(new Error('body too big'), { code: 'TOO_BIG' }));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendTooBig(req, res) {
  req.resume();
  return sendError(req, res, 413, MESSAGES.tooBig, { Connection: 'close' });
}

// ---- responses ----

function send(req, res, status, headers, body) {
  const all = { ...BASE_HEADERS, ...headers };
  if (body !== undefined) all['Content-Length'] = Buffer.byteLength(body);
  res.writeHead(status, all);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function sendJson(req, res, status, value, headers = {}) {
  send(req, res, status, { 'Content-Type': JSON_TYPE, ...headers }, JSON.stringify(value));
}

function sendError(req, res, status, message, headers = {}) {
  sendJson(req, res, status, { error: message }, headers);
}

// ---- settings kept in a file ----

function fileSettings(file, defaultMailbox = null) {
  let state = null;
  const normalizeMailbox = (s) => {
    if (!defaultMailbox) return { settings: s, changed: false };
    if (s.sources?.mailbox?.root === null && s.sources?.mailbox?.enabled === true) return { settings: s, changed: false };
    const next = structuredClone(s);
    next.sources.mailbox = { enabled: true, root: null };
    return { settings: cleanSettings(next), changed: s.sources?.mailbox?.root !== null };
  };
  const get = () => {
    if (!state) {
      const loaded = loadSettings(file);
      const { settings, changed } = normalizeMailbox(loaded.settings);
      if (changed && !loaded.error) {
        try {
          saveSettingsFile(settings, file);
        } catch {
          // Non-fatal if settings file cannot be rewritten right now.
        }
      }
      state = {
        settings,
        file,
        roots: resolveRoots(settings, process.env, os.homedir(), process.platform, defaultMailbox),
        error: loaded.error,
      };
    }
    return state;
  };
  const save = (clean) => {
    const { settings } = normalizeMailbox(clean);
    const saved = saveSettingsFile(settings, file);
    state = {
      settings: saved,
      file,
      roots: resolveRoots(saved, process.env, os.homedir(), process.platform, defaultMailbox),
      error: null,
    };
    return state;
  };
  return { get, save };
}

// ---- start and stop ----

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen({ port, host: BIND_HOST });
  });
}

async function shutdown(server, store) {
  await apps.get(server)?.lan.close();
  await apps.get(server)?.workspace?.close?.();
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  await closeStore(store);
}

async function closeStore(store) {
  try {
    await store?.close?.();
  } catch {
    // Stopping anyway; there is nothing useful to do with this error.
  }
}

function openBrowser(url) {
  const [command, args] = browserCommand(url);
  const cannotOpen = () => process.stderr.write(`Pleni could not open your browser. Open ${url} yourself.\n`);
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', cannotOpen);
    child.unref();
  } catch {
    cannotOpen();
  }
}

function readVersion() {
  try {
    return JSON.parse(fs.readFileSync(PACKAGE_FILE, 'utf8')).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// The short id of the git commit Pleni runs from, when it runs from a git copy, so a person can tell
// one update from the next while the version number stays the same. Null otherwise (for example an
// npm install). It reads only .git/HEAD and the branch it names, in Pleni's own folder.
export function readBuild(dir = APP_DIR) {
  const git = path.join(dir, '.git');
  let head;
  try {
    head = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
  } catch {
    return null;
  }
  const ref = GIT_REF.exec(head);
  const sha = ref ? refSha(git, ref[1]) : head;
  return typeof sha === 'string' && GIT_SHA.test(sha) ? sha.slice(0, 7) : null;
}

// A branch's commit: its own file under refs/, else its line in packed-refs.
function refSha(git, ref) {
  try {
    return fs.readFileSync(path.join(git, ...ref.split('/')), 'utf8').trim();
  } catch {
    // Not a loose ref: look in packed-refs.
  }
  try {
    for (const line of fs.readFileSync(path.join(git, 'packed-refs'), 'utf8').split(/\r?\n/)) {
      const [sha, name] = line.trim().split(' ');
      if (name === ref) return sha;
    }
  } catch {
    // No packed-refs.
  }
  return null;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
