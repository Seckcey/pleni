// Grok Bot sessions, read from the local cache the Grok Bot desktop app keeps in
// <root>/sand-client-persistence/ (plain JSON .blob files with RFC 4648 base32 slice names).
// Read-only: only the active account marker, bot rosters and chat replicas are opened; secret,
// cookie and login files are never read and nothing is ever written.
import fs from 'node:fs';
import path from 'node:path';
import { fileActivityMs, readJsonFile } from '../jsonl.js';

const MiB = 1024 * 1024;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SCAN_MS = 30 * 1000;
const MAX_BOTS = 300;
const MAX_LINKS = 50;
const MAX_EVENTS = 200;
const MAX_BLOB_BYTES = 16 * MiB;
const BOT_ID = /^[0-9a-f-]{8,64}$/;
const PERSIST_DIR = 'sand-client-persistence';
const SLICE_ACCOUNT_SLOT = 'sand.client.slice.client-meta.account-slot';
const SLICE_ACCOUNT_PREFIX = 'sand.client.slice.account.';
const SLICE_ROSTER_SUFFIX = '.roster.last-roster';
const SLICE_REPLICA_MARKER = '.transcript.replicas.';
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';
const WINDOW = { activeMinutes: 10, recentHours: 24, staleMinutes: 30 };
// Approval statuses that mean the request is already settled and no longer waiting for the person.
const RESOLVED_APPROVALS = new Set(['approved', 'always', 'allowed', 'denied', 'rejected', 'expired', 'cancelled', 'canceled', 'dismissed']);

