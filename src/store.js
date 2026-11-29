// Owns the sources, polls them when the page asks (at most every 2 seconds),
// and caches the snapshot with its ETag.
import fs from 'node:fs';
import path from 'node:path';
import { cleanSettings, isNodeKey, isRelayKey } from './config.js';
import { stripBom } from './jsonl.js';
import { createDemoSource, demoSettings } from './demo.js';
import { MAIL_READ_ID, buildSnapshot, personMailKeys, snapshotTag } from './model.js';
import { createAntigravitySource } from './sources/antigravity.js';
import { createClaudeSource } from './sources/claude.js';
import { createCodexSource } from './sources/codex.js';
import { createGeminiSource } from './sources/gemini.js';
import { createGrokSource } from './sources/grok.js';
import { createKimiSource } from './sources/kimi.js';
import { createMailboxesSource } from './sources/mailbox.js';

export const POLL_MS = 2000;

const FACTORIES = {
  claude: createClaudeSource,
  codex: createCodexSource,
  grok: createGrokSource,
  kimi: createKimiSource,
  gemini: createGeminiSource,
  antigravity: createAntigravitySource,
  // One folder: a lone mailbox, or an HQ and the project mailboxes it lists.
  mailbox: createMailboxesSource,
  demo: createDemoSource,
};
const NAMES = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok', kimi: 'Kimi Code', gemini: 'Gemini CLI', antigravity: 'Antigravity CLI', mailbox: 'the mailbox', demo: 'the demo' };
// The tools whose sessions Pleni reads; each has a source with the same poll()/detail() shape.
const TOOLS = ['claude', 'codex', 'grok', 'kimi', 'gemini', 'antigravity'];
// Settings that only change how the snapshot is drawn. Changing them keeps the
// sources, so they do not have to read every session file again.
const VIEW_ONLY = new Set(['displayName', 'titles', 'groupBy', 'toolTiles', 'modelTiers', 'people', 'projects', 'chain', 'remote', 'port', 'actions', 'send', 'answers', 'alerts', 'models', 'codexCloud']);
const DISMISSED_FILE = 'dismissed.json';
const MAX_DISMISSED = 1000;

