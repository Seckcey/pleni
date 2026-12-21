// Settings: defaults, cleaning, load/save, and where to find the session folders.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripBom } from './jsonl.js';
import { isIPv4 } from './lan.js';

export const DEFAULTS = deepFreeze({
  version: 1,
  port: 8790,
  displayName: 'You',
  titles: 'plain',
  content: 'snippets',
  groupBy: 'project',
  mapDensity: 'detailed',
  // The Map's AI tools button: a tile for each AI tool, with its sessions under it.
  toolTiles: false,
  // Watch-only mode: hides task dispatch, messaging, terminal launch, and merge controls.
  watchOnly: false,
  window: { activeMinutes: 10, recentHours: 24, staleMinutes: 30 },
  showReviewers: false,
  modelTiers: { senior: ['opus', 'fable', 'astra'], junior: ['sonnet', 'haiku', 'sol', 'luna', 'mini'] },
  sources: {
    claude: { enabled: true, root: null, roots: null },
    claudeDesktop: { enabled: true, root: null },
    codex: { enabled: true, root: null },
    grok: { enabled: true, root: null },
    grokbot: { enabled: true, root: null },
    antigravity: { enabled: true, root: null },
    mailbox: { enabled: true, root: null },
  },
  people: {},
  projects: {},
  // The Projects page: [{ id, name, folders: [{ path, label }], repos: [{ repo, label }] }]. Only this computer can change it.
  projectList: [],
  remote: { hosts: [], tailscaleUsers: [], lan: false, lanAddresses: [] },
  // Whether Pleni's hooks are in Claude Code's settings (answers: Connect and Disconnect in src/answers.js).
  actions: { answers: false },
  // What a message sent from Pleni may do: 'read' (read files and answer) or 'edit' (also change files in its folder).
  send: { mode: 'read' },
  // How long Pleni holds a question from Claude Code before the session asks in its own window.
  answers: { waitMinutes: 10 },
  // Live pull request status through the GitHub CLI (gh), and the Merge button (this computer only).
  github: { live: false, merge: false, mergeMethod: 'squash' },
  // The Models page may change the model and effort lines in Codex's and Claude Code's settings (this computer only).
  models: { edit: true },
  alerts: { stoppedMinutes: 15 }, // a watched tile counts as stopped after this long without work
  orchestrator: {
    plannerModel: 'gpt-5.4',
    plannerEffort: 'high',
    coordinatorModel: 'gpt-5.4',
    coordinatorEffort: 'high',
  },
});

