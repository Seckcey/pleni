// Owns the sources, polls them when the page asks (at most every 2 seconds),
// and caches the snapshot with its ETag.
import fs from 'node:fs';
import path from 'node:path';
import { cleanSettings, isNodeKey, isRelayKey } from './config.js';
import { stripBom } from './jsonl.js';
import { createDemoSource, demoSettings } from './demo.js';
import { buildSnapshot, snapshotTag } from './model.js';
import { createAntigravitySource } from './sources/antigravity.js';
import { createClaudeSource } from './sources/claude.js';
import { createCodexSource } from './sources/codex.js';
import { createGrokSource } from './sources/grok.js';
import { createGrokBotSource } from './sources/grokbot.js';
import { createMailboxesSource } from './sources/mailbox.js';

export const POLL_MS = 2000;

const FACTORIES = {
  claude: createClaudeSource,
  codex: createCodexSource,
  grok: createGrokSource,
  grokbot: createGrokBotSource,
  antigravity: createAntigravitySource,
  // One folder: a lone mailbox, or an HQ and the project mailboxes it lists.
  mailbox: createMailboxesSource,
  demo: createDemoSource,
};
const NAMES = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok', grokbot: 'Grok Bot', antigravity: 'Antigravity CLI', mailbox: 'the mailbox', demo: 'the demo' };
// The tools whose sessions Pleni reads; each has a source with the same poll()/detail() shape.
const TOOLS = ['claude', 'codex', 'grok', 'grokbot', 'antigravity'];
// Settings that only change how the snapshot is drawn. Changing them keeps the
// sources, so they do not have to read every session file again.
const VIEW_ONLY = new Set(['displayName', 'titles', 'groupBy', 'mapDensity', 'toolTiles', 'watchOnly', 'modelTiers', 'people', 'projects', 'remote', 'port', 'actions', 'send', 'answers', 'alerts', 'models', 'orchestrator']);
const DISMISSED_FILE = 'dismissed.json';
const MAX_DISMISSED = 1000;

// `factories` replaces the source constructors (tests use it to inject fake sources).
// `stateDir` is where dismissed notices are kept (next to the settings); without it they last
// only while Pleni runs, which is how the demo works. `platform` decides whether the Open in
// PowerShell button can work here (Windows only for now). `relay` is false for a copy of Pleni
// without the relay's files, which keeps no mailboxes of its own (src/workspace.js).
export function createStore({ settings, roots, demo = false, relay = true, now = Date.now, factories = {}, stateDir = null, platform = process.platform } = {}) {
  const make = { ...FACTORIES, ...factories };
  let current = cleanSettings(settings);
  let currentRoots = { ...roots };
  let sources = {};
  let signature = null;
  let cache = null;
  let polled = null; // what the sources said for the cached snapshot
  let asks = []; // the questions Pleni holds for the person (src/answers.js)
  const dismissed = loadDismissed(stateDir);
  const seen = new Set(); // the tools that were read well at least once since Pleni started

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
    const claudeExtra = Array.isArray(r.claudeExtra) ? r.claudeExtra : [];
    const claudeStart = r.claude || claudeExtra[0]?.path || null;
    return {
      claude: config.claude.enabled ? start('claude', { root: r.claude, ...(claudeExtra.length ? { extraRoots: claudeExtra } : {}), desktopRoot, settings: current, now }, claudeStart) : null,
      codex: config.codex.enabled ? start('codex', { root: r.codex, settings: current, now }, r.codex) : null,
      grok: config.grok.enabled ? start('grok', { root: r.grok, settings: current, now }, r.grok) : null,
      grokbot: config.grokbot.enabled ? start('grokbot', { root: r.grokbot, settings: current, now }, r.grokbot) : null,
      antigravity: config.antigravity.enabled ? start('antigravity', { root: r.antigravity, settings: current, now }, r.antigravity) : null,
      // Without mailboxes of its own (a copy from npm), Pleni reads only a folder the person chose.
      mailbox: config.mailbox.enabled && (relay || r.mailbox) ? start('mailbox', { root: r.mailbox, settings: current, now }, r.mailbox) : null,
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
    if (!demo) return { ...Object.fromEntries(TOOLS.map((name) => [name, pollTool(name)])), mailbox: poll(sources.mailbox) };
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
      openTerminal: windows && !demo,
      newAgent: windows && !demo,
      send: windows && !demo,
      answers: current.actions.answers === true,
      dispatchTask: !demo && !!sources.mailbox,
      relay: relay === true,
    };
    const snap = buildSnapshot({ now: t, settings: demo ? demoSettings(current) : current, dismissed, actions, asks, demo, ...polled });
    // Not enumerable, so they never show up in the JSON itself.
    Object.defineProperties(snap, { etag: { value: snapshotTag(snap) }, json: { value: JSON.stringify(snap) } });
    cache = { at: t, snapshot: snap };
    return snap;
  }

  // A tool this computer does not have (`missing`) is no trouble. A folder the person typed in
  // Settings is, and so is one that was there before.
  function pollTool(name) {
    const result = poll(sources[name]);
    if (result && result.ok !== false) seen.add(name);
    const { root, roots } = current.sources[name]; // `roots`: Claude Code's extra folders
    return result?.missing && (seen.has(name) || root || roots?.length) ? { ...result, missing: false } : result;
  }

  function detail(key, since) {
    if (!isNodeKey(key) || key === 'you' || key.startsWith('project:')) return null;
    // A relay and its worker runs keep no session file: there are no events to show.
    if (isRelayKey(key) || key.startsWith('mailbox:')) return { events: [], next: null };
    if (/^(claude|codex|grok|grokbot|antigravity):[0-9a-f-]{8,64}\/spawn-[0-9a-z_-]{1,58}$/.test(key)) {
      return syntheticSpawnDetail(snapshot(), key, cursorOf(since), current.content === 'none');
    }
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
  // folder, whether a turn is running, and which program it belongs to. The demo has no real sessions.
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
      ...(found.readOnly === true ? { readOnly: true } : {}),
    };
  }

  function reload(nextSettings, nextRoots = currentRoots) {
    current = cleanSettings(nextSettings);
    currentRoots = { ...nextRoots };
    openSources();
    cache = null;
    polled = null;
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

  return { snapshot, detail, reload, close, dismiss, session, setAsks, demo };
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

function syntheticSpawnDetail(snap, key, since, hideText) {
  const node = (snap?.nodes ?? []).find((n) => n.key === key);
  if (!node) return null;
  const done = node.status !== 'working';
  const next = done ? 2 : 1;
  if (since === next) return { events: [], next };
  const startAt = node.startedAt ?? snap.now;
  const events = [
    { at: startAt, kind: 'user', tool: null, text: hideText || !node.named ? null : node.title },
  ];
  if (!done) {
    const note = node.entrypoint === 'ephemeral cli'
      ? 'Running in the background (--ephemeral, so it writes no session file)'
      : 'Running in the background';
    events.push({ at: startAt, kind: 'tool', tool: node.activity?.tool ?? `${node.platform} cli`, text: hideText ? null : note });
  } else {
    events.push({
      at: node.lastAt ?? startAt,
      kind: node.status === 'error' ? 'error' : 'result',
      tool: null,
      text: hideText ? null : (node.lastText || 'Background run finished.'),
    });
  }
  return since !== null ? { events, next, reset: true } : { events, next };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