// `factories` replaces the source constructors (tests use it to inject fake sources).
// `stateDir` is where dismissed notices are kept (next to the settings); without it they last
// only while Pleni runs, which is how the demo works. `platform` decides whether the Open in
// PowerShell button can work here (Windows only for now).
export function createStore({ settings, roots, demo = false, now = Date.now, factories = {}, stateDir = null, platform = process.platform } = {}) {
  const make = { ...FACTORIES, ...factories };
  let current = cleanSettings(settings);
  let currentRoots = { ...roots };
  let sources = {};
  let signature = null;
  let cache = null;
  let polled = null; // what the sources said for the cached snapshot
  let asks = []; // the questions Pleni holds for the person (src/answers.js)
  const dismissed = loadDismissed(stateDir);

  openSources();

  function openSources() {
    const next = demo ? 'demo' : JSON.stringify([currentRoots, sourceSettings(current)]);
    if (next === signature) return;
    closeSources();
    signature = next;
    sources = demo ? { demo: start('demo', { now }, null) } : openReal();
  }

  function openReal() {
    const config = current.sources;
    const r = currentRoots;
    const desktopRoot = config.claudeDesktop.enabled ? r.claudeDesktop ?? null : null;
    return {
      claude: config.claude.enabled ? start('claude', { root: r.claude, desktopRoot, settings: current, now }, r.claude) : null,
      codex: config.codex.enabled ? start('codex', { root: r.codex, settings: current, now }, r.codex) : null,
      grok: config.grok.enabled ? start('grok', { root: r.grok, settings: current, now }, r.grok) : null,
      kimi: config.kimi.enabled ? start('kimi', { root: r.kimi, settings: current, now }, r.kimi) : null,
      gemini: config.gemini.enabled ? start('gemini', { root: r.gemini, settings: current, now }, r.gemini) : null,
      antigravity: config.antigravity.enabled ? start('antigravity', { root: r.antigravity, settings: current, now }, r.antigravity) : null,
      mailbox: config.mailbox.enabled ? start('mailbox', { root: r.mailbox, settings: current, now }, r.mailbox) : null,
    };
  }

  function start(name, options, root) {
    if (name !== 'demo' && !root) {
      const error = name === 'mailbox'
        ? 'Choose a mailbox folder in Settings.'
        : `Pleni does not know where ${NAMES[name]} keeps its files.`;
      return { name, source: null, root: null, error };
    }
    try {
      return { name, source: make[name](options), root, error: null };
    } catch {
      return { name, source: null, root, error: `Pleni could not start reading ${NAMES[name]}.` };
    }
  }

  function closeSources() {
    for (const entry of Object.values(sources)) {
      if (typeof entry?.source?.close !== 'function') continue;
      try {
        entry.source.close();
      } catch {
        // A source that fails to close must not stop the others from closing.
      }
    }
    sources = {};
  }

  function pollAll() {
    if (!demo) return { ...Object.fromEntries(TOOLS.map((name) => [name, poll(sources[name])])), mailbox: poll(sources.mailbox) };
    const result = sources.demo ? poll(sources.demo) : null;
    if (result && result.ok !== false) {
      return { ...Object.fromEntries(TOOLS.map((name) => [name, result[name] ?? null])), mailbox: result.mailbox ?? null };
    }
    const error = result?.error || 'Pleni could not build the demo just now.';
    return { ...Object.fromEntries(TOOLS.map((name) => [name, failed(name, null, error)])), mailbox: failed('mailbox', null, error) };
  }

  function snapshot() {
    const t = now();
    if (cache && t >= cache.at && t - cache.at < POLL_MS) return cache.snapshot;
    polled = pollAll();
    const windows = platform === 'win32';
    const actions = {
      openTerminal: current.actions.openTerminal && windows,
      rollover: current.actions.rollover && windows,
      newAgent: current.actions.newAgent && windows,
      teleport: current.actions.teleport && windows,
      send: current.actions.send && windows,
      answers: current.actions.answers,
      dispatchTask: current.actions.dispatchTask === true && !demo,
    };
    const snap = buildSnapshot({ now: t, settings: demo ? demoSettings(current) : current, dismissed, actions, asks, demo, ...polled });
    // Not enumerable, so they never show up in the JSON itself.
    Object.defineProperties(snap, { etag: { value: snapshotTag(snap) }, json: { value: JSON.stringify(snap) } });
    cache = { at: t, snapshot: snap };
    return snap;
  }

  function detail(key, since) {
    if (!isNodeKey(key) || key === 'you' || key.startsWith('project:')) return null;
    // A relay and its worker runs keep no session file: there are no events to show.
    if (isRelayKey(key) || key.startsWith('mailbox:')) return { events: [], next: null };
    const entry = demo ? sources.demo : sources[key.slice(0, key.indexOf(':'))];
    if (typeof entry?.source?.detail !== 'function') return null;
    let result;
    try {
      result = entry.source.detail(key, cursorOf(since));
    } catch {
      return null;
    }
    if (!isObject(result)) return null;
    return current.content === 'none' ? withoutText(result) : result;
  }

  // What the newest poll knows about one top-level Claude Code session or one Codex thread:
  // { id, cwd, status, entrypoint, kind, title, titleSource }, or null. Open in PowerShell needs its
  // folder, whether a turn is running, and which program it belongs to; Roll over also needs its
  // name and where the name came from. The demo has no real sessions.
  function session(key) {
    const tool = typeof key === 'string' ? /^(claude|codex):[^/]+$/.exec(key)?.[1] : null;
    if (demo || !tool) return null;
    if (!polled) snapshot();
    const list = polled?.[tool]?.sessions;
    const found = Array.isArray(list) ? list.find((s) => isObject(s) && s.key === key) : null;
    if (!found) return null;
    const text = (value) => (typeof value === 'string' ? value : null);
    return {
      id: text(found.id),
      cwd: text(found.cwd),
      status: text(found.status),
      entrypoint: text(found.entrypoint),
      kind: text(found.kind),
      title: text(found.title),
      titleSource: text(found.titleSource),
      model: text(found.model),
      effort: text(found.effort),
      mode: text(found.mode),
    };
  }

  function reload(nextSettings, nextRoots = currentRoots) {
    current = cleanSettings(nextSettings);
    currentRoots = { ...nextRoots };
    openSources();
    cache = null;
    polled = null;
  }

  // What the Mail page shows: { name, readAt, messages }, the messages to or from the person (every
  // message with `all`), newest first and whole; null when the mailbox has no mail folder.
  function mail({ all = false } = {}) {
    const snap = snapshot();
    if (!snap.mail) return null;
    const entry = demo ? sources.demo : sources.mailbox;
    if (typeof entry?.source?.mail !== 'function') return null;
    const keys = personMailKeys(demo ? demoSettings(current) : current, mailOwner(polled?.mailbox));
    let messages;
    try {
      messages = entry.source.mail({ keys, all: all === true });
    } catch {
      return null;
    }
    if (!Array.isArray(messages)) return null;
    const mine = new Set(keys);
    const hide = current.content === 'none';
    return {
      name: snap.mail.name,
      readAt: dismissed.get(MAIL_READ_ID) ?? null,
      messages: messages.filter(isObject).map((m) => ({ ...m, toYou: mine.has(m.to), fromYou: mine.has(m.from), text: hide ? null : m.text ?? null })),
    };
  }

  // The questions Pleni holds changed: the next snapshot shows the new list at once.
  function setAsks(list) {
    asks = Array.isArray(list) ? list : [];
    cache = null;
  }

  // Hides a "Needs you" notice until something newer happens; `at: null` brings it back.
  function dismiss(id, at) {
    if (at === null) dismissed.delete(id);
    else dismissed.set(id, at);
    while (dismissed.size > MAX_DISMISSED) dismissed.delete(dismissed.keys().next().value);
    saveDismissed(stateDir, dismissed);
    cache = null;
  }

  function close() {
    closeSources();
    signature = null;
    cache = null;
    polled = null;
  }

  return { snapshot, detail, reload, close, dismiss, session, mail, setAsks, demo };
}