const TITLES = ['plain', 'military', 'company'];
const CONTENT = ['snippets', 'none'];
const GROUP_BY = ['project', 'none'];
const MAP_DENSITY = ['detailed', 'compact'];
const ROLES = ['superintendent', 'coordinator', 'lead', 'worker', 'hidden'];
const MERGE_METHODS = ['squash', 'merge', 'rebase'];
const SEND_MODES = ['read', 'edit'];
const ORCHESTRATOR_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
const ORCHESTRATOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/;
const KNOWN_PLATFORMS = new Set(['win32', 'darwin', 'linux', 'freebsd', 'openbsd', 'sunos', 'aix']);
const RANGES = {
  port: [1024, 65535],
  activeMinutes: [1, 240],
  recentHours: [1, 720],
  staleMinutes: [5, 1440],
  stoppedMinutes: [1, 1440],
  waitMinutes: [1, 60],
};
const MAX_PEOPLE = 500;
const MAX_NAME = 80;
const MAX_PROJECTS = 200;
// The Projects page. A project holds up to 20 folders and 20 repositories, and all projects
// together up to 100 of each, so the whole list fits the 256 KB limit of a settings save.
const MAX_PROJECT_LIST = 50;
const MAX_PROJECT_FOLDER = 500;
const MAX_PROJECT_FOLDERS = 20;
const MAX_PROJECT_REPOS = 20;
const MAX_ALL_FOLDERS = 100;
const MAX_ALL_REPOS = 100;
const MAX_PART_LABEL = 40;
const MAX_CLAUDE_EXTRA_ROOTS = 10;
const CLAUDE_BILLINGS = ['api', 'plan'];
export const CLAUDE_LABELS = Object.freeze({
  plan: 'Ultra plan',
  api: 'Console (API credits)',
});
export const PROJECT_LIMITS = deepFreeze({
  projects: MAX_PROJECT_LIST,
  folders: MAX_PROJECT_FOLDERS,
  repos: MAX_PROJECT_REPOS,
  allFolders: MAX_ALL_FOLDERS,
  allRepos: MAX_ALL_REPOS,
  folderLength: MAX_PROJECT_FOLDER,
  label: MAX_PART_LABEL,
});
const PROJECT_ID = /^[a-z0-9]{8,32}$/;
const REPO_PATH = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const MAX_REMOTE = 20;
// The Wi-Fi addresses the person chose; an address changes on another network.
const MAX_LAN_ADDRESSES = 10;
const MAX_TIER_WORDS = 50;
const MAX_PATH = 4096;
const NODE_KEY = /^(claude|codex|grok|grokbot|antigravity):[0-9a-f-]{8,64}(\/[0-9a-z_-]{1,64})?$/;
// A mailbox worker run: mailbox:<task id>/W<n>, or mailbox:<box>:<task id>/W<n> in a project
// mailbox of an HQ, where <box> is the project's id (never "hq", which is HQ itself). It keeps no
// session file of its own. A task id never holds ':'.
const MAILBOX_KEY = /^mailbox:(?:(?!hq:)[a-z0-9][a-z0-9-]{0,39}:)?[A-Za-z0-9][A-Za-z0-9._-]{0,120}\/W\d{1,4}$/;
// The relay of a project mailbox: relay:<box>. HQ's own relay, or a lone mailbox's, is 'relay'.
const RELAY_KEY = /^relay:(?!hq$)[a-z0-9][a-z0-9-]{0,39}$/;
const CONTROL = /\p{Cc}/u;
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export function configDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const p = pathFor(platform);
  const own = envPath(env, 'PLENI_HOME', p);
  if (own) return own;
  if (platform === 'win32') return p.join(appData(env, home, p), 'pleni');
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'pleni');
  return p.join(envPath(env, 'XDG_CONFIG_HOME', p) || p.join(home, '.config'), 'pleni');
}

export function settingsFile(env = process.env, platform = process.platform, home = os.homedir()) {
  return pathFor(platform).join(configDir(env, platform, home), 'settings.json');
}

export function resolveRoots(settings, env = process.env, home = os.homedir(), platform = process.platform, defaultMailbox = null) {
  let homeDir = home;
  let plat = platform;
  if (KNOWN_PLATFORMS.has(homeDir) && typeof plat === 'string' && !KNOWN_PLATFORMS.has(plat)) {
    [plat, homeDir] = [homeDir, plat];
  }
  const p = pathFor(plat);
  const sources = isObject(settings?.sources) ? settings.sources : {};
  const pick = (name, fallback) => rootFor(sources[name]?.root, p) ?? fallback;
  const claude = pick('claude', envPath(env, 'CLAUDE_CONFIG_DIR', p) || p.join(homeDir, '.claude'));
  return {
    claude,
    claudeExtra: resolveClaudeExtra(sources, env, homeDir, plat, p, claude),
    claudeDesktop: pick('claudeDesktop', desktopRoot(env, plat, homeDir, p)),
    codex: pick('codex', envPath(env, 'CODEX_HOME', p) || p.join(homeDir, '.codex')),
    grok: pick('grok', envPath(env, 'GROK_HOME', p) || p.join(homeDir, '.grok')),
    grokbot: pick('grokbot', grokBotRoot(env, plat, homeDir, p)),
    // Antigravity CLI keeps its files in .gemini/antigravity-cli; no environment variable moves it.
    antigravity: pick('antigravity', p.join(homeDir, '.gemini', 'antigravity-cli')),
    mailbox: pick('mailbox', defaultMailbox),
  };
}