export function createGrokBotSource({ root, settings, now = Date.now } = {}) {
  let slotFile = null;
  let slotCache = null; // { file, size, mtimeMs, account }
  let rosters = new Map(); // fileKey -> { file, account, size, mtimeMs, mtimeActivity, rows: Map<id, Row> }
  let replicas = new Map(); // fileKey -> { file, account, id, size, mtimeMs, mtimeActivity, parsed }
  let scannedAt = null;

  function poll() {
    const fail = (error) => ({ ok: false, error, root: root ?? null, sessions: [] });
    try {
      if (!root) return fail('No Grok Bot folder is set.');
      if (!isDirectory(root)) return { ...fail('Pleni could not find the Grok Bot folder.'), missing: true };
      const t = now();
      const persistDir = resolvePersistenceDir(root);
      if (scannedAt === null || t - scannedAt >= SCAN_MS || t < scannedAt) {
        scan(persistDir);
        scannedAt = t;
      }
      const cutoff = t - windowOf(settings).recentHours * HOUR;
      const snippets = settings?.content !== 'none';
      const activeAccount = readActiveAccount();
      refreshRosters();
      const mergedRows = collectRows(activeAccount);
      const bestReplicas = pickReplicas(activeAccount);
      refreshActiveReplicas(bestReplicas, mergedRows, cutoff);
      return { ok: true, error: null, root, sessions: sessionsAt(mergedRows, bestReplicas, t, cutoff, snippets) };
    } catch {
      return fail('Pleni could not read the Grok Bot sessions.');
    }
  }

  function detail(key, since) {
    const empty = { events: [], next: null };
    try {
      const id = keyIdOf(key);
      if (!id) return empty;
      if (scannedAt === null && root && isDirectory(root)) {
        scan(resolvePersistenceDir(root));
        scannedAt = now();
      }
      const entry = pickReplicas(readActiveAccount()).get(id);
      if (!entry) return empty;
      const raw = readBlobRaw(entry.file);
      if (!raw) return empty;
      const snippets = settings?.content !== 'none';
      const items = detailItemsOf(raw, snippets);
      const cursor = cursorOf(since);
      const lastCursor = items.length ? items[items.length - 1].cursor : null;
      if (cursor !== null && lastCursor !== null && cursor > lastCursor) {
        return { events: items.slice(-MAX_EVENTS).map(stripCursor), next: lastCursor, reset: true };
      }
      const picked = cursor === null ? items.slice(-MAX_EVENTS) : items.filter((item) => item.cursor > cursor).slice(-MAX_EVENTS);
      return { events: picked.map(stripCursor), next: lastCursor ?? cursor };
    } catch {
      return empty;
    }
  }

  function scan(persistDir) {
    const nextRosters = new Map();
    const nextReplicas = new Map();
    let nextSlot = null;
    for (const entry of readDir(persistDir)) {
      if (!entry.isFile() || !entry.name.endsWith('.blob')) continue;
      const decoded = decodeBase32(entry.name.slice(0, -5));
      if (!decoded) continue;
      const file = path.join(persistDir, entry.name);
      const k = fileKey(file);
      if (decoded === SLICE_ACCOUNT_SLOT) {
        nextSlot = file;
        continue;
      }
      const slice = classifySlice(decoded);
      if (!slice) continue;
      if (slice.kind === 'roster') {
        const entry = rosters.get(k) ?? newRoster(file, slice.account);
        const st = statFile(file);
        if (st) entry.mtimeActivity = fileActivityMs(st);
        nextRosters.set(k, entry);
      } else if (slice.kind === 'replica') {
        const entry = replicas.get(k) ?? newReplica(file, slice.account, slice.id);
        const st = statFile(file);
        if (st) entry.mtimeActivity = fileActivityMs(st);
        nextReplicas.set(k, entry);
      }
    }
    slotFile = nextSlot;
    rosters = nextRosters;
    replicas = nextReplicas;
  }

  function readActiveAccount() {
    if (!slotFile) {
      slotCache = null;
      return null;
    }
    const st = statFile(slotFile);
    if (!st) return slotCache?.file === slotFile ? slotCache.account : null;
    if (slotCache && slotCache.file === slotFile && slotCache.size === st.size && slotCache.mtimeMs === st.mtimeMs) {
      return slotCache.account;
    }
    const raw = readJsonFile(slotFile, MAX_BLOB_BYTES);
    const value = str(raw?.value);
    const account = value ? encodeURIComponent(value) : null;
    slotCache = { file: slotFile, size: st.size, mtimeMs: st.mtimeMs, account };
    return account;
  }

  function refreshRosters() {
    for (const entry of rosters.values()) {
      const st = statFile(entry.file);
      if (!st) continue;
      if (st.size === entry.size && st.mtimeMs === entry.mtimeMs) continue;
      entry.size = st.size;
      entry.mtimeMs = st.mtimeMs;
      entry.mtimeActivity = fileActivityMs(st);
      const raw = readJsonFile(entry.file, MAX_BLOB_BYTES);
      if (!isObject(raw?.value) || !Array.isArray(raw.value.rows)) continue;
      const rows = new Map();
      for (const item of raw.value.rows) {
        const row = pickRow(item);
        if (row) rows.set(row.id, row);
      }
      entry.rows = rows;
    }
  }

  // Deduplicates bots across rosters: active account wins, then the newer roster file.
  function collectRows(activeAccount) {
    const ordered = [...rosters.values()].sort((a, b) => accountOrder(a, b, activeAccount));
    const out = new Map();
    for (const entry of ordered) {
      for (const [id, row] of entry.rows) {
        if (!out.has(id)) out.set(id, row);
      }
    }
    return out;
  }

  // Deduplicates replica files by bot id: active account wins, then the newer file.
  function pickReplicas(activeAccount) {
    const ordered = [...replicas.values()].sort((a, b) => accountOrder(a, b, activeAccount));
    const out = new Map();
    for (const entry of ordered) {
      if (!out.has(entry.id)) out.set(entry.id, entry);
    }
    return out;
  }

  function refreshActiveReplicas(bestReplicas, mergedRows, cutoff) {
    for (const [id, entry] of bestReplicas) {
      const st = statFile(entry.file);
      if (!st) continue;
      const activityMs = fileActivityMs(st);
      entry.mtimeActivity = activityMs;
      const row = mergedRows.get(id) ?? null;
      const rowRecent = (row?.lastActivityAt ?? row?.updatedAt ?? 0) >= cutoff || Boolean(row?.awaiting);
      // Skip parsing old, untouched replicas so hundreds of archived bots stay cheap.
      if (activityMs < cutoff && !rowRecent) continue;
      if (st.size === entry.size && st.mtimeMs === entry.mtimeMs) continue;
      entry.size = st.size;
      entry.mtimeMs = st.mtimeMs;
      const raw = readJsonFile(entry.file, MAX_BLOB_BYTES);
      if (raw) entry.parsed = parseReplica(id, raw);
    }
  }

  function sessionsAt(mergedRows, bestReplicas, t, cutoff, snippets) {
    const ids = new Set([...mergedRows.keys(), ...bestReplicas.keys()]);
    const w = windowOf(settings);
    const list = [];
    for (const id of ids) {
      const row = mergedRows.get(id) ?? null;
      const rep = bestReplicas.get(id)?.parsed ?? null;
      if (!row && !rep) continue;
      const session = toSession(id, row, rep, t, w, snippets);
      if (!session) continue;
      // Keep bots active within the recent window, currently working, or waiting on the person.
      const recent = session.lastAt !== null && session.lastAt >= cutoff;
      if (!recent && session.status !== 'working' && !session.needs) continue;
      list.push(session);
    }
    list.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return list.slice(0, MAX_BOTS).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  return { poll, detail };
}

// ---- slice classification & base32 ----

// Decodes RFC 4648 base32 (case-insensitive, padding optional). Returns null on bad input.
export function decodeBase32(text) {
  if (typeof text !== 'string' || !text) return null;
  const clean = text.replace(/=+$/, '').toLowerCase();
  if (!clean) return null;
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32.indexOf(clean[i]);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function classifySlice(decoded) {
  if (!decoded.startsWith(SLICE_ACCOUNT_PREFIX)) return null;
  const rest = decoded.slice(SLICE_ACCOUNT_PREFIX.length);
  if (rest.endsWith(SLICE_ROSTER_SUFFIX)) {
    const account = rest.slice(0, -SLICE_ROSTER_SUFFIX.length);
    return account ? { kind: 'roster', account } : null;
  }
  const at = rest.lastIndexOf(SLICE_REPLICA_MARKER);
  if (at > 0) {
    const account = rest.slice(0, at);
    const id = idOf(rest.slice(at + SLICE_REPLICA_MARKER.length));
    return account && id ? { kind: 'replica', account, id } : null;
  }
  return null;
}

function resolvePersistenceDir(root) {
  const nested = path.join(root, PERSIST_DIR);
  if (isDirectory(nested)) return nested;
  if (readDir(root).some((e) => e.isFile() && e.name.endsWith('.blob'))) return root;
  return nested;
}

function accountOrder(a, b, activeAccount) {
  const aMatch = activeAccount && sameAccount(a.account, activeAccount) ? 1 : 0;
  const bMatch = activeAccount && sameAccount(b.account, activeAccount) ? 1 : 0;
  if (aMatch !== bMatch) return bMatch - aMatch;
  return (b.mtimeActivity ?? 0) - (a.mtimeActivity ?? 0) || (a.file < b.file ? -1 : 1);
}

function sameAccount(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
}

function newRoster(file, account) {
  return { file, account, size: -1, mtimeMs: -1, mtimeActivity: 0, rows: new Map() };
}

function newReplica(file, account, id) {
  return { file, account, id, size: -1, mtimeMs: -1, mtimeActivity: 0, parsed: null };
}

// ---- parsing ----

function pickRow(raw) {
  if (!isObject(raw)) return null;
  const id = idOf(raw.id);
  if (!id) return null;
  return {
    id,
    name: flat(raw.name, 120),
    title: flat(raw.title, 120),
    createdAt: time(raw.createdAt),
    updatedAt: time(raw.updatedAt),
    lastActivityAt: time(raw.lastActivityAt),
    lastEntryText: isObject(raw.lastEntry) ? flat(raw.lastEntry.text, 280) : null,
    awaiting: pickAwaiting(raw.awaitingUserResponse),
    hidden: raw.isHiddenFromSidebar === true,
    isGroup: raw.isGroup === true,
  };
}

function pickAwaiting(value) {
  if (value === true) return { kind: 'input', text: null };
  if (!isObject(value)) return null;
  const rawKind = str(value.kind ?? value.type)?.toLowerCase() ?? '';
  const kind = rawKind.includes('permission') || rawKind.includes('approval')
    ? 'permission'
    : rawKind.includes('question') || rawKind.includes('widget')
      ? 'question'
      : 'input';
  const text = flat(value.prompt ?? value.text ?? value.title ?? value.summary ?? value.reason, 280);
  return { kind, text };
}

function parseReplica(botId, raw) {
  const entries = Array.isArray(raw?.value?.entries) ? raw.value.entries : null;
  if (!entries) return null;
  const ordered = sortEntries(entries);
  let firstAt = null;
  let lastAt = null;
  let lastChatKind = null;
  let lastStreaming = false;
  let lastReplyText = null;
  let pending = null;
  const links = [];

  for (const entry of ordered) {
    if (!isObject(entry)) continue;
    const at = time(entry.timestampMs);
    if (entry.kind === 'message') {
      const role = str(entry.role)?.toLowerCase();
      if (role !== 'user' && role !== 'assistant') continue;
      firstAt = minTime(firstAt, at);
      lastAt = maxTime(lastAt, at);
      lastChatKind = role;
      lastStreaming = entry.isStreaming === true;
      if (role === 'user') {
        if (pending?.dismissOnMoveOn) pending = null;
      } else {
        const text = flat(entry.content, 280);
        if (text) lastReplyText = text;
        const targetId = isObject(entry.toAgent) ? idOf(entry.toAgent.id) : null;
        if (targetId && targetId !== botId && at !== null) {
          links.push({ at, dir: 'down', other: `grokbot:${targetId}`, label: flat(entry.content, 140) });
        }
      }
      continue;
    }
    if (entry.kind === 'send-message' && isObject(entry.message)) {
      firstAt = minTime(firstAt, at);
      lastAt = maxTime(lastAt, at);
      lastChatKind = 'assistant';
      lastStreaming = false;
      const msg = entry.message;
      const text = sendMessageSummary(msg);
      if (text) lastReplyText = text;
      const ask = pendingAskOf(entry, at);
      if (ask) pending = ask;
    }
  }

  return {
    firstAt,
    lastAt,
    lastChatKind,
    lastStreaming,
    lastReplyText,
    pending,
    links: links.sort((a, b) => a.at - b.at).slice(-MAX_LINKS),
  };
}

function sendMessageSummary(msg) {
  switch (msg.type) {
    case 'text':
      return flat(msg.content, 280);
    case 'attachment': {
      const name = flat(msg.file_name, 120);
      return name ? `Attached ${name}` : 'Attached a file';
    }
    case 'widget':
      return flat(msg.widget?.prompt, 280);
    case 'auto-review-approval':
      return flat(msg.approval?.summary ?? msg.approval?.reason, 280);
    case 'user-form':
      return flat(msg.formRequest?.title ?? msg.formRequest?.instruction, 280);
    case 'secret-request':
      return flat(msg.secretRequest?.label, 280) ?? 'Requested a secret';
    default:
      return flat(msg.content, 280);
  }
}

function pendingAskOf(entry, at) {
  const msg = entry.message;
  if (msg.type === 'auto-review-approval') {
    const status = str(msg.approval?.status)?.toLowerCase() ?? '';
    if (RESOLVED_APPROVALS.has(status) || str(entry.boxResolution)) return null;
    return { kind: 'permission', text: flat(msg.approval?.summary ?? msg.approval?.reason, 280), at, dismissOnMoveOn: false };
  }
  if (msg.type === 'widget') {
    if (entry.respondedValue !== undefined && entry.respondedValue !== null) return null;
    if (entry.widgetSkipped === true) return null;
    return { kind: 'question', text: flat(msg.widget?.prompt, 280), at, dismissOnMoveOn: msg.widget?.dismissOnMoveOn !== false };
  }
  if (msg.type === 'user-form') {
    if (str(entry.formResolution)) return null;
    return { kind: 'input', text: flat(msg.formRequest?.title ?? msg.formRequest?.instruction, 280), at, dismissOnMoveOn: false };
  }
  if (msg.type === 'secret-request') {
    if (entry.secretProvided === true || str(entry.boxResolution)) return null;
    return { kind: 'input', text: flat(msg.secretRequest?.label, 280) ?? 'Requested a secret', at, dismissOnMoveOn: false };
  }
  return null;
}

// ---- session building ----

function toSession(id, row, rep, t, w, snippets) {
  const startedAt = minTime(row?.createdAt ?? null, rep?.firstAt ?? null);
  const lastAt = maxTime(rep?.lastAt ?? null, row?.lastActivityAt ?? null) ?? row?.updatedAt ?? startedAt;
  if (lastAt === null && !row) return null;
  const title = row?.name
    ? { text: row.name, source: 'name' }
    : row?.title
      ? { text: row.title, source: 'title' }
      : { text: null, source: null };
  const needs = needsOf(row, rep, lastAt, t, snippets);
  const status = statusOf(rep, lastAt, t, w);
  const replyText = rep?.lastReplyText ?? row?.lastEntryText ?? null;
  const links = (rep?.links ?? []).map((link) => ({
    ...link,
    label: snippets ? link.label : null,
  }));
  return {
    platform: 'grokbot',
    key: `grokbot:${id}`,
    id,
    parentKey: null,
    kind: 'session',
    spawned: false,
    role: null,
    title: title.text,
    titleSource: title.source,
    // Grok Bot runs on cloud boxes (/home/box/...) rather than a local project folder on this PC.
    cwd: null,
    branch: null,
    entrypoint: row?.isGroup ? 'grok-bot-group' : 'grok-bot-desktop',
    model: null,
    effort: null,
    startedAt,
    lastAt,
    status,
    activity: null,
    lastText: snippets ? replyText : null,
    needs,
    links,
    archived: row?.hidden === true,
    context: null,
  };
}

function statusOf(rep, lastAt, t, w) {
  if (rep && (rep.lastStreaming || rep.lastChatKind === 'user')) {
    return lastAt !== null && t - lastAt <= w.staleMinutes * MINUTE ? 'working' : 'idle';
  }
  if (lastAt !== null && t - lastAt <= w.activeMinutes * MINUTE) return 'ready';
  return 'idle';
}

function needsOf(row, rep, lastAt, t, snippets) {
  if (rep?.pending) {
    return {
      kind: rep.pending.kind,
      text: snippets ? rep.pending.text : null,
      at: rep.pending.at ?? lastAt ?? t,
    };
  }
  if (row?.awaiting) {
    return {
      kind: row.awaiting.kind,
      text: snippets ? row.awaiting.text : null,
      at: lastAt ?? t,
    };
  }
  return null;
}

// ---- detail ----

function readBlobRaw(file) {
  try {
    return readJsonFile(file, MAX_BLOB_BYTES);
  } catch {
    return null;
  }
}

function detailItemsOf(raw, snippets) {
  const entries = Array.isArray(raw?.value?.entries) ? raw.value.entries : [];
  const ordered = sortEntries(entries);
  const out = [];
  let seqFallback = 0;
  for (const entry of ordered) {
    seqFallback++;
    const ev = toDetailEvent(entry, snippets);
    if (!ev) continue;
    const cursor = Number.isSafeInteger(entry.seq) && entry.seq >= 0 ? entry.seq : seqFallback;
    out.push({ ...ev, cursor });
  }
  return out;
}

function toDetailEvent(entry, snippets) {
  if (!isObject(entry)) return null;
  const at = time(entry.timestampMs);
  if (at === null) return null;
  if (entry.kind === 'message') {
    const role = str(entry.role)?.toLowerCase();
    if (role !== 'user' && role !== 'assistant') return null;
    const body = cleanDetailText(entry.content);
    const toName = role === 'assistant' && isObject(entry.toAgent) ? flat(entry.toAgent.name, 80) : null;
    const text = toName && body ? `To ${toName}: ${body}` : body;
    return { at, kind: role, tool: null, text: snippets && text ? clip(text, 2000) : null };
  }
  if (entry.kind === 'send-message' && isObject(entry.message)) {
    const msg = entry.message;
    if (msg.type === 'text') {
      const text = cleanDetailText(msg.content);
      return { at, kind: 'assistant', tool: null, text: snippets && text ? clip(text, 2000) : null };
    }
    if (msg.type === 'attachment') {
      const name = flat(msg.file_name, 160);
      const text = name ? `Attached ${name}` : 'Attached a file';
      return { at, kind: 'assistant', tool: null, text: snippets ? text : null };
    }
    if (msg.type === 'widget') {
      const prompt = cleanDetailText(msg.widget?.prompt);
      return { at, kind: 'assistant', tool: 'question', text: snippets && prompt ? clip(prompt, 2000) : null };
    }
    if (msg.type === 'auto-review-approval') {
      const summary = cleanDetailText(msg.approval?.summary ?? msg.approval?.reason);
      return { at, kind: 'tool', tool: 'approval', text: snippets && summary ? clip(summary, 2000) : null };
    }
    if (msg.type === 'user-form') {
      const text = cleanDetailText(msg.formRequest?.title ?? msg.formRequest?.instruction);
      return { at, kind: 'tool', tool: 'form', text: snippets && text ? clip(text, 2000) : null };
    }
    if (msg.type === 'secret-request') {
      const label = flat(msg.secretRequest?.label, 200);
      const text = label ? `Secret requested: ${label}` : 'Secret requested';
      return { at, kind: 'tool', tool: 'secret', text: snippets ? text : null };
    }
  }
  return null;
}

function stripCursor({ at, kind, tool, text }) {
  return { at, kind, tool, text };
}

function sortEntries(entries) {
  return entries
    .map((entry, idx) => ({ entry, idx }))
    .sort((a, b) => {
      const sa = Number.isFinite(a.entry?.seq) ? a.entry.seq : null;
      const sb = Number.isFinite(b.entry?.seq) ? b.entry.seq : null;
      if (sa !== null && sb !== null && sa !== sb) return sa - sb;
      const ta = time(a.entry?.timestampMs) ?? 0;
      const tb = time(b.entry?.timestampMs) ?? 0;
      if (ta !== tb) return ta - tb;
      return a.idx - b.idx;
    })
    .map((x) => x.entry);
}

// ---- small helpers ----

function windowOf(settings) {
  const w = isObject(settings?.window) ? settings.window : {};
  const pick = (name) => (Number.isFinite(w[name]) && w[name] > 0 ? w[name] : WINDOW[name]);
  return { activeMinutes: pick('activeMinutes'), recentHours: pick('recentHours'), staleMinutes: pick('staleMinutes') };
}

function readDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function statFile(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function fileKey(file) {
  return process.platform === 'win32' ? file.toLowerCase() : file;
}

function keyIdOf(key) {
  if (typeof key !== 'string' || !key.startsWith('grokbot:')) return null;
  return idOf(key.slice('grokbot:'.length));
}

function idOf(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase();
  return BOT_ID.test(id) ? id : null;
}

function cursorOf(since) {
  if (typeof since === 'number' && Number.isSafeInteger(since) && since >= 0) return since;
  if (typeof since === 'string' && /^\d{1,15}$/.test(since)) return Number(since);
  return null;
}

function str(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cleanDetailText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function flat(value, max) {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean ? clip(clean, max) : null;
}

function clip(text, max) {
  if (text.length <= max) return text;
  let end = max - 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--;
  return `${text.slice(0, end)}…`;
}

function time(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value < 1e11 ? value * 1000 : value;
  }
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function minTime(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function maxTime(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
