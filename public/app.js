// Pleni page logic: polls /api/snapshot and draws the map, list, activity, tasks and settings views.
// Plain ES module, no build step. Every value from the server is escaped or set with textContent.
import { qrSvg } from './qr.js';
import { pieces, rank } from './find.js';
import { bestColumns, bestTree, fitScale, groupPoints, hangPoints, layoutColumns, layoutOutline, layoutTree, linkPoints } from './map-layout.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const POLL_MS = 2500;
const QUIET_MS = 5 * 60 * 1000; // a session stays on the Working map this long after it was last active
const ANNOUNCE_MS = 15000; // screen readers hear the count summary at most this often
const FEED_PAGE = 150;
// A tile's size on the map and the room around it (see map-layout.js). LOW is the height of a tile that
// holds no session; PULL is how far one that needs you stands out of line.
const FL_DETAILED = { W: 300, H: 114, LOW: 62, GX: 70, GY: 14, PAD: 24, GC: 18, GP: 12, STEP: 24, PULL: 12, QUIET: 22 };
const FL_COMPACT = { W: 252, H: 54, LOW: 46, GX: 66, GY: 8, PAD: 18, GC: 16, GP: 10, STEP: 22, PULL: 10, QUIET: 22, compact: true };
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2;
const FIT_MAX = 1.3; // a small map is never blown up past this,
const FIT_BIG = 1.8; // or past this on a very big screen (fitMax)
const WORTH_REFIT = 1.25; // a map that fits is fitted again only when it would show this much larger
const FAR_ZOOM = 0.7; // below this, tiles show only their names
const TINY_ZOOM = 0.42; // below this, not even the status word,
const LINE_ZOOM = 0.25; // and below this, a name has one line
const OFFER_ZOOM = 0.5; // a tree drawn smaller than this comes with an offer to show columns instead,
const OFFER_WORTH = 1.25; // when they would show the map at least this much larger
const PEEK_ZOOM = 0.85; // below this, resting on a tile shows a preview beside it
const LIVE_WIDE = 1180; // from this width on, the updates panel is open until the person closes it
const NARROW = 720; // up to this many pixels wide, the map is an outline that scrolls with the page
const VIEWS = ['map', 'list', 'projects', 'activity', 'tasks', 'pulls', 'settings'];
const VIEW_NAMES = { map: 'Map', list: 'List', projects: 'Projects', activity: 'Activity', tasks: 'Tasks', pulls: 'Pull requests', settings: 'Settings' };
const STATUS_WORDS = { needs: 'Needs you', working: 'Working', ready: 'Finished', idle: 'Idle', done: 'Done', error: 'Error' };
const FILTERS = [['all', 'All'], ['needs', 'Needs you'], ['working', 'Working'], ['ready', 'Finished'], ['error', 'Error'], ['idle', 'Idle'], ['done', 'Done']];
const FEED_FILTERS = [['all', 'Everything'], ['down', 'Work handed out'], ['up', 'Reports back'], ['error', 'Errors']];
const EFFORT_WORDS = { minimal: 'minimal effort', low: 'low effort', medium: 'medium effort', high: 'high effort', xhigh: 'extra high effort', max: 'max effort', on: 'thinking on', off: 'thinking off' };
const PLATFORM_WORDS = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok', grokbot: 'Grok Bot', antigravity: 'Antigravity CLI', relay: 'Mailbox' };
// The tools whose sessions Pleni reads. Each one has a word above and a mark in ICONS.
const TOOLS = ['claude', 'codex', 'grok', 'grokbot', 'antigravity'];
const KIND_WORDS = { person: 'Person', project: 'Project', tool: 'AI tool', session: 'Session', agent: 'Helper agent', reviewer: 'Automatic reviewer', relay: 'Relay' };
const ENTRY_WORDS = {
  'claude-desktop': 'Claude desktop app',
  'claude-vscode': 'VS Code',
  cli: 'Terminal',
  'sdk-cli': 'Agent SDK',
  'grok-bot-desktop': 'Grok Bot desktop app',
  'grok-bot-group': 'Grok Bot group',
  'ephemeral cli': 'Background CLI (--ephemeral)',
  'background cli': 'Background CLI',
  'relay worker': 'The mailbox relay',
};
const PLACEMENT_WORDS = { manual: 'You chose this.', auto: 'Chosen automatically.' };
const MOVE_PX = 6; // how far a pressed tile must travel before it is being moved, not clicked
const PICK_WAIT_MS = 1000; // arrow keys change the Reports to menu one step at a time
const MOVED_MS = 8000; // how long "Moved ... under ..." stays
const ATTN_WORDS = {
  needs: 'Needs you', error: 'Error', question: 'Question', review: 'Ready for review',
  alert: 'Relay alert', paused: 'Relay paused', halted: 'Relay halted', note: 'Note for you', stopped: 'Stopped working',
  ask: 'Waiting for you',
};
const EVENT_KIND_WORDS = { user: 'Prompt', assistant: 'Said', thinking: 'Thinking', tool: 'Tool', result: 'Result', error: 'Error' };
const ROLE_OPTIONS = [['', 'Automatic'], ['superintendent', 'Superintendent'], ['coordinator', 'Coordinator'], ['lead', 'Lead'], ['worker', 'Worker'], ['hidden', 'Hide it']];
const TIER_OPTIONS = [['', 'Automatic'], ['senior', 'Specialist (senior)'], ['junior', 'Private (junior)']];
const MAX_NAME = 80; // longest session-name text in a new-agent or project name
const MAX_TIER_WORD = 40; // longest model word or model name src/config.js keeps (cleanTiers)
const DISMISSED_TEXT = 'Dismissed. It comes back if something new happens.';

// Mirror of DEFAULTS in src/config.js, used by "Restore defaults". Keep the two in step.
const DEFAULTS = {
  version: 1,
  port: 8790,
  displayName: 'You',
  titles: 'plain',
  content: 'snippets',
  groupBy: 'project',
  toolTiles: false,
  watchOnly: false,
  mapDensity: 'detailed',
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
  projectList: [],
  remote: { hosts: [], tailscaleUsers: [], lan: false, lanAddresses: [] },
  orchestrator: { plannerModel: 'gpt-5.4', plannerEffort: 'high', coordinatorModel: 'gpt-5.4', coordinatorEffort: 'high' },
  actions: { answers: false },
  send: { mode: 'read' },
  answers: { waitMinutes: 10 },
  github: { live: false, merge: false, mergeMethod: 'squash' },
  models: { edit: true },
  alerts: { stoppedMinutes: 15 },
};

const ICONS = {
  claude: '<path d="M12 3.5v17M4.6 7.75l14.8 8.5M4.6 16.25l14.8-8.5"/>',
  codex: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="m7.5 10 3 2.5-3 2.5M13 15.5h3.5"/>',
  // Grok and Antigravity CLI get plain letters, G and A, not their makers' logos; Grok Bot gets a plain bot head.
  grok: '<path d="M17.75 7.2A7.5 7.5 0 1 0 19.5 12H13"/>',
  grokbot: '<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3.5V7M9 12.5h.01M15 12.5h.01M9.5 16h5"/>',
  antigravity: '<path d="M5 20 12 4l7 16M7.6 14h8.8"/>',
  human: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
  group: '<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
  repo: '<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="8" r="2.2"/><circle cx="6" cy="18" r="2.2"/><path d="M6 8.2v7.6M18 10.2c0 4-3.5 5.3-9.8 5.6"/>',
  spawn: '<path d="M6 5v6a3 3 0 0 0 3 3h9"/><path d="m14 10 4 4-4 4"/>',
  focus: '<circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="2"/>',
  relay: '<path d="M4 8h13.5M14 4.5 17.5 8 14 11.5M20 16H6.5M10 12.5 6.5 16l3.5 3.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  tick: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17.2h.01"/>',
  popout: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  full: '<path d="M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6"/>',
  fullExit: '<path d="M20 4l-6 6M14 5v5h5M4 20l6-6M10 19v-5H5"/>',
};

const S = {
  view: 'map',
  snap: null,
  index: null,
  etag: null,
  skew: 0,
  conn: 'starting',
  connError: '',
  lastOk: 0,
  about: null, // { version, build } of the Pleni this page came with
  aboutNow: null, // the same, from the newest answer
  mapMode: readStore('pleni.mapMode') === 'all' ? 'all' : 'working',
  mapDensity: readStore('pleni-density') === 'compact' ? 'compact' : 'detailed',
  mapLayout: readStore('pleni.mapLayout') === 'columns' ? 'columns' : 'tree',
  layoutPicked: readStore('pleni.mapLayout') !== null, // whether the person chose that layout
  expandedQuiet: new Set(),
  focusKey: null,
  mapQuery: '',
  handoffEdge: null,
  unplacedOpen: false,
  allNeeds: false, // the updates list every notice, not only the newest ones
  streamOpen: { 0: false, 1: true }[readStore('pleni.mapStream')] ?? null, // the updates panel; null until the person chooses
  // Where the map is: its place and scale, whether the person put it there, whether it was fitted since
  // the last change that calls for it, how the tiles are arranged (cols, limit: map-layout.js), and
  // whether to offer columns.
  fv: { x: 0, y: 0, k: 1, user: false, fitted: false, cols: 1, limit: Infinity, offer: false },
  pointKey: null, // the tile the mouse rests on
  popout: null, // { kind: 'map' | 'list' | 'session', key } when this window is a pop-out (popoutFromHash)
  layout: null,
  dragUntil: 0,
  listFilter: 'all',
  listQuery: '',
  feedQuery: '',
  feedFilter: 'all',
  feedLimit: FEED_PAGE,
  drawer: null,
  set: null,
  roots: null,
  recentHours: null,
  rootsAsked: false,
  hostPlatform: null,
  platformAsked: false,
  said: '',
  saidAt: 0,
  sayTimer: 0,
  // Live GitHub status: the newest answer, when the page last asked, and the Merge steps.
  gh: { data: null, askedAt: 0, asking: false, error: '', confirm: null, merging: null, msg: null },
  // Settings > Orchestrator: subscription relay status and orchestrator save state.
  relay: { data: null, error: '', busy: false, at: 0, acting: '', msg: null, orchBusy: false, orchMsg: null },
  // Settings > Models: what Codex's settings say, the person's changes, and a message.
  models: { data: null, error: '', busy: false, drafts: {}, msgs: {}, addOpen: {} },
  // The Projects page: the open form (kept here, so a repaint never resets it), a message, and the
  // project waiting for "Delete this project?".
  proj: { form: null, msg: null, confirm: null, sig: '', v: 0, focus: '' },
  ghRepos: { list: null, loading: false, error: '', openFor: -1, query: '' },
  pullsUi: { project: 'all', repo: 'all', filter: 'all', enabling: false },
};

const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
const lightQuery = matchMedia('(prefers-color-scheme: light)');

// ---------------------------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------------------------

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

function readStore(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked (private windows); the page still works without it.
  }
}

const own = (obj, key) => (obj && Object.hasOwn(obj, key) ? obj[key] : undefined);
const clone = (value) => JSON.parse(JSON.stringify(value));
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '');
const safeClass = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const f1 = (v) => (Math.round(v * 10) / 10).toString();
const num = (v) => (Number.isFinite(v) ? v : 0);
const str = (v) => (typeof v === 'string' ? v : '');
// Dates past 8.64e15 ms make toISOString() throw, which would stop the whole page from drawing.
const isTime = (ms) => Number.isFinite(ms) && ms > 0 && ms < 8.64e15;
const toTime = (v) => (isTime(v) ? v : v && isTime(v.at) ? v.at : null);
const isSession = (n) => !!n && (n.kind === 'session' || n.kind === 'agent' || n.kind === 'reviewer');
// The mailbox relay carries work between a planner and a coordinator. It is a tile, not a session.
const isRelay = (n) => !!n && n.kind === 'relay';
// Sessions and the relay can be put under a new boss; the person and project tiles cannot.
const canMove = (n) => isSession(n) || isRelay(n);
// A mailbox worker run (mailbox:<task>/W1, or mailbox:<box>:<task>/W1 in a project mailbox of an HQ)
// keeps no session file of its own.
const isWorkerKey = (key) => String(key || '').startsWith('mailbox:');
// A relay's tile: 'relay' (HQ's own, or a lone mailbox's) or 'relay:<box>' (a project mailbox's).
const isRelayKey = (key) => key === 'relay' || /^relay:[a-z0-9][a-z0-9-]{0,39}$/.test(String(key || ''));

// An HQ and its project mailboxes (snapshot.boxes, HQ first), or none for a lone mailbox.
function hqBoxes() {
  const list = S.snap && Array.isArray(S.snap.boxes) ? S.snap.boxes : [];
  return list.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string');
}

// The mailbox a relay, task or worker key belongs to in an HQ: 'relay', 'task:<id>' and
// 'mailbox:<task>/W1' are HQ's own, 'relay:<box>', 'task:<box>:<id>' and 'mailbox:<box>:<task>/W1' a
// project's. Null without an HQ.
function boxOfKey(key) {
  const list = hqBoxes();
  if (!list.length) return null;
  const k = String(key || '');
  const m = /^relay:([a-z0-9-]+)$/.exec(k) || /^(?:task|mailbox):([a-z0-9-]+):/.exec(k);
  return list.find((b) => b.id === (m ? m[1] : 'hq')) || null;
}

// The project mailboxes that hang under a project tile.
function boxesOfTile(n) {
  if (!n || n.kind !== 'project') return [];
  return hqBoxes().filter((b) => b.id !== 'hq' && b.project === n.project);
}
const BOX_UNREAD = 'Mailbox not read';
// True when this page is open on the computer that runs Pleni (vs Tailscale or Wi-Fi).
const LOCAL_PAGE = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
// Live and signed in, whether on this computer, Tailscale, or Wi-Fi. (pollOnce sets 'live'; 'ok' kept as an alias.)
function canControl() {
  return S.conn === 'live' || S.conn === 'ok';
}

function hostPlatform() {
  if (S.snap && typeof S.snap.platform === 'string') return S.snap.platform;
  if (S.set && S.set.info && typeof S.set.info.platform === 'string') return S.set.info.platform;
  return S.hostPlatform || null;
}

function isWin32() {
  const p = hostPlatform();
  if (p !== null) return p === 'win32';
  const a = S.snap && S.snap.actions;
  return !!(a && (a.openTerminal === true || a.newAgent === true || a.send === true));
}

function needHostPlatform() {
  if (hostPlatform() !== null || S.platformAsked || !canControl()) return;
  S.platformAsked = true;
  S.rootsAsked = true;
  getJson('/api/settings')
    .then((info) => {
      if (!info || typeof info !== 'object') return;
      if (typeof info.platform === 'string') S.hostPlatform = info.platform;
      if (info.roots) S.roots = info.roots;
      if (info.settings && info.settings.window) S.recentHours = info.settings.window.recentHours;
      if (S.proj && S.proj.form && isWin32()) repaintProjectForm();
      if (S.drawer) renderDrawerParts();
      else render();
    })
    .catch(() => {
      S.platformAsked = false;
      S.rootsAsked = false;
    });
}
const svgIcon = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

function serverNow() {
  return Date.now() - S.skew;
}

function ago(ms) {
  if (!isTime(ms)) return '';
  const s = Math.max(0, Math.round((serverNow() - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  return d === 1 ? '1 day ago' : `${d} days ago`;
}

function clock(ms, seconds = false) {
  if (!isTime(ms)) return '';
  const opts = seconds ? { hour: 'numeric', minute: '2-digit', second: '2-digit' } : { hour: 'numeric', minute: '2-digit' };
  return new Date(ms).toLocaleTimeString([], opts);
}

function stamp(ms) {
  if (!isTime(ms)) return '';
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function iso(ms) {
  return isTime(ms) ? new Date(ms).toISOString() : '';
}

function timeHtml(ms, text) {
  if (!isTime(ms)) return '';
  return `<time datetime="${esc(iso(ms))}" title="${esc(stamp(ms))}">${esc(text)}</time>`;
}

// A "5 min ago" that setHtml keeps current in place. Its whole text is ago(ms), nothing else.
function agoHtml(ms, attrs = '') {
  if (!isTime(ms)) return '';
  return `<time${attrs} datetime="${esc(iso(ms))}" title="${esc(stamp(ms))}" data-ago="${esc(ms)}">${esc(ago(ms))}</time>`;
}

function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, today)) return 'Today';
  if (same(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

// "now", "4m", "3h", "2d", where "4 min ago" has no room. `tip` starts the tooltip with the full time.
function agoShort(ms) {
  if (!isTime(ms)) return '';
  const m = Math.round(Math.max(0, serverNow() - ms) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
}

function agoShortHtml(ms, attrs = '', tip = 'Last active') {
  if (!isTime(ms)) return '';
  return `<time${attrs} datetime="${esc(iso(ms))}" title="${esc(`${tip} ${stamp(ms)}`.trim())}" data-ago="${esc(ms)}" data-short>${esc(agoShort(ms))}</time>`;
}

// Relative times ("5 min ago") and running durations ("14m") change every minute while nothing
// else does. Markup is compared without them, and when only they changed, their text is set in
// place instead, so the element under the pointer or in focus stays the same element.
const AGO_TEXT = /(<[^>]*\sdata-(?:ago|elapsed)="[^"]*"[^>]*>)[^<]*/g;
const shapeOf = (html) => (html.includes('data-ago="') || html.includes('data-elapsed="') ? html.replace(AGO_TEXT, '$1') : html);

function elapsedWords(ms) {
  if (!isTime(ms)) return '';
  const mins = Math.floor(Math.max(0, serverNow() - ms) / 60000);
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

function stoppedLimitMs() {
  const mins = S.set && S.set.info && S.set.info.settings && S.set.info.settings.alerts && Number.isFinite(S.set.info.settings.alerts.stoppedMinutes)
    ? S.set.info.settings.alerts.stoppedMinutes
    : DEFAULTS.alerts.stoppedMinutes;
  return mins * 60 * 1000;
}

function refreshAgo(el) {
  for (const t of el.querySelectorAll('[data-ago]')) {
    const at = Number(t.dataset.ago);
    const text = t.hasAttribute('data-short') ? agoShort(at) : ago(at);
    if (t.textContent !== text) t.textContent = text;
  }
  const limit = stoppedLimitMs();
  for (const t of el.querySelectorAll('[data-elapsed]')) {
    const start = Number(t.dataset.elapsed);
    const text = elapsedWords(start);
    if (t.textContent !== text) t.textContent = text;
    t.classList.toggle('slow', isTime(start) && serverNow() - start >= limit);
  }
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

// Repaint a region only when its markup changed, so clicks and focus are not lost to a refresh.
// If something inside had focus, the matching new element gets it back.
const painted = new WeakMap();
const FOCUS_ATTRS = ['data-node', 'data-next-needs', 'data-quiet-toggle', 'data-focus-node', 'data-focus-clear', 'data-search-clear', 'data-handoff-close', 'data-unplaced-toggle', 'data-unplaced-close', 'data-quick-move', 'data-stream-toggle', 'data-stream-close', 'data-all-needs', 'data-dismiss', 'data-open', 'data-dispatch-open', 'data-task-open', 'data-task-select', 'data-task-sel-all', 'data-task-sel-open', 'data-task-sel-clear', 'data-task-bulk-delete', 'data-copy-text', 'data-guide-show', 'data-guide-dismiss', 'data-ask-send', 'data-ask-approve', 'data-ask-keep', 'data-ask-allow', 'data-ask-deny', 'data-ask-back', 'data-hooks', 'data-relay-act', 'data-merge', 'data-merge-yes', 'data-merge-no', 'data-gh-again', 'data-gh-enable', 'data-pulls-reset', 'data-copy', 'data-copy-addr', 'data-allow', 'data-pw', 'data-wifi-address', 'data-wifi', 'data-wifi-copy', 'data-device-out', 'data-hide', 'data-zoom', 'data-map-full', 'data-map-mode', 'data-map-density', 'data-tool-tiles', 'data-list-filter', 'data-feed-filter', 'data-tab', 'data-person', 'data-project', 'data-model', 'data-browse-folder', 'data-pick-explorer', 'data-pick-repo'];
let restoringFocus = false;
function setHtml(el, html) {
  if (!el) return false;
  const last = painted.get(el);
  if (last && last.html === html) return false;
  const shape = shapeOf(html);
  if (last && last.shape === shape) {
    refreshAgo(el);
    last.html = html;
    return false;
  }
  const active = document.activeElement;
  const restore = active && active !== el && el.contains(active) ? focusSelector(active) : null;
  // A text box keeps its caret, so a repaint while someone types does not move it.
  const caret = restore && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  el.innerHTML = html;
  painted.set(el, { html, shape });
  if (restore) {
    const next = el.querySelector(restore);
    if (next) {
      restoringFocus = true;
      try {
        next.focus({ preventScroll: true });
        if (caret && typeof next.selectionStart === 'number') next.setSelectionRange(caret[0], caret[1]);
      } finally {
        restoringFocus = false;
      }
    }
  }
  return true;
}

// A repaint between pressing and releasing would swap out the button under the pointer and the
// click would be lost, so timed repaints wait until the press ends (at most a few seconds).
const press = { on: false, at: 0, timer: 0, waiting: false };
// A tile being carried to a new boss on the map (see mapInput). Repaints wait for as long as it moves.
const tileMove = { held: false, on: false, lifted: false, done: false, key: null, id: null, x0: 0, y0: 0, cx: 0, cy: 0, gx: 0, gy: 0, parent: null, below: null, over: null, ghost: null };

function pressing() {
  return tileMove.on || (press.on && Date.now() - press.at < 5000);
}

function releasePress(ms) {
  clearTimeout(press.timer);
  press.timer = setTimeout(() => {
    press.on = false;
    if (press.waiting) {
      press.waiting = false;
      render();
    }
  }, ms);
}

document.addEventListener(
  'pointerdown',
  () => {
    clearTimeout(press.timer);
    press.on = true;
    press.at = Date.now();
  },
  true,
);
// On a touch screen the click comes a little while after the finger lifts.
document.addEventListener('pointerup', () => releasePress(500), true);
document.addEventListener('pointercancel', () => releasePress(0), true);
document.addEventListener('click', () => releasePress(0), true);
window.addEventListener('blur', () => releasePress(0));

function focusSelector(node) {
  if (node.id) return `#${CSS.escape(node.id)}`;
  for (const attr of FOCUS_ATTRS) {
    if (node.hasAttribute(attr)) {
      const field = node.dataset.field ? `[data-field="${CSS.escape(node.dataset.field)}"]` : '';
      const box = attr === 'data-task-open' && node.hasAttribute('data-task-box') ? `[data-task-box="${CSS.escape(node.getAttribute('data-task-box') || '')}"]` : '';
      return `[${attr}="${CSS.escape(node.getAttribute(attr))}"]${field}${box}`;
    }
  }
  return null;
}

async function readJson(res) {
  try {
    return JSON.parse(await res.text());
  } catch {
    return null;
  }
}

function plainError(err) {
  if (err instanceof TypeError) return 'The Pleni server is not answering. Is it still running?';
  return String((err && err.message) || err || 'Something went wrong.');
}

// The error keeps the HTTP status, so a missing key (401) can be told apart from other problems.
function answerError(res, body) {
  return Object.assign(new Error((body && body.error) || `Pleni answered with code ${res.status}.`), { status: res.status });
}

async function getJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  const body = await readJson(res);
  if (!res.ok) throw answerError(res, body);
  return body;
}

// "claude-opus-5-5" -> "Opus 5.5", "gpt-6.1-sol" -> "GPT-6.1 Sol". Only used when the server sends no label.
function prettyModel(model) {
  const m = String(model || '').replace(/\[1m\]$/i, '').trim();
  if (!m) return '';
  let x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:\b|-)/i.exec(m);
  if (x) return `${cap(x[1].toLowerCase())} ${x[2]}${x[3] ? '.' + x[3] : ''}`;
  x = /^gpt-([\d.]+)(?:-([a-z]+))?$/i.exec(m);
  if (x) return `GPT-${x[1]}${x[2] ? ' ' + cap(x[2].toLowerCase()) : ''}`;
  return m;
}

// ---------------------------------------------------------------------------------------------
// snapshot index
// ---------------------------------------------------------------------------------------------

const byTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || '')) || String(a.key).localeCompare(String(b.key));

function indexSnapshot(snap) {
  const nodes = (Array.isArray(snap.nodes) ? snap.nodes : []).filter((n) => n && typeof n.key === 'string' && !n.hidden);
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const kids = new Map();
  const roots = [];
  for (const n of nodes) {
    const parent = treeParent(n, byKey);
    if (!parent) roots.push(n);
    else if (kids.has(parent)) kids.get(parent).push(n);
    else kids.set(parent, [n]);
  }
  for (const list of kids.values()) list.sort(byTitle);
  roots.sort((a, b) => (b.kind === 'person') - (a.kind === 'person') || byTitle(a, b));
  const edges = (Array.isArray(snap.edges) ? snap.edges : []).filter((e) => e && typeof e.from === 'string' && typeof e.to === 'string');
  const edgeBy = new Map(edges.map((e) => [`${e.from}\n${e.to}`, e]));
  const lit = new Set();
  for (const e of edges) if (e.active) lit.add(e.from).add(e.to);
  const counts = new Map();
  const COUNT_KEYS = ['needs', 'working', 'ready', 'error', 'idle', 'done', 'total'];
  const tally = (n) => {
    const c = { needs: 0, working: 0, ready: 0, error: 0, idle: 0, done: 0, total: 0, tokens: 0, costUsd: 0 };
    for (const k of kids.get(n.key) || []) {
      const kc = tally(k);
      for (const s of COUNT_KEYS) c[s] += kc[s];
      c.tokens += kc.tokens;
      c.costUsd += kc.costUsd;
      if (isSession(k)) {
        c.total++;
        if (Object.hasOwn(c, k.status) && k.status !== 'total') c[k.status]++;
        if (k.needs) c.needs++;
        if (k.tokens && Number.isFinite(k.tokens.total)) c.tokens += k.tokens.total;
        if (Number.isFinite(k.costUsd) && k.costUsd > 0) c.costUsd += k.costUsd;
      }
    }
    counts.set(n.key, c);
    return c;
  };
  roots.forEach(tally);
  // Count repeated runs on the same feature branch/worktree slice under the same parent.
  const retries = new Map();
  for (const list of kids.values()) {
    const groups = new Map();
    for (const k of list) {
      if (!isSession(k)) continue;
      if (k.kind !== 'agent' && !HEADLESS_ENTRIES.has(k.entrypoint)) continue;
      const slice = bareBranch(k.subtitle);
      if (!slice || slice.length < 3) continue;
      let g = groups.get(slice);
      if (!g) groups.set(slice, (g = []));
      g.push(k);
    }
    for (const [slice, g] of groups) {
      if (g.length < 2) continue;
      g.sort((a, b) => (a.startedAt || a.lastAt || 0) - (b.startedAt || b.lastAt || 0));
      // Helpers that worked side by side on one branch are a team, not one job run again.
      if (g.some((item, i) => i > 0 && num(item.startedAt) < num(g[i - 1].lastAt))) continue;
      g.forEach((item, idx) => retries.set(item.key, { round: idx + 1, count: g.length, slice }));
    }
  }
  return { nodes, byKey, kids, roots, edges, edgeBy, lit, counts, retries };
}

// The parent to hang a node under, or null. A broken or looping parent chain makes it a root.
function treeParent(n, byKey) {
  if (!n.parent || n.parent === n.key || !byKey.has(n.parent)) return null;
  const seen = new Set([n.key]);
  for (let p = n.parent; p && byKey.has(p); p = byKey.get(p).parent) {
    if (seen.has(p)) return null;
    seen.add(p);
  }
  return n.parent;
}

function titleOf(n) {
  if (n.title) return String(n.title);
  if (n.kind === 'person') return 'You';
  if (n.kind === 'project') return n.project || 'Project';
  if (n.kind === 'tool') return PLATFORM_WORDS[n.platform] || 'AI tool';
  if (n.kind === 'agent') return 'Helper agent';
  if (n.kind === 'reviewer') return 'Reviewer';
  if (n.kind === 'relay') return 'Relay';
  return 'Untitled session';
}

function personName() {
  const person = S.index && S.index.nodes.find((n) => n.kind === 'person');
  return person ? titleOf(person) : 'You';
}

// A readable name for any key: a known node's title, else a short form of the key.
function keyName(key) {
  const n = S.index && S.index.byKey.get(key);
  if (n) return titleOf(n);
  const k = String(key || '');
  if (k === 'you') return personName();
  const m = /^(claude|codex|grok|grokbot|antigravity):([0-9a-f]{8})/i.exec(k);
  if (m) return `${PLATFORM_WORDS[m[1].toLowerCase()]} session ${m[2]}`;
  if (k.startsWith('path:')) return `agent ${k.slice(5).split('/').filter(Boolean).pop() || ''}`.trim();
  if (k.startsWith('project:')) return k.slice(8);
  if (k.startsWith('tool:')) return PLATFORM_WORDS[k.slice(5)] || k.slice(5);
  if (k === 'relay') return hqBoxes().length ? 'the HQ relay' : 'the mailbox relay';
  const r = /^relay:([a-z0-9-]+)$/.exec(k);
  if (r) return `the ${(boxOfKey(k) || { name: r[1] }).name} relay`;
  const w = /^mailbox:(?:[a-z0-9-]+:)?(.+)\/(W\d+)$/.exec(k);
  if (w) return `worker ${w[2]} on ${w[1]}`;
  return k || 'a session not shown here';
}

// Who a tile reports to, for "Moved Ada under ...": "you" for the person, unless they have a name.
function bossName(key) {
  if (key !== 'you') return keyName(key);
  const name = personName();
  return name === 'You' ? 'you' : name;
}

function projectLabel(name) {
  if (!name) return 'No project';
  const n = S.index && S.index.byKey.get(`project:${name}`);
  return n ? titleOf(n) : name;
}

function isExtraClaude(n) {
  return Boolean(n && n.platform === 'claude' && (n.billing === 'api' || (n.accountLabel && n.accountLabel !== 'Ultra plan')));
}

function shortAccount(n) {
  if (!isExtraClaude(n)) return '';
  return n.accountLabel === 'Console (API credits)' ? 'Console' : (n.accountLabel || 'Console');
}

function formatUsd(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '';
  if (value < 0.01) return `$${value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `$${value.toFixed(2)}`;
}

function sessionTokensShort(n) {
  const t = n && n.tokens;
  const hasTok = t && typeof t === 'object' && (t.total > 0 || t.cacheRead > 0);
  const tok = hasTok ? `${tokenWords(t.total > 0 ? t.total : t.cacheRead)} tok` : '';
  const cost = n && n.billing === 'api' ? formatUsd(n.costUsd) : '';
  return [tok, cost].filter(Boolean).join(', ');
}

function sessionTokensFull(t) {
  if (!t || typeof t !== 'object' || (!(t.total > 0) && !(t.cacheRead > 0))) return '';
  const bits = [];
  if (t.input > 0) bits.push(`sent ${tokenWords(t.input)}`);
  if (t.output > 0) bits.push(`written back ${tokenWords(t.output)}`);
  if (t.cacheWrite > 0) bits.push(`saved to memory ${tokenWords(t.cacheWrite)}`);
  if (t.cacheRead > 0) bits.push(`read again from memory ${tokenWords(t.cacheRead)}`);
  return bits.length ? `${tokenCount(t.total, false)} (${bits.join(', ')})` : tokenCount(t.total, false);
}

function rankLine(n) {
  if (n.kind === 'person') return [n.rank, n.subtitle].filter(Boolean).join(', ') || 'Your sessions';
  if (n.kind === 'project') return [n.rank, n.subtitle].filter(Boolean).join(', ') || 'Project';
  if (n.kind === 'tool') return [n.rank, n.subtitle].filter(Boolean).join(', ') || 'AI tool';
  if (isRelay(n)) return ['Relay', n.subtitle].filter(Boolean).join(', ');
  // A session under a project tile does not need its folder said again.
  const folder = underProject(n) ? null : n.projectLabel;
  const acct = isExtraClaude(n) ? (n.accountLabel || 'Console (API credits)') : null;
  return [n.rank, PLATFORM_WORDS[n.platform], acct, folder, n.subtitle].filter(Boolean).join(', ');
}

function underProject(n) {
  const byKey = S.index && S.index.byKey;
  if (!byKey) return false;
  let p = byKey.get(n.parent);
  for (let i = 0; p && i < 64; i++, p = byKey.get(p.parent)) if (p.kind === 'project') return true;
  return false;
}

// A worker's model or effort that its sergeant did not choose is marked "(default)".
function modelText(n) {
  const model = n.modelLabel || prettyModel(n.model);
  const effort = EFFORT_WORDS[n.effort] || (n.effort ? `${n.effort} effort` : '');
  const c = n.chosen;
  if (c && model && effort && !c.model && !c.effort) return `${model}, ${effort} (defaults)`;
  const mark = (part, chosen) => (part && c && !chosen ? `${part} (default)` : part);
  return [mark(model, c && c.model), mark(effort, c && c.effort)].filter(Boolean).join(', ');
}

// Who chose a worker's model and effort: the session that started it, or Claude Code's defaults.
function chosenWords(c) {
  if (c.model && c.effort) return 'The session that started it';
  if (c.model) return 'The session that started it chose the model. The effort is a default.';
  if (c.effort) return 'The session that started it chose the effort. The model is a default.';
  return 'Nobody: both are defaults';
}

function statusOf(n) {
  if (isRelay(n)) return Object.hasOwn(STATUS_WORDS, n.status) ? n.status : '';
  if (!isSession(n)) return '';
  if (n.needs) return 'needs';
  return Object.hasOwn(STATUS_WORDS, n.status) ? n.status : '';
}

// What a session is doing now (while working), else what it last said.
const NEEDS_WORDS = {
  question: 'Asking you a question',
  plan: 'Wants you to approve a plan',
  blocked: 'Blocked until you act',
  input: 'Asking for your input',
  permission: 'Asking for permission to use a tool',
};

function doing(n) {
  if (n.needs) return { label: 'Needs you', tool: null, text: n.needs.text || NEEDS_WORDS[n.needs.kind] || 'Waiting for you' };
  const a = n.activity;
  const act = a && (a.tool || a.detail) ? a : null;
  if (act && n.status === 'working') return { label: 'Now', tool: act.tool, text: act.detail };
  if (n.lastText) return { label: 'Last said', tool: null, text: n.lastText };
  if (act) return { label: 'Last step', tool: act.tool, text: act.detail };
  return null;
}

function doingHtml(d) {
  if (!d) return '';
  const tool = d.tool ? `<b>${esc(d.tool)}</b>` : '';
  return tool + (tool && d.text ? ' ' : '') + esc(d.text || '');
}

function labOfNode(n) {
  if (!n) return '';
  if (TOOLS.includes(n.platform)) return n.platform;
  const r = /^relay:(claude|codex|grok|antigravity)$/.exec(String(n.key || ''));
  return r ? r[1] : '';
}

function markFor(n) {
  let kind = 'codex';
  if (TOOLS.includes(n.platform)) kind = n.platform;
  else if (n.kind === 'relay' || n.platform === 'relay') {
    const lab = labOfNode(n);
    return { cls: `mk-${lab || 'relay'}`, svg: svgIcon(ICONS.relay) };
  }
  else if (n.kind === 'person' || n.platform === 'human') kind = 'human';
  else if (n.kind === 'project' || n.platform === 'group') kind = 'group';
  return { cls: `mk-${kind}`, svg: svgIcon(ICONS[kind]) };
}

function markHtml(n, extra = '') {
  const m = markFor(n);
  return `<span class="mark ${m.cls}${extra ? ' ' + extra : ''}" aria-hidden="true">${m.svg}</span>`;
}

function hasSessions() {
  return !!S.index && S.index.nodes.some(isSession);
}

// Under the List's heading. Its filters already say how many are working, finished and so on.
function listMeta() {
  const total = num(S.snap && S.snap.counts && S.snap.counts.total);
  const hidden = S.snap && Array.isArray(S.snap.hiddenSessions) ? S.snap.hiddenSessions.length : 0;
  return `${plural(total, 'session', 'sessions')}, and who started each one.${hidden ? ` ${hidden} more ${hidden === 1 ? 'is' : 'are'} hidden (Settings, then Team).` : ''}`;
}

// ---------------------------------------------------------------------------------------------
// polling
// ---------------------------------------------------------------------------------------------

let pollTimer = 0;
let polling = null; // the poll on its way, so a move can wait for it

function schedule(ms = POLL_MS) {
  clearTimeout(pollTimer);
  // A hidden tab stops asking, unless it has alerts to pop up; then it asks less often.
  if (!document.hidden) pollTimer = setTimeout(poll, ms);
  else if (alertsActive()) pollTimer = setTimeout(poll, HIDDEN_POLL_MS);
}

function poll() {
  if (!polling) polling = pollOnce();
  return polling;
}

// After a change, a poll that is already on its way may bring the old map: wait for it, then ask again.
async function pollNow() {
  if (polling) await polling.catch(() => {});
  await poll();
}

async function pollOnce() {
  clearTimeout(pollTimer);
  try {
    const headers = S.etag ? { 'If-None-Match': S.etag } : {};
    const res = await fetch('/api/snapshot', { headers, cache: 'no-store' });
    if (res.status !== 304) {
      const body = await readJson(res);
      if (!res.ok || !body || typeof body !== 'object') throw answerError(res, body);
      S.snap = body;
      const savedDensity = readStore('pleni-density');
      if (savedDensity === 'compact' || savedDensity === 'detailed') S.mapDensity = savedDensity;
      else if (body.mapDensity === 'compact' || body.mapDensity === 'detailed') S.mapDensity = body.mapDensity;
      S.index = indexSnapshot(body);
      S.etag = res.headers.get('ETag');
      // A pop-out window leaves alerts to the main window, so each alert shows once.
      if (!S.popout) checkAlerts();
      if (isTime(body.now)) S.skew = Date.now() - body.now;
    }
    noteVersion(res.headers.get('X-Pleni-Version'), res.headers.get('X-Pleni-Build'));
    S.conn = 'live';
    S.connError = '';
    S.lastOk = Date.now();
    needHostPlatform();
    if (S.drawer) fetchDrawerEvents();
  } catch (err) {
    S.conn = err && err.status === 401 ? 'locked' : 'error';
    S.connError = plainError(err);
  } finally {
    polling = null;
    // Scheduled first, so a drawing error can never stop the polling.
    schedule();
    render();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    schedule(); // stops asking, or slows down when alerts are on
    renderFacts();
  } else {
    poll();
  }
});

// ---------------------------------------------------------------------------------------------
// alerts: a pop-up for each new "Needs you" notice, if this browser allows it
// ---------------------------------------------------------------------------------------------

const ALERTS_KEY = 'pleni.alerts'; // 'on' when pop-ups are wanted in this browser
const HIDDEN_POLL_MS = 15000; // how often a hidden tab still asks for news while alerts are on
const MAX_ALERTED = 500;
const MAX_POPUPS = 3; // at once; more become one "and N more"
const alerted = new Map(); // notice id -> the time of the newest version already seen
let alertsSeeded = false;
let askingAlerts = null;

// 'granted', 'denied', 'default' (not asked yet), or 'none' when this browser cannot show them.
function alertSupport() {
  if (typeof Notification !== 'function' || !window.isSecureContext) return 'none';
  return Notification.permission;
}

const alertsWanted = () => readStore(ALERTS_KEY) === 'on';
const alertsActive = () => alertsWanted() && alertSupport() === 'granted';

// Runs with each new snapshot. The first one only notes what is already there, so opening Pleni
// does not pop up everything at once. After that a notice that is new, or newer, pops up.
function checkAlerts() {
  const fresh = [];
  for (const a of attentionItems()) {
    if (typeof a.id !== 'string') continue;
    const seen = alerted.get(a.id);
    if (seen === undefined || num(a.at) > seen) fresh.push(a);
    alerted.delete(a.id); // newest last, so the oldest go first when the list is full
    alerted.set(a.id, seen === undefined ? num(a.at) : Math.max(seen, num(a.at)));
  }
  while (alerted.size > MAX_ALERTED) alerted.delete(alerted.keys().next().value);
  const first = !alertsSeeded;
  alertsSeeded = true;
  if (first || !alertsActive()) return;
  for (const a of fresh.slice(0, MAX_POPUPS)) popUp(a);
  if (fresh.length > MAX_POPUPS) popUp({ id: 'pleni|more', key: '', kind: 'needs', text: `And ${fresh.length - MAX_POPUPS} more. Open Pleni to see them.` });
}

// Shows one pop-up; clicking it opens the tile. Returns false when the browser refuses.
function popUp(a) {
  try {
    const note = new Notification(`${ATTN_WORDS[a.kind] || 'Needs you'} · Pleni`, { body: a.text || keyName(a.key), tag: a.id, icon: '/brand/icon-192.png' });
    note.onclick = () => {
      window.focus();
      note.close();
      if (S.index && S.index.byKey.has(a.key)) openDrawer(a.key);
      else if (String(a.key).startsWith('task:')) location.hash = '#/tasks';
    };
    return true;
  } catch {
    // Most phone browsers allow pop-ups only from an installed app, not from a page.
    return false;
  }
}

async function setAlerts(box) {
  if (box.checked) {
    writeStore(ALERTS_KEY, 'on');
    if (alertSupport() === 'default') {
      // The click on the box is what lets the browser ask; ask once even if both input and change fire.
      if (!askingAlerts) askingAlerts = Promise.resolve(Notification.requestPermission()).catch(() => null).finally(() => (askingAlerts = null));
      await askingAlerts;
    }
  } else {
    writeStore(ALERTS_KEY, null);
  }
  paintAlertsRow();
}

function testAlert() {
  const shown = popUp({ id: 'pleni|test', key: '', kind: 'needs', text: 'This is a test. Pleni can pop up alerts in this browser.' });
  if (!shown) setText($('#s-alerts-help'), 'This browser did not show the pop-up. Desktop browsers can show them; most phone browsers cannot.');
}

function alertsHelp(support, on) {
  if (support === 'none') return 'This browser cannot show pop-ups from Pleni. Desktop browsers such as Edge, Chrome and Firefox can; most phone browsers cannot.';
  if (support === 'denied') return "This browser blocks pop-ups from Pleni. Allow notifications for this page in the browser's site settings, then tick the box again.";
  if (on) return 'On in this browser. Pop-ups come while a Pleni tab is open, even in the background, usually within a minute.';
  return 'Kept in this browser only. When you tick it, the browser asks whether Pleni may show notifications.';
}

function alertsRowHtml() {
  const support = alertSupport();
  const on = alertsWanted() && support === 'granted';
  return (
    `<div class="srow"><span class="lbl" id="s-alerts-lbl">Pop-ups</span><div class="checks"><label><input type="checkbox" id="s-alerts" data-local="alerts" aria-describedby="s-alerts-help"${on ? ' checked' : ''}${support === 'none' ? ' disabled' : ''}>` +
    `Pop up an alert in this browser when something new needs you</label><button type="button" class="btn" id="s-alerts-test"${on ? '' : ' hidden'}>Send a test alert</button></div>` +
    `<p class="help" id="s-alerts-help" role="status">${esc(alertsHelp(support, on))}</p></div>`
  );
}

function paintAlertsRow() {
  const box = $('#s-alerts');
  if (!box) return;
  const support = alertSupport();
  const on = alertsWanted() && support === 'granted';
  box.checked = on;
  box.disabled = support === 'none';
  $('#s-alerts-test').hidden = !on;
  setText($('#s-alerts-help'), alertsHelp(support, on));
}

// ---------------------------------------------------------------------------------------------
// shell: routing, facts, notices, theme, live summary
// ---------------------------------------------------------------------------------------------

function viewFromHash() {
  const h = location.hash;
  if (h && !h.startsWith('#/')) return null; // an in-page anchor such as the skip link
  const v = h.replace(/^#\/?/, '').split(/[/?]/)[0];
  return VIEWS.includes(v) ? v : 'map';
}

// On a phone the page links scroll sideways: the open page's link comes into sight.
function showPageLink() {
  const link = $('.views a[aria-current="page"]');
  const bar = link && link.closest('.views');
  if (bar && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = link.offsetLeft - (bar.clientWidth - link.offsetWidth) / 2;
}

function setView(v, focus) {
  S.view = v;
  for (const id of VIEWS) $(`#view-${id}`).hidden = id !== v;
  for (const a of $$('.views a[data-view]')) {
    if (a.dataset.view !== v) a.removeAttribute('aria-current');
    else a.setAttribute('aria-current', 'page');
  }
  showPageLink();
  document.body.dataset.view = v;
  if (v === 'map') refitSoon();
  else hidePeek();
  if (S.drawer) placeDock();
  if (v === 'settings') {
    pickSettingsGroupFromHash();
    loadSettings(false);
  }
  render();
  if (focus) {
    window.scrollTo(0, 0);
    const h = $(`#${v}-title`);
    if (h) h.focus({ preventScroll: true });
  }
}

window.addEventListener('hashchange', () => {
  // A pop-out window shows one thing for its whole life.
  if (S.popout) return;
  closeUsage(false);
  closeDispatch(false);
  const v = viewFromHash();
  if (!v) return;
  if (mapFull()) leaveFull();
  closeDrawer();
  setView(v, true);
});

// ---------- pop-out windows ----------
// The map, the list, or a session's panel can open in a window of their own. That window is this
// same page with "?popout" in its address ("#/map?popout", "#/list?popout" or
// "#/session/<key>?popout"). It polls Pleni by itself, so it stays live, and shows only that part.

function popoutFromHash() {
  const m = /^#\/(map|list|session)(?:\/([^?]*))?\?popout$/.exec(location.hash);
  if (!m) return null;
  if (m[1] !== 'session') return { kind: m[1], key: null };
  let key = '';
  try {
    key = decodeURIComponent(m[2] || '');
  } catch {
    return null;
  }
  return key ? { kind: 'session', key } : null;
}

function startPopout(p) {
  S.popout = p;
  document.body.classList.add('popout', `popout-${p.kind}`);
}

// The window's title: the view, or in a session's own window, that session's name.
function pageName() {
  if (!(S.popout && S.popout.kind === 'session' && S.drawer)) return VIEW_NAMES[S.view];
  const n = S.index && S.index.byKey.get(S.drawer.key);
  return n ? titleOf(n) : keyName(S.drawer.key);
}

const POPOUT_SIZE = { map: [1200, 820], list: [980, 820], session: [760, 900] };

function popOut(kind) {
  const key = kind === 'session' ? S.drawer && S.drawer.key : null;
  if (!POPOUT_SIZE[kind] || (kind === 'session' && !key)) return;
  const hash = key ? `#/session/${encodeURIComponent(key)}?popout` : `#/${kind}?popout`;
  const [w, h] = POPOUT_SIZE[kind];
  // One window per view or session: popping out the same one again brings that window forward.
  const name = `pleni-${kind}${key ? `-${key.replace(/[^A-Za-z0-9]/g, '').slice(-40)}` : ''}`;
  const win = window.open(`${location.origin}/${hash}`, name, `popup,width=${w},height=${h}`);
  if (win) win.focus();
  else showMoved({ key: null, text: 'Your browser blocked the new window. Allow pop-ups for this page, then try again.', bad: true, fadeMs: 8000 });
}

// ---------- the Usage popup ----------
// A dialog with one card per AI tool: tokens used (read from the session files on this computer)
// and plan limits when the tool or Pleni's Claude Code status line knows them. GET /api/usage is
// asked when it opens and then every minute while it stays open. A new answer repaints only when
// the words changed, and keeps the scroll place, so reading is never interrupted.

const USAGE_REFRESH_MS = 60000;
const USAGE_TOOLS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['grok', 'Grok'], ['grokbot', 'Grok Bot'], ['antigravity', 'Antigravity CLI']];
const USAGE_LIMIT_PAGES = { claude: 'https://claude.ai/settings/usage', codex: 'https://chatgpt.com/codex/settings/usage' };
// What to type in a tool that saves no plan limits on this computer, to see them there.
const USAGE_COMMANDS = { claude: '/usage', grok: '/usage', antigravity: '/usage' };
// Tools whose files that Pleni reads hold no token counts (src/usage.js, counted: false), so their
// Usage card has no tokens part. The page knows them before the first Usage answer comes.
const USAGE_UNCOUNTED = new Set(['grokbot', 'antigravity']);
const USAGE = { open: false, data: null, error: '', busy: false, timer: 0, run: 0, opener: null, leaving: false };

// 900 -> "900", 1200 -> "1.2k", 250000 -> "250k", 1200000 -> "1.2 million".
function tokenWords(value) {
  const n = Math.max(0, Math.round(num(value)));
  if (n < 1000) return String(n);
  if (n < 999500) {
    const k = n / 1000;
    return `${k < 10 ? f1(k) : Math.round(k)}k`;
  }
  const [size, word] = n < 999500000 ? [1e6, 'million'] : [1e9, 'billion'];
  const m = n / size;
  return `${m < 100 ? f1(m) : Math.round(m)} ${word}`;
}

function tokenCount(value, atLeast) {
  const n = Math.max(0, Math.round(num(value)));
  return `${atLeast ? 'at least ' : ''}${tokenWords(n)} ${n === 1 ? 'token' : 'tokens'}`;
}

function limitName(w) {
  if (w.name === 'five_hour' || w.minutes === 300) return '5-hour limit';
  if (w.name === 'seven_day' || w.minutes === 10080) return 'Weekly limit';
  if (w.name === 'spend_limit') return 'Spending limit';
  const m = w.minutes;
  if (!Number.isFinite(m) || m <= 0) return 'Limit';
  if (m % 1440 === 0) return `${m / 1440}-day limit`;
  if (m % 60 === 0) return `${m / 60}-hour limit`;
  return `${m}-minute limit`;
}

// "at 4:30 PM" for later today, "Mon 9:00 AM" within the week, "Nov 9, 9:00 AM" past that.
function whenWords(ms, now) {
  if (new Date(ms).toDateString() === new Date(now).toDateString()) return `at ${clock(ms)}`;
  const opts = ms - now < 6 * 86400000 ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  return new Date(ms).toLocaleString([], opts);
}

function limitHtml(w, id, now) {
  const name = limitName(w);
  if (isTime(w.resetsAt) && w.resetsAt <= now) {
    return `<div class="u-limit"><p class="u-words"><b>${esc(name)}:</b> Reset ${esc(whenWords(w.resetsAt, now))}. The new number comes with the next reply.</p></div>`;
  }
  const pct = Math.round(Math.min(100, Math.max(0, num(w.usedPercent))));
  const level = pct >= 95 ? ' hot' : pct >= 80 ? ' warm' : '';
  const reset = isTime(w.resetsAt) ? `, resets ${whenWords(w.resetsAt, now)}` : '';
  return `<div class="u-limit"><p class="u-words" id="${id}"><b>${esc(name)}:</b> ${pct}% used${esc(reset)}</p>` +
    `<div class="u-bar${level}" role="meter" aria-label="${esc(name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-valuetext="${pct}% used"><span style="width:${pct}%"></span></div></div>`;
}

function usageLimitsHtml(key, name, t, now) {
  const L = t.limits;
  const windows = L && Array.isArray(L.windows) ? L.windows.filter((w) => w && typeof w === 'object') : [];
  if (windows.length) {
    const from = `${name}'s own files`;
    const at = isTime(L.at) ? `As of ${new Date(L.at).toDateString() === new Date(now).toDateString() ? clock(L.at) : stamp(L.at)}, from ${from}` : `From ${from}`;
    return `<div class="u-limits">${windows.map((w, i) => limitHtml(w, `usage-${key}-w${i}`, now)).join('')}<p class="u-src">${esc(at)}</p></div>`;
  }
  if (key === 'claude') {
    return `<div class="u-limits"><p>Claude Code does not save plan limits on this computer. In Claude Code, type /usage.</p>` +
      `<p><a href="${USAGE_LIMIT_PAGES.claude}" id="usage-claude-site" target="_blank" rel="noopener noreferrer">See them on claude.ai</a><span class="sr-only"> (opens in a new tab)</span></p></div>`;
  }
  if (key === 'codex') {
    return `<div class="u-limits"><p>Codex saves its limits after each reply. None in the last 7 days.</p>` +
      `<p><a href="${USAGE_LIMIT_PAGES.codex}" id="usage-codex-site" target="_blank" rel="noopener noreferrer">See them on chatgpt.com</a><span class="sr-only"> (opens in a new tab)</span></p></div>`;
  }
  const cmd = USAGE_COMMANDS[key];
  // A tool whose files hold no token counts either (Grok Bot, Antigravity CLI) says so once, here.
  // Pleni says only what it found: the tool itself may keep its limits in files that Pleni never opens.
  if (t.counted === false) {
    const how = cmd ? ` In ${esc(name)}, type ${esc(cmd)} to see how much of each model's limit is left.` : '';
    return `<div class="u-limits"><p>The ${esc(name)} files that Pleni reads hold no token counts or limits, so Pleni cannot show them here.${how}</p></div>`;
  }
  const type = esc(cmd ?? '/usage');
  return `<div class="u-limits"><p>${esc(name)} does not save plan limits on this computer. In ${esc(name)}, type ${type}.</p></div>`;
}

function usageTokensHtml(t) {
  if (t.error) return `<p class="note bad">${esc(t.error)}</p>`;
  if (t.counted === false) return '';
  const part = (label, v, cost) => {
    const x = v && typeof v === 'object' ? v : {};
    const usd = formatUsd(cost);
    const line = `<p class="u-line"><b>${label}:</b> ${esc(tokenCount(x.total, t.atLeast === true))}${usd ? `, <span class="u-cost">${esc(usd)}</span>` : ''}</p>`;
    if (!(x.total > 0) && !(x.cacheRead > 0)) return line;
    // A part that is zero is left out: Codex, for one, never reports what it saved to memory.
    const bits = [`Sent ${tokenWords(x.input)}`, `written back ${tokenWords(x.output)}`];
    if (x.cacheWrite > 0) bits.push(`saved to memory ${tokenWords(x.cacheWrite)}`);
    if (x.cacheRead > 0) bits.push(`read again from memory ${tokenWords(x.cacheRead)} (not counted)`);
    return `${line}<p class="u-split">${bits.join(', ')}</p>`;
  };
  const cut = t.atLeast === true ? '<p class="u-split">Pleni stopped reading early, so these numbers are at least this much.</p>' : '';
  return `<div class="u-tokens">${part('Today', t.today, t.costToday)}${part('Last 7 days', t.week, t.costWeek)}${cut}</div>`;
}

function usageCardHtml(key, name, t, now, badgeOverride = '') {
  const planText = badgeOverride || (t.limits && typeof t.limits.plan === 'string' && /^[\w -]{1,24}$/.test(t.limits.plan) ? `${cap(t.limits.plan)} plan` : '');
  const plan = planText ? ` <span class="u-plan">${esc(planText)}</span>` : '';
  return `<section class="u-card" aria-labelledby="usage-h-${key}"><h3 class="u-name" id="usage-h-${key}"><span class="mark mk-${key}" aria-hidden="true">${svgIcon(ICONS[key])}</span>${esc(name)}${plan}</h3>` +
    `${usageLimitsHtml(key, name, t, now)}${usageTokensHtml(t)}</section>`;
}

function claudeApiUsageCardHtml(acc, idx) {
  const hid = `usage-h-claude-api-${idx}`;
  const label = acc.label || 'Console (API credits)';
  return `<section class="u-card" aria-labelledby="${hid}"><h3 class="u-name" id="${hid}"><span class="mark mk-claude" aria-hidden="true">${svgIcon(ICONS.claude)}</span>Claude Code <span class="u-plan">${esc(label)}</span></h3>` +
    '<div class="u-limits"><p>Pay-per-token API runs. Counted apart from your Ultra plan limits.</p></div>' +
    `${usageTokensHtml(acc)}</section>`;
}

function usageHtml() {
  const d = USAGE.data;
  if (!d) return USAGE.error ? `<p class="note bad">Pleni could not read your usage. ${esc(USAGE.error)}</p>` : '<p class="empty">Reading your usage…</p>';
  const now = serverNow();
  const tools = d.tools && typeof d.tools === 'object' ? d.tools : {};
  const cards = [];
  for (const [key, name] of USAGE_TOOLS) {
    const t = own(tools, key);
    if (!t || typeof t !== 'object' || t.on !== true) continue;
    const apiAccounts = key === 'claude' && Array.isArray(t.accounts) ? t.accounts.filter((a) => a && a.billing === 'api') : [];
    cards.push(usageCardHtml(key, name, t, now, apiAccounts.length ? 'Ultra plan' : ''));
    apiAccounts.forEach((acc, i) => cards.push(claudeApiUsageCardHtml(acc, i)));
  }
  const stale = USAGE.error ? `<p class="note bad">Pleni could not refresh these numbers. ${esc(USAGE.error)} It will try again in a minute.</p>` : '';
  const none = cards.length ? '' : '<p class="empty">Every AI tool is turned off in Settings, under Sources, so there is nothing to count.</p>';
  const demo = d.demo ? '<p class="note">These are made-up numbers from the demo.</p>' : '';
  return `${stale}${demo}${cards.join('')}${none}<p class="note u-foot">Pleni counts tokens from the session files on this computer. It never asks the AI companies. Each tool counts tokens its own way, so compare a tool with itself.</p>`;
}

function paintUsage() {
  const body = $('#usage-body');
  const top = body.scrollTop;
  if (setHtml(body, usageHtml())) body.scrollTop = top;
}

async function loadUsage() {
  if (USAGE.busy) return;
  const run = USAGE.run;
  USAGE.busy = true;
  try {
    const data = await getJson('/api/usage');
    if (run !== USAGE.run) return;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Pleni got an answer it could not read.');
    USAGE.data = data;
    USAGE.error = '';
  } catch (err) {
    if (run !== USAGE.run) return;
    USAGE.error = plainError(err);
  } finally {
    if (run === USAGE.run) USAGE.busy = false;
  }
  if (USAGE.open) paintUsage();
}

function openUsage(opener) {
  const dlg = $('#usage');
  if (!dlg || dlg.open) return;
  USAGE.open = true;
  USAGE.run++;
  USAGE.busy = false;
  USAGE.data = null;
  USAGE.error = '';
  USAGE.opener = opener || null;
  USAGE.leaving = false;
  paintUsage();
  $('#usage-body').scrollTop = 0;
  dlg.showModal();
  clearInterval(USAGE.timer);
  USAGE.timer = setInterval(() => {
    if (!document.hidden) loadUsage();
  }, USAGE_REFRESH_MS);
  loadUsage();
}

// `back` false when the person is leaving for another page (the Settings link), so focus is not
// pulled back to the button.
function closeUsage(back = true) {
  const dlg = $('#usage');
  if (!dlg || !dlg.open) return;
  USAGE.leaving = !back;
  dlg.close();
}

$('#usage').addEventListener('close', () => {
  USAGE.open = false;
  USAGE.run++;
  USAGE.busy = false;
  clearInterval(USAGE.timer);
  const opener = USAGE.opener;
  USAGE.opener = null;
  if (opener && opener.isConnected && !USAGE.leaving) opener.focus({ preventScroll: true });
});

// A press that starts inside the box and ends on the dim area (a text selection, a scroll bar) must
// not close it, so the dim area counts only when the press began there too.
let usageDown = false;
$('#usage').addEventListener('pointerdown', (ev) => {
  usageDown = ev.target === ev.currentTarget;
});

$('#usage').addEventListener('click', (ev) => {
  // The dim area around the box is the dialog itself. A click from the keyboard has no press (detail 0).
  const dim = ev.target === ev.currentTarget && (usageDown || ev.detail === 0);
  usageDown = false;
  if (dim || ev.target.closest('[data-usage-close]')) return closeUsage();
  if (ev.target.closest('a[href^="#/"]')) closeUsage(false);
});

// ---------- full screen ----------
// The map canvas alone fills the whole monitor, with its legend, zoom buttons and an Esc note.
// Where the browser has no full-screen mode (an iPhone), it fills the window instead. Esc, F, F11 or the button leaves it.

const fullDisplayQuery = matchMedia('(display-mode: fullscreen)');

function mapFull() {
  return document.body.classList.contains('map-full');
}

// The button keeps one name, and aria-pressed says whether it is on; the tooltip says what a click does.
function fullLabel() {
  return document.fullscreenEnabled ? 'Full screen' : 'Fill the window';
}

function updateFullHint(on) {
  const hint = $('#map-full-hint');
  if (!hint) return;
  hint.hidden = !on;
  if (!on) return;
  const f11Only = !document.fullscreenElement && fullDisplayQuery.matches;
  hint.innerHTML = f11Only
    ? 'Press <kbd>Esc</kbd> or <kbd>F11</kbd> to exit full screen'
    : 'Press <kbd>Esc</kbd> to exit full screen';
}

// In full screen the toolbar waits above the top edge. The mouse near that edge brings it down.
let barTimer = 0;
function showBar(ms) {
  document.body.classList.add('bar-on');
  clearTimeout(barTimer);
  barTimer = ms ? setTimeout(() => document.body.classList.remove('bar-on'), ms) : 0;
}
document.addEventListener('pointermove', (ev) => {
  if (!mapFull() || ev.pointerType === 'touch') return;
  if (ev.clientY < 60) showBar(0);
  else if (ev.clientY > 90 && !barTimer) showBar(400);
});

function setMapFull(on) {
  document.body.classList.toggle('map-full', on);
  const label = fullLabel();
  const exitTip = document.fullscreenEnabled ? 'Leave full screen' : 'Stop filling the window';
  const btn = $('[data-zoom="full"]');
  if (btn) {
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? exitTip : label;
    btn.innerHTML = svgIcon(on ? ICONS.fullExit : ICONS.full);
  }
  const headBtn = $('[data-map-full]');
  if (headBtn) {
    headBtn.setAttribute('aria-pressed', String(on));
    headBtn.title = on ? exitTip : 'Show the map on the whole screen';
    headBtn.innerHTML = svgIcon(on ? ICONS.fullExit : ICONS.full);
    headBtn.setAttribute('aria-label', label);
  }
  updateFullHint(on);
  // On the way in it shows for a moment, so nobody has to guess where it went.
  if (on) showBar(2500);
  requestAnimationFrame(() => {
    refitSoon();
    drawMap();
  });
}

function toggleFull() {
  if (!mapFull()) {
    if (S.view !== 'map') return;
    setMapFull(true);
    if (document.fullscreenEnabled && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    return;
  }
  leaveFull();
}

// Leaves full screen, the browser's own as well.
function leaveFull() {
  setMapFull(false);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// In the browser's own full screen, the browser takes Esc: it leaves full screen without a key event
// the page sees, so an open side panel stays open until the next Esc.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && mapFull()) setMapFull(false);
  else if (mapFull()) updateFullHint(true);
});

// Pressing F11 on the map (including a popped-out map window) also expands the canvas to fill the monitor.
fullDisplayQuery.addEventListener('change', (ev) => {
  if (ev.matches) {
    if (S.view === 'map' && !mapFull()) setMapFull(true);
    else if (mapFull()) updateFullHint(true);
  } else if (mapFull() && !document.fullscreenElement) {
    setMapFull(false);
  }
});

let slashShortcutAt = 0;
document.addEventListener('keydown', (ev) => {
  const typing = ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'SELECT' || ev.target.isContentEditable);
  // Press / to go to the page's filter box.
  if (ev.key === '/' && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !typing && singleKeys() && !$('dialog[open]')) {
    const box = $(`#view-${S.view} input[aria-keyshortcuts="/"]`);
    if (box && box.offsetParent !== null) {
      ev.preventDefault();
      ev.stopPropagation();
      slashShortcutAt = Date.now();
      box.focus();
      box.select();
      return;
    }
  }
  if (ev.key === 'Escape' && !ev.defaultPrevented && !S.drawer && !$('dialog[open], details.menu[open]') && !$('#map-canvas').classList.contains('moving')) {
    if (S.view === 'map' && S.unplacedOpen) {
      ev.preventDefault();
      S.unplacedOpen = false;
      renderMap();
      return;
    }
    if (S.view === 'map' && S.handoffEdge) {
      ev.preventDefault();
      setHandoffEdge(null);
      return;
    }
    if (S.view === 'map' && S.mapQuery) {
      ev.preventDefault();
      setMapQuery('');
      return;
    }
    if (S.view === 'map' && S.focusKey) {
      ev.preventDefault();
      setMapFocus(null);
      return;
    }
    if (mapFull()) {
      ev.preventDefault();
      toggleFull();
    }
  }
});

function render() {
  if (pressing()) {
    press.waiting = true;
    return;
  }
  renderFacts();
  renderNotices();
  renderVersion();
  renderSignIn();
  const links = $$('.views li:not([hidden])').length;
  $('#nav-tasks').hidden = watchOnlyOn() || !(S.snap && (Array.isArray(S.snap.tasks) || canDispatchTask()));
  $('#nav-pulls').hidden = !repoGroups().length && !(S.snap && Array.isArray(S.snap.projects) && S.snap.projects.length > 0);
  if (links !== $$('.views li:not([hidden])').length) showPageLink();
  const asking = attentionItems().length;
  document.title = `${asking ? `(${asking}) ` : ''}${pageName()} · Pleni`;
  if (S.view === 'map') renderMap();
  else if (S.view === 'list') renderList();
  else if (S.view === 'projects') renderProjects();
  else if (S.view === 'activity') renderActivity();
  else if (S.view === 'tasks') renderTasks();
  else if (S.view === 'pulls') renderPulls();
  else if (S.view === 'settings') {
    if (S.set && S.set.info && S.set.control !== canControl()) {
      renderSettingsForm();
      loadDevices(true);
      loadHooks(true);
      loadRelay(true);
      loadModels(false);
      for (const app of Object.keys(MODEL_APPS)) paintAppModels(app);
    } else {
      paintModels();
      loadDevices(false);
      loadHooks(false);
      loadRelay(false);
    }
  }
  if (S.drawer) renderDrawerParts();
  if ($('#find').open) paintFind();
  announce();
}

function renderFacts() {
  const c = (S.snap && S.snap.counts) || {};
  let live = ['', 'Live'];
  if (S.conn === 'error') live = ['bad', 'Cannot reach Pleni'];
  else if (S.conn === 'locked') live = ['bad', 'Sign in needed'];
  else if (document.hidden) live = ['paused', 'Paused'];
  else if (S.conn === 'starting') live = ['paused', 'Starting'];
  const parts = [];
  if (S.snap) {
    const needs = attentionItems().length;
    parts.push(`<span class="f-working"><b>${num(c.working)}</b> working</span>`);
    // The count is also the way there: each click goes to the next session that needs you.
    if (needs) parts.push(`<button type="button" class="f-needs" data-next-needs title="Go to the next one that needs you (N)"><b>${needs}</b> ${needs === 1 ? 'needs' : 'need'} you</button>`);
  }
  parts.push(`<span class="live ${live[0]}"><span>${live[1]}</span></span>`);
  setHtml($('#facts'), parts.join(''));
  // The time changes with every answer, so it is set in place and not part of the markup.
  $('#facts .live').title = S.lastOk ? `Updated ${clock(S.lastOk, true)}` : '';
}

function notice(bad, title, text) {
  return `<div class="notice${bad ? ' bad' : ''}"><span class="k">${esc(title)}</span><span class="v">${esc(text)}</span></div>`;
}

// ---- version ----
// The first answer says which Pleni this page came with. A later answer from another version means
// Pleni was updated and started again, while this page still runs the old code.
const VERSION_TEXT = /^[0-9A-Za-z.+-]{1,40}$/;

function noteVersion(version, build) {
  if (typeof version !== 'string' || !VERSION_TEXT.test(version)) return;
  const now = { version, build: typeof build === 'string' && /^[0-9a-f]{7,40}$/.test(build) ? build : null };
  if (!S.about) S.about = now;
  S.aboutNow = now;
}

function versionText(about, long) {
  if (!about) return '';
  return about.build ? `${about.version} (${long ? 'commit ' : ''}${about.build})` : about.version;
}

function renderVersion() {
  const el = $('#brand-version');
  setText(el, S.about ? S.about.version : '');
  if (S.about) el.title = `Pleni ${versionText(S.about, true)}`;
  setText($('#settings-version'), S.about ? ` This is Pleni ${versionText(S.about, true)}.` : '');
}

function updatedTo() {
  const a = S.about;
  const b = S.aboutNow;
  return a && b && (a.version !== b.version || a.build !== b.build) ? b : null;
}

function renderNotices() {
  const out = [];
  // The map steps back while it only shows how things were.
  document.body.classList.toggle('stale', S.conn === 'error');
  const newer = updatedTo();
  if (newer) out.push(notice(false, 'Pleni was updated.', `It now runs version ${versionText(newer, true)}. Reload this page to use it.`));
  if (S.conn === 'error') out.push(notice(true, 'Cannot reach Pleni.', `${S.connError} The page keeps trying every few seconds.`));
  // A tool this computer does not have is no trouble; Where Pleni looks says so.
  const src = (S.snap && S.snap.sources) || {};
  for (const [name, label] of [['claude', 'Claude Code'], ['codex', 'Codex'], ['grok', 'Grok'], ['grokbot', 'Grok Bot'], ['antigravity', 'Antigravity CLI'], ['mailbox', 'The mailbox']]) {
    const s = src[name];
    if (s && s.enabled && s.ok === false && !s.missing) out.push(notice(false, `${label} could not be read.`, s.error || 'Pleni will try again.'));
  }
  // HQ's own trouble is the mailbox's, above; each project mailbox says its own.
  for (const b of hqBoxes()) {
    if (b.id !== 'hq' && b.error) out.push(notice(false, `The mailbox of the project ${b.name} could not be read.`, `${b.error} The other projects go on.`));
  }
  setHtml($('#notices'), out.join(''));
}

// ---- sign-in ----
// Without a pass the API answers 401, and the sign-in box shows. It sends what the person typed (Pleni's
// password, its key, or a sign-in link) to POST /api/signin. The answer's cookie signs this browser
// in, and the page starts again.
let signingIn = false;

// The Wi-Fi address is plain http on another device; Pleni takes only the password there.
const WIFI_PAGE = !LOCAL_PAGE && location.protocol === 'http:';

function renderSignIn() {
  const box = $('#signin');
  const locked = S.conn === 'locked';
  // Before the first answer there is no page to go to yet.
  document.body.classList.toggle('signed-out', locked && !S.snap);
  if (box.hidden !== locked) return;
  box.hidden = !locked;
  $('#signin-key-note').hidden = WIFI_PAGE;
  // Only take the focus when nothing else has it, so a sign-in box never pulls it away.
  if (locked && document.activeElement === document.body) $('#signin-key').focus();
}

function signInMessage(text, bad = true) {
  $('#signin-msg').textContent = text;
  if (text && bad) $('#signin-key').setAttribute('aria-invalid', 'true');
  else $('#signin-key').removeAttribute('aria-invalid');
}

async function signIn() {
  const field = $('#signin-key');
  if (!field.value.trim()) {
    signInMessage('Type the password first.');
    field.focus();
    return;
  }
  if (signingIn) return;
  signingIn = true;
  signInMessage('Signing in…', false);
  try {
    await postJson('/api/signin', { secret: field.value });
    location.replace('/');
  } catch (err) {
    signInMessage(plainError(err));
    field.focus();
    field.select();
  } finally {
    signingIn = false;
  }
}

function storedTheme() {
  const t = readStore('pleni.theme');
  return t === 'light' || t === 'dark' ? t : null;
}

function applyTheme() {
  const t = storedTheme();
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const effective = t || (lightQuery.matches ? 'light' : 'dark');
  const label = effective === 'dark' ? 'Use the light theme' : 'Use the dark theme';
  const btn = $('#theme-toggle');
  btn.setAttribute('aria-label', label);
  btn.title = label;
  const select = $('#s-theme');
  if (select) select.value = t || 'system';
}

function setTheme(choice) {
  writeStore('pleni.theme', choice === 'light' || choice === 'dark' ? choice : null);
  applyTheme();
}

function toggleTheme() {
  const effective = storedTheme() || (lightQuery.matches ? 'light' : 'dark');
  setTheme(effective === 'dark' ? 'light' : 'dark');
}

lightQuery.addEventListener('change', applyTheme);

// The polite live region says the counts out loud, only when they change and at most every 15 s.
function summaryText(c) {
  const parts = [`${c.working || 0} working`, needYou(attentionItems().length)];
  return `${parts.join(', ')}.`;
}

function announce() {
  const c = S.snap && S.snap.counts;
  if (!c) return;
  const text = summaryText(c);
  if (!S.said) {
    S.said = text; // the first numbers are on screen already; stay quiet
    S.saidAt = Date.now();
    return;
  }
  if (text === S.said) {
    clearTimeout(S.sayTimer);
    S.sayTimer = 0;
    return;
  }
  const wait = S.saidAt + ANNOUNCE_MS - Date.now();
  if (wait <= 0) {
    $('#live-summary').textContent = text;
    S.said = text;
    S.saidAt = Date.now();
  } else if (!S.sayTimer) {
    S.sayTimer = setTimeout(() => {
      S.sayTimer = 0;
      announce();
    }, wait);
  }
}

function attentionItems() {
  return (S.snap && Array.isArray(S.snap.attention) ? S.snap.attention : []).filter((a) => a && a.key);
}

// What needs you, above the List: the same cards as beside the map, in a row.
function pageNeedsHtml() {
  const needs = attentionItems();
  if (!needs.length) return '';
  return `<h2>Needs you <span class="count">${needs.length}</span></h2>${needsHtml(needs, boardNarrow() ? 2 : 3)}`;
}

// The × that hides a notice. A notice without an id (from an older Pleni) cannot be dismissed.
function dismissHtml(a, text) {
  if (typeof a.id !== 'string' || !a.id) return '';
  return `<button type="button" class="attn-x" data-dismiss="${esc(a.id)}" data-at="${esc(num(a.at))}" aria-label="${esc(`Dismiss: ${text}`)}">${svgIcon(ICONS.close)}</button>`;
}

// First run, or nothing recent: say where Pleni looks and how to try the demo.
function welcomeHtml() {
  if (!S.roots && !S.rootsAsked) {
    S.rootsAsked = true;
    getJson('/api/settings')
      .then((info) => {
        S.roots = (info && info.roots) || {};
        S.recentHours = info && info.settings && info.settings.window ? info.settings.window.recentHours : null;
        if (info && typeof info.platform === 'string') S.hostPlatform = info.platform;
        render();
      })
      .catch(() => {});
  }
  const src = (S.snap && S.snap.sources) || {};
  const roots = S.roots || {};
  const hours = S.recentHours || 24;
  const join = (root, sub) => (root ? root.replace(/[\\/]+$/, '') + (root.includes('\\') && !root.includes('/') ? '\\' : '/') + sub : '');
  const state = (info) => {
    if (!info) return '';
    if (!info.enabled) return ' <span class="quiet">Turned off.</span>';
    if (info.missing) return ' <span class="quiet">Not found on this computer.</span>';
    if (info.ok === false) return ` <span class="src-bad">Could not read it. ${esc(String(info.error || 'Pleni will try again.').replace(/\.?$/, '.'))}</span>`;
    return ` <span class="src-ok">On, found ${num(info.count)}.</span>`;
  };
  const where = (path, fallback) => `<code>${esc(path || fallback)}</code>`;
  const mailbox = hasRelay()
    ? `<li><b>Mailboxes:</b> ${where(roots.mailbox, './mailboxes/')}, the automatic workspace for HQ and the four subscription labs.${state(src.mailbox)}</li>`
    : roots.mailbox ? `<li><b>Mailbox:</b> ${where(roots.mailbox, '')}, the folder you chose.${state(src.mailbox)}</li>` : '';
  return `<div class="welcome panel">
    <img src="/brand/pip-welcome.webp" alt="" width="168" height="168">
    <div>
      <h2>No sessions to show yet</h2>
      <p class="welcome-lead">Start a Claude Code, Codex, Grok, Grok Bot or Antigravity CLI session on this computer. It shows up here within a few seconds, with the helpers it starts and the work they hand to each other.</p>
      <p>Pleni shows sessions that were active in the last ${esc(plural(hours, 'hour', 'hours'))}. It only reads their files. It never changes them, and nothing leaves this computer.</p>
      <details class="fold">
        <summary>Where Pleni looks</summary>
        <ul>
          <li><b>Claude Code:</b> ${where(join(roots.claude, 'projects'), '~/.claude/projects')}, or the folder in <code>CLAUDE_CONFIG_DIR</code>.${state(src.claude)}</li>
          <li><b>Claude desktop app:</b> ${where(roots.claudeDesktop, 'its own settings folder')}, for better session names.</li>
          <li><b>Codex:</b> ${where(join(roots.codex, 'sessions'), '~/.codex/sessions')}, or the folder in <code>CODEX_HOME</code>.${state(src.codex)}</li>
          <li><b>Grok:</b> ${where(join(roots.grok, 'sessions'), '~/.grok/sessions')}, or the folder in <code>GROK_HOME</code>.${state(src.grok)}</li>
          <li><b>Grok Bot:</b> ${where(join(roots.grokbot, 'sand-client-persistence'), 'the Grok Bot desktop app folder')}.${state(src.grokbot)}</li>
          <li><b>Antigravity CLI:</b> ${where(join(roots.antigravity, 'brain'), '~/.gemini/antigravity-cli/brain')}.${state(src.antigravity)}</li>
          ${mailbox}
        </ul>
        <p><a href="#/settings/sources">Change where Pleni looks</a></p>
      </details>
      <h3>Just want to look around?</h3>
      <p>${hasRelay() ? 'In the Pleni folder, run <code>node bin/pleni.js --demo</code> in a terminal' : 'Run <code>npx pleni --demo</code> in a terminal'} and open the address it prints. The demo uses made-up sessions, so it needs nothing from you.</p>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------------------------
// map
// ---------------------------------------------------------------------------------------------

// Working mode keeps the person, sessions that are busy, waiting, failing, carrying a hand-off or
// active in the last 5 minutes, and everything above them. Parents expanded via "+N quiet" also
// include their direct quiet children; matching search hits are included too.
function workingSet(ix, hits = null) {
  const keep = new Set();
  const baseKeep = new Set();
  const now = serverNow();
  const open = S.drawer ? S.drawer.key : null;
  const live = (n) =>
    n.key === open || n.needs || n.status === 'working' || n.status === 'ready' || n.status === 'error' || ix.lit.has(n.key) || (isTime(n.lastAt) && now - n.lastAt < QUIET_MS);
  // A running relay is its normal state, not news: it shows when it halts or carries a hand-off,
  // and always while the AI tools button is on, with a tile for each AI tool.
  const tools = toolTilesOn();
  const relayNews = (n) => isRelay(n) && (tools || n.status === 'error' || ix.lit.has(n.key));
  const visit = (n, forceShow) => {
    const expandKids = S.expandedQuiet.has(n.key);
    let any = false;
    let anyBase = false;
    for (const k of ix.kids.get(n.key) || []) {
      const res = visit(k, expandKids);
      if (res.shown) any = true;
      if (res.base) anyBase = true;
    }
    const selfBase = anyBase || n.kind === 'person' || n.kind === 'tool' || (isSession(n) && live(n)) || relayNews(n);
    if (selfBase) baseKeep.add(n.key);
    const hit = !!(hits && hits.has(n.key));
    const selfShown = selfBase || any || forceShow || hit;
    if (selfShown) keep.add(n.key);
    return { shown: selfShown, base: selfBase };
  };
  ix.roots.forEach((r) => visit(r, false));
  return { keep, baseKeep };
}

// Nodes belonging to a focused tile's chain: the tile, its ancestors up to the root, and all descendants.
function focusChainSet(ix, key) {
  if (!key || !ix.byKey.has(key)) return null;
  const set = new Set();
  const anc = new Set();
  for (let cur = key; cur && !anc.has(cur); cur = treeParent(ix.byKey.get(cur), ix.byKey)) {
    anc.add(cur);
    set.add(cur);
  }
  const down = (k) => {
    set.add(k);
    for (const child of ix.kids.get(k) || []) down(child.key);
  };
  down(key);
  return { set, anc };
}

function matchesMapQuery(n, q) {
  if (!q) return false;
  const from = spawnerInfo(n);
  const fields = [
    titleOf(n), n.rank, PLATFORM_WORDS[n.platform], n.project, n.projectLabel, n.github,
    n.subtitle, n.model, n.modelLabel, STATUS_WORDS[statusOf(n)], from ? from.text : '',
    n.lastText, n.activity && n.activity.tool, n.activity && n.activity.detail,
  ];
  for (const f of fields) {
    if (f && String(f).toLowerCase().includes(q)) return true;
  }
  return false;
}

function mapSearchHits(ix) {
  const q = S.mapQuery.trim().toLowerCase();
  if (!q) return null;
  const hits = new Set();
  for (const n of ix.nodes) {
    if (matchesMapQuery(n, q)) hits.add(n.key);
  }
  return hits;
}

function mapFocusBarHtml(ix, hits) {
  const parts = [];
  if (S.focusKey && ix.byKey.has(S.focusKey)) {
    parts.push(`<span>Focusing on <b>${esc(titleOf(ix.byKey.get(S.focusKey)))}</b></span><button type="button" class="pill-btn" data-focus-clear>Show full map</button>`);
  }
  const q = S.mapQuery.trim();
  if (q) {
    const count = hits ? hits.size : 0;
    const msg = count ? `${plural(count, 'match', 'matches')} for "${q}"` : `No matches for "${q}"`;
    parts.push(`<span>${esc(msg)}</span><button type="button" class="pill-btn" data-search-clear>Clear</button>`);
  }
  return parts.join('');
}

function toggleQuietExpand(key) {
  if (!key) return;
  if (S.expandedQuiet.has(key)) S.expandedQuiet.delete(key);
  else S.expandedQuiet.add(key);
  refitSoon();
  renderMap();
}

function setMapFocus(key) {
  const next = key && S.index && S.index.byKey.has(key) ? key : null;
  S.focusKey = next;
  Object.assign(S.fv, { user: false, fitted: false });
  if (next && S.view !== 'map') {
    if (!S.popout) location.hash = '#/';
    setView('map', false);
  }
  if (next && S.drawer && !popoutSession() && !docked()) closeDrawer();
  renderMap();
}

function setMapQuery(value) {
  const next = String(value || '');
  S.mapQuery = next;
  const input = $('#map-search');
  if (input && input.value !== next) input.value = next;
  refitSoon();
  if (S.view === 'map') renderMap();
}

function mapDensityNow() {
  if (S.mapDensity === 'compact' || S.mapDensity === 'detailed') return S.mapDensity;
  const saved = readStore('pleni-density');
  if (saved === 'compact' || saved === 'detailed') return saved;
  return S.snap && S.snap.mapDensity === 'compact' ? 'compact' : 'detailed';
}

// The size and the arrangement are always the ones the person chose, never swapped behind their back.
function mapSize() {
  return mapDensityNow() === 'compact' ? FL_COMPACT : FL_DETAILED;
}

// Orthogonal line with softened corners.
function roundPath(pts, r = 7) {
  const p = pts.filter((q, i) => !i || Math.abs(q[0] - pts[i - 1][0]) > 0.01 || Math.abs(q[1] - pts[i - 1][1]) > 0.01);
  let d = `M${f1(p[0][0])} ${f1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [x0, y0] = p[i - 1];
    const [x1, y1] = p[i];
    const [x2, y2] = p[i + 1];
    const l1 = Math.hypot(x1 - x0, y1 - y0);
    const l2 = Math.hypot(x2 - x1, y2 - y1);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    if (rr < 0.5) {
      d += ` L${f1(x1)} ${f1(y1)}`;
      continue;
    }
    d += ` L${f1(x1 - ((x1 - x0) / l1) * rr)} ${f1(y1 - ((y1 - y0) / l1) * rr)} Q${f1(x1)} ${f1(y1)} ${f1(x1 + ((x2 - x1) / l2) * rr)} ${f1(y1 + ((y2 - y1) / l2) * rr)}`;
  }
  const z = p[p.length - 1];
  return `${d} L${f1(z[0])} ${f1(z[1])}`;
}

// A curve between two strips that are not parent and child (for example a mailbox planner and its
// coordinator). Strips in the same column get an arc that bows out to the right.
function crossPath(a, b, size) {
  const { W, H, GX } = size;
  const ay = a.y + (a.h || H) / 2;
  const by = b.y + (b.h || H) / 2;
  if (Math.abs(a.x - b.x) < 1) {
    const x = a.x + (a.w || W);
    const bow = Math.min(GX * 0.8, 36 + Math.abs(by - ay) / 6);
    return `M${f1(x)} ${f1(ay)} C${f1(x + bow)} ${f1(ay)}, ${f1(x + bow)} ${f1(by)}, ${f1(x)} ${f1(by)}`;
  }
  const right = a.x < b.x;
  const sx = right ? a.x + (a.w || W) : a.x;
  const tx = right ? b.x : b.x + (b.w || W);
  const dx = Math.max(60, Math.abs(tx - sx) / 2) * (right ? 1 : -1);
  return `M${f1(sx)} ${f1(ay)} C${f1(sx + dx)} ${f1(ay)}, ${f1(tx - dx)} ${f1(by)}, ${f1(tx)} ${f1(by)}`;
}

function packets(d, cls) {
  if (motionQuery.matches) return '';
  return [0, 1, 2]
    .map((i) => `<circle r="3.4" class="${cls}"><animateMotion dur="1.8s" begin="${f1(-i * 0.6)}s" repeatCount="indefinite" path="${d}"/></circle>`)
    .join('');
}

function edgeTipText(from, to, edge) {
  const lines = [`${keyName(from)} → ${keyName(to)}`];
  if (edge) {
    const downAt = toTime(edge.lastDown);
    if (edge.downLabel || downAt) {
      lines.push(`Work handed down: ${edge.downLabel || 'Started work'}${downAt ? ` (${ago(downAt)})` : ''}`);
    }
    const upAt = toTime(edge.lastUp);
    if (edge.upLabel || upAt) {
      lines.push(`Report coming up: ${edge.upLabel || 'Reported back'}${upAt ? ` (${ago(upAt)})` : ''}`);
    }
  }
  lines.push('Click for hand-off details');
  return lines.join('\n');
}

function edgeHitPath(from, to, d, edge) {
  const sel = S.handoffEdge && S.handoffEdge.from === from && S.handoffEdge.to === to;
  return `<path class="e-hit${sel ? ' selected' : ''}" data-edge-from="${esc(from)}" data-edge-to="${esc(to)}" d="${d}"><title>${esc(edgeTipText(from, to, edge))}</title></path>`;
}

function setHandoffEdge(edge) {
  if (!edge || !edge.from || !edge.to) S.handoffEdge = null;
  else if (S.handoffEdge && S.handoffEdge.from === edge.from && S.handoffEdge.to === edge.to) S.handoffEdge = null;
  else S.handoffEdge = { from: edge.from, to: edge.to };
  if (S.view === 'map') renderMap();
}

function handoffPopHtml(ix) {
  const sel = S.handoffEdge;
  if (!sel || !ix.byKey.has(sel.from) || !ix.byKey.has(sel.to)) return '';
  const edge = ix.edgeBy.get(`${sel.from}\n${sel.to}`) || ix.edgeBy.get(`${sel.to}\n${sel.from}`) || null;
  const fromBtn = `<button type="button" class="name" data-node="${esc(sel.from)}">${esc(keyName(sel.from))}</button>`;
  const toBtn = `<button type="button" class="name" data-node="${esc(sel.to)}">${esc(keyName(sel.to))}</button>`;
  const blocks = [];
  if (edge) {
    const downAt = toTime(edge.lastDown);
    if (edge.downLabel || downAt) {
      blocks.push(`<div class="handoff-row down">${downAt ? agoHtml(downAt) : ''}<span class="k">↓ Handed down</span>${esc(edge.downLabel || 'Started work')}</div>`);
    }
    const upAt = toTime(edge.lastUp);
    if (edge.upLabel || upAt) {
      blocks.push(`<div class="handoff-row up">${upAt ? agoHtml(upAt) : ''}<span class="k">↑ Reported back</span>${esc(edge.upLabel || 'Finished and reported back')}</div>`);
    }
  }
  const evs = (S.snap && Array.isArray(S.snap.events) ? S.snap.events : [])
    .filter((ev) => ev && ((ev.from === sel.from && ev.to === sel.to) || (ev.from === sel.to && ev.to === sel.from)))
    .slice(0, 6);
  const history = evs.length
    ? `<ul class="handoff-list">${evs
        .map((ev) => {
          const isUp = ev.kind === 'report' || ev.from === sel.to;
          const label = isUp ? `↑ ${keyName(ev.from)} → ${keyName(ev.to)}` : `↓ ${keyName(ev.from)} → ${keyName(ev.to)}`;
          return `<li><div class="h-meta"><span class="${isUp ? 'h-up' : 'h-down'}">${esc(label)}</span>${agoHtml(ev.at)}</div>${esc(ev.text || ev.kind || 'Hand-off')}</li>`;
        })
        .join('')}</ul>`
    : '';
  const emptyNote = !blocks.length && !history
    ? '<p class="handoff-empty">No hand-offs recorded between these two tiles yet. This line shows who started whom.</p>'
    : '';
  return (
    `<div class="handoff-head"><div class="handoff-pair">${fromBtn}<span class="ar" aria-hidden="true">→</span>${toBtn}</div>` +
    `<button type="button" class="icon-btn" data-handoff-close aria-label="Close hand-off details">${svgIcon(ICONS.close)}</button></div>` +
    `${blocks.join('')}${history}${emptyNote}`
  );
}

// Glowing line plus packets for each direction that is moving; returns how many are moving.
function flowWires(out, active, down, up) {
  let moving = 0;
  if (active === 'down' || active === 'both') {
    out.push(`<path class="e-flow e-down" d="${down}"/>${packets(down, 'pk-down')}`);
    moving++;
  }
  if (active === 'up' || active === 'both') {
    const u = up();
    out.push(`<path class="e-flow e-up" d="${u}"/>${packets(u, 'pk-up')}`);
    moving++;
  }
  return moving;
}

function needYou(n) {
  const count = n || 0;
  return `${count} ${count === 1 ? 'needs' : 'need'} you`;
}

function countsHtml(c) {
  const parts = [];
  if (c.working) parts.push(`<span class="c-working">${c.working} working</span>`);
  if (c.needs) parts.push(`<span class="c-needs">${needYou(c.needs)}</span>`);
  if (c.error) parts.push(`<span class="c-error">${plural(c.error, 'error', 'errors')}</span>`);
  if (!parts.length) parts.push(`<span>${c.total ? `${plural(c.total, 'session', 'sessions')}, all quiet` : 'No sessions'}</span>`);
  return `<span class="tile-counts">${parts.join('')}</span>`;
}

function countsPlain(c) {
  const parts = [];
  if (c.working) parts.push(`${c.working} working`);
  if (c.needs) parts.push(needYou(c.needs));
  if (c.error) parts.push(plural(c.error, 'error', 'errors'));
  return parts.join(', ') || (c.total ? `${plural(c.total, 'session', 'sessions')}, all quiet` : 'no sessions');
}

function isFeatureBranch(branch) {
  if (typeof branch !== 'string' || !branch) return false;
  const lower = branch.toLowerCase();
  return !MAIN_BRANCHES.has(branch) && !MAIN_BRANCHES.has(lower) && lower !== 'head' && lower !== 'dev';
}

function bareBranch(branch) {
  return isFeatureBranch(branch)
    ? branch.toLowerCase().replace(/^(?:claude|codex|grok|antigravity|feat|fix|chore|release)\//, '')
    : '';
}

function titleMatchesSlice(title, slice) {
  if (!title || !slice || slice.length < 4) return false;
  const words = slice.replace(/[-_/]+/g, ' ').trim();
  if (!words) return false;
  const normTitle = ` ${String(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  return normTitle.includes(` ${words} `);
}

const HEADLESS_ENTRIES = new Set(['codex_exec', 'sdk-cli', 'ephemeral cli', 'background cli', 'relay worker']);

function spawnerInfo(n) {
  if (!isSession(n)) return null;
  if (n.spawnedBy) {
    const live = S.index && S.index.byKey.get(n.spawnedBy);
    const name = live ? titleOf(live) : (n.spawnedByTitle || keyName(n.spawnedBy));
    const offChain = Boolean(n.parent && n.parent !== n.spawnedBy);
    return {
      key: n.spawnedBy,
      name,
      text: `Started by ${name}`,
      compactText: `From ${name}`,
      tip: offChain ? `Started by ${name} (now under ${bossName(n.parent)})` : `Started by ${name}`,
      offChain,
      unknown: false,
      direct: false,
    };
  }
  if (n.kind !== 'session' || HEADLESS_ENTRIES.has(n.entrypoint)) {
    return {
      key: null,
      name: '',
      text: 'Started by unknown session',
      compactText: 'Starter unknown',
      tip: 'Pleni could not tell which session started this worker. Drag it onto its lead to place it.',
      offChain: false,
      unknown: true,
      direct: false,
    };
  }
  const who = bossName('you');
  return {
    key: 'you',
    name: who,
    text: `Started by ${who}`,
    compactText: `From ${who}`,
    tip: `Started directly by ${who}`,
    offChain: false,
    unknown: false,
    direct: true,
  };
}

function spawnerTileHtml(from) {
  if (!from) return '';
  const cls = ['tile-from'];
  if (from.offChain) cls.push('off-chain');
  else if (from.unknown) cls.push('unknown');
  else if (from.direct) cls.push('short');
  return `<span class="${cls.join(' ')}" title="${esc(from.tip)}">${esc(from.compactText)}</span>`;
}

function matchBoss(n, b, projects) {
  if (!isSession(n) || !b || b.key === n.key) return null;
  if (n.spawnedBy && b.key === n.spawnedBy) return 'spawner';
  if (b.kind === 'project') {
    if (b.project && n.project && b.project.toLowerCase() === n.project.toLowerCase()) return 'project';
    if (Array.isArray(projects) && Array.isArray(n.projectIds) && projects.some((p) => p.name === b.project && n.projectIds.includes(p.id))) {
      return 'project';
    }
    return null;
  }
  if (!isSession(b)) return null;
  const sameRepo = Boolean(
    (n.github && b.github && n.github.toLowerCase() === b.github.toLowerCase()) ||
    (Array.isArray(n.projectIds) && n.projectIds.length > 0 && Array.isArray(b.projectIds) && b.projectIds.some((id) => n.projectIds.includes(id))) ||
    (n.project && b.project && n.project !== 'Other' && n.project.toLowerCase() === b.project.toLowerCase()),
  );
  if (!sameRepo) return null;
  const nBranch = bareBranch(n.subtitle);
  const bBranch = bareBranch(b.subtitle);
  if (nBranch && (nBranch === bBranch || titleMatchesSlice(b.title, nBranch))) return 'branch';
  if (bBranch && titleMatchesSlice(n.title, bBranch)) return 'branch';
  return 'project';
}

function sessionRepoInfo(n) {
  if (!isSession(n)) return null;
  const branch = isFeatureBranch(n.subtitle) ? n.subtitle : '';
  if (typeof n.github === 'string' && GITHUB_PATH.test(n.github)) {
    const short = n.github.split('/')[1];
    return {
      short,
      display: n.github.length <= 24 ? n.github : short,
      full: n.github,
      branch,
      isGithub: true,
    };
  }
  if (n.project && n.project !== 'Other') {
    const name = n.projectLabel || n.project;
    return { short: name, display: name, full: name, branch, isGithub: false };
  }
  return null;
}

// How long a helper has been working. The time is left out of the strip's name and set in place as
// the minutes pass, so the markup stays the same.
function elapsedBadgeHtml(n) {
  if (!isSession(n) || n.status !== 'working' || !isTime(n.startedAt)) return '';
  if (n.kind !== 'agent' && !HEADLESS_ENTRIES.has(n.entrypoint)) return '';
  const slow = Math.max(0, serverNow() - n.startedAt) >= stoppedLimitMs();
  const words = elapsedWords(n.startedAt);
  const tip = slow ? `Working for ${words}, longer than usual` : `Working for ${words}`;
  return `<span class="tile-run${slow ? ' slow' : ''}" data-elapsed="${esc(n.startedAt)}" title="${esc(tip)}">${esc(words)}</span>`;
}

function retryBadgeHtml(n, ix) {
  const r = ix && ix.retries && ix.retries.get(n.key);
  if (!r || r.count < 2) return '';
  return `<span class="tile-note" title="${esc(`Run ${r.round} of ${r.count} on ${r.slice} under this lead`)}">Run ${r.round} of ${r.count}</span>`;
}

function conflictBadgeHtml(n) {
  const list = Array.isArray(n.conflicts) ? n.conflicts : [];
  if (!list.length) return '';
  const names = list.map(keyName).join(', ');
  return `<span class="tile-warn" title="${esc(`Working in the same folder as ${names}`)}">${svgIcon(ICONS.warn)}</span>`;
}

function unplacedWorkers(ix) {
  if (!ix) return [];
  const projects = S.snap && Array.isArray(S.snap.projects) ? S.snap.projects : [];
  const rankScore = { spawner: 4, branch: 3, project: 2 };
  const out = [];
  for (const n of ix.nodes) {
    if (!isSession(n) || n.placement === 'manual') continue;
    const from = spawnerInfo(n);
    if (!from || (!from.unknown && !from.offChain)) continue;
    const below = belowKeys(ix, n.key);
    let best = null;
    let bestScore = null;
    for (const b of ix.nodes) {
      if (b.key === n.key || b.key === n.parent || below.has(b.key)) continue;
      if (!isSession(b) && b.kind !== 'project') continue;
      const m = matchBoss(n, b, projects);
      if (!m) continue;
      const tier = m === 'project' && b.kind === 'project' ? 1 : (rankScore[m] || 1);
      const score = [tier, b.status === 'working' ? 1 : 0, b.lastAt || 0];
      if (!bestScore || score[0] > bestScore[0] || (score[0] === bestScore[0] && (score[1] > bestScore[1] || (score[1] === bestScore[1] && score[2] > bestScore[2])))) {
        best = b;
        bestScore = score;
      }
    }
    out.push({ node: n, from, suggestion: best });
  }
  out.sort((a, b) => (b.node.status === 'working') - (a.node.status === 'working') || (b.node.lastAt || 0) - (a.node.lastAt || 0));
  return out;
}

function unplacedTrayHtml(items) {
  if (!S.unplacedOpen || !items.length) return '';
  const canMoveNow = canControl() && !(S.snap && S.snap.demo === true);
  const rows = items.map(({ node: n, from, suggestion }) => {
    const repo = sessionRepoInfo(n);
    const meta = [repo ? (repo.branch ? `${repo.short}, ${repo.branch}` : repo.short) : '', from.text].filter(Boolean).join(', ');
    const moveBtn = canMoveNow && suggestion
      ? `<button type="button" class="btn primary" data-quick-move="${esc(n.key)}" data-quick-boss="${esc(suggestion.key)}">Move under ${esc(titleOf(suggestion))}</button>`
      : '';
    return (
      `<li class="unplaced-item"><div class="unplaced-top">${markHtml(n, 'small')}<button type="button" class="name" data-node="${esc(n.key)}">${esc(titleOf(n))}</button></div>` +
      `<div class="unplaced-sub">${esc(meta)}</div>` +
      `<div class="unplaced-acts">${moveBtn}<button type="button" class="btn" data-node="${esc(n.key)}">Open</button></div></li>`
    );
  });
  return (
    `<div class="unplaced-head"><h3>${esc(plural(items.length, 'unplaced worker', 'unplaced workers'))}</h3>` +
    `<button type="button" class="icon-btn" data-unplaced-close aria-label="Close unplaced workers">${svgIcon(ICONS.close)}</button></div>` +
    `<ul class="unplaced-list">${rows.join('')}</ul>`
  );
}

function rollupTip(c) {
  const parts = [`Spawned ${plural(c.total, 'helper', 'helpers')}`];
  const states = [];
  if (c.working) states.push(`${c.working} working`);
  if (c.needs) states.push(needYou(c.needs));
  if (c.error) states.push(plural(c.error, 'error', 'errors'));
  if (c.ready) states.push(`${c.ready} finished`);
  if (c.done) states.push(`${c.done} done`);
  if (states.length) parts.push(states.join(', '));
  if (c.tokens > 0) parts.push(`${tokensText(c.tokens)} tokens combined`);
  const usd = formatUsd(c.costUsd);
  if (usd) parts.push(usd);
  return parts.join(', ');
}

// The model and effort in a few words: "Opus 5.6 high". Who chose them is in the side panel.
function shortModel(n) {
  return [n.modelLabel || prettyModel(n.model), n.effort].filter(Boolean).join(' ');
}

// An id for a tile's time, from its key, so the tile can point at it (aria-describedby).
const timeIdOf = (key) => `tt-${String(key).replace(/[^A-Za-z0-9]+/g, '-')}`;

// Tiles that hold no session (you, a project, an AI tool, a relay) are low, like a divider.
const isLow = (n) => !isSession(n);

// How far a tile is pulled out of line: only one that needs you is.
const pullOf = (n, size) => (statusOf(n) === 'needs' ? size.PULL : 0);

// A session's tile, line by line: status and model, what it is doing, where it works and who started it.
function sessionLines(n, compact, status, ix) {
  const repo = sessionRepoInfo(n);
  const from = spawnerInfo(n);
  const extra = isExtraClaude(n);
  const acct = extra ? shortAccount(n) : '';
  const tokens = extra ? sessionTokensShort(n) : '';
  const conflict = conflictBadgeHtml(n);
  const words = STATUS_WORDS[status] || 'Unknown';
  const state = `<span class="state">${esc(words)}</span>${elapsedBadgeHtml(n)}`;
  // A helper's tile says who started it. Its folder shows when it is not its starter's folder, or
  // when there is room for both whole, and its branch is in the side panel.
  const starter = from && from.key && from.key !== 'you' ? ix.byKey.get(from.key) : null;
  const starterRepo = starter ? sessionRepoInfo(starter) : null;
  const helper = !!from && !from.direct;
  const branch = repo && !helper ? repo.branch : '';
  let repoHtml = repo
    ? `<span class="tile-repo" title="${esc(repo.branch ? `${repo.full} (${repo.branch})` : repo.full)}"><span class="tile-repo-in" style="--n:${repo.short.length}">${svgIcon(ICONS.repo)}<span class="tile-repo-name">${esc(repo.short)}</span>${branch ? `<span class="tile-repo-branch">${esc(branch)}</span>` : ''}</span></span>`
    : '<span class="tile-repo none">No folder</span>';
  const sameRepo = helper && (!repo || (!!starterRepo && starterRepo.full === repo.full));
  if (compact && (sameRepo || !repo)) repoHtml = '';
  const foot = `<span class="tile-foot${sameRepo ? ' either' : ''}">${compact ? state + conflict : ''}${repoHtml}${spawnerTileHtml(from)}</span>`;
  const model = [shortModel(n), tokens].filter(Boolean).join(', ');
  const html = compact
    ? foot
    : `<span class="tile-state">${state}${conflict}${retryBadgeHtml(n, ix)}` +
      (n.rank ? `<span class="tile-rank">${esc(n.rank)}</span>` : '') +
      (acct ? `<span class="tile-acct" title="${esc(n.accountLabel || 'Console (API credits)')}">${esc(acct)}</span>` : '') +
      `<span class="tile-model" title="${esc([modelText(n), tokens].filter(Boolean).join(', '))}">${esc(model)}</span></span>` +
      `<span class="tile-text">${doingHtml(doing(n))}</span>${foot}`;
  const said = [words, n.rank, PLATFORM_WORDS[n.platform], acct, repo ? repo.full : '', from ? from.text : '', conflict ? 'Same folder warning' : '', modelText(n), tokens];
  return { html, said };
}

// The tile of a project, an AI tool, a relay or the person: a name, and how their sessions are doing.
function dividerLines(n, status, counts, unread) {
  let words = unread ? BOX_UNREAD : '';
  const quietRelay = isRelay(n) && !counts.total;
  // "Working" would only repeat the counts beside it.
  if (isRelay(n) && (quietRelay || status !== 'working')) words = STATUS_WORDS[status] || 'Unknown';
  return {
    html: `<span class="tile-state">${words ? `<span class="state">${esc(words)}</span>` : ''}${quietRelay ? '' : countsHtml(counts)}</span>`,
    said: [rankLine(n), words, quietRelay ? '' : countsPlain(counts)],
  };
}

// One tile, drawn like a strip on a control room's board. Its solid edge carries the AI tool's colour
// and mark, and how many helpers are under it. Everything else has the same place on every tile.
function tileHtml(p, L, ix, hits = null) {
  const n = p.n;
  const compact = !!L.size.compact;
  const status = statusOf(n);
  const cls = ['tile', `k-${safeClass(n.kind || 'session')}`];
  if (compact) cls.push('compact');
  if (isLow(n)) cls.push('low');
  const lab = labOfNode(n);
  if (lab) cls.push(`pf-${safeClass(lab)}`);
  if (status) cls.push(`st-${status}`);
  if (Array.isArray(n.conflicts) && n.conflicts.length) cls.push('has-conflict');
  if (hits) cls.push(hits.has(n.key) ? 'hit-match' : 'dim-match');
  const quiet = L.quiet.get(n.key);
  // A project mailbox of an HQ that Pleni cannot read shows so on its project's tile.
  const unread = boxesOfTile(n).some((b) => b.error);
  if (unread) cls.push('st-error');
  const title = titleOf(n);
  const counts = ix.counts.get(n.key) || { total: 0 };
  const session = isSession(n);
  const lines = session ? sessionLines(n, compact, status, ix) : dividerLines(n, status, counts, unread);
  const id = timeIdOf(n.key);
  const when = session ? agoShortHtml(n.lastAt) : '';
  const time = when ? `<span class="tile-time" id="${id}"><span class="sr-only">Last active </span>${when}</span>` : '';
  const under = session && counts.total ? `<span class="hold-n" title="${esc(rollupTip(counts))}">${counts.total}</span>` : '';
  const label = [title, ...lines.said, under ? plural(counts.total, 'helper', 'helpers') : '', quiet && quiet.hidden ? `${quiet.hidden} quiet not shown` : ''];
  return (
    `<button type="button" class="${cls.join(' ')}" data-node="${esc(n.key)}" aria-label="${esc(label.filter(Boolean).join(', '))}"${time ? ` aria-describedby="${id}"` : ''}>` +
    `<span class="hold" aria-hidden="true">${markFor(n).svg}${under}</span>` +
    `<span class="tile-top"><span class="tile-title">${esc(title)}</span>${time}</span>` +
    `${lines.html}</button>`
  );
}

// "+3 quiet", for the helpers of a tile that are left out because they are quiet: a button of its own.
function quietHtml(n, q, onLine) {
  const count = q.hidden || q.open;
  const helpers = plural(count, 'quiet helper', 'quiet helpers');
  const tip = `${q.hidden ? 'Show' : 'Hide'} ${helpers} under ${titleOf(n)}`;
  return `<button type="button" class="tile-quiet${q.open ? ' expanded' : ''}${onLine ? ' on-line' : ''}" data-quiet-toggle="${esc(n.key)}" aria-pressed="${!q.hidden}" aria-label="${esc(tip)}" title="${esc(tip)}">${q.hidden ? `+${count}<span> quiet</span>` : `Hide<span> ${count}</span>`}</button>`;
}

// ---- keeping tiles in place ----
// Each tile keeps its own element from one repaint to the next, so it can slide to a new place, the
// mouse stays on it, and focus is never lost.
const strips = new Map(); // id -> { el, html, shape }

function newStrip(html) {
  const box = document.createElement('template');
  box.innerHTML = html;
  return box.content.firstElementChild;
}

// Gives an element the classes, attributes and content of new markup, without swapping it out.
const KEPT_CLASSES = ['chain', 'sel', 'point'];
function morphStrip(el, html) {
  const next = newStrip(html);
  for (const c of KEPT_CLASSES) if (el.classList.contains(c)) next.classList.add(c);
  for (const { name } of [...el.attributes]) if (name !== 'style' && !next.hasAttribute(name)) el.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  el.replaceChildren(...next.childNodes);
}

function setPlace(el, it) {
  const want = { left: `${f1(it.x)}px`, top: `${f1(it.y)}px`, width: it.w ? `${f1(it.w)}px` : '' };
  for (const [prop, value] of Object.entries(want)) if (el.style[prop] !== value) el.style[prop] = value;
}

// items: [{ id, html, x, y, w }] in map order. x and y are where the tile's top left corner goes, w
// its width when it is not the usual one.
function patchStrips(box, items) {
  const first = !strips.size;
  const wanted = new Set(items.map((it) => it.id));
  for (const [id, s] of strips) {
    if (wanted.has(id)) continue;
    s.el.remove();
    strips.delete(id);
  }
  const active = box.contains(document.activeElement) ? document.activeElement : null;
  let at = box.firstElementChild;
  for (const it of items) {
    let s = strips.get(it.id);
    if (!s) {
      s = { el: newStrip(it.html), html: it.html, shape: shapeOf(it.html) };
      if (!first) s.el.classList.add('enter');
      strips.set(it.id, s);
    } else if (s.html !== it.html) {
      const shape = shapeOf(it.html);
      if (shape === s.shape) refreshAgo(s.el);
      else morphStrip(s.el, it.html);
      s.html = it.html;
      s.shape = shape;
    }
    setPlace(s.el, it);
    if (at === s.el) at = at.nextElementSibling;
    else box.insertBefore(s.el, at);
  }
  // Moving an element in the page takes its focus away; this gives it back.
  if (active && active.isConnected && document.activeElement !== active) {
    restoringFocus = true;
    active.focus({ preventScroll: true });
    restoringFocus = false;
  }
}

// ---- the chain of command ----
// Pointing at a tile, or opening it, lights the lines from it up to you.
function paintChain() {
  const L = S.layout;
  if (!L || !L.lines) return;
  const open = S.drawer ? S.drawer.key : null;
  const key = [S.pointKey, open].find((k) => k && L.pos.has(k)) || null;
  const chain = new Set();
  for (let p = key ? L.pos.get(key) : null; p && !chain.has(p.n.key); p = p.parent ? L.pos.get(p.parent) : null) chain.add(p.n.key);
  for (const [id, s] of strips) {
    s.el.classList.toggle('chain', chain.has(id));
    s.el.classList.toggle('sel', id === open);
    s.el.classList.toggle('point', id === S.pointKey);
  }
  $('#wires-chain').setAttribute('d', [...chain].map((k) => L.lines.get(k) || '').join(' ').trim());
}

// ---- the preview ----
// Resting on a tile that is too small to read shows its whole story beside it. It is only a picture of
// what the side panel says, so it takes no clicks, and screen readers skip it.
const PEEK_MS = 300;
const peek = { key: null, want: null, timer: 0 };

function needsPeek() {
  const L = S.layout;
  return !!L && !L.outline && (!!L.size.compact || S.fv.k < PEEK_ZOOM);
}

function peekHtml(n) {
  const status = statusOf(n);
  const lab = labOfNode(n);
  const c = S.index.counts.get(n.key) || { total: 0 };
  const row = (label, value) => (value ? `<div class="pk-row"><span>${esc(label)}</span><span>${esc(value)}</span></div>` : '');
  const out = [`<div class="pk-head${lab ? ` pf-${safeClass(lab)}` : ''}">${markHtml(n, 'small')}<b>${esc(titleOf(n))}</b></div>`];
  if (status) {
    const kind = [n.rank, PLATFORM_WORDS[n.platform]].filter(Boolean).join(', ');
    out.push(`<div class="pk-state st-${status}"><span class="state">${esc(STATUS_WORDS[status])}</span>${elapsedBadgeHtml(n)}<span class="quiet">${esc(kind)}</span></div>`);
  }
  if (isSession(n)) {
    const d = doing(n);
    if (d) out.push(`<p class="pk-text${n.needs ? ' needs' : ''}">${doingHtml(d)}</p>`);
    if (n.lastText && d && d.text !== n.lastText) out.push(`<p class="pk-text"><span class="quiet">Last said:</span> ${esc(n.lastText)}</p>`);
    const repo = sessionRepoInfo(n);
    const from = spawnerInfo(n);
    if (repo) out.push(row('Works in', repo.branch ? `${repo.full}, ${repo.branch}` : repo.full));
    if (from) out.push(row('Started by', from.unknown ? 'An unknown session' : from.name));
    if (n.parent && from && n.parent !== from.key) out.push(row('Reports to', bossName(n.parent)));
    out.push(row('Model', modelText(n)));
    if (isTime(n.lastAt)) out.push(`<div class="pk-row"><span>Last active</span><span>${agoHtml(n.lastAt)}</span></div>`);
  }
  if (c.total) out.push(row(isSession(n) ? 'Helpers' : 'Sessions', `${c.total}, ${countsPlain(c)}`));
  return out.join('');
}

function peekSoon(key) {
  if (peek.want === key) return;
  peek.want = key;
  clearTimeout(peek.timer);
  // Going from one tile to the next while a preview is up shows the next one at once.
  peek.timer = setTimeout(() => showPeek(key), peek.key ? 60 : PEEK_MS);
}

function hidePeek() {
  clearTimeout(peek.timer);
  peek.want = null;
  peek.key = null;
  $('#peek').hidden = true;
}

// After a repaint, the preview says what is true now.
function refreshPeek() {
  if (!peek.key) return;
  const n = S.index.byKey.get(peek.key);
  if (n && strips.has(peek.key)) setHtml($('#peek'), peekHtml(n));
  else hidePeek();
}

function showPeek(key) {
  const n = S.index && S.index.byKey.get(key);
  const s = strips.get(key);
  if (!n || !s || tileMove.on || S.view !== 'map' || (S.drawer && S.drawer.key === key)) {
    hidePeek();
    return;
  }
  const box = $('#peek');
  setHtml(box, peekHtml(n));
  box.hidden = false;
  peek.key = key;
  // Beside the tile, on the side with room, and always whole on the screen. Right is best: who started
  // the tile is on its left. There it may cover the updates, but not a session that is open.
  const r = s.el.getBoundingClientRect();
  const edge = S.drawer ? $('#map-canvas').getBoundingClientRect().right : innerWidth;
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  let x = r.right + 12;
  if (x + w > edge - 8) x = r.left - w - 12;
  if (x < 8) x = Math.max(8, Math.min(innerWidth - w - 8, r.left));
  const beside = x >= r.right || x + w <= r.left;
  let y = beside ? r.top + r.height / 2 - h / 2 : r.bottom + 10;
  if (!beside && y + h > innerHeight - 8) y = r.top - h - 10;
  box.style.left = `${f1(x)}px`;
  box.style.top = `${f1(Math.max(8, Math.min(innerHeight - h - 8, y)))}px`;
}

// '1' once the person hid the guide, 'show' once they asked for it back. Until then it shows by
// itself, and goes away when there is a project and a first task: Pleni is set up by then.
const GUIDE_KEY = 'pleni.guide.dismissed';

function guideDismissed() {
  const saved = readStore(GUIDE_KEY);
  if (saved === '1' || saved === 'show') return saved === '1';
  const steps = setupSteps('');
  return !S.snap || (steps[0].done && steps[2].done);
}

function setGuideDismissed(hide) {
  writeStore(GUIDE_KEY, hide ? '1' : 'show');
  render();
  if (S.view === 'settings' && S.set) renderSettingsForm();
}

function relayAnyRunning() {
  if (S.relay && S.relay.data && S.relay.data.running === true) return true;
  const nodes = S.snap && Array.isArray(S.snap.nodes) ? S.snap.nodes : [];
  return nodes.some((n) => n && n.kind === 'relay' && n.status === 'working');
}

// The steps from a fresh Pleni to a first task, with a tick on the ones that are done.
function setupSteps(where) {
  const snap = S.snap || {};
  return [
    {
      name: 'Add a project folder',
      done: (Array.isArray(snap.projects) && snap.projects.length > 0) || projectFolderEntries().length > 0,
      why: 'Pick the folder of a Git repository, so agents work in safe branches and not in your main copy.',
      go: '<a class="btn" href="#/projects">Open Projects</a>',
      href: '#/projects',
    },
    {
      name: 'Start the relay',
      done: relayAnyRunning(),
      why: 'Choose the models for your planner and coordinator, then start the relay. It hands out waiting tasks by itself.',
      go: where === 'orchestrator' ? '<a class="btn" href="#s-h-relay">Go to Relay below</a>' : '<a class="btn" href="#/settings/orchestrator">Open Orchestrator</a>',
      href: '#/settings/orchestrator',
    },
    {
      name: 'Give out a task',
      done: Array.isArray(snap.tasks) && snap.tasks.length > 0,
      why: 'Choose an AI lab and a project folder, and say what to do. Pleni makes a separate copy of the project and starts the worker.',
      go: canDispatchTask() ? '<button type="button" class="btn primary" data-dispatch-open="">Dispatch task</button>' : '<a class="btn" href="#/tasks">Open Tasks</a>',
      href: '#/tasks',
    },
  ];
}

const guideWanted = () => hasRelay() && !watchOnlyOn() && !guideDismissed() && !S.popout;

// The guide in full, for Tasks and for Settings, then Orchestrator.
function guideHtml(where) {
  if (!guideWanted()) return '';
  const step = (s, i) =>
    `<li class="guide-step${s.done ? ' done' : ''}"><h3><span class="guide-n" aria-hidden="true">${s.done ? svgIcon(ICONS.tick) : i + 1}</span>${esc(s.name)}${s.done ? '<span class="sr-only"> (done)</span>' : ''}</h3><p>${esc(s.why)}</p>${s.done ? '' : s.go}</li>`;
  return (
    '<section class="guide" aria-label="How to set up your AI team">' +
    '<div class="guide-head"><div><h2>Set up your AI team</h2>' +
    '<p class="guide-sub">Codex, Claude Code, Antigravity and Grok can take tasks from here, on the plans you already have.</p></div>' +
    '<button type="button" class="btn" data-guide-dismiss>Hide this guide</button></div>' +
    `<ol class="guide-steps">${setupSteps(where).map(step).join('')}</ol>` +
    '<p class="guide-sub">Then watch the map, answer what comes up under Needs you, and merge the finished work under Pull requests.</p></section>'
  );
}

// The same steps, small, in the updates panel on the map. It goes away by itself once all are done.
function setupHtml() {
  if (!guideWanted()) return '';
  const steps = setupSteps('map');
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return '';
  const row = (s) => `<li class="${s.done ? 'done' : ''}">${s.done ? `${svgIcon(ICONS.tick)}<span>${esc(s.name)}<span class="sr-only"> (done)</span></span>` : `<span class="dot" aria-hidden="true"></span><a href="${s.href}">${esc(s.name)}</a>`}</li>`;
  return (
    `<section class="live-setup" aria-labelledby="live-setup-h"><h3 id="live-setup-h">Set up your AI team <span class="quiet">${done} of ${steps.length} done</span></h3>` +
    `<ol>${steps.map(row).join('')}</ol><button type="button" class="link" data-guide-dismiss>Hide this</button></section>`
  );
}

// False in a copy from npm (npx pleni): the relay and its mailboxes come only with a clone of Pleni.
function hasRelay() {
  return !(S.snap && S.snap.actions && S.snap.actions.relay === false);
}

function cloneNoteHtml() {
  return `The mailbox relay and its tasks come only with a clone of Pleni, not with <code>npx pleni</code>. ${githubLink('Seckcey/pleni', '#start-here', 'See how to get one')}`;
}

function watchOnlyOn() {
  return !!(S.snap && S.snap.watchOnly === true);
}

// ---- the updates panel ----
// Beside the map on a wide screen, around it on a narrow one: who needs you, then the newest
// hand-offs. Who is working is not listed again: that is what the tiles are for.
const feedLimit = () => (boardNarrow() ? 8 : 40);

// Until the person chooses, a screen wide enough for both shows it.
const liveOpen = () => S.streamOpen ?? innerWidth >= LIVE_WIDE;

function toggleMapStream(next) {
  // A session's panel is in its place: the button brings the updates back.
  const covered = docked();
  if (covered) closeDrawer();
  S.streamOpen = typeof next === 'boolean' ? next : covered || !liveOpen();
  writeStore('pleni.mapStream', S.streamOpen ? '1' : '0');
  refitSoon();
  renderMap();
}

// The task a notice is about ("task:<id>", or "task:<mailbox>:<id>" in an HQ), when Pleni lists it.
function taskOfNotice(a) {
  if (!String(a.key).startsWith('task:') || !S.snap || !Array.isArray(S.snap.tasks)) return null;
  const id = String(a.key).slice(5);
  return S.snap.tasks.find((t) => t && (id === t.id || id === `${t.box}:${t.id}`)) || null;
}

// A notice in parts. Its words start with the session's name; here the name is the heading, so it
// is not said twice, and a question is shown in the session's own words when Pleni has them.
function noticeParts(a) {
  const task = taskOfNotice(a);
  if (task) {
    const words = { review: 'Ready for review', question: 'Asking a question that holds up its work' };
    return { n: null, title: str(task.title) || task.id, kind: words[a.kind] || cap(a.kind), text: str(task.boxName) };
  }
  const n = S.index.byKey.get(a.key) || null;
  const title = n ? titleOf(n) : '';
  let kind = ATTN_WORDS[a.kind] || cap(a.kind) || 'Needs a look';
  let text = str(a.text);
  if (title && text.startsWith(`${title} `)) text = cap(text.slice(title.length + 1));
  if (n && n.needs && a.kind === 'needs') {
    kind = NEEDS_WORDS[n.needs.kind] || kind;
    text = n.needs.text || '';
  } else if (a.kind === 'error') {
    text = (n && n.lastText) || '';
    kind = 'Stopped with an error';
  }
  return { n, title: title || kind, kind: title ? kind : '', text };
}

function needHtml(a) {
  const p = noticeParts(a);
  const inner =
    `<span class="need-top">${p.n ? markHtml(p.n, 'small') : ''}<b>${esc(p.title)}</b>${agoShortHtml(a.at, ' class="need-time"', 'Since')}</span>` +
    (p.kind ? `<span class="need-kind">${esc(p.kind)}</span>` : '') +
    (p.text ? `<span class="need-text">${esc(p.text)}</span>` : '');
  let main = `<div class="need-go">${inner}</div>`;
  if (p.n) main = `<button type="button" class="need-go" data-node="${esc(a.key)}">${inner}</button>`;
  // Watch only hides the Tasks page, so a task's notice leads nowhere then.
  else if (String(a.key).startsWith('task:') && !watchOnlyOn()) main = `<a class="need-go" href="#/tasks">${inner}</a>`;
  return `<li class="need k-${safeClass(a.kind)}">${main}${a.kind === 'ask' ? '' : dismissHtml(a, a.text || p.title)}</li>`;
}

function feedRowHtml(ev) {
  const d = describeEvent(ev);
  const arrow = { down: '↓', up: '↑', error: '!' }[d.dir] || '';
  const words = { down: 'Work going down. ', up: 'Report coming up. ', error: 'Error. ' }[d.dir] || '';
  return (
    `<li class="pass dir-${d.dir || 'none'}"><span class="pass-dir" aria-hidden="true">${arrow}</span>` +
    `<div class="pass-main"><p class="pass-who"><span class="sr-only">${words}</span>${nameHtml(d.from, d.fromName, true)} ${esc(d.verb)}${d.to || d.toName ? ` ${nameHtml(d.to, d.toName)}` : ''}</p>` +
    `${ev.text ? `<p class="pass-text">${esc(ev.text)}</p>` : ''}</div>${agoShortHtml(ev.at, ' class="pass-time"', '')}</li>`
  );
}

// A long list of notices shows its newest ones, and the rest on request.
const needsLimit = () => (boardNarrow() ? 2 : 6);

function needsHtml(needs, limit = needsLimit()) {
  if (!needs.length) return '<p class="live-none">Nobody is waiting for you.</p>';
  const long = needs.length > limit + 1; // a button for just one more saves nothing
  const shown = long && !S.allNeeds ? needs.slice(0, limit) : needs;
  const words = S.allNeeds ? 'Show fewer' : `Show ${needs.length - shown.length} more`;
  return `<ul class="needs">${shown.map(needHtml).join('')}</ul>${long ? `<button type="button" class="btn btn-sm needs-more" data-all-needs aria-expanded="${!!S.allNeeds}">${words}</button>` : ''}`;
}

function liveHtml() {
  const needs = attentionItems();
  const all = feedEvents();
  const feed = all.slice(0, feedLimit());
  return (
    `<div class="live-top"><h2 id="live-title">Updates</h2><button type="button" class="icon-btn bare" data-stream-close aria-label="Close the updates" title="Close (U)">${svgIcon(ICONS.close)}</button></div>` +
    `<div class="live-scroll" id="live-scroll" tabindex="-1">` +
    `<section class="live-needs${needs.length ? '' : ' none'}" aria-labelledby="live-needs-h"><h3 id="live-needs-h">Needs you${needs.length ? ` <span class="count">${needs.length}</span>` : ''}</h3>` +
    needsHtml(needs) +
    '</section>' +
    setupHtml() +
    '<section class="live-feed" aria-labelledby="live-feed-h"><h3 id="live-feed-h">Hand-offs</h3>' +
    (feed.length ? `<ol class="passes">${feed.map(feedRowHtml).join('')}</ol>` : '<p class="live-none">None yet. When a session starts a helper, sends it work or gets a report back, it shows up here.</p>') +
    (all.length > feed.length ? '<p class="live-more"><a href="#/activity">See older hand-offs in Activity</a></p>' : '') +
    '</section></div>'
  );
}

function paintLive() {
  const box = $('#map-stream');
  const open = liveOpen() || boardNarrow();
  // A session's panel stands in the same place while it is open.
  const side = docked();
  box.hidden = !open || side;
  $('#map-body').classList.toggle('with-live', open || side);
  if (box.hidden) return;
  // A repaint keeps the place in the list.
  const at = $('#live-scroll') ? $('#live-scroll').scrollTop : 0;
  if (setHtml(box, liveHtml()) && at) $('#live-scroll').scrollTop = at;
}

// ---- drawing the map ----

const boardNarrow = () => innerWidth <= NARROW;

// Which tiles show: everyone, or the busy ones, or one tile's chain of command.
function shownOnMap(ix, work, focus) {
  if (!focus) return work ? work.keep : null;
  if (!work) return focus.set;
  const out = new Set();
  for (const k of focus.set) if (work.keep.has(k) || focus.anc.has(k)) out.add(k);
  // When nobody under the focused tile is busy, its own helpers show, so the chain is not cut short.
  const kids = ix.kids.get(S.focusKey) || [];
  if (kids.length && !kids.some((c) => out.has(c.key))) for (const c of kids) out.add(c.key);
  return out;
}

// key -> { hidden, open }: helpers left out because they are quiet, and quiet ones shown on request.
function quietCounts(ix, keep, work, focus) {
  const out = new Map();
  if (!work) return out;
  for (const key of keep) {
    // Above the focused tile, the others are left out by the focus, not because they are quiet.
    if (focus && key !== S.focusKey && focus.anc.has(key)) continue;
    const kids = ix.kids.get(key) || [];
    const hidden = kids.filter((k) => !keep.has(k.key)).length;
    const open = !hidden && S.expandedQuiet.has(key) ? kids.filter((k) => !work.baseKeep.has(k.key)).length : 0;
    if (hidden || open) out.set(key, { hidden, open });
  }
  return out;
}

// The free space for the tiles: the canvas without its bottom row, and without the bar that says
// what the map is filtered to.
function boardRoom() {
  const cv = $('#map-canvas');
  const bar = $('#map-focus-bar');
  const base = $('.map-base', cv);
  const top = bar.hidden ? 0 : bar.offsetTop + bar.offsetHeight;
  const bottom = base.offsetHeight ? cv.clientHeight - base.offsetTop : 0;
  return { w: cv.clientWidth, h: Math.max(1, cv.clientHeight - top - bottom), top };
}

// How large a small map may show. People sit further back from a big screen, so there it grows along.
const fitMax = (room) => Math.min(FIT_BIG, Math.max(FIT_MAX, Math.min(room.w / 1500, room.h / 800)));

// Where a layout goes to show whole: in the middle, never blown up past fitMax. One that is too big
// even at the smallest scale starts at its top left corner.
function fitTo(L, room) {
  const k = Math.max(ZOOM_MIN, Math.min(fitMax(room), fitScale(L, room.w, room.h)));
  return { x: Math.max(0, (room.w - L.w * k) / 2), y: room.top + Math.max(0, (room.h - L.h * k) / 2), k };
}

// The next drawing fits the map again, unless the person placed it by hand.
function refitSoon() {
  if (!S.fv.user) S.fv.fitted = false;
}

// Fits the map now, whoever placed it last.
function refitNow() {
  Object.assign(S.fv, { user: false, fitted: false });
  if (S.view === 'map') renderMap();
}

// Lays out the tiles. A map placed by hand stays where it is. Otherwise it is fitted again only when
// the tiles no longer fit, or would now show much larger, so it does not jump at every change.
function arrange(ix, keep, quiet) {
  const shown = (n) => !keep || keep.has(n.key);
  const memo = new Map();
  const kidsOf = (n) => {
    if (!memo.has(n.key)) memo.set(n.key, (ix.kids.get(n.key) || []).filter(shown));
    return memo.get(n.key);
  };
  const roots = ix.roots.filter(shown);
  const extraOf = (size) => (n) => (quiet.has(n.key) ? size.QUIET : 0);
  const heightOf = (size) => (n) => (isLow(n) ? size.LOW : size.H);
  const room = boardRoom();
  const v = S.fv;
  if (boardNarrow()) {
    Object.assign(v, { x: 0, y: 0, k: 1, user: false, fitted: false, offer: false });
    const size = { ...mapSize(), STEP: 16, PAD: 12 };
    return layoutOutline(roots, kidsOf, size, room.w || innerWidth, heightOf(size), extraOf(size));
  }
  const size = mapSize();
  const columns = S.mapLayout === 'columns';
  const now = columns
    ? layoutColumns(roots, kidsOf, size, v.limit, heightOf(size), extraOf(size))
    : layoutTree(roots, kidsOf, size, v.cols, extraOf(size));
  if (v.user || !room.w) return now;
  const inColumns = () => bestColumns(roots, kidsOf, size, room.w, room.h, heightOf(size), extraOf(size));
  const best = columns ? inColumns() : bestTree(roots, kidsOf, size, room.w, room.h, extraOf(size));
  const at = fitTo(best, room);
  // Pleni never swaps the layout by itself. It asks, until the person has picked one.
  v.offer = !S.layoutPicked && at.k < OFFER_ZOOM && fitTo(inColumns(), room).k >= at.k * OFFER_WORTH;
  const fits = v.x >= -1 && v.y >= room.top - 1 && v.x + now.w * v.k <= room.w + 1 && v.y + now.h * v.k <= room.top + room.h + 1;
  if (v.fitted && fits && at.k < v.k * WORTH_REFIT) return now;
  if (v.fitted) glide();
  Object.assign(v, at, { cols: best.cols || 1, limit: best.limit || Infinity, fitted: true });
  return best;
}

function paintStrips(L, ix, hits) {
  const { W, H, LOW, GX, QUIET } = L.size;
  const items = [];
  for (const [key, p] of L.pos) {
    const pull = pullOf(p.n, L.size);
    const x = p.x + pull;
    // In the tree every place is as high as a session's tile, and a low one stands in its middle.
    items.push({ id: key, html: tileHtml(p, L, ix, hits), x, y: !p.h && isLow(p.n) ? p.y + (H - LOW) / 2 : p.y, w: p.w ? p.w - pull : null });
    const q = L.quiet.get(key);
    if (!q) continue;
    // In the tree it sits on the line to the helpers it stands for. Elsewhere it has a row of its own.
    const row = L.extras && L.extras.get(key);
    items.push({ id: `quiet|${key}`, html: quietHtml(p.n, q, !row), x: row ? row.x : x + W + (GX - pull) / 2, y: row ? row.y : p.y + (H - QUIET) / 2, w: null });
  }
  patchStrips($('#map-nodes'), items);
}

// The lines, in three layers: who reports to whom, the lit chain of command (paintChain), and the
// hand-offs that are moving, with wide clear lines on top that take the clicks.
function paintWires(L, ix) {
  const { size } = L;
  const base = [];
  const flow = [];
  const hit = [];
  const treeLinks = new Set();
  const hangs = !!L.extras; // everyone hangs below their parent
  L.lines = new Map();
  for (const g of L.groups) base.push(`<rect class="e-frame" x="${f1(g.x)}" y="${f1(g.y)}" width="${f1(g.w)}" height="${f1(g.h)}" rx="8"/>`);
  for (const [key, p] of L.pos) {
    const pp = p.parent ? L.pos.get(p.parent) : null;
    if (!pp) continue;
    const at = { shiftA: pullOf(pp.n, size), shiftB: pullOf(p.n, size) };
    const points = (lane) => (hangs ? hangPoints(pp, p, size, { shiftB: at.shiftB, lane }) : linkPoints(pp, p, size, { ...at, lane }));
    const d = roundPath(points(0));
    L.lines.set(key, d);
    treeLinks.add(`${p.parent}\n${key}`);
    const e = ix.edgeBy.get(`${p.parent}\n${key}`);
    if (!p.group) base.push(`<path class="e-base" d="${d}"/>`);
    if (e) flowWires(flow, e.active, d, () => roundPath(points(4).reverse()));
    if (!p.group || (e && (e.lastDown || e.lastUp))) hit.push(edgeHitPath(p.parent, key, d, e));
  }
  for (const g of L.groups) {
    const pp = L.pos.get(g.parent);
    base.push(`<path class="e-base" d="${roundPath(groupPoints(pp, g, size, { shiftA: pullOf(pp.n, size) }))}"/>`);
  }
  for (const [key, row] of L.extras || []) {
    base.push(`<path class="e-base" d="${roundPath(hangPoints(L.pos.get(key), row, size))}"/>`);
  }
  for (const e of L.outline ? [] : ix.edges) {
    if (e.kind === 'contains' || treeLinks.has(`${e.from}\n${e.to}`)) continue;
    // Across columns a line passes behind other tiles, so it shows only while something moves on it.
    if (hangs && !e.active) continue;
    const a = L.pos.get(e.from);
    const b = L.pos.get(e.to);
    if (!a || !b || a === b) continue;
    const d = crossPath(a, b, size);
    base.push(`<path class="e-cross" d="${d}"/>`);
    flowWires(flow, e.active, d, () => crossPath(b, a, size));
    hit.push(edgeHitPath(e.from, e.to, d, e));
  }
  const svg = $('#map-wires');
  svg.setAttribute('width', f1(L.w));
  svg.setAttribute('height', f1(L.h));
  setHtml($('#wires-base'), base.join(''));
  setHtml($('#wires-flow'), flow.join('') + hit.join(''));
}

function mapMetaText(L) {
  const c = S.snap.counts || {};
  const shown = [...L.pos.values()].filter((p) => isSession(p.n)).length;
  const total = num(c.total);
  const parts = [shown < total ? `${shown} of ${plural(total, 'session', 'sessions')}` : plural(total, 'session', 'sessions')];
  // A window of its own has no app bar, so the counts are here.
  if (S.popout) parts.push(`${num(c.working)} working`, needYou(attentionItems().length));
  return parts.join(', ');
}

function paintMapButtons() {
  const density = mapDensityNow();
  for (const b of $$('[data-map-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mapMode === S.mapMode));
  for (const b of $$('[data-map-density]')) b.setAttribute('aria-pressed', String(b.dataset.mapDensity === density));
  for (const b of $$('.seg [data-map-layout]')) b.setAttribute('aria-pressed', String(b.dataset.mapLayout === S.mapLayout));
  for (const b of $$('[data-tool-tiles]')) b.setAttribute('aria-pressed', String(toolTilesOn()));
  for (const b of $$('[data-stream-toggle]')) b.setAttribute('aria-pressed', String(liveOpen() && !docked()));
  for (const b of $$('[data-guide-show]')) b.hidden = !hasRelay() || watchOnlyOn() || !guideDismissed() || !!S.popout;
}

// A box that floats over the map: hidden when it has nothing to say.
function paintFloat(id, html) {
  const el = $(id);
  el.hidden = !html;
  setHtml(el, html);
}

function renderMap() {
  if (popoutSession()) return; // its window shows one session's panel, and no map
  paintMapButtons();
  if (!S.snap) return;
  const ix = S.index;
  // Grouped by AI tool, the tool tiles show even before any session does.
  const empty = !hasSessions() && !(ix && ix.nodes.some((n) => n.kind === 'tool'));
  document.body.classList.toggle('board-on', !empty);
  setHtml($('#map-welcome'), empty ? welcomeHtml() : '');
  $('#map-body').hidden = empty;
  if (empty) {
    setText($('#map-meta'), '');
    return;
  }
  if (S.focusKey && !ix.byKey.has(S.focusKey)) S.focusKey = null;
  const hits = mapSearchHits(ix);
  const work = S.mapMode === 'all' ? null : workingSet(ix, hits);
  const focus = focusChainSet(ix, S.focusKey);
  // These two take room from the tiles, so they are painted before the tiles are fitted.
  paintLive();
  paintFloat('#map-focus-bar', mapFocusBarHtml(ix, hits));
  const keep = shownOnMap(ix, work, focus);
  const quiet = quietCounts(ix, keep, work, focus);
  const L = arrange(ix, keep, quiet);
  L.quiet = quiet;
  S.layout = L;
  setText($('#map-meta'), mapMetaText(L));
  $('#map-canvas').classList.toggle('outline', !!L.outline);
  $('#map-canvas').style.height = L.outline ? `${Math.ceil(L.h)}px` : '';
  paintStrips(L, ix, hits);
  paintWires(L, ix);
  const handoff = handoffPopHtml(ix);
  if (!handoff) S.handoffEdge = null;
  paintFloat('#handoff-pop', handoff);
  const unplaced = unplacedWorkers(ix);
  if (!unplaced.length) S.unplacedOpen = false;
  const btn = $('#map-unplaced-btn');
  btn.hidden = !unplaced.length;
  btn.setAttribute('aria-pressed', String(S.unplacedOpen));
  btn.title = 'Workers whose starter is unknown or different from their place on the map';
  if (unplaced.length) setText(btn, `${unplaced.length} unplaced`);
  paintFloat('#unplaced-tray', unplacedTrayHtml(unplaced));
  const nobody = S.mapMode === 'working' && [...L.pos.values()].every((p) => !canMove(p.n));
  paintFloat('#map-empty', nobody ? '<img src="/brand/pip-thinking.webp" alt="" width="72" height="72"><p>Nobody is working right now.</p><button type="button" class="btn" data-map-mode="all">Show everyone</button>' : '');
  applyView();
  paintChain();
  refreshPeek();
  if (S.drawer) placeDock();
}

// A drawing asked for by the page itself (a resized window) waits while the person presses or drags.
function drawMap() {
  if (S.view !== 'map') return;
  if (pressing()) press.waiting = true;
  else renderMap();
}

function setMapMode(mode) {
  S.mapMode = mode === 'all' ? 'all' : 'working';
  writeStore('pleni.mapMode', S.mapMode);
  refitSoon();
  renderMap();
}

function setMapDensity(density) {
  const next = density === 'compact' ? 'compact' : 'detailed';
  S.mapDensity = next;
  writeStore('pleni-density', next);
  refitNow();
  if (!canControl()) return Promise.resolve();
  return changeSetting('mapDensity', () => next, (v) => (v === 'compact' ? 'compact' : 'detailed')).catch(() => {});
}

function setMapLayout(layout, picked = true) {
  S.mapLayout = layout === 'columns' ? 'columns' : 'tree';
  S.layoutPicked = picked;
  writeStore('pleni.mapLayout', picked ? S.mapLayout : null);
  // The offer goes away once it is answered, so the keyboard moves on to the map.
  if ($('#map-offer').contains(document.activeElement)) $('#map-canvas').focus({ preventScroll: true });
  refitNow();
}

// The regular map again: the tree with detailed tiles, shown whole, with nothing filtered, focused,
// unfolded or grouped by AI tool. The last two are saved settings, so they are changed one by one.
async function resetMap() {
  S.focusKey = null;
  S.expandedQuiet.clear();
  setMapQuery('');
  setMapLayout('tree', false);
  say('This is the regular map again.');
  if (mapDensityNow() !== 'detailed') await setMapDensity('detailed');
  if (toolTilesOn()) await toggleToolTiles($('[data-tool-tiles]'));
}

// Whether the Map's AI tools button is pressed (settings.toolTiles, from the snapshot).
function toolTilesOn() {
  return !!S.snap && S.snap.toolTiles === true;
}

// The AI tools button: saves settings.toolTiles for every device, then shows the new map.
async function toggleToolTiles(btn) {
  if (S.toolBusy) return;
  const on = !toolTilesOn();
  S.toolBusy = true;
  btn.setAttribute('aria-busy', 'true');
  try {
    await changeSetting('toolTiles', () => on, (v) => v === true);
    refitSoon();
    say(on ? 'Each AI tool has a tile now, with its sessions under it.' : 'The AI tool tiles are hidden.');
  } catch (err) {
    showMoved({ key: null, spot: 'note', bad: true, fadeMs: MOVED_MS, text: `The AI tools button did not change. ${plainError(err)}` });
  } finally {
    S.toolBusy = false;
    btn.removeAttribute('aria-busy');
    renderMap();
  }
}

// ---------- pan and zoom ----------

// Lets the map slide to its new place when Pleni moves it. A move by hand is never slowed down.
let glideTimer = 0;
function glide(on = true) {
  clearTimeout(glideTimer);
  $('#map-stage').classList.toggle('glide', on && !motionQuery.matches);
  if (on) glideTimer = setTimeout(() => glide(false), 320);
}

// Puts the map where S.fv says. As tiles shrink, their letters grow to stay readable (--grow, in
// small steps, so that zooming stays smooth). Far out, tiles show only their names.
function applyView() {
  const v = S.fv;
  const stage = $('#map-stage');
  const outline = !!(S.layout && S.layout.outline);
  stage.style.transform = outline ? '' : `translate(${f1(v.x)}px, ${f1(v.y)}px) scale(${v.k.toFixed(3)})`;
  const far = !outline && v.k < FAR_ZOOM;
  stage.classList.toggle('far', far);
  stage.classList.toggle('tiny', far && v.k < TINY_ZOOM);
  stage.classList.toggle('one-line', far && v.k < LINE_ZOOM);
  const grow = outline || v.k >= 1 ? '1' : String(Math.ceil(10 / v.k) / 10);
  if (stage.dataset.grow !== grow) {
    stage.dataset.grow = grow;
    stage.style.setProperty('--grow', grow);
  }
  $('#map-offer').hidden = v.user || !v.offer;
  paintOff();
}

// A map moved by hand is not fitted by itself any more. When tiles are out of sight, a button says
// how many, and brings them all back.
function paintOff() {
  const L = S.layout;
  const v = S.fv;
  const cv = $('#map-canvas');
  let off = 0;
  let needs = 0;
  if (L && v.user && !L.outline) {
    const edge = 20;
    for (const p of L.pos.values()) {
      const x = v.x + p.x * v.k;
      const y = v.y + p.y * v.k;
      if (x + (p.w || L.size.W) * v.k > edge && x < cv.clientWidth - edge && y + (p.h || L.size.H) * v.k > edge && y < cv.clientHeight - edge) continue;
      off++;
      if (p.n.needs) needs++;
    }
  }
  const btn = $('#map-off');
  btn.hidden = !off;
  btn.classList.toggle('needs', needs > 0);
  if (off) setText(btn, `${plural(off, 'tile', 'tiles')} out of sight${needs ? ` (${needYou(needs)})` : ''}. Show all`);
}

// Every move by hand goes through here.
function moveView(next) {
  if (S.layout && S.layout.outline) return;
  glide(false);
  hidePeek();
  Object.assign(S.fv, next, { user: true });
  applyView();
}

function zoomAt(px, py, k) {
  const v = S.fv;
  const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, k));
  moveView({ x: px - (px - v.x) * (next / v.k), y: py - (py - v.y) * (next / v.k), k: next });
}

function zoomButton(kind) {
  if (kind === 'full') return toggleFull();
  if (kind === 'fit') {
    glide();
    return refitNow();
  }
  const cv = $('#map-canvas');
  zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, S.fv.k * (kind === 'in' ? 1.25 : 0.8));
}

function panBy(dx, dy) {
  moveView({ x: S.fv.x + dx, y: S.fv.y + dy });
}

// The wheel moves a map that is bigger than the board, and stops at its edges. A map that shows
// whole stays where it is.
function wheelBy(dx, dy) {
  const v = S.fv;
  const L = S.layout;
  const room = boardRoom();
  const along = (at, step, size, start, space) => {
    if (size <= space + 1) return at;
    return Math.min(Math.max(at, start), Math.max(Math.min(at, start + space - size), at + step));
  };
  const x = along(v.x, dx, L.w * v.k, 0, room.w);
  const y = along(v.y, dy, L.h * v.k, room.top, room.h);
  if (x === v.x && y === v.y) return false;
  moveView({ x, y });
  return true;
}

// Brings a tile into view, when it is not there already.
function showTile(key) {
  const L = S.layout;
  const p = L && L.pos.get(key);
  if (!p) return false;
  if (L.outline) {
    const el = strips.get(key);
    if (el) el.el.scrollIntoView({ block: 'center' });
    return true;
  }
  const cv = $('#map-canvas');
  const v = S.fv;
  const [w, h] = [p.w || L.size.W, p.h || L.size.H];
  const x = v.x + p.x * v.k;
  const y = v.y + p.y * v.k;
  if (x >= 0 && y >= 0 && x + w * v.k <= cv.clientWidth && y + h * v.k <= cv.clientHeight) return true;
  Object.assign(v, { x: cv.clientWidth / 2 - (p.x + w / 2) * v.k, y: cv.clientHeight / 2 - (p.y + h / 2) * v.k, user: true });
  glide();
  applyView();
  return true;
}

// The tile the mouse rests on, or the one the Tab key reached.
function pointAt(key) {
  if (S.pointKey === key) return;
  S.pointKey = key;
  if (key && needsPeek()) peekSoon(key);
  else hidePeek();
  paintChain();
}

(function mapInput() {
  const cv = $('#map-canvas');
  const down = new Map();
  let g = null;
  let pointerAt = 0;
  let mouseAt = ''; // where the mouse last moved over the tiles; '' while the Tab key does the pointing
  const pointerSeen = () => {
    pointerAt = Date.now();
  };
  cv.addEventListener('pointerdown', pointerSeen, true);
  cv.addEventListener('pointerup', pointerSeen, true);
  const local = (p) => {
    const r = cv.getBoundingClientRect();
    return { x: p.x - r.left, y: p.y - r.top };
  };
  const begin = () => {
    const pts = [...down.values()];
    g = { x: S.fv.x, y: S.fv.y, k: S.fv.k, pts: pts.map((p) => ({ ...p })), moved: g ? g.moved : false };
    if (pts.length === 2) {
      g.d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      g.c = local({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
    }
  };

  // ---- carrying a session tile to a new boss ----
  const stagePoint = (cx, cy) => {
    const p = local({ x: cx, y: cy });
    return { x: (p.x - S.fv.x) / S.fv.k, y: (p.y - S.fv.y) / S.fv.k };
  };
  // A tile can take the carried one when it is the person, a project, a session or the relay,
  // and not the carried tile itself, one of its own helpers, or the boss it has now.
  const bossOk = (key) => {
    const b = S.index && S.index.byKey.get(key);
    if (!b || key === tileMove.key || key === tileMove.parent || tileMove.below.has(key)) return false;
    return b.kind === 'person' || b.kind === 'project' || canMove(b);
  };
  const holdTile = (ev) => {
    const tile = ev.target.closest('#map-nodes .tile');
    const n = tile && S.index ? S.index.byKey.get(tile.dataset.node) : null;
    const held = canMove(n);
    Object.assign(tileMove, { held, on: false, lifted: false, done: false, key: held ? n.key : null, id: ev.pointerId, x0: ev.clientX, y0: ev.clientY });
  };
  // Near an edge, the carried tile scrolls the map, so a tile that is off screen can be reached.
  const EDGE = 40;
  let edgeFrame = 0;
  const liftTile = (ev) => {
    const ix = S.index;
    const n = ix && ix.byKey.get(tileMove.key);
    const p = n && S.layout && S.layout.pos.get(n.key);
    const tile = p && $(`#map-nodes .tile[data-node="${CSS.escape(n.key)}"]`);
    if (!tile) {
      tileMove.done = true;
      return false;
    }
    const at = stagePoint(tileMove.x0, tileMove.y0);
    Object.assign(tileMove, { on: true, lifted: true, gx: at.x - p.x, gy: at.y - p.y, parent: n.parent, below: belowKeys(ix, n.key), over: null });
    // The light copy that follows the pointer is only a picture: no ids, no name, no clicks.
    const ghost = document.createElement('div');
    ghost.className = `${tile.className} ghost`;
    ghost.style.width = tile.style.width;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.innerHTML = tile.innerHTML;
    for (const el of ghost.querySelectorAll('[id]')) el.removeAttribute('id');
    $('#map-stage').append(ghost);
    tileMove.ghost = ghost;
    for (const t of $$('#map-nodes .tile')) {
      if (t === tile) t.classList.add('lifted');
      else if (!bossOk(t.dataset.node)) t.classList.add('no-drop');
      else {
        const match = matchBoss(n, ix.byKey.get(t.dataset.node), S.snap && S.snap.projects);
        if (match === 'spawner') {
          t.classList.add('drop-match', 'drop-match-branch');
          t.dataset.match = 'Started it';
        } else if (match === 'branch') {
          t.classList.add('drop-match', 'drop-match-branch');
          t.dataset.match = 'Same branch';
        } else if (match === 'project') {
          t.classList.add('drop-match');
          t.dataset.match = 'Same project';
        }
      }
    }
    cv.classList.add('moving');
    try {
      cv.setPointerCapture(ev.pointerId);
    } catch {
      // The pointer may already be gone; its pointerup still ends the move.
    }
    return true;
  };
  // Puts the copy under the pointer and lights the tile below it when that tile can take it.
  const carryTo = (cx, cy) => {
    const at = stagePoint(cx, cy);
    tileMove.ghost.style.left = `${f1(at.x - tileMove.gx)}px`;
    tileMove.ghost.style.top = `${f1(at.y - tileMove.gy)}px`;
    const hit = document.elementFromPoint(cx, cy);
    let tile = hit && hit.closest('#map-nodes .tile');
    if (!tile && (!hit || cv.contains(hit)) && S.layout && S.layout.pos) {
      const { size } = S.layout;
      for (const [k, p] of S.layout.pos) {
        if (at.x >= p.x && at.x <= p.x + (p.w || size.W) && at.y >= p.y && at.y <= p.y + (p.h || size.H)) {
          tile = strips.get(k).el;
          break;
        }
      }
    }
    const over = tile && bossOk(tile.dataset.node) ? tile : null;
    if (over === tileMove.over) return;
    if (tileMove.over) tileMove.over.classList.remove('drop-ok');
    if (over) over.classList.add('drop-ok');
    tileMove.over = over;
  };
  const edgePan = () => {
    edgeFrame = 0;
    if (!tileMove.on) return;
    const r = cv.getBoundingClientRect();
    const { cx, cy } = tileMove;
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return;
    const push = (d) => (d < EDGE ? Math.ceil(((EDGE - d) / EDGE) * 12) : 0);
    const dx = push(cx - r.left) - push(r.right - cx);
    const dy = push(cy - r.top) - push(r.bottom - cy);
    if (!dx && !dy) return;
    panBy(dx, dy);
    carryTo(cx, cy);
    edgeFrame = requestAnimationFrame(edgePan);
  };
  const carryTile = (ev) => {
    if (ev.pointerId !== tileMove.id || tileMove.done) return;
    if (!tileMove.on && (Math.hypot(ev.clientX - tileMove.x0, ev.clientY - tileMove.y0) < MOVE_PX || !liftTile(ev))) return;
    tileMove.cx = ev.clientX;
    tileMove.cy = ev.clientY;
    carryTo(ev.clientX, ev.clientY);
    // With reduced motion the map never scrolls by itself; zoom out to reach far tiles instead.
    if (!edgeFrame && !motionQuery.matches) edgeFrame = requestAnimationFrame(edgePan);
  };
  // Ends a move. Dropped on a tile that can take it, Pleni is asked to move it there; anywhere
  // else, Esc or a second finger leave the map as it was.
  const dropTile = (drop) => {
    if (!tileMove.on) return;
    const { key, over } = tileMove;
    Object.assign(tileMove, { on: false, done: true, over: null });
    cancelAnimationFrame(edgeFrame);
    edgeFrame = 0;
    if (tileMove.ghost) tileMove.ghost.remove();
    tileMove.ghost = null;
    for (const t of $$('#map-nodes .tile.lifted, #map-nodes .tile.no-drop, #map-nodes .tile.drop-ok, #map-nodes .tile.drop-match')) {
      t.classList.remove('lifted', 'no-drop', 'drop-ok', 'drop-match', 'drop-match-branch');
      delete t.dataset.match;
    }
    cv.classList.remove('moving');
    if (drop && over && over.isConnected) moveNode(key, over.dataset.node, 'drag');
  };
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !tileMove.on) return;
    ev.preventDefault();
    dropTile(false);
  });
  window.addEventListener('blur', () => dropTile(false));
  cv.addEventListener('lostpointercapture', (ev) => {
    if (ev.target === cv && ev.pointerId === tileMove.id) dropTile(false);
  });

  cv.addEventListener('pointerdown', (ev) => {
    if ((ev.pointerType === 'mouse' && ev.button !== 0) || ev.target.closest('.map-base, .map-empty, .map-focus-bar, .map-off, .tile-quiet, .handoff-pop, .unplaced-tray')) return;
    hidePeek();
    // An outline scrolls with the page, so a finger on it scrolls; only a mouse carries tiles there.
    if (S.layout && S.layout.outline && (ev.pointerType !== 'mouse' || !ev.target.closest('.tile'))) return;
    down.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (down.size === 1) holdTile(ev);
    else {
      // A second finger means a pinch: a tile being carried goes back where it was.
      dropTile(false);
      tileMove.held = false;
    }
    if (down.size <= 2) begin();
  });
  cv.addEventListener('pointermove', (ev) => {
    if (!down.has(ev.pointerId) || !g) return;
    down.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // A press that starts on a session tile (or the relay) carries the tile; it never pans the map.
    if (tileMove.held && down.size === 1) {
      carryTile(ev);
      return;
    }
    const pts = [...down.values()];
    if (pts.length === 1) {
      const dx = pts[0].x - g.pts[0].x;
      const dy = pts[0].y - g.pts[0].y;
      if (!g.moved && Math.hypot(dx, dy) < 5) return;
      if (!g.moved) {
        g.moved = true;
        try {
          cv.setPointerCapture(ev.pointerId);
        } catch {
          // The pointer may already be gone; panning still works without capture.
        }
        cv.classList.add('dragging');
      }
      moveView({ x: g.x + dx, y: g.y + dy });
    } else if (pts.length === 2 && g.d) {
      g.moved = true;
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const c = local({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
      const k = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, (g.k * d) / g.d));
      moveView({ x: c.x - (g.c.x - g.x) * (k / g.k), y: c.y - (g.c.y - g.y) * (k / g.k), k });
    }
  });
  const end = (ev) => {
    if (!down.delete(ev.pointerId)) return;
    if (ev.pointerId === tileMove.id && tileMove.held) {
      dropTile(ev.type === 'pointerup');
      tileMove.held = false;
      if (tileMove.lifted) {
        // The click that follows must not open the tile, and the map may be drawn again at once.
        S.dragUntil = Date.now() + 300;
        releasePress(0);
      }
    }
    if (g && g.moved) S.dragUntil = Date.now() + 300;
    if (down.size) begin();
    else {
      g = null;
      cv.classList.remove('dragging');
    }
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  // A plain wheel moves a map that is bigger than the board, else scrolls the page. Ctrl (or Cmd) +
  // wheel and a trackpad pinch zoom the map.
  cv.addEventListener(
    'wheel',
    (ev) => {
      if (S.layout && S.layout.outline) return;
      if (!ev.ctrlKey && !ev.metaKey) {
        const px = ev.deltaMode === 1 ? 32 : 1; // some browsers count in lines
        const [dx, dy] = ev.shiftKey && !ev.deltaX ? [ev.deltaY, 0] : [ev.deltaX, ev.deltaY];
        if (!ev.target.closest('.handoff-pop, .unplaced-tray') && S.layout && wheelBy(-dx * px, -dy * px)) ev.preventDefault();
        return;
      }
      ev.preventDefault();
      const p = local({ x: ev.clientX, y: ev.clientY });
      zoomAt(p.x, p.y, S.fv.k * Math.exp(-ev.deltaY * 0.0025));
    },
    { passive: false },
  );
  // Safari's trackpad pinch.
  let gestureK = 1;
  cv.addEventListener('gesturestart', (ev) => {
    ev.preventDefault();
    gestureK = S.fv.k;
  });
  cv.addEventListener('gesturechange', (ev) => {
    ev.preventDefault();
    const p = local({ x: ev.clientX, y: ev.clientY });
    zoomAt(p.x, p.y, gestureK * ev.scale);
  });
  // Keyboard, while the map or anything in it has focus: arrows move it, + and - zoom, 0 fits.
  cv.addEventListener('keydown', (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || (S.layout && S.layout.outline)) return;
    const step = ev.shiftKey ? 240 : 60;
    const zoom = (factor) => zoomAt(cv.clientWidth / 2, cv.clientHeight / 2, S.fv.k * factor);
    const keys = {
      ArrowLeft: () => panBy(step, 0),
      ArrowRight: () => panBy(-step, 0),
      ArrowUp: () => panBy(0, step),
      ArrowDown: () => panBy(0, -step),
      '+': () => zoom(1.25),
      '=': () => zoom(1.25),
      '-': () => zoom(0.8),
      _: () => zoom(0.8),
      0: () => zoomButton('fit'),
      f: () => toggleFull(),
      F: () => toggleFull(),
    };
    const act = Object.hasOwn(keys, ev.key) ? keys[ev.key] : null;
    if (!act) return;
    ev.preventDefault();
    act();
  });
  // Focus can scroll an overflow box; the map moves only through its own transform.
  cv.addEventListener('scroll', () => {
    cv.scrollLeft = 0;
    cv.scrollTop = 0;
  });
  // Tabbing to a tile that is off screen brings it into view. A click is left alone (the tile
  // would slide out from under the pointer and the click would miss), and so is focus put back
  // after a repaint (that would undo the person's own panning every few seconds).
  cv.addEventListener('focusin', (ev) => {
    if (restoringFocus || Date.now() - pointerAt < 600) return;
    const tile = ev.target.closest('.tile');
    if (!tile) return;
    showTile(tile.dataset.node);
    if (!tile.matches(':focus-visible')) return;
    mouseAt = '';
    pointAt(tile.dataset.node);
  });
  cv.addEventListener('focusout', () => {
    if (!restoringFocus && Date.now() - pointerAt >= 600) pointAt(null);
  });
  // The mouse on a tile lights its chain of command. A finger has no such thing as resting. Only a
  // mouse that moves counts: a tile that slides under a still one, or comes back into sight when a box
  // closes, was not pointed at.
  const nodes = $('#map-nodes');
  const spot = (ev) => `${ev.clientX} ${ev.clientY}`;
  const tileUnder = (ev) => {
    const tile = ev.target.closest('.tile');
    return tile ? tile.dataset.node : null;
  };
  nodes.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch' || tileMove.on) return;
    mouseAt = spot(ev);
    pointAt(tileUnder(ev));
  });
  // The tile it pointed at slid away.
  nodes.addEventListener('pointerover', (ev) => {
    if (mouseAt === spot(ev) && tileUnder(ev) !== S.pointKey) pointAt(null);
  });
  nodes.addEventListener('pointerleave', () => {
    if (mouseAt) pointAt(null);
  });
  nodes.addEventListener('animationend', (ev) => ev.target.classList.remove('enter'));
  // Two quick clicks on empty space fit the map again.
  cv.addEventListener('dblclick', (ev) => {
    if (ev.target === cv || ev.target.closest('.map-stage') && !ev.target.closest('.map-nodes')) zoomButton('fit');
  });
  // Fit as soon as the canvas can be measured: first show, a tab coming back, a turned phone.
  if ('ResizeObserver' in window) {
    let size = '';
    new ResizeObserver(() => {
      const now = `${cv.clientWidth}x${cv.clientHeight}`;
      if (now === size || !S.layout) return;
      size = now;
      refitSoon();
      drawMap();
    }).observe(cv);
  }
})();

// Packets are drawn in markup, so a change of the motion setting needs a fresh draw.
motionQuery.addEventListener('change', () => {
  if (S.view === 'map') renderMap();
});

// ---------------------------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------------------------

// Sessions in map order with their depth below the nearest top-level session.
function sessionRows(ix) {
  const rows = [];
  const visit = (n, depth) => {
    const self = isSession(n);
    if (self) rows.push({ n, depth });
    for (const k of ix.kids.get(n.key) || []) visit(k, self ? depth + 1 : depth);
  };
  ix.roots.forEach((r) => visit(r, 0));
  return rows;
}

// The heading a session goes under in the List: the project it belongs to, or its folder. A worker
// with no folder of its own goes with the session it reports to.
function listGroupOf(n, ix) {
  const ids = Array.isArray(n.projectIds) ? n.projectIds : [];
  const named = ids.length ? projectList().find((p) => ids.includes(p.id)) : null;
  if (named) return named.name;
  const above = (x) => ix.byKey.get(treeParent(x, ix.byKey)) || null;
  let boss = above(n);
  for (; boss && !isSession(boss); boss = above(boss)) if (boss.kind === 'project') return titleOf(boss);
  if (n.project && n.project !== 'Other') return str(n.projectLabel) || n.project;
  return boss ? listGroupOf(boss, ix) : '';
}

// Rows in map order, indented under the session they report to when that one shows in the same list.
function indentRows(rows) {
  const depths = new Map();
  return rows.map(({ n }) => {
    const boss = depths.get(n.parent);
    const depth = boss === undefined ? 0 : boss + 1;
    depths.set(n.key, depth);
    return { n, depth };
  });
}

// "3 working, 1 needs you, 2 finished", for some of the rows above.
function rowCountsHtml(rows) {
  const tally = {};
  for (const { n } of rows) {
    const s = statusOf(n);
    tally[s] = (tally[s] || 0) + 1;
  }
  const parts = [];
  if (tally.working) parts.push(`<span class="c-working">${tally.working} working</span>`);
  if (tally.needs) parts.push(`<span class="c-needs">${needYou(tally.needs)}</span>`);
  if (tally.error) parts.push(`<span class="c-error">${plural(tally.error, 'error', 'errors')}</span>`);
  for (const s of ['ready', 'done', 'idle']) if (tally[s]) parts.push(`<span>${tally[s]} ${STATUS_WORDS[s].toLowerCase()}</span>`);
  return parts.join(', ');
}

const stateHtml = (status) => `<span class="st-${safeClass(status || 'idle')}"><span class="state">${esc(STATUS_WORDS[status] || 'Unknown')}</span></span>`;

// One session in a table. The whole row opens it (see the clicks at the end of this file), and its
// name is the button for the keyboard.
function rowHtml(n, depth, group = '') {
  const status = statusOf(n);
  const d = doing(n);
  const from = spawnerInfo(n);
  const lab = labOfNode(n);
  const repo = sessionRepoInfo(n);
  const same = (x, y) => str(x).toLowerCase().replace(/[^a-z0-9]+/g, '') === str(y).toLowerCase().replace(/[^a-z0-9]+/g, '');
  const sub = [
    n.rank ? `<span>${esc(n.rank)}</span>` : '',
    from && !from.direct ? `<span class="row-from" title="${esc(from.tip)}">${esc(from.text)}</span>` : '',
    isExtraClaude(n) ? `<span class="row-acct">${esc(n.accountLabel || 'Console (API credits)')}</span>` : '',
    repo && !same(repo.short, group) ? `<span title="${esc(repo.full)}">${esc(repo.short)}</span>` : '',
    repo && repo.branch ? `<span class="row-branch">${esc(repo.branch)}</span>` : '',
  ];
  const tokens = isExtraClaude(n) ? sessionTokensShort(n) : '';
  const model = n.modelLabel || prettyModel(n.model) || '';
  const effort = EFFORT_WORDS[n.effort] || (n.effort ? `${n.effort} effort` : '');
  return (
    `<tr class="row${lab ? ` pf-${safeClass(lab)}` : ''}${status ? ` st-${status}` : ''}" data-row="${esc(n.key)}">` +
    `<td class="c-who"><div class="who" style="--depth:${Math.min(depth, 6)}">${markHtml(n, 'small')}<span class="tx">` +
    `<button type="button" class="open" data-node="${esc(n.key)}">${esc(titleOf(n))}</button>` +
    `<span class="sub"><span class="sr-only">${esc(PLATFORM_WORDS[n.platform] || '')}</span>${sub.join('')}</span></span></div></td>` +
    `<td class="c-state"><span class="state">${esc(STATUS_WORDS[status] || 'Unknown')}</span>${elapsedBadgeHtml(n)}</td>` +
    `<td class="c-doing">${d ? `<span class="sr-only">${esc(d.label)}: </span><span class="row-doing">${doingHtml(d)}</span>` : ''}</td>` +
    `<td class="c-model" title="${esc(modelText(n))}">${esc(model)}${effort || tokens ? `<span class="sub">${esc([effort, tokens].filter(Boolean).join(', '))}</span>` : ''}</td>` +
    `<td class="c-when">${agoShortHtml(n.lastAt)}</td></tr>`
  );
}

const LIST_HEAD = '<thead><tr><th scope="col" class="c-who">Session</th><th scope="col" class="c-state">Status</th><th scope="col" class="c-doing">Doing now, or said last</th><th scope="col" class="c-model">Model</th><th scope="col" class="c-when">Active</th></tr></thead>';

// The row of the session whose side panel is open.
function markOpenRow() {
  const key = S.drawer ? S.drawer.key : null;
  for (const tr of $$('tr[data-row]')) tr.classList.toggle('is-open', tr.dataset.row === key);
}

function setListQuery(value) {
  S.listQuery = String(value || '');
  const input = $('#list-search');
  if (input.value !== S.listQuery) input.value = S.listQuery;
  renderList();
}

function renderList() {
  if (!S.snap) {
    setHtml($('#list-body'), '<p class="empty">Reading your sessions…</p>');
    return;
  }
  const ix = S.index;
  setText($('#list-meta'), hasSessions() ? listMeta() : '');
  setHtml($('#list-attention'), pageNeedsHtml());
  $('#list-tools').hidden = !hasSessions();
  if (!hasSessions()) {
    setHtml($('#list-body'), welcomeHtml());
    return;
  }
  const q = S.listQuery.trim().toLowerCase();
  const rows = sessionRows(ix).filter((r) => !q || matchesMapQuery(r.n, q));
  const tally = { all: rows.length };
  for (const r of rows) tally[statusOf(r.n)] = (tally[statusOf(r.n)] || 0) + 1;
  setHtml(
    $('#list-filters'),
    FILTERS.map(
      ([key, label]) =>
        `<button type="button" class="chip" data-list-filter="${key}" aria-pressed="${S.listFilter === key}">${esc(label)} <span class="n">${tally[key] || 0}</span></button>`,
    ).join(''),
  );
  const shown = S.listFilter === 'all' ? rows : rows.filter((r) => statusOf(r.n) === S.listFilter);
  if (!shown.length) {
    const all = S.listFilter === 'all' ? '' : `${FILTERS.find((f) => f[0] === S.listFilter)[1].toLowerCase()} `;
    setHtml(
      $('#list-body'),
      `<p class="empty">${esc(q ? `No ${all}sessions match “${S.listQuery.trim()}”.` : `No sessions are ${STATUS_WORDS[S.listFilter] === 'Needs you' ? 'waiting for you' : (STATUS_WORDS[S.listFilter] || '').toLowerCase()} right now.`)} ` +
        '<button type="button" class="btn btn-sm" data-list-reset>Show all sessions</button></p>',
    );
    return;
  }
  const groups = new Map();
  for (const r of shown) {
    const name = listGroupOf(r.n, ix);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(r);
  }
  const names = [...groups.keys()].sort((x, y) => (!x) - (!y) || x.localeCompare(y, undefined, { sensitivity: 'base' }));
  const bodies = names.map((name) => {
    const list = indentRows(groups.get(name));
    return (
      `<tbody><tr class="grp"><th scope="rowgroup" colspan="5"><div class="grp-in"><span class="grp-name">${esc(name || 'No project')}</span><span class="grp-counts">${rowCountsHtml(list)}</span></div></th></tr>` +
      list.map((r) => rowHtml(r.n, r.depth, name)).join('') +
      '</tbody>'
    );
  });
  setHtml(
    $('#list-body'),
    `<div class="table-wrap"><table class="list"><caption class="sr-only">Sessions grouped by project</caption>` +
      LIST_HEAD +
      `${bodies.join('')}</table></div>`,
  );
  markOpenRow();
}

// ---------------------------------------------------------------------------------------------
// projects
// ---------------------------------------------------------------------------------------------

// A project is a name, one or more folders on this computer and any number of GitHub repositories
// (up to 20 of each), each with an optional short name. The snapshot names the project, its
// repositories, the short names of its folders and which sessions belong to it (node.projectIds),
// but never holds a folder path. The paths come from GET /api/settings, and only the computer that
// runs Pleni may change them.
const PROJECT_ID = /^[a-z0-9]{8,32}$/;
const MAX_PROJECT_FOLDER = 500;
const MAX_PROJECT_LIST = 50;
const MAX_PROJECT_PARTS = 20; // folders, and repositories, in one project
const MAX_ALL_PARTS = 100; // folders, and repositories, in all projects together
const MAX_PART_LABEL = 40;
const PROJECT_ONLY_HERE = 'Sign in first to add or change projects.';
const PROJECT_DEMO = 'In the demo, the projects are made up, so they cannot be changed.';

// New, Edit and Delete: only when signed in, and never in the demo.
function canChangeProjects() {
  return canControl() && !(S.snap && S.snap.demo === true);
}

// Why New, Edit and Delete are missing, or '' when they are there.
function projectsNoteHtml() {
  if (S.snap && S.snap.demo === true) return `<p class="note">${esc(PROJECT_DEMO)}</p>`;
  return canControl() ? '' : `<p class="note">${esc(PROJECT_ONLY_HERE)}</p>`;
}
// An input's id -> where its text lives in the form: pf-name, pf-folder-<i> and pf-flabel-<i> (a
// folder's path and short name), pf-repo-<i> and pf-rlabel-<i> (a repository and its short name).
const PROJECT_PARTS = { folder: ['folders', 'path'], flabel: ['folders', 'label'], repo: ['repos', 'repo'], rlabel: ['repos', 'label'] };
function projectField(id) {
  if (id === 'pf-name') return { key: 'name' };
  const m = /^pf-(folder|flabel|repo|rlabel)-(\d+)$/.exec(id || '');
  if (!m) return null;
  const [list, field] = PROJECT_PARTS[m[1]];
  return { key: `${m[1]}-${m[2]}`, list, index: Number(m[2]), field };
}

// #/projects is all projects, #/projects/<id> is one.
function projectRoute() {
  const m = /^#\/projects(?:\/([^/?#]*))?/.exec(location.hash);
  if (!m || !m[1]) return { id: null };
  let id = m[1];
  try {
    id = decodeURIComponent(id);
  } catch {
    // Keep it as typed; it will not match a project.
  }
  return { id };
}

function projectList() {
  const list = S.snap && Array.isArray(S.snap.projects) ? S.snap.projects : [];
  return list.filter((p) => p && typeof p.id === 'string' && PROJECT_ID.test(p.id) && typeof p.name === 'string');
}

// The List's rows for the sessions working in one project.
function projectRows(id) {
  if (!S.index) return [];
  return indentRows(sessionRows(S.index).filter((r) => Array.isArray(r.n.projectIds) && r.n.projectIds.includes(id)));
}

// A card's sessions that wait for you or work right now, a few at most.
const CARD_SESSIONS = 4;
function projectBusyHtml(rows) {
  const busy = [...rows.filter((r) => statusOf(r.n) === 'needs'), ...rows.filter((r) => statusOf(r.n) === 'working')];
  if (!busy.length) return '';
  const shown = busy.slice(0, CARD_SESSIONS);
  const items = shown.map(({ n }) =>
    `<li><button type="button" class="pbusy-go" data-node="${esc(n.key)}">${markHtml(n, 'small')}<span class="pbusy-name">${esc(titleOf(n))}</span>${stateHtml(statusOf(n))}</button></li>`);
  return `<ul class="pbusy">${items.join('')}</ul>${busy.length > shown.length ? `<p class="quiet pmore">and ${busy.length - shown.length} more</p>` : ''}`;
}

function projectLastAt(rows) {
  let at = null;
  for (const r of rows) if (isTime(r.n.lastAt) && (at === null || r.n.lastAt > at)) at = r.n.lastAt;
  return at;
}

// The project's repositories as the snapshot names them, each { repo, label } with a plain owner/name.
function projectRepos(p) {
  const list = Array.isArray(p.repos) ? p.repos : [];
  return list.filter((r) => r && typeof r.repo === 'string' && GITHUB_PATH.test(r.repo))
    .map((r) => ({ repo: r.repo, label: typeof r.label === 'string' && r.label ? r.label : '' }));
}

// How many folders the project has, and their short names (never their paths).
function projectFolderInfo(p) {
  const list = Array.isArray(p.folders) ? p.folders : [];
  return { count: list.length, labels: list.map((x) => (x && typeof x.label === 'string' ? x.label : '')).filter(Boolean) };
}

// The project's repositories as links, each with its short name when it has one.
function projectReposHtml(p) {
  const repos = projectRepos(p);
  if (!repos.length) return '';
  return `<span class="links">${repos.map((r) => `<span>${r.label ? `<span class="quiet">${esc(r.label)}</span> ` : ''}${githubLink(r.repo, '', r.repo)}</span>`).join('')}</span>`;
}

function projectFoldersHtml(p) {
  const { count, labels } = projectFolderInfo(p);
  if (!count) return '';
  const rest = count - labels.length;
  const named = labels.map(esc).join(', ');
  const more = labels.length && rest ? ` and ${plural(rest, 'other', 'others')}` : '';
  return `<span class="quiet">${plural(count, 'folder', 'folders')} on this computer${named ? `: ${named}${more}` : ''}</span>`;
}

function noSessionsText(p) {
  return projectFolderInfo(p).count > 1 ? 'No sessions in these folders right now.' : 'No sessions in this folder right now.';
}

function projectSummaryHtml(p, rows = projectRows(p.id)) {
  return `<span class="pcounts">${rows.length ? rowCountsHtml(rows) : esc(noSessionsText(p))}</span>`;
}

function renderProjects() {
  const route = projectRoute();
  const st = S.proj;
  syncProjectForm(route);
  if (st.msg && st.msg.id !== route.id) st.msg = null;
  if (st.confirm && st.confirm !== route.id) st.confirm = null;
  paintProjectForm();
  setHtml($('#projects-msg'), st.msg ? `<p class="saved ${esc(st.msg.kind)}">${esc(st.msg.text)}</p>` : '');
  const body = $('#projects-body');
  const list = projectList();
  const project = route.id === null ? null : list.find((p) => p.id === route.id);
  // One project has the page to itself: its name is the heading, with the way back above it.
  $('#projects-back').hidden = route.id === null;
  setText($('#projects-title'), project ? project.name : 'Projects');
  setHtml($('#projects-actions'), S.snap ? projectButtonsHtml(route, project) : '');
  if (!S.snap) {
    setHtml($('#projects-meta'), '');
    setHtml(body, '<p class="empty">Reading your projects…</p>');
    focusProjectPart();
    return;
  }
  if (route.id !== null) {
    setHtml($('#projects-meta'), project ? projectSummaryHtml(project) : '');
    setHtml(body, project ? oneProjectHtml(project) : '<p class="empty">This project is gone. It may have been deleted.</p>');
    markOpenRow();
  } else {
    setHtml($('#projects-meta'), list.length ? 'Who is busy in each one right now.' : '');
    setHtml(body, allProjectsHtml(list));
  }
  focusProjectPart();
}

// New project, or Edit and Delete, beside the page's heading.
function projectButtonsHtml(route, project) {
  if (!canChangeProjects()) return '';
  if (route.id === null) return '<button type="button" class="btn primary" id="proj-new" data-proj="new">New project</button>';
  if (!project) return '';
  const id = esc(project.id);
  return (
    `<button type="button" class="btn" id="proj-edit" data-proj="edit" data-id="${id}">Edit</button>` +
    `<button type="button" class="btn" id="proj-delete" data-proj="delete" data-id="${id}"${S.proj.confirm === project.id ? ' hidden' : ''}>Delete</button>`
  );
}

// After the form opens or closes, focus goes where the person was working.
function focusProjectPart() {
  const want = S.proj.focus;
  if (!want) return;
  const target = $(want);
  if (!target || target.closest('[hidden]')) return;
  S.proj.focus = '';
  target.focus();
}

function allProjectsHtml(list) {
  const here = projectsNoteHtml();
  if (!list.length) {
    return `<p class="empty">No projects yet. A project groups the sessions that work in its folders, such as the apps of one product, and can list its GitHub repositories.</p>${here}`;
  }
  const cards = list.map((p) => {
    const rows = projectRows(p.id);
    const at = projectLastAt(rows);
    return (
      `<li class="project"><h2><a href="#/projects/${esc(p.id)}">${esc(p.name)}</a></h2>${projectSummaryHtml(p, rows)}${projectBusyHtml(rows)}` +
      `<div class="pfoot">${projectReposHtml(p)}${at ? `<span class="quiet">Active ${agoHtml(at)}</span>` : ''}</div></li>`
    );
  });
  return `<ul class="projects">${cards.join('')}</ul>${here}`;
}

function oneProjectHtml(p) {
  const rows = projectRows(p.id);
  const confirm = S.proj.confirm === p.id
    ? '<div class="panel pconfirm" role="group" aria-labelledby="pc-ask"><p id="pc-ask">Delete this project? Pleni only forgets it. No files or sessions change.</p>' +
      `<div class="pbar"><button type="button" class="btn" id="pc-yes" data-proj="delete-yes" data-id="${esc(p.id)}">Delete</button>` +
      '<button type="button" class="btn" id="pc-keep" data-proj="delete-no">Keep it</button></div></div>'
    : '';
  const table = rows.length
    ? `<div class="table-wrap"><table class="list"><caption class="sr-only">Sessions working in ${esc(p.name)}</caption>${LIST_HEAD}<tbody>${rows.map((r) => rowHtml(r.n, r.depth, p.name)).join('')}</tbody></table></div>`
    : '';
  const about = [projectFoldersHtml(p), projectReposHtml(p)].join('');
  return `${about ? `<div class="pabout">${about}</div>` : ''}${confirm}${table}${projectsNoteHtml()}`;
}

// ---- the form ----

// `entry` is { name, folders: [{ path, label }], repos: [{ repo, label }] }, with text for every part.
function newProjectForm(mode, id, entry) {
  S.proj.v++;
  const folders = entry.folders.length ? entry.folders : [blankFolder()];
  return { mode, id, name: entry.name, folders, repos: entry.repos, errors: {}, msg: null, busy: false, v: S.proj.v };
}

const blankFolder = () => ({ path: '', label: '' });
const blankRepo = () => ({ repo: '', label: '' });

// A saved project as text for the form; an empty project for New.
function projectFormEntry(saved) {
  const text = (v) => (typeof v === 'string' ? v : '');
  const folders = Array.isArray(saved && saved.folders) ? saved.folders.filter(Boolean).map((x) => ({ path: text(x.path), label: text(x.label) })) : [];
  const repos = Array.isArray(saved && saved.repos) ? saved.repos.filter(Boolean).map((x) => ({ repo: text(x.repo), label: text(x.label) })) : [];
  return { name: text(saved && saved.name), folders, repos: saved ? repos : [blankRepo()] };
}

// The form belongs to one page: a new project to the list, an edit to that project.
function syncProjectForm(route) {
  const f = S.proj.form;
  if (f && (f.mode === 'new' ? route.id !== null : f.id !== route.id)) S.proj.form = null;
}

// The form's inputs are drawn only when the form opens, closes, gains or loses a row, or shows an
// error, never on the 4-second poll, so what the person is typing is never reset.
function paintProjectForm() {
  const st = S.proj;
  const f = st.form;
  const sig = f ? `${f.mode}:${f.id}:${f.v}` : '';
  if (sig === st.sig) return;
  st.sig = sig;
  const slot = $('#projects-form');
  painted.delete(slot);
  setHtml(slot, f ? projectFormHtml(f) : '');
}

// Draws the form again, for example after a row was added or removed.
function repaintProjectForm() {
  const f = S.proj.form;
  if (!f) return;
  S.proj.v++;
  f.v = S.proj.v;
  paintProjectForm();
  focusProjectPart();
}

function inputHtml(f, key, id, value, describedBy) {
  const err = f.errors[key];
  const described = [describedBy, err ? `${id}-err` : ''].filter(Boolean).join(' ');
  return (
    `<input class="field" id="${id}" type="text" value="${esc(value)}" autocomplete="off" spellcheck="false" autocapitalize="off"` +
    `${err ? ' aria-invalid="true"' : ''}${described ? ` aria-describedby="${described}"` : ''}>` +
    `${err ? `<p class="field-error" id="${id}-err">${esc(err)}</p>` : ''}`
  );
}

function formField(f, key, id, label, help, value) {
  return (
    `<div class="prow"><label for="${id}">${esc(label)}</label>` +
    `${inputHtml(f, key, id, value, `${id}-help`)}<p class="help" id="${id}-help">${esc(help)}</p></div>`
  );
}

// One folder or repository: its path or owner/name, its short name, and Remove.
function partRowHtml(f, kind, i, total) {
  const folder = kind === 'folder';
  const item = folder ? f.folders[i] : f.repos[i];
  const n = i + 1;
  const main = folder ? `folder-${i}` : `repo-${i}`;
  const label = folder ? `flabel-${i}` : `rlabel-${i}`;
  const name = folder ? `Folder ${n}` : `Repository ${n}`;
  const canRemove = !folder || total > 1;
  let mainControl;
  if (folder) {
    const explorer = LOCAL_PAGE && isWin32()
      ? `<button type="button" class="btn" id="pf-folder-explorer-${i}" data-pick-explorer="${i}">Explorer…</button>`
      : '';
    mainControl =
      `<div class="pf-input-row">${inputHtml(f, main, `pf-${main}`, item.path, 'pf-folders-help')}` +
      `<button type="button" class="btn" id="pf-folder-browse-${i}" data-browse-folder="${i}">Browse…</button>${explorer}</div>`;
  } else {
    const popOpen = S.ghRepos.openFor === i;
    mainControl =
      `<div class="pf-repo-box"><div class="pf-input-row">${inputHtml(f, main, `pf-${main}`, item.repo, 'pf-repos-help')}` +
      `<button type="button" class="btn" id="pf-repo-pick-${i}" data-pick-repo="${i}" aria-expanded="${popOpen}" aria-controls="pf-repo-pop-${i}">Pick repo…</button></div>` +
      `<div class="repo-pop" id="pf-repo-pop-${i}"${popOpen ? '' : ' hidden'}>${popOpen ? repoPopHtml(i) : ''}</div></div>`;
  }
  return (
    `<div class="ppart" role="group" aria-label="${esc(name)}">` +
    `<div class="prow"><label for="pf-${main}">${esc(name)}</label>${mainControl}</div>` +
    `<div class="prow"><label for="pf-${label}">Short name (optional)</label>${inputHtml(f, label, `pf-${label}`, item.label, 'pf-labels-help')}</div>` +
    (canRemove ? `<button type="button" class="btn" id="pf-${kind}-remove-${i}" data-proj="${kind}-remove" data-id="${i}">Remove<span class="sr-only"> ${esc(name.toLowerCase())}</span></button>` : '') +
    '</div>'
  );
}

function partsHtml(f, kind) {
  const folder = kind === 'folder';
  const list = folder ? f.folders : f.repos;
  const rows = list.map((_, i) => partRowHtml(f, kind, i, list.length)).join('');
  const add = list.length < MAX_PROJECT_PARTS
    ? `<button type="button" class="btn" id="pf-${kind}-add" data-proj="${kind}-add">${folder ? 'Add a folder' : 'Add a repository'}</button>`
    : `<p class="help">${folder ? `A project can have up to ${MAX_PROJECT_PARTS} folders.` : `A project can have up to ${MAX_PROJECT_PARTS} repositories.`}</p>`;
  const help = folder
    ? 'Type the full path of each folder, such as /home/ada/project or C:\\Users\\ada\\project. Pleni shows the sessions working in any of these folders, or in a folder inside one.'
    : 'Optional. Type each one as owner/name, such as example/app. You can also paste the github.com address.';
  return (
    `<fieldset class="pgroup"><legend>${folder ? 'Folders on this computer' : 'GitHub repositories'}</legend>` +
    `<p class="help" id="pf-${kind}s-help">${esc(help)}</p>${rows}<div class="pbar">${add}</div></fieldset>`
  );
}

function projectFormHtml(f) {
  return (
    `<form class="panel pform" id="pform" novalidate aria-labelledby="pf-title"><h2 id="pf-title">${f.mode === 'new' ? 'New project' : 'Edit project'}</h2>` +
    formField(f, 'name', 'pf-name', 'Name', `Up to ${MAX_NAME} letters.`, f.name) +
    partsHtml(f, 'folder') +
    partsHtml(f, 'repo') +
    `<p class="help" id="pf-labels-help">A short name tells the parts apart, such as the name of the app in that folder. Up to ${MAX_PART_LABEL} letters.</p>` +
    '<div class="pbar"><button type="submit" class="btn primary" id="pf-save">Save</button>' +
    '<button type="button" class="btn" id="pf-cancel" data-proj="cancel">Cancel</button>' +
    `<span id="pf-msg" role="status">${f.msg ? `<span class="saved ${esc(f.msg.kind)}">${esc(f.msg.text)}</span>` : ''}</span></div></form>`
  );
}

function setFormMsg(kind, text) {
  const f = S.proj.form;
  if (f) f.msg = text ? { kind, text } : null;
  const el = $('#pf-msg');
  if (el) setHtml(el, text ? `<span class="saved ${esc(kind)}">${esc(text)}</span>` : '');
}

function closeProjectForm(focusId) {
  S.proj.form = null;
  S.ghRepos.openFor = -1;
  S.proj.focus = focusId ? `#${focusId}` : '';
  renderProjects();
}

function clearProjectFieldError(input) {
  const f = S.proj.form;
  const spot = input && projectField(input.id);
  if (!f || !spot || !f.errors[spot.key]) return;
  delete f.errors[spot.key];
  input.removeAttribute('aria-invalid');
  const described = (input.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== `${input.id}-err`);
  if (described.length) input.setAttribute('aria-describedby', described.join(' '));
  else input.removeAttribute('aria-describedby');
  const note = $(`#${input.id}-err`);
  if (note) note.remove();
}

function setProjectInputValue(id, value) {
  const f = S.proj.form;
  const spot = projectField(id);
  if (!f || !spot) return;
  if (spot.list) {
    const item = f[spot.list][spot.index];
    if (item) item[spot.field] = value;
  } else {
    f[spot.key] = value;
  }
  const el = $(`#${id}`);
  if (el) {
    el.value = value;
    clearProjectFieldError(el);
  }
  if (f.msg) setFormMsg('', '');
}

// "https://github.com/example/app" and "example/app.git" both become "example/app". Returns
// { repo, bad }: repo is '' when empty.
function readRepo(text) {
  let v = text.trim();
  if (!v) return { repo: '', bad: false };
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+)/i.exec(v);
  if (m) v = `${m[1]}/${m[2].replace(/\.git$/i, '')}`;
  const plain = GITHUB_PATH.test(v) && v.split('/').every((part) => part !== '.' && part !== '..');
  return { repo: plain ? v : '', bad: !plain };
}

const tooLong = (text, max) => `Type ${max} letters or fewer. This has ${Array.from(text).length}.`;

// The rows the person filled in (a row with nothing typed is left out), trimmed.
function filledFolders(f) {
  return f.folders.map((x, i) => ({ i, path: x.path.trim(), label: x.label.trim() })).filter((x) => x.path || x.label);
}

function filledRepos(f) {
  return f.repos.map((x, i) => ({ i, text: x.repo.trim(), label: x.label.trim() })).filter((x) => x.text || x.label);
}

// Plain messages for what is wrong, keyed like the inputs: name, folder-<i>, flabel-<i>, repo-<i>, rlabel-<i>.
function projectProblems(f) {
  const errors = {};
  const name = f.name.trim();
  if (!name) errors.name = 'Type a name for this project.';
  else if (Array.from(name).length > MAX_NAME) errors.name = `Type ${MAX_NAME} letters or fewer. This name has ${Array.from(name).length}.`;
  const folders = filledFolders(f);
  if (!folders.length) errors['folder-0'] = 'Type the full path of at least one folder, such as /home/ada/project or C:\\Users\\ada\\project.';
  const paths = new Set();
  for (const x of folders) {
    const key = `folder-${x.i}`;
    if (!x.path) errors[key] = 'Type the full path of this folder, or remove it.';
    else if (!FULL_PATH.test(x.path)) errors[key] = 'Type the full path of the folder, such as /home/ada/project or C:\\Users\\ada\\project.';
    else if (x.path.length > MAX_PROJECT_FOLDER) errors[key] = `Type ${MAX_PROJECT_FOLDER} letters or fewer. This path has ${x.path.length}.`;
    else if (/\p{Cc}/u.test(x.path)) errors[key] = 'The path has a character that cannot be used. Type it again.';
    else if (paths.has(x.path)) errors[key] = 'This folder is in the list already.';
    paths.add(x.path);
    if (Array.from(x.label).length > MAX_PART_LABEL) errors[`flabel-${x.i}`] = tooLong(x.label, MAX_PART_LABEL);
  }
  const repos = new Set();
  for (const x of filledRepos(f)) {
    const key = `repo-${x.i}`;
    const { repo, bad } = readRepo(x.text);
    if (!x.text) errors[key] = 'Type the repository as owner/name, or remove it.';
    else if (bad) errors[key] = 'Type the repository as owner/name, such as example/app. A github.com address works too.';
    else if (repos.has(repo.toLowerCase())) errors[key] = 'This repository is in the list already.';
    if (repo) repos.add(repo.toLowerCase());
    if (Array.from(x.label).length > MAX_PART_LABEL) errors[`rlabel-${x.i}`] = tooLong(x.label, MAX_PART_LABEL);
  }
  return errors;
}

// What the form saves: { id, name, folders: [{ path, label }], repos: [{ repo, label }] }.
function projectFromForm(f) {
  return {
    id: f.id,
    name: f.name.trim(),
    folders: filledFolders(f).map((x) => ({ path: x.path, label: x.label || null })),
    repos: filledRepos(f).map((x) => ({ repo: readRepo(x.text).repo, label: x.label || null })),
  };
}

// All projects together keep up to 100 folders and 100 repositories; `list` is the saved list.
function roomProblem(list, entry) {
  const others = list.filter((x) => x && x.id !== entry.id);
  const count = (key) => others.reduce((n, x) => n + (Array.isArray(x[key]) ? x[key].length : 0), 0);
  if (count('folders') + entry.folders.length > MAX_ALL_PARTS) return `All your projects together can have up to ${MAX_ALL_PARTS} folders. Remove some first.`;
  if (count('repos') + entry.repos.length > MAX_ALL_PARTS) return `All your projects together can have up to ${MAX_ALL_PARTS} GitHub repositories. Remove some first.`;
  return '';
}

function randomProjectId(taken) {
  const letters = '0123456789abcdefghijklmnopqrstuvwxyz';
  for (;;) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => letters[b % letters.length]).join('');
    if (!taken.has(id)) return id;
  }
}

// ---- saving ----

async function postSettingsObject(settings) {
  const res = await fetch('/api/settings', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Pleni': 'settings' },
    body: JSON.stringify(settings),
  });
  const body = await readJson(res);
  if (!res.ok) throw answerError(res, body);
  return body;
}

// Gets the saved settings, changes only settings[key] with `change(value)`, saves them all, and
// returns `keep(the value Pleni kept)`. Pleni's Settings page, if it was opened, learns it too.
async function changeSetting(key, change, keep) {
  const info = await getJson('/api/settings');
  if (!info || typeof info.settings !== 'object' || info.settings === null) throw new Error('Pleni sent settings this page cannot read.');
  const settings = info.settings;
  settings[key] = change(settings[key]);
  const body = await postSettingsObject(settings);
  const kept = keep(body && body.settings ? body.settings[key] : undefined);
  if (S.set && S.set.info && S.set.info.settings) {
    S.set.info.settings[key] = clone(kept);
    if (S.set.draft) S.set.draft[key] = clone(kept);
  }
  S.etag = null;
  await pollNow().catch(() => {});
  return kept;
}

// changeSetting for projectList, which is always a list.
function changeProjectList(change) {
  const list = (v) => (Array.isArray(v) ? v : []);
  return changeSetting('projectList', (v) => change(list(v)), list);
}

// What Pleni changed in the project it kept, in plain words.
function projectChanges(sent, kept) {
  const out = [];
  const folders = Array.isArray(kept.folders) ? kept.folders : [];
  const repos = Array.isArray(kept.repos) ? kept.repos : [];
  if (kept.name !== sent.name) out.push(`the name is now "${kept.name}"`);
  const lostFolders = sent.folders.length - folders.length;
  if (lostFolders > 0) out.push(`${plural(lostFolders, 'folder was', 'folders were')} left out`);
  else if (sent.folders.some((x, i) => x.path !== folders[i].path)) out.push('a folder was changed');
  const lostRepos = sent.repos.length - repos.length;
  if (lostRepos > 0) out.push(`${plural(lostRepos, 'GitHub repository was', 'GitHub repositories were')} left out`);
  else if (sent.repos.some((x, i) => x.repo !== repos[i].repo)) out.push('a GitHub repository was changed');
  const labels = (list) => list.map((x) => x.label || null).join('\n');
  if ((lostFolders <= 0 && labels(sent.folders) !== labels(folders)) || (lostRepos <= 0 && labels(sent.repos) !== labels(repos))) {
    out.push('a short name was changed');
  }
  return out;
}

async function saveProject() {
  const f = S.proj.form;
  if (!f || f.busy) return;
  f.errors = projectProblems(f);
  if (Object.keys(f.errors).length) {
    S.proj.v++;
    f.v = S.proj.v;
    f.msg = null;
    S.proj.focus = `#pf-${Object.keys(f.errors)[0]}`;
    paintProjectForm();
    focusProjectPart();
    return;
  }
  const entry = projectFromForm(f);
  f.busy = true;
  const button = $('#pf-save');
  if (button) button.disabled = true;
  setFormMsg('', 'Saving…');
  try {
    const isNew = f.mode === 'new';
    const kept = await changeProjectList((list) => {
      const room = roomProblem(list, entry);
      if (room) throw new Error(room);
      if (isNew) {
        if (list.length >= MAX_PROJECT_LIST) throw new Error(`Pleni keeps up to ${MAX_PROJECT_LIST} projects. Delete one first.`);
        entry.id = randomProjectId(new Set(list.map((x) => x && x.id)));
        return [...list, entry];
      }
      if (!list.some((x) => x && x.id === entry.id)) throw new Error('This project is gone. It may have been deleted.');
      return list.map((x) => (x && x.id === entry.id ? entry : x));
    });
    const got = kept.find((x) => x && x.id === entry.id);
    if (!got) throw new Error('Pleni did not keep it. Check that each folder is a full path on the computer that runs Pleni.');
    const changed = projectChanges(entry, got);
    S.proj.msg = {
      id: isNew ? null : entry.id,
      kind: changed.length ? 'dirty' : 'ok',
      text: changed.length ? `Saved. Pleni changed what you typed: ${changed.join('; ')}.` : 'Saved.',
    };
    closeProjectForm(f.mode === 'new' ? 'proj-new' : 'proj-edit');
  } catch (err) {
    f.busy = false;
    if (button) button.disabled = false;
    setFormMsg('err', `Not saved. ${plainError(err)}`);
  }
}

async function editProject(id) {
  const st = S.proj;
  st.msg = { id, kind: '', text: 'Loading…' };
  renderProjects();
  try {
    const info = await getJson('/api/settings');
    if (info && typeof info.platform === 'string') S.hostPlatform = info.platform;
    const list = info && info.settings && Array.isArray(info.settings.projectList) ? info.settings.projectList : [];
    const entry = list.find((x) => x && x.id === id);
    if (!entry) throw new Error('This project is gone. It may have been deleted.');
    st.msg = null;
    S.ghRepos.openFor = -1;
    st.form = newProjectForm('edit', id, projectFormEntry(entry));
    st.focus = '#pf-name';
    loadGhRepos(true);
  } catch (err) {
    st.msg = { id, kind: 'err', text: `Could not open the project. ${plainError(err)}` };
  }
  renderProjects();
}

async function deleteProject(id) {
  const st = S.proj;
  st.confirm = null;
  st.msg = { id, kind: '', text: 'Deleting…' };
  renderProjects();
  try {
    await changeProjectList((list) => {
      if (!list.some((x) => x && x.id === id)) throw new Error('This project is gone. It may have been deleted.');
      return list.filter((x) => !x || x.id !== id);
    });
    st.msg = { id: null, kind: 'ok', text: 'Deleted. Pleni only forgot the project. No files or sessions changed.' };
    st.form = null;
    location.hash = '#/projects';
  } catch (err) {
    st.msg = { id, kind: 'err', text: `Not deleted. ${plainError(err)}` };
  }
  renderProjects();
}

function projectClick(what, id) {
  const st = S.proj;
  if (!canChangeProjects() && what !== 'cancel') return;
  if (what === 'new') {
    if (st.form) {
      const first = $('#pf-name');
      if (first) first.focus();
      return;
    }
    st.msg = null;
    S.ghRepos.openFor = -1;
    st.form = newProjectForm('new', null, projectFormEntry(null));
    st.focus = '#pf-name';
    loadGhRepos(true);
    renderProjects();
  } else if (what === 'edit') {
    if (st.form) return $('#pf-name') && $('#pf-name').focus();
    editProject(id);
  } else if (what === 'cancel') {
    closeProjectForm(st.form && st.form.mode === 'new' ? 'proj-new' : 'proj-edit');
  } else if (what === 'delete') {
    st.confirm = id;
    renderProjects();
    const keep = $('#pc-keep');
    if (keep) keep.focus();
  } else if (what === 'delete-no') {
    st.confirm = null;
    renderProjects();
    const again = $('#proj-delete');
    if (again) again.focus();
  } else if (what === 'delete-yes') {
    deleteProject(id);
  } else if (st.form && !st.form.busy && /^(folder|repo)-(add|remove)$/.test(what)) {
    changeProjectParts(what, Number(id));
  }
}

// Add a folder, Add a repository and Remove. Focus goes to the new row, or near the removed one.
function changeProjectParts(what, index) {
  const f = S.proj.form;
  const [kind, act] = what.split('-');
  const key = kind === 'folder' ? 'folders' : 'repos';
  const list = f[key];
  S.ghRepos.openFor = -1;
  if (act === 'add') {
    if (list.length >= MAX_PROJECT_PARTS) return;
    list.push(kind === 'folder' ? blankFolder() : blankRepo());
    S.proj.focus = `#pf-${kind}-${list.length - 1}`;
  } else {
    if (!Number.isInteger(index) || index < 0 || index >= list.length || (kind === 'folder' && list.length <= 1)) return;
    list.splice(index, 1);
    // The rows below move up, so their errors would point at the wrong row; check again on Save.
    f.errors = {};
    S.proj.focus = list.length ? `#pf-${kind}-${Math.min(index, list.length - 1)}` : `#pf-${kind}-add`;
  }
  f.msg = null;
  repaintProjectForm();
}

const projectsForm = $('#projects-form');
projectsForm.addEventListener('input', (ev) => {
  if (ev.target.dataset && ev.target.dataset.repoSearch !== undefined) {
    S.ghRepos.query = ev.target.value;
    paintRepoPop(Number(ev.target.dataset.repoSearch));
    return;
  }
  const f = S.proj.form;
  const spot = projectField(ev.target.id);
  if (!f || !spot) return;
  const { key } = spot;
  if (spot.list) {
    const item = f[spot.list][spot.index];
    if (!item) return;
    item[spot.field] = ev.target.value;
  } else {
    f[key] = ev.target.value;
  }
  clearProjectFieldError(ev.target);
  if (f.msg) setFormMsg('', '');
  if (spot.list === 'repos' && spot.field === 'repo' && S.ghRepos.openFor === spot.index) {
    S.ghRepos.query = ev.target.value;
    paintRepoPop(spot.index);
  }
});
projectsForm.addEventListener('focusin', (ev) => {
  const spot = projectField(ev.target.id);
  if (spot && spot.list === 'repos' && spot.field === 'repo') {
    if (S.ghRepos.openFor !== spot.index) openRepoPop(spot.index, false);
    return;
  }
  if (S.ghRepos.openFor >= 0 && !ev.target.closest('.pf-repo-box')) closeRepoPop();
});
projectsForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  saveProject();
});
projectsForm.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && S.ghRepos.openFor >= 0) {
    const idx = S.ghRepos.openFor;
    ev.preventDefault();
    closeRepoPop();
    $(`#pf-repo-${idx}`)?.focus();
    return;
  }
  if (ev.key === 'Escape' && S.proj.form && !S.proj.form.busy) {
    ev.preventDefault();
    projectClick('cancel');
  }
});

// ---- Project folder browser & Explorer picker ----

const FOLDER_PICKER = {
  open: false,
  busy: false,
  run: 0,
  opener: null,
  leaving: false,
  index: 0,
  path: '',
  parent: null,
  home: null,
  drives: [],
  folders: [],
  showingDrives: false,
  error: '',
  note: '',
};

function joinFolderPath(base, name) {
  if (!base) return name;
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  return base.endsWith('\\') || base.endsWith('/') ? `${base}${name}` : `${base}${sep}${name}`;
}

function normalizeFolderEntries(list, basePath) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (typeof item === 'string' && item.trim()) {
      const name = item.trim();
      out.push({ name, path: basePath ? joinFolderPath(basePath, name) : name });
    } else if (item && typeof item === 'object') {
      const full = str(item.path).trim();
      const name = str(item.name || item.label).trim() || full;
      const p = full || (basePath && name ? joinFolderPath(basePath, name) : '');
      if (p) out.push({ name: name || p, path: p });
    }
  }
  return out;
}

function folderBrowserHtml() {
  const fp = FOLDER_PICKER;
  const toolbar =
    '<div class="fd-tools">' +
    `<button type="button" class="btn" data-fd-up${fp.parent === null || fp.busy ? ' disabled' : ''}>Up</button>` +
    `<button type="button" class="btn" data-fd-home${fp.busy ? ' disabled' : ''}>Home</button>` +
    `<button type="button" class="btn" data-fd-drives aria-pressed="${fp.showingDrives}"${fp.busy ? ' disabled' : ''}>Drives</button>` +
    '</div>';
  const current =
    '<div class="fd-current"><span class="lbl">Current folder</span>' +
    `<code class="fd-path" id="fd-path">${esc(fp.showingDrives ? 'Drives' : fp.busy ? 'Loading…' : fp.path || 'Drives')}</code></div>`;
  const note = fp.note ? `<p class="note">${esc(fp.note)}</p>` : '';
  const err = fp.error ? `<p class="note bad">${esc(fp.error)}</p>` : '';
  let listHtml = '';
  if (fp.busy) {
    listHtml = '<p class="empty">Reading folders…</p>';
  } else if (fp.showingDrives) {
    listHtml = fp.drives.length
      ? `<ul class="fd-list">${fp.drives.map((d) => `<li><button type="button" class="fd-item" data-fd-open="${esc(d.path)}">${svgIcon(ICONS.group)}<span>${esc(d.name)}</span></button></li>`).join('')}</ul>`
      : '<p class="empty">No drives listed.</p>';
  } else if (fp.folders.length) {
    listHtml = `<ul class="fd-list">${fp.folders.map((d) => `<li><button type="button" class="fd-item" data-fd-open="${esc(d.path)}">${svgIcon(ICONS.group)}<span>${esc(d.name)}</span></button></li>`).join('')}</ul>`;
  } else if (!fp.error) {
    listHtml = '<p class="empty">No subfolders inside this folder.</p>';
  }
  const actions =
    '<div class="fd-actions">' +
    `<button type="button" class="btn primary" id="fd-use" data-fd-use${fp.busy || !fp.path ? ' disabled' : ''}>Use this folder</button>` +
    '<button type="button" class="btn" data-folder-cancel>Cancel</button>' +
    '</div>';
  return toolbar + current + note + err + listHtml + actions;
}

function paintFolderBrowser() {
  const body = $('#folder-body');
  if (!body) return;
  painted.delete(body);
  setHtml(body, folderBrowserHtml());
}

async function loadFolderBrowser(targetPath, opts = {}) {
  const run = ++FOLDER_PICKER.run;
  FOLDER_PICKER.busy = true;
  FOLDER_PICKER.showingDrives = false;
  FOLDER_PICKER.error = '';
  if (!opts.keepNote) FOLDER_PICKER.note = '';
  paintFolderBrowser();
  try {
    const url = targetPath ? `/api/folders?path=${encodeURIComponent(targetPath)}` : '/api/folders';
    const data = await getJson(url);
    if (run !== FOLDER_PICKER.run || !FOLDER_PICKER.open) return;
    if (data && data.error) throw new Error(data.error);
    const current = data && typeof data.current === 'string'
      ? data.current.trim()
      : str(data && (data.path || data.cwd || targetPath)).trim();
    FOLDER_PICKER.path = current;
    FOLDER_PICKER.parent = data && typeof data.parent === 'string'
      ? data.parent
      : (data && typeof data.up === 'string' ? data.up : null);
    if (data && typeof data.home === 'string' && data.home) FOLDER_PICKER.home = data.home;
    const rawDrives = data && (data.drives || data.roots);
    if (Array.isArray(rawDrives)) FOLDER_PICKER.drives = normalizeFolderEntries(rawDrives, '');
    FOLDER_PICKER.folders = normalizeFolderEntries(data && (data.folders || data.dirs || data.entries || data.items), current);
    FOLDER_PICKER.busy = false;
    paintFolderBrowser();
  } catch (err) {
    if (run !== FOLDER_PICKER.run || !FOLDER_PICKER.open) return;
    if (opts.fallbackHome && targetPath) {
      FOLDER_PICKER.note = 'Could not open that folder; showing your home folder.';
      return loadFolderBrowser('', { fallbackHome: false, keepNote: true });
    }
    FOLDER_PICKER.busy = false;
    FOLDER_PICKER.error = plainError(err);
    paintFolderBrowser();
  }
}

function openFolderBrowser(index, opener) {
  const dlg = $('#folder-dialog');
  if (!dlg || dlg.open || !S.proj.form) return;
  const startPath = ($(`#pf-folder-${index}`)?.value || S.proj.form.folders[index]?.path || '').trim();
  Object.assign(FOLDER_PICKER, {
    open: true,
    busy: false,
    opener: opener || null,
    leaving: false,
    index,
    path: startPath,
    parent: null,
    home: null,
    drives: [],
    folders: [],
    showingDrives: false,
    error: '',
    note: '',
  });
  paintFolderBrowser();
  dlg.showModal();
  loadFolderBrowser(startPath, { fallbackHome: true });
}

function closeFolderBrowser(back = true) {
  const dlg = $('#folder-dialog');
  if (!dlg || !dlg.open) return;
  FOLDER_PICKER.leaving = !back;
  dlg.close();
}

function useSelectedFolder() {
  if (!FOLDER_PICKER.path || !S.proj.form) return;
  const idx = FOLDER_PICKER.index;
  const chosen = FOLDER_PICKER.path;
  closeFolderBrowser(false);
  setProjectInputValue(`pf-folder-${idx}`, chosen);
  $(`#pf-folder-${idx}`)?.focus();
}

async function pickFolderExplorer(index, btn) {
  if (!LOCAL_PAGE || !isWin32() || !S.proj.form || S.proj.form.busy) return;
  const current = ($(`#pf-folder-${index}`)?.value || S.proj.form.folders[index]?.path || '').trim();
  if (btn) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
  }
  try {
    const res = await postJson('/api/folders/pick', { path: current });
    if (res && typeof res.path === 'string' && res.path.trim()) {
      setProjectInputValue(`pf-folder-${index}`, res.path.trim());
      $(`#pf-folder-${index}`)?.focus();
    }
  } catch (err) {
    setFormMsg('err', `Could not open Explorer. ${plainError(err)}`);
  } finally {
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }
}

$('#folder-dialog').addEventListener('close', () => {
  FOLDER_PICKER.open = false;
  FOLDER_PICKER.run++;
  FOLDER_PICKER.busy = false;
  const opener = FOLDER_PICKER.opener;
  FOLDER_PICKER.opener = null;
  if (opener && opener.isConnected && !FOLDER_PICKER.leaving) opener.focus({ preventScroll: true });
});

let folderDown = false;
$('#folder-dialog').addEventListener('pointerdown', (ev) => {
  folderDown = ev.target === ev.currentTarget;
});
$('#folder-dialog').addEventListener('click', (ev) => {
  const dim = ev.target === ev.currentTarget && (folderDown || ev.detail === 0);
  folderDown = false;
  if (dim || ev.target.closest('[data-folder-close]') || ev.target.closest('[data-folder-cancel]')) return closeFolderBrowser();
});
$('#folder-body').addEventListener('click', (ev) => {
  const btn = ev.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.hasAttribute('data-fd-up') && FOLDER_PICKER.parent !== null) return loadFolderBrowser(FOLDER_PICKER.parent);
  if (btn.hasAttribute('data-fd-home')) return loadFolderBrowser(FOLDER_PICKER.home || '');
  if (btn.hasAttribute('data-fd-drives')) {
    if (FOLDER_PICKER.drives.length) {
      FOLDER_PICKER.showingDrives = !FOLDER_PICKER.showingDrives;
      paintFolderBrowser();
    } else {
      loadFolderBrowser('');
    }
    return;
  }
  if (btn.hasAttribute('data-fd-open')) return loadFolderBrowser(btn.dataset.fdOpen);
  if (btn.hasAttribute('data-fd-use')) return useSelectedFolder();
});

// ---- GitHub repository picker popover ----

function normalizeGhRepo(r) {
  if (typeof r === 'string') {
    const repo = r.trim();
    const name = repo.includes('/') ? repo.split('/').pop() : repo;
    return repo ? { repo, name, description: '', isPrivate: false } : null;
  }
  if (!r || typeof r !== 'object') return null;
  const ownerLogin = r.owner && typeof r.owner.login === 'string' ? r.owner.login : '';
  const rawName = typeof r.name === 'string' ? r.name : '';
  const repo = str(r.nameWithOwner || r.full_name || r.repo || (ownerLogin && rawName ? `${ownerLogin}/${rawName}` : rawName)).trim();
  if (!repo) return null;
  const short = str(rawName && !rawName.includes('/') ? rawName : repo.split('/').pop()).trim();
  const isPrivate = r.isPrivate === true || r.private === true || String(r.visibility || '').toUpperCase() === 'PRIVATE';
  return { repo, name: short, description: str(r.description).trim(), isPrivate };
}

async function loadGhRepos(force = false) {
  const g = S.ghRepos;
  if (g.loading || (!force && g.list !== null)) return;
  g.loading = true;
  g.error = '';
  if (g.openFor >= 0) paintRepoPop(g.openFor);
  try {
    const data = await getJson(g.error ? '/api/github/repos?fresh=1' : '/api/github/repos');
    if (data && data.ok === false && data.error) throw new Error(data.error);
    const raw = Array.isArray(data) ? data : Array.isArray(data && data.repos) ? data.repos : [];
    g.list = raw.map(normalizeGhRepo).filter(Boolean);
    g.error = '';
  } catch (err) {
    g.error = plainError(err);
    if (!g.list) g.list = [];
  } finally {
    g.loading = false;
    if (g.openFor >= 0) paintRepoPop(g.openFor);
  }
}

function repoPopHtml(index) {
  const g = S.ghRepos;
  const q = g.query.trim().toLowerCase();
  const list = Array.isArray(g.list) ? g.list : [];
  const matches = q
    ? list.filter((r) => r.repo.toLowerCase().includes(q) || r.description.toLowerCase().includes(q))
    : list;
  const search =
    `<label class="sr-only" for="pf-repo-search-${index}">Filter GitHub repositories</label>` +
    `<input class="field" id="pf-repo-search-${index}" data-repo-search="${index}" type="search" value="${esc(g.query)}" placeholder="Search repositories…" autocomplete="off" spellcheck="false">`;
  let body;
  if (g.loading && !list.length) {
    body = '<p class="repo-pop-msg">Loading your GitHub repositories…</p>';
  } else if (g.error && !list.length) {
    body = `<p class="repo-pop-msg bad">${esc(g.error)} You can still type owner/name directly.</p>`;
  } else if (!matches.length) {
    body = `<p class="repo-pop-msg">${list.length ? 'No matching repositories. You can still type owner/name directly.' : 'No repositories found. You can still type owner/name directly.'}</p>`;
  } else {
    body = `<ul class="repo-pop-list">${matches
      .slice(0, 100)
      .map(
        (r) =>
          `<li><button type="button" class="repo-pop-item" data-pick-repo-item="1" data-index="${index}" data-repo="${esc(r.repo)}" data-repo-name="${esc(r.name)}">` +
          `<span class="repo-pop-head"><span class="repo-pop-name mono">${esc(r.repo)}</span>` +
          `<span class="pill ${r.isPrivate ? 'st-needs' : 'st-working'}">${r.isPrivate ? 'Private' : 'Public'}</span></span>` +
          (r.description ? `<span class="repo-pop-desc">${esc(r.description)}</span>` : '') +
          '</button></li>',
      )
      .join('')}</ul>`;
  }
  return search + body;
}

function paintRepoPop(index) {
  const pop = $(`#pf-repo-pop-${index}`);
  const btn = $(`#pf-repo-pick-${index}`);
  const isOpen = S.ghRepos.openFor === index;
  if (btn) btn.setAttribute('aria-expanded', String(isOpen));
  if (!pop) return;
  pop.hidden = !isOpen;
  if (!isOpen) return;
  const focusSearch = document.activeElement && document.activeElement.id === `pf-repo-search-${index}`;
  const sel = focusSearch ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  painted.delete(pop);
  setHtml(pop, repoPopHtml(index));
  if (focusSearch) {
    const next = $(`#pf-repo-search-${index}`);
    if (next) {
      next.focus({ preventScroll: true });
      if (sel && typeof next.setSelectionRange === 'number') next.setSelectionRange(sel[0], sel[1]);
    }
  }
}

function closeRepoPop() {
  const prev = S.ghRepos.openFor;
  if (prev < 0) return;
  S.ghRepos.openFor = -1;
  paintRepoPop(prev);
}

function openRepoPop(index, focusSearch) {
  const prev = S.ghRepos.openFor;
  if (prev >= 0 && prev !== index) {
    S.ghRepos.openFor = -1;
    paintRepoPop(prev);
  }
  S.ghRepos.openFor = index;
  S.ghRepos.query = focusSearch ? '' : ($(`#pf-repo-${index}`)?.value || '');
  paintRepoPop(index);
  loadGhRepos(!!S.ghRepos.error);
  if (focusSearch) $(`#pf-repo-search-${index}`)?.focus();
}

function toggleRepoPop(index) {
  if (S.ghRepos.openFor === index) closeRepoPop();
  else openRepoPop(index, true);
}

function selectGhRepo(index, repo, shortName) {
  const f = S.proj.form;
  if (!f || !f.repos[index]) return;
  setProjectInputValue(`pf-repo-${index}`, repo);
  if (!f.repos[index].label.trim() && shortName) setProjectInputValue(`pf-rlabel-${index}`, shortName);
  if (!f.name.trim() && shortName) setProjectInputValue('pf-name', shortName);
  closeRepoPop();
  $(`#pf-repo-${index}`)?.focus();
}

// ---------------------------------------------------------------------------------------------
// activity
// ---------------------------------------------------------------------------------------------

// `name` is for a key that is not on the map, such as an agent that only has a mail name. The
// person is "you" in a sentence (bossName), "You" when it starts one (`first`).
function nameHtml(key, name = '', first = false) {
  if (key && S.index.byKey.has(key)) {
    const words = key !== 'you' ? keyName(key) : first ? cap(bossName(key)) : bossName(key);
    return `<button type="button" class="name" data-node="${esc(key)}">${esc(words)}</button>`;
  }
  return `<b>${esc(!key && name ? name : keyName(key))}</b>`;
}

// Direction and wording of a feed event. A report is always told child-to-parent, whichever way
// round the server lists the pair.
function describeEvent(ev) {
  const ix = S.index;
  let from = ev.from;
  let to = ev.to;
  const toName = str(ev.toName);
  const fwd = ix.edgeBy.has(`${from}\n${to}`);
  const back = ix.edgeBy.has(`${to}\n${from}`);
  // An event can have no one on its other end, such as a note in a mailbox that no planner reads.
  const verb = (withTo, alone) => (to || toName ? withTo : alone);
  switch (ev.kind) {
    case 'spawn':
      return { dir: 'down', from, to, toName, verb: verb('handed work to', 'handed out work') };
    case 'message':
      return { dir: 'down', from, to, toName, verb: verb('sent a message to', 'sent a message') };
    case 'report':
      if (fwd && !back) [from, to] = [to, from];
      return { dir: 'up', from, to, toName, verb: verb('reported back to', 'reported back') };
    case 'mailbox':
      return ev.dir === 'up' || (!ev.dir && back && !fwd)
        ? { dir: 'up', from, to, toName, verb: verb('wrote back through the mailbox to', 'wrote back in the mailbox') }
        : { dir: 'down', from, to, toName, verb: verb('wrote through the mailbox to', 'wrote in the mailbox') };
    case 'wake':
      return { dir: 'down', from, to, toName, verb: 'woke' };
    case 'error':
      return { dir: 'error', from, to: null, toName: '', verb: 'ran into an error' };
    default:
      return { dir: '', from, to, toName, verb: verb('passed something to', 'passed something on') };
  }
}

// A name in the feed, after the mark of its AI tool.
function markedNameHtml(key, name = '', first = false) {
  const n = key ? S.index.byKey.get(key) : null;
  return `<span class="ev-name">${n ? markHtml(n, 'tiny') : ''}${nameHtml(key, name, first)}</span>`;
}

// `same`: the row above shows the same minute, so this one's time is only read out.
function eventHtml(ev, d, same) {
  const arrow = { down: '↓', up: '↑', error: '!' }[d.dir] || '';
  const dirWords = { down: 'Work going down. ', up: 'Report coming up. ', error: 'Error. ' }[d.dir] || '';
  const sentence = `${markedNameHtml(d.from, '', true)} ${esc(d.verb)}${d.to || d.toName ? ` ${markedNameHtml(d.to, d.toName)}` : ''}`;
  return (
    `<li class="ev dir-${d.dir || 'none'}${same ? ' same' : ''}">${timeHtml(ev.at, clock(ev.at))}` +
    `<span class="dir" aria-hidden="true">${arrow}</span>` +
    `<div><p class="what"><span class="sr-only">${dirWords}</span>${sentence}</p>${ev.text ? `<p class="text">${esc(ev.text)}</p>` : ''}</div></li>`
  );
}

function setFeedQuery(value) {
  S.feedQuery = String(value || '');
  const input = $('#feed-search');
  if (input.value !== S.feedQuery) input.value = S.feedQuery;
  S.feedLimit = FEED_PAGE;
  renderActivity();
}

function feedEvents() {
  const list = S.snap && Array.isArray(S.snap.events) ? S.snap.events.filter((e) => e && isTime(e.at)) : [];
  return list.slice().sort((a, b) => b.at - a.at);
}

function renderActivity() {
  if (!S.snap) {
    setHtml($('#feed'), '<p class="empty">Reading your sessions…</p>');
    return;
  }
  const q = S.feedQuery.trim().toLowerCase();
  const words = ({ ev, d }) => [keyName(d.from), d.verb, d.to ? keyName(d.to) : d.toName, ev.text].filter(Boolean).join(' ').toLowerCase();
  const all = feedEvents().map((ev) => ({ ev, d: describeEvent(ev) })).filter((x) => !q || words(x).includes(q));
  const tally = { all: all.length, down: 0, up: 0, error: 0 };
  for (const x of all) if (Object.hasOwn(tally, x.d.dir)) tally[x.d.dir]++;
  setHtml(
    $('#feed-filters'),
    FEED_FILTERS.map(
      ([key, label]) =>
        `<button type="button" class="chip" data-feed-filter="${key}" aria-pressed="${S.feedFilter === key}">${esc(label)} <span class="n">${tally[key]}</span></button>`,
    ).join(''),
  );
  const matching = S.feedFilter === 'all' ? all : all.filter((x) => x.d.dir === S.feedFilter);
  if (!matching.length) {
    const reset = ' <button type="button" class="btn btn-sm" data-feed-reset>Show everything</button>';
    const msg = q
      ? `${esc(`Nothing matches “${S.feedQuery.trim()}”.`)}${reset}`
      : S.feedFilter !== 'all' ? `Nothing of this kind yet.${reset}` : 'No hand-offs yet. When a session starts a helper, sends it work or gets a report back, it shows up here.';
    setHtml($('#feed'), `<p class="empty">${msg}</p>`);
    return;
  }
  const out = [];
  let day = null;
  let minute = '';
  for (const { ev, d } of matching.slice(0, S.feedLimit)) {
    const label = dayLabel(ev.at);
    if (label !== day) {
      if (day) out.push('</ol></section>');
      out.push(`<section class="day"><h2>${esc(label)}</h2><ol class="feed">`);
      day = label;
      minute = '';
    }
    out.push(eventHtml(ev, d, clock(ev.at) === minute));
    minute = clock(ev.at);
  }
  out.push('</ol></section>');
  const rest = matching.length - S.feedLimit;
  if (rest > 0) out.push(`<button type="button" class="btn older" id="feed-older">Show ${Math.min(FEED_PAGE, rest)} older</button>`);
  setHtml($('#feed'), out.join(''));
}

// ---------------------------------------------------------------------------------------------
// tasks
// ---------------------------------------------------------------------------------------------

const STATE_WORDS = {
  QUEUED: 'Queued', IN_PROGRESS: 'In progress', IN_REVIEW: 'In review', DONE: 'Done', CANCELLED: 'Cancelled', CANCELED: 'Cancelled', COMPLETE: 'Complete',
  COMPLETED: 'Completed', NO_CLAUDE_DISPATCH: 'No Claude dispatch', BLOCKED: 'Blocked', NEW: 'New', ACCEPTED: 'Accepted', RETURNED: 'Sent back for changes',
};
// The same finished states as CLOSED in src/sources/mailbox.js. Keep the two in step.
const CLOSED_STATE = /^(DONE|CANCELL?ED|COMPLETED?|NO_CLAUDE_DISPATCH)(_|$)/;
const TASK_SELECT = { ids: new Set(), confirmDelete: false, deleting: false, msg: null };

function taskSelKey(t) {
  return `${t.box || ''}:${t.id}`;
}

function parseTaskSelKey(key) {
  const idx = key.indexOf(':');
  return idx === -1 ? { box: '', id: key } : { box: key.slice(0, idx), id: key.slice(idx + 1) };
}

function syncTaskSelection(tasks) {
  const valid = new Set((tasks || []).map(taskSelKey));
  for (const k of [...TASK_SELECT.ids]) {
    if (!valid.has(k)) TASK_SELECT.ids.delete(k);
  }
  if (!TASK_SELECT.ids.size) TASK_SELECT.confirmDelete = false;
}

function taskState(state) {
  const s = String(state || '').trim();
  const word = s.split(/[\s.(]/)[0].toUpperCase();
  let cls = '';
  if (CLOSED_STATE.test(word)) cls = 's-closed';
  else if (/BLOCKED/.test(word)) cls = 's-blocked';
  else if (/REVIEW/.test(word)) cls = 's-review';
  else if (word === 'QUEUED') cls = 's-queued';
  else if (word === 'IN_PROGRESS') cls = 's-busy';
  const label = STATE_WORDS[word] || (s ? cap(s.replace(/_/g, ' ').toLowerCase()) : 'No state yet');
  return { label, cls, closed: cls === 's-closed' };
}

// "W1 running, Sonnet 5.5"
function workerHtml(w) {
  const about = [w.state ? String(w.state).toLowerCase().replace(/_/g, ' ') : '', prettyModel(w.model)].filter(Boolean).join(', ');
  return `<span>${esc([w.id, about].filter(Boolean).join(' '))}</span>`;
}

function taskHtml(t) {
  const st = taskState(t.state);
  const attention = Array.isArray(t.attention) ? t.attention : [];
  const asks = st.closed ? [] : attention.map((a) => (a === 'question' ? 'Has a question for you' : a === 'review' ? 'Ready for your review' : cap(a)));
  const workerList = Array.isArray(t.workers) ? t.workers.filter((w) => w && typeof w === 'object') : [];
  const workers = workerList.map(workerHtml);
  const worktree = (workerList.find((w) => typeof w.worktree === 'string' && w.worktree.trim())?.worktree || '').trim();
  const errLine = t.startError ? `<p class="task-err">${esc(t.startError)}</p>` : '';
  const inner =
    `<span class="task-head">` +
    `<span class="task-title">${esc(t.title || t.id)}</span><span class="task-state ${st.cls}">${esc(st.label)}</span></span>` +
    (asks.length ? `<span class="task-asks">${esc(asks.join('. '))}</span>` : '') +
    `<span class="task-sub"><span>${esc(t.id)}</span>${isTime(t.updatedAt) ? `<span>${agoHtml(t.updatedAt)}</span>` : ''}${workers.join('')}</span>` +
    errLine;
  const selectable = canControl() && !(S.snap && S.snap.demo === true);
  const wtBar = worktree
    ? '<div class="task-wt">' +
      '<span class="task-wt-label">Worktree:</span>' +
      (canControl()
        ? `<button type="button" class="task-wt-link" data-task-open="${esc(t.id)}" data-task-box="${esc(t.box || '')}" data-task-open-tab="W1-report.md" title="Open task details for this worktree"><code>${esc(worktree)}</code></button>`
        : `<code class="task-wt-path">${esc(worktree)}</code>`) +
      `<button type="button" class="btn-chip" data-copy-text="${esc(worktree)}" data-copy-label="Worktree path copied.">Copy path</button>` +
      '</div>'
    : '';
  if (selectable) {
    const key = taskSelKey(t);
    const checked = TASK_SELECT.ids.has(key);
    return (
      `<li class="task${attention.length && !st.closed ? ' needs' : ''}">` +
      '<div class="task-row">' +
      `<input type="checkbox" class="task-check" data-task-select="${esc(key)}" aria-label="${esc(`Select ${t.title || t.id}`)}"${checked ? ' checked' : ''}>` +
      `<button type="button" class="task-open" data-task-open="${esc(t.id)}" data-task-box="${esc(t.box || '')}">${inner}</button>` +
      '</div>' +
      wtBar +
      '</li>'
    );
  }
  if (canControl()) {
    return (
      `<li class="task${attention.length && !st.closed ? ' needs' : ''}">` +
      `<button type="button" class="task-open" data-task-open="${esc(t.id)}" data-task-box="${esc(t.box || '')}">${inner}</button>` +
      wtBar +
      '</li>'
    );
  }
  return `<li class="task${attention.length && !st.closed ? ' needs' : ''}">${inner}${wtBar}</li>`;
}

function canDispatchTask() {
  return !watchOnlyOn() && canControl() && !!S.snap && !(S.snap.demo === true) && !(S.snap.actions && S.snap.actions.dispatchTask === false);
}

function tasksBarHtml(tasks) {
  if (!canDispatchTask() || !tasks || !tasks.length) {
    return TASK_SELECT.msg ? `<p class="roll-msg${TASK_SELECT.msg.bad ? ' bad' : ''}" role="status">${esc(TASK_SELECT.msg.text)}</p>` : '';
  }
  const open = tasks.filter((t) => !taskState(t.state).closed);
  const allSelected = TASK_SELECT.ids.size === tasks.length;
  const n = TASK_SELECT.ids.size;
  if (TASK_SELECT.confirmDelete && n > 0) {
    return (
      '<div class="tasks-bar confirming" role="group" aria-label="Confirm delete selected tasks">' +
      `<span class="tasks-bar-count">${esc(`Delete ${plural(n, 'selected task', 'selected tasks')} and remove ${n === 1 ? 'its folder' : 'their folders'}?`)}</span>` +
      `<button type="button" class="btn danger" data-task-bulk-delete="yes"${TASK_SELECT.deleting ? ' disabled aria-busy="true"' : ''}>${TASK_SELECT.deleting ? 'Deleting…' : 'Yes, delete'}</button>` +
      `<button type="button" class="btn" data-task-bulk-delete="no"${TASK_SELECT.deleting ? ' disabled' : ''}>Cancel</button>` +
      '</div>'
    );
  }
  const msg = TASK_SELECT.msg ? `<p class="roll-msg${TASK_SELECT.msg.bad ? ' bad' : ''}" role="status">${esc(TASK_SELECT.msg.text)}</p>` : '';
  return (
    `<div class="tasks-bar${n ? ' on' : ''}" role="group" aria-label="Task selection">` +
    `<button type="button" class="btn" data-task-sel-all="${allSelected ? 'none' : 'all'}"${TASK_SELECT.deleting ? ' disabled' : ''}>${allSelected ? 'Deselect all' : 'Select all'}</button>` +
    (open.length && open.length < tasks.length
      ? `<button type="button" class="btn" data-task-sel-open${TASK_SELECT.deleting ? ' disabled' : ''}>Select open (${open.length})</button>`
      : '') +
    `<span class="tasks-bar-count">${n ? esc(`${plural(n, 'task', 'tasks')} selected`) : 'Tick the tasks you want to delete.'}</span>` +
    (n
      ? `<button type="button" class="btn" data-task-sel-clear${TASK_SELECT.deleting ? ' disabled' : ''}>Clear</button>` +
        `<button type="button" class="btn danger-btn" data-task-bulk-delete="ask"${TASK_SELECT.deleting ? ' disabled' : ''}>Delete selected (${n})</button>`
      : '') +
    '</div>' +
    msg
  );
}

async function bulkDeleteSelectedTasks() {
  if (TASK_SELECT.deleting || !TASK_SELECT.ids.size || !canDispatchTask()) return;
  const items = [...TASK_SELECT.ids].map(parseTaskSelKey);
  TASK_SELECT.deleting = true;
  TASK_SELECT.msg = null;
  renderTasks();
  try {
    const res = await postJson('/api/tasks/delete', { tasks: items });
    const count = res && Number.isFinite(res.deletedCount) ? res.deletedCount : items.length;
    TASK_SELECT.ids.clear();
    TASK_SELECT.confirmDelete = false;
    TASK_SELECT.deleting = false;
    const text = `Deleted ${plural(count, 'task', 'tasks')}.`;
    TASK_SELECT.msg = { text };
    toast(text);
    say(text);
    S.etag = null;
    await pollNow().catch(() => {});
  } catch (err) {
    TASK_SELECT.deleting = false;
    TASK_SELECT.confirmDelete = false;
    TASK_SELECT.msg = { text: `Could not delete tasks. ${plainError(err)}`, bad: true };
    say(TASK_SELECT.msg.text);
  }
  renderTasks();
}

function renderTasks() {
  const showDispatch = canDispatchTask();
  const guideBtn = S.snap && hasRelay() && guideDismissed() && !S.popout ? '<button type="button" class="btn" data-guide-show>Setup guide</button>' : '';
  setHtml(
    $('#tasks-actions'),
    guideBtn + (showDispatch ? '<button type="button" class="btn primary" id="tasks-dispatch-btn" data-dispatch-open="">Dispatch task</button>' : ''),
  );
  setHtml($('#tasks-guide'), guideHtml('tasks'));
  const tasks = S.snap && Array.isArray(S.snap.tasks) ? S.snap.tasks.filter((t) => t && t.id) : null;
  syncTaskSelection(tasks || []);
  setHtml($('#tasks-bar'), tasksBarHtml(tasks));
  if (!tasks) {
    setText($('#tasks-meta'), '');
    setHtml(
      $('#tasks'),
      hasRelay()
        ? '<p class="empty">No tasks in the workspace mailboxes yet. Check the relay in <a href="#/settings/orchestrator">Settings, under Orchestrator</a>.</p>'
        : `<p class="empty">No tasks here. ${cloneNoteHtml()}</p>`,
    );
    return;
  }
  const open = tasks.filter((t) => !taskState(t.state).closed);
  const needs = open.filter((t) => Array.isArray(t.attention) && t.attention.length).length;
  setText($('#tasks-meta'), [`${open.length} open`, needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} a look` : '', `${tasks.length - open.length} closed`].filter(Boolean).join(', '));
  // Each list of closed tasks stays open or shut as the person left it.
  const folds = new Map($$('#tasks details.fold').map((d) => [d.dataset.box || '', d.open]));
  const groups = taskGroups(tasks);
  if (groups.length === 1 && groups[0].id === '') {
    setHtml($('#tasks'), taskListHtml(groups[0], folds.get('') === true));
    return;
  }
  const multi = hqBoxes().length > 0;
  setHtml(
    $('#tasks'),
    groups
      .map((g, i) => {
        const count = g.tasks.filter((t) => !taskState(t.state).closed).length;
        const bad = g.error ? `<p class="note src-bad">Pleni could not read this mailbox. ${esc(g.error)}</p>` : '';
        const btn = showDispatch && multi
          ? `<button type="button" class="btn" data-dispatch-open="${esc(g.id)}">Dispatch task</button>`
          : '';
        return (
          `<section class="task-group" aria-labelledby="tasks-g${i}">` +
          `<div class="task-group-head"><h2 id="tasks-g${i}">${esc(g.name)} <span class="quiet">${esc(`${count} open`)}</span></h2>${btn}</div>` +
          `${bad}${taskListHtml(g, folds.get(g.id) === true)}</section>`
        );
      })
      .join(''),
  );
}

// The Tasks page's groups: one for a lone mailbox (id ''); in an HQ, HQ first, then each project
// mailbox by name.
function taskGroups(tasks) {
  const boxes = hqBoxes();
  if (!boxes.length) return [{ id: '', name: '', error: null, tasks }];
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
  const order = [...boxes.filter((b) => b.id === 'hq'), ...boxes.filter((b) => b.id !== 'hq').sort(byName)];
  return order.map((b) => ({ id: b.id, name: b.name, error: b.error || null, tasks: tasks.filter((t) => (t.box || 'hq') === b.id) }));
}

// One mailbox's open tasks, newest id first, then its closed ones folded away.
function taskListHtml(group, wasOpen) {
  const sorted = group.tasks.slice().sort((a, b) => String(b.id).localeCompare(String(a.id)));
  const open = sorted.filter((t) => !taskState(t.state).closed);
  const closed = sorted.filter((t) => taskState(t.state).closed);
  const box = group.id ? ` data-box="${esc(group.id)}"` : '';
  return (
    (open.length ? `<ul class="tasks">${open.map(taskHtml).join('')}</ul>` : '<p class="empty">No open tasks.</p>') +
    (closed.length ? `<details class="fold"${box}${wasOpen ? ' open' : ''}><summary>${esc(plural(closed.length, 'closed task', 'closed tasks'))}</summary><ul class="tasks">${closed.map(taskHtml).join('')}</ul></details>` : '')
  );
}

// ---------- Dispatch task modal ----------

const DISPATCH_TOOLS = [
  ['codex', 'OpenAI Codex'],
  ['claude', 'Claude Code'],
  ['antigravity', 'Antigravity Gemini'],
  ['grok', 'Grok Build'],
];
const DISPATCH_EFFORTS = [
  ['', 'Default'],
  ['minimal', 'Minimal'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['xhigh', 'Extra high'],
  ['max', 'Max'],
  ['ultra', 'Ultra'],
];
const DISPATCH_EFFORT_SET = new Set(DISPATCH_EFFORTS.map(([v]) => v).filter(Boolean));
const DISPATCH_PRIORITIES = [
  ['1', '1 (Urgent)'],
  ['2', '2 (High)'],
  ['3', '3 (Normal)'],
  ['4', '4 (Low)'],
  ['5', '5 (Backlog)'],
];
const DISPATCH_WORKER_OTHER = '__other';
const TOOL_MODEL_PRESETS = {
  codex: [
    ['gpt-5.4', 'GPT-5.4'],
    ['gpt-5.4-mini', 'GPT-5.4 Mini'],
    ['gpt-5.3-codex', 'GPT-5.3 Codex'],
    ['gpt-5.2-codex', 'GPT-5.2 Codex'],
    ['gpt-5.2', 'GPT-5.2'],
    ['gpt-5.1-codex-max', 'GPT-5.1 Codex Max'],
    ['o3', 'o3'],
    ['o4-mini', 'o4-mini'],
  ],
  claude: [
    ['claude-opus-4-6', 'Claude Opus 4.6'],
    ['claude-sonnet-4-6', 'Claude Sonnet 4.6'],
    ['claude-haiku-4-5', 'Claude Haiku 4.5'],
    ['opus', 'Opus (alias)'],
    ['sonnet', 'Sonnet (alias)'],
    ['haiku', 'Haiku (alias)'],
  ],
  antigravity: [
    ['gemini-3.1-pro-preview', 'Gemini 3.1 Pro'],
    ['gemini-3-flash-preview', 'Gemini 3 Flash'],
    ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
    ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
  ],
  grok: [
    ['grok-4', 'Grok 4'],
    ['grok-4-fast', 'Grok 4 Fast'],
    ['grok-code-fast-1', 'Grok Code Fast 1'],
    ['grok-3', 'Grok 3'],
    ['grok-3-mini', 'Grok 3 Mini'],
  ],
};
const DISPATCH = {
  open: false,
  busy: false,
  sending: false,
  run: 0,
  opener: null,
  leaving: false,
  boxes: [],
  hq: false,
  modelsData: null,
  projectList: null,
  relayRunning: null,
  loadError: '',
  error: '',
  draft: null,
};

function dispatchToolInfo(tool) {
  const entry = DISPATCH.modelsData && DISPATCH.modelsData[tool];
  if (!entry || typeof entry !== 'object' || !entry.ok) return { types: [], models: [] };
  const types = (Array.isArray(entry.types) ? entry.types : []).filter((t) => t && !t.error);
  const models = (Array.isArray(entry.models) ? entry.models : []).filter((m) => m && typeof m.id === 'string' && m.id);
  return { types, models };
}

function dispatchWorkerName(t) {
  return (typeof t.name === 'string' && t.name.trim()) || String(t.file || '').replace(/\.(toml|md)$/i, '');
}

function dispatchWorkerOptionsHtml(tool, selected, customMode) {
  const { types } = dispatchToolInfo(tool);
  const opts = [`<option value=""${!customMode && !selected ? ' selected' : ''}>Default (none)</option>`];
  for (const t of types) {
    const name = dispatchWorkerName(t);
    if (!name) continue;
    const descText = typeof t.description === 'string' && t.description.trim() ? ` — ${t.description.trim()}` : '';
    const label = descText.length > 60 ? `${name}${descText.slice(0, 57)}…` : `${name}${descText}`;
    opts.push(`<option value="${esc(name)}"${!customMode && selected === name ? ' selected' : ''}>${esc(label)}</option>`);
  }
  opts.push(`<option value="${DISPATCH_WORKER_OTHER}"${customMode ? ' selected' : ''}>Custom…</option>`);
  return opts.join('');
}

function dispatchModelChoices(tool) {
  const map = new Map();
  for (const [id, label] of TOOL_MODEL_PRESETS[tool] || []) map.set(id, label);
  const { models } = dispatchToolInfo(tool);
  for (const m of models) {
    if (!map.has(m.id)) map.set(m.id, m.label && m.label !== m.id ? m.label : m.id);
  }
  return [...map];
}

function dispatchModelOptionsHtml(tool, selected, customMode) {
  const choices = dispatchModelChoices(tool);
  const opts = [`<option value=""${!customMode && !selected ? ' selected' : ''}>Default</option>`];
  for (const [id, label] of choices) {
    opts.push(`<option value="${esc(id)}"${!customMode && selected === id ? ' selected' : ''}>${esc(label)}</option>`);
  }
  opts.push(`<option value="${DISPATCH_WORKER_OTHER}"${customMode ? ' selected' : ''}>Custom model…</option>`);
  return opts.join('');
}

function syncModelSelect(draft, value, customWrap, customEl) {
  if (value === DISPATCH_WORKER_OTHER) {
    draft.modelMode = 'other';
    draft.model = customEl ? customEl.value.trim() : '';
    if (customWrap) customWrap.hidden = false;
    if (customEl) customEl.focus();
    return;
  }
  draft.modelMode = value ? 'pick' : '';
  draft.model = value;
  if (customWrap) customWrap.hidden = true;
}

function projectFolderEntries() {
  const list =
    (S.set && S.set.info && S.set.info.settings && Array.isArray(S.set.info.settings.projectList) && S.set.info.settings.projectList) ||
    (Array.isArray(DISPATCH.projectList) && DISPATCH.projectList) ||
    (S.snap && Array.isArray(S.snap.projects) && S.snap.projects) ||
    [];
  const out = [];
  const seen = new Set();
  for (const p of list) {
    if (!p || typeof p !== 'object') continue;
    const name = str(p.name).trim() || 'Project';
    const folders = Array.isArray(p.folders) ? p.folders : [];
    for (const f of folders) {
      const folderPath = str(f && (f.path || f.folder)).trim();
      if (!folderPath || seen.has(folderPath)) continue;
      seen.add(folderPath);
      out.push({ path: folderPath, name, label: str(f && f.label).trim() });
    }
    if (typeof p.folder === 'string' && p.folder.trim() && !seen.has(p.folder.trim())) {
      seen.add(p.folder.trim());
      out.push({ path: p.folder.trim(), name, label: '' });
    }
  }
  return out;
}

function repoFolderOptionsHtml(selected, customMode) {
  const entries = projectFolderEntries();
  const opts = [`<option value=""${!customMode && !selected ? ' selected' : ''}>(None)</option>`];
  for (const e of entries) {
    const prefix = e.label ? `${e.name} (${e.label})` : e.name;
    opts.push(`<option value="${esc(e.path)}"${!customMode && selected === e.path ? ' selected' : ''}>${esc(`${prefix} — ${e.path}`)}</option>`);
  }
  opts.push(`<option value="${DISPATCH_WORKER_OTHER}"${customMode ? ' selected' : ''}>Custom folder path…</option>`);
  return opts.join('');
}

function syncRepoSelect(draft, value, customWrap, customEl) {
  if (value === DISPATCH_WORKER_OTHER) {
    draft.repoMode = 'other';
    draft.repoFolder = customEl ? customEl.value.trim() : '';
    if (customWrap) customWrap.hidden = false;
    if (customEl) customEl.focus();
    return;
  }
  draft.repoMode = value ? 'pick' : '';
  draft.repoFolder = value;
  if (customWrap) customWrap.hidden = true;
}

function dispatchFormHtml() {
  if (DISPATCH.busy) return '<p class="empty">Loading mailboxes…</p>';
  if (DISPATCH.loadError) {
    return `<p class="note bad">${esc(DISPATCH.loadError)}</p>` +
      '<p class="note"><a href="#/settings/orchestrator">Go to Orchestrator in Settings</a></p>';
  }
  const d = DISPATCH.draft;
  const boxes = DISPATCH.boxes;
  if (!boxes.length) {
    return '<p class="note bad">No workspace mailboxes are ready yet.</p>' +
      '<p class="note"><a href="#/settings/orchestrator">Go to Orchestrator in Settings</a></p>';
  }
  const boxRow = boxes.length > 1
    ? `<div class="dp-row"><label for="dp-box">Target mailbox</label><select class="field" id="dp-box">${boxes.map((b) => `<option value="${esc(b.id)}"${b.id === d.box ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>`
    : `<div class="dp-row"><span class="lbl">Target mailbox</span><p class="dp-static">${esc(boxes[0].name)}</p><input type="hidden" id="dp-box" value="${esc(boxes[0].id)}"></div>`;
  const toolOpts = DISPATCH_TOOLS.map(([id, label]) => `<option value="${id}"${d.tool === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const effortOpts = DISPATCH_EFFORTS.map(([id, label]) => `<option value="${id}"${d.effort === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const priorityOpts = DISPATCH_PRIORITIES.map(([id, label]) => `<option value="${id}"${d.priority === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const customMode = d.workerMode === 'other';
  const customModel = d.modelMode === 'other';
  const customRepo = d.repoMode === 'other';
  const folders = projectFolderEntries();
  const relayWarn = DISPATCH.relayRunning === false
    ? '<p class="note">The relay is stopped right now. Your task will wait as Queued until you start the relay in <a href="#/settings/orchestrator">Orchestrator settings</a>.</p>'
    : '';
  const noReposHelp = !folders.length
    ? '<p class="help">No saved project folders yet. <a href="#/projects">Add a project</a> or choose Custom folder path.</p>'
    : '';
  return (
    relayWarn +
    '<form class="dp-form" id="dp-form" novalidate>' +
    boxRow +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="dp-tool">AI tool</label><select class="field" id="dp-tool">${toolOpts}</select></div>` +
    `<div class="dp-row"><label for="dp-priority">Priority</label><select class="field" id="dp-priority">${priorityOpts}</select></div>` +
    '</div>' +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="dp-worker">Worker type</label><select class="field" id="dp-worker">${dispatchWorkerOptionsHtml(d.tool, d.workerType, customMode)}</select>` +
    `<div id="dp-worker-other-wrap"${customMode ? '' : ' hidden'}><label class="sr-only" for="dp-worker-other">Custom worker type</label>` +
    `<input class="field dp-worker-other" id="dp-worker-other" type="text" maxlength="80" placeholder="Worker type name" autocomplete="off" spellcheck="false" value="${esc(customMode ? d.workerType : '')}"></div></div>` +
    `<div class="dp-row"><label for="dp-model">Model</label><select class="field" id="dp-model">${dispatchModelOptionsHtml(d.tool, d.model, customModel)}</select>` +
    `<div id="dp-model-custom-wrap"${customModel ? '' : ' hidden'}><label class="sr-only" for="dp-model-custom">Custom model name</label>` +
    `<input class="field dp-worker-other" id="dp-model-custom" type="text" maxlength="80" placeholder="Type model ID" autocomplete="off" spellcheck="false" value="${esc(customModel ? d.model : '')}"></div></div>` +
    '</div>' +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="dp-effort">Effort</label><select class="field" id="dp-effort">${effortOpts}</select></div>` +
    `<div class="dp-row"><label for="dp-repo-folder">Project / Repo folder</label><select class="field" id="dp-repo-folder">${repoFolderOptionsHtml(d.repoFolder, customRepo)}</select>` +
    `<div id="dp-repo-custom-wrap"${customRepo ? '' : ' hidden'}><label class="sr-only" for="dp-repo-custom">Custom folder path</label>` +
    `<input class="field dp-worker-other" id="dp-repo-custom" type="text" maxlength="500" placeholder="/home/ada/project or C:\\Users\\ada\\project" autocomplete="off" spellcheck="false" value="${esc(customRepo ? d.repoFolder : '')}"></div>${noReposHelp}</div>` +
    '</div>' +
    `<div class="dp-row"><label for="dp-title">Task title</label><input class="field" id="dp-title" type="text" maxlength="120" required autocomplete="off" placeholder="Short summary of the task" value="${esc(d.title)}"></div>` +
    `<div class="dp-row"><label for="dp-instructions">Task instructions &amp; acceptance criteria</label><textarea class="field" id="dp-instructions" rows="6" maxlength="32768" required placeholder="Describe what the worker should do and how to check it.">${esc(d.instructions)}</textarea></div>` +
    '<div class="dp-actions">' +
    `<button type="submit" class="btn primary" id="dp-submit"${DISPATCH.sending ? ' disabled aria-busy="true"' : ''}>${DISPATCH.sending ? 'Dispatching…' : 'Dispatch task'}</button>` +
    '<button type="button" class="btn" data-dispatch-cancel>Cancel</button>' +
    `<p class="roll-msg${DISPATCH.error ? ' bad' : ''}" id="dp-msg" role="status">${DISPATCH.error ? esc(DISPATCH.error) : ''}</p>` +
    '</div></form>'
  );
}

function paintDispatch() {
  const body = $('#dispatch-body');
  if (!body) return;
  const top = body.scrollTop;
  painted.delete(body);
  setHtml(body, dispatchFormHtml());
  body.scrollTop = top;
}

function setDispatchError(text) {
  DISPATCH.error = text || '';
  const el = $('#dp-msg');
  if (!el) return;
  el.textContent = DISPATCH.error;
  el.classList.toggle('bad', !!DISPATCH.error);
}

async function openDispatch(opener, presetBox = '') {
  const dlg = $('#dispatch-dialog');
  if (!dlg || dlg.open) return;
  DISPATCH.open = true;
  DISPATCH.run++;
  const run = DISPATCH.run;
  DISPATCH.busy = true;
  DISPATCH.sending = false;
  DISPATCH.opener = opener || null;
  DISPATCH.leaving = false;
  DISPATCH.boxes = [];
  DISPATCH.hq = false;
  DISPATCH.modelsData = null;
  DISPATCH.relayRunning = null;
  DISPATCH.loadError = '';
  DISPATCH.error = '';
  const labTool = ['codex', 'claude', 'antigravity', 'grok'].includes(presetBox) ? presetBox : 'codex';
  DISPATCH.draft = { box: presetBox || '', tool: labTool, workerMode: '', workerType: '', modelMode: '', model: '', effort: '', priority: '3', repoMode: '', repoFolder: '', title: '', instructions: '' };
  paintDispatch();
  $('#dispatch-body').scrollTop = 0;
  dlg.showModal();

  const needSettings = !(S.set && S.set.info && S.set.info.settings && Array.isArray(S.set.info.settings.projectList));
  const [dispRes, modelsRes, settingsRes, relayRes] = await Promise.allSettled([
    getJson('/api/dispatch'),
    getJson('/api/models'),
    needSettings ? getJson('/api/settings') : Promise.resolve(null),
    getJson('/api/relay'),
  ]);
  if (run !== DISPATCH.run || !DISPATCH.open) return;
  DISPATCH.busy = false;
  if (modelsRes.status === 'fulfilled' && modelsRes.value && typeof modelsRes.value === 'object') {
    DISPATCH.modelsData = modelsRes.value;
  }
  if (settingsRes.status === 'fulfilled' && settingsRes.value && settingsRes.value.settings) {
    DISPATCH.projectList = Array.isArray(settingsRes.value.settings.projectList) ? settingsRes.value.settings.projectList : [];
    if (typeof settingsRes.value.platform === 'string') S.hostPlatform = settingsRes.value.platform;
  }
  if (relayRes.status === 'fulfilled' && relayRes.value && typeof relayRes.value === 'object') {
    if (relayRes.value.supported !== false) DISPATCH.relayRunning = relayRes.value.running === true;
  }
  const firstRepo = projectFolderEntries()[0];
  if (!DISPATCH.draft.repoFolder && firstRepo) {
    DISPATCH.draft.repoMode = 'pick';
    DISPATCH.draft.repoFolder = firstRepo.path;
  }
  if (dispRes.status === 'rejected') {
    DISPATCH.loadError = plainError(dispRes.reason);
  } else {
    const d = dispRes.value;
    if (d && typeof d.error === 'string' && d.error) {
      DISPATCH.loadError = d.error;
    } else if (d && d.demo) {
      DISPATCH.loadError = 'Dispatch Task is off in the demo.';
    } else if (d && d.on === false) {
      DISPATCH.loadError = 'Dispatch Task is not available right now.';
    } else if (d && Array.isArray(d.boxes) && d.boxes.length && d.ok !== false) {
      DISPATCH.boxes = d.boxes.filter((b) => b && typeof b.id === 'string' && typeof b.name === 'string');
      DISPATCH.hq = !!d.hq;
    }
    if (!DISPATCH.loadError && !DISPATCH.boxes.length) {
      DISPATCH.loadError = 'No workspace mailboxes are ready yet.';
    } else if (DISPATCH.boxes.length === 1) {
      DISPATCH.draft.box = DISPATCH.boxes[0].id;
    } else if (DISPATCH.boxes.length > 1 && !DISPATCH.boxes.some((b) => b.id === DISPATCH.draft.box)) {
      DISPATCH.draft.box = DISPATCH.boxes[0].id;
    }
    if (['codex', 'claude', 'antigravity', 'grok'].includes(DISPATCH.draft.box)) {
      DISPATCH.draft.tool = DISPATCH.draft.box;
    }
  }
  paintDispatch();
  const titleEl = $('#dp-title');
  if (titleEl && dlg.contains(document.activeElement)) titleEl.focus();
}

function closeDispatch(back = true) {
  const dlg = $('#dispatch-dialog');
  if (!dlg || !dlg.open) return;
  DISPATCH.leaving = !back;
  dlg.close();
}

function syncDispatchTool(tool) {
  const d = DISPATCH.draft;
  d.tool = tool;
  if (['codex', 'claude', 'antigravity', 'grok'].includes(d.box) && DISPATCH.boxes.some((b) => b.id === tool)) {
    d.box = tool;
    const boxEl = $('#dp-box');
    if (boxEl) boxEl.value = tool;
  }
  d.workerMode = '';
  d.workerType = '';
  d.modelMode = '';
  d.model = '';
  d.effort = '';
  const workerEl = $('#dp-worker');
  if (workerEl) workerEl.innerHTML = dispatchWorkerOptionsHtml(tool, '', false);
  const otherWrap = $('#dp-worker-other-wrap');
  if (otherWrap) otherWrap.hidden = true;
  const otherEl = $('#dp-worker-other');
  if (otherEl) otherEl.value = '';
  const modelEl = $('#dp-model');
  if (modelEl) modelEl.innerHTML = dispatchModelOptionsHtml(tool, '', false);
  const modelWrap = $('#dp-model-custom-wrap');
  if (modelWrap) modelWrap.hidden = true;
  const modelCustomEl = $('#dp-model-custom');
  if (modelCustomEl) modelCustomEl.value = '';
  const effortEl = $('#dp-effort');
  if (effortEl) effortEl.value = '';
}

function syncDispatchWorker(value) {
  const d = DISPATCH.draft;
  const otherWrap = $('#dp-worker-other-wrap');
  const otherEl = $('#dp-worker-other');
  if (value === DISPATCH_WORKER_OTHER) {
    d.workerMode = 'other';
    d.workerType = otherEl ? otherEl.value.trim() : '';
    if (otherWrap) otherWrap.hidden = false;
    if (otherEl) otherEl.focus();
    return;
  }
  d.workerMode = value ? 'pick' : '';
  d.workerType = value;
  if (otherWrap) otherWrap.hidden = true;
  if (!value) return;
  const match = dispatchToolInfo(d.tool).types.find((t) => dispatchWorkerName(t) === value);
  if (!match) return;
  const m = match.model && typeof match.model.value === 'string' ? match.model.value.trim() : '';
  const e = match.effort && typeof match.effort.value === 'string' ? match.effort.value.trim().toLowerCase() : '';
  if (m) {
    const knownModel = dispatchModelChoices(d.tool).some(([id]) => id === m);
    d.model = m;
    d.modelMode = knownModel ? 'pick' : 'other';
    const modelEl = $('#dp-model');
    if (modelEl) modelEl.innerHTML = dispatchModelOptionsHtml(d.tool, m, !knownModel);
    const modelWrap = $('#dp-model-custom-wrap');
    if (modelWrap) modelWrap.hidden = knownModel;
    const modelCustomEl = $('#dp-model-custom');
    if (modelCustomEl) modelCustomEl.value = knownModel ? '' : m;
  }
  if (e && DISPATCH_EFFORT_SET.has(e)) {
    d.effort = e;
    const effortEl = $('#dp-effort');
    if (effortEl) effortEl.value = e;
  }
}

async function submitDispatch() {
  if (DISPATCH.sending || DISPATCH.busy) return;
  const d = DISPATCH.draft;
  if (!d) return;
  const box = ($('#dp-box') ? $('#dp-box').value : d.box) || '';
  const tool = ($('#dp-tool') ? $('#dp-tool').value : d.tool) || 'codex';
  const workerPick = $('#dp-worker') ? $('#dp-worker').value : '';
  const workerType = (workerPick === DISPATCH_WORKER_OTHER ? ($('#dp-worker-other')?.value || '') : workerPick).trim();
  const modelPick = $('#dp-model') ? $('#dp-model').value : '';
  const model = (modelPick === DISPATCH_WORKER_OTHER ? ($('#dp-model-custom')?.value || '') : modelPick).trim();
  const effort = ($('#dp-effort') ? $('#dp-effort').value : d.effort) || '';
  const priority = ($('#dp-priority') ? $('#dp-priority').value : d.priority) || '3';
  const repoPick = $('#dp-repo-folder') ? $('#dp-repo-folder').value : '';
  const repoFolder = (repoPick === DISPATCH_WORKER_OTHER ? ($('#dp-repo-custom')?.value || '') : repoPick).trim();
  const title = ($('#dp-title') ? $('#dp-title').value : d.title).trim();
  const instructions = ($('#dp-instructions') ? $('#dp-instructions').value : d.instructions).trim();

  if (!repoFolder) {
    setDispatchError('Pick a Git project folder (or add one in Projects) so the worker can create a branch.');
    say(DISPATCH.error);
    ($('#dp-repo-folder') && $('#dp-repo-folder').value === DISPATCH_WORKER_OTHER ? $('#dp-repo-custom') : $('#dp-repo-folder'))?.focus();
    return;
  }
  if (!title) {
    setDispatchError('Give the task a short title.');
    say(DISPATCH.error);
    $('#dp-title')?.focus();
    return;
  }
  if (!instructions) {
    setDispatchError('Add task instructions before dispatching.');
    say(DISPATCH.error);
    $('#dp-instructions')?.focus();
    return;
  }

  DISPATCH.sending = true;
  setDispatchError('');
  const btn = $('#dp-submit');
  if (btn) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Dispatching…';
  }
  try {
    const res = await postJson('/api/dispatch', { box, tool, workerType, model, effort, priority, repoFolder, title, instructions });
    DISPATCH.sending = false;
    closeDispatch(true);
    const done = res && res.id
      ? `Dispatched ${res.id}${res.boxName ? ` to ${res.boxName}` : ''}.`
      : 'Task dispatched.';
    toast(done);
    say(done);
    S.etag = null;
    pollNow();
  } catch (err) {
    DISPATCH.sending = false;
    const msg = plainError(err);
    setDispatchError(msg);
    say(msg);
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = 'Dispatch task';
    }
  }
}

$('#dispatch-dialog').addEventListener('close', () => {
  DISPATCH.open = false;
  DISPATCH.run++;
  DISPATCH.busy = false;
  DISPATCH.sending = false;
  const opener = DISPATCH.opener;
  DISPATCH.opener = null;
  if (opener && opener.isConnected && !DISPATCH.leaving) opener.focus({ preventScroll: true });
});

let dispatchDown = false;
$('#dispatch-dialog').addEventListener('pointerdown', (ev) => {
  dispatchDown = ev.target === ev.currentTarget;
});

$('#dispatch-dialog').addEventListener('click', (ev) => {
  const dim = ev.target === ev.currentTarget && (dispatchDown || ev.detail === 0);
  dispatchDown = false;
  if (dim || ev.target.closest('[data-dispatch-close]') || ev.target.closest('[data-dispatch-cancel]')) return closeDispatch();
  if (ev.target.closest('a[href^="#/"]')) closeDispatch(false);
});

const dispatchBody = $('#dispatch-body');
dispatchBody.addEventListener('change', (ev) => {
  const d = DISPATCH.draft;
  if (!d) return;
  const t = ev.target;
  if (t.id === 'dp-box') {
    d.box = t.value;
    if (['codex', 'claude', 'antigravity', 'grok'].includes(t.value) && d.tool !== t.value) {
      const toolEl = $('#dp-tool');
      if (toolEl) toolEl.value = t.value;
      syncDispatchTool(t.value);
    }
  } else if (t.id === 'dp-tool') syncDispatchTool(t.value);
  else if (t.id === 'dp-worker') syncDispatchWorker(t.value);
  else if (t.id === 'dp-model') syncModelSelect(d, t.value, $('#dp-model-custom-wrap'), $('#dp-model-custom'));
  else if (t.id === 'dp-effort') d.effort = t.value;
  else if (t.id === 'dp-priority') d.priority = t.value;
  else if (t.id === 'dp-repo-folder') syncRepoSelect(d, t.value, $('#dp-repo-custom-wrap'), $('#dp-repo-custom'));
  setDispatchError('');
});

dispatchBody.addEventListener('input', (ev) => {
  const d = DISPATCH.draft;
  if (!d) return;
  const t = ev.target;
  if (t.id === 'dp-worker-other') d.workerType = t.value;
  else if (t.id === 'dp-model-custom') {
    d.modelMode = 'other';
    d.model = t.value;
  } else if (t.id === 'dp-repo-custom') {
    d.repoMode = 'other';
    d.repoFolder = t.value;
  } else if (t.id === 'dp-title') d.title = t.value;
  else if (t.id === 'dp-instructions') d.instructions = t.value;
  if (DISPATCH.error) setDispatchError('');
});

dispatchBody.addEventListener('submit', (ev) => {
  ev.preventDefault();
  submitDispatch();
});

// ---------- Task Inspector modal ----------

const TASK_DOC_TABS = [
  ['status.md', 'status.md'],
  ['questions.md', 'questions.md'],
  ['handoff.md', 'handoff.md'],
  ['assignment.md', 'assignment.md'],
  ['W1-report.md', 'W1-report.md'],
  ['W1.log', 'W1.log'],
];

const TASK_MODAL = {
  open: false,
  run: 0,
  busy: false,
  acting: false,
  deleting: false,
  confirmDelete: false,
  editing: false,
  saving: false,
  demo: false,
  tab: 'status.md',
  id: '',
  box: '',
  boxName: '',
  task: null,
  docs: {},
  loadError: '',
  error: '',
  opener: null,
  leaving: false,
  draft: null,
};

function docTextOf(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    return str(v.text ?? v.raw ?? v.content ?? v.markdown);
  }
  return '';
}

function parseAssignmentFallback(md) {
  const out = {};
  if (!md) return out;
  const line = (label) => {
    const m = new RegExp(`^\\s*-\\s*\\*\\*${label}:\\*\\*\\s*(.+)$`, 'im').exec(md);
    return m ? m[1].trim() : '';
  };
  const h = /^#\s+(.+)$/m.exec(md);
  if (h) out.title = h[1].trim();
  const prio = line('Priority');
  const pm = /^([1-5])\b/.exec(prio);
  if (pm) out.priority = pm[1];
  const tool = line('AI Tool(?:\\s*\\/\\s*Lab)?').toLowerCase();
  if (DISPATCH_TOOLS.some(([id]) => id === tool)) out.tool = tool;
  const wt = line('Worker type');
  if (wt && wt.toLowerCase() !== 'default') out.workerType = wt;
  const me = line('Model & effort');
  if (me && me.toLowerCase() !== 'default') {
    const parts = me.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts[0] && !DISPATCH_EFFORT_SET.has(parts[0].toLowerCase())) {
      out.model = parts[0];
      if (parts[1] && DISPATCH_EFFORT_SET.has(parts[1].toLowerCase())) out.effort = parts[1].toLowerCase();
    } else if (parts[0] && DISPATCH_EFFORT_SET.has(parts[0].toLowerCase())) {
      out.effort = parts[0].toLowerCase();
    }
  }
  const repo = line('Repo(?:sitory)? folder') || line('Project folder');
  if (repo && repo.toLowerCase() !== 'none') out.repoFolder = repo;
  const inst = /(?:^|\n)##\s+Instructions(?:\s*&\s*acceptance criteria)?\s*\n+([\s\S]*)$/i.exec(md);
  if (inst) out.instructions = inst[1].trim();
  return out;
}

function normalizeTaskResponse(data, reqId, reqBox) {
  const raw = data && data.task && typeof data.task === 'object' ? data.task : data || {};
  const snapTask = ((S.snap && Array.isArray(S.snap.tasks)) ? S.snap.tasks : []).find(
    (x) => x && x.id === reqId && ((x.box || '') === (reqBox || '') || !reqBox),
  );
  const srcDocs = (raw.docs && typeof raw.docs === 'object' && raw.docs) ||
    (raw.files && typeof raw.files === 'object' && raw.files) ||
    (raw.markdown && typeof raw.markdown === 'object' && raw.markdown) ||
    {};
  const statusDoc = srcDocs['status.md'] ?? raw.statusRaw ?? raw.statusMd ?? raw.statusText ??
    (typeof raw.status === 'object' ? raw.status : raw.state !== undefined && typeof raw.status === 'string' ? raw.status : '');
  const logMain = docTextOf(srcDocs['W1.log'] ?? raw.workerLog);
  const logErr = docTextOf(srcDocs['W1.log.err'] ?? raw.workerLogErr);
  const combinedLog = logMain && logErr && !logMain.includes(logErr)
    ? `${logMain.trimEnd()}\n\n--- Errors (W1.log.err) ---\n${logErr}`
    : (logMain || logErr);
  const docs = {
    'status.md': docTextOf(statusDoc),
    'questions.md': docTextOf(srcDocs['questions.md'] ?? raw.questionsRaw ?? raw.questionsMd ?? raw.questions),
    'handoff.md': docTextOf(srcDocs['handoff.md'] ?? raw.handoffRaw ?? raw.handoffMd ?? raw.handoff),
    'assignment.md': docTextOf(srcDocs['assignment.md'] ?? raw.assignmentRaw ?? raw.assignmentMd ?? raw.assignment),
    'W1-report.md': docTextOf(srcDocs['W1-report.md'] ?? raw.workerReport),
    'W1.log': combinedLog,
  };
  const workers = Array.isArray(raw.workers) ? raw.workers : Array.isArray(snapTask?.workers) ? snapTask.workers : [];
  const firstWt = (workers.find((w) => w && typeof w.worktree === 'string' && w.worktree.trim())?.worktree || '').trim();
  const parsed = parseAssignmentFallback(docs['assignment.md']);
  const box = str(raw.box ?? data?.box ?? snapTask?.box ?? reqBox);
  const boxObj = box ? hqBoxes().find((b) => b.id === box) : null;
  const boxName = str(raw.boxName || data?.boxName || snapTask?.boxName || (boxObj ? boxObj.name : '') || (box || 'Mailbox'));
  const toolRaw = str(raw.tool || raw.aiTool || parsed.tool || 'codex').trim().toLowerCase();
  const tool = DISPATCH_TOOLS.some(([id]) => id === toolRaw) ? toolRaw : 'codex';
  const prioRaw = String(raw.priority ?? parsed.priority ?? '3').trim();
  const prioMatch = /^([1-5])\b/.exec(prioRaw);
  const effortRaw = str(raw.effort || parsed.effort).trim().toLowerCase();
  const task = {
    id: str(raw.id || reqId),
    box,
    boxName,
    title: str(raw.title || parsed.title || snapTask?.title || reqId),
    state: raw.state ?? (typeof raw.status === 'string' ? raw.status : null) ?? snapTask?.state ?? '',
    startState: str(raw.startState || snapTask?.startState),
    startError: str(raw.startError || snapTask?.startError),
    updatedAt: raw.updatedAt ?? snapTask?.updatedAt ?? null,
    workers,
    tool,
    priority: prioMatch ? prioMatch[1] : '3',
    workerType: str(raw.workerType ?? raw.worker ?? parsed.workerType).trim(),
    model: str(raw.model ?? parsed.model).trim(),
    effort: DISPATCH_EFFORT_SET.has(effortRaw) ? effortRaw : '',
    repoFolder: str(raw.repoFolder ?? raw.repo ?? raw.folder ?? parsed.repoFolder).trim(),
    worktree: str(raw.worktree || firstWt).trim(),
    branch: str(raw.branch).trim(),
    instructions: str(raw.instructions ?? parsed.instructions).trim() || docs['assignment.md'].trim(),
  };
  return { task, docs };
}

function buildTaskEditDraft(task) {
  const wt = task.workerType || '';
  const { types } = dispatchToolInfo(task.tool);
  const knownWorker = wt && types.some((t) => dispatchWorkerName(t) === wt);
  const mod = task.model || '';
  const knownModel = mod && dispatchModelChoices(task.tool || 'codex').some(([id]) => id === mod);
  const rf = task.repoFolder || '';
  const knownRepo = rf && projectFolderEntries().some((e) => e.path === rf);
  return {
    title: task.title || '',
    tool: task.tool || 'codex',
    priority: task.priority || '3',
    workerMode: !wt ? '' : knownWorker ? 'pick' : 'other',
    workerType: wt,
    modelMode: !mod ? '' : knownModel ? 'pick' : 'other',
    model: mod,
    effort: task.effort || '',
    repoMode: !rf ? '' : knownRepo ? 'pick' : 'other',
    repoFolder: rf,
    instructions: task.instructions || '',
  };
}

function taskEditFormHtml() {
  const d = TASK_MODAL.draft;
  if (!d) return '';
  const toolOpts = DISPATCH_TOOLS.map(([id, label]) => `<option value="${id}"${d.tool === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const effortOpts = DISPATCH_EFFORTS.map(([id, label]) => `<option value="${id}"${d.effort === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const priorityOpts = DISPATCH_PRIORITIES.map(([id, label]) => `<option value="${id}"${d.priority === id ? ' selected' : ''}>${esc(label)}</option>`).join('');
  const customWorker = d.workerMode === 'other';
  const customModel = d.modelMode === 'other';
  const customRepo = d.repoMode === 'other';
  return (
    '<form class="dp-form" id="ti-edit-form" novalidate>' +
    `<div class="dp-row"><label for="ti-title">Title</label><input class="field" id="ti-title" type="text" maxlength="120" required autocomplete="off" value="${esc(d.title)}"></div>` +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="ti-tool">AI Tool</label><select class="field" id="ti-tool">${toolOpts}</select></div>` +
    `<div class="dp-row"><label for="ti-priority">Priority</label><select class="field" id="ti-priority">${priorityOpts}</select></div>` +
    '</div>' +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="ti-worker">Worker type</label><select class="field" id="ti-worker">${dispatchWorkerOptionsHtml(d.tool, d.workerType, customWorker)}</select>` +
    `<div id="ti-worker-other-wrap"${customWorker ? '' : ' hidden'}><label class="sr-only" for="ti-worker-other">Custom worker type</label>` +
    `<input class="field dp-worker-other" id="ti-worker-other" type="text" maxlength="80" placeholder="Worker type name" autocomplete="off" spellcheck="false" value="${esc(customWorker ? d.workerType : '')}"></div></div>` +
    `<div class="dp-row"><label for="ti-model">Model</label><select class="field" id="ti-model">${dispatchModelOptionsHtml(d.tool, d.model, customModel)}</select>` +
    `<div id="ti-model-custom-wrap"${customModel ? '' : ' hidden'}><label class="sr-only" for="ti-model-custom">Custom model name</label>` +
    `<input class="field dp-worker-other" id="ti-model-custom" type="text" maxlength="80" placeholder="Type model ID" autocomplete="off" spellcheck="false" value="${esc(customModel ? d.model : '')}"></div></div>` +
    '</div>' +
    '<div class="dp-grid">' +
    `<div class="dp-row"><label for="ti-effort">Effort</label><select class="field" id="ti-effort">${effortOpts}</select></div>` +
    `<div class="dp-row"><label for="ti-repo-folder">Repo folder</label><select class="field" id="ti-repo-folder">${repoFolderOptionsHtml(d.repoFolder, customRepo)}</select>` +
    `<div id="ti-repo-custom-wrap"${customRepo ? '' : ' hidden'}><label class="sr-only" for="ti-repo-custom">Custom folder path</label>` +
    `<input class="field dp-worker-other" id="ti-repo-custom" type="text" maxlength="500" placeholder="/home/ada/project or C:\\Users\\ada\\project" autocomplete="off" spellcheck="false" value="${esc(customRepo ? d.repoFolder : '')}"></div></div>` +
    '</div>' +
    `<div class="dp-row"><label for="ti-instructions">Instructions</label><textarea class="field" id="ti-instructions" rows="6" maxlength="32768" required>${esc(d.instructions)}</textarea></div>` +
    '<div class="dp-actions">' +
    `<button type="submit" class="btn primary" id="ti-save"${TASK_MODAL.saving ? ' disabled aria-busy="true"' : ''}>${TASK_MODAL.saving ? 'Saving…' : 'Save changes'}</button>` +
    `<button type="button" class="btn" data-task-edit-cancel${TASK_MODAL.saving ? ' disabled' : ''}>Cancel</button>` +
    '</div></form>'
  );
}

function taskModalHtml() {
  const m = TASK_MODAL;
  if (m.busy) return '<p class="empty">Loading task…</p>';
  if (m.loadError) return `<p class="note bad">${esc(m.loadError)}</p>`;
  const t = m.task;
  if (!t) return '<p class="empty">Task not found.</p>';
  const st = taskState(t.state);
  const rawState = String(t.state || '').trim().split(/[\s.(]/)[0].toUpperCase();
  const busyAll = m.acting || m.deleting || m.saving;
  const workers = (Array.isArray(t.workers) ? t.workers : []).filter((w) => w && typeof w === 'object').map(workerHtml);
  const top =
    '<div class="ti-top">' +
    `<span class="task-state ${st.cls}">${esc(st.label)}</span>` +
    `<span>${esc(t.id)}</span>` +
    '</div>' +
    (t.startError ? `<p class="note bad">${esc(t.startError)}</p>` : '') +
    (workers.length ? `<div class="ti-workers">${workers.join('')}</div>` : '') +
    (t.repoFolder ? `<p class="ti-meta-repo">Folder: <code>${esc(t.repoFolder)}</code></p>` : '') +
    (t.worktree ? `<p class="ti-meta-repo">Worktree: <code>${esc(t.worktree)}</code> <button type="button" class="btn-chip" data-copy-text="${esc(t.worktree)}" data-copy-label="Worktree path copied.">Copy path</button></p>` : '') +
    (t.branch ? `<p class="ti-meta-repo">Branch: <code>${esc(t.branch)}</code></p>` : '');
  const stateBar = m.demo
    ? '<p class="note">Tasks cannot be changed in the demo.</p>'
    : '<div class="ti-bar">' +
      `<button type="button" class="btn" data-task-state="DONE"${busyAll || rawState === 'DONE' ? ' disabled' : ''}>Mark Done</button>` +
      `<button type="button" class="btn" data-task-state="CANCELLED"${busyAll || rawState === 'CANCELLED' || rawState === 'CANCELED' ? ' disabled' : ''}>Cancel task</button>` +
      `<button type="button" class="btn" data-task-state="NEW"${busyAll || rawState === 'NEW' ? ' disabled' : ''}>Reopen</button>` +
      `<button type="button" class="btn ti-bar-spacer" data-task-edit aria-expanded="${m.editing}"${busyAll ? ' disabled' : ''}>${m.editing ? 'Close edit' : 'Edit task'}</button>` +
      `<button type="button" class="btn danger-btn" id="ti-delete" data-task-delete="ask"${m.confirmDelete || busyAll ? ' hidden' : ''}>Delete task</button>` +
      '</div>';
  const confirm = m.confirmDelete
    ? '<div class="ti-confirm" role="group" aria-labelledby="ti-del-ask">' +
      '<p id="ti-del-ask">Delete this task? Its folder and files in the mailbox will be removed.</p>' +
      '<div class="ti-confirm-btns">' +
      `<button type="button" class="btn danger" id="ti-delete-yes" data-task-delete="yes"${m.deleting ? ' disabled aria-busy="true"' : ''}>${m.deleting ? 'Deleting…' : 'Confirm delete'}</button>` +
      `<button type="button" class="btn" id="ti-delete-no" data-task-delete="no"${m.deleting ? ' disabled' : ''}>Keep task</button>` +
      '</div></div>'
    : '';
  const msg = `<p class="roll-msg${m.error ? ' bad' : ''}" id="ti-msg" role="status">${m.error ? esc(m.error) : ''}</p>`;
  if (m.editing) return top + stateBar + confirm + msg + taskEditFormHtml();
  const docTabs = TASK_DOC_TABS.filter(([file]) => !['assignment.md', 'W1-report.md', 'W1.log'].includes(file) || m.docs[file]);
  if (!docTabs.some(([file]) => file === m.tab)) m.tab = 'status.md';
  const tabBar =
    '<div class="tabs ti-tabs" role="tablist" aria-label="Task files">' +
    docTabs
      .map(
        ([file, label]) =>
          `<button type="button" role="tab" id="ti-tab-${safeClass(file)}" data-task-doc="${esc(file)}" aria-controls="ti-panel-${safeClass(file)}" aria-selected="${file === m.tab}" tabindex="${file === m.tab ? 0 : -1}">${esc(label)}</button>`,
      )
      .join('') +
    '</div>';
  const panels = docTabs
    .map(([file]) => {
      const text = str(m.docs[file]).trim();
      const body = text ? `<pre class="ti-doc">${esc(text)}</pre>` : `<p class="empty">No ${esc(file)} yet.</p>`;
      return `<div role="tabpanel" id="ti-panel-${safeClass(file)}" aria-labelledby="ti-tab-${safeClass(file)}" tabindex="0"${file === m.tab ? '' : ' hidden'}>${body}</div>`;
    })
    .join('');
  return top + stateBar + confirm + msg + tabBar + panels;
}

function paintTaskModal() {
  const titleEl = $('#task-dialog-title');
  const metaEl = $('#task-dialog-meta');
  const body = $('#task-dialog-body');
  if (titleEl) setText(titleEl, TASK_MODAL.task ? TASK_MODAL.task.title : TASK_MODAL.id || 'Task');
  if (metaEl) {
    const bits = [];
    if (TASK_MODAL.task && TASK_MODAL.task.boxName) bits.push(TASK_MODAL.task.boxName);
    if (TASK_MODAL.task && isTime(TASK_MODAL.task.updatedAt)) bits.push(`Updated ${stamp(TASK_MODAL.task.updatedAt)}`);
    setText(metaEl, bits.join(', '));
  }
  if (!body) return;
  const top = body.scrollTop;
  painted.delete(body);
  setHtml(body, taskModalHtml());
  body.scrollTop = top;
}

async function fetchTaskModalData() {
  const m = TASK_MODAL;
  const run = m.run;
  const needSettings = !(S.set && S.set.info && S.set.info.settings && Array.isArray(S.set.info.settings.projectList));
  const query = new URLSearchParams({ box: m.box || '', id: m.id }).toString();
  const [taskRes, modelsRes, settingsRes] = await Promise.allSettled([
    getJson(`/api/tasks?${query}`),
    DISPATCH.modelsData ? Promise.resolve(DISPATCH.modelsData) : getJson('/api/models'),
    needSettings ? getJson('/api/settings') : Promise.resolve(null),
  ]);
  if (run !== m.run || !m.open) return;
  if (modelsRes.status === 'fulfilled' && modelsRes.value && typeof modelsRes.value === 'object') {
    DISPATCH.modelsData = modelsRes.value;
  }
  if (settingsRes.status === 'fulfilled' && settingsRes.value && settingsRes.value.settings) {
    DISPATCH.projectList = Array.isArray(settingsRes.value.settings.projectList) ? settingsRes.value.settings.projectList : [];
    if (typeof settingsRes.value.platform === 'string') S.hostPlatform = settingsRes.value.platform;
  }
  m.busy = false;
  if (taskRes.status === 'rejected') {
    m.loadError = plainError(taskRes.reason);
  } else {
    const data = taskRes.value;
    if (data && data.ok === false && data.error) {
      m.loadError = data.error;
    } else {
      m.demo = !!(data && data.demo);
      const norm = normalizeTaskResponse(data, m.id, m.box);
      m.task = norm.task;
      m.docs = norm.docs;
      m.box = norm.task.box;
      m.boxName = norm.task.boxName;
    }
  }
  paintTaskModal();
}

function openTaskModal(id, box = '', opener = null, tab = 'status.md') {
  const dlg = $('#task-dialog');
  if (!dlg || !id || !canControl()) return;
  if (dlg.open) dlg.close();
  Object.assign(TASK_MODAL, {
    open: true,
    run: TASK_MODAL.run + 1,
    busy: true,
    acting: false,
    deleting: false,
    confirmDelete: false,
    editing: false,
    saving: false,
    demo: false,
    tab: tab || 'status.md',
    id,
    box: box || '',
    boxName: '',
    task: null,
    docs: {},
    loadError: '',
    error: '',
    opener: opener || null,
    leaving: false,
    draft: null,
  });
  paintTaskModal();
  $('#task-dialog-body').scrollTop = 0;
  dlg.showModal();
  fetchTaskModalData();
}

function closeTaskModal(back = true) {
  const dlg = $('#task-dialog');
  if (!dlg || !dlg.open) return;
  TASK_MODAL.leaving = !back;
  dlg.close();
}

async function setTaskState(state) {
  const m = TASK_MODAL;
  if (!m.task || m.acting || m.deleting || m.saving) return;
  m.acting = true;
  m.error = '';
  paintTaskModal();
  try {
    await postJson('/api/tasks/state', { box: m.task.box, id: m.task.id, state });
    m.acting = false;
    const words = state === 'DONE' ? 'marked Done' : state === 'CANCELLED' ? 'cancelled' : 'reopened';
    const noticeText = `Task ${m.task.id} ${words}.`;
    toast(noticeText);
    say(noticeText);
    S.etag = null;
    pollNow();
    m.run++;
    await fetchTaskModalData();
  } catch (err) {
    m.acting = false;
    m.error = plainError(err);
    paintTaskModal();
    say(m.error);
  }
}

async function saveTaskEdit() {
  const m = TASK_MODAL;
  const d = m.draft;
  if (!m.task || !d || m.saving || m.acting || m.deleting) return;
  const title = ($('#ti-title') ? $('#ti-title').value : d.title).trim();
  const tool = ($('#ti-tool') ? $('#ti-tool').value : d.tool) || 'codex';
  const priority = ($('#ti-priority') ? $('#ti-priority').value : d.priority) || '3';
  const workerPick = $('#ti-worker') ? $('#ti-worker').value : '';
  const workerType = (workerPick === DISPATCH_WORKER_OTHER ? ($('#ti-worker-other')?.value || '') : workerPick).trim();
  const modelPick = $('#ti-model') ? $('#ti-model').value : '';
  const model = (modelPick === DISPATCH_WORKER_OTHER ? ($('#ti-model-custom')?.value || '') : modelPick).trim();
  const effort = ($('#ti-effort') ? $('#ti-effort').value : d.effort) || '';
  const repoPick = $('#ti-repo-folder') ? $('#ti-repo-folder').value : '';
  const repoFolder = (repoPick === DISPATCH_WORKER_OTHER ? ($('#ti-repo-custom')?.value || '') : repoPick).trim();
  const instructions = ($('#ti-instructions') ? $('#ti-instructions').value : d.instructions).trim();
  if (!title) {
    m.error = 'Give the task a short title.';
    paintTaskModal();
    $('#ti-title')?.focus();
    return;
  }
  if (!instructions) {
    m.error = 'Add task instructions before saving.';
    paintTaskModal();
    $('#ti-instructions')?.focus();
    return;
  }
  m.saving = true;
  m.error = '';
  paintTaskModal();
  try {
    await postJson('/api/tasks/update', {
      box: m.task.box,
      id: m.task.id,
      title,
      tool,
      priority,
      workerType,
      model,
      effort,
      repoFolder,
      instructions,
    });
    m.saving = false;
    m.editing = false;
    m.draft = null;
    toast(`Updated ${m.task.id}.`);
    say(`Updated ${m.task.id}.`);
    S.etag = null;
    pollNow();
    m.run++;
    await fetchTaskModalData();
  } catch (err) {
    m.saving = false;
    m.error = plainError(err);
    paintTaskModal();
    say(m.error);
  }
}

async function deleteCurrentTask() {
  const m = TASK_MODAL;
  if (!m.task || m.deleting || m.acting || m.saving) return;
  const { id, box } = m.task;
  m.deleting = true;
  m.error = '';
  paintTaskModal();
  try {
    await postJson('/api/tasks/delete', { box, id });
    m.deleting = false;
    m.confirmDelete = false;
    closeTaskModal(true);
    const done = `Deleted task ${id}.`;
    toast(done);
    say(done);
    S.etag = null;
    pollNow();
  } catch (err) {
    m.deleting = false;
    m.error = plainError(err);
    paintTaskModal();
    say(m.error);
  }
}

function selectTaskDocTab(file, focus = false) {
  TASK_MODAL.tab = file;
  for (const t of $$('#task-dialog-body [data-task-doc]')) {
    const on = t.dataset.taskDoc === file;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  }
  for (const p of $$('#task-dialog-body [role="tabpanel"]')) p.hidden = p.id !== `ti-panel-${safeClass(file)}`;
}

function syncTaskEditTool(tool) {
  const d = TASK_MODAL.draft;
  if (!d) return;
  d.tool = tool;
  d.workerMode = '';
  d.workerType = '';
  d.modelMode = '';
  d.model = '';
  d.effort = '';
  const workerEl = $('#ti-worker');
  if (workerEl) workerEl.innerHTML = dispatchWorkerOptionsHtml(tool, '', false);
  const otherWrap = $('#ti-worker-other-wrap');
  if (otherWrap) otherWrap.hidden = true;
  const otherEl = $('#ti-worker-other');
  if (otherEl) otherEl.value = '';
  const modelEl = $('#ti-model');
  if (modelEl) modelEl.innerHTML = dispatchModelOptionsHtml(tool, '', false);
  const modelWrap = $('#ti-model-custom-wrap');
  if (modelWrap) modelWrap.hidden = true;
  const modelCustomEl = $('#ti-model-custom');
  if (modelCustomEl) modelCustomEl.value = '';
  const effortEl = $('#ti-effort');
  if (effortEl) effortEl.value = '';
}

function syncTaskEditWorker(value) {
  const d = TASK_MODAL.draft;
  if (!d) return;
  const otherWrap = $('#ti-worker-other-wrap');
  const otherEl = $('#ti-worker-other');
  if (value === DISPATCH_WORKER_OTHER) {
    d.workerMode = 'other';
    d.workerType = otherEl ? otherEl.value.trim() : '';
    if (otherWrap) otherWrap.hidden = false;
    if (otherEl) otherEl.focus();
    return;
  }
  d.workerMode = value ? 'pick' : '';
  d.workerType = value;
  if (otherWrap) otherWrap.hidden = true;
}

$('#task-dialog').addEventListener('close', () => {
  TASK_MODAL.open = false;
  TASK_MODAL.run++;
  TASK_MODAL.busy = false;
  TASK_MODAL.acting = false;
  TASK_MODAL.deleting = false;
  TASK_MODAL.saving = false;
  const opener = TASK_MODAL.opener;
  TASK_MODAL.opener = null;
  if (!TASK_MODAL.leaving) {
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    else ($('#tasks-dispatch-btn') || $('#tasks-title'))?.focus({ preventScroll: true });
  }
});

let taskDown = false;
$('#task-dialog').addEventListener('pointerdown', (ev) => {
  taskDown = ev.target === ev.currentTarget;
});

$('#task-dialog').addEventListener('click', (ev) => {
  const dim = ev.target === ev.currentTarget && (taskDown || ev.detail === 0);
  taskDown = false;
  if (dim || ev.target.closest('[data-task-close]')) return closeTaskModal();
});

const taskBody = $('#task-dialog-body');
taskBody.addEventListener('click', (ev) => {
  const btn = ev.target.closest('button');
  if (!btn || btn.disabled) return;
  if (btn.dataset.taskState) return void setTaskState(btn.dataset.taskState);
  if (btn.hasAttribute('data-task-edit')) {
    TASK_MODAL.editing = !TASK_MODAL.editing;
    TASK_MODAL.confirmDelete = false;
    TASK_MODAL.error = '';
    if (TASK_MODAL.editing && TASK_MODAL.task) TASK_MODAL.draft = buildTaskEditDraft(TASK_MODAL.task);
    paintTaskModal();
    if (TASK_MODAL.editing) $('#ti-title')?.focus();
    return;
  }
  if (btn.hasAttribute('data-task-edit-cancel')) {
    TASK_MODAL.editing = false;
    TASK_MODAL.draft = null;
    TASK_MODAL.error = '';
    paintTaskModal();
    return;
  }
  if (btn.dataset.taskDelete === 'ask') {
    TASK_MODAL.confirmDelete = true;
    TASK_MODAL.error = '';
    paintTaskModal();
    $('#ti-delete-no')?.focus();
    return;
  }
  if (btn.dataset.taskDelete === 'no') {
    TASK_MODAL.confirmDelete = false;
    paintTaskModal();
    $('#ti-delete')?.focus();
    return;
  }
  if (btn.dataset.taskDelete === 'yes') return void deleteCurrentTask();
  if (btn.dataset.taskDoc) return void selectTaskDocTab(btn.dataset.taskDoc, false);
});

taskBody.addEventListener('keydown', (ev) => {
  const tab = ev.target.closest('[data-task-doc]');
  if (!tab || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(ev.key)) return;
  const tabs = $$('[data-task-doc]', tab.parentElement);
  let i = tabs.indexOf(tab);
  if (ev.key === 'ArrowRight') i = (i + 1) % tabs.length;
  else if (ev.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length;
  else if (ev.key === 'Home') i = 0;
  else i = tabs.length - 1;
  ev.preventDefault();
  selectTaskDocTab(tabs[i].dataset.taskDoc, true);
});

taskBody.addEventListener('change', (ev) => {
  const d = TASK_MODAL.draft;
  if (!d) return;
  const t = ev.target;
  if (t.id === 'ti-tool') syncTaskEditTool(t.value);
  else if (t.id === 'ti-priority') d.priority = t.value;
  else if (t.id === 'ti-worker') syncTaskEditWorker(t.value);
  else if (t.id === 'ti-model') syncModelSelect(d, t.value, $('#ti-model-custom-wrap'), $('#ti-model-custom'));
  else if (t.id === 'ti-effort') d.effort = t.value;
  else if (t.id === 'ti-repo-folder') syncRepoSelect(d, t.value, $('#ti-repo-custom-wrap'), $('#ti-repo-custom'));
  TASK_MODAL.error = '';
});

taskBody.addEventListener('input', (ev) => {
  const d = TASK_MODAL.draft;
  if (!d) return;
  const t = ev.target;
  if (t.id === 'ti-worker-other') d.workerType = t.value;
  else if (t.id === 'ti-model-custom') {
    d.modelMode = 'other';
    d.model = t.value;
  } else if (t.id === 'ti-repo-custom') {
    d.repoMode = 'other';
    d.repoFolder = t.value;
  } else if (t.id === 'ti-title') d.title = t.value;
  else if (t.id === 'ti-instructions') d.instructions = t.value;
  if (TASK_MODAL.error) {
    TASK_MODAL.error = '';
    const msg = $('#ti-msg');
    if (msg) {
      msg.textContent = '';
      msg.classList.remove('bad');
    }
  }
});

taskBody.addEventListener('submit', (ev) => {
  if (ev.target.id !== 'ti-edit-form') return;
  ev.preventDefault();
  saveTaskEdit();
});

dispatchBody.addEventListener('keydown', (ev) => {
  if (ev.target.id === 'dp-instructions' && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    submitDispatch();
  }
});

// ---------------------------------------------------------------------------------------------
// pull requests
// ---------------------------------------------------------------------------------------------

// The GitHub repositories the sessions on the map work in (node.github, read from each folder's git
// settings), with links to their pull requests. With live GitHub status on (Settings, Sources), the
// server also asks GitHub about them through the GitHub CLI (gh) on its computer (GET /api/github),
// about once a minute while this view is open, and may offer Merge there.
const GITHUB_PATH = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const LINK_BRANCH = /^[A-Za-z0-9._\/-]{1,200}$/;
const MAIN_BRANCHES = new Set(['main', 'master', 'trunk', 'develop']);
const GITHUB_EVERY_MS = 60 * 1000;
const PULL_ID = /^([A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100})#(\d{1,9})$/;
const COMMIT_ID = /^[0-9a-f]{40}$/;
// [words, color] for the state words on a pull request.
const PULL_STATES = { open: ['Open', 'gh-info'], draft: ['Draft', ''], merged: ['Merged', 'gh-info'], closed: ['Closed', ''] };
const CHECK_WORDS = { passing: ['Checks pass', 'gh-ok'], failing: ['Checks fail', 'gh-bad'], running: ['Checks running', 'gh-wait'], none: ['No checks', ''] };
const REVIEW_WORDS = { approved: ['Approved', 'gh-ok'], changes: ['Changes asked for', 'gh-bad'], needed: ['Needs a review', 'gh-wait'] };
const MERGE_WORDS = { ready: ['Ready to merge', 'gh-ok'], conflict: ['Merge conflict', 'gh-bad'], behind: ['Behind its base branch', 'gh-wait'] };
const METHOD_WORDS = { squash: 'Squash and merge', merge: 'Create a merge commit', rebase: 'Rebase and merge' };

// [{ repo, projects, repoLabels, branches: [[branch, sessions], ...] }], sorted by repo name.
// Includes every GitHub repository of non-reviewer map sessions AND every Pleni project's repositories.
function repoGroups() {
  const repos = new Map();
  const byLower = new Map();
  const ensure = (rawRepo) => {
    if (typeof rawRepo !== 'string' || !GITHUB_PATH.test(rawRepo)) return null;
    const low = rawRepo.toLowerCase();
    const canon = byLower.get(low) || rawRepo;
    if (!byLower.has(low)) byLower.set(low, canon);
    if (!repos.has(canon)) repos.set(canon, { repo: canon, projects: [], repoLabels: [], branchMap: new Map() });
    return repos.get(canon);
  };
  const nodes = S.index ? S.index.nodes.filter((n) => isSession(n) && n.kind !== 'reviewer' && typeof n.github === 'string' && GITHUB_PATH.test(n.github)) : [];
  for (const pass of ['session', 'agent']) {
    const before = new Map([...repos].map(([repo, g]) => [repo, new Set(g.branchMap.keys())]));
    for (const n of nodes) {
      if ((n.kind === 'session') !== (pass === 'session')) continue;
      const entry = ensure(n.github);
      if (!entry) continue;
      const branch = typeof n.subtitle === 'string' ? n.subtitle : '';
      if (pass === 'agent' && before.get(entry.repo)?.has(branch)) continue;
      if (!entry.branchMap.has(branch)) entry.branchMap.set(branch, []);
      entry.branchMap.get(branch).push(n);
    }
  }
  const snapProjects = S.snap && Array.isArray(S.snap.projects) ? S.snap.projects : [];
  for (const p of snapProjects) {
    if (!p || typeof p !== 'object') continue;
    const pName = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : '';
    for (const r of Array.isArray(p.repos) ? p.repos : []) {
      const entry = ensure(r && r.repo);
      if (!entry) continue;
      if (pName && !entry.projects.includes(pName)) entry.projects.push(pName);
      const lbl = r && typeof r.label === 'string' && r.label.trim() ? r.label.trim() : '';
      if (lbl && !entry.repoLabels.includes(lbl)) entry.repoLabels.push(lbl);
    }
  }
  const ghRepos = S.gh.data && S.gh.data.on === true && Array.isArray(S.gh.data.repos) ? S.gh.data.repos : [];
  for (const r of ghRepos) {
    if (r && typeof r.repo === 'string') ensure(r.repo);
  }
  const order = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  return [...repos.values()]
    .sort((a, b) => order(a.repo, b.repo))
    .map((g) => ({
      repo: g.repo,
      projects: g.projects,
      repoLabels: g.repoLabels,
      branches: [...g.branchMap].sort((a, b) => Number(MAIN_BRANCHES.has(b[0])) - Number(MAIN_BRANCHES.has(a[0])) || order(a[0], b[0])),
    }));
}

function githubLink(repo, rest, text) {
  return `<a class="ext" href="${esc(`https://github.com/${repo}${rest}`)}" target="_blank" rel="noopener noreferrer">${esc(text)}<span class="sr-only"> (opens GitHub in a new tab)</span></a>`;
}

function ghBtnLink(url, label, extraCls = '') {
  return `<a class="btn btn-sm${extraCls ? ` ${extraCls}` : ''}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}<span class="sr-only"> (opens GitHub in a new tab)</span></a>`;
}

// Links for one branch: its pull request (if any) and a page to open one. None for a main branch or
// a name that is not safe in an address.
function branchLinks(repo, branch) {
  if (!branch || MAIN_BRANCHES.has(branch) || !LINK_BRANCH.test(branch)) return '';
  const path = branch.split('/').map(encodeURIComponent).join('/');
  return githubLink(repo, `/pulls?q=${encodeURIComponent(`is:pr head:${branch}`)}`, 'Its pull request') +
    githubLink(repo, `/compare/${path}?expand=1`, 'Open a pull request');
}

function branchButtonsHtml(repo, branch) {
  if (!branch || MAIN_BRANCHES.has(branch) || !LINK_BRANCH.test(branch)) return '';
  const path = branch.split('/').map(encodeURIComponent).join('/');
  return (
    ghBtnLink(`https://github.com/${repo}/compare/${path}?expand=1`, 'New pull request') +
    ghBtnLink(`https://github.com/${repo}/pulls?q=${encodeURIComponent(`is:pr head:${branch}`)}`, 'Find its pull request')
  );
}

function pullSessionChipHtml(n) {
  const status = statusOf(n);
  return (
    `<button type="button" class="session-chip" data-node="${esc(n.key)}" title="${esc(rankLine(n))}">` +
    `${markHtml(n, 'small')}<span>${esc(titleOf(n))}</span>` +
    `${stateHtml(status)}</button>`
  );
}

// ---- live GitHub status ----

function askGithubSoon() {
  if (!S.gh.asking && !document.hidden && Date.now() - S.gh.askedAt >= GITHUB_EVERY_MS) askGithub(false);
}

async function askGithub(fresh) {
  if (S.gh.asking) return;
  S.gh.asking = true;
  S.gh.askedAt = Date.now();
  try {
    const data = await getJson(`/api/github${fresh ? '?fresh=1' : ''}`);
    S.gh.data = data && typeof data === 'object' ? data : null;
    S.gh.error = '';
  } catch (err) {
    S.gh.error = plainError(err);
  } finally {
    S.gh.asking = false;
    S.gh.askedAt = Date.now();
    if (S.view === 'pulls') renderPulls();
  }
}

// What the newest answer says, checked: { on, merge, method, error, repos: Map(repo -> { at, error, pulls }) }.
function githubView() {
  const d = S.gh.data;
  const on = !!(d && d.on === true);
  const repos = new Map();
  for (const r of on && Array.isArray(d.repos) ? d.repos : []) {
    if (!r || typeof r.repo !== 'string' || !GITHUB_PATH.test(r.repo)) continue;
    const pulls = Array.isArray(r.pulls) ? r.pulls.filter((p) => p && Number.isSafeInteger(p.number) && p.number > 0 && Object.hasOwn(PULL_STATES, p.state)) : [];
    repos.set(r.repo, { at: isTime(r.at) ? r.at : null, error: typeof r.error === 'string' ? r.error : '', pulls });
  }
  return {
    on,
    merge: on && d.merge === true && canControl(),
    method: on && Object.hasOwn(METHOD_WORDS, d.method) ? d.method : 'squash',
    error: on && typeof d.error === 'string' ? d.error : '',
    repos,
  };
}

function ghRepoInfo(gh, repo) {
  if (!gh || !gh.repos) return null;
  if (gh.repos.has(repo)) return gh.repos.get(repo);
  const low = String(repo || '').toLowerCase();
  for (const [k, v] of gh.repos) if (k.toLowerCase() === low) return v;
  return null;
}

// The pull request of a branch: an open one first, else the newest.
function pullFor(pulls, branch) {
  const mine = pulls.filter((p) => p.branch === branch && p.fork !== true);
  return mine.find((p) => p.state === 'open' || p.state === 'draft') || mine[0] || null;
}

const isOpenPull = (p) => p.state === 'open' || p.state === 'draft';

// A state word from one of the maps above, or '' for a value it does not have.
function ghPill(map, key) {
  if (typeof key !== 'string' || !Object.hasOwn(map, key)) return '';
  const [words, color] = map[key];
  return `<span class="state${color ? ` ${color}` : ''}">${esc(words)}</span>`;
}

function pullHtml(repo, p, gh, branchSessions = []) {
  const pills = [];
  if (isOpenPull(p)) pills.push(ghPill(CHECK_WORDS, p.checks), ghPill(REVIEW_WORDS, p.review), ghPill(MERGE_WORDS, p.merge));
  const failing = isOpenPull(p) && p.checks === 'failing' && Array.isArray(p.failing) && p.failing.length
    ? `<span class="gh-fail">Failing: ${esc(p.failing.filter((x) => typeof x === 'string').join(', '))}</span>`
    : '';
  const id = `${repo}#${p.number}`;
  const msg = S.gh.msg && S.gh.msg.id === id
    ? `<p class="roll-msg${S.gh.msg.bad ? ' bad' : ''}" id="gh-msg" tabindex="-1">${esc(S.gh.msg.text)}</p>`
    : '';
  const ref = p.branch ? `<code class="pull-ref">${esc(p.branch)}${p.base ? ` → ${esc(p.base)}` : ''}</code>` : '';
  const viewBtn = ghBtnLink(`https://github.com/${repo}/pull/${p.number}`, 'View on GitHub');
  let mergeCtrl = '';
  let confirmBox = '';
  let whyLine = '';
  if (!watchOnlyOn() && gh.merge && isOpenPull(p)) {
    if (S.gh.merging === id) {
      mergeCtrl = `<span class="quiet">Merging…</span>`;
    } else if (!p.canMerge || !COMMIT_ID.test(p.head || '')) {
      if (p.why) whyLine = `<p class="quiet gh-why">Not ready to merge. ${esc(p.why)}</p>`;
    } else if (S.gh.confirm === id) {
      const into = typeof p.base === 'string' && p.base ? `<code>${esc(p.base)}</code>` : 'its base branch';
      confirmBox =
        `<div class="merge-ask" role="group" aria-label="${esc(`Merge #${p.number}`)}"><p>Merge #${p.number} into ${into} with “${esc(METHOD_WORDS[gh.method])}”? This changes ${into} on GitHub.</p>` +
        `<div class="merge-buttons"><button type="button" class="btn btn-sm primary" data-merge-yes="${esc(id)}">Merge now</button>` +
        `<button type="button" class="btn btn-sm" data-merge-no="${esc(id)}">Cancel</button></div></div>`;
    } else {
      mergeCtrl = `<button type="button" class="btn btn-sm primary" data-merge="${esc(id)}">Merge</button>`;
    }
  }
  const agents = branchSessions.length ? `<div class="pull-agents">${branchSessions.map(pullSessionChipHtml).join('')}</div>` : '';
  return (
    `<article class="pull-card${isOpenPull(p) ? '' : ' is-closed'}">` +
    `<div class="pull-top">${ghPill(PULL_STATES, p.state)}<span class="pull-num">#${p.number}</span>` +
    `<span class="pull-title">${esc(typeof p.title === 'string' && p.title ? p.title : 'Pull request')}</span>` +
    `${ref}${isTime(p.updatedAt) ? `<span class="pull-when quiet">${agoHtml(p.updatedAt)}</span>` : ''}</div>` +
    `<div class="pull-bar"><div class="pull-pills">${pills.join('')}${failing}</div><div class="pull-actions">${viewBtn}${mergeCtrl}</div></div>` +
    `${whyLine}${confirmBox}${agents}${msg}</article>`
  );
}

function findPull(id) {
  const m = PULL_ID.exec(id || '');
  const info = m && ghRepoInfo(githubView(), m[1]);
  const pull = info && info.pulls.find((p) => p.number === Number(m[2]));
  return pull ? { repo: m[1], pull } : null;
}

function mergeClick(id) {
  if (!findPull(id)) return;
  S.gh.confirm = id;
  S.gh.msg = null;
  renderPulls();
  const yes = $(`[data-merge-yes="${CSS.escape(id)}"]`);
  if (yes) yes.focus();
}

function mergeCancel(id) {
  S.gh.confirm = null;
  renderPulls();
  const btn = $(`[data-merge="${CSS.escape(id)}"]`);
  if (btn) btn.focus();
}

async function mergeNow(id) {
  const found = findPull(id);
  if (!found || S.gh.merging) return;
  const { repo, pull } = found;
  S.gh.merging = id;
  S.gh.confirm = null;
  S.gh.msg = null;
  renderPulls();
  try {
    await postJson('/api/github/merge', { repo, number: pull.number, head: pull.head });
    S.gh.msg = { id, text: `Merged #${pull.number} on GitHub.` };
  } catch (err) {
    S.gh.msg = { id, text: `Not merged. ${plainError(err)}`, bad: true };
  } finally {
    S.gh.merging = null;
    S.gh.askedAt = 0;
    say(S.gh.msg.text);
    renderPulls();
    const msg = $('#gh-msg');
    if (msg) msg.focus();
  }
}

async function enableLiveGithub() {
  if (S.pullsUi.enabling || !canControl() || (S.snap && S.snap.demo === true)) return;
  S.pullsUi.enabling = true;
  renderPulls();
  try {
    const info = await getJson('/api/settings');
    const current = info && info.settings && typeof info.settings === 'object' ? info.settings : clone(DEFAULTS);
    const next = { ...current, github: { ...(current.github || DEFAULTS.github), live: true } };
    const res = await fetch('/api/settings', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Pleni': 'settings' },
      body: JSON.stringify(next),
    });
    const body = await readJson(res);
    if (!res.ok) throw answerError(res, body);
    S.gh.askedAt = 0;
    toast('Live GitHub status turned on.');
    say('Live GitHub status turned on.');
    await askGithub(true);
  } catch (err) {
    const msg = plainError(err);
    S.gh.error = msg;
    say(msg);
  } finally {
    S.pullsUi.enabling = false;
    if (S.view === 'pulls') renderPulls();
  }
}

function repoMenuHtml(repo) {
  const item = (rest, label) =>
    `<a class="gh-menu-item" role="menuitem" href="${esc(`https://github.com/${repo}${rest}`)}" target="_blank" rel="noopener noreferrer">${esc(label)}<span class="sr-only"> (opens GitHub in a new tab)</span></a>`;
  return (
    '<details class="gh-menu">' +
    '<summary class="btn btn-sm">GitHub ▾</summary>' +
    `<div class="gh-menu-list" role="menu">${item('', 'Open repository')}${item('/branches', 'Branches')}${item('/actions', 'Actions & checks')}${item('/compare', 'New pull request')}</div>` +
    '</details>'
  );
}

function renderPulls() {
  const groups = repoGroups();
  if (!groups.length) {
    setText($('#pulls-meta'), '');
    setHtml(
      $('#pulls'),
      '<div class="empty-card"><p class="empty">No GitHub repositories are linked to Pleni yet. Add a project folder or GitHub repository in Projects, or open a session inside a GitHub repo.</p>' +
      '<p><a class="btn btn-sm primary" href="#/projects">Open Projects</a></p></div>',
    );
    return;
  }
  askGithubSoon();
  const gh = githubView();
  const projectList = [];
  const seenProj = new Set();
  let hasUnassigned = false;
  for (const g of groups) {
    if (!g.projects.length) hasUnassigned = true;
    for (const p of g.projects) {
      if (!seenProj.has(p)) {
        seenProj.add(p);
        projectList.push(p);
      }
    }
  }
  projectList.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  if (S.pullsUi.project !== 'all' && S.pullsUi.project !== '__none__' && !seenProj.has(S.pullsUi.project)) S.pullsUi.project = 'all';
  if (S.pullsUi.project === '__none__' && !hasUnassigned) S.pullsUi.project = 'all';

  const projectMatched = groups.filter((g) => {
    if (S.pullsUi.project === 'all') return true;
    if (S.pullsUi.project === '__none__') return g.projects.length === 0;
    return g.projects.includes(S.pullsUi.project);
  });
  if (S.pullsUi.repo !== 'all' && !projectMatched.some((g) => g.repo === S.pullsUi.repo)) S.pullsUi.repo = 'all';
  const repoMatched = S.pullsUi.repo === 'all' ? projectMatched : projectMatched.filter((g) => g.repo === S.pullsUi.repo);

  const visibleGroups = repoMatched.filter((g) => {
    const info = ghRepoInfo(gh, g.repo) || { pulls: [], error: '' };
    const openCount = info.pulls.filter((p) => isOpenPull(p) || (S.gh.msg && S.gh.msg.id === `${g.repo}#${p.number}`)).length;
    if (S.pullsUi.filter === 'open') return openCount > 0;
    if (S.pullsUi.filter === 'active') return g.branches.length > 0;
    return true;
  });

  const errors = [...gh.repos.values()].map((r) => r.error);
  const shared = gh.error || (errors.length && errors.every((e) => e && e === errors[0]) ? errors[0] : '');
  const sharedError = errors.length > 0 && errors.every((e) => e && e === errors[0]);
  const totalOpenPulls = groups.reduce((sum, g) => {
    const info = ghRepoInfo(gh, g.repo);
    return sum + (info ? info.pulls.filter(isOpenPull).length : 0);
  }, 0);
  const sessionCount = groups.reduce((sum, g) => sum + g.branches.reduce((n, [, list]) => n + list.length, 0), 0);
  setText(
    $('#pulls-meta'),
    [plural(groups.length, 'repository', 'repositories'), gh.on ? plural(totalOpenPulls, 'open pull request', 'open pull requests') : '', `${plural(sessionCount, 'session', 'sessions')} on a branch`].filter(Boolean).join(', '),
  );

  const projOpts =
    `<option value="all"${S.pullsUi.project === 'all' ? ' selected' : ''}>All projects (${groups.length})</option>` +
    projectList.map((p) => `<option value="${esc(p)}"${S.pullsUi.project === p ? ' selected' : ''}>${esc(p)}</option>`).join('') +
    (hasUnassigned ? `<option value="__none__"${S.pullsUi.project === '__none__' ? ' selected' : ''}>Unassigned</option>` : '');
  const repoOpts =
    `<option value="all"${S.pullsUi.repo === 'all' ? ' selected' : ''}>All repositories (${projectMatched.length})</option>` +
    projectMatched.map((g) => `<option value="${esc(g.repo)}"${S.pullsUi.repo === g.repo ? ' selected' : ''}>${esc(g.repo)}</option>`).join('');
  const filterOpts = [
    ['all', 'Everything'],
    ['open', 'With open pull requests'],
    ['active', 'With sessions on a branch'],
    ['closed', 'Merged and closed too'],
  ].map(([val, label]) => `<option value="${val}"${S.pullsUi.filter === val ? ' selected' : ''}>${label}</option>`).join('');

  const ats = [...gh.repos.values()].map((r) => r.at).filter(isTime);
  const when = ats.length ? `Checked ${agoHtml(Math.min(...ats))}` : '';
  const statusBtns = gh.on
    ? `<span class="state gh-ok">Live</span>${when ? `<span class="quiet">${when}</span>` : ''}` +
      `<button type="button" class="btn btn-sm" data-gh-again="1"${S.gh.asking ? ' disabled aria-busy="true"' : ''}>${S.gh.asking ? 'Refreshing…' : 'Refresh'}</button>` +
      '<a class="btn btn-sm" href="#/settings/sources">Settings</a>'
    : '<span class="state">Live status is off</span>' +
      (canControl() && !(S.snap && S.snap.demo === true)
        ? `<button type="button" class="btn btn-sm primary" data-gh-enable${S.pullsUi.enabling ? ' disabled aria-busy="true"' : ''}>${S.pullsUi.enabling ? 'Turning on…' : 'Turn on live status'}</button>`
        : '') +
      '<a class="btn btn-sm" href="#/settings/sources">Settings</a>';

  const toolbar =
    '<div class="pulls-toolbar">' +
    '<div class="pulls-filters">' +
    `<label class="pulls-ctl"><span>Project</span><select class="field" id="pulls-project">${projOpts}</select></label>` +
    `<label class="pulls-ctl"><span>Repository</span><select class="field" id="pulls-repo">${repoOpts}</select></label>` +
    `<label class="pulls-ctl"><span>Show</span><select class="field" id="pulls-filter">${filterOpts}</select></label>` +
    '</div>' +
    `<div class="pulls-status">${statusBtns}</div>` +
    '</div>' +
    (shared ? `<p class="note bad">${esc(shared)}</p>` : '') +
    (S.gh.error && S.gh.error !== shared ? `<p class="note bad">${esc(S.gh.error)}</p>` : '') +
    (groups.length > 30 ? '<p class="note">Live GitHub checks cover the first 30 repositories. Pick a project above to narrow down.</p>' : '');

  const cards = visibleGroups.map((g, i) => {
    const repo = g.repo;
    const slash = repo.indexOf('/');
    const owner = slash > 0 ? repo.slice(0, slash) : '';
    const repoName = slash > 0 ? repo.slice(slash + 1) : repo;
    const info = ghRepoInfo(gh, repo) || { pulls: [], error: '' };
    const activeByBranch = new Map(g.branches);
    const openPulls = info.pulls.filter((p) => isOpenPull(p) || (S.gh.msg && S.gh.msg.id === `${repo}#${p.number}`));
    const closedPulls = info.pulls.filter((p) => !isOpenPull(p) && !(S.gh.msg && S.gh.msg.id === `${repo}#${p.number}`));
    const shownBranches = new Set();
    const pullCards = openPulls.map((p) => {
      const sess = p.branch && p.fork !== true ? (activeByBranch.get(p.branch) || []) : [];
      if (p.branch && p.fork !== true) shownBranches.add(p.branch);
      return pullHtml(repo, p, gh, sess);
    });
    const extraBranches = g.branches.filter(([branch]) => !shownBranches.has(branch));
    const branchRows = extraBranches.map(([branch, list]) => {
      const bName = branch ? `<code>${esc(branch)}</code>` : '<span class="quiet">No branch known</span>';
      return (
        `<li class="branch-row"><div class="branch-id">${bName}</div>` +
        `<div class="branch-chips">${list.map(pullSessionChipHtml).join('')}</div>` +
        `<div class="branch-acts">${branchButtonsHtml(repo, branch)}</div></li>`
      );
    });
    const about = [g.projects.join(', '), gh.on ? `${openPulls.length} open` : ''].filter(Boolean).join(', ');
    const closedBox = closedPulls.length
      ? `<details class="pulls-closed"${S.pullsUi.filter === 'closed' ? ' open' : ''}><summary>Merged and closed lately (${closedPulls.length})</summary><div class="pull-list">${closedPulls.map((p) => pullHtml(repo, p, gh)).join('')}</div></details>`
      : '';
    const emptyBody = !pullCards.length && !branchRows.length && !closedBox
      ? `<p class="repo-empty">${gh.on ? 'No open pull requests, and no sessions on a branch, right now.' : 'Live GitHub status is off. Turn it on above to see open pull requests here, or open GitHub from the menu.'}</p>`
      : '';
    return (
      `<section class="repo-card" aria-labelledby="repo-${i}">` +
      '<div class="repo-head">' +
      `<div class="repo-ident"><span class="mark small mk-group" aria-hidden="true">${svgIcon(ICONS.repo)}</span>` +
      `<h2 id="repo-${i}">${owner ? `<span class="repo-owner">${esc(owner)}/</span>` : ''}${esc(repoName)}</h2>` +
      `${about ? `<span class="repo-about">${esc(about)}</span>` : ''}</div>` +
      `<div class="repo-actions">${ghBtnLink(`https://github.com/${repo}/pulls`, 'Pull requests')}${repoMenuHtml(repo)}</div>` +
      '</div>' +
      (info.error && !sharedError ? `<p class="note bad">${esc(info.error)}</p>` : '') +
      (pullCards.length ? `<div class="pull-list">${pullCards.join('')}</div>` : '') +
      (branchRows.length ? `<ul class="branch-list">${branchRows.join('')}</ul>` : '') +
      closedBox +
      emptyBody +
      '</section>'
    );
  });

  const body = visibleGroups.length
    ? cards.join('')
    : '<p class="empty">No repositories match the current filters. <button type="button" class="btn btn-sm" data-pulls-reset>Show all repositories</button></p>';
  const note = gh.on
    ? 'Pleni asks GitHub through the GitHub CLI (gh) on this computer about once a minute while this page is open.'
    : 'Pleni shows your project and session repositories here without contacting GitHub until you turn on Live GitHub status.';
  setHtml($('#pulls'), toolbar + `<div class="repo-grid">${body}</div><p class="note">${esc(note)}</p>`);
}

// ---------------------------------------------------------------------------------------------
// drawer
// ---------------------------------------------------------------------------------------------

// True in a window that shows one session's panel as its whole page.
function popoutSession() {
  return !!S.popout && S.popout.kind === 'session';
}

// The browser closes only a window a page opened. A pasted, saved or restored pop-out address is a
// plain tab, which stays open: it becomes Pleni's normal page instead.
function closePopout() {
  window.close();
  setTimeout(() => {
    if (window.closed) return;
    history.replaceState(null, '', `${location.pathname}${location.search}#/map`);
    location.reload();
  }, 200);
}

// In a pop-out, a link to another page of Pleni opens in the main window (or a new tab), so the
// pop-out keeps showing its one thing.
function openInMain(hash) {
  try {
    const main = window.opener;
    if (main && !main.closed && main.location.origin === location.origin) {
      main.location.hash = hash;
      main.focus();
      return;
    }
  } catch {
    // The window that opened this one shows another site now.
  }
  window.open(`${location.origin}/${hash}`, '_blank', 'noopener');
}

function setInert(on) {
  for (const el of [$('.skip'), $('.appbar'), $('#main')]) el.inert = on;
}

// On a wide window the panel stands beside the page, in the place of the updates on the map, and
// nothing behind it is blocked. On a smaller one it covers the page, like a dialog.
const DOCK_MIN = 1180;
const docked = () => !!S.drawer && !popoutSession() && innerWidth >= DOCK_MIN;

function placeDock() {
  const on = docked();
  document.body.classList.toggle('docked', on);
  setInert(!!S.drawer && !on && !popoutSession());
  const box = $('#drawer');
  box.setAttribute('role', on || popoutSession() ? 'region' : 'dialog');
  if (on || popoutSession()) box.removeAttribute('aria-modal');
  else box.setAttribute('aria-modal', 'true');
  if (!on) return;
  // It starts where the board does, or right under the app bar on the other pages.
  const board = $('#map-body');
  const top = S.view === 'map' && !board.hidden ? board.getBoundingClientRect().top : $('.appbar').getBoundingClientRect().bottom;
  $('#layer').style.setProperty('--dock-top', `${Math.max(0, Math.round(top))}px`);
}

addEventListener('resize', () => {
  if (S.drawer) placeDock();
});

function openDrawer(key, opener) {
  if (S.handoffEdge) S.handoffEdge = null;
  hidePeek();
  const prev = S.drawer;
  if (prev) leaveDrawer();
  needHostPlatform();
  S.drawer = { key, tab: 'now', events: [], next: null, loaded: false, error: null, busy: false, frame: '', pick: null, send: newSendState(key), opener: prev ? prev.opener : opener || document.activeElement };
  $('#layer').hidden = false;
  placeDock();
  renderDrawerParts();
  $('#drawer').scrollTop = 0;
  if (docked()) $('#drawer').focus({ preventScroll: true });
  else $('#drawer [data-close]').focus();
  fetchDrawerEvents();
  // The map makes room, shows the tile even when it is a quiet one, and lights its chain of command.
  if (S.view === 'map' && !popoutSession()) renderMap();
  markOpenRow();
}

function closeDrawer() {
  if (!S.drawer) return;
  leaveDrawer();
  const { opener, key } = S.drawer;
  // Beside the map, focus may be somewhere else by now, and stays there.
  const away = docked() && document.activeElement !== document.body && !$('#layer').contains(document.activeElement);
  S.drawer = null;
  $('#layer').hidden = true;
  placeDock();
  $('#drawer').innerHTML = '';
  paintMoved();
  if (S.view === 'map') renderMap();
  markOpenRow();
  if (away) return;
  let back = opener && opener.isConnected && !opener.closest('[hidden]') ? opener : null;
  if (!back) back = $(`.view:not([hidden]) [data-node="${CSS.escape(key)}"]`) || $('#main');
  back.focus();
}

function focusables(root) {
  return $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', root).filter(
    (el) => !el.closest('[hidden]') && el.getClientRects().length > 0,
  );
}

const DRAWER_TABS = {
  session: [['now', 'Now'], ['handoffs', 'Hand-offs'], ['details', 'Details'], ['manage', 'Manage']],
  chat: [['now', 'Now'], ['chat', 'Chat'], ['handoffs', 'Hand-offs'], ['details', 'Details'], ['manage', 'Manage']],
  relay: [['now', 'Overview'], ['handoffs', 'Hand-offs'], ['details', 'Details'], ['manage', 'Manage']],
  group: [['now', 'Overview'], ['details', 'Details']],
};
const DRAWER_ABOUT = { session: 'About this session', chat: 'About this session', relay: 'About the relay', group: 'About this group' };

// The Manage tab: who it reports to, what Pleni should watch for, and the buttons that open, start or
// hide something. The menu and the switches stay in place; only #d-acts is drawn again.
const MANAGE_HTML =
  '<div class="dplace" id="drawer-place" hidden><label for="d-boss">Reports to</label>' +
  '<select class="field" id="d-boss" aria-describedby="d-boss-how d-boss-msg"></select>' +
  '<p class="help" id="d-boss-how"></p>' +
  '<p class="dplace-done"><span id="d-boss-msg" role="status"></span><button type="button" class="btn" id="d-boss-undo" data-undo aria-describedby="d-boss-msg" hidden>Undo</button></p></div>' +
  '<div class="dwatch" id="drawer-watch" hidden><label><input type="checkbox" id="d-watch" aria-describedby="d-watch-help d-watch-msg">Tell me if this stops working</label>' +
  '<p class="help" id="d-watch-help">It shows under Needs you once this does no work for a while. Settings, under Alerts, says how long.</p>' +
  '<p class="dwatch-msg" id="d-watch-msg" role="status"></p></div>' +
  '<div class="dwatch" id="drawer-answer" hidden><label><input type="checkbox" id="d-answer" aria-describedby="d-answer-help d-answer-msg">Answer its questions in Pleni</label>' +
  '<p class="help" id="d-answer-help"></p>' +
  '<p class="dwatch-msg" id="d-answer-msg" role="status"></p></div>' +
  '<div id="d-acts"></div>';

// The frame (title, tabs, empty panels, the Manage tab) is rebuilt only when the kind of drawer
// changes. The message under the Reports to menu, and the one under the tabs that says a "Needs you"
// was dismissed, are status regions that stay in place, so screen readers hear each new message.
function drawerFrame(frame) {
  const tabs = DRAWER_TABS[frame];
  const d = S.drawer;
  if (!tabs.some(([id]) => id === d.tab)) d.tab = 'now';
  return (
    `<div class="dhead"><span class="mark" id="drawer-mark" aria-hidden="true"></span>` +
    '<div class="dtitles"><h2 id="drawer-title"></h2><p class="dsub" id="drawer-sub"></p></div>' +
    (popoutSession() ? '' : `<button type="button" class="icon-btn" id="drawer-focus" data-focus-node="" aria-label="Focus this chain on the map" title="Focus this chain on the map">${svgIcon(ICONS.focus)}</button>`) +
    (S.popout ? '' : `<button type="button" class="icon-btn" data-popout="session" aria-label="Open in a window of its own" title="Open in a window of its own">${svgIcon(ICONS.popout)}</button>`) +
    `<button type="button" class="icon-btn" data-close aria-label="${popoutSession() ? 'Close this window' : 'Close the details'}">${svgIcon(ICONS.close)}</button></div>` +
    '<div class="dstatus" id="drawer-status"></div>' +
    '<nav class="dcrumb" id="drawer-crumb" aria-label="Chain of command" hidden></nav>' +
    `<div class="tabs" role="tablist" aria-label="${DRAWER_ABOUT[frame]}">` +
    tabs
      .map(
        ([id, label]) =>
          `<button type="button" role="tab" id="dtab-${id}" data-tab="${id}" aria-controls="dpanel-${id}" aria-selected="${id === d.tab}" tabindex="${id === d.tab ? 0 : -1}">${label}</button>`,
      )
      .join('') +
    '</div>' +
    (frame === 'session' || frame === 'chat'
      ? '<p class="dplace-done dnote" id="d-note"><span id="d-note-msg" role="status"></span><button type="button" class="btn" id="d-note-undo" data-undo aria-describedby="d-note-msg" hidden>Undo</button></p>'
      : '') +
    tabs.map(([id]) => `<div role="tabpanel" id="dpanel-${id}" aria-labelledby="dtab-${id}" tabindex="0"${id === d.tab ? '' : ' hidden'}>${id === 'manage' ? MANAGE_HTML : ''}</div>`).join('')
  );
}

function selectTab(id, focus) {
  if (!S.drawer) return;
  S.drawer.tab = id;
  for (const t of $$('#drawer [role="tab"]')) {
    const on = t.dataset.tab === id;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  }
  for (const p of $$('#drawer [role="tabpanel"]')) p.hidden = p.id !== `dpanel-${id}`;
  if (id === 'chat') sendLoad();
  // A move's Undo stays in reach after its tab is left.
  const m = moved.msg;
  if (m && m.where === 'drawer' && m.spot !== 'note' && m.undo && id !== 'manage') {
    m.where = 'toast';
    paintMoved();
  }
}

function renderDrawerParts() {
  const d = S.drawer;
  if (!d) return;
  const n = S.index && S.index.byKey.get(d.key);
  const group = !!n && !isSession(n);
  const frame = !group ? (canSend(n) ? 'chat' : 'session') : isRelay(n) ? 'relay' : 'group';
  const drawer = $('#drawer');
  if (d.frame !== frame) {
    const hadFocus = drawer.contains(document.activeElement);
    drawer.innerHTML = drawerFrame(frame);
    d.frame = frame;
    if (hadFocus) $('#drawer [data-close]').focus();
  }
  const lab = labOfNode(n);
  drawer.className = `drawer${lab ? ` pf-${safeClass(lab)}` : ''}${n ? ` k-${safeClass(n.kind || 'session')}` : ''}`;
  const mark = n ? markFor(n) : { cls: 'mk-codex', svg: '' };
  const markEl = $('#drawer-mark');
  markEl.className = `mark ${mark.cls}`;
  setHtml(markEl, mark.svg);
  const title = n ? titleOf(n) : keyName(d.key);
  if ($('#drawer-title').textContent !== title) $('#drawer-title').textContent = title;
  const sub = !n ? '' : isSession(n) ? [n.rank, PLATFORM_WORDS[n.platform], shortModel(n).replaceAll(' ', '\u00a0')].filter(Boolean).join(', ') : rankLine(n);
  if ($('#drawer-sub').textContent !== sub) $('#drawer-sub').textContent = sub;
  const focusBtn = $('#drawer-focus');
  if (focusBtn) {
    const canFocus = !!n && n.kind !== 'person';
    focusBtn.hidden = !canFocus;
    if (canFocus) focusBtn.dataset.focusNode = n.key;
  }
  const crumbEl = $('#drawer-crumb');
  if (crumbEl) {
    const crumbHtml = drawerCrumbHtml(n);
    crumbEl.hidden = !crumbHtml;
    setHtml(crumbEl, crumbHtml);
  }
  setHtml($('#drawer-status'), drawerStatusHtml(n));
  paintPlace(n, d);
  paintWatch(n);
  paintAnswering(n);
  paintMoved();
  if (group) {
    setHtml($('#dpanel-now'), groupNowHtml(n));
    setHtml($('#dpanel-details'), detailsHtml(n));
    if (frame === 'relay') setHtml($('#dpanel-handoffs'), handoffsHtml(d.key));
    if (frame === 'relay') setHtml($('#d-acts'), '');
  } else {
    setHtml($('#dpanel-now'), sessionNowHtml(n, d));
    setHtml($('#dpanel-details'), n ? detailsHtml(n) : '<p class="empty">No details: this session is not listed right now.</p>');
    setHtml($('#dpanel-handoffs'), handoffsHtml(d.key));
    setHtml($('#d-acts'), actsHtml(n, d));
    if (frame === 'chat') paintChat(n, d);
  }
  paintManage();
}

// The Manage tab goes away while it holds nothing, as it can in Watch only.
function paintManage() {
  const tab = $('#dtab-manage');
  if (!tab) return;
  tab.hidden = ![...$('#dpanel-manage').children].some((el) => (el.id === 'd-acts' ? el.childElementCount > 0 : !el.hidden));
  if (tab.hidden && S.drawer.tab === 'manage') selectTab('now');
}

// "Tell me if this stops working", for sessions and the relay (not a mailbox worker run).
const canWatch = (n) => isRelay(n) || (isSession(n) && !isWorkerKey(n.key));
const watching = new Set(); // tile keys whose change is on its way to Pleni

function paintWatch(n) {
  const box = $('#drawer-watch');
  if (!box) return;
  box.hidden = !canWatch(n);
  if (!box.hidden && !watching.has(n.key)) $('#d-watch').checked = n.watched === true;
}

async function setWatch(input) {
  const d = S.drawer;
  if (!d || watching.has(d.key)) return;
  const { key } = d;
  const want = input.checked;
  watching.add(key);
  setText($('#d-watch-msg'), '');
  try {
    await postJson('/api/watch', { key, watch: want });
    keepPersonField(key, 'watch', want || undefined); // so saving Settings later keeps it
    if (S.drawer === d) setText($('#d-watch-msg'), want ? 'Watching. Pleni will tell you if this stops working.' : 'No longer watched.');
  } catch (err) {
    if (S.drawer === d) {
      input.checked = !want;
      setText($('#d-watch-msg'), `Not changed. ${plainError(err)}`);
    }
  } finally {
    watching.delete(key);
  }
  await pollNow();
}

// The Reports to menu under the title, for sessions and the relay.
function paintPlace(n, d) {
  const box = $('#drawer-place');
  if (!box) return;
  box.hidden = !canMove(n);
  if (box.hidden) return;
  const select = $('#d-boss');
  // Not rebuilt while it is in use or a move is on its way: that would close the open list, or
  // show the old boss for a moment.
  if (document.activeElement !== select && !d.pick && !placing) setHtml(select, bossOptionsHtml(n));
  setText($('#d-boss-how'), PLACEMENT_WORDS[n.placement] || PLACEMENT_WORDS.auto);
}

// Automatic, You / General, suggested same-branch/project bosses, then every other project tile, session and relay.
function bossOptionsHtml(n) {
  const ix = S.index;
  const projectsList = S.snap && S.snap.projects;
  const below = belowKeys(ix, n.key);
  const choice = currentChoice(n);
  const projects = ix.nodes.filter((b) => b.kind === 'project' && b.key !== n.key && !below.has(b.key)).sort(byTitle);
  const bosses = ix.nodes.filter((b) => canMove(b) && b.key !== n.key && !below.has(b.key));
  const matches = new Map();
  for (const b of bosses) {
    const m = matchBoss(n, b, projectsList);
    if (m) matches.set(b.key, m);
  }
  const count = new Map();
  for (const b of bosses) count.set(titleOf(b), (count.get(titleOf(b)) || 0) + 1);
  // Show tool, repo and branch when a name repeats, is unnamed, or matched as a suggested boss.
  const label = (b) => {
    const title = titleOf(b);
    const match = matches.get(b.key);
    if (!match && b.named !== false && count.get(title) === 1) return title;
    const place = [PLATFORM_WORDS[b.platform], b.project ? projectLabel(b.project) : ''].filter(Boolean).join(', ');
    const branch = isFeatureBranch(b.subtitle) ? b.subtitle : '';
    const extra = [place, branch].filter(Boolean).join(', ');
    const tag = match === 'spawner' ? 'started it' : match === 'branch' && !branch ? 'same branch' : '';
    const detail = [extra, tag].filter(Boolean).join(', ');
    return detail ? `${title} (${detail})` : title;
  };
  const opt = (value, text) => `<option value="${esc(value)}"${value === choice ? ' selected' : ''}>${esc(text)}</option>`;
  const list = (items) => items.sort(byTitle).map((b) => opt(b.key, label(b))).join('');
  const matchOrder = (k) => (k === 'spawner' ? 0 : k === 'branch' ? 1 : 2);
  const suggested = bosses
    .filter((b) => matches.has(b.key))
    .sort((a, b) =>
      matchOrder(matches.get(a.key)) - matchOrder(matches.get(b.key)) ||
      (a.kind === 'session' ? 0 : 1) - (b.kind === 'session' ? 1 : 0) ||
      byTitle(a, b))
    .map((b) => opt(b.key, label(b)))
    .join('');
  const remaining = bosses.filter((b) => !matches.has(b.key));
  const named = remaining.filter((b) => b.named !== false);
  const unnamed = remaining.filter((b) => b.named === false);
  const otherOpts = list(named) + list(unnamed);
  const projGroup = projects.length
    ? `<optgroup label="Projects">${projects.map((b) => opt(b.key, matchBoss(n, b, projectsList) ? `${titleOf(b)} (same project)` : titleOf(b))).join('')}</optgroup>`
    : '';
  return (
    opt('', 'Automatic') +
    opt('you', 'You / General') +
    (suggested ? `<optgroup label="Suggested (started it, same branch, or project)">${suggested}</optgroup>` : '') +
    projGroup +
    (otherOpts ? `<optgroup label="${suggested ? 'Other sessions' : 'Sessions'}">${otherOpts}</optgroup>` : '')
  );
}

// The person's own choice for a tile, as the menu shows it: '' (Automatic), 'you' or a boss's key.
function currentChoice(n) {
  if (!n || n.placement !== 'manual') return '';
  const boss = S.index && S.index.byKey.get(n.parent);
  if (boss && (boss.kind === 'project' || canMove(boss))) return boss.key;
  return 'you';
}

// Every key below a tile: its helpers, their helpers, and so on.
function belowKeys(ix, key) {
  const out = new Set();
  const visit = (k) => {
    for (const c of ix.kids.get(k) || []) {
      if (out.has(c.key)) continue;
      out.add(c.key);
      visit(c.key);
    }
  };
  visit(key);
  return out;
}

function drawerStatusHtml(n) {
  if (!n) return '<span>This session is not listed right now. It may have been quiet for longer than the time window in Settings.</span>';
  if (!canMove(n)) return '';
  const status = statusOf(n);
  const parts = [`<span class="st-${status || 'idle'}"><span class="state">${esc(STATUS_WORDS[status] || 'Unknown')}</span></span>`];
  if (isTime(n.lastAt)) parts.push(`<span>Last active ${agoHtml(n.lastAt)}</span>`);
  if (isTime(n.startedAt)) parts.push(`<span>Started ${timeHtml(n.startedAt, stamp(n.startedAt))}</span>`);
  return parts.join('');
}

// The time of a session's ask, as Pleni compares it when the ask is dismissed. An ask without a
// time of its own goes by the time on its notice, so the notice goes away with it.
function needsAt(n) {
  if (Number.isFinite(n.needs.at)) return n.needs.at;
  const item = attentionItems().find((a) => a.id === `${n.key}|needs`);
  return item && Number.isFinite(item.at) ? item.at : num(n.lastAt);
}

function sessionEventHtml(e) {
  const kind = Object.hasOwn(EVENT_KIND_WORDS, e.kind) ? e.kind : 'other';
  const label = (EVENT_KIND_WORDS[kind] || cap(e.kind) || 'Event') + (e.tool ? `: ${e.tool}` : '');
  const text = kind === 'thinking' ? '' : e.text;
  return `<li class="k-${kind}">${timeHtml(e.at, clock(e.at, true)) || '<span></span>'}<div><span class="k">${esc(label)}</span>${text ? `<div class="tx">${esc(text)}</div>` : ''}</div></li>`;
}

function drawerCrumbHtml(n) {
  if (!n || !S.index) return '';
  const chain = [];
  const seen = new Set([n.key]);
  for (let p = treeParent(n, S.index.byKey); p && !seen.has(p); p = treeParent(S.index.byKey.get(p), S.index.byKey)) {
    seen.add(p);
    const anc = S.index.byKey.get(p);
    if (anc) chain.push(anc);
  }
  if (!chain.length) return '';
  chain.reverse();
  const sep = '<span class="sep" aria-hidden="true">›</span>';
  const parts = chain.map((a) => `<button type="button" class="crumb" data-node="${esc(a.key)}">${esc(titleOf(a))}</button>`);
  parts.push(`<span class="cur" aria-current="page">${esc(titleOf(n))}</span>`);
  return parts.join(sep);
}

function spawnedHelpersHtml(n) {
  if (!n || !S.index) return '';
  const ix = S.index;
  const kids = ix.kids.get(n.key) || [];
  if (!kids.length) return '';
  const c = ix.counts.get(n.key) || { total: kids.length, working: 0, needs: 0, error: 0, ready: 0, done: 0, tokens: 0, costUsd: 0 };
  const rows = kids.map((k) => {
    const st = statusOf(k);
    const sub = ix.counts.get(k.key);
    const nested = sub && sub.total ? ` <span class="quiet">(${plural(sub.total, 'helper', 'helpers')})</span>` : '';
    const model = k.modelLabel || prettyModel(k.model) || '';
    return `<li><button type="button" data-node="${esc(k.key)}">${markHtml(k, 'small')}<span class="t">${esc(titleOf(k))}${model ? ` <span class="quiet">${esc(model)}</span>` : ''}${nested}</span>${st ? stateHtml(st) : ''}</button></li>`;
  });
  return `<h3>Helpers it started <span class="quiet">${c.total}</span></h3><p class="dhelpers-sum">${esc(rollupTip(c).split(', ').slice(1).join(', '))}</p><ul class="kids">${rows.join('')}</ul>`;
}

// What it asks for, with the buttons that answer that. A question Pleni holds has its own box above.
function needsNowHtml(n) {
  const at = needsAt(n);
  const text = n.needs.text || '';
  return (
    `<section class="dneeds"><h3>${esc(NEEDS_WORDS[n.needs.kind] || 'Needs you')}</h3>${text ? `<p>${esc(text)}</p>` : ''}${openHtml(n)}` +
    `<button type="button" class="btn" data-dismiss="${esc(`${n.key}|needs`)}" data-at="${esc(at)}" aria-label="${esc(`Dismiss: ${text || 'Needs you'}`)}">Dismiss</button></section>`
  );
}

// Who started it, who it reports to when that is someone else, and where it works.
function whereHtml(n) {
  const rows = [];
  const from = spawnerInfo(n);
  const name = (key, text) => (S.index.byKey.has(key) ? `<button type="button" class="name" data-node="${esc(key)}">${esc(text)}</button>` : esc(text));
  if (from) rows.push(['Started by', from.unknown ? 'An unknown session' : name(from.key, from.direct ? cap(from.name) : from.name)]);
  if (n.parent && from && n.parent !== from.key) rows.push(['Reports to', name(n.parent, bossName(n.parent))]);
  const repo = sessionRepoInfo(n);
  if (repo) rows.push(['Works in', repo.isGithub ? githubLink(n.github, '', n.github) : esc(repo.full)]);
  if (repo && repo.branch) rows.push(['Branch', `${esc(repo.branch)}${repo.isGithub ? ` <span class="gh-links">${branchLinks(n.github, repo.branch)}</span>` : ''}`]);
  return rows.length ? `<dl class="dwhere">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';
}

// The buttons of the Manage tab. Open in PowerShell is with the question instead, while there is one.
function actsHtml(n, d) {
  return [n && n.needs ? '' : openHtml(n), newHtml(n, d), hideHtml(n)].join('');
}

function sessionNowHtml(n, d) {
  const asks = asksHtml(d.key);
  const out = [asks];
  if (n && n.needs && !asks) out.push(needsNowHtml(n));
  if (n && Array.isArray(n.conflicts) && n.conflicts.length) {
    const names = n.conflicts.map((k) => `<button type="button" class="name" data-node="${esc(k)}">${esc(keyName(k))}</button>`);
    const others = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    out.push(`<p class="dconflict"><b>Shared folder.</b> ${others} ${names.length > 1 ? 'are' : 'is'} working in this same folder. They could overwrite each other's files.</p>`);
  }
  const now = n ? doing({ ...n, needs: null }) : null;
  if (now) out.push(`<div class="dsay"><h3>${esc(now.label)}</h3><p>${doingHtml(now)}</p></div>`);
  if (now && n.lastText && now.text !== n.lastText) out.push(`<div class="dsay"><h3>Last said</h3><p>${esc(n.lastText)}</p></div>`);
  if (n) out.push(whereHtml(n));
  out.push(spawnedHelpersHtml(n));
  if (isWorkerKey(d.key)) {
    out.push('<p class="empty">This worker keeps no session file.</p>');
    return out.join('');
  }
  out.push('<h3>Recent events</h3>');
  if (d.error) out.push(`<p class="empty">Could not load recent events. ${esc(d.error)}</p>`);
  else if (!d.loaded) out.push('<p class="empty">Loading recent events…</p>');
  else if (!d.events.length) out.push('<p class="empty">No recent events.</p>');
  else out.push(`<ol class="dev">${d.events.slice().reverse().map(sessionEventHtml).join('')}</ol>`);
  if (d.loaded && d.events.length && !d.events.some((e) => e.text)) {
    out.push('<p class="note">Only the kind of each event is shown. Snippets are turned off in Settings, or these events have no text.</p>');
  }
  return out.join('');
}

// What Open in PowerShell would open for this tile: the session itself, or for a Claude Code helper
// (sub-agent) the session it works inside. A Codex helper is a thread of its own, so it opens
// itself. Null when signed out, not on Windows, or in the demo.
function openTarget(n) {
  if (watchOnlyOn() || !n || n.readOnly || !canControl() || (S.snap && S.snap.demo === true) || !isWin32() || !isSession(n)) return null;
  const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  if (new RegExp(`^codex:${id}$`).test(n.key)) return n.kind === 'reviewer' ? null : { key: n.key, title: titleOf(n), helper: false };
  const m = new RegExp(`^(claude:${id})(/|$)`).exec(n.key);
  if (!m) return null;
  const top = m[1] === n.key ? n : S.index && S.index.byKey.get(m[1]);
  return top && !top.readOnly ? { key: m[1], title: titleOf(top), helper: top !== n } : null;
}

function openHtml(n) {
  const t = openTarget(n);
  if (!t) return '';
  const label = t.helper ? 'Open its session in PowerShell' : 'Open in PowerShell';
  const help = t.helper
    ? `This helper works inside "${t.title}". Open that session to watch it and type to it.`
    : 'Opens a new PowerShell window where you can see this conversation and type to it.';
  return `<div class="dopen"><button type="button" class="btn" data-open="${esc(t.key)}" data-title="${esc(t.title)}" aria-describedby="d-open-help">${esc(label)}</button><p class="help" id="d-open-help">${esc(help)}</p></div>`;
}

// ---- New agent ----
// Starts a new Claude Code or Codex agent in this session's folder, in a PowerShell window. The
// person types its first message there; Pleni sends nothing. The server takes the folder from the
// session, so the page never needs its path.

const CHAT_KEY = /^(claude|codex):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NEW_FROM = CHAT_KEY;
// The same marks the server lets through, so most mistakes are caught before a click.
const NEW_NAME = /^[A-Za-z0-9*][A-Za-z0-9 ._#+*,-]*$/;

function canStartHere(n) {
  return !watchOnlyOn() && !!n && canControl() && !(S.snap && S.snap.demo === true) && isWin32() && isSession(n) && n.kind !== 'reviewer' && NEW_FROM.test(n.key);
}

function newAgentName(a) {
  return String(a.name || '').replace(/\s+/g, ' ').trim();
}

function newNameProblem(name) {
  if (!name) return 'Type a name for the new agent.';
  if (name.length > MAX_NAME) return `Use ${MAX_NAME} letters or fewer for the name.`;
  if (!NEW_NAME.test(name) || !/[A-Za-z0-9]/.test(name)) return 'Use only letters, digits, spaces and . _ - # + * , signs in the name, and start it with a letter or a digit.';
  return '';
}

function newHtml(n, d) {
  if (!canStartHere(n)) return '';
  const a = d.newAgent;
  if (!a) {
    return (
      '<div class="dnew"><button type="button" class="btn" data-new="open" aria-describedby="d-new-help">New agent here…</button>' +
      '<p class="help" id="d-new-help">Start a new Claude Code or Codex session in this folder, in a PowerShell window.</p></div>'
    );
  }
  const name = newAgentName(a);
  const where = n.project ? ` (${esc(n.project)})` : '';
  const radio = (tool, label) => `<label><input type="radio" name="d-new-tool" id="d-new-${tool}" value="${tool}"${a.tool === tool ? ' checked' : ''}>${label}</label>`;
  const rename = a.tool === 'codex'
    ? `<p class="help">Codex cannot take a name when it starts. After its first message, type <code>/rename ${esc(name || 'name')}</code> in the new window.</p>` +
      (name ? '<div class="roll-btns"><button type="button" class="btn" data-copy="new-rename">Copy the name command</button></div>' : '')
    : '';
  return (
    '<section class="droll dnew open" aria-labelledby="d-new-title">' +
    '<div class="droll-head"><h3 id="d-new-title" tabindex="-1">New agent here</h3><button type="button" class="btn" data-new="close">Close</button></div>' +
    `<p class="note">Pleni opens a new PowerShell window in this session's folder${where} and starts a new agent there. You type its first message in that window. Pleni sends it nothing.</p>` +
    `<div class="dnew-row" role="radiogroup" aria-labelledby="d-new-tool-lbl"><span class="lbl" id="d-new-tool-lbl">Tool</span><div class="checks">${radio('claude', 'Claude Code')}${radio('codex', 'Codex')}</div></div>` +
    `<div class="dnew-row"><label for="d-new-name">Name</label><input class="field" id="d-new-name" type="text" value="${esc(a.name)}" maxlength="${MAX_NAME}" autocomplete="off" spellcheck="false"${a.bad ? ' aria-invalid="true"' : ''} aria-describedby="d-new-name-help">` +
    '<p class="help" id="d-new-name-help">For example Sergeant 3. Letters, digits, spaces and . _ - # + * , signs. The relay finds agents by name.</p></div>' +
    '<div class="roll-btns"><button type="button" class="btn primary" data-new="start">Start in PowerShell</button></div>' +
    `<p class="roll-msg${a.msg && a.msg.bad ? ' bad' : ''}">${a.msg ? esc(a.msg.text) : ''}</p>` +
    rename +
    '</section>'
  );
}

function newClick(what) {
  const d = S.drawer;
  if (!d) return;
  if (what === 'open') {
    d.newAgent = { tool: d.key.startsWith('codex:') ? 'codex' : 'claude', name: '', msg: null, bad: false, busy: false };
    renderDrawerParts();
    $('#d-new-name')?.focus();
  } else if (what === 'close') {
    d.newAgent = null;
    renderDrawerParts();
    $('#drawer [data-new="open"]')?.focus();
  } else if (what === 'start') {
    newStart();
  }
}

async function newStart() {
  const d = S.drawer;
  const a = d && d.newAgent;
  if (!a || a.busy) return;
  const name = newAgentName(a);
  const problem = newNameProblem(name);
  if (problem) {
    a.bad = true;
    a.msg = { text: problem, bad: true };
    renderDrawerParts();
    say(problem);
    $('#d-new-name')?.focus();
    return;
  }
  a.bad = false;
  a.busy = true;
  a.msg = { text: 'Opening a PowerShell window…' };
  renderDrawerParts();
  try {
    await postJson('/api/new', { from: d.key, tool: a.tool, name });
    a.msg = {
      text: a.tool === 'codex'
        ? `A PowerShell window is opening with Codex. Type its first message there, then /rename ${name}.`
        : `A PowerShell window is opening with a new Claude Code session named "${name}". Type its first message there.`,
    };
  } catch (err) {
    a.msg = { text: `Not started. ${plainError(err)}`, bad: true };
  } finally {
    a.busy = false;
    say(a.msg.text); // the message by the button is not a live region: it is rebuilt with the panel
    if (S.drawer === d && d.newAgent === a) renderDrawerParts();
  }
}

async function newCopy() {
  const d = S.drawer;
  const a = d && d.newAgent;
  const name = a ? newAgentName(a) : '';
  if (!name) return;
  try {
    await navigator.clipboard.writeText(`/rename ${name}`);
    a.msg = { text: 'Copied the name command.' };
  } catch {
    a.msg = { text: 'The browser did not allow copying. Select the text and copy it yourself.', bad: true };
  }
  say(a.msg.text);
  if (S.drawer === d) renderDrawerParts();
}

// ---- Send a message ----
// The Chat tab of a main Claude Code session or Codex thread, on Windows. The
// person types a message and Pleni sends it as one hidden turn of that session, the same as typing it
// there (src/send.js): the message goes to the program's standard input, never onto a command line.
// The answer shows here as Pleni reads it from the session's own file, like every other event.

const SEND_REFRESH_MS = 4000; // how often the open Chat tab asks whether a message can go out
const MAX_SEND = 8000; // the longest message the server takes
const SEND_COUNT_FROM = 7000; // the count shows from here on
const drafts = new Map(); // session key -> a message typed but not sent yet, kept while the page is open

function canSend(n) {
  return !watchOnlyOn() && !!n && !n.readOnly && canControl() && !(S.snap && S.snap.demo === true) && isWin32() && n.kind === 'session' && CHAT_KEY.test(n.key);
}

function newSendState(key) {
  return { text: drafts.get(key) || '', id: null, busy: false, msg: null, info: null, at: 0, loading: false, loadError: null, waiting: false, result: null };
}

// One id per message, so a send that is tried again after a lost answer is not sent twice.
function newSendId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// The tab is built once; afterwards only the conversation and the lines under the box change, so a
// repaint never touches what the person is typing.
function chatFrameHtml() {
  return (
    '<div class="dchat">' +
    '<ol class="dev dchat-log" id="d-chat-log" aria-label="Conversation"></ol>' +
    '<div class="dchat-form">' +
    '<label for="d-chat-text">Message</label>' +
    `<textarea class="field" id="d-chat-text" rows="4" maxlength="${MAX_SEND}" aria-describedby="d-chat-help d-chat-state"></textarea>` +
    '<div class="roll-btns"><button type="button" class="btn primary" id="d-chat-send">Send</button><span class="dchat-count" id="d-chat-count"></span></div>' +
    '<p class="help" id="d-chat-help"></p>' +
    '<p class="roll-msg" id="d-chat-state" role="status"></p>' +
    '</div></div>'
  );
}

function paintChat(n, d) {
  const panel = $('#dpanel-chat');
  if (!panel) return;
  const s = d.send;
  if (!$('.dchat-form', panel)) {
    panel.innerHTML = chatFrameHtml();
    $('#d-chat-text').value = s.text;
  }
  if (d.tab === 'chat' && !s.loading && Date.now() - s.at > SEND_REFRESH_MS) sendLoad();
  const log = $('#d-chat-log');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  if (setHtml(log, chatLogHtml(n, d)) && atEnd) log.scrollTop = log.scrollHeight;
  setText($('#d-chat-help'), sendHelp(n, s));
  const state = sendState(s);
  const line = $('#d-chat-state');
  setText(line, state.text);
  line.classList.toggle('bad', !!state.bad);
  const btn = $('#d-chat-send');
  btn.setAttribute('aria-disabled', String(!!sendBlocked(s)));
  setText(btn, s.busy ? 'Sending…' : 'Send');
  const length = ($('#d-chat-text').value || '').length;
  setText($('#d-chat-count'), length >= SEND_COUNT_FROM ? `${length} of ${MAX_SEND} characters` : '');
}

// The messages to the session and its answers, oldest first, newest at the bottom.
function chatLogHtml(n, d) {
  if (d.error) return `<li class="empty">Could not load the conversation. ${esc(d.error)}</li>`;
  if (!d.loaded) return '<li class="empty">Loading the conversation…</li>';
  const said = d.events.filter((e) => (e.kind === 'user' || e.kind === 'assistant' || e.kind === 'error') && e.text);
  if (!said.length) {
    return d.events.length
      ? '<li class="empty">Nothing to show here. Snippets are turned off in Settings, or there are no messages yet.</li>'
      : '<li class="empty">No messages yet.</li>';
  }
  const label = (e) => (e.kind === 'user' ? 'Message' : e.kind === 'error' ? 'Error' : titleOf(n));
  return said
    .slice(-60)
    .map((e) => `<li class="k-${e.kind}">${timeHtml(e.at, clock(e.at, true)) || '<span></span>'}<div><span class="k">${esc(label(e))}</span><div class="tx">${esc(e.text)}</div></div></li>`)
    .join('');
}

function sendHelp(n, s) {
  const plan = n.platform === 'codex' ? 'ChatGPT' : 'Claude';
  const what = s.info && s.info.mode === 'edit'
    ? 'It may read files, answer, and change files in its folder.'
    : 'It may read files and answer. It cannot change files.';
  return `Pleni sends it as one turn of this session, as if you typed it there, and the answer shows above. ${what} Each message uses your ${plan} plan. Ctrl+Enter sends.`;
}

// Why the Send button would not send now, or ''.
function sendBlocked(s) {
  if (s.busy) return 'Sending…';
  if (!s.info) return '';
  if (s.info.running) return 'Pleni is still waiting for the answer to your last message.';
  return s.info.problem || '';
}

// The line under the box: what happened to the last message, else why a message cannot go out now.
function sendState(s) {
  if (s.busy) return { text: 'Sending…' };
  if (s.msg && s.msg.bad) return s.msg;
  if (s.waiting) return { text: 'Sent. Pleni is waiting for the answer…' };
  if (s.result === 'ok') return { text: 'Answered. The answer is above.' };
  if (s.result === 'bad') return { text: 'The turn ended with an error. Open the session to see what happened.', bad: true };
  if (s.msg) return s.msg;
  if (s.loadError) return { text: `Pleni could not check this session just now. ${s.loadError}`, bad: true };
  if (s.info && s.info.problem) return { text: s.info.problem };
  return { text: '' };
}

async function sendLoad() {
  const d = S.drawer;
  const s = d && d.send;
  if (!s || s.loading || d.frame !== 'chat') return;
  s.loading = true;
  try {
    const info = await getJson(`/api/send?key=${encodeURIComponent(d.key)}`);
    if (S.drawer !== d) return;
    s.info = info && typeof info === 'object' ? info : null;
    s.loadError = null;
    if (s.waiting && s.info && !s.info.running) {
      s.waiting = false;
      s.result = s.info.last ? (s.info.last.ok ? 'ok' : 'bad') : null;
      say(sendState(s).text);
    }
  } catch (err) {
    if (S.drawer === d) s.loadError = plainError(err);
  } finally {
    s.loading = false;
    s.at = Date.now();
    if (S.drawer === d && d.frame === 'chat') paintChat(S.index && S.index.byKey.get(d.key), d);
  }
}

async function sendChat() {
  const d = S.drawer;
  const s = d && d.send;
  if (!s || s.busy) return;
  const n = S.index && S.index.byKey.get(d.key);
  const box = $('#d-chat-text');
  const text = (box ? box.value : s.text).trim();
  const refuse = (msg) => {
    s.msg = { text: msg, bad: true };
    paintChat(n, d);
    say(msg);
    if (box) box.focus();
  };
  if (!text) return refuse('Type a message first.');
  if (text.length > MAX_SEND) return refuse(`This message is too long. Keep it to ${MAX_SEND} characters or fewer.`);
  const blocked = sendBlocked(s);
  if (blocked) return refuse(blocked);
  s.id = s.id || newSendId();
  s.busy = true;
  s.msg = null;
  s.result = null;
  paintChat(n, d);
  try {
    const body = await postJson('/api/send', { key: d.key, text, id: s.id });
    s.id = null;
    s.text = '';
    drafts.delete(d.key);
    if (S.drawer === d && box) box.value = '';
    s.waiting = true;
    s.msg = { text: body && body.repeat ? 'This message was sent already. Pleni is waiting for the answer…' : 'Sent. Pleni is waiting for the answer…' };
  } catch (err) {
    s.msg = { text: `Not sent. ${plainError(err)}`, bad: true };
  } finally {
    s.busy = false;
    say(s.msg.text);
    if (S.drawer === d) {
      s.at = 0; // ask again at once
      paintChat(S.index && S.index.byKey.get(d.key), d);
      if (box && !s.msg.bad) box.focus();
      fetchDrawerEvents();
    }
  }
}

// ---- Answer from Pleni ----
// With Pleni connected to Claude Code (Settings, Orchestrator), a session the person switched on, or a turn
// Pleni sent, asks Pleni first (src/answers.js). Its question, its plan or its "may I?" waits here,
// under Needs you and on top of its side panel, until the person answers it, gives it back to the
// session, or the time runs out.

const OTHER = '__other'; // the "Other" choice of a question
const askDrafts = new Map(); // ask id -> { picks: [[labels]], other: [text], feedback, reason, msg, busy }

function heldAsks(on) {
  return (S.snap && Array.isArray(S.snap.asks) ? S.snap.asks : []).filter((a) => a && a.on === on && typeof a.id === 'string');
}

function askDraft(a) {
  let d = askDrafts.get(a.id);
  if (!d) {
    const count = Array.isArray(a.questions) ? a.questions.length : 0;
    d = { picks: Array.from({ length: count }, () => []), other: Array.from({ length: count }, () => ''), feedback: '', reason: '', msg: null, busy: false };
    askDrafts.set(a.id, d);
  }
  return d;
}

function asksHtml(on) {
  if (!canControl()) return '';
  const list = heldAsks(on);
  // Drafts of questions that went away are forgotten.
  const live = new Set((S.snap && Array.isArray(S.snap.asks) ? S.snap.asks : []).map((a) => a && a.id));
  for (const id of askDrafts.keys()) if (!live.has(id)) askDrafts.delete(id);
  return list.map((a) => askHtml(a, on === 'you')).join('');
}

function askHtml(a, other) {
  const d = askDraft(a);
  const id = esc(a.id);
  const who = other ? `${esc(keyName(a.key))} ` : 'It ';
  const until = isTime(a.until) ? `Pleni holds it until ${esc(clock(a.until))}. Then the session asks in its own window again.` : '';
  const back = `<button type="button" class="btn" data-ask-back="${id}" ${d.busy ? 'disabled' : ''}>Answer in the session instead</button>`;
  const msg = `<p class="roll-msg${d.msg && d.msg.bad ? ' bad' : ''}" id="ask-${id}-msg">${d.msg ? esc(d.msg.text) : ''}</p>`;
  let title;
  let body;
  if (a.kind === 'question') {
    title = `${who}asks you`;
    body = (a.questions || []).map((q, i) => askQuestionHtml(a, q, i, d)).join('') +
      `<div class="roll-btns"><button type="button" class="btn primary" data-ask-send="${id}" ${d.busy ? 'disabled' : ''}>Send answer</button>${back}</div>`;
  } else if (a.kind === 'plan') {
    title = `${who}has a plan for you to approve`;
    body = `<div class="dask-plan" tabindex="0" role="region" aria-label="The plan">${a.plan ? esc(a.plan) : 'Pleni shows no session text, so it cannot show the plan.'}</div>` +
      `<label class="dask-lbl" for="ask-${id}-feedback">What should change? (only for Keep planning)</label>` +
      `<textarea class="field" id="ask-${id}-feedback" data-ask-feedback="${id}" rows="2" maxlength="2000">${esc(d.feedback)}</textarea>` +
      `<div class="roll-btns"><button type="button" class="btn primary" data-ask-approve="${id}" ${d.busy ? 'disabled' : ''}>Approve the plan</button>` +
      `<button type="button" class="btn" data-ask-keep="${id}" ${d.busy ? 'disabled' : ''}>Keep planning</button>${back}</div>`;
  } else if (a.kind === 'permission') {
    title = `${who}asks to use ${esc(a.tool || 'a tool')}`;
    body = (a.detail ? `<pre class="dask-detail">${esc(a.detail)}</pre>` : '') +
      `<label class="dask-lbl" for="ask-${id}-reason">Why not? (only for Deny, optional)</label>` +
      `<input class="field" type="text" id="ask-${id}-reason" data-ask-reason="${id}" maxlength="2000" value="${esc(d.reason)}" autocomplete="off">` +
      `<div class="roll-btns"><button type="button" class="btn primary" data-ask-allow="${id}" ${d.busy ? 'disabled' : ''}>Allow once</button>` +
      `<button type="button" class="btn" data-ask-deny="${id}" ${d.busy ? 'disabled' : ''}>Deny</button>${back}</div>`;
  } else {
    title = `${who}is waiting for you`;
    body = `<div class="roll-btns">${back}</div>`;
  }
  return `<section class="dask" id="ask-${id}" aria-labelledby="ask-${id}-title"><h3 id="ask-${id}-title" tabindex="-1">${title}</h3>` +
    `<p class="help">${until}</p>${body}${msg}</section>`;
}

function askQuestionHtml(a, q, i, d) {
  const id = esc(a.id);
  const type = q.multiSelect ? 'checkbox' : 'radio';
  const name = `ask-${id}-q${i}`;
  const picked = d.picks[i] || [];
  const choice = (value, label, help, n) =>
    `<label class="dask-opt"><input type="${type}" name="${name}" id="${name}-o${n}" data-ask-pick="${id}" data-q="${i}" value="${esc(value)}"${picked.includes(value) ? ' checked' : ''}>` +
    `<span><b>${esc(label)}</b>${help ? ` <span class="help">${esc(help)}</span>` : ''}</span></label>`;
  const options = (q.options || []).map((o, n) => choice(o.label, o.label, o.description, n)).join('');
  const other = choice(OTHER, 'Other', 'Type your own answer:', 'other') +
    `<input class="field dask-other" type="text" id="${name}-other" data-ask-other="${id}" data-q="${i}" maxlength="2000" value="${esc(d.other[i] || '')}" aria-label="Your own answer" autocomplete="off">`;
  return `<fieldset class="dask-q"><legend>${q.header ? `<span class="dask-head">${esc(q.header)}</span> ` : ''}${esc(q.question)}${q.multiSelect ? ' <span class="help">(pick any)</span>' : ''}</legend>${options}${other}</fieldset>`;
}

// The answers for the server, one per question: the labels picked (joined with ", "), with "Other"
// replaced by the person's own words; or a plain reason why not.
function askAnswers(a, d) {
  const out = [];
  for (const [i] of (a.questions || []).entries()) {
    const picks = (d.picks[i] || []).map((p) => (p === OTHER ? String(d.other[i] || '').trim() : p)).filter(Boolean);
    if (!picks.length) return { error: 'Answer each question first.' };
    out.push(picks.join(', '));
  }
  return { answers: out };
}

async function answerAsk(askId, what) {
  const a = (S.snap && Array.isArray(S.snap.asks) ? S.snap.asks : []).find((x) => x && x.id === askId);
  if (!a) return;
  const d = askDraft(a);
  if (d.busy) return;
  let payload;
  if (what === 'back') payload = { id: a.id, release: true };
  else if (what === 'send') {
    const made = askAnswers(a, d);
    if (made.error) {
      d.msg = { text: made.error, bad: true };
      say(made.error);
      return void repaintAsks();
    }
    payload = { id: a.id, answer: { answers: made.answers } };
  } else if (what === 'approve') payload = { id: a.id, answer: { approve: true } };
  else if (what === 'keep') payload = { id: a.id, answer: { approve: false, feedback: d.feedback.trim() } };
  else if (what === 'allow') payload = { id: a.id, answer: { allow: true } };
  else if (what === 'deny') payload = { id: a.id, answer: { allow: false, reason: d.reason.trim() } };
  else return;
  d.busy = true;
  d.msg = { text: 'Sending your answer…' };
  repaintAsks();
  const done = {
    back: 'Given back. The session asks in its own window now.',
    send: 'Answered. The session goes on with your answer.',
    approve: 'Approved. The session goes on with its plan.',
    keep: 'Sent back. The session keeps planning.',
    allow: 'Allowed once. The session goes on.',
    deny: 'Denied. The session hears that you said no.',
  }[what];
  try {
    await postJson('/api/answer', payload);
    showMoved({ key: a.on, spot: 'note', text: done });
    say(done);
    askDrafts.delete(a.id);
  } catch (err) {
    d.busy = false;
    d.msg = { text: `Not sent. ${plainError(err)}`, bad: true };
    say(d.msg.text);
  }
  await pollNow().catch(() => {});
  repaintAsks();
}

function repaintAsks() {
  if (S.drawer) renderDrawerParts();
}

// "Answer its questions in Pleni": a main Claude Code session, on this computer, with Pleni connected.
const ANSWER_FROM = /^claude:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const answeringNow = new Set(); // sessions whose switch is on its way to Pleni

function canAnswerHere(n) {
  return !watchOnlyOn() && !!n && !n.readOnly && canControl() && !(S.snap && S.snap.demo === true) && !!(S.snap && S.snap.actions && S.snap.actions.answers) && n.kind === 'session' && ANSWER_FROM.test(n.key);
}

function paintAnswering(n) {
  const box = $('#drawer-answer');
  if (!box) return;
  box.hidden = !canAnswerHere(n);
  if (box.hidden) return;
  if (!answeringNow.has(n.key)) $('#d-answer').checked = n.answering === true;
  const minutes = S.set && S.set.info ? getPath(S.set.info.settings, 'answers.waitMinutes', 10) : 10;
  setText($('#d-answer-help'), `When it asks you something, it waits here and under Needs you. A question waits only here. A plan or a "may I?" prompt also shows in its own window, so you can answer it in either place. After ${minutes} minutes, it asks in its own window again.`);
}

async function setAnswering(input) {
  const d = S.drawer;
  if (!d || answeringNow.has(d.key)) return;
  const { key } = d;
  const want = input.checked;
  answeringNow.add(key);
  setText($('#d-answer-msg'), '');
  try {
    await postJson('/api/answering', { key, on: want });
    keepPersonField(key, 'answer', want || undefined); // so saving Settings later keeps it
    if (S.drawer === d) setText($('#d-answer-msg'), want ? 'On. Its questions come to Pleni.' : 'Off. It asks in its own window.');
  } catch (err) {
    if (S.drawer === d) {
      input.checked = !want;
      setText($('#d-answer-msg'), `Not changed. ${plainError(err)}`);
    }
  } finally {
    answeringNow.delete(key);
  }
  await pollNow();
}

// Settings, Orchestrator: whether Pleni's hooks are in Claude Code's settings, and Connect / Disconnect.
async function loadHooks(force) {
  const st = S.set;
  if (!canControl() || !st || !st.info) return;
  const shown = S.view === 'settings' && (st.group === 'orchestrator' || !!st.find);
  if (!force && (!shown || st.hooksBusy || Date.now() - (st.hooksAt || 0) < DEVICES_REFRESH_MS)) return;
  st.hooksBusy = true;
  try {
    st.hooks = await getJson('/api/hooks');
    st.hooksError = '';
  } catch (err) {
    st.hooksError = plainError(err);
  } finally {
    st.hooksBusy = false;
    st.hooksAt = Date.now();
  }
  paintHooks();
}

function paintHooks() {
  setHtml($('#hooks-box'), hooksHtml());
}

function hooksHtml() {
  const st = S.set;
  if (!canControl()) return '<p class="note">Sign in first to connect Pleni to Claude Code.</p>';
  if (st.hooksError) return `<p class="note bad">Pleni could not check Claude Code's settings. ${esc(st.hooksError)}</p>`;
  const h = st.hooks;
  if (!h) return '<p class="note">Checking Claude Code\'s settings…</p>';
  if (h.demo) return '<p class="note">The demo has no Claude Code to connect.</p>';
  const msg = st.hooksMsg ? `<p class="roll-msg${st.hooksMsg.bad ? ' bad' : ''}">${esc(st.hooksMsg.text)}</p>` : '';
  let state;
  let button;
  if (!h.ok) {
    state = `<p class="note bad">${esc(h.error || 'Pleni could not read Claude Code\'s settings.')}</p>`;
    button = '';
  } else if (h.connected && h.on) {
    state = `<p class="note"><b>Connected.</b> Claude Code asks Pleni first, at port ${esc(h.port)}. Pleni holds questions only for the sessions you switch on, and for messages it sends.</p>`;
    button = '<button type="button" class="btn" data-hooks="off">Disconnect</button>';
  } else if (h.connected || h.stale) {
    state = `<p class="note"><b>Connect again.</b> Pleni's hooks in Claude Code's settings are from another time or another port, so its questions do not reach this Pleni.</p>`;
    button = '<button type="button" class="btn primary" data-hooks="on">Connect again</button> <button type="button" class="btn" data-hooks="off">Disconnect</button>';
  } else {
    state = '<p class="note"><b>Not connected.</b> Connect adds two hooks to Claude Code\'s settings file. Pleni keeps a copy of the file first, in its backups folder, and changes nothing else in it.</p>';
    button = '<button type="button" class="btn primary" data-hooks="on">Connect Pleni to Claude Code</button>';
  }
  const lines = h.lines ? `<details class="dask-lines"><summary>The lines Connect adds</summary><pre>${esc(h.lines)}</pre><p class="help">The secret is made by Pleni and kept next to its settings. It lets only this Pleni answer.</p></details>` : '';
  const file = h.file ? `<p class="help">Claude Code's settings file: <code>${esc(h.file)}</code></p>` : '';
  return `${state}${button ? `<div class="roll-btns">${button}</div>` : ''}${msg}${file}${lines}`;
}

async function setHooks(connect) {
  const st = S.set;
  if (!st || st.hooksChanging) return;
  st.hooksChanging = true;
  st.hooksMsg = { text: connect ? 'Connecting…' : 'Disconnecting…' };
  paintHooks();
  try {
    await postJson('/api/hooks', { connect });
    for (const s of [st.info && st.info.settings, st.draft]) if (s && s.actions) s.actions.answers = connect;
    st.hooksMsg = { text: connect ? 'Connected. New and running Claude Code sessions ask Pleni first, for the sessions you switch on.' : 'Disconnected. Pleni took its hooks out of Claude Code\'s settings.' };
  } catch (err) {
    st.hooksMsg = { text: `${connect ? 'Not connected' : 'Not disconnected'}. ${plainError(err)}`, bad: true };
  } finally {
    st.hooksChanging = false;
    say(st.hooksMsg.text);
  }
  await loadHooks(true);
  await pollNow().catch(() => {});
}

function tokensText(count) {
  if (count >= 1e6) return `${(count / 1e6).toFixed(count >= 1e7 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (count >= 1e3) return `${Math.round(count / 1e3)}k`;
  return String(count);
}

// How full the context (the model's memory of the conversation) is.
function memoryWords(m) {
  if (m.used === null || m.used === undefined) return '';
  if (!m.size) return `${tokensText(m.used)} tokens in use`;
  return `${tokensText(m.used)} of ${tokensText(m.size)} tokens (${m.percent}% full)`;
}

// How often the history was squeezed into a summary (compacted), and when last.
function squeezedHtml(m) {
  if (!m.squeezes) return m.squeezesAtLeast ? 'Not in the part Pleni read' : 'Never';
  const times = m.squeezes === 1 ? 'Once' : m.squeezes === 2 ? 'Twice' : `${m.squeezes} times`;
  const more = m.squeezesAtLeast ? ' or more' : '';
  return `${esc(times + more)}${isTime(m.squeezedAt) ? `, last ${agoHtml(m.squeezedAt)}` : ''}`;
}

// ---- Hide from the map ----

const HIDE_KEY = /^(claude|codex|grok|grokbot|antigravity):/;
const hiding = new Set(); // tiles whose Hide is on its way to Pleni

function hideHtml(n) {
  if (!n || !isSession(n) || !HIDE_KEY.test(n.key)) return '';
  return (
    `<div class="dhide"><button type="button" class="btn" data-hide="${esc(n.key)}" data-title="${esc(titleOf(n))}" aria-describedby="d-hide-help">Hide from the map</button>` +
    '<p class="help" id="d-hide-help">For an old or test session. Nothing is deleted. To show it again, go to Settings, then Team.</p></div>'
  );
}

// Hides a session (Role: Hide it). The side panel closes, since its tile is gone, and the notice at
// the bottom of the page offers Undo, which puts back the role it had before.
async function hideNode(key, title) {
  if (!key || hiding.has(key)) return;
  hiding.add(key);
  let before = null;
  try {
    const answer = await postJson('/api/hide', { key, hide: true });
    before = answer && typeof answer.role === 'string' ? answer.role : null;
  } catch (err) {
    hiding.delete(key);
    showMoved({ key, spot: 'note', bad: true, text: `Not hidden. ${plainError(err)}` });
    return;
  }
  keepPersonField(key, 'role', 'hidden'); // so saving Settings later keeps it
  hiding.delete(key);
  // A session window shows only this panel, so with the session hidden it has nothing left to show.
  if (S.drawer && S.drawer.key === key && popoutSession()) return closePopout();
  if (S.drawer && S.drawer.key === key) closeDrawer();
  await pollNow().catch(() => {});
  showMoved({ key, spot: 'note', text: `Hidden from the map: "${title}". To show it again later, go to Settings, then Team.`, undo: () => unhideNode(key, title, before) });
}

async function unhideNode(key, title, role) {
  try {
    await postJson('/api/hide', { key, hide: false, role });
  } catch (err) {
    showMoved({ key, spot: 'note', bad: true, text: `Not undone. ${plainError(err)}` });
    return;
  }
  keepPersonField(key, 'role', role || undefined);
  await pollNow().catch(() => {});
  showMoved({ key, spot: 'note', text: `"${title}" is on the map again.` });
}

function groupNowHtml(n) {
  const ix = S.index;
  const c = ix.counts.get(n.key) || { total: 0 };
  const kids = ix.kids.get(n.key) || [];
  const list = kids
    .map((k) => {
      const status = statusOf(k);
      const right = status ? stateHtml(status) : `<span class="quiet">${esc(countsPlain(ix.counts.get(k.key) || { total: 0 }))}</span>`;
      return `<li><button type="button" data-node="${esc(k.key)}">${markHtml(k, 'small')}<span class="t">${esc(titleOf(k))}</span>${right}</button></li>`;
    })
    .join('');
  const heading = n.kind === 'person' ? 'Under you' : isRelay(n) ? 'Under the relay' : n.kind === 'tool' ? `${esc(titleOf(n))} sessions` : 'In this project';
  return `${n.kind === 'person' ? asksHtml('you') : ''}<p class="dnow">${esc(cap(countsPlain(c)))}.</p>${hqNowHtml(n)}${n.kind === 'tool' ? toolNowHtml(n) : ''}<h3>${heading}</h3>${list ? `<ul class="kids">${list}</ul>` : '<p class="empty">Nothing listed right now.</p>'}`;
}

// In an HQ: which mailbox a relay runs, what a project's tile holds, and a mailbox Pleni cannot read.
function hqNowHtml(n) {
  const bad = (b) => (b.error ? `<p class="dnow src-bad">Pleni could not read the mailbox of ${esc(b.name)}. ${esc(b.error)}</p>` : '');
  if (isRelay(n)) {
    const b = boxOfKey(n.key);
    if (!b) return '';
    if (b.id === 'hq') return '<p class="dnow">This is the relay of HQ. It wakes the orchestrator when something new waits for it in HQ or in any of its projects.</p>';
    return `<p class="dnow">This relay runs the mailbox of the project <b>${esc(b.name)}</b>. It wakes that project's coordinator.</p>${bad(b)}`;
  }
  const boxes = boxesOfTile(n);
  if (!boxes.length) return '';
  const names = boxes.map((b) => `<b>${esc(b.name)}</b>`).join(', ');
  return `<p class="dnow">A project of HQ: ${names}. Its relay, coordinator and workers hang under this tile, under the orchestrator.</p>${boxes.map(bad).join('')}`;
}

// An AI tool's tile: what hangs under it, and where to see its token use or change where Pleni looks.
// A tool whose tokens Pleni cannot count gets the command that shows its limits instead.
function toolNowHtml(n) {
  const name = esc(titleOf(n));
  const cmd = USAGE_COMMANDS[n.platform];
  const usage = USAGE_UNCOUNTED.has(n.platform)
    ? `Pleni cannot count the tokens of ${name}.${cmd ? ` In ${name}, type ${esc(cmd)} to see how much of each model's limit is left.` : ''}`
    : '<button type="button" class="btn" data-usage>See token use</button>';
  return (
    `<p class="dnow">${name} sessions that don't report to another tile hang under this tile. The AI tools button above the map hides these tiles again.</p>` +
    `<p class="dnow">${usage} <a href="#/settings/sources">Change where Pleni looks for ${name}</a></p>`
  );
}

function detailsHtml(n) {
  const rows = [];
  const add = (k, v) => {
    if (v != null && v !== '') rows.push(`<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`);
  };
  add('Kind', esc(KIND_WORDS[n.kind] || cap(n.kind)));
  add('Where', esc(PLATFORM_WORDS[n.platform] || ''));
  add('Account', esc(n.accountLabel || ''));
  add('Opened from', esc(ENTRY_WORDS[n.entrypoint] || n.entrypoint || ''));
  if (isSession(n)) {
    const from = spawnerInfo(n);
    if (from && n.spawnedBy) {
      const live = S.index && S.index.byKey.has(n.spawnedBy);
      add(
        'Started by',
        live
          ? `<button type="button" class="name" data-node="${esc(n.spawnedBy)}">${esc(from.name)}</button>`
          : `${esc(from.name)} <span class="quiet">(not on the map right now)</span>`,
      );
    } else if (from && from.unknown) {
      add('Started by', '<span class="quiet">Unknown session</span>');
    } else if (from) {
      add('Started by', esc(cap(from.name)));
    }
  }
  add('Rank', esc(n.rank || ''));
  add('Role', esc(cap(n.role || '')));
  add('Project', esc(n.project ? projectLabel(n.project) : ''));
  // A relay in an HQ names the mailbox it runs.
  if (isRelay(n)) add('Project', esc((boxOfKey(n.key) || { name: '' }).name));
  if (isSession(n) && typeof n.github === 'string' && GITHUB_PATH.test(n.github)) {
    add('GitHub', `<span class="gh-links">${githubLink(n.github, '', n.github)}${branchLinks(n.github, n.subtitle)}</span>`);
  }
  if (isSession(n)) {
    add('Model', esc([n.modelLabel || prettyModel(n.model), n.model && n.modelLabel !== n.model ? `(${n.model})` : ''].filter(Boolean).join(' ')));
    add('Effort', esc(EFFORT_WORDS[n.effort] || n.effort || ''));
    add('Worker type', esc(n.workerType || ''));
    if (n.chosen) add('Who chose them', esc(chosenWords(n.chosen)));
    add('Tier', esc(n.tier === 'senior' ? 'Senior' : n.tier === 'junior' ? 'Junior' : ''));
    if (n.memory) {
      add('Memory', esc(memoryWords(n.memory)));
      add('Squeezed', squeezedHtml(n.memory));
    }
    if (n.tokens) add('Tokens used', esc(sessionTokensFull(n.tokens)));
    if (n.billing === 'api' && typeof n.costUsd === 'number' && n.costUsd >= 0) {
      add('API cost', esc(n.costUsd > 0 ? formatUsd(n.costUsd) : '$0.00'));
    }
    add('Started', isTime(n.startedAt) ? timeHtml(n.startedAt, stamp(n.startedAt)) : '');
    add('Last active', isTime(n.lastAt) ? `${timeHtml(n.lastAt, stamp(n.lastAt))} (${agoHtml(n.lastAt)})` : '');
    add('Archived', n.archived ? 'Yes' : '');
  }
  add('Key', `<span class="mono">${esc(n.key)}</span>`);
  const from = isRelay(n) || isWorkerKey(n.key)
    ? 'Read from the mailbox folder on this computer. Pleni never changes it.'
    : n.readOnly
      ? 'Read from an extra Claude Code folder on this computer (read-only). Pleni never opens or changes files there.'
      : 'Read from the session files on this computer. Pleni never changes them.';
  const defaults = n.chosen && !(n.chosen.model && n.chosen.effort)
    ? "<p class=\"note\">Defaults: a worker gets its type's model, else the worker model in Settings &gt; Models, else the model of the session that started it. It gets its type's effort, else the effort of that session.</p>"
    : '';
  return `<table class="facts-t"><tbody>${rows.join('')}</tbody></table>${defaults}<p class="note">${from}</p>`;
}

function handoffsHtml(key) {
  const ix = S.index;
  if (!ix) return '';
  const lines = [];
  const line = (at, dirCls, words, other, text, now) =>
    lines.push({
      at: at || 0,
      html: `<div class="hand"><div class="meta"><span class="${dirCls}">${esc(words)}</span> ${nameHtml(other)}${at ? `, ${timeHtml(at, stamp(at))}` : ''}${now ? ' (moving now)' : ''}</div>${text ? `<div class="tx">${esc(text)}</div>` : ''}</div>`,
    });
  for (const e of ix.edges) {
    if (e.kind === 'contains' || (e.from !== key && e.to !== key)) continue;
    const down = toTime(e.lastDown);
    const up = toTime(e.lastUp);
    const dNow = e.active === 'down' || e.active === 'both';
    const uNow = e.active === 'up' || e.active === 'both';
    if (e.from === key) {
      if (down) line(down, 'd-down', 'Handed work to', e.to, e.downLabel, dNow);
      if (up) line(up, 'd-up', 'Got a report from', e.to, e.upLabel, uNow);
    } else {
      if (down) line(down, 'd-down', 'Got work from', e.from, e.downLabel, dNow);
      if (up) line(up, 'd-up', 'Reported back to', e.from, e.upLabel, uNow);
    }
  }
  lines.sort((a, b) => b.at - a.at);
  const events = feedEvents().filter((ev) => ev.from === key || ev.to === key).slice(0, 50);
  const out = [];
  out.push('<h3>Lines to other sessions</h3>');
  out.push(lines.length ? lines.map((l) => l.html).join('') : '<p class="empty">No hand-offs with other sessions yet.</p>');
  if (events.length) out.push(`<h3>Recent hand-offs</h3><ol class="feed">${events.map(eventHtml).join('')}</ol>`);
  return out.join('');
}

async function fetchDrawerEvents() {
  const d = S.drawer;
  if (!d || d.busy) return;
  const n = S.index && S.index.byKey.get(d.key);
  if ((n && !isSession(n)) || isWorkerKey(d.key)) return;
  d.busy = true;
  try {
    // No cursor on the first call: the server then sends the most recent events.
    const since = d.next === null ? '' : `&since=${encodeURIComponent(d.next)}`;
    const body = await getJson(`/api/session?key=${encodeURIComponent(d.key)}${since}`);
    if (S.drawer !== d) return;
    const list = Array.isArray(body && body.events) ? body.events.filter((e) => e && typeof e === 'object') : [];
    const next = body && Number.isSafeInteger(body.next) && body.next >= 0 ? body.next : d.next;
    const restarted = (body && body.reset) || (d.next !== null && next !== null && next < d.next);
    d.events = restarted ? list : d.events.concat(list);
    d.events = d.events.slice(-200);
    d.next = next;
    d.loaded = true;
    d.error = null;
  } catch (err) {
    if (S.drawer === d) d.error = plainError(err);
  } finally {
    d.busy = false;
    if (S.drawer === d) {
      if (pressing()) press.waiting = true;
      else renderDrawerParts();
    }
  }
}

document.addEventListener('keydown', (ev) => {
  if (!S.drawer || $('dialog[open]')) return;
  if (ev.key === 'Escape') {
    // A session's own window is that panel; Esc leaves it open. An open menu closes first.
    if (popoutSession() || ev.defaultPrevented || $('details.menu[open]')) return;
    ev.preventDefault();
    closeDrawer();
    return;
  }
  const tab = ev.target.closest && ev.target.closest('[role="tab"]');
  if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(ev.key)) {
    const tabs = $$('[role="tab"]:not([hidden])', tab.parentElement);
    let i = tabs.indexOf(tab);
    if (ev.key === 'ArrowRight') i = (i + 1) % tabs.length;
    else if (ev.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length;
    else if (ev.key === 'Home') i = 0;
    else i = tabs.length - 1;
    ev.preventDefault();
    selectTab(tabs[i].dataset.tab, true);
    return;
  }
  if (ev.key !== 'Tab' || docked()) return;
  // Keep focus inside the open drawer.
  const drawer = $('#drawer');
  const items = focusables(drawer);
  if (!items.length) {
    ev.preventDefault();
    drawer.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (ev.shiftKey && (active === first || !drawer.contains(active))) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && (active === last || !drawer.contains(active))) {
    ev.preventDefault();
    first.focus();
  }
});

document.addEventListener('focusin', (ev) => {
  if (S.drawer && !docked() && !$('dialog[open]') && !$('#layer').contains(ev.target)) {
    const close = $('#drawer [data-close]');
    if (close) close.focus();
  }
});

// Keyboard focus must never hide under the sticky app bar or the sticky Save row (WCAG 2.4.11).
// The browser scrolls a focused control into view only when it is off screen, not when a sticky
// bar covers it, so this scrolls the control clear of both bars: once right away, and once more
// after the browser's own focus scrolling has run.
const FOCUS_GAP = 8;

function keepFocusClear(el) {
  if (document.activeElement !== el || !el.matches(':focus-visible')) return;
  if ($('#layer').contains(el) || el.closest('.appbar, .btnrow')) return;
  const box = el.getBoundingClientRect();
  if (!box.height) return;
  const bar = $('.appbar');
  const top = bar ? bar.getBoundingClientRect().bottom + FOCUS_GAP : 0;
  const row = el.closest('#view-settings') ? $('#view-settings .btnrow') : null;
  const bottom = row ? row.getBoundingClientRect().top - FOCUS_GAP : innerHeight;
  if (box.top < top) scrollBy(0, box.top - top);
  else if (box.bottom > bottom) scrollBy(0, Math.min(box.bottom - bottom, box.top - top));
}

document.addEventListener('focusin', (ev) => {
  const el = ev.target;
  if (!(el instanceof Element)) return;
  keepFocusClear(el);
  setTimeout(() => keepFocusClear(el), 0);
});

// The app bar's height, for scroll-padding in styles.css (links to parts of the page use it too).
function measureAppBar() {
  const bar = $('.appbar');
  if (bar) document.documentElement.style.setProperty('--pl-appbar-h', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
}
if ('ResizeObserver' in window) new ResizeObserver(measureAppBar).observe($('.appbar'));
measureAppBar();

$('#scrim').addEventListener('click', closeDrawer);

// ---------------------------------------------------------------------------------------------
// who reports to whom: the Reports to menu, moves on the map, and Undo
// ---------------------------------------------------------------------------------------------

// msg: { key, text, bad, undo, spot, where }. `undo` is the function that takes the change back,
// `spot` is 'note' for a dismissed notice (else the message goes under the Reports to menu), and
// `where` is 'drawer' or 'toast'.
const moved = { msg: null, timer: 0 };
let placing = 0; // moves on their way to Pleni
let moveQueue = Promise.resolve();
let keyedAt = 0;

// Sends a change to Pleni with the header and type that every change needs.
async function postJson(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Pleni': 'settings' },
    body: JSON.stringify(data),
  });
  const body = await readJson(res);
  if (!res.ok) throw answerError(res, body);
  return body;
}

// Asks Pleni to put a tile under a new boss: a tile's key, 'you', or null for Automatic.
function postPlacement(key, reportsTo) {
  return postJson('/api/placement', { key, reportsTo });
}

// Moves run one at a time, in the order they were made, each after the map has caught up with the
// one before. `how` is 'menu', 'drag' or 'undo'.
function moveNode(key, reportsTo, how) {
  placing++;
  moveQueue = moveQueue
    .then(() => doMove(key, reportsTo, how))
    .catch(() => {})
    .finally(() => {
      placing--;
    });
  return moveQueue;
}

async function doMove(key, reportsTo, how) {
  const before = S.index && S.index.byKey.get(key);
  if (how === 'menu' && before && currentChoice(before) === (reportsTo || '')) return;
  const name = before ? titleOf(before) : keyName(key);
  // Undo puts back the person's own earlier choice, or Automatic when there was none.
  const back = currentChoice(before) || null;
  const undo = how === 'undo' ? null : () => moveNode(key, back, 'undo');
  try {
    await postPlacement(key, reportsTo);
  } catch (err) {
    const select = $('#d-boss');
    if (select && S.drawer && S.drawer.key === key && !S.drawer.pick) select.value = currentChoice(S.index && S.index.byKey.get(key));
    showMoved({ key, bad: true, text: `Not moved. ${plainError(err)}` });
    return;
  }
  keepPlacement(key, reportsTo);
  await pollNow().catch(() => {});
  const after = S.index && S.index.byKey.get(key);
  const boss = after ? after.parent : reportsTo;
  const text = boss ? `Moved ${name} ${how === 'undo' ? 'back ' : ''}under ${bossName(boss)}.` : `Moved ${name}.`;
  showMoved({ key, text, undo });
}

// While Settings is open it keeps its own copy of the settings. The move goes into that copy too,
// so saving Settings later does not put the old boss back.
function keepPlacement(key, reportsTo) {
  keepPersonField(key, 'reportsTo', reportsTo || undefined);
}

// Puts one field of a tile's entry (people[key]) into Settings' copy; undefined removes it.
function keepPersonField(key, field, value) {
  const st = S.set;
  if (!st || !st.info) return;
  for (const s of [st.info.settings, st.draft]) {
    if (!s || typeof s !== 'object') continue;
    const people = s.people && typeof s.people === 'object' ? s.people : {};
    const entry = { ...(own(people, key) || {}) };
    if (value !== undefined) entry[field] = value;
    else delete entry[field];
    putEntry(people, key, Object.keys(entry).length ? entry : null);
    s.people = people;
  }
}

// A pick in the Reports to menu. One made with the mouse moves the tile at once. The arrow keys
// change a closed menu one step at a time, so a pick made with keys waits a moment, or for Enter.
function pickBoss(value, wait) {
  const d = S.drawer;
  if (!d) return;
  if (d.pick) clearTimeout(d.pick.timer);
  d.pick = { key: d.key, value, timer: wait ? setTimeout(sendPick, wait) : 0 };
  if (!wait) sendPick();
}

function sendPick() {
  const d = S.drawer;
  const pick = d && d.pick;
  if (!pick) return;
  clearTimeout(pick.timer);
  d.pick = null;
  moveNode(pick.key, pick.value || null, 'menu');
}

// Before a drawer closes or shows another tile: a pick still waiting is sent, and a message with
// Undo moves to the page, so it can still be used.
function leaveDrawer() {
  sendPick();
  const m = moved.msg;
  if (!m || m.where !== 'drawer') return;
  if (m.undo) m.where = 'toast';
  else clearMoved();
}

// Shows what a move or a dismissal did: in the side panel when it was made there (under the menu,
// or under the tabs for a dismissal), else in a small notice at the bottom of the page that the
// polite live region reads out. It goes after a few seconds, but not while the pointer is on it or
// its Undo button has focus. An error in the side panel stays until the next change.
function showMoved(msg) {
  clearTimeout(moved.timer);
  const d = S.drawer;
  const box = $(msg.spot === 'note' ? '#d-note' : '#drawer-place');
  // The menu's message counts only while the Manage tab is open.
  const here = !!d && d.key === msg.key && !!box && box.getClientRects().length > 0;
  moved.msg = { ...msg, where: here ? 'drawer' : 'toast' };
  paintMoved();
  if (!here) say(msg.text);
  // A bad move stays until the next one; a message with `fadeMs` goes away even when it is bad.
  if (!(here && msg.bad) || msg.fadeMs) moved.timer = setTimeout(fadeMoved, msg.fadeMs || MOVED_MS);
}

function fadeMoved() {
  const active = document.activeElement;
  if ((active && active.matches('[data-undo]')) || $('#toast').matches(':hover') || $('.dplace-done:hover')) {
    moved.timer = setTimeout(fadeMoved, 2000);
    return;
  }
  clearMoved();
}

function clearMoved() {
  clearTimeout(moved.timer);
  moved.msg = null;
  paintMoved();
}

function paintMoved() {
  const m = moved.msg;
  const d = S.drawer;
  const inDrawer = !!m && m.where === 'drawer' && !!d && d.key === m.key;
  const inToast = !!m && m.where === 'toast';
  const atNote = inDrawer && m.spot === 'note';
  const atPlace = inDrawer && !atNote;
  const select = $('#d-boss');
  const text = $('#d-boss-msg');
  if (select && text) {
    setText(text, atPlace ? m.text : '');
    text.classList.toggle('field-error', atPlace && !!m.bad);
    if (atPlace && m.bad) select.setAttribute('aria-invalid', 'true');
    else select.removeAttribute('aria-invalid');
    hideUndo($('#d-boss-undo'), !(atPlace && m.undo), select);
  }
  const note = $('#d-note-msg');
  if (note) {
    setText(note, atNote ? m.text : '');
    note.classList.toggle('field-error', atNote && !!m.bad);
    hideUndo($('#d-note-undo'), !(atNote && m.undo), $('#drawer [role="tab"][aria-selected="true"]'));
  }
  const toast = $('#toast');
  hideUndo($('[data-undo]', toast), !(inToast && m.undo), S.view === 'map' ? $('#map-canvas') : $('#main'));
  toast.hidden = !inToast;
  toast.classList.toggle('bad', inToast && !!m.bad);
  setText($('.toast-text', toast), inToast ? m.text : '');
}

// Hides an Undo button. If it had focus, focus goes to `next` instead of being lost.
function hideUndo(btn, hide, next) {
  if (!btn) return;
  if (hide && document.activeElement === btn && next) next.focus({ preventScroll: true });
  btn.hidden = hide;
}

function undoMove() {
  const m = moved.msg;
  if (!m || !m.undo) return;
  const undo = m.undo;
  m.undo = null; // one Undo for each change
  paintMoved();
  undo();
}

// The polite live region that says the counts also says what a move or a dismissal did. It is
// emptied first, so the same words twice in a row are still read out.
function say(text) {
  const live = $('#live-summary');
  live.textContent = '';
  setTimeout(() => {
    live.textContent = text;
  }, 60);
}

function toast(text, bad = false) {
  showMoved({ key: null, text, bad });
}

// The notice for moves made on the map and for dismissed notices. index.html has no place for it,
// so it is made here.
(function makeToast() {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.id = 'toast';
  toast.hidden = true;
  toast.innerHTML = '<span class="toast-text" id="toast-text"></span><button type="button" class="btn" data-undo aria-describedby="toast-text" hidden>Undo</button>';
  document.body.append(toast);
})();

const drawerBox = $('#drawer');
drawerBox.addEventListener('keydown', (ev) => {
  if (ev.target.id === 'd-chat-text' && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    sendChat();
    return;
  }
  if (ev.target.id === 'd-new-name' && ev.key === 'Enter') {
    ev.preventDefault();
    newStart();
    return;
  }
  if (ev.target.id !== 'd-boss') return;
  // Enter sends a pick made with the arrow keys at once.
  if (ev.key === 'Enter') {
    keyedAt = 0;
    sendPick();
  } else {
    keyedAt = Date.now();
  }
});
drawerBox.addEventListener('input', (ev) => {
  const ds = ev.target.dataset || {};
  const askId = ds.askOther || ds.askFeedback || ds.askReason;
  if (askId) {
    const a = (S.snap && Array.isArray(S.snap.asks) ? S.snap.asks : []).find((x) => x && x.id === askId);
    if (!a) return;
    const d = askDraft(a);
    if (ds.askOther) {
      const i = Number(ds.q);
      d.other[i] = ev.target.value;
      // Typing your own answer picks "Other".
      const q = (a.questions || [])[i];
      if (ev.target.value.trim() && q) {
        d.picks[i] = q.multiSelect ? [...new Set([...(d.picks[i] || []), OTHER])] : [OTHER];
        const box = $(`#ask-${CSS.escape(a.id)}-q${i}-oother`);
        if (box) box.checked = true;
      }
    } else if (ds.askFeedback) d.feedback = ev.target.value;
    else d.reason = ev.target.value;
    d.msg = null;
    return;
  }
  if (ev.target.id === 'd-chat-text' && S.drawer) {
    const d = S.drawer;
    const s = d.send;
    s.text = ev.target.value;
    if (s.text) drafts.set(d.key, s.text);
    else drafts.delete(d.key);
    s.id = null; // a changed message is a new message
    if (!s.busy) {
      s.msg = null;
      s.result = null;
    }
    paintChat(S.index && S.index.byKey.get(d.key), d);
    return;
  }
  const a = S.drawer && S.drawer.newAgent;
  if (!a || ev.target.id !== 'd-new-name') return;
  a.name = ev.target.value;
  if (a.bad) {
    a.bad = false;
    ev.target.removeAttribute('aria-invalid');
  }
});
drawerBox.addEventListener('change', (ev) => {
  const pick = ev.target.dataset && ev.target.dataset.askPick;
  if (pick) {
    const a = (S.snap && Array.isArray(S.snap.asks) ? S.snap.asks : []).find((x) => x && x.id === pick);
    if (!a) return;
    const d = askDraft(a);
    const i = Number(ev.target.dataset.q);
    const now = d.picks[i] || [];
    if (ev.target.type === 'radio') d.picks[i] = [ev.target.value];
    else d.picks[i] = ev.target.checked ? [...new Set([...now, ev.target.value])] : now.filter((v) => v !== ev.target.value);
    d.msg = null;
    return;
  }
  if (ev.target.id === 'd-answer') return void setAnswering(ev.target);
  if (ev.target.name === 'd-new-tool' && S.drawer && S.drawer.newAgent) {
    S.drawer.newAgent.tool = ev.target.value;
    return void renderDrawerParts();
  }
  if (ev.target.id === 'd-watch') return void setWatch(ev.target);
  if (ev.target.id !== 'd-boss') return;
  releasePress(0);
  pickBoss(ev.target.value, Date.now() - keyedAt < 300 ? PICK_WAIT_MS : 0);
});
drawerBox.addEventListener('focusout', (ev) => {
  if (ev.target.id === 'd-boss') sendPick();
});

// ---------------------------------------------------------------------------------------------
// dismissing a notice, and Undo
// ---------------------------------------------------------------------------------------------

const dismissing = new Set(); // notice ids on their way to Pleni

// Hides a notice (or a session's "Needs you") until something new happens. When the button goes
// away with it, focus moves to the next notice's ×, else to the view's heading; in the side panel
// it moves to Undo.
async function dismissNotice(btn) {
  const id = btn.dataset.dismiss;
  if (!id || dismissing.has(id)) return;
  const key = id.slice(0, id.lastIndexOf('|'));
  const at = Number(btn.dataset.at);
  const box = btn.closest('.attention, .live-needs');
  const all = box ? $$('[data-dismiss]', box) : [];
  const place = all.indexOf(btn);
  const after = all.slice(place + 1).map((b) => b.dataset.dismiss);
  dismissing.add(id);
  try {
    await postJson('/api/dismiss', { id, at: Number.isFinite(at) ? at : 0 });
  } catch (err) {
    dismissing.delete(id);
    showMoved({ key, spot: 'note', bad: true, text: `Not dismissed. ${plainError(err)}` });
    return;
  }
  await pollNow().catch(() => {});
  dismissing.delete(id);
  showMoved({ key, spot: 'note', text: DISMISSED_TEXT, undo: () => undismiss(key, id) });
  const active = document.activeElement;
  if (active && active !== document.body) return;
  let next = null;
  if (box) {
    const shown = $$('[data-dismiss]', box);
    next = after.map((x) => shown.find((b) => b.dataset.dismiss === x)).find(Boolean) || shown[Math.max(0, place)] || $('h1', box.closest('.view'));
  } else if (S.drawer) {
    next = [$('#d-note-undo'), $('#dpanel-now'), $('#drawer [data-close]')].find((el) => el && !el.hidden);
  }
  if (next) next.focus();
}

// Undo for a dismissal: the notice shows again.
async function undismiss(key, id) {
  try {
    await postJson('/api/dismiss', { id, at: null });
  } catch (err) {
    showMoved({ key, spot: 'note', bad: true, text: `Not undone. ${plainError(err)}` });
    return;
  }
  await pollNow().catch(() => {});
  showMoved({ key, spot: 'note', text: 'Undone. It shows again.' });
}

// ---------------------------------------------------------------------------------------------
// Open in PowerShell
// ---------------------------------------------------------------------------------------------

const opening = new Set(); // sessions whose window Pleni is opening right now
const OPEN_ERROR_MS = 20000; // how long "Not opened" stays: long enough to read, short enough not to look stuck

// Asks Pleni to open the session in a new PowerShell window. The answer shows under the tabs of the
// side panel (or in the notice at the bottom when the panel was closed).
async function openInWindow(btn) {
  const key = btn.dataset.open;
  const here = S.drawer ? S.drawer.key : key;
  const title = btn.dataset.title || keyName(key);
  if (!key || opening.has(key)) return;
  opening.add(key);
  showMoved({ key: here, spot: 'note', text: 'Opening a PowerShell window…' });
  try {
    await postJson('/api/open', { key });
    showMoved({ key: here, spot: 'note', text: `A PowerShell window is opening for "${title}". Look for it on your taskbar.` });
  } catch (err) {
    // It fades, so the button does not look stuck once the reason has passed.
    showMoved({ key: here, spot: 'note', bad: true, fadeMs: OPEN_ERROR_MS, text: `Not opened. ${plainError(err)}` });
  } finally {
    opening.delete(key);
  }
}

// ---------------------------------------------------------------------------------------------
// the next one that needs you, the Find box, and the keyboard
// ---------------------------------------------------------------------------------------------

// Opens a session's panel, and on the map brings its tile into view.
function goTo(key) {
  openDrawer(key);
  if (S.view === 'map') showTile(key);
}

// Each click on the count in the app bar, or each press of N, goes to the next notice: first the
// sessions', from the newest on, then the tasks', which are on a page of their own. Then it starts over.
let lastNeed = null;
function nextNeeds() {
  const all = attentionItems();
  const list = all.filter((a) => S.index.byKey.has(a.key));
  if (!watchOnlyOn()) list.push(...all.filter((a) => String(a.key).startsWith('task:')));
  if (!list.length) {
    if (!attentionItems().length) return say('Nobody is waiting for you.');
    // Only notices about tasks are left, and Watch only hides the Tasks page: the updates panel has them.
    if (S.view !== 'map') location.hash = '#/';
    return toggleMapStream(true);
  }
  const a = list[(list.findIndex((x) => x.id === lastNeed) + 1) % list.length];
  lastNeed = a.id;
  if (S.index.byKey.has(a.key)) {
    if (S.view === 'tasks') location.hash = '#/'; // back from a task's notice
    return void setTimeout(goTo, S.view === 'tasks' ? 60 : 0, a.key);
  }
  if (S.drawer) closeDrawer();
  if (S.popout) openInMain('#/tasks');
  else location.hash = '#/tasks';
}

// ---- the Find box ----
// Every session is here, the quiet ones too, with the pages and the things a person can do.

const FIND_FIRST = 6; // how many working sessions show before anything is typed
const FIND = { shown: [], at: 0 };

function sessionItem(n) {
  const status = statusOf(n);
  const repo = sessionRepoInfo(n);
  const from = spawnerInfo(n);
  const session = isSession(n);
  return {
    id: `node:${n.key}`,
    n,
    title: titleOf(n),
    extra: [rankLine(n), PLATFORM_WORDS[n.platform], repo && repo.full, n.subtitle, modelText(n), from && from.name, STATUS_WORDS[status]],
    boost: n.needs ? 3 : status === 'working' ? 2 : 0,
    sub: session ? [repo ? repo.short : '', from ? from.compactText : ''].filter(Boolean).join(', ') : KIND_WORDS[n.kind] || cap(n.kind),
    run: () => goTo(n.key),
  };
}

function pageItems() {
  const go = (hash) => () => (S.popout ? openInMain(hash) : void (location.hash = hash));
  const shown = (id) => !$(`#nav-${id}`).hidden;
  const pages = [['Map', '#/'], ['List', '#/list'], ['Projects', '#/projects'], ['Activity', '#/activity']];
  if (shown('tasks')) pages.push(['Tasks', '#/tasks']);
  if (shown('pulls')) pages.push(['Pull requests', '#/pulls']);
  pages.push(['Settings', '#/settings']);
  const out = pages.map(([title, hash]) => ({ id: `page:${hash}`, title, extra: ['page'], sub: 'Page', run: go(hash) }));
  for (const [id, name] of SETTINGS_GROUPS) out.push({ id: `set:${id}`, title: `Settings: ${name}`, extra: ['page'], sub: 'Page', more: true, run: go(`#/settings/${id}`) });
  return out;
}

function actionItems() {
  const out = [];
  const add = (title, extra, run, key = '') => out.push({ id: `do:${title}`, title, extra: [extra], sub: 'Action', key, run });
  const onMap = (run) => () => {
    if (S.view !== 'map') location.hash = '#/';
    // The page is drawn after its address changes, so the map is there by then.
    setTimeout(run, S.view === 'map' ? 0 : 60);
  };
  if (attentionItems().length) add('Go to the next one that needs you', 'waiting question error', nextNeeds, 'N');
  if (S.mapMode === 'all') add('Show only who is working on the map', 'hide quiet', onMap(() => setMapMode('working')));
  else add('Show everyone on the map', 'all quiet sessions', onMap(() => setMapMode('all')));
  add(`${liveOpen() ? 'Close' : 'Open'} the updates beside the map`, 'live stream hand-offs needs you', onMap(() => toggleMapStream()), 'U');
  add('Show the map full screen', 'whole monitor fill window', onMap(() => mapFull() || toggleFull()), 'F');
  const compact = mapDensityNow() === 'compact';
  add(`Use ${compact ? 'detailed' : 'compact'} tiles`, 'size density smaller bigger', onMap(() => setMapDensity(compact ? 'detailed' : 'compact')));
  const columns = S.mapLayout === 'columns';
  if (!boardNarrow()) add(`Show the map as ${columns ? 'a tree' : 'columns'}`, 'layout view arrange', onMap(() => setMapLayout(columns ? 'tree' : 'columns')));
  add('Reset the map', 'regular view default layout tree detailed fit whole', onMap(resetMap));
  if (!S.popout) add('Open the map in a window of its own', 'pop out popout', () => popOut('map'));
  add('Token use and plan limits', 'usage cost', () => openUsage(null));
  const light = (storedTheme() || (lightQuery.matches ? 'light' : 'dark')) === 'light';
  add(`Use the ${light ? 'dark' : 'light'} theme`, 'color mode', toggleTheme);
  if (canDispatchTask()) add('Dispatch a task', 'new give out work', () => openDispatch(null, ''));
  add('Keyboard shortcuts', 'keys help', () => openKeys(), '?');
  return out;
}

// [{ name, items }]: before anything is typed, who needs you and who is working, then the pages and
// actions. After that, one list with the best match first.
function findGroups(query) {
  const nodes = S.index ? S.index.nodes.filter((n) => n.kind !== 'person') : [];
  if (query.trim()) {
    const all = [...nodes.map(sessionItem), ...pageItems(), ...actionItems()];
    return [{ name: '', items: rank(query, all) }];
  }
  const newest = (a, b) => (b.lastAt || 0) - (a.lastAt || 0);
  const needs = nodes.filter((n) => n.needs).sort(newest).slice(0, FIND_FIRST);
  const working = nodes.filter((n) => isSession(n) && !n.needs && n.status === 'working').sort(newest).slice(0, FIND_FIRST);
  return [
    { name: 'Needs you', items: needs.map(sessionItem) },
    { name: 'Working', items: working.map(sessionItem) },
    { name: 'Pages', items: pageItems().filter((p) => !p.more) },
    { name: 'Actions', items: actionItems() },
  ].filter((g) => g.items.length);
}

function findRowHtml(item, i, query) {
  const title = pieces(item.title, query).map((p) => (p.hit ? `<mark>${esc(p.text)}</mark>` : esc(p.text))).join('');
  const status = item.n ? statusOf(item.n) : '';
  const side = item.key
    ? `<kbd>${esc(item.key)}</kbd>`
    : status ? `<span class="fo-side st-${status}"><span class="state">${esc(STATUS_WORDS[status])}</span></span>` : '';
  return (
    `<div class="fo" role="option" id="fo-${i}" data-find-at="${i}" aria-selected="${i === FIND.at}">` +
    `${item.n ? markHtml(item.n, 'small') : `<span class="fo-dot" aria-hidden="true"></span>`}` +
    `<span class="fo-main"><span class="fo-title">${title}</span>${item.sub && (item.n || query.trim()) ? `<span class="fo-sub">${esc(item.sub)}</span>` : ''}</span>${side}</div>`
  );
}

function paintFind() {
  const query = $('#find-text').value;
  const groups = findGroups(query);
  FIND.shown = groups.flatMap((g) => g.items);
  FIND.at = Math.max(0, Math.min(FIND.at, FIND.shown.length - 1));
  let i = 0;
  const html = groups.map((g) => {
    const rows = g.items.map((item) => findRowHtml(item, i++, query)).join('');
    return g.name ? `<div role="group" aria-label="${esc(g.name)}"><div class="fo-group" aria-hidden="true">${esc(g.name)}</div>${rows}</div>` : rows;
  });
  setHtml($('#find-list'), html.join('') || `<p class="fo-none">Nothing matches "${esc(query.trim())}". Try a project, a model, or who started it.</p>`);
  const count = FIND.shown.length;
  setText($('#find-foot'), query.trim() ? (count ? plural(count, 'match', 'matches') : 'No matches') : '');
  markFind();
}

function markFind() {
  for (const el of $$('#find-list .fo')) el.setAttribute('aria-selected', String(Number(el.dataset.findAt) === FIND.at));
  const now = $(`#fo-${FIND.at}`);
  const box = $('#find-text');
  if (now) box.setAttribute('aria-activedescendant', now.id);
  else box.removeAttribute('aria-activedescendant');
  return now;
}

function stepFind(by) {
  const count = FIND.shown.length;
  if (!count) return;
  FIND.at = (FIND.at + by + count) % count;
  const now = markFind();
  // The first row of a group brings its heading along.
  if (now) (now.previousElementSibling && !now.previousElementSibling.classList.contains('fo') ? now.previousElementSibling : now).scrollIntoView({ block: 'nearest' });
  if (now) now.scrollIntoView({ block: 'nearest' });
}

function openFind() {
  if ($('dialog[open]') || !S.snap) return;
  hidePeek();
  FIND.at = 0;
  $('#find-text').value = '';
  $('#find').showModal();
  paintFind();
  $('#find-list').scrollTop = 0;
}

function runFind(i) {
  const item = FIND.shown[i];
  if (!item) return;
  $('#find').close();
  item.run();
}

$('#find-text').addEventListener('input', () => {
  FIND.at = 0;
  paintFind();
  $('#find-list').scrollTop = 0;
});

$('#find').addEventListener('keydown', (ev) => {
  if (ev.isComposing) return;
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') stepFind(ev.key === 'ArrowDown' ? 1 : -1);
  else if (ev.key === 'Enter') runFind(FIND.at);
  else return;
  ev.preventDefault();
});

// The mouse marks the row it moves over; a list that scrolls under a still mouse changes nothing.
$('#find-list').addEventListener('pointermove', (ev) => {
  const row = ev.target.closest('.fo');
  if (!row || Number(row.dataset.findAt) === FIND.at) return;
  FIND.at = Number(row.dataset.findAt);
  markFind();
});

$('#find').addEventListener('click', (ev) => {
  const row = ev.target.closest('.fo');
  if (row) runFind(Number(row.dataset.findAt));
  else if (ev.target === ev.currentTarget) $('#find').close();
});

// ---- the shortcut list ----

// Single letters can be turned off, for people who talk to their computer or press keys by accident
// (WCAG 2.1.4). Ctrl+K stays on.
const singleKeys = () => readStore('pleni.keys') !== 'off';
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || '');
const MOD = MAC ? '⌘' : 'Ctrl';

function keysHtml() {
  const row = ([keys, what]) => `<div><dt>${keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(' ')}</dt><dd>${esc(what)}</dd></div>`;
  const part = (name, rows) => `<section><h3>${name}</h3><dl>${rows.map(row).join('')}</dl></section>`;
  const on = singleKeys();
  const mouse = [
    [['Wheel'], 'Move a map that is bigger than its space'],
    [[MOD, 'Wheel'], 'Zoom in and out'],
    [['Drag'], 'Move the map'],
    [['Double-click'], 'On empty space: fit the whole map again'],
  ];
  if (canControl()) mouse.push([['Drag a tile'], 'Drop it on another tile to say who it reports to']);
  return (
    part('Anywhere', [[[MOD, 'K'], 'Find a session, a page or an action'], [['N'], 'Go to the next one that needs you'], [['/'], 'Filter the page you are on'], [['Esc'], 'Close what is open'], [['?'], 'Show this list']]) +
    part('On the map', [[['U'], 'Open or close the updates beside the map'], [['F'], 'Full screen'], [['Tab'], 'Go from tile to tile'], [['+', '−', '0'], 'Zoom in, zoom out, fit (when the map is selected)']]) +
    part('With the mouse, on the map', mouse) +
    `<div class="keys-single"><button type="button" class="menu-item" data-keys-single aria-pressed="${on}" aria-describedby="keys-single-help">Single-key shortcuts</button>` +
    `<p class="help" id="keys-single-help">These are N, U, F, / and ?. Turn them off if you talk to your computer, or press keys by accident.</p></div>`
  );
}

function openKeys() {
  const dlg = $('#keys-dialog');
  if (dlg.open) return;
  setHtml($('#keys-body'), keysHtml());
  dlg.showModal();
}

$('#keys-dialog').addEventListener('click', (ev) => {
  if (ev.target === ev.currentTarget || ev.target.closest('[data-keys-close]')) return $('#keys-dialog').close();
  if (!ev.target.closest('[data-keys-single]')) return;
  writeStore('pleni.keys', singleKeys() ? 'off' : null);
  setHtml($('#keys-body'), keysHtml());
  $('[data-keys-single]').focus();
});

for (const el of $$('[data-mod-k]')) el.textContent = MAC ? '⌘ K' : 'Ctrl K';

// ---- menus that drop down from a button ----

function closeMenus(but = null) {
  for (const m of $$('details.menu[open]')) if (m !== but) m.open = false;
}

const typingIn = (el) => !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') hidePeek(); // besides what else Esc does
  if (ev.defaultPrevented || ev.isComposing) return;
  const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && key === 'k') {
    if ($('#find').open) $('#find').close();
    else openFind();
    ev.preventDefault();
    return;
  }
  if (ev.key === 'Escape') {
    const menu = $('details.menu[open]');
    if (!menu) return;
    menu.open = false;
    $('summary', menu).focus();
    ev.preventDefault();
    return;
  }
  if (ev.altKey || ev.ctrlKey || ev.metaKey || typingIn(ev.target) || $('dialog[open]') || !singleKeys() || !S.snap) return;
  const map = S.view === 'map' && !popoutSession();
  if (key === 'n') nextNeeds();
  else if (key === '?') openKeys();
  else if (key === 'u' && map) toggleMapStream();
  else if (key === 'f' && map) toggleFull();
  else return;
  ev.preventDefault();
});

// ---------------------------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------------------------

// The tabs on the Settings page, in order. Each one holds a few short sections.
const SETTINGS_GROUPS = [
  ['orchestrator', 'Orchestrator'],
  ['basics', 'Basics'],
  ['team', 'Team'],
  ['models', 'Models'],
  ['sources', 'Sources'],
  ['alerts', 'Alerts'],
  ['devices', 'Devices'],
];

function settingsState() {
  if (!S.set) S.set = { info: null, draft: null, msg: null, search: '', error: null, group: SETTINGS_GROUPS[0][0], find: '' };
  return S.set;
}

// ---- orchestrator & subscription relay ----
// Settings > Orchestrator picks the OpenAI models and effort for the HQ planner and coordinator,
// watches HQ and the four subscription-lab mailboxes, and starts or stops the relay (GET/POST /api/relay).
const ORCH_MODELS = [
  ['gpt-5.4', 'GPT-5.4'],
  ['gpt-5.4-mini', 'GPT-5.4 Mini'],
  ['gpt-5.3-codex', 'GPT-5.3 Codex'],
  ['gpt-5.2-codex', 'GPT-5.2 Codex'],
  ['gpt-5.2', 'GPT-5.2'],
  ['gpt-5.1-codex-max', 'GPT-5.1 Codex Max'],
  ['gpt-5.1-codex', 'GPT-5.1 Codex'],
  ['gpt-5.1-codex-mini', 'GPT-5.1 Codex Mini'],
  ['o3', 'o3'],
  ['o4-mini', 'o4-mini'],
];
const ORCH_EFFORTS = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
  ['xhigh', 'Extra high'],
];
const RELAY_BOXES = [
  { id: 'hq', name: 'HQ' },
  { id: 'codex', name: 'OpenAI Codex' },
  { id: 'claude', name: 'Claude Code' },
  { id: 'antigravity', name: 'Antigravity Gemini' },
  { id: 'grok', name: 'Grok Build' },
];
const RELAY_BOX_ALIASES = {
  hq: ['hq', 'default'],
  codex: ['codex', 'openai', 'openai-codex', 'openai codex'],
  claude: ['claude', 'claude-code', 'claude code'],
  antigravity: ['antigravity', 'antigravity-gemini', 'antigravity gemini'],
  grok: ['grok', 'grok-build', 'grok build'],
};
const RELAY_REFRESH_MS = 2200;

function isOrchestratorShown() {
  const st = S.set;
  if (!st || S.view !== 'settings') return false;
  if (st.group === 'orchestrator' && !st.find) return true;
  const panel = $('#spanel-orchestrator');
  return !!panel && !panel.hidden;
}

async function loadRelay(force) {
  const st = S.set;
  if (!canControl() || !st || !st.info) return;
  const shown = isOrchestratorShown();
  if (!force && (!shown || document.hidden || S.relay.busy || Date.now() - (S.relay.at || 0) < RELAY_REFRESH_MS)) return;
  S.relay.busy = true;
  try {
    const data = await getJson('/api/relay');
    if (data && typeof data === 'object') {
      S.relay.data = data;
      S.relay.error = '';
    }
  } catch (err) {
    S.relay.error = plainError(err);
  } finally {
    S.relay.busy = false;
    S.relay.at = Date.now();
  }
  paintRelay();
}

function paintRelay() {
  setHtml($('#relay-status-box'), relayStatusHtml());
}

function paintOrchMsg() {
  const el = $('#o-msg');
  if (!el) return;
  const m = S.relay.orchMsg;
  setText(el, m ? m.text : '');
  el.classList.toggle('bad', !!(m && m.bad));
}

function orchestratorModelChoices() {
  const choices = new Map(ORCH_MODELS);
  const codex = S.models && S.models.data && S.models.data.codex;
  for (const m of (codex && Array.isArray(codex.models) ? codex.models : [])) {
    if (!m || typeof m.id !== 'string' || !m.id) continue;
    const label = typeof m.label === 'string' && m.label && m.label !== m.id ? m.label : m.id;
    if (!choices.has(m.id)) choices.set(m.id, label);
  }
  return [...choices];
}

function orchestratorModelOptionsHtml(selected, customMode) {
  const choices = orchestratorModelChoices();
  const opts = choices.map(([id, label]) => `<option value="${esc(id)}"${!customMode && selected === id ? ' selected' : ''}>${esc(label)}</option>`);
  opts.push(`<option value="${DISPATCH_WORKER_OTHER}"${customMode ? ' selected' : ''}>Custom model…</option>`);
  return opts.join('');
}

function paintOrchestratorModels() {
  const choices = orchestratorModelChoices();
  for (const id of ['o-planner-model', 'o-coord-model']) {
    const sel = $(`#${id}`);
    if (!sel) continue;
    const customEl = $(`#${id}-custom`);
    const customWrap = $(`#${id}-custom-wrap`);
    const cur = sel.value === DISPATCH_WORKER_OTHER ? (customEl ? customEl.value.trim() : '') : sel.value;
    const known = !!cur && choices.some(([mid]) => mid === cur);
    const customMode = !cur || !known ? sel.value === DISPATCH_WORKER_OTHER : false;
    sel.innerHTML = orchestratorModelOptionsHtml(known ? cur : '', customMode);
    if (customWrap) customWrap.hidden = !customMode;
  }
}

function orchestratorValue(field) {
  const d = S.set && S.set.draft;
  return getPath(d, `orchestrator.${field}`, DEFAULTS.orchestrator[field]);
}

function orchestratorEffortRow(id, label, path, help) {
  const value = orchestratorValue(path.split('.')[1]);
  const list = value && !ORCH_EFFORTS.some(([v]) => v === value) ? [...ORCH_EFFORTS, [value, cap(value)]] : ORCH_EFFORTS;
  const opts = list.map(([v, text]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(text)}</option>`).join('');
  return `<div class="srow"><label for="${id}">${esc(label)}</label><div><select class="field" id="${id}" data-path="${path}" data-kind="text"${desc(id, help)}>${opts}</select></div>${helpHtml(id, help)}</div>`;
}

function orchestratorModelRow(id, label, path, help) {
  const value = orchestratorValue(path.split('.')[1]);
  const choices = orchestratorModelChoices();
  const custom = !!value && !choices.some(([mid]) => mid === value);
  return (
    `<div class="srow"><label for="${id}">${esc(label)}</label><div>` +
    `<select class="field" id="${id}" data-orch-select="${path}"${desc(id, help)}>${orchestratorModelOptionsHtml(value, custom)}</select>` +
    `<div id="${id}-custom-wrap"${custom ? '' : ' hidden'}><label class="sr-only" for="${id}-custom">Custom ${esc(label.toLowerCase())}</label>` +
    `<input class="field dp-worker-other" id="${id}-custom" type="text" data-orch-custom="${path}" value="${esc(custom ? value : '')}" maxlength="100" placeholder="${esc(DEFAULTS.orchestrator.plannerModel)}" autocomplete="off" spellcheck="false"></div>` +
    `</div>${helpHtml(id, help)}</div>`
  );
}

function orchestratorCardHtml() {
  const demo = !!(S.snap && S.snap.demo === true);
  const disabled = !canControl() || demo || S.relay.orchBusy;
  const m = S.relay.orchMsg;
  const note = !canControl()
    ? '<p class="note">Sign in first to save orchestrator settings.</p>'
    : demo
      ? '<p class="note">The demo does not change orchestrator settings.</p>'
      : '';
  const modelHelp = 'Options include GPT-5.4, GPT-5.4 Mini, GPT-5.3 Codex, o3, and o4-mini, plus Codex models found on this computer, or pick Custom model.';
  return (
    '<div data-orchestrator>' +
    orchestratorModelRow('o-planner-model', 'Planner model', 'orchestrator.plannerModel', modelHelp) +
    orchestratorEffortRow('o-planner-effort', 'Planner effort', 'orchestrator.plannerEffort', 'How hard the planner thinks before handing out work.') +
    orchestratorModelRow('o-coord-model', 'Coordinator model', 'orchestrator.coordinatorModel', modelHelp) +
    orchestratorEffortRow('o-coord-effort', 'Coordinator effort', 'orchestrator.coordinatorEffort', 'How hard the coordinator thinks when running tasks.') +
    '</div>' +
    note +
    '<div class="mbtns">' +
    `<button type="button" class="btn primary" id="o-save" data-relay-act="save"${disabled ? ' disabled' : ''}${S.relay.orchBusy ? ' aria-busy="true"' : ''}>${S.relay.orchBusy ? 'Saving…' : 'Save orchestrator'}</button>` +
    `<p class="roll-msg${m && m.bad ? ' bad' : ''}" id="o-msg" role="status">${m ? esc(m.text) : ''}</p>` +
    '</div>'
  );
}

function relayStateMeta(status) {
  if (status === 'halted') return ['st-error', 'Halted'];
  if (status === 'running') return ['st-working', 'Running'];
  return ['st-idle', 'Stopped'];
}

function findRelayBox(rawBoxes, spec) {
  const aliases = RELAY_BOX_ALIASES[spec.id] || [spec.id];
  const norm = (v) => String(v || '').trim().toLowerCase();
  if (Array.isArray(rawBoxes)) {
    return rawBoxes.find((b) => {
      if (!b || typeof b !== 'object') return false;
      const id = norm(b.id);
      const tool = norm(b.tool);
      const name = norm(b.name);
      return aliases.includes(id) || aliases.includes(tool) || name === norm(spec.name);
    }) || null;
  }
  if (rawBoxes && typeof rawBoxes === 'object') {
    for (const key of aliases) {
      const hit = own(rawBoxes, key);
      if (hit && typeof hit === 'object') return hit;
    }
  }
  return null;
}

function relayStatusKind(item, fallback = 'stopped') {
  if (!item || typeof item !== 'object') return fallback;
  const raw = typeof item.status === 'string' ? item.status.toLowerCase() : typeof item.state === 'string' ? item.state.toLowerCase() : '';
  if (item.halted === true || raw === 'halted') return 'halted';
  if (item.running === true || raw === 'running') return 'running';
  if (item.running === false || raw === 'stopped') return 'stopped';
  return fallback;
}

function relayStatusHtml() {
  if (!canControl()) return '<p class="note">Sign in first to view and control the relay.</p>';
  const r = S.relay;
  if (!r.data) {
    return r.error
      ? `<p class="note bad">Pleni could not check the relay. ${esc(r.error)}</p>`
      : '<p class="note">Checking the relay…</p>';
  }
  const d = r.data;
  const overall = relayStatusKind(d, 'stopped');
  const [overallCls, overallLabel] = relayStateMeta(overall);
  const overallHalt = typeof d.haltReason === 'string' && d.haltReason ? d.haltReason : typeof d.reason === 'string' && d.reason ? d.reason : '';
  const rawBoxes = d.mailboxes !== undefined ? d.mailboxes : d.boxes;
  const rows = RELAY_BOXES.map((spec) => {
    const item = findRelayBox(rawBoxes, spec);
    const boxHalt = item && typeof item.haltReason === 'string' && item.haltReason
      ? item.haltReason
      : item && typeof item.reason === 'string' && item.reason
        ? item.reason
        : item && typeof item.error === 'string' && item.error
          ? item.error
          : '';
    const status = relayStatusKind(item, boxHalt ? 'halted' : overall);
    const [stateCls, stateLabel] = relayStateMeta(status);
    const rawPending = item ? (item.pendingCount ?? item.pending ?? item.queued ?? item.open ?? 0) : 0;
    const pending = Number.isFinite(Number(rawPending)) && Number(rawPending) >= 0 ? Math.round(Number(rawPending)) : 0;
    const iconCls = spec.id === 'hq' ? 'mk-relay' : `mk-${spec.id}`;
    const iconSvg = svgIcon(ICONS[spec.id === 'hq' ? 'relay' : spec.id]);
    const hqBadges = spec.id === 'hq' && item
      ? `<span class="${item.coordinator ? 'quiet' : 'state gh-wait'}">${item.coordinator ? 'Coordinator ready' : 'Coordinator not enrolled'}</span>` +
        `<span class="${item.planner ? 'quiet' : 'state gh-wait'}">${item.planner ? 'Planner ready' : 'Planner not enrolled'}</span>`
      : '';
    return (
      `<li class="relay-item${status === 'halted' ? ' is-halted' : ''}">` +
      `<div class="relay-row"><span class="relay-name"><span class="mark small ${iconCls}" aria-hidden="true">${iconSvg}</span>${esc(spec.name)}</span>` +
      `<span class="relay-meta">${hqBadges}<span class="relay-pending">${esc(`${pending} waiting`)}</span><span class="${stateCls}"><span class="state">${esc(stateLabel)}</span></span></span></div>` +
      `${boxHalt ? `<p class="relay-halt"><b>Halt reason:</b> ${esc(boxHalt)}</p>` : ''}</li>`
    );
  }).join('');
  const hqItem = findRelayBox(rawBoxes, RELAY_BOXES[0]);
  const hqNeedsEnroll = !hqItem || !hqItem.coordinator || !hqItem.planner;
  const demo = !!(d.demo || (S.snap && S.snap.demo === true));
  const unsupported = d.supported === false;
  const disabled = !canControl() || demo || unsupported || !!r.acting;
  const checkDisabled = !canControl() || demo || !!r.acting;
  const btn = (act, label, primary, extraDisabled = false) =>
    `<button type="button" class="btn${primary ? ' primary' : ''}" id="relay-${act === 'clearHalt' ? 'clear-halt' : act === 'checkTools' ? 'check-tools' : act}" data-relay-act="${act}"${disabled || extraDisabled ? ' disabled' : ''}${r.acting === act ? ' aria-busy="true"' : ''}>${esc(label)}</button>`;
  const checkBtn =
    `<button type="button" class="btn" id="relay-check-tools" data-relay-act="checkTools"${checkDisabled ? ' disabled' : ''}${r.acting === 'checkTools' ? ' aria-busy="true"' : ''}>${esc(r.acting === 'checkTools' ? 'Checking tools…' : 'Check AI tool CLIs')}</button>`;
  const toolItems = d.tools && Array.isArray(d.tools.items) ? d.tools.items : null;
  const toolsHtml = toolItems
    ? '<ul class="relay-list relay-tools-list" aria-label="Subscription AI tools">' +
      toolItems.map((tool) => {
        const stateCls = !tool.installed ? 'gh-bad' : tool.signedIn ? 'gh-ok' : 'gh-wait';
        const stateLabel = !tool.installed ? 'Not installed' : tool.signedIn ? 'Signed in' : 'Not signed in';
        const verTag = tool.version ? `<span class="relay-ver">${esc(tool.version)}</span>` : '';
        const cmds = !tool.signedIn || !tool.installed
          ? `<p class="relay-tool-cmds">Sign in: <code>${esc(tool.loginCommand)}</code> <button type="button" class="btn-chip" data-copy-text="${esc(tool.loginCommand)}" data-copy-label="Sign-in command copied.">Copy</button> · Update: <code>${esc(tool.updateCommand)}</code> <button type="button" class="btn-chip" data-copy-text="${esc(tool.updateCommand)}" data-copy-label="Update command copied.">Copy</button></p>`
          : `<p class="relay-tool-cmds">Update: <code>${esc(tool.updateCommand)}</code> <button type="button" class="btn-chip" data-copy-text="${esc(tool.updateCommand)}" data-copy-label="Update command copied.">Copy</button></p>`;
        return (
          `<li class="relay-item">` +
          `<div class="relay-row"><span class="relay-name">${esc(tool.name)}${verTag}</span><span class="state ${stateCls}">${esc(stateLabel)}</span></div>` +
          `<p class="relay-tool-sum">${esc(tool.summary || '')}</p>` +
          cmds +
          `</li>`
        );
      }).join('') +
      '</ul>'
    : '<p class="note">Click <b>Check AI tool CLIs</b> to test whether Codex, Claude Code, Antigravity, and Grok are installed and signed in on this computer.</p>';
  const when = isTime(d.startedAt)
    ? `Started ${agoHtml(d.startedAt)}`
    : isTime(d.updatedAt)
      ? `Checked ${agoHtml(d.updatedAt)}`
      : '';
  const msg = r.msg ? `<p class="roll-msg${r.msg.bad ? ' bad' : ''}" id="relay-msg" role="status">${esc(r.msg.text)}</p>` : '<p class="roll-msg" id="relay-msg" role="status"></p>';
  const staleErr = r.error ? `<p class="note bad">Pleni could not refresh relay status. ${esc(r.error)}</p>` : '';
  const topErr = typeof d.error === 'string' && d.error ? `<p class="note bad">${esc(d.error)}</p>` : '';
  const haltHelp = d.halted || overall === 'halted'
    ? '<p class="note">A halt means a mailbox paused itself after 3 errors in a row or an unexpected file change. Fix the problem above, then click <b>Clear halt</b> to unpause it.</p>'
    : '<p class="note"><b>Enroll HQ workflow</b> creates HQ’s Codex planner and coordinator threads cleanly in their own folders so you can hand off a project feature list. <b>Clear halt</b> unpauses a mailbox if it ever stops itself after repeated errors.</p>';
  const tools =
    '<div class="relay-tools"><h4>Subscription AI tools</h4>' +
    '<p class="note">Pleni uses each lab’s CLI tool signed in with your own subscription (and strips pay-per-use API keys before workers start). Make sure each tool is installed, updated, and signed in on this computer.</p>' +
    toolsHtml +
    '</div>' +
    msg +
    staleErr;
  if (d.clone === false) return `<p class="note">${cloneNoteHtml()}</p>${tools}<div class="roll-btns">${checkBtn}</div>`;
  return (
    `<div class="relay-head"><span class="relay-overall"><b>Relay status:</b> <span class="${overallCls}"><span class="state">${esc(overallLabel)}</span></span></span>` +
    `${when ? `<span class="quiet">${when}</span>` : ''}</div>` +
    (overallHalt ? `<p class="note bad relay-halt-note"><b>Halt reason:</b> ${esc(overallHalt)}</p>` : '') +
    topErr +
    (demo ? '<p class="note">The demo shows made-up relay status and does not run the relay.</p>' : '') +
    (unsupported ? '<p class="note">This computer does not run Windows, so the mailbox relay cannot start here.</p>' : '') +
    `<ul class="relay-list" aria-label="Workspace mailboxes">${rows}</ul>` +
    `<div class="roll-btns">${btn('start', r.acting === 'start' ? 'Starting…' : 'Start relay', overall === 'stopped' && !hqNeedsEnroll)}${btn('stop', r.acting === 'stop' ? 'Stopping…' : 'Stop relay', false)}${btn('clearHalt', r.acting === 'clearHalt' ? 'Clearing…' : 'Clear halt', overall === 'halted', !d.halted && overall !== 'halted')}${btn('enroll', r.acting === 'enroll' ? 'Enrolling HQ…' : 'Enroll HQ workflow', hqNeedsEnroll)}${checkBtn}</div>` +
    haltHelp +
    tools
  );
}

function readOrchModelControl(id, root, fallback = '') {
  const sel = $(`#${id}`, root);
  if (!sel) return { el: null, value: String(fallback || '').trim() };
  if (sel.value === DISPATCH_WORKER_OTHER) {
    const customEl = $(`#${id}-custom`, root);
    return { el: customEl || sel, value: (customEl ? customEl.value : '').trim() };
  }
  return { el: sel, value: sel.value.trim() };
}

function syncOrchModelControl(id, value) {
  const sel = $(`#${id}`);
  if (!sel) return;
  const customWrap = $(`#${id}-custom-wrap`);
  const customEl = $(`#${id}-custom`);
  const known = orchestratorModelChoices().some(([mid]) => mid === value);
  sel.innerHTML = orchestratorModelOptionsHtml(value, !known);
  sel.value = known ? value : DISPATCH_WORKER_OTHER;
  if (customWrap) customWrap.hidden = known;
  if (customEl) customEl.value = known ? '' : value;
}

async function saveOrchestrator() {
  const st = S.set;
  if (!st || !st.draft || !canControl() || S.relay.orchBusy || (S.snap && S.snap.demo === true)) return;
  const pCtrl = readOrchModelControl('o-planner-model', document, orchestratorValue('plannerModel'));
  const peEl = $('#o-planner-effort');
  const cCtrl = readOrchModelControl('o-coord-model', document, orchestratorValue('coordinatorModel'));
  const ceEl = $('#o-coord-effort');
  for (const el of [$('#o-planner-model'), $('#o-planner-model-custom'), $('#o-coord-model'), $('#o-coord-model-custom')]) {
    clearFieldError(el);
  }
  const plannerModel = pCtrl.value;
  const coordinatorModel = cCtrl.value;
  const plannerEffort = peEl ? peEl.value : orchestratorValue('plannerEffort');
  const coordinatorEffort = ceEl ? ceEl.value : orchestratorValue('coordinatorEffort');
  const badModel = (v) => (!v ? 'Type or pick a model name.' : !MODEL_ID.test(v) ? 'A model name has only letters, digits and . - _ : / @ + [ ], up to 100 of them.' : '');
  const pBad = badModel(plannerModel);
  const cBad = badModel(coordinatorModel);
  if (pBad && pCtrl.el) showFieldError(pCtrl.el, pBad);
  if (cBad && cCtrl.el) showFieldError(cCtrl.el, cBad);
  if (pBad || cBad) {
    S.relay.orchMsg = { text: 'Not saved. Fix the field marked in red.', bad: true };
    paintOrchMsg();
    say(S.relay.orchMsg.text);
    (pBad ? pCtrl.el : cCtrl.el)?.focus();
    return;
  }
  const orchestrator = { plannerModel, plannerEffort, coordinatorModel, coordinatorEffort };
  S.relay.orchBusy = true;
  S.relay.orchMsg = { text: 'Saving…' };
  const btn = $('#o-save');
  if (btn) {
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Saving…';
  }
  paintOrchMsg();
  try {
    const res = await postJson('/api/relay', { orchestrator });
    const saved = res && res.orchestrator && typeof res.orchestrator === 'object' ? res.orchestrator : orchestrator;
    st.draft.orchestrator = clone(saved);
    if (st.info && st.info.settings) st.info.settings.orchestrator = clone(saved);
    syncOrchModelControl('o-planner-model', saved.plannerModel || plannerModel);
    if (peEl) peEl.value = saved.plannerEffort || plannerEffort;
    syncOrchModelControl('o-coord-model', saved.coordinatorModel || coordinatorModel);
    if (ceEl) ceEl.value = saved.coordinatorEffort || coordinatorEffort;
    updateSettingsMsg();
    if (res && typeof res === 'object') {
      if (res.relay && typeof res.relay === 'object') S.relay.data = res.relay;
      else if (res.boxes || res.mailboxes || typeof res.running === 'boolean') S.relay.data = res;
    }
    S.relay.orchMsg = { text: (res && typeof res.message === 'string' && res.message) || 'Saved orchestrator settings.' };
  } catch (err) {
    S.relay.orchMsg = { text: `Not saved. ${plainError(err)}`, bad: true };
  } finally {
    S.relay.orchBusy = false;
    if (btn) {
      btn.disabled = !canControl() || !!(S.snap && S.snap.demo === true);
      btn.removeAttribute('aria-busy');
      btn.textContent = 'Save orchestrator';
    }
    paintOrchMsg();
    say(S.relay.orchMsg.text);
  }
  await loadRelay(true);
}

async function relayAction(action) {
  const r = S.relay;
  if (!canControl() || r.acting || (S.snap && S.snap.demo === true) || (r.data && (r.data.demo || (action !== 'checkTools' && r.data.supported === false)))) return;
  const verbs = {
    start: ['Starting the relay…', 'Relay started.', 'Not started.'],
    stop: ['Stopping the relay…', 'Relay stopped.', 'Not stopped.'],
    clearHalt: ['Clearing halt…', 'Halt cleared.', 'Could not clear halt.'],
    enroll: ['Enrolling HQ planner and coordinator…', 'HQ workflow enrolled and running.', 'Could not enroll HQ.'],
    checkTools: ['Checking AI tool CLIs…', 'Checked AI tool CLIs.', 'Could not check AI tool CLIs.'],
  };
  const [busyText, okText, failText] = verbs[action] || ['Working…', 'Done.', 'Failed.'];
  r.acting = action;
  r.msg = { text: busyText };
  paintRelay();
  try {
    const res = await postJson('/api/relay', { action });
    if (res && typeof res === 'object') {
      if (res.relay && typeof res.relay === 'object') r.data = res.relay;
      else if (res.mailboxes || res.boxes || typeof res.running === 'boolean') r.data = res;
    }
    if (action === 'checkTools') {
      const items = r.data && r.data.tools && Array.isArray(r.data.tools.items) ? r.data.tools.items : [];
      const ready = items.filter((t) => t && t.signedIn).length;
      r.msg = { text: items.length ? `Checked AI tools: ${ready} of ${items.length} signed in.` : okText };
    } else if (action === 'start' || action === 'enroll') {
      const boxList = r.data && Array.isArray(r.data.boxes) ? r.data.boxes : null;
      const runningCount = boxList ? boxList.filter((b) => b && b.running).length : (r.data && r.data.running ? 1 : 0);
      if (!r.data || !r.data.running || runningCount === 0) {
        r.msg = {
          text: (res && typeof res.message === 'string' && res.message) || 'The relay did not stay running. Restart Pleni if you just updated it, then try Start relay again.',
          bad: !(res && res.starting === true),
        };
      } else if (boxList && runningCount < boxList.length) {
        r.msg = { text: `Started ${runningCount} of ${boxList.length} mailbox relays.`, bad: true };
      } else {
        r.msg = { text: (res && typeof res.message === 'string' && res.message) || okText };
      }
    } else {
      r.msg = { text: (res && typeof res.message === 'string' && res.message) || okText };
    }
  } catch (err) {
    r.msg = { text: `${failText} ${plainError(err)}`, bad: true };
  } finally {
    r.acting = '';
    say(r.msg.text);
    paintRelay();
  }
  await loadRelay(true);
  await pollNow().catch(() => {});
}

// ---- other devices ----
// On this computer, Settings > Devices sets Pleni's password, turns Wi-Fi access on and off (with
// the addresses and a QR code for each), lists the signed-in devices with Sign out, and keeps the
// Tailscale setup: its addresses, the key, and devices Pleni turned away lately, with Allow. It asks
// again every few seconds while the Devices group is open, so a device that just signed in shows up.
// On another device it shows where Pleni is, and Sign out.
const DEVICES_REFRESH_MS = 5000;
const PASSWORD_MIN = 8;

async function loadDevices(force) {
  const st = S.set;
  if (!canControl() || !st || !st.info) return;
  const shown = S.view === 'settings' && (st.group === 'devices' || !!st.find);
  if (!force && (!shown || st.devicesBusy || Date.now() - (st.devicesAt || 0) < DEVICES_REFRESH_MS)) return;
  st.devicesBusy = true;
  try {
    st.devices = await getJson('/api/devices');
    st.devicesError = '';
  } catch (err) {
    st.devicesError = plainError(err);
  } finally {
    st.devicesBusy = false;
    st.devicesAt = Date.now();
  }
  paintDevices();
}

function paintDevices() {
  setHtml($('#password-box'), passwordHtml());
  setHtml($('#wifi-box'), wifiHtml());
  setHtml($('#signed-box'), signedHtml());
  setHtml($('#devices-box'), devicesHtml());
}

function boxMsgHtml(m) {
  return m ? `<p class="roll-msg${m.bad ? ' bad' : ''}">${esc(m.text)}</p>` : '';
}

// The Devices answer, or a line that says it is still coming (or why it did not).
function devicesOrWait(st) {
  const d = st && st.devices;
  if (d) return { d };
  return { wait: `<p class="help">${esc(st && st.devicesError ? `Could not read this. ${st.devicesError}` : 'Loading…')}</p>` };
}

function passwordHtml() {
  const st = S.set;
  const { d, wait } = devicesOrWait(st);
  if (!d) return wait;
  const p = d.password || {};
  const problem = p.problem ? `<p class="note bad">${esc(p.problem)}</p>` : '';
  if (!p.set) {
    return `${problem}<p class="note">No password yet. Set one, and your phone or another computer can sign in to Pleni with it, without the key.</p>${passwordFormHtml(false)}`;
  }
  if (st.pwEditing) return passwordFormHtml(true);
  if (st.pwConfirmRemove) {
    return '<p class="note"><b>Remove the password?</b> Devices that are signed in stay signed in, but nobody new can sign in with it, and Wi-Fi access stops.</p>' +
      '<div class="roll-btns"><button type="button" class="btn primary" data-pw="remove-yes">Remove the password</button><button type="button" class="btn" data-pw="cancel">Keep it</button></div>';
  }
  if (p.locked) {
    return '<p class="note bad"><b>Password sign-in is off.</b> Someone typed a wrong password many times in a row, so Pleni stopped taking it. If that was not you, someone may be trying to guess it: set a new password.</p>' +
      '<div class="roll-btns"><button type="button" class="btn primary" data-pw="unlock">Turn password sign-in back on</button><button type="button" class="btn" data-pw="change">Set a new password</button></div>';
  }
  return `<p class="note"><b>A password is set.</b> You set it ${agoHtml(p.at)}. Your other devices sign in with it.</p>` +
    '<div class="roll-btns"><button type="button" class="btn" data-pw="change">Change the password</button><button type="button" class="btn" data-pw="remove">Remove the password</button></div>';
}

function passwordFormHtml(change) {
  return `<div class="srow"><label for="s-pw-new">${change ? 'New password' : 'Password'}</label><div><input class="field" id="s-pw-new" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off" aria-describedby="s-pw-help"></div>` +
    `<p class="help" id="s-pw-help">At least ${PASSWORD_MIN} characters. A few words together are easy to remember and hard to guess.</p></div>` +
    '<div class="srow"><label for="s-pw-again">Type it again</label><div><input class="field" id="s-pw-again" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="off"></div></div>' +
    `<div class="roll-btns"><button type="button" class="btn primary" data-pw="set">${change ? 'Save the new password' : 'Set the password'}</button>${change ? '<button type="button" class="btn" data-pw="cancel">Cancel</button>' : ''}</div>`;
}

// Its message sits outside the box, so showing one never clears what the person typed.
function pwMessage(text, bad = false, field = null) {
  const el = $('#pw-msg');
  if (el) {
    el.textContent = text;
    el.classList.toggle('bad', !!bad);
  }
  if (text) say(text);
  if (field) field.focus();
}

async function passwordAction(what) {
  const st = S.set;
  if (!st || st.pwBusy) return;
  if (what === 'change' || what === 'cancel' || what === 'remove') {
    st.pwEditing = what === 'change';
    st.pwConfirmRemove = what === 'remove';
    pwMessage('');
    paintDevices();
    const first = $(what === 'change' ? '#s-pw-new' : what === 'remove' ? '[data-pw="remove-yes"]' : '[data-pw="change"]');
    if (first) first.focus();
    return;
  }
  let body;
  if (what === 'set') {
    const a = $('#s-pw-new');
    const b = $('#s-pw-again');
    const text = a ? a.value : '';
    if (Array.from(text).length < PASSWORD_MIN) return pwMessage(`Use at least ${PASSWORD_MIN} characters.`, true, a);
    if (!b || b.value !== text) return pwMessage('The two passwords are not the same. Type them again.', true, b);
    body = { password: text };
  } else if (what === 'remove-yes') {
    body = { password: null };
  } else if (what === 'unlock') {
    body = { unlock: true };
  } else {
    return;
  }
  st.pwBusy = true;
  pwMessage(what === 'set' ? 'Saving the password…' : 'Changing it…');
  try {
    const res = await postJson('/api/password', body);
    st.pwEditing = false;
    st.pwConfirmRemove = false;
    if (st.devices) Object.assign(st.devices, { password: res.password, lan: res.lan });
    pwMessage(what === 'set' ? 'Password saved. On your other device, open Pleni and type it there.'
      : what === 'unlock' ? 'Password sign-in is back on.'
        : 'Password removed. Devices that are signed in stay signed in.');
  } catch (err) {
    pwMessage(`Not changed. ${plainError(err)}`, true);
  } finally {
    st.pwBusy = false;
  }
  paintDevices();
  await loadDevices(true);
}

function wifiHtml() {
  const st = S.set;
  const { d, wait } = devicesOrWait(st);
  if (!d) return wait;
  if (d.demo) return '<p class="note">The demo does not open to your Wi-Fi.</p>';
  const p = d.password || {};
  const lan = d.lan || {};
  const chosen = Array.isArray(lan.addresses) ? lan.addresses.filter(Boolean) : [];
  const others = Array.isArray(lan.others) ? lan.others.filter(Boolean) : [];
  const msg = boxMsgHtml(st.wifiMsg);
  if (!getPath(st.info.settings, 'remote.lan', false)) {
    const first = others[0];
    const start = !p.set ? '<p class="note">Set a password above first.</p>'
      : !first ? '<p class="note">This computer is not on a Wi-Fi or home network now.</p>'
        : `<div class="roll-btns"><button type="button" class="btn primary" data-wifi="on" data-wifi-address="${esc(first.address)}">Open Pleni on this Wi-Fi</button></div>` +
          `<p class="help">Pleni then answers on this computer's address on this network, ${esc(first.address)} (${esc(first.name || 'network')}), and nowhere else. On another network this computer has another address, and Pleni does not answer there until you choose it.</p>`;
    return '<p class="note">Let your phone, tablet or another computer on the same Wi-Fi open Pleni. They sign in with Pleni\'s password. No Tailscale needed.</p>' + start + msg + WIFI_SAFETY;
  }
  if (!p.set) {
    return '<p class="note bad"><b>Waiting for a password.</b> Wi-Fi access is on, but works only while a password is set. Set one above.</p>' +
      `<div class="roll-btns"><button type="button" class="btn" data-wifi="off">Turn Wi-Fi access off</button></div>${msg}`;
  }
  const ok = chosen.filter((a) => a.ok && a.url);
  const out = [];
  if (ok.length) {
    out.push('<p class="note"><b>On.</b> On your phone, point the camera at the QR code, or open the address. The phone must be on the same Wi-Fi as this computer. Then sign in with the password.</p>', wifiAddressHtml(ok[0], 0));
    if (ok.length > 1) out.push(`<details class="smore"><summary>More addresses Pleni answers on (${ok.length - 1})</summary>${ok.slice(1).map((a, i) => wifiAddressHtml(a, i + 1)).join('')}</details>`);
  } else if (others.length) {
    out.push('<p class="note bad"><b>Pleni does not answer on this network.</b> This computer\'s address changed, or it is on another network now. Choose <b>Open Pleni here</b> only if you trust this network.</p>');
  } else {
    out.push('<p class="note bad">This computer is not on a Wi-Fi or home network now. Pleni looks again every 30 seconds.</p>');
  }
  for (const a of chosen.filter((x) => !x.ok && x.error)) out.push(`<p class="note bad">Pleni could not open ${esc(a.address)} (${esc(a.error)}). It tries again in 30 seconds.</p>`);
  if (others.length) {
    const rows = others.map((a) => `<li><span><code>${esc(a.address)}</code> ${esc(a.name || '')}</span>` +
      `<button type="button" class="btn${ok.length ? '' : ' primary'}" data-wifi="on" data-wifi-address="${esc(a.address)}">Open Pleni here</button></li>`).join('');
    out.push(ok.length
      ? `<details class="smore"><summary>Other addresses of this computer (${others.length})</summary><p class="help">Pleni does not answer on these. Choose one only if your phone cannot open the address above.</p><ul class="knocks">${rows}</ul></details>`
      : `<ul class="knocks">${rows}</ul>`);
  }
  out.push(`<div class="roll-btns"><button type="button" class="btn" data-wifi="off">Turn Wi-Fi access off</button></div>${msg}`);
  out.push('<p class="help">The first time, Windows may ask whether Node.js may use the network: choose Allow. If your phone still cannot open the address, open Windows Settings, then Network and internet, and check that this Wi-Fi is a private network.</p>' + WIFI_SAFETY);
  return out.join('');
}

const WIFI_SAFETY = '<p class="help">The Wi-Fi address has no padlock (it is not HTTPS), so what Pleni shows travels over your Wi-Fi without the extra lock Tailscale adds. Use it on a network you trust, like your home Wi-Fi, not on public Wi-Fi. Anyone signed in on this Wi-Fi can also use Pleni\'s buttons and settings.</p>';

function wifiAddressHtml(a, i) {
  let qr = '';
  try {
    qr = qrSvg(a.url, { label: `QR code for ${a.url}` });
  } catch {
    // An address too long for a QR code still shows as text.
  }
  return `<div class="wifi-addr">${qr ? `<div class="wifi-qr">${qr}</div>` : ''}<div class="wifi-text"><p><code>${esc(a.url)}</code></p>` +
    `<p class="help">${esc(a.name || 'Network')}</p><button type="button" class="btn" data-wifi-copy="${i}">Copy the address</button></div></div>`;
}

async function setWifi(on, address) {
  const st = S.set;
  if (!st || st.wifiBusy) return;
  st.wifiBusy = true;
  st.wifiMsg = { text: on ? 'Opening Pleni on this Wi-Fi…' : 'Turning Wi-Fi access off…' };
  paintDevices();
  try {
    const res = await postJson('/api/lan', on && address ? { on, address } : { on });
    // Settings' own copy follows what the server saved.
    for (const set of [st.info && st.info.settings, st.draft]) {
      if (!set || !set.remote) continue;
      const kept = Array.isArray(set.remote.lanAddresses) ? set.remote.lanAddresses.filter((a) => a !== address) : [];
      set.remote.lan = on;
      set.remote.lanAddresses = on ? kept.concat(address ? [address] : []) : [];
    }
    if (st.devices) st.devices.lan = res.lan;
    const found = (res.lan.addresses || []).some((a) => a.ok);
    st.wifiMsg = { text: !on ? 'Off. Pleni no longer answers on your Wi-Fi.' : found ? 'Wi-Fi access is on.' : 'Wi-Fi access is on, but Pleni found no Wi-Fi address yet.' };
  } catch (err) {
    st.wifiMsg = { text: `Not changed. ${plainError(err)}`, bad: true };
  } finally {
    st.wifiBusy = false;
    say(st.wifiMsg.text);
  }
  paintDevices();
  await loadDevices(true);
}

async function copyWifi(index) {
  const st = S.set;
  const list = st && st.devices && st.devices.lan && Array.isArray(st.devices.lan.addresses) ? st.devices.lan.addresses.filter((a) => a && a.ok && a.url) : [];
  const a = list[index];
  if (!a) return;
  try {
    await navigator.clipboard.writeText(a.url);
    st.wifiMsg = { text: 'Copied the address.' };
  } catch {
    st.wifiMsg = { text: 'The browser did not allow copying. Select the address and copy it yourself.', bad: true };
  }
  say(st.wifiMsg.text);
  paintDevices();
}

function signedHtml() {
  const st = S.set;
  const { d, wait } = devicesOrWait(st);
  if (!d) return wait;
  const list = Array.isArray(d.devices) ? d.devices : [];
  const problem = d.devicesProblem ? `<p class="note bad">${esc(d.devicesProblem)}</p>` : '';
  const help = '<p class="help">Sign out a device you lost or no longer use; it has to sign in again. A browser that opened a sign-in link with the key is not listed here. To sign all of those out, start Pleni once with --new-key.</p>';
  const msg = boxMsgHtml(st.signedMsg);
  if (!list.length) return `${problem}<p class="note">No device has signed in with the password yet.</p>${msg}${help}`;
  const rows = list.map((x) => `<li><span><b>${esc(x.name)}</b>, signed in with the ${x.via === 'key' ? 'key' : 'password'} ${agoHtml(x.at)}, last used ${agoHtml(x.seen)}</span>` +
    `<button type="button" class="btn" data-device-out="${esc(x.id)}">Sign out</button></li>`).join('');
  return `${problem}<ul class="knocks">${rows}</ul><div class="roll-btns"><button type="button" class="btn" data-device-out="all">Sign out every device</button></div>${msg}${help}`;
}

async function signOutDevice(id) {
  const st = S.set;
  if (!st || st.signedBusy) return;
  st.signedBusy = true;
  try {
    const res = await postJson('/api/devices', { remove: id });
    st.signedMsg = { text: id !== 'all' ? 'Signed out. That device has to sign in again.'
      : res.removed ? `Signed out ${plural(res.removed, 'device', 'devices')}. Each can sign in again with the password.` : 'No device was signed in.' };
  } catch (err) {
    st.signedMsg = { text: `Not signed out. ${plainError(err)}`, bad: true };
  } finally {
    st.signedBusy = false;
    say(st.signedMsg.text);
  }
  await loadDevices(true);
}

// Sign out on this device (not the computer that runs Pleni): its pass stops working, and the page
// starts again at the sign-in box.
async function signOutHere() {
  const st = settingsState();
  try {
    await postJson('/api/signout', {});
    location.replace('/');
  } catch (err) {
    st.signOutMsg = { text: `Not signed out. ${plainError(err)}`, bad: true };
    say(st.signOutMsg.text);
    paintDevices();
  }
}

function devicesHtml() {
  const st = S.set;
  const here = `${location.origin}/`;
  const signOut = !LOCAL_PAGE
    ? `<p>You are using Pleni at <code>${esc(here)}</code>. Bookmark this page to come back.</p>` +
      `<div class="roll-btns"><button type="button" class="btn" id="s-signout">Sign out of this device</button></div>${boxMsgHtml(st && st.signOutMsg)}` +
      '<p class="help">Sign out on a device other people use. You can sign in again with the password.</p>'
    : '';
  if (!canControl()) {
    return signOut || devicesOrWait(st).wait;
  }
  const d = st && st.devices;
  if (!d) return signOut + devicesOrWait(st).wait;
  const addresses = Array.isArray(d.addresses) ? d.addresses : [];
  const waiting = (Array.isArray(d.knocks) ? d.knocks : []).filter((k) => k && !k.allowed);
  const out = LOCAL_PAGE ? [`<p>On this computer: <code>${esc(here)}</code></p>`] : [signOut];
  if (addresses.length) {
    out.push(
      '<p>On your other devices, open this address and bookmark it:</p><ul class="addr-list">' +
        addresses.map((a, i) => `<li><code>${esc(a)}</code><button type="button" class="btn" data-copy-addr="${i}">Copy the address</button></li>`).join('') +
        '</ul>',
    );
  } else {
    out.push(
      '<p>Tailscale works away from home too. To set up a device with it:</p><ol class="steps">' +
        `<li>On this computer, in PowerShell, run <code>tailscale serve --bg ${esc(location.port || String(getPath(st.draft, 'port', 8790)))}</code>. It shows an address such as <code>https://my-pc.tail1234.ts.net</code>.</li>` +
        '<li>Open that address on your other device, with Tailscale on. Pleni turns it away the first time, and it shows up here.</li>' +
        '<li>Choose <b>Allow</b> next to it. Then reload the page there.</li></ol>',
    );
  }
  if (waiting.length) {
    out.push(
      '<h3 class="sub-h">Turned away lately</h3><ul class="knocks">' +
        waiting.map((k, i) =>
          `<li><span><code>${esc(k.host)}</code> as <b>${esc(k.login)}</b>, ${agoHtml(k.at)}</span>` +
          `<button type="button" class="btn primary" data-allow="${i}">Allow</button></li>`).join('') +
        '</ul><p class="help">Allow only your own devices, or people you trust with your work: they see everything you see here.</p>',
    );
  }
  if (d.key) {
    out.push(
      '<p>The first time, Pleni on the other device asks you to sign in. Type the password, or paste the key.</p>' +
        '<div class="roll-btns"><button type="button" class="btn" id="s-key-copy">Copy the key</button>' +
        (addresses.length ? '<button type="button" class="btn" id="s-link-copy">Copy a sign-in link</button>' : '') +
        '</div><p class="help">A sign-in link holds the key: open it once on the other device and it signs in by itself. Keep the key and the link private, like a password.</p>' +
        `<p class="roll-msg${st.devicesMsg && st.devicesMsg.bad ? ' bad' : ''}">${st.devicesMsg ? esc(st.devicesMsg.text) : ''}</p>`,
    );
  } else {
    out.push(
      '<p class="note">Pleni hides the key and sign-in link over plain HTTP Wi-Fi. Use the password above, or open Pleni on the host computer or over Tailscale to copy the key.</p>',
    );
  }
  return out.join('');
}

async function copyChipText(el) {
  const text = el?.dataset?.copyText || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const prev = el.textContent;
    el.textContent = 'Copied';
    say(el.dataset.copyLabel || 'Copied.');
    setTimeout(() => { if (el.isConnected) el.textContent = prev; }, 1400);
  } catch {
    say('Could not copy to clipboard.');
  }
}

async function copyDevices(what, index) {
  const st = S.set;
  const d = st && st.devices;
  if (!d) return;
  const addresses = Array.isArray(d.addresses) ? d.addresses : [];
  const texts = {
    addr: [addresses[index], 'Copied the address.'],
    key: [d.key, 'Copied the key.'],
    link: [addresses[0] && d.key ? `${addresses[0]}?t=${encodeURIComponent(d.key)}` : '', 'Copied a sign-in link.'],
  };
  const [text, done] = texts[what] || [];
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    st.devicesMsg = { text: done };
  } catch {
    st.devicesMsg = { text: 'The browser did not allow copying. Run "node bin/pleni.js --url" in PowerShell to see the address and the key.', bad: true };
  }
  say(st.devicesMsg.text);
  paintDevices();
}

// Allow fills in the host name and the login, and saves at once when nothing else waits to be
// saved; otherwise it leaves Save to the person, so other changes are not saved by surprise.
function allowDevice(index) {
  const st = S.set;
  const waiting = st && st.devices && Array.isArray(st.devices.knocks) ? st.devices.knocks.filter((k) => k && !k.allowed) : [];
  const k = waiting[index];
  if (!k) return;
  const clean = same(st.draft, st.info.settings);
  if (!st.draft.remote || typeof st.draft.remote !== 'object') st.draft.remote = {};
  for (const [field, value] of [['hosts', k.host], ['tailscaleUsers', k.login]]) {
    const list = Array.isArray(st.draft.remote[field]) ? st.draft.remote[field] : [];
    if (!list.some((v) => String(v).toLowerCase() === value)) list.push(value);
    st.draft.remote[field] = list;
  }
  for (const [id, path] of [['s-hosts', 'remote.hosts'], ['s-users', 'remote.tailscaleUsers']]) {
    const field = $(`#${id}`);
    if (field) field.value = getPath(st.draft, path, []).join(', ');
  }
  if (clean) {
    st.devicesMsg = { text: `Allowing ${k.host} for ${k.login}…` };
    paintDevices();
    saveSettings().then(() => loadDevices(true));
  } else {
    st.devicesMsg = { text: 'Added to the lists below. Choose Save settings to keep it.' };
    say(st.devicesMsg.text);
    paintDevices();
    updateSettingsMsg();
  }
}

// ---- models ----
// Settings > Models shows the model and effort Codex and Claude Code agents start with, read from
// their own settings (GET /api/models). With "Let Pleni change the models Codex and Claude Code
// use" saved and on, on this computer, each tool's Save button changes them (POST /api/models with
// its `app`). Each tool's section keeps its own draft, apart from the other settings, and sends only
// what changed, with the tag it was shown.
const MODEL_OTHER = '__other';
const EFFORT_NAMES = { minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+[\]-]{0,99}$/;
const TYPE_NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const MAX_TYPE_TEXT = 300;
// What differs between the two tools' sections. `p` starts the id of each field.
const MODEL_APPS = {
  codex: { p: 'm', name: 'Codex', blank: 'Codex default', placeholder: 'For example gpt-6.1-sol' },
  claude: { p: 'mc', name: 'Claude Code', blank: 'Claude Code default', placeholder: 'For example opusplan' },
};

// Changes not saved yet are kept when a tool's files are as they were, unless `keep` is false
// (Look again).
async function loadModels(force, keep = true) {
  const st = S.set;
  const m = S.models;
  if (!st || !st.info || m.busy) return;
  const shown = S.view === 'settings' && (st.group === 'models' || st.group === 'orchestrator' || !!st.find);
  if (!force && (!shown || m.data)) return;
  m.busy = true;
  try {
    const before = {};
    for (const app of Object.keys(MODEL_APPS)) {
      const c = m.data && m.data[app];
      before[app] = { tag: c ? c.tag : null, dirty: keep && !!m.drafts[app] && Object.keys(modelChanges(app).out).length > 0 };
    }
    m.data = await getJson('/api/models');
    m.error = '';
    for (const app of Object.keys(MODEL_APPS)) {
      const c = m.data[app];
      if (!(before[app].dirty && c && c.ok && c.tag === before[app].tag)) m.drafts[app] = modelsDraft(c);
    }
  } catch (err) {
    m.error = plainError(err);
  } finally {
    m.busy = false;
  }
  for (const app of Object.keys(MODEL_APPS)) paintAppModels(app);
  paintOrchestratorModels();
}

// The values on the page: '' means the line is not there.
function modelsDraft(c) {
  if (!c || !c.ok) return null;
  const pick = (lines) => ({ model: (lines.model && lines.model.value) || '', effort: (lines.effort && lines.effort.value) || '' });
  const types = {};
  for (const t of c.types || []) if (!t.error) types[t.file] = pick(t);
  return { sergeant: pick(c.sergeant), worker: pick(c.worker), types, other: {}, add: { name: '', description: '', model: '' } };
}

// Always repaints: a menu the person changed shows its new choice, which the old markup does not.
function paintAppModels(app) {
  const box = $(`#models-${app}`);
  if (!box) return;
  painted.delete(box);
  setHtml(box, appModelsHtml(app));
}

function modelsCanChange(app) {
  const d = S.models.data;
  return !!(canControl() && d && d.edit && d.here && d[app] && d[app].ok);
}

function appModelsHtml(app) {
  const m = S.models;
  const a = MODEL_APPS[app];
  const again = `<button type="button" class="btn" id="${a.p}-again" data-models-app="${app}" data-models-act="again">Look again</button>`;
  if (!m.data) return m.error ? `<p class="help">Could not read this. ${esc(m.error)}</p>${again}` : '<p class="help">Loading…</p>';
  const c = m.data[app];
  const d = m.drafts[app];
  if (!c || !c.ok || !d) {
    const file = c && c.file ? `<p class="help">The file: <code>${esc(c.file)}</code></p>` : '';
    return `<p class="note">${esc((c && c.error) || `Pleni could not read ${a.name}'s settings.`)}</p>${file}${again}`;
  }
  const claude = app === 'claude';
  const why = !canControl()
    ? 'Sign in first to change these.'
    : !m.data.edit
      ? 'To change these here, tick the box above, then choose Save settings at the bottom of the page.'
      : !m.data.here
        ? 'Models cannot be changed from this page right now.'
        : '';
  const kept = c.found
    ? `${a.name} keeps these in <code>${esc(c.file)}</code>.`
    : `${a.name} has no settings file yet. Pleni makes <code>${esc(c.file)}</code> when you save.`;
  const list = claude
    ? " The menus offer Claude Code's short names, which always point at its newest models, and the models your sessions use."
    : c.listed
      ? ' The models are the ones Codex lists for you, so a new model shows up here once Codex knows it.'
      : ' Codex has not listed its models here yet, so Pleni offers the ones your sessions use. Open Codex once to get its list.';
  const sergeantModel = d.sergeant.model;
  const workerModel = d.worker.model || sergeantModel;
  const p = a.p;
  const out = [
    `<p class="note">${kept}${list}${why ? ` ${esc(why)}` : ''}</p>`,
    ...(Array.isArray(c.notes) ? c.notes : []).map((n) => `<p class="note"><strong>Heads up:</strong> ${esc(n)}</p>`),
    `<h3 class="sub-h">Sergeants and new ${claude ? 'sessions' : 'threads'}</h3>`,
    claude
      ? '<p class="help">Claude Code starts new sessions with these. Claude Code keeps an effort for each model.</p>'
      : '<p class="help">Codex starts new threads with these, and the relay wakes agents with them.</p>',
    modelsRowHtml(`${p}-sergeant-model`, 'Model', modelSelectHtml(app, `${p}-sergeant-model`, 'sergeant', d.sergeant.model, c.sergeant.model, a.blank), c.sergeant.model),
    claude && !sergeantModel
      ? modelsRowHtml(`${p}-sergeant-effort`, 'Effort', effortSelectHtml(app, `${p}-sergeant-effort`, 'sergeant', '', '', { editable: false }, a.blank), null, 'Pick a model first. Claude Code keeps an effort for each model.')
      : modelsRowHtml(`${p}-sergeant-effort`, 'Effort', effortSelectHtml(app, `${p}-sergeant-effort`, 'sergeant', sergeantModel, d.sergeant.effort, c.sergeant.effort, a.blank), c.sergeant.effort),
    '<h3 class="sub-h">Workers</h3>',
    claude
      ? "<p class=\"help\">A sergeant can pick the model and effort for each worker it starts. A worker gets this model when it does not. A worker that is a fork of its sergeant (a copy of its whole conversation) always runs on the sergeant's model.</p>"
      : '<p class="help">A sergeant can pick the model and effort for each worker it starts. A worker gets these when it does not.</p>',
    modelsRowHtml(`${p}-worker-model`, 'Model', modelSelectHtml(app, `${p}-worker-model`, 'worker', d.worker.model, c.worker.model, 'Same as its sergeant'), c.worker.model),
    claude
      ? "<div class=\"srow\"><span class=\"lbl\">Effort</span><p class=\"help\">Claude Code has no setting for this. A sergeant can pick the effort for each worker it starts. When it does not, the worker gets its type's effort, or else the sergeant's own.</p></div>"
      : modelsRowHtml(`${p}-worker-effort`, 'Effort', effortSelectHtml(app, `${p}-worker-effort`, 'worker', workerModel, d.worker.effort, c.worker.effort, 'The sergeant chooses'), c.worker.effort),
    '<h3 class="sub-h">Worker types</h3>',
    claude
      ? "<p class=\"help\">A sergeant picks a worker type by the kind of work. A model or effort the sergeant names when it starts the worker wins over the type's. Claude Code sees a change here within a few seconds.</p>"
      : "<p class=\"help\">A sergeant picks a worker type by the kind of work. The type's model wins over the sergeant's pick. The sergeant still chooses the effort, unless you set one here. A change here counts from the next worker a sergeant starts.</p>",
    modelTypesHtml(app, workerModel),
    modelAddHtml(app),
    '<div class="mbtns">' +
      `<button type="button" class="btn primary" id="${p}-save" data-models-app="${app}" data-models-act="save"${modelsCanChange(app) ? '' : ' disabled'}>Save to ${esc(a.name)}</button>${again}` +
      `<span id="${p}-msg" role="status">${modelsMsgHtml(app)}</span></div>`,
    claude
      ? '<p class="help">Claude Code reads these when a session starts. A session that is running keeps what it started with. Pleni keeps a copy of each file it changes in the backups folder next to its settings.</p>'
      : '<p class="help">Codex reads these when a thread starts, so new threads and the relay\'s wake-ups use them at once. A thread that is running keeps what it started with. Pleni keeps a copy of each file it changes in the backups folder next to its settings.</p>',
  ];
  return out.join('');
}

function modelsRowHtml(id, label, control, line, why) {
  const text = why || (line && !line.editable ? 'This line is written in a way Pleni does not change. Change it in the file.' : '');
  return `<div class="srow"><label for="${id}">${esc(label)}</label><div class="mpick">${control}</div>${text ? `<p class="help">${esc(text)}</p>` : ''}</div>`;
}

function modelChoiceText(app, x) {
  // "Opus, the newest" names itself already; "GPT-6.1 Sol (gpt-6.1-sol)" shows the name Codex uses.
  const named = !x.label || x.label.toLowerCase().startsWith(x.id.toLowerCase());
  const name = named ? x.label || x.id : `${x.label} (${x.id})`;
  return x.unlisted ? `${name}, which ${MODEL_APPS[app].name} does not list` : name;
}

// The models the tool lists for the account. Without such a list, the models on offer, and "Another
// model…", which opens a box to type any name.
function modelSelectHtml(app, id, field, value, line, blank) {
  const c = S.models.data[app];
  const choices = Array.isArray(c.models) ? c.models : [];
  const other = !c.listed && (!!S.models.drafts[app].other[field] || (!!value && !choices.some((x) => x.id === value)));
  const off = !modelsCanChange(app) || (line && !line.editable) ? ' disabled' : '';
  const opts = [
    `<option value=""${!value && !other ? ' selected' : ''}>${esc(blank)}</option>`,
    ...choices.map((x) => `<option value="${esc(x.id)}"${!other && x.id === value ? ' selected' : ''}>${esc(modelChoiceText(app, x))}</option>`),
    ...(c.listed ? [] : [`<option value="${MODEL_OTHER}"${other ? ' selected' : ''}>Another model…</option>`]),
  ];
  let html = `<select class="field" id="${id}" data-m-model="${esc(field)}"${off}>${opts.join('')}</select>`;
  if (other) {
    html +=
      `<label class="sr-only" for="${id}-other">Model name</label>` +
      `<input class="field" id="${id}-other" type="text" data-m-other="${esc(field)}" value="${esc(value)}" maxlength="100" placeholder="${esc(MODEL_APPS[app].placeholder)}" autocomplete="off" spellcheck="false"${off}>`;
  }
  return html;
}

// The levels the model takes when the tool lists them, else every level it knows.
function effortSelectHtml(app, id, field, model, value, line, blank, levelsFor = null) {
  const c = S.models.data[app];
  const known = (Array.isArray(c.models) ? c.models : []).find((x) => x.id === model);
  const all = levelsFor || (Array.isArray(c.efforts) ? c.efforts : []);
  const list = known && Array.isArray(known.efforts) && known.efforts.length ? known.efforts : all;
  const levels = value && !list.includes(value) ? [...list, value] : list;
  const off = !modelsCanChange(app) || (line && !line.editable) ? ' disabled' : '';
  const opts = [
    `<option value=""${value ? '' : ' selected'}>${esc(blank)}</option>`,
    ...levels.map((e) => `<option value="${esc(e)}"${e === value ? ' selected' : ''}>${esc(EFFORT_NAMES[e] || e)}</option>`),
  ];
  return `<select class="field" id="${id}" data-m-effort="${esc(field)}"${off}>${opts.join('')}</select>`;
}

function modelTypesHtml(app, workerModel) {
  const c = S.models.data[app];
  const p = MODEL_APPS[app].p;
  const types = Array.isArray(c.types) ? c.types : [];
  if (!types.length) return '<p class="help">No worker types yet. Add one below, for example one for coding and design work and one for easier tasks.</p>';
  const rows = types.map((t, i) => {
    const name = esc(t.name || t.file);
    if (t.error) return `<tr><td><span class="mname">${name}</span><span class="key">${esc(t.file)}</span></td><td colspan="3">${esc(t.error)}</td></tr>`;
    const slot = S.models.drafts[app].types[t.file];
    const field = `type:${t.file}`;
    const model = modelSelectHtml(app, `${p}-type-${i}-model`, field, slot.model, t.model, 'Same as other workers');
    const effort = effortSelectHtml(app, `${p}-type-${i}-effort`, field, slot.model || workerModel, slot.effort, t.effort, 'The sergeant chooses', c.typeEfforts || null);
    return (
      `<tr><td><span class="mname">${name}</span><span class="key">${esc(t.file)}</span></td><td data-label="When a sergeant uses it">${esc(t.description || '')}</td>` +
      `<td data-label="Model"><label class="sr-only" for="${p}-type-${i}-model">Model for ${name}</label><div class="mpick">${model}</div></td>` +
      `<td data-label="Effort"><label class="sr-only" for="${p}-type-${i}-effort">Effort for ${name}</label>${effort}</td></tr>`
    );
  });
  return (
    '<table class="edit mtypes"><thead><tr><th scope="col">Type</th><th scope="col">When a sergeant uses it</th>' +
    `<th scope="col">Model</th><th scope="col">Effort</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
  );
}

function modelAddHtml(app) {
  if (!modelsCanChange(app)) return '';
  const a = MODEL_APPS[app];
  const add = S.models.drafts[app].add;
  const p = a.p;
  // A repaint (a model picked in the box, say) keeps the box open.
  const box = $(`#${p}-add-box`);
  if (box) S.models.addOpen[app] = box.open;
  return (
    `<details class="smore" id="${p}-add-box"${S.models.addOpen[app] ? ' open' : ''}><summary>Add a worker type</summary>` +
    `<p class="help">Pleni makes a new file for it in ${esc(a.name)}'s agents folder. It never changes a file that is there already.</p>` +
    `<div class="srow"><label for="${p}-add-name">Name</label><div><input class="field" id="${p}-add-name" type="text" data-m-add="name" value="${esc(add.name)}" maxlength="40" placeholder="For example coder" autocomplete="off" spellcheck="false" aria-describedby="${p}-add-name-help"></div>` +
    `<p class="help" id="${p}-add-name-help">Small letters, digits, - and _.</p></div>` +
    `<div class="srow"><label for="${p}-add-description">When a sergeant uses it</label><div><input class="field" id="${p}-add-description" type="text" data-m-add="description" value="${esc(add.description)}" maxlength="${MAX_TYPE_TEXT}" placeholder="For example: coding and design work" autocomplete="off"></div></div>` +
    `<div class="srow"><label for="${p}-add-model">Model</label><div class="mpick">${modelSelectHtml(app, `${p}-add-model`, 'add', add.model, null, 'Same as other workers')}</div></div>` +
    `<div class="mbtns"><button type="button" class="btn" id="${p}-add" data-models-app="${app}" data-models-act="add">Add the worker type</button></div></details>`
  );
}

function modelsMsgHtml(app) {
  const msg = S.models.msgs[app];
  if (msg) return `<span class="saved ${msg.kind}">${esc(msg.text)}</span>`;
  if (S.models.drafts[app] && Object.keys(modelChanges(app).out).length) return `<span class="saved dirty">You have changes that are not saved to ${esc(MODEL_APPS[app].name)} yet.</span>`;
  return '';
}

function updateModelsMsg(app) {
  const el = $(`#${MODEL_APPS[app].p}-msg`);
  if (el) setHtml(el, modelsMsgHtml(app));
}

function modelSlot(app, field) {
  const d = S.models.drafts[app];
  if (field === 'sergeant' || field === 'worker' || field === 'add') return d[field];
  return field.startsWith('type:') ? d.types[field.slice('type:'.length)] : null;
}

function onModelsInput(app, el) {
  const m = S.models;
  const d = m.drafts[app];
  if (!d || !MODEL_APPS[app]) return;
  if (el.dataset.mModel) {
    const field = el.dataset.mModel;
    const slot = modelSlot(app, field);
    if (!slot) return;
    d.other[field] = el.value === MODEL_OTHER;
    slot.model = el.value === MODEL_OTHER ? '' : el.value;
    // Claude Code keeps an effort for each model, so the menu shows the one kept for this model.
    if (app === 'claude' && field === 'sergeant') slot.effort = (m.data.claude.modelEfforts || {})[slot.model] || '';
    m.msgs[app] = null;
    // The effort menu follows the model, and "Another model…" opens its box.
    paintAppModels(app);
    if (el.value === MODEL_OTHER) $(`#${el.id}-other`)?.focus();
    return;
  }
  if (el.dataset.mOther) {
    const slot = modelSlot(app, el.dataset.mOther);
    if (slot) slot.model = el.value.trim();
  } else if (el.dataset.mEffort) {
    const slot = modelSlot(app, el.dataset.mEffort);
    if (slot) slot.effort = el.value;
  } else if (el.dataset.mAdd) {
    d.add[el.dataset.mAdd] = el.value;
    return;
  } else {
    return;
  }
  m.msgs[app] = null;
  updateModelsMsg(app);
}

// What changed from what the tool has: { out: { sergeant?, worker?, types? }, bad: { id, text } |
// null }. null takes a value out. For Claude Code, the sergeant's effort is the one kept for the
// model picked, so it counts as changed only when it differs from that.
function modelChanges(app) {
  const c = S.models.data[app];
  const d = S.models.drafts[app];
  const p = MODEL_APPS[app].p;
  let bad = null;
  const diff = (field, slot, lines, idOf, keptEffort) => {
    const one = {};
    for (const what of ['model', 'effort']) {
      const line = lines[what];
      if (!line || !line.editable) continue;
      const now = String(slot[what] || '').trim();
      if (what === 'model' && d.other[field] && !now) bad = bad || { id: `${idOf('model')}-other`, text: 'Type the name of the model, or pick one from the list.' };
      else if (what === 'model' && now && !MODEL_ID.test(now)) bad = bad || { id: `${idOf('model')}-other`, text: 'A model name has only letters, digits and . - _ : / @ + [ ], up to 100 of them.' };
      const was = what === 'effort' && keptEffort !== undefined ? keptEffort : line.value || '';
      if (now !== was) one[what] = now || null;
    }
    return one;
  };
  const out = {};
  for (const who of ['sergeant', 'worker']) {
    const claudeEffort = app === 'claude' && who === 'sergeant';
    if (claudeEffort && !d.sergeant.model) {
      const one = diff(who, { model: d.sergeant.model }, { model: c.sergeant.model }, (what) => `${p}-${who}-${what}`);
      if (Object.keys(one).length) out[who] = one;
      continue;
    }
    const kept = claudeEffort ? (c.modelEfforts || {})[d.sergeant.model] || '' : undefined;
    const one = diff(who, d[who], c[who], (what) => `${p}-${who}-${what}`, kept);
    if (Object.keys(one).length) out[who] = one;
  }
  const types = [];
  (c.types || []).forEach((t, i) => {
    if (t.error || !d.types[t.file]) return;
    const one = diff(`type:${t.file}`, d.types[t.file], t, (what) => `${p}-type-${i}-${what}`);
    if (Object.keys(one).length) types.push({ file: t.file, ...one });
  });
  if (types.length) out.types = types;
  return { out, bad };
}

function modelsAction(app, act) {
  if (!MODEL_APPS[app]) return undefined;
  if (act === 'save') return saveModels(app);
  if (act === 'add') return addModelType(app);
  S.models.msgs[app] = null;
  return loadModels(true, false);
}

async function saveModels(app) {
  const d = S.models.drafts[app];
  if (!modelsCanChange(app) || !d) return;
  const { out, bad } = modelChanges(app);
  const name = MODEL_APPS[app].name;
  if (bad) {
    S.models.msgs[app] = { kind: 'err', text: `Not saved. ${bad.text}` };
    updateModelsMsg(app);
    $(`#${bad.id}`)?.focus();
    return;
  }
  if (!Object.keys(out).length) {
    S.models.msgs[app] = { kind: 'ok', text: `Nothing to save. ${name} has these already.` };
    updateModelsMsg(app);
    return;
  }
  await sendModels(app, out, (r) => {
    const copy = Array.isArray(r.backups) && r.backups.length ? ` A copy of the old file is in ${r.backups[0]}.` : '';
    const who = app === 'claude' ? 'New sessions use these now.' : "New threads and the relay's wake-ups use these now.";
    return `Saved to ${name}. ${who}${copy}`;
  });
}

async function addModelType(app) {
  const d = S.models.drafts[app];
  if (!modelsCanChange(app) || !d) return;
  const p = MODEL_APPS[app].p;
  const name = d.add.name.trim();
  const description = d.add.description.trim();
  const model = d.add.model.trim();
  const fail = (id, text) => {
    S.models.msgs[app] = { kind: 'err', text: `Not added. ${text}` };
    updateModelsMsg(app);
    $(`#${id}`)?.focus();
  };
  if (!TYPE_NAME.test(name)) return fail(`${p}-add-name`, 'A name starts with a small letter and has only small letters, digits, - and _.');
  if (!description) return fail(`${p}-add-description`, 'Say when a sergeant should use this worker type.');
  if (d.other.add && !model) return fail(`${p}-add-model-other`, 'Type the name of the model, or pick one from the list.');
  if (model && !MODEL_ID.test(model)) return fail(`${p}-add-model-other`, 'A model name has only letters, digits and . - _ : / @ + [ ], up to 100 of them.');
  const later = app === 'claude' ? 'Sergeants can use it within a few seconds.' : 'Sergeants can use it in threads that start from now on.';
  await sendModels(app, { add: { name, description, model: model || null } }, () => `Added the worker type ${name}. ${later}`);
}

async function sendModels(app, changes, done) {
  const m = S.models;
  m.msgs[app] = { kind: '', text: 'Saving…' };
  updateModelsMsg(app);
  let msg;
  try {
    const r = await postJson('/api/models', { app, tag: m.data[app].tag, ...changes });
    msg = { kind: 'ok', text: done(r || {}) };
  } catch (err) {
    msg = { kind: 'err', text: `Not saved. ${plainError(err)}` };
  }
  await loadModels(true);
  m.msgs[app] = msg;
  updateModelsMsg(app);
  say(msg.text);
}

async function loadSettings(force) {
  const st = settingsState();
  if (st.info && !force) {
    renderSettingsForm();
    return;
  }
  if (!st.info) setHtml($('#settings'), '<p class="empty">Loading settings…</p>');
  try {
    const info = await getJson('/api/settings');
    if (!info || typeof info.settings !== 'object') throw new Error('Pleni sent settings this page cannot read.');
    st.info = info;
    st.draft = clone(info.settings);
    st.error = null;
    S.roots = info.roots || S.roots;
    S.recentHours = info.settings.window ? info.settings.window.recentHours : S.recentHours;
  } catch (err) {
    st.error = plainError(err);
  }
  if (S.view === 'settings') renderSettingsForm();
  loadDevices(true);
  loadModels(false);
  loadHooks(true);
  loadRelay(true);
}

function getPath(obj, path, fallback) {
  let v = obj;
  for (const part of path.split('.')) v = v && typeof v === 'object' ? own(v, part) : undefined;
  return v === undefined ? fallback : v;
}

function setPath(obj, path, value) {
  const parts = path.split('.');
  let o = obj;
  for (const part of parts.slice(0, -1)) {
    if (!o[part] || typeof o[part] !== 'object') o[part] = {};
    o = o[part];
  }
  const lastKey = parts[parts.length - 1];
  if (value === undefined) delete o[lastKey];
  else o[lastKey] = value;
}

// Sets a map entry without letting a key such as "__proto__" touch the prototype.
function putEntry(map, key, value) {
  if (value) Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true });
  else delete map[key];
}

function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b || (a == null && b == null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!same(a[k], b[k])) return false;
  return true;
}

function desc(id, help) {
  return help ? ` aria-describedby="${id}-help"` : '';
}

function helpHtml(id, help) {
  return help ? `<p class="help" id="${id}-help">${esc(help)}</p>` : '';
}

function textRow(id, label, path, { help, max, placeholder, kind = 'text' } = {}) {
  const d = S.set.draft;
  let value = getPath(d, path, '');
  if (Array.isArray(value)) value = value.join(', ');
  return (
    `<div class="srow"><label for="${id}">${esc(label)}</label><div><input class="field" id="${id}" type="text" data-path="${path}" data-kind="${kind}"` +
    ` value="${esc(value ?? '')}"${max ? ` maxlength="${max}"` : ''}${placeholder ? ` placeholder="${esc(placeholder)}"` : ''} autocomplete="off" spellcheck="false"${desc(id, help)}></div>${helpHtml(id, help)}</div>`
  );
}

function numberRow(id, label, path, min, max, help) {
  const value = getPath(S.set.draft, path, '');
  return (
    `<div class="srow"><label for="${id}">${esc(label)}</label><div><input class="field num" id="${id}" type="number" inputmode="numeric" step="1"` +
    ` min="${min}" max="${max}" data-path="${path}" data-kind="int" value="${esc(value)}"${desc(id, help)}></div>${helpHtml(id, help)}</div>`
  );
}

function selectRow(id, label, path, options, help) {
  const value = getPath(S.set.draft, path, '');
  const opts = options.map(([v, text]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(text)}</option>`).join('');
  return `<div class="srow"><label for="${id}">${esc(label)}</label><div><select class="field" id="${id}" data-path="${path}" data-kind="text"${desc(id, help)}>${opts}</select></div>${helpHtml(id, help)}</div>`;
}

function checkRow(id, label, path, text, help) {
  const on = getPath(S.set.draft, path, false) === true;
  return (
    `<div class="srow"><span class="lbl" id="${id}-lbl">${esc(label)}</span><div class="checks"><label><input type="checkbox" id="${id}" data-path="${path}" data-kind="bool"${on ? ' checked' : ''}${desc(id, help)}>` +
    `${esc(text)}</label></div>${helpHtml(id, help)}</div>`
  );
}

function sourceRow(name, label, text, help) {
  const id = `s-src-${name}`;
  const roots = S.set.info.roots || {};
  // A Pleni server older than this page may not send a source yet; it shows its default then.
  const on = getPath(S.set.draft, `sources.${name}.enabled`, getPath(DEFAULTS, `sources.${name}.enabled`, false)) === true;
  const root = getPath(S.set.draft, `sources.${name}.root`, null);
  const auto = roots[name] ? `Automatic: ${roots[name]}` : 'Automatic';
  return (
    `<div class="srow"><span class="lbl" id="${id}-lbl">${esc(label)}</span><div class="src">` +
    `<div class="checks"><label><input type="checkbox" id="${id}-on" data-path="sources.${name}.enabled" data-kind="bool"${on ? ' checked' : ''}>${esc(text)}</label></div>` +
    `<label class="sr-only" for="${id}-root">${esc(label)} folder</label>` +
    `<input class="field" id="${id}-root" type="text" data-path="sources.${name}.root" data-kind="root" value="${esc(root || '')}" placeholder="${esc(auto)}" autocomplete="off" spellcheck="false"${desc(id, help)}>` +
    `</div>${helpHtml(id, help)}</div>`
  );
}

function claudeExtraRow() {
  const id = 's-src-claude-extra';
  const help = 'Reads headless or API-credit Claude Code sessions from extra CLAUDE_CONFIG_DIR folders (such as .claude-api). Read-only: Pleni never writes there or reads login files.';
  const raw = getPath(S.set.draft, 'sources.claude.roots', null);
  const autoList = Array.isArray(S.set.info?.roots?.claudeExtra) ? S.set.info.roots.claudeExtra : [];
  if (!Array.isArray(raw)) {
    const autoText = autoList.length
      ? autoList.map((e) => `Automatic: ${e.path} (${e.label || 'Console (API credits)'})`).join(', ')
      : 'Automatic: .claude-api in your home folder (Console (API credits))';
    return (
      `<div class="srow"><span class="lbl" id="${id}-lbl">Extra Claude Code folders</span><div class="src">` +
      `<p class="note">${esc(autoText)}</p>` +
      '<div class="roll-btns"><button type="button" class="btn" data-claude-root="add">Add another folder</button></div>' +
      `</div>${helpHtml(id, help)}</div>`
    );
  }
  const rows = raw.map((entry, i) => {
    const item = entry && typeof entry === 'object' ? entry : { path: String(entry || ''), label: 'Console (API credits)', billing: 'api' };
    const billing = item.billing === 'plan' ? 'plan' : 'api';
    const pid = `${id}-path-${i}`;
    const lid = `${id}-label-${i}`;
    const bid = `${id}-billing-${i}`;
    return (
      `<div class="claude-extra-item">` +
      `<label class="sr-only" for="${pid}">Extra Claude Code folder ${i + 1}</label>` +
      `<input class="field" id="${pid}" type="text" data-claude-extra="${i}" data-field="path" data-kind="extra-root" value="${esc(item.path || '')}" placeholder="C:\\Users\\ada\\.claude-api or /home/ada/.claude-api" autocomplete="off" spellcheck="false">` +
      `<div class="claude-extra-sub">` +
      `<label class="sr-only" for="${lid}">Label for folder ${i + 1}</label>` +
      `<input class="field" id="${lid}" type="text" data-claude-extra="${i}" data-field="label" value="${esc(item.label || '')}" maxlength="60" placeholder="Console (API credits)" autocomplete="off">` +
      `<label class="sr-only" for="${bid}">Billing kind for folder ${i + 1}</label>` +
      `<select class="field" id="${bid}" data-claude-extra="${i}" data-field="billing">` +
      `<option value="api"${billing === 'api' ? ' selected' : ''}>API credits (separate total)</option>` +
      `<option value="plan"${billing === 'plan' ? ' selected' : ''}>Ultra plan</option>` +
      `</select>` +
      `<button type="button" class="btn" data-claude-root="remove" data-index="${i}">Remove</button>` +
      `</div></div>`
    );
  }).join('');
  const empty = raw.length ? '' : '<p class="note">No extra Claude Code folders set.</p>';
  const addBtn = raw.length < 10 ? '<button type="button" class="btn" data-claude-root="add">Add another folder</button>' : '';
  return (
    `<div class="srow"><span class="lbl" id="${id}-lbl">Extra Claude Code folders</span><div class="src claude-extra-list">` +
    `${empty}${rows}` +
    `<div class="roll-btns">${addBtn}<button type="button" class="btn" data-claude-root="auto">Use automatic (.claude-api)</button></div>` +
    `</div>${helpHtml(id, help)}</div>`
  );
}

function claudeRootAction(act, idx) {
  const st = S.set;
  if (!st || !st.draft) return;
  if (!st.draft.sources) st.draft.sources = {};
  if (!st.draft.sources.claude) st.draft.sources.claude = { enabled: true, root: null, roots: null };
  if (act === 'auto') {
    st.draft.sources.claude.roots = null;
  } else if (act === 'add') {
    if (!Array.isArray(st.draft.sources.claude.roots)) {
      const autoList = Array.isArray(st.info?.roots?.claudeExtra) ? st.info.roots.claudeExtra : [];
      st.draft.sources.claude.roots = autoList.map((e) => ({
        path: e.path || '',
        label: e.label || 'Console (API credits)',
        billing: e.billing === 'plan' ? 'plan' : 'api',
      }));
    }
    if (st.draft.sources.claude.roots.length < 10) {
      st.draft.sources.claude.roots.push({ path: '', label: 'Console (API credits)', billing: 'api' });
    }
  } else if (act === 'remove' && Array.isArray(st.draft.sources.claude.roots)) {
    st.draft.sources.claude.roots.splice(idx, 1);
  }
  st.msg = null;
  renderSettingsForm();
  if (act === 'add' && Array.isArray(st.draft.sources.claude.roots)) {
    const last = st.draft.sources.claude.roots.length - 1;
    $(`#s-src-claude-extra-path-${last}`)?.focus();
  }
}

function peopleHtml() {
  const st = S.set;
  const people = st.draft.people && typeof st.draft.people === 'object' ? st.draft.people : {};
  const nodes = (st.info.nodes || []).filter((n) => n && typeof n.key === 'string');
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const q = st.search.trim().toLowerCase();
  const keys = Object.keys(people);
  if (q) {
    for (const n of nodes) {
      if (keys.length >= 60) break;
      if (!Object.hasOwn(people, n.key) && (String(n.title || '').toLowerCase().includes(q) || n.key.toLowerCase().includes(q))) keys.push(n.key);
    }
  }
  if (!keys.length) {
    return `<p class="note">${q ? 'No session matches that search.' : 'No names or roles are set. Search above to give a session a name or a role.'}</p>`;
  }
  const rows = keys.map((key) => {
    const entry = own(people, key) || {};
    const kind = key === 'you' ? 'person' : key.startsWith('project:') ? 'project' : 'session';
    const n = byKey.get(key) || { key, title: '', platform: key.split(':')[0], kind };
    const title = n.title || keyName(key);
    const role = ROLE_OPTIONS.map(([v, text]) => `<option value="${v}"${(entry.role || '') === v ? ' selected' : ''}>${esc(text)}</option>`).join('');
    return (
      `<tr><td><div class="who">${markHtml(n, 'small')}<span>${esc(title)}<span class="key">${esc(key)}</span></span></div></td>` +
      `<td><input class="field" type="text" data-person="${esc(key)}" data-field="label" value="${esc(entry.label || '')}" maxlength="80" placeholder="${esc(title)}" aria-label="${esc(`Name for ${title}`)}" autocomplete="off"></td>` +
      `<td><select class="field" data-person="${esc(key)}" data-field="role" aria-label="${esc(`Role for ${title}`)}">${role}</select></td></tr>`
    );
  });
  return `<table class="edit"><thead><tr><th scope="col">Session</th><th scope="col">Show it as</th><th scope="col">Role</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function projectsHtml() {
  const st = S.set;
  const projects = st.draft.projects && typeof st.draft.projects === 'object' ? st.draft.projects : {};
  const names = new Set(Object.keys(projects));
  for (const n of st.info.nodes || []) if (n && typeof n.key === 'string' && n.key.startsWith('project:')) names.add(n.key.slice(8));
  if (S.index) for (const n of S.index.nodes) if (n.project) names.add(n.project);
  const list = [...names].filter(Boolean).sort((a, b) => a.localeCompare(b)).slice(0, 200);
  if (!list.length) return '<p class="note">No projects yet. They appear here once Pleni finds sessions.</p>';
  const rows = list.map((name) => {
    const entry = own(projects, name) || {};
    return (
      `<tr><td>${esc(name)}</td>` +
      `<td><input class="field" type="text" data-project="${esc(name)}" data-field="label" value="${esc(entry.label || '')}" maxlength="80" placeholder="${esc(name)}" aria-label="${esc(`Name for project ${name}`)}" autocomplete="off"></td>` +
      `<td><input type="checkbox" data-project="${esc(name)}" data-field="hidden"${entry.hidden ? ' checked' : ''} aria-label="${esc(`Hide project ${name}`)}"></td></tr>`
    );
  });
  return `<table class="edit"><thead><tr><th scope="col">Project folder</th><th scope="col">Show it as</th><th scope="col">Hide</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// ---- ranks by model ----

// Every model the sessions on the page use, by its exact name in small letters, with how many
// sessions use it.
function pageModels() {
  const byId = new Map();
  for (const n of S.index ? S.index.nodes : []) {
    if (!isSession(n) || typeof n.model !== 'string' || !n.model) continue;
    const id = n.model.toLowerCase();
    const m = byId.get(id) || { id, label: n.modelLabel || prettyModel(n.model) || id, count: 0 };
    m.count++;
    byId.set(id, m);
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

// A model name Pleni can keep in a list of words: short enough, with no spaces.
const keepable = (id) => id.length <= MAX_TIER_WORD && !/[\s\p{Cc}]/u.test(id);

function tierList(tier) {
  const list = getPath(S.set.draft, `modelTiers.${tier}`, []);
  return Array.isArray(list) ? list.filter((w) => typeof w === 'string').map((w) => w.toLowerCase()) : [];
}

// The rank picked for one model: 'senior', 'junior', or '' (Automatic).
function modelPick(id) {
  if (tierList('senior').includes(id)) return 'senior';
  if (tierList('junior').includes(id)) return 'junior';
  return '';
}

// What Automatic gives a model, the way modelTier in src/model.js works it out: the first senior
// word that is a whole word of its name, else the first junior word. Its own name is left out.
function autoTier(id) {
  for (const tier of ['senior', 'junior']) {
    const word = tierList(tier).find((w) => w !== id && hasWord(id, w));
    if (word) return { tier, word };
  }
  return { tier: null, word: null };
}

// The same whole-word test as hasWord in src/model.js. Keep the two in step.
function hasWord(name, word) {
  if (!word) return false;
  const edge = (ch) => ch === undefined || !/[a-z0-9]/.test(ch);
  for (let i = name.indexOf(word); i !== -1; i = name.indexOf(word, i + 1)) {
    if (edge(name[i - 1]) && edge(name[i + word.length])) return true;
  }
  return false;
}

function modelsHtml() {
  const models = pageModels();
  if (!models.length) return '<p class="note">No models yet. They show up here once Pleni finds sessions.</p>';
  const labels = new Map();
  for (const m of models) labels.set(m.label, (labels.get(m.label) || 0) + 1);
  const rows = models.map((m, i) => {
    const hint = `s-model-${i}-auto`;
    const auto = autoTier(m.id);
    const autoText = `Automatic: ${auto.tier === 'senior' ? 'Specialist' : 'Private'} (${auto.word ? `matches ${auto.word}` : 'no word matches'})`;
    // Two models with the same label are told apart by their names.
    const name = labels.get(m.label) > 1 ? `${m.label} (${m.id})` : m.label;
    const pick = modelPick(m.id);
    const opts = TIER_OPTIONS.map(([v, text]) => `<option value="${v}"${v === pick ? ' selected' : ''}>${esc(text)}</option>`).join('');
    const control = keepable(m.id)
      ? `<select class="field" data-model="${esc(m.id)}" aria-label="${esc(`Rank for ${name}`)}" aria-describedby="${hint}">${opts}</select>`
      : '<span class="quiet">This name is too long to pick here. Use the words below.</span>';
    return (
      `<tr><td><span class="mname">${esc(m.label)}</span>${m.label === m.id ? '' : `<span class="key">${esc(m.id)}</span>`}</td>` +
      `<td class="n">${m.count}</td><td>${control}<span class="auto" id="${hint}">${esc(autoText)}</span></td></tr>`
    );
  });
  return `<table class="edit models"><thead><tr><th scope="col">Model</th><th scope="col">Sessions</th><th scope="col">Rank</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// Kept current as sessions come and go, but not while one of its menus is in use: that would close
// the open list. It catches up once focus moves on.
function paintModels() {
  const box = $('#model-rows');
  if (!box || !S.set || !S.set.draft || box.contains(document.activeElement)) return;
  setHtml(box, modelsHtml());
}

// A rank picked for one model: its exact name goes into that list and out of the other, and
// Automatic takes it out of both. The word fields show the same lists, so they change too.
function pickModelTier(id, tier) {
  const d = S.set.draft;
  if (!d.modelTiers || typeof d.modelTiers !== 'object') d.modelTiers = {};
  for (const name of ['senior', 'junior']) {
    const list = (Array.isArray(d.modelTiers[name]) ? d.modelTiers[name] : []).filter((w) => String(w).toLowerCase() !== id);
    if (name === tier) list.push(id);
    d.modelTiers[name] = list;
    const field = $(`#s-${name}`);
    if (field) {
      clearFieldError(field);
      field.value = list.join(', ');
    }
  }
}

function settingsMsgHtml() {
  const st = S.set;
  if (st.msg) return `<span class="saved ${st.msg.kind}">${esc(st.msg.text)}</span>`;
  if (st.info && !same(st.draft, st.info.settings)) return '<span class="saved dirty">You have changes that are not saved yet.</span>';
  return '';
}

function renderSettingsForm() {
  const st = S.set;
  if (!st) return;
  if (st.error && !st.info) {
    setHtml($('#settings'), `<p class="empty">Could not load the settings. ${esc(st.error)}</p><button type="button" class="btn" id="s-retry">Try again</button>`);
    return;
  }
  if (!st.info || !st.draft) return;
  st.control = canControl();
  const theme = storedTheme() || 'system';
  const group = (id, intro, body) =>
    `<div role="tabpanel" class="sgroup" id="spanel-${id}" aria-labelledby="stab-${id}" data-name="${groupName(id)}"><p class="sgroup-intro">${intro}</p>${body}</div>`;
  const html = `<form class="settings" id="settings-form" novalidate>
    <div class="sbar"><div class="tabs stabs" role="tablist" aria-label="Groups of settings">${SETTINGS_GROUPS.map(([id, label]) =>
      `<button type="button" role="tab" id="stab-${id}" data-stab="${id}" aria-controls="spanel-${id}" aria-selected="false" tabindex="-1">${label}</button>`).join('')}</div>
      <label class="page-find"><span class="sr-only">Find a setting</span><input id="s-find" type="search" value="${esc(st.find || '')}" placeholder="Find a setting" autocomplete="off" spellcheck="false" aria-keyshortcuts="/" aria-describedby="s-find-msg"></label></div>
    <p class="sfind-msg" id="s-find-msg" role="status"></p>
    ${group('orchestrator', hasRelay() ? 'Your OpenAI planner and coordinator, the subscription relay, and Claude Code question hooks.' : 'Your AI tools, and answering Claude Code’s questions from here.', `
    ${hasRelay() && guideDismissed() ? '<p class="note"><button type="button" class="btn" data-guide-show>Show setup guide</button></p>' : guideHtml('orchestrator')}
    ${hasRelay() ? `<section class="panel" aria-labelledby="s-h-orchestrator" data-find="orchestrator planner coordinator openai codex model effort gpt-5.4 gpt-5.4-mini gpt-5.3-codex o3 o4-mini"><h2 id="s-h-orchestrator">OpenAI Planner &amp; Coordinator</h2>
      <p class="note">Choose the OpenAI models and effort levels for your HQ planner and coordinator.</p>
      ${orchestratorCardHtml()}
    </section>` : ''}
    <section class="panel" aria-labelledby="s-h-relay" data-find="relay subscription mailbox mailboxes hq codex claude antigravity grok start stop halt clear"><h2 id="s-h-relay">Subscription Relay</h2>
      ${hasRelay() ? '<p class="note">Starts and watches the relay for HQ and the four subscription-lab mailboxes under <code>./mailboxes/</code>.</p>' : ''}
      <div id="relay-status-box">${relayStatusHtml()}</div>
    </section>
    <section class="panel" aria-labelledby="s-h-answers" data-find="answer answers question questions plan approve permission allow deny hooks connect claude code wait"><h2 id="s-h-answers">Answer questions</h2>
      <p class="note">Answer a Claude Code session's questions, approve its plans and allow or deny its tools here, instead of in its own window. Turn it on for a session in its side panel.</p>
      <div id="hooks-box">${hooksHtml()}</div>
      ${numberRow('s-answer-wait', 'Hold a question for', 'answers.waitMinutes', 1, 60, 'Minutes. Then the session asks in its own window again.')}
    </section>`)}
    ${group('basics', 'Your name, how the page looks, and which sessions it shows.', `
    <section class="panel" aria-labelledby="s-h-you" data-find="colors colours dark light mode titles military company folders watch read-only hide tasks chat merge relay"><h2 id="s-h-you">You and the map</h2>
      ${textRow('s-name', 'Your name', 'displayName', { help: 'Shown on the top tile of the map.', max: 40 })}
      <div class="srow"><label for="s-theme">Theme</label><div><select class="field" id="s-theme" data-local="theme" aria-describedby="s-theme-help">
        <option value="system"${theme === 'system' ? ' selected' : ''}>Match this computer</option>
        <option value="dark"${theme === 'dark' ? ' selected' : ''}>Dark</option>
        <option value="light"${theme === 'light' ? ' selected' : ''}>Light</option>
      </select></div><p class="help" id="s-theme-help">Kept in this browser only. It changes right away.</p></div>
      ${selectRow('s-titles', 'Rank words', 'titles', [['plain', 'Plain: Lead and Agent (plus Superintendent and Coordinator for those roles)'], ['military', 'Military: General, Colonel, Sergeant, Specialist, Private'], ['company', 'Company: Owner, Vice President, Manager, Supervisor, Worker']], 'The words used for ranks on the tiles.')}
      ${selectRow('s-group', 'Group sessions', 'groupBy', [['none', 'Not at all'], ['project', 'By project folder']], 'By project folder puts a folder tile between you and its sessions.')}
      ${checkRow('s-tooltiles', 'AI tool tiles', 'toolTiles', 'Show a tile for each AI tool, with its sessions under it', 'The AI tools button on the Map does the same. While it is on, sessions group by AI tool instead of by folder, and the relay stays on the map.')}
      ${checkRow('s-watchonly', 'Watch-only mode', 'watchOnly', 'Hide Tasks, Dispatch, Chat, Open in PowerShell, New agent, Answer questions, and Merge buttons', 'Keeps Pleni focused on watching your sessions, their spawned helpers, and live hand-offs.')}
    </section>
    <section class="panel" aria-labelledby="s-h-show" data-find="snippets text privacy hours days time window old finished stuck idle reviewers"><h2 id="s-h-show">What the page shows</h2>
      <div class="srow" role="radiogroup" aria-labelledby="s-content-lbl" aria-describedby="s-content-help"><span class="lbl" id="s-content-lbl">Session text</span><div class="checks">
        <label><input type="radio" name="s-content" id="s-content-snippets" data-path="content" data-kind="text" value="snippets"${getPath(st.draft, 'content', 'snippets') === 'snippets' ? ' checked' : ''}>Short snippets of what sessions say and do</label>
        <label><input type="radio" name="s-content" id="s-content-none" data-path="content" data-kind="text" value="none"${getPath(st.draft, 'content', '') === 'none' ? ' checked' : ''}>Only tool names and states</label>
      </div><p class="help" id="s-content-help">Snippets stay on this computer either way.</p></div>
      ${numberRow('s-recent', 'Show sessions from the last', 'window.recentHours', 1, 720, 'Hours. Older sessions are left off the page.')}
      <details class="smore"><summary>More choices</summary>
        ${numberRow('s-active', 'Finished, for', 'window.activeMinutes', 1, 240, 'Minutes. A session that finished its turn this recently shows "Finished".')}
        ${numberRow('s-stale', 'Call a turn stuck after', 'window.staleMinutes', 5, 1440, 'Minutes. A turn whose file has not moved for this long counts as idle.')}
        ${checkRow('s-reviewers', 'Reviewers', 'showReviewers', 'Show the automatic reviewers that Codex starts', '')}
      </details>
    </section>`)}
    ${group('team', 'Names, roles, projects and ranks by model.', `
    <section class="panel" aria-labelledby="s-h-people" data-find="rename role roles hide hidden show unhide sessions agents"><h2 id="s-h-people">Names and roles</h2>
      <div class="srow"><label for="s-people-search">Find a session</label><div><input class="field" id="s-people-search" type="search" value="${esc(st.search)}" placeholder="Search by name" autocomplete="off" aria-describedby="s-people-search-help"></div>
      <p class="help" id="s-people-search-help">Give a session a shorter name, set its role, or hide it. Hidden sessions are listed here.</p></div>
      <div id="people-rows">${peopleHtml()}</div>
    </section>
    <section class="panel" aria-labelledby="s-h-projects" data-find="folders rename hide"><h2 id="s-h-projects">Projects</h2>
      <p class="note">Give a project folder a shorter name, or hide all of its sessions.</p>
      <div id="project-rows">${projectsHtml()}</div>
    </section>
    <section class="panel" aria-labelledby="s-h-tiers" data-find="models senior junior specialist private"><h2 id="s-h-tiers">Ranks by model</h2>
      <p class="note">Pick the rank for each model. In the Military titles, workers on a senior model are Specialists and the rest are Privates. Leaders keep their own ranks.</p>
      <div id="model-rows">${modelsHtml()}</div>
      <details class="smore"><summary>Words that set the rank</summary>
        <p class="note">A model on Automatic gets its rank from these words. A rank you pick above always wins.</p>
        ${textRow('s-senior', 'Senior words', 'modelTiers.senior', { kind: 'words', help: 'A model whose name has any of these words is senior. Separate the words with commas.' })}
        ${textRow('s-junior', 'Junior words', 'modelTiers.junior', { kind: 'words', help: 'A model whose name has any of these words is junior. Senior words are checked first.' })}
      </details>
    </section>`)}
    ${group('models', 'The model and effort your Codex and Claude Code agents start with.', `
    <section class="panel" aria-labelledby="s-h-models" data-find="models model effort change edit"><h2 id="s-h-models">Change models</h2>
      ${checkRow('s-models-edit', 'Change models', 'models.edit', 'Let Pleni change the models Codex and Claude Code use', 'Pleni then changes only the model and effort lines in their settings, after you choose Save in a section below, and keeps a copy of the old file first.')}
    </section>
    <section class="panel" aria-labelledby="s-h-codex-models" data-find="models model effort reasoning codex sergeant sergeants worker workers types astra sol luna config"><h2 id="s-h-codex-models">Codex</h2>
      <div id="models-codex" data-models="codex">${appModelsHtml('codex')}</div>
    </section>
    <section class="panel" aria-labelledby="s-h-claude-models" data-find="models model effort claude code opus sonnet haiku fable sergeant sergeants worker workers types agents settings"><h2 id="s-h-claude-models">Claude Code</h2>
      <div id="models-claude" data-models="claude">${appModelsHtml('claude')}</div>
    </section>`)}
    ${group('sources', 'Which tools Pleni reads, and where their files are.', `
    <section class="panel" aria-labelledby="s-h-where" data-find="folders paths sources read claude console api credits codex grok grokbot bot antigravity agy desktop"><h2 id="s-h-where">Where Pleni looks</h2>
      ${sourceRow('claude', 'Claude Code', 'Read Claude Code sessions', 'Leave the folder empty to use CLAUDE_CONFIG_DIR, or the .claude folder in your home folder (labelled Ultra plan).')}
      ${claudeExtraRow()}
      ${sourceRow('claudeDesktop', 'Claude desktop app', 'Read session names from the Claude desktop app', 'Gives desktop sessions the names you see in the app.')}
      ${sourceRow('codex', 'Codex', 'Read Codex threads', 'Leave the folder empty to use CODEX_HOME, or the .codex folder in your home folder.')}
      ${sourceRow('grok', 'Grok', 'Read Grok sessions', "Pleni reads Grok's session logs in this folder.")}
      ${sourceRow('grokbot', 'Grok Bot', 'Read Grok Bot sessions', 'Leave the folder empty to use the Grok Bot desktop app folder. Pleni reads only its cached bot list and recent chat copies in sand-client-persistence, never your login or secret files.')}
      ${sourceRow('antigravity', 'Antigravity CLI', 'Read Antigravity CLI sessions', 'Leave the folder empty to use .gemini/antigravity-cli in your home folder. Pleni reads the chat logs in its brain folder, two small lists in its cache folder and its prompt history, never your login or settings.')}
    </section>
    <section class="panel" aria-labelledby="s-h-github" data-find="github gh pull requests checks reviews merge internet network live status"><h2 id="s-h-github">GitHub</h2>
      ${checkRow('s-gh-live', 'Live GitHub status', 'github.live', 'Ask GitHub about pull requests', 'Shows checks, reviews, and whether each pull request can be merged, on the Pull requests page. Pleni runs the GitHub CLI (gh) on this computer to ask GitHub, with your own gh sign-in, about once a minute while that page is open. It asks only about the repositories your sessions work in. Needs gh: install it from cli.github.com, then run gh auth login.')}
      ${checkRow('s-gh-merge', 'Merge button', 'github.merge', 'Show the Merge button', 'Lets you merge a pull request from the Pull requests page, after you confirm, when every check passes and GitHub says it is ready.')}
      ${selectRow('s-gh-method', 'How to merge', 'github.mergeMethod', [['squash', 'Squash and merge'], ['merge', 'Create a merge commit'], ['rebase', 'Rebase and merge']], 'The same choices as the Merge button on GitHub. Your repository must allow the one you pick.')}
    </section>`)}
    ${group('alerts', 'What Pleni points out to you.', `
    <section class="panel" aria-labelledby="s-h-alerts" data-find="alerts notifications pop-ups popups watch stopped questions errors"><h2 id="s-h-alerts">Needs you</h2>
      <p class="note">Questions, errors, notes for you, the relay's alerts, and watched tiles that stop working show under Needs you. To watch a tile, open it and tick Tell me if this stops working.</p>
      ${numberRow('s-stopped', 'Call a watched tile stopped after', 'alerts.stoppedMinutes', 1, 1440, 'Minutes without any work.')}
      ${alertsRowHtml()}
    </section>`)}
    ${group('devices', 'Opening Pleni on your phone or another computer, and where its settings are kept.', `
    ${canControl() ? `<section class="panel" aria-labelledby="s-h-password" data-find="password sign in phone tablet laptop wrong tries lock"><h2 id="s-h-password">Password</h2>
      <div id="password-box">${passwordHtml()}</div><p class="roll-msg" id="pw-msg" role="status"></p>
    </section>
    <section class="panel" aria-labelledby="s-h-wifi" data-find="wifi wi-fi home network lan phone tablet laptop qr code scan address"><h2 id="s-h-wifi">On this Wi-Fi</h2>
      <div id="wifi-box">${wifiHtml()}</div>
    </section>
    <section class="panel" aria-labelledby="s-h-signed" data-find="signed in devices sign out remove lost phone"><h2 id="s-h-signed">Signed-in devices</h2>
      <div id="signed-box">${signedHtml()}</div>
    </section>` : ''}
    <section class="panel" aria-labelledby="s-h-link" data-find="address url link bookmark key sign in out phone laptop chrome allow tailscale"><h2 id="s-h-link">${LOCAL_PAGE ? 'Through Tailscale' : 'This device'}</h2>
      <div id="devices-box">${devicesHtml()}</div>
    </section>
    ${canControl() ? `<section class="panel" aria-labelledby="s-h-remote" data-find="phone tablet laptop remote tailscale proxy port host login"><h2 id="s-h-remote">Allowed through Tailscale</h2>
      <p class="note">Through Tailscale, Pleni only lets in the host names and Tailscale logins listed here. <b>Allow</b> above fills both in for you.</p>
      ${textRow('s-hosts', 'Allowed host names', 'remote.hosts', { kind: 'words', placeholder: 'pleni.example.ts.net', help: 'Separate names with commas. Up to 20.' })}
      ${textRow('s-users', 'Allowed Tailscale logins', 'remote.tailscaleUsers', { kind: 'words', placeholder: 'ada@example.com', help: 'Separate logins with commas. Up to 20.' })}
      ${numberRow('s-port', 'Port', 'port', 1024, 65535, 'Pleni uses a new port the next time it starts.')}
    </section>` : ''}
    ${st.info.file ? `<section class="panel" aria-labelledby="s-h-file" data-find="file json saved where"><h2 id="s-h-file">Settings file</h2><p class="note">Saved on this computer in <code>${esc(st.info.file)}</code>.</p></section>` : ''}`)}
    <div class="btnrow">
      <button type="submit" class="btn primary" id="s-save">Save settings</button>
      <button type="button" class="btn" id="s-undo">Undo changes</button>
      <button type="button" class="btn" id="s-defaults">Restore defaults</button>
      <span id="s-msg" role="status" tabindex="-1">${settingsMsgHtml()}</span>
    </div>
  </form>`;
  // Always repaint: typing changes the fields without changing the last painted markup, so after
  // "Undo changes" the markup can match while the fields still show the undone edits.
  const box = $('#settings');
  painted.delete(box);
  setHtml(box, html);
  applySettingsView();
  updateSettingsMsg();
}

function groupName(id) {
  const g = SETTINGS_GROUPS.find((x) => x[0] === id);
  return g ? g[1] : '';
}

// An address such as #/settings/alerts opens that group.
function pickSettingsGroupFromHash() {
  const id = location.hash.replace(/^#\/?/, '').split(/[/?]/)[1];
  if (!groupName(id)) return;
  const st = settingsState();
  st.group = id;
  st.find = '';
}

function selectSettingsGroup(id, focus) {
  const st = S.set;
  if (!st || !groupName(id)) return;
  st.group = id;
  st.find = '';
  const find = $('#s-find');
  if (find) find.value = '';
  history.replaceState(null, '', `#/settings/${id}`);
  applySettingsView();
  if (id === 'orchestrator') {
    loadRelay(true);
    loadHooks(true);
    loadModels(false);
  }
  if (id === 'devices') loadDevices(true);
  if (id === 'models') loadModels(true);
  if (focus) $(`#stab-${id}`).focus();
}

// The text the Find box looks through: a section's group, heading, notes and rows, plus a few
// extra words. Not the names in its tables, so it finds settings rather than sessions.
function findText(sec) {
  const parts = [sec.closest('.sgroup').dataset.name, sec.dataset.find || ''];
  for (const el of $$('h2, .note, summary, .srow', sec)) parts.push(el.textContent);
  return parts.join(' ');
}

// Shows the open group or, while the Find box has words in it, every section that has them all.
function applySettingsView() {
  const st = S.set;
  const form = $('#settings-form');
  if (!st || !form) return;
  const words = st.find.split(/\s+/).filter(Boolean);
  const finding = words.length > 0;
  // Each word must start a word in the text, so "port" finds Port but not "reports".
  const tests = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')}`, 'iu'));
  const has = (text) => tests.every((re) => re.test(text));
  form.classList.toggle('finding', finding);
  $('.stabs', form).hidden = finding;
  let found = 0;
  for (const panel of $$('.sgroup', form)) {
    let any = false;
    for (const sec of $$('section', panel)) {
      const hit = finding && has(findText(sec));
      sec.hidden = finding && !hit;
      for (const row of $$('.srow', sec)) row.classList.toggle('found', hit && has(row.textContent));
      for (const more of $$('details', sec)) if (hit && has(more.textContent)) more.open = true;
      if (hit) {
        any = true;
        found += 1;
      }
    }
    panel.hidden = finding ? !any : panel.id !== `spanel-${st.group}`;
  }
  for (const tab of $$('[data-stab]', form)) {
    const on = tab.dataset.stab === st.group;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  let said = '';
  if (finding) {
    said = found
      ? `${plural(found, 'section has', 'sections have')} what you typed. Clear the box to see the groups again.`
      : 'No setting has what you typed. Try a shorter word, or clear the box to see the groups.';
  }
  setText($('#s-find-msg'), said);
}

// A bad field may sit in another group, under a search, or in a closed More choices box.
function revealSetting(el) {
  const panel = el.closest('.sgroup');
  if (panel && (panel.hidden || el.closest('section[hidden]'))) selectSettingsGroup(panel.id.slice('spanel-'.length), false);
  for (let more = el.closest('details'); more; more = more.parentElement.closest('details')) more.open = true;
}

// The groups that hold a field marked in red, for the message under the form.
function badGroups(problems) {
  const ids = new Set(problems.map(({ el }) => (el.closest('.sgroup') || { id: '' }).id.slice('spanel-'.length)));
  return SETTINGS_GROUPS.filter(([id]) => ids.has(id)).map(([, name]) => name);
}

function markBadTabs() {
  for (const tab of $$('#settings-form [data-stab]')) {
    tab.classList.toggle('bad', !!$(`#spanel-${tab.dataset.stab} [aria-invalid="true"]`));
  }
}

// What became of the changes, in the row that saves them. The row stays in sight while there is
// something to save or to say, and waits at the end of the page otherwise.
function updateSettingsMsg() {
  const el = $('#s-msg');
  if (!el) return;
  setHtml(el, settingsMsgHtml());
  const st = S.set;
  const changed = !!st.info && !same(st.draft, st.info.settings);
  const row = el.closest('.btnrow');
  const from = document.activeElement;
  row.classList.toggle('on', changed || !!st.msg);
  for (const b of $$('#s-save, #s-undo', row)) b.hidden = !changed;
  // The button that was used is gone now that nothing is left to save.
  if (from && from.hidden && row.contains(from)) el.focus({ preventScroll: true });
}

function readValue(el) {
  const v = el.value;
  switch (el.dataset.kind) {
    case 'bool':
      return el.checked;
    case 'int':
      return v.trim() === '' ? undefined : Number(v);
    case 'words':
      return [...new Set(v.split(/[\s,]+/).map((w) => w.trim().toLowerCase()).filter(Boolean))];
    case 'root':
      return v.trim() || null;
    default:
      return v;
  }
}

function onSettingsInput(el) {
  const st = S.set;
  if (!st || !st.draft) return;
  const modelsBox = el.closest('[data-models]');
  if (modelsBox) {
    onModelsInput(modelsBox.dataset.models, el);
    return;
  }
  if (el.id === 's-people-search') {
    st.search = el.value;
    setHtml($('#people-rows'), peopleHtml());
    return;
  }
  if (el.id === 's-find') {
    st.find = el.value;
    applySettingsView();
    loadModels(false);
    loadRelay(false);
    loadHooks(false);
    return;
  }
  if (el.dataset.local === 'theme') {
    setTheme(el.value);
    return;
  }
  if (el.dataset.local === 'alerts') {
    setAlerts(el);
    return;
  }
  if (el.dataset.orchSelect) {
    const wrap = $(`#${el.id}-custom-wrap`);
    const customEl = $(`#${el.id}-custom`);
    clearFieldError(el);
    clearFieldError(customEl);
    const isCustom = el.value === DISPATCH_WORKER_OTHER;
    if (wrap) wrap.hidden = !isCustom;
    if (isCustom && customEl) customEl.focus();
    const val = isCustom ? (customEl ? customEl.value.trim() : '') : el.value;
    setPath(st.draft, el.dataset.orchSelect, val);
    S.relay.orchMsg = null;
    paintOrchMsg();
  } else if (el.dataset.orchCustom) {
    clearFieldError(el);
    setPath(st.draft, el.dataset.orchCustom, el.value.trim());
    S.relay.orchMsg = null;
    paintOrchMsg();
  } else if (el.dataset.claudeExtra !== undefined) {
    clearFieldError(el);
    const list = getPath(st.draft, 'sources.claude.roots', null);
    const idx = Number(el.dataset.claudeExtra);
    if (Array.isArray(list) && list[idx]) {
      const f = el.dataset.field;
      if (f === 'path') list[idx].path = el.value.trim();
      else if (f === 'label') list[idx].label = el.value;
      else if (f === 'billing') list[idx].billing = el.value === 'plan' ? 'plan' : 'api';
    }
  } else if (el.dataset.path) {
    if (el.type === 'radio' && !el.checked) return;
    clearFieldError(el);
    setPath(st.draft, el.dataset.path, readValue(el));
    if (el.dataset.path.startsWith('modelTiers.')) paintModels();
    if (el.dataset.path.startsWith('orchestrator.')) {
      S.relay.orchMsg = null;
      paintOrchMsg();
    }
  } else if (el.dataset.model) {
    pickModelTier(el.dataset.model, el.value);
  } else if (el.dataset.person) {
    if (!st.draft.people || typeof st.draft.people !== 'object') st.draft.people = {};
    editEntry(st.draft.people, el.dataset.person, el);
  } else if (el.dataset.project) {
    if (!st.draft.projects || typeof st.draft.projects !== 'object') st.draft.projects = {};
    editEntry(st.draft.projects, el.dataset.project, el);
  } else {
    return;
  }
  st.msg = null;
  updateSettingsMsg();
}

// One person or project entry; an entry with nothing left in it is removed.
function editEntry(map, key, el) {
  const entry = { ...(own(map, key) || {}) };
  const field = el.dataset.field;
  if (field === 'label') {
    const label = el.value.trim();
    if (label) entry.label = label;
    else delete entry.label;
  } else if (field === 'role') {
    if (el.value) entry.role = el.value;
    else delete entry.role;
  } else if (field === 'hidden') {
    if (el.checked) entry.hidden = true;
    else delete entry.hidden;
  }
  putEntry(map, key, Object.keys(entry).length ? entry : null);
}

// ---- checking the form before it is saved ----

const HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;
const LOGIN = /^[^\s@]+@[^\s@]+$/;
const MAX_REMOTE = 20;
// A full folder path on Windows (C:\ or \\server) or on macOS and Linux (/). The server makes the
// final check for its own system.
const FULL_PATH = /^(?:[A-Za-z]:[\\/]|[\\/])/;

function listWords(el) {
  return el.value.split(/[\s,]+/).map((w) => w.trim()).filter(Boolean);
}

// Each field that cannot be saved as typed, with what to do about it in plain words.
function settingsProblems(form) {
  const problems = [];
  const add = (el, text) => problems.push({ el, text });
  for (const el of $$('input[data-kind="int"]', form)) {
    const v = el.value.trim();
    const n = Number(v);
    if (!el.checkValidity() || v === '' || !Number.isInteger(n) || n < Number(el.min) || n > Number(el.max)) {
      add(el, `Type a whole number from ${el.min} to ${el.max}.`);
    }
  }
  for (const el of $$('input[data-kind="root"]', form)) {
    const v = el.value.trim();
    if (v && !FULL_PATH.test(v)) add(el, 'Type the full path of a folder, such as /home/ada/project or C:\\Users\\ada\\project. Or leave it empty.');
  }
  for (const el of $$('input[data-kind="extra-root"]', form)) {
    const v = el.value.trim();
    if (!v) add(el, 'Type the full path of a Claude Code folder, or remove this row.');
    else if (!FULL_PATH.test(v)) add(el, 'Type the full path of a folder, such as /home/ada/.claude-api or C:\\Users\\ada\\.claude-api.');
  }
  for (const id of ['o-planner-model', 'o-coord-model']) {
    const { el, value } = readOrchModelControl(id, form);
    if (!el) continue;
    if (!value) add(el, 'Type or pick a model name.');
    else if (!MODEL_ID.test(value)) add(el, 'A model name has only letters, digits and . - _ : / @ + [ ], up to 100 of them.');
  }
  const remote = [
    ['s-hosts', HOST_NAME, 'is not a host name. Use a name such as pleni.example.ts.net.'],
    ['s-users', LOGIN, 'is not a Tailscale login. A login looks like ada@example.com.'],
  ];
  for (const [id, pattern, what] of remote) {
    const el = $(`#${id}`, form);
    if (!el) continue;
    const words = listWords(el);
    const bad = words.find((w) => !pattern.test(w));
    if (bad) add(el, `"${bad.length > 60 ? `${bad.slice(0, 59)}…` : bad}" ${what}`);
    else if (new Set(words.map((w) => w.toLowerCase())).size > MAX_REMOTE) add(el, `List up to ${MAX_REMOTE}. There are ${words.length} now.`);
  }
  // In page order, so focus goes to the first bad field on the page.
  return problems.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

function fieldLabel(el) {
  const label = el.id ? $(`label[for="${el.id}"]`) : null;
  return label ? label.textContent.trim() : '';
}

function showFieldError(el, text) {
  const id = `${el.id}-error`;
  el.setAttribute('aria-invalid', 'true');
  const described = (el.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== id);
  el.setAttribute('aria-describedby', [id, ...described].join(' '));
  const note = document.createElement('p');
  note.className = 'field-error';
  note.id = id;
  note.textContent = text;
  el.insertAdjacentElement('afterend', note);
  markBadTabs();
}

function clearFieldError(el) {
  if (!el || el.getAttribute('aria-invalid') !== 'true') return;
  const id = `${el.id}-error`;
  el.removeAttribute('aria-invalid');
  const rest = (el.getAttribute('aria-describedby') || '').split(' ').filter((x) => x && x !== id);
  if (rest.length) el.setAttribute('aria-describedby', rest.join(' '));
  else el.removeAttribute('aria-describedby');
  const note = document.getElementById(id);
  if (note) note.remove();
  markBadTabs();
}

// Marks every bad field, moves focus to the first one, and says so. Returns true when all is well.
function checkSettingsForm() {
  const form = $('#settings-form');
  if (!form) return true;
  for (const el of $$('[aria-invalid="true"]', form)) clearFieldError(el);
  const problems = settingsProblems(form);
  for (const { el, text } of problems) showFieldError(el, text);
  if (!problems.length) return true;
  const where = badGroups(problems);
  const names = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where[where.length - 1]}` : where[0];
  const under = names ? ` It is under ${names}.` : '';
  S.set.msg = {
    kind: 'err',
    text:
      problems.length === 1
        ? `Not saved. Fix the field marked in red.${under}`
        : `Not saved. Fix the ${problems.length} fields marked in red.${under.replace('It is', 'They are')}`,
  };
  updateSettingsMsg();
  // Prefer a bad field in the group on screen; otherwise go to the first one.
  const first = (problems.find(({ el }) => !el.closest('.sgroup[hidden], section[hidden]')) || problems[0]).el;
  revealSetting(first);
  first.focus();
  return false;
}

// The fields whose saved value is not what was sent, because Pleni had to change it.
function changedOnSave(sent, saved) {
  const show = (v, path) => {
    if (Array.isArray(v)) return v.length ? v.join(', ') : 'empty';
    if (v === null || v === undefined || v === '') return path.endsWith('.root') ? 'automatic' : 'not set';
    return String(v);
  };
  const out = [];
  for (const el of $$('#settings-form [data-path]')) {
    if (el.type === 'radio' || el.type === 'checkbox') continue;
    const path = el.dataset.path;
    const before = getPath(sent, path, null);
    const after = getPath(saved, path, null);
    const sameText = typeof before === 'string' && typeof after === 'string' && before.trim() === after;
    if (!sameText && !same(before, after)) out.push(`${fieldLabel(el) || path} is now ${show(after, path)}`);
  }
  return out;
}

async function saveSettings() {
  const st = S.set;
  if (!st || !st.draft) return;
  if (!checkSettingsForm()) return;
  st.msg = { kind: '', text: 'Saving…' };
  updateSettingsMsg();
  try {
    const sent = clone(st.draft);
    const res = await fetch('/api/settings', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Pleni': 'settings' },
      body: JSON.stringify(sent),
    });
    const body = await readJson(res);
    if (!res.ok) throw answerError(res, body);
    const saved = body && body.settings && typeof body.settings === 'object' ? body.settings : sent;
    const changed = changedOnSave(sent, saved);
    const portChanged = saved.port !== st.info.settings.port;
    const done = portChanged ? 'Saved. Pleni uses the new port the next time it starts.' : 'Saved. The page uses the new settings now.';
    st.msg = changed.length
      ? { kind: 'dirty', text: `${done} Pleni had to change what you typed: ${changed.join('; ')}.` }
      : { kind: 'ok', text: done };
    S.etag = null;
    S.roots = null;
    S.rootsAsked = false;
    S.gh.data = null;
    S.gh.askedAt = 0;
    S.relay.orchMsg = null;
    await loadSettings(true);
    // The Models section may have just been turned on or off.
    if (S.models.data) loadModels(true);
    poll();
  } catch (err) {
    st.msg = { kind: 'err', text: `Not saved. ${plainError(err)}` };
    updateSettingsMsg();
  }
}

const settingsBox = $('#settings');
settingsBox.addEventListener('input', (ev) => onSettingsInput(ev.target));
settingsBox.addEventListener('change', (ev) => onSettingsInput(ev.target));
settingsBox.addEventListener('keydown', (ev) => {
  // Enter in a search box searches, and the Models/Orchestrator cards have their own Save buttons: neither
  // should save the whole form.
  if (ev.key === 'Enter' && (ev.target.id === 's-people-search' || ev.target.id === 's-find' || ev.target.closest('[data-models], [data-orchestrator]'))) ev.preventDefault();
  // Enter in a password field sets the password; the password is never part of the settings.
  if (ev.key === 'Enter' && (ev.target.id === 's-pw-new' || ev.target.id === 's-pw-again')) {
    ev.preventDefault();
    passwordAction('set');
    return;
  }
  if (ev.key === 'Escape' && ev.target.id === 's-find' && ev.target.value) {
    ev.preventDefault();
    ev.target.value = '';
    onSettingsInput(ev.target);
    return;
  }
  const tab = ev.target.closest('[data-stab]');
  if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(ev.key)) {
    const tabs = $$('[data-stab]', tab.parentElement);
    let i = tabs.indexOf(tab);
    if (ev.key === 'ArrowRight') i = (i + 1) % tabs.length;
    else if (ev.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length;
    else if (ev.key === 'Home') i = 0;
    else i = tabs.length - 1;
    ev.preventDefault();
    selectSettingsGroup(tabs[i].dataset.stab, true);
  }
});
settingsBox.addEventListener('submit', (ev) => {
  ev.preventDefault();
  saveSettings();
});

$('#signin').addEventListener('submit', (ev) => {
  ev.preventDefault();
  signIn();
});

// ---------------------------------------------------------------------------------------------
// clicks
// ---------------------------------------------------------------------------------------------

// Each page's filter box: it filters while you type, and Escape empties it.
for (const [id, set] of [['map-search', setMapQuery], ['list-search', setListQuery], ['feed-search', setFeedQuery]]) {
  const box = $(`#${id}`);
  box.addEventListener('beforeinput', (ev) => {
    if (ev.data === '/' && Date.now() - slashShortcutAt < 100) ev.preventDefault();
  });
  box.addEventListener('input', () => set(box.value));
  box.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    if (box.value) set('');
    box.blur();
  });
}

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t && t.hasAttribute && t.hasAttribute('data-task-select')) {
    const key = t.dataset.taskSelect;
    if (key) {
      if (t.checked) TASK_SELECT.ids.add(key);
      else TASK_SELECT.ids.delete(key);
      TASK_SELECT.confirmDelete = false;
      TASK_SELECT.msg = null;
      renderTasks();
    }
    return;
  }
  if (t && t.id === 'pulls-project') {
    S.pullsUi.project = t.value;
    S.pullsUi.repo = 'all';
    renderPulls();
    return;
  }
  if (t && t.id === 'pulls-repo') {
    S.pullsUi.repo = t.value;
    renderPulls();
    return;
  }
  if (t && t.id === 'pulls-filter') {
    S.pullsUi.filter = t.value;
    renderPulls();
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    for (const m of $$('details.gh-menu[open]')) m.open = false;
  }
});

document.addEventListener('click', (ev) => {
  if (S.ghRepos.openFor >= 0 && !ev.target.closest('.pf-repo-box')) closeRepoPop();
  // A choice that is on or off leaves its menu open, so its effect can be seen; the others close it.
  closeMenus(ev.target.closest('.menu-item:not([aria-pressed])') ? null : ev.target.closest('details.menu'));
  for (const m of $$('details.gh-menu[open]')) {
    if (!ev.target.closest('details.gh-menu') || (ev.target.closest('.gh-menu-item') && m.contains(ev.target))) m.open = false;
  }
  if (S.popout && ev.button === 0 && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) {
    const link = ev.target.closest('a[href^="#/"]');
    if (link) {
      ev.preventDefault();
      openInMain(link.getAttribute('href'));
      return;
    }
  }
  const edgeHit = ev.target.closest('[data-edge-from][data-edge-to]');
  if (edgeHit) {
    if (edgeHit.closest('#map-canvas') && S.dragUntil > Date.now()) return;
    setHandoffEdge({ from: edgeHit.getAttribute('data-edge-from'), to: edgeHit.getAttribute('data-edge-to') });
    return;
  }
  if (S.handoffEdge && !ev.target.closest('#handoff-pop') && S.dragUntil <= Date.now()) {
    setHandoffEdge(null);
  }
  const el = ev.target.closest('button, a.skip');
  if (!el) {
    const row = ev.target.closest('tr[data-row]');
    if (row && !ev.target.closest('a') && !String(getSelection())) openDrawer(row.dataset.row, $('.open', row));
    return;
  }
  if (el.hasAttribute('data-guide-dismiss')) return setGuideDismissed(true);
  if (el.hasAttribute('data-guide-show')) return setGuideDismissed(false);
  if (el.hasAttribute('data-task-sel-all')) {
    const tasks = S.snap && Array.isArray(S.snap.tasks) ? S.snap.tasks.filter((t) => t && t.id) : [];
    TASK_SELECT.ids.clear();
    if (el.dataset.taskSelAll === 'all') for (const t of tasks) TASK_SELECT.ids.add(taskSelKey(t));
    TASK_SELECT.confirmDelete = false;
    TASK_SELECT.msg = null;
    return renderTasks();
  }
  if (el.hasAttribute('data-task-sel-open')) {
    const tasks = S.snap && Array.isArray(S.snap.tasks) ? S.snap.tasks.filter((t) => t && t.id) : [];
    TASK_SELECT.ids.clear();
    for (const t of tasks) if (!taskState(t.state).closed) TASK_SELECT.ids.add(taskSelKey(t));
    TASK_SELECT.confirmDelete = false;
    TASK_SELECT.msg = null;
    return renderTasks();
  }
  if (el.hasAttribute('data-task-sel-clear')) {
    TASK_SELECT.ids.clear();
    TASK_SELECT.confirmDelete = false;
    TASK_SELECT.msg = null;
    return renderTasks();
  }
  if (el.hasAttribute('data-task-bulk-delete')) {
    const act = el.dataset.taskBulkDelete;
    if (act === 'ask' && TASK_SELECT.ids.size) {
      TASK_SELECT.confirmDelete = true;
      TASK_SELECT.msg = null;
      return renderTasks();
    }
    if (act === 'no') {
      TASK_SELECT.confirmDelete = false;
      return renderTasks();
    }
    if (act === 'yes') return void bulkDeleteSelectedTasks();
    return;
  }
  if (el.matches('a.skip')) {
    ev.preventDefault();
    $('#main').focus();
    return;
  }
  if (el.dataset.proj) return projectClick(el.dataset.proj, el.dataset.id);
  if (el.hasAttribute('data-browse-folder')) return openFolderBrowser(Number(el.dataset.browseFolder), el);
  if (el.hasAttribute('data-pick-explorer')) return pickFolderExplorer(Number(el.dataset.pickExplorer), el);
  if (el.hasAttribute('data-pick-repo')) return toggleRepoPop(Number(el.dataset.pickRepo));
  if (el.hasAttribute('data-pick-repo-item')) return selectGhRepo(Number(el.dataset.index), el.dataset.repo, el.dataset.repoName);
  if (el.hasAttribute('data-undo')) return undoMove();
  // A drag across the map must not also open the tile it ended on.
  if (el.closest('#map-canvas') && S.dragUntil > Date.now()) return;
  if (el.hasAttribute('data-close')) return popoutSession() ? closePopout() : closeDrawer();
  if (el.dataset.popout) return popOut(el.dataset.popout);
  if (el.hasAttribute('data-usage')) return openUsage(el);
  if (el.hasAttribute('data-find')) return openFind();
  if (el.hasAttribute('data-keys')) return openKeys();
  if (el.hasAttribute('data-next-needs')) return nextNeeds();
  if (el.hasAttribute('data-copy-text')) return void copyChipText(el);
  if (el.hasAttribute('data-dispatch-open')) return canDispatchTask() ? openDispatch(el, el.dataset.dispatchOpen || '') : undefined;
  if (el.hasAttribute('data-task-open')) return canControl() ? openTaskModal(el.dataset.taskOpen, el.dataset.taskBox || '', el, el.dataset.taskOpenTab || 'status.md') : undefined;
  if (el.id === 'theme-toggle') return toggleTheme();
  if (el.hasAttribute('data-map-full')) return toggleFull();
  if (el.dataset.quietToggle) return toggleQuietExpand(el.dataset.quietToggle);
  if (el.dataset.focusNode) return setMapFocus(el.dataset.focusNode);
  if (el.hasAttribute('data-focus-clear')) return setMapFocus(null);
  if (el.hasAttribute('data-search-clear')) return setMapQuery('');
  if (el.hasAttribute('data-handoff-close')) return setHandoffEdge(null);
  if (el.hasAttribute('data-unplaced-toggle')) {
    S.unplacedOpen = !S.unplacedOpen;
    return renderMap();
  }
  if (el.hasAttribute('data-unplaced-close')) {
    S.unplacedOpen = false;
    return renderMap();
  }
  if (el.dataset.quickMove && el.dataset.quickBoss) {
    moveNode(el.dataset.quickMove, el.dataset.quickBoss, 'drag');
    return;
  }
  if (el.hasAttribute('data-stream-toggle')) return toggleMapStream();
  if (el.hasAttribute('data-stream-close')) return toggleMapStream(false);
  if (el.hasAttribute('data-all-needs')) {
    S.allNeeds = !S.allNeeds;
    return render();
  }
  if (el.dataset.zoom) return zoomButton(el.dataset.zoom);
  if (el.dataset.mapMode) return setMapMode(el.dataset.mapMode);
  if (el.dataset.mapDensity) return setMapDensity(el.dataset.mapDensity);
  if (el.dataset.mapLayout) return setMapLayout(el.dataset.mapLayout);
  if (el.hasAttribute('data-map-reset')) return void resetMap();
  if (el.hasAttribute('data-tool-tiles')) return toggleToolTiles(el);
  if (el.dataset.tab) return selectTab(el.dataset.tab, false);
  if (el.dataset.dismiss) return dismissNotice(el);
  if (el.id === 's-alerts-test') return testAlert();
  if (el.dataset.open) return openInWindow(el);
  if (el.dataset.merge) return mergeClick(el.dataset.merge);
  if (el.dataset.mergeYes) return mergeNow(el.dataset.mergeYes);
  if (el.dataset.mergeNo) return mergeCancel(el.dataset.mergeNo);
  if (el.dataset.ghAgain) {
    askGithub(true);
    return renderPulls();
  }
  if (el.hasAttribute('data-gh-enable')) return void enableLiveGithub();
  if (el.hasAttribute('data-pulls-reset')) {
    S.pullsUi.project = 'all';
    S.pullsUi.repo = 'all';
    S.pullsUi.filter = 'all';
    return renderPulls();
  }
  if (el.dataset.new) return newClick(el.dataset.new);
  if (el.id === 'd-chat-send') return sendChat();
  for (const what of ['send', 'approve', 'keep', 'allow', 'deny', 'back']) {
    const id = el.getAttribute(`data-ask-${what}`);
    if (id) return answerAsk(id, what);
  }
  if (el.dataset.hooks) return setHooks(el.dataset.hooks === 'on');
  if (el.dataset.relayAct) return el.dataset.relayAct === 'save' ? saveOrchestrator() : relayAction(el.dataset.relayAct);
  if (el.dataset.hide) return hideNode(el.dataset.hide, el.dataset.title || keyName(el.dataset.hide));
  if (el.dataset.copy === 'new-rename') return newCopy();
  if (el.dataset.node) return openDrawer(el.dataset.node, el);
  if (el.dataset.listFilter) {
    S.listFilter = el.dataset.listFilter;
    renderList();
    return;
  }
  if (el.hasAttribute('data-list-reset')) {
    S.listFilter = 'all';
    setListQuery('');
    $('[data-list-filter="all"]').focus();
    return;
  }
  if (el.dataset.feedFilter) {
    S.feedFilter = el.dataset.feedFilter;
    S.feedLimit = FEED_PAGE;
    renderActivity();
    return;
  }
  if (el.hasAttribute('data-feed-reset')) {
    S.feedFilter = 'all';
    setFeedQuery('');
    $('[data-feed-filter="all"]').focus();
    return;
  }
  if (el.id === 'feed-older') {
    S.feedLimit += FEED_PAGE;
    renderActivity();
    return;
  }
  if (el.id === 's-retry') return loadSettings(true);
  if (el.dataset.stab) return selectSettingsGroup(el.dataset.stab, false);
  if (el.dataset.copyAddr) return copyDevices('addr', Number(el.dataset.copyAddr));
  if (el.id === 's-key-copy') return copyDevices('key');
  if (el.id === 's-link-copy') return copyDevices('link');
  if (el.dataset.allow) return allowDevice(Number(el.dataset.allow));
  if (el.dataset.pw) return passwordAction(el.dataset.pw);
  if (el.dataset.wifi) return setWifi(el.dataset.wifi === 'on', el.dataset.wifiAddress);
  if (el.dataset.wifiCopy) return copyWifi(Number(el.dataset.wifiCopy));
  if (el.dataset.deviceOut) return signOutDevice(el.dataset.deviceOut);
  if (el.id === 's-signout') return signOutHere();
  if (el.dataset.modelsAct) return modelsAction(el.dataset.modelsApp, el.dataset.modelsAct);
  if (el.dataset.claudeRoot) return claudeRootAction(el.dataset.claudeRoot, Number(el.dataset.index));
  if (el.id === 's-undo' && S.set && S.set.info) {
    S.set.draft = clone(S.set.info.settings);
    S.set.msg = { kind: 'ok', text: 'Your changes were undone.' };
    S.relay.orchMsg = null;
    renderSettingsForm();
    return;
  }
  if (el.id === 's-defaults' && S.set && S.set.draft) {
    S.set.draft = clone(DEFAULTS);
    // The project list is not a setting on this page; Restore defaults must not wipe it.
    S.set.draft.projectList = clone((S.set.info && S.set.info.settings.projectList) || []);
    S.set.msg = { kind: 'dirty', text: 'The defaults are in the form. Choose Save settings to keep them.' };
    S.relay.orchMsg = null;
    renderSettingsForm();
  }
});

// ---------------------------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------------------------

applyTheme();
const startedPopout = popoutFromHash();
if (startedPopout) startPopout(startedPopout);
setView(viewFromHash() || 'map', false);
if (startedPopout && startedPopout.kind === 'session') openDrawer(startedPopout.key, null);
setMapFull(false);
poll();