export function isNodeKey(s) {
  if (typeof s !== 'string') return false;
  if (s === 'you' || s === 'relay' || NODE_KEY.test(s) || MAILBOX_KEY.test(s) || RELAY_KEY.test(s)) return true;
  return s.startsWith('project:') && isProjectName(s.slice('project:'.length));
}

// A relay's tile: 'relay' (HQ's own, or a lone mailbox's) or 'relay:<box>' (a project mailbox's).
export function isRelayKey(s) {
  return s === 'relay' || (typeof s === 'string' && RELAY_KEY.test(s));
}

export function cleanSettings(raw) {
  const r = isObject(raw) ? raw : {};
  return {
    version: 1,
    port: cleanInt(r.port, DEFAULTS.port, RANGES.port),
    displayName: cleanText(r.displayName, 40) || DEFAULTS.displayName,
    titles: oneOf(r.titles, TITLES, DEFAULTS.titles),
    content: oneOf(r.content, CONTENT, DEFAULTS.content),
    groupBy: oneOf(r.groupBy, GROUP_BY, DEFAULTS.groupBy),
    mapDensity: oneOf(r.mapDensity, MAP_DENSITY, DEFAULTS.mapDensity),
    toolTiles: cleanBool(r.toolTiles, DEFAULTS.toolTiles),
    watchOnly: cleanBool(r.watchOnly, DEFAULTS.watchOnly),
    window: cleanWindow(r.window),
    showReviewers: cleanBool(r.showReviewers, DEFAULTS.showReviewers),
    modelTiers: cleanTiers(r.modelTiers),
    sources: cleanSources(r.sources),
    people: cleanPeople(r.people),
    projects: cleanProjects(r.projects),
    projectList: cleanProjectList(r.projectList),
    remote: cleanRemote(r.remote),
    actions: cleanActions(r.actions),
    send: { mode: oneOf(r.send?.mode, SEND_MODES, DEFAULTS.send.mode) },
    answers: { waitMinutes: cleanInt(r.answers?.waitMinutes, DEFAULTS.answers.waitMinutes, RANGES.waitMinutes) },
    github: cleanGithub(r.github),
    models: { edit: cleanBool(r.models?.edit, DEFAULTS.models.edit) },
    alerts: cleanAlerts(r.alerts),
    orchestrator: cleanOrchestrator(r.orchestrator),
  };
}

export function loadSettings(file = settingsFile()) {
  const fallback = (error) => ({ settings: cleanSettings({}), file, error });
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback(null);
    return fallback(`Pleni could not open the settings file (${err.code || 'unknown problem'}), so it is using the default settings.`);
  }
  let raw;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    return fallback('The settings file is damaged, so Pleni is using the default settings.');
  }
  if (!isObject(raw)) return fallback('The settings file does not hold settings, so Pleni is using the default settings.');
  return { settings: cleanSettings(raw), file, error: null };
}

export function saveSettings(settings, file = settingsFile()) {
  const clean = cleanSettings(settings);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    writeSynced(temp, `${JSON.stringify(clean, null, 2)}\n`);
    renameWithRetry(temp, file);
  } catch (err) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Keep the first error; it says what really went wrong.
    }
    throw err;
  }
  return clean;
}

// ---- cleaning helpers ----

function cleanWindow(raw) {
  const w = isObject(raw) ? raw : {};
  const d = DEFAULTS.window;
  return {
    activeMinutes: cleanInt(w.activeMinutes, d.activeMinutes, RANGES.activeMinutes),
    recentHours: cleanInt(w.recentHours, d.recentHours, RANGES.recentHours),
    staleMinutes: cleanInt(w.staleMinutes, d.staleMinutes, RANGES.staleMinutes),
  };
}

function cleanTiers(raw) {
  const t = isObject(raw) ? raw : {};
  return {
    senior: cleanList(t.senior, 40, MAX_TIER_WORDS, DEFAULTS.modelTiers.senior),
    junior: cleanList(t.junior, 40, MAX_TIER_WORDS, DEFAULTS.modelTiers.junior),
  };
}