function loadDismissed(dir) {
  const out = new Map();
  if (!dir) return out;
  try {
    const raw = JSON.parse(stripBom(fs.readFileSync(path.join(dir, DISMISSED_FILE), 'utf8')));
    const items = isObject(raw) && isObject(raw.items) ? raw.items : {};
    for (const [id, at] of Object.entries(items)) {
      if (typeof id === 'string' && id.length <= 300 && Number.isFinite(at)) out.set(id, at);
      if (out.size >= MAX_DISMISSED) break;
    }
  } catch {
    // No file yet, or a damaged one: nothing is dismissed.
  }
  return out;
}

// Written through a temp file, so a crash never leaves half a file. A failed save keeps the
// dismissals in memory for this run.
function saveDismissed(dir, dismissed) {
  if (!dir) return;
  const file = path.join(dir, DISMISSED_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(temp, `${JSON.stringify({ version: 1, items: Object.fromEntries(dismissed) })}\n`);
    fs.renameSync(temp, file);
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Nothing more to do.
    }
  }
}

// The person's mail name from the relay's settings: the mailbox's own, else (in an HQ) the first
// project mailbox that has one.
function mailOwner(mailbox) {
  if (!isObject(mailbox)) return null;
  const projects = isObject(mailbox.hq) && Array.isArray(mailbox.hq.projects) ? mailbox.hq.projects : [];
  for (const box of [mailbox, ...projects.map((p) => p?.mailbox)]) {
    const owner = isObject(box) && isObject(box.mail) ? box.mail.owner : null;
    if (typeof owner === 'string' && owner) return owner;
  }
  return null;
}

function poll(entry) {
  if (!entry) return null;
  if (!entry.source) return failed(entry.name, entry.root, entry.error);
  try {
    const result = entry.source.poll();
    if (isObject(result)) return result;
  } catch {
    // Sources should never throw; if one does, show a plain message, not the error text.
  }
  return failed(entry.name, entry.root, `Pleni could not read ${NAMES[entry.name]} just now.`);
}

function failed(name, root, error) {
  if (name === 'demo') return { ok: false, error };
  if (name === 'mailbox') return { ok: false, error, root, name: null, tasks: [], events: [], relay: null };
  return { ok: false, error, root, sessions: [] };
}

function sourceSettings(settings) {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => !VIEW_ONLY.has(key)));
}

function cursorOf(since) {
  if (typeof since === 'number' && Number.isSafeInteger(since) && since >= 0) return since;
  if (typeof since === 'string' && /^\d{1,15}$/.test(since)) return Number(since);
  return null;
}

function withoutText(result) {
  const events = Array.isArray(result.events) ? result.events : [];
  return { ...result, events: events.map((event) => (isObject(event) ? { ...event, text: null } : event)) };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