function cleanSources(raw) {
  const s = isObject(raw) ? raw : {};
  const out = {};
  for (const name of ['claude', 'claudeDesktop', 'codex', 'grok', 'grokbot', 'antigravity']) {
    const src = isObject(s[name]) ? s[name] : {};
    out[name] = { enabled: cleanBool(src.enabled, DEFAULTS.sources[name].enabled), root: cleanRoot(src.root) };
    if (name === 'claude') out.claude.roots = cleanClaudeRoots(src.roots);
  }
  const m = isObject(s.mailbox) ? s.mailbox : {};
  out.mailbox = {
    enabled: cleanBool(m.enabled, DEFAULTS.sources.mailbox.enabled),
    root: cleanRoot(m.root),
  };
  return out;
}

function cleanClaudeRoots(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (out.length >= MAX_CLAUDE_EXTRA_ROOTS) break;
    const rawPath = isObject(item) ? item.path : item;
    const folder = cleanRoot(rawPath, MAX_PROJECT_FOLDER);
    if (!folder) continue;
    const key = process.platform === 'win32' || process.platform === 'darwin' || /^[a-z]:/i.test(folder) ? folder.toLowerCase() : folder;
    if (seen.has(key)) continue;
    seen.add(key);
    const billing = isObject(item) && CLAUDE_BILLINGS.includes(item.billing) ? item.billing : 'api';
    const label = (isObject(item) && cleanText(item.label, MAX_PART_LABEL)) || null;
    out.push({ path: folder, label, billing });
  }
  return out;
}

function cleanPeople(raw) {
  return cleanMap(raw, MAX_PEOPLE, isNodeKey, (value, key) => {
    const entry = {};
    const label = cleanText(value.label, 80);
    if (label) entry.label = label;
    if (ROLES.includes(value.role)) entry.role = value.role;
    // Who this session reports to, chosen by the person: a node key, project tile, or 'you'.
    const boss = typeof value.reportsTo === 'string' ? value.reportsTo.trim() : '';
    if (boss && boss !== key && isNodeKey(boss)) entry.reportsTo = boss;
    // "Tell me if this stops working" in the tile's side panel.
    if (value.watch === true) entry.watch = true;
    // "Answer its questions in Pleni" in a Claude Code session's side panel.
    if (value.answer === true) entry.answer = true;
    return entry;
  });
}

function cleanProjects(raw) {
  return cleanMap(raw, MAX_PROJECTS, isProjectName, (value) => {
    const entry = {};
    const label = cleanText(value.label, 80);
    if (label) entry.label = label;
    if (typeof value.hidden === 'boolean') entry.hidden = value.hidden;
    return entry;
  });
}

// The Projects page: a name, the folders on this computer and the GitHub repositories of a project.
// Each kept entry is exactly { id, name, folders: [{ path, label }], repos: [{ repo, label }] }.
// An older entry with one `folder` and one `repo` is read as lists of one. A bad or repeated
// folder or repository is left out; a project with no folder left is dropped.
export function cleanProjectList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  const room = { folders: MAX_ALL_FOLDERS, repos: MAX_ALL_REPOS };
  for (const item of raw) {
    if (out.length >= MAX_PROJECT_LIST) break;
    if (!isObject(item) || typeof item.id !== 'string' || !PROJECT_ID.test(item.id) || seen.has(item.id)) continue;
    const name = cleanText(item.name, MAX_NAME);
    if (!name) continue;
    const folders = cleanProjectFolders(listOrOne(item.folders, item.folder), Math.min(MAX_PROJECT_FOLDERS, room.folders));
    if (!folders.length) continue;
    const repos = cleanProjectRepos(listOrOne(item.repos, item.repo), Math.min(MAX_PROJECT_REPOS, room.repos));
    room.folders -= folders.length;
    room.repos -= repos.length;
    seen.add(item.id);
    out.push({ id: item.id, name, folders, repos });
  }
  return out;
}

// The new list, else the older single value as a list of one.
function listOrOne(list, one) {
  if (Array.isArray(list)) return list;
  return one === undefined || one === null ? [] : [one];
}

// Each folder is { path, label } (a plain string is a path with no label). `path` is an absolute
// path for this system, checked like a source root but at most 500 characters.
function cleanProjectFolders(list, max) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (out.length >= max) break;
    const raw = isObject(item) ? item.path : item;
    const folder = cleanRoot(raw, MAX_PROJECT_FOLDER);
    if (!folder || seen.has(folder)) continue;
    seen.add(folder);
    out.push({ path: folder, label: partLabel(item) });
  }
  return out;
}

// Each repository is { repo, label }, `repo` as owner/name (a plain string is one with no label).
// GitHub ignores case in names, so Example/App and example/app are the same one.
function cleanProjectRepos(list, max) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (out.length >= max) break;
    const raw = isObject(item) ? item.repo : item;
    const repo = typeof raw === 'string' && isRepoName(raw.trim()) ? raw.trim() : null;
    if (!repo || seen.has(repo.toLowerCase())) continue;
    seen.add(repo.toLowerCase());
    out.push({ repo, label: partLabel(item) });
  }
  return out;
}

// A short name for one folder or repository, such as the app it holds; null when there is none.
function partLabel(item) {
  return (isObject(item) && cleanText(item.label, MAX_PART_LABEL)) || null;
}

function isRepoName(value) {
  return REPO_PATH.test(value) && !value.split('/').some((part) => part === '.' || part === '..');
}

// Keeps up to `max` entries whose key is valid and whose cleaned value is not empty.
function cleanMap(raw, max, isKey, cleanEntry) {
  const out = {};
  if (!isObject(raw)) return out;
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= max) break;
    if (!isKey(key) || !isObject(value)) continue;
    const entry = cleanEntry(value, key);
    if (Object.keys(entry).length === 0) continue;
    // defineProperty, so a key such as "__proto__" stays a plain entry.
    Object.defineProperty(out, key, { value: entry, enumerable: true, writable: true, configurable: true });
    count++;
  }
  return out;
}

function cleanRemote(raw) {
  const r = isObject(raw) ? raw : {};
  return {
    hosts: cleanList(r.hosts, 253, MAX_REMOTE, []),
    tailscaleUsers: cleanList(r.tailscaleUsers, 254, MAX_REMOTE, []),
    lan: cleanBool(r.lan, DEFAULTS.remote.lan),
    // Pleni listens only on one of these that is also a home-network address of this computer now.
    lanAddresses: cleanList(r.lanAddresses, 15, MAX_LAN_ADDRESSES * 4, []).filter(isIPv4).slice(-MAX_LAN_ADDRESSES),
  };
}

function cleanActions(raw) {
  const a = isObject(raw) ? raw : {};
  return {
    answers: cleanBool(a.answers, DEFAULTS.actions.answers),
  };
}

function cleanGithub(raw) {
  const g = isObject(raw) ? raw : {};
  const d = DEFAULTS.github;
  return {
    live: cleanBool(g.live, d.live),
    merge: cleanBool(g.merge, d.merge),
    mergeMethod: oneOf(g.mergeMethod, MERGE_METHODS, d.mergeMethod),
  };
}

export function cleanOrchestrator(raw) {
  const o = isObject(raw) ? raw : {};
  const d = DEFAULTS.orchestrator;
  return {
    plannerModel: cleanModelName(o.plannerModel, d.plannerModel),
    plannerEffort: oneOf(o.plannerEffort, ORCHESTRATOR_EFFORTS, d.plannerEffort),
    coordinatorModel: cleanModelName(o.coordinatorModel, d.coordinatorModel),
    coordinatorEffort: oneOf(o.coordinatorEffort, ORCHESTRATOR_EFFORTS, d.coordinatorEffort),
  };
}

function cleanModelName(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return ORCHESTRATOR_MODEL.test(trimmed) ? trimmed : fallback;
}

function cleanAlerts(raw) {
  const a = isObject(raw) ? raw : {};
  return { stoppedMinutes: cleanInt(a.stoppedMinutes, DEFAULTS.alerts.stoppedMinutes, RANGES.stoppedMinutes) };
}

// A list of short lower-case words: no spaces, de-duplicated, at most `max` entries.
function cleanList(raw, maxLength, max, fallback) {
  if (!Array.isArray(raw)) return [...fallback];
  const words = raw
    .filter((item) => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item && item.length <= maxLength && !/[\s\p{Cc}]/u.test(item));
  return [...new Set(words)].slice(0, max);
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\p{Cc}+/gu, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : chars.slice(0, max).join('').trim();
}

function cleanInt(value, fallback, [min, max]) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function cleanBool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function oneOf(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function cleanRoot(value, max = MAX_PATH) {
  if (typeof value !== 'string') return null;
  const root = value.trim();
  if (!root || root.length > max || CONTROL.test(root)) return null;
  return path.isAbsolute(root) ? root : null;
}

function isProjectName(name) {
  const length = Array.from(name).length;
  return length >= 1 && length <= 120 && !CONTROL.test(name);
}

// ---- path helpers ----

function pathFor(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function envPath(env, name, p) {
  const value = env?.[name];
  if (typeof value !== 'string' || !value.trim()) return null;
  return p.resolve(value.trim());
}

function appData(env, home, p) {
  return envPath(env, 'APPDATA', p) || p.join(home, 'AppData', 'Roaming');
}

function desktopRoot(env, platform, home, p) {
  if (platform === 'win32') return p.join(appData(env, home, p), 'Claude');
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'Claude');
  return p.join(home, '.config', 'Claude');
}

function grokBotRoot(env, platform, home, p) {
  if (platform === 'win32') return p.join(appData(env, home, p), 'Grok Bot');
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'Grok Bot');
  return p.join(envPath(env, 'XDG_CONFIG_HOME', p) || p.join(home, '.config'), 'Grok Bot');
}

function rootFor(value, p) {
  if (typeof value !== 'string') return null;
  const root = value.trim();
  return root && p.isAbsolute(root) ? root : null;
}

function resolveClaudeExtra(sources, env, homeDir, plat, p, primaryRoot) {
  const nocase = plat === 'win32' || plat === 'darwin';
  const norm = (dir) => {
    const resolved = p.resolve(dir);
    return nocase || /^[a-z]:/i.test(resolved) ? resolved.toLowerCase() : resolved;
  };
  const seen = new Set(primaryRoot ? [norm(primaryRoot)] : []);
  const configured = sources.claude?.roots;
  let rawList;
  if (Array.isArray(configured)) {
    rawList = configured;
  } else if (typeof env?.PLENI_CLAUDE_ROOTS === 'string' && env.PLENI_CLAUDE_ROOTS.trim()) {
    const sep = plat === 'win32' || env.PLENI_CLAUDE_ROOTS.includes(';') ? ';' : ':';
    rawList = env.PLENI_CLAUDE_ROOTS.split(sep).map((s) => ({ path: s.trim(), label: null, billing: 'api' }));
  } else {
    rawList = [{ path: p.join(homeDir, '.claude-api'), label: CLAUDE_LABELS.api, billing: 'api' }];
  }
  const out = [];
  for (const item of rawList) {
    if (out.length >= MAX_CLAUDE_EXTRA_ROOTS) break;
    const rawPath = isObject(item) ? item.path : item;
    const folder = rootFor(rawPath, p);
    if (!folder) continue;
    const key = norm(folder);
    if (seen.has(key)) continue;
    seen.add(key);
    const billing = isObject(item) && item.billing === 'plan' ? 'plan' : 'api';
    const custom = isObject(item) ? cleanText(item.label, MAX_PART_LABEL) : '';
    const base = p.basename(folder);
    const label = custom || (billing === 'plan' ? CLAUDE_LABELS.plan : /^\.claude[-_]?api$/i.test(base) ? CLAUDE_LABELS.api : `Console (${base})`);
    out.push({ path: folder, label, billing });
  }
  return out;
}

// ---- file helpers ----

function writeSynced(file, text) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// On Windows a virus scanner or sync tool can hold the old file for a moment.
export function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (attempt >= 5 || !RETRY_CODES.has(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt);
    }
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepFreeze(value) {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}
