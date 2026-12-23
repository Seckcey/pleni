// Codex threads and sub-agents, read from the rollout files Codex writes in its home folder.
// Read-only: files are tailed incrementally and nothing is ever written.
import fs from 'node:fs';
import path from 'node:path';
import { fileActivityMs, JsonlTail, readHeadLine, readJsonFile, scanHead, scanLines } from '../jsonl.js';
import {
  addParsedShellSpawn,
  addShellSpawns,
  closeShellSpawn,
  closeShellSpawnByTask,
  deferShellSpawn,
  parseShellSpawns,
  publicShellSpawns,
  redeferShellSpawn,
} from '../spawn.js';

// node:sqlite reads the coordinator registry. It is missing on some Node.js builds; then workers
// simply show without their coordinator.
const sqlite = await import('node:sqlite').catch(() => null);

const MiB = 1024 * 1024;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SCAN_MS = 30 * 1000;
const MAX_FILES = 300;
const MAX_LINKS = 50;
const MAX_RECEIVED = 200;
const MAX_EVENTS = 200;
const TAIL_BYTES = 4 * MiB;
const CATCH_UP_BYTES = 16 * MiB; // more unread bytes than this: start again near the end
const HEAD_BYTES = 16 * MiB;
const HEAD_SCAN_BYTES = 4 * MiB;
const SPAWN_SCAN_BYTES = 32 * MiB; // how far before the tail to look for earlier exec/shell CLI spawns
const INDEX_BYTES = 16 * MiB;
const DETAIL_BYTES = 2 * MiB;
const TURN_CTX_BUF = Buffer.from('"turn_context"');
const EXEC_NAME_BUF = Buffer.from('"exec');
const SHELL_NAME_BUF = Buffer.from('"shell"');
const WAIT_NAME_BUF = Buffer.from('"wait"');
const STDIN_NAME_BUF = Buffer.from('"write_stdin"');
const CMD_EXEC_BUF = Buffer.from('"CommandExecution"');
const CMD_SESS_BUF = Buffer.from('"command_sessions"');
const SESSION_ID_BUF = Buffer.from('"session_id"');
const CCRUN_TAG_BUF = Buffer.from('[ccrun]');
const CCRUN_WORD_BUF = Buffer.from('ccrun');
const CLAUDE_WORD_BUF = Buffer.from('claude');
const GEMINI_WORD_BUF = Buffer.from('gemini-');
const AGY_WORD_BUF = Buffer.from('agy');
const CODEX_EXEC_BUF = Buffer.from('codex ');
const GROK_WORD_BUF = Buffer.from('grok');
const ROOT_AGENT = '/root';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLLOUT = /^rollout-.*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const THREAD_ID = /^[0-9a-f-]{8,64}$/;
const DATE_DIR = /^\d{1,4}$/;
// Context Codex adds as user messages: <tag> blocks and the AGENTS.md instructions.
const INJECTED = /^(?:<[a-z_]+>|# AGENTS\.md instructions\b)/;
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m;
const CALLS = new Set(['function_call', 'custom_tool_call']);
const OUTPUTS = new Set(['function_call_output', 'custom_tool_call_output']);
const MESSAGE_TOOLS = new Set(['send_message', 'followup_task']);
// A message from another thread arrives as the output of this call, wrapped in a delegation block.
const RECEIVED_TOOL = 'send_message_to_thread';
const DELEGATION_OPEN = '<codex_delegation>';
const DELEGATION_CLOSE = '</codex_delegation>';
const DELEGATION_INPUT = /<input>([\s\S]*)<\/input>/;
const DELEGATION_SOURCE = /<source_thread_id>([^<]*)<\/source_thread_id>/;
const WORKER_BRIEF = /^(?:You are (?:a build worker|[A-Za-z0-9-]+ worker)\b|CHANGES NEEDED\b)/i;
const BRIEF_FILE_PROMPT = /^read\s+and\s+follow\s+["'`]?([^\s"'`]+?\.md)\b/i;
const GENERIC_HEADING = /^(?:agents\.md|instructions|context|findings|disputes|rules|notes|summary|status|overview)$/i;
const PROBE_PROMPT = /^reply with ready only[.!]?$/i;
const DEFAULT_BRANCHES = new Set(['main', 'master', 'head']);
const LAB_DIRS = new Set(['claude', 'codex', 'grok', 'antigravity']);
const WINDOW = { activeMinutes: 10, recentHours: 24, staleMinutes: 30 };

export function createCodexSource({ root, settings, now = Date.now, stat = fs.statSync } = {}) {
  let threads = new Map(); // file key -> thread
  let scannedAt = null;
  let index = null;
  const titles = new Map(); // thread id -> name from session_index.jsonl
  let registry = EMPTY_REGISTRY;
  let registryAt = null;

  function poll() {
    const fail = (error) => ({ ok: false, error, root: root ?? null, sessions: [] });
    try {
      if (!root) return fail('No Codex folder is set.');
      if (!isDirectory(root)) return { ...fail('Pleni could not find the Codex folder.'), missing: true };
      const t = now();
      if (registryAt === null || t - registryAt >= SCAN_MS || t < registryAt) {
        registry = readRegistry(root);
        registryAt = t;
      }
      if (scannedAt === null || t - scannedAt >= SCAN_MS || t < scannedAt) {
        threads = scan(root, threads, t - windowOf(settings).recentHours * HOUR, bossesOf(registry), stat);
        scannedAt = t;
      }
      readTitles();
      const snippets = settings?.content !== 'none';
      for (const thread of threads.values()) refresh(thread, snippets, stat);
      return { ok: true, error: null, root, sessions: sessionsAt(t) };
    } catch {
      return fail('Pleni could not read the Codex sessions.');
    }
  }

  function readTitles() {
    if (!index) index = new JsonlTail(path.join(root, 'session_index.jsonl'), { maxInitialBytes: INDEX_BYTES });
    let out;
    try {
      out = index.read();
    } catch {
      return;
    }
    if (out.reset) titles.clear();
    for (const rec of out.records) {
      const id = idOf(rec.id);
      if (!id) continue;
      const name = flat(rec.thread_name, 120);
      if (name) titles.set(id, name);
      else titles.delete(id);
    }
  }

  function sessionsAt(t) {
    const list = [...threads.values()].filter((thread) => thread.meta);
    const ctx = contextOf(list);
    const out = new Map();
    for (const thread of list) {
      const session = toSession(thread, ctx, t);
      if (!out.has(session.key)) out.set(session.key, session);
    }
    linkWorkers(out, ctx);
    linkMessages(out, ctx);
    return [...out.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  // A coordinator's worker is a thread of its own with no parent in its file; the registry says
  // who started it. Its start is work going down; the end of its latest turn is a report coming up.
  function linkWorkers(out, ctx) {
    for (const session of out.values()) {
      const boss = registry.workers.get(session.id);
      if (!boss || session.parentKey !== `codex:${boss}`) continue;
      const parent = out.get(session.parentKey);
      const thread = ctx.byId.get(session.id);
      if (parent && session.startedAt !== null) {
        parent.links.push({ at: session.startedAt, dir: 'down', other: session.key, label: session.title });
        parent.links.sort((a, b) => a.at - b.at).splice(0, Math.max(0, parent.links.length - MAX_LINKS));
      }
      const closedAt = thread?.state.closedAt ?? null;
      if (closedAt !== null && !thread.state.turnOpen) {
        session.links.push({ at: closedAt, dir: 'up', other: session.parentKey, label: null });
      }
    }
  }

  // A message one thread sends another is recorded only in the recipient's file, but the line
  // belongs to the sender. Senders that are not listed get nothing.
  function linkMessages(out, ctx) {
    const snippets = settings?.content !== 'none';
    const touched = new Set();
    for (const session of out.values()) {
      const thread = ctx.byId.get(session.id);
      for (const message of thread?.state.received ?? []) {
        const sender = out.get(`codex:${message.from}`);
        if (!sender || sender === session) continue;
        sender.links.push({ at: message.at, dir: 'down', other: session.key, label: snippets ? message.label : null });
        touched.add(sender);
      }
    }
    for (const sender of touched) {
      sender.links.sort((a, b) => a.at - b.at).splice(0, Math.max(0, sender.links.length - MAX_LINKS));
    }
  }

  function toSession(thread, ctx, t) {
    const { meta, state: s } = thread;
    const snippets = settings?.content !== 'none';
    const ownParent = parentIdOf(meta);
    const boss = registry.workers.get(thread.id);
    const parentId = ownParent ?? (boss && boss !== thread.id ? boss : null);
    const parentTitle = parentId ? titles.get(parentId) ?? null : null;
    const status = statusOf(s, ownParent ? ctx.done.get(thread.id) : undefined, t, windowOf(settings));
    const title = titleOf(thread, snippets);
    const startedAt = time(meta.timestamp) ?? s.firstAt;
    const call = [...s.pending.values()].pop();
    return {
      platform: 'codex',
      key: `codex:${thread.id}`,
      id: thread.id,
      parentKey: parentId ? `codex:${parentId}` : null,
      ...(parentTitle ? { parentTitle } : {}),
      kind: isReviewer(meta, s) ? 'reviewer' : parentId ? 'agent' : 'session',
      // A sub-agent its parent thread started itself. Chain rules leave those where they are.
      spawned: Boolean(ownParent),
      role: registry.superintendent === thread.id ? 'superintendent' : registry.coordinators.has(thread.id) ? 'coordinator' : null,
      title: title.text,
      titleSource: title.source,
      cwd: normalizePath(str(meta.cwd) ?? s.cwd),
      branch: str(meta.git?.branch),
      entrypoint: str(meta.originator),
      model: s.model,
      effort: s.effort,
      startedAt,
      lastAt: s.lastAt ?? startedAt,
      status,
      activity: status === 'working' && call
        ? { tool: call.tool, detail: snippets ? call.detail : null, at: call.at ?? s.lastAt ?? t }
        : null,
      lastText: snippets ? s.lastText : null,
      needs: needsOf(s),
      links: linksOf(thread, ctx, snippets),
      shellSpawns: publicShellSpawns(s.shellSpawns),
      archived: thread.archived || registry.imported.has(thread.id),
      // A file read from its middle may hold squeezes before the part Pleni read.
      context: { used: s.used, size: s.size, squeezes: s.squeezes, squeezesAtLeast: thread.partial, squeezedAt: s.squeezedAt },
    };
  }

  function titleOf(thread, snippets) {
    const indexed = titles.get(thread.id);
    if (indexed) return { text: indexed, source: 'session_index' };
    const meta = thread.meta;
    const nickname = flat(meta.agent_nickname ?? meta.source?.subagent?.thread_spawn?.agent_nickname, 120);
    if (nickname) return { text: nickname, source: 'agent_nickname' };
    if (snippets && thread.state.firstPrompt) {
      const prompt = promptTitle(thread.state.firstPrompt, meta, thread.state);
      if (prompt) return { text: prompt, source: 'first-prompt' };
    }
    return { text: null, source: null };
  }

  function detail(key, since) {
    const empty = { events: [], next: null };
    try {
      const thread = findThread(key);
      if (!thread) return empty;
      const meta = thread.meta ?? readHeadLine(thread.file, HEAD_BYTES)?.payload ?? null;
      const { records, next } = readFrom(thread.file, cursorOf(since));
      const events = eventsOf(records, meta, settings?.content !== 'none');
      return { events: events.slice(-MAX_EVENTS), next };
    } catch {
      return empty;
    }
  }

  function findThread(key) {
    if (typeof key !== 'string' || !key.startsWith('codex:')) return null;
    const id = idOf(key.slice('codex:'.length));
    for (const thread of threads.values()) if (thread.id === id) return thread;
    return null;
  }

  return { poll, detail };
}

// ---- discovery ----

// Keeps the newest MAX_FILES rollouts modified since `cutoff`; known files keep their read state.
// Coordinators and the superintendent stay on the map however long they have been quiet: a boss
// waiting for the person is still the boss of everyone below it.
function bossesOf(registry) {
  const ids = new Set(registry.coordinators);
  if (registry.superintendent) ids.add(registry.superintendent);
  return ids;
}

function scan(root, previous, cutoff, keep = new Set(), stat = fs.statSync) {
  const found = [];
  collect(path.join(root, 'sessions'), false, 0, cutoff, found, keep, stat);
  collect(path.join(root, 'archived_sessions'), true, 0, cutoff, found, keep, stat);
  // Kept bosses go first, so the cap on how many files are followed never pushes them out.
  found.sort((a, b) => Number(keep.has(b.id)) - Number(keep.has(a.id)) || b.mtimeMs - a.mtimeMs || (a.file < b.file ? -1 : 1));
  const seen = new Set();
  const next = new Map();
  for (const entry of found) {
    if (next.size >= MAX_FILES) break;
    if (seen.has(entry.id)) continue; // the same thread in two places: the newest copy wins
    seen.add(entry.id);
    const key = fileKey(entry.file);
    const thread = previous.get(key) ?? newThread(entry);
    thread.archived = entry.archived;
    next.set(key, thread);
  }
  return next;
}

// Turns the first user prompt into a short map tile title: skips enrollment probes, summarizes
// worker briefs and review rounds cleanly using a real heading or the branch/worktree slice.
function promptTitle(raw, meta, state) {
  const collapsed = flat(raw, 2000);
  if (!collapsed || PROBE_PROMPT.test(collapsed)) return null;
  const prefix = /astra/i.test(state.model || '') ? 'Astra' : 'Worker';
  const fileMatch = BRIEF_FILE_PROMPT.exec(collapsed);
  if (fileMatch) {
    const title = briefFileTitle(fileMatch[1], prefix, meta, state);
    if (title) return title;
  }
  if (WORKER_BRIEF.test(collapsed)) {
    for (const line of raw.split('\n')) {
      const m = /^\s*#{1,3}\s+(.+)$/.exec(line);
      if (!m) continue;
      const heading = flat(m[1].replace(/^\s*(?:[-*+]\s+)+/, ''), 100);
      if (heading && !GENERIC_HEADING.test(heading)) return clip(`${prefix} · ${heading}`, 120);
    }
    const slice = briefSlice(meta, state);
    if (slice) return clip(`${prefix} · ${slice}`, 120);
  }
  for (const line of raw.split('\n')) {
    const clean = flat(line.replace(/^\s*#{1,6}\s*/, '').replace(/^\s*(?:[-*+]\s+)+/, ''), 120);
    if (clean) return clean;
  }
  return null;
}

function briefFileTitle(filePath, prefix, meta, state) {
  const stem = (filePath.split(/[\\/]+/).pop() || '').replace(/\.md$/i, '');
  if (!stem) return null;
  const workerBrief = /^w\d+-brief(?:-(\d+))?$/i.exec(stem);
  if (workerBrief) {
    const slice = briefSlice(meta, state) || stem.replace(/-brief.*$/i, '');
    return clip(workerBrief[1] ? `${prefix} · ${slice} #${workerBrief[1]}` : `${prefix} · ${slice}`, 120);
  }
  const sliceBrief = /^(.+?)-brief(?:-(\d+))?$/i.exec(stem);
  if (sliceBrief) {
    return clip(sliceBrief[2] ? `${prefix} · ${sliceBrief[1]} #${sliceBrief[2]}` : `${prefix} · ${sliceBrief[1]}`, 120);
  }
  if (stem.toLowerCase() === 'brief') {
    const slice = briefSlice(meta, state);
    return clip(`${prefix} · ${slice || 'brief'}`, 120);
  }
  return clip(`${prefix} · ${stem}`, 120);
}

function briefSlice(meta, state) {
  const branch = str(meta.git?.branch);
  if (branch && !DEFAULT_BRANCHES.has(branch.toLowerCase())) {
    return branch.replace(/^(?:claude|codex|grok|antigravity)\//i, '');
  }
  const cwd = normalizePath(str(meta.cwd) ?? state.cwd);
  if (!cwd) return null;
  const parts = cwd.split(/[\\/]+/).filter(Boolean);
  const lower = parts.map((p) => p.toLowerCase());
  for (let i = 0; i < lower.length; i++) {
    if (lower[i] === '.claude' && lower[i + 1] === 'worktrees' && parts[i + 2]) return parts[i + 2];
    if (lower[i] === '_worktrees' && parts[i + 1]) {
      const sub = LAB_DIRS.has(lower[i + 1]) ? parts[i + 2] : parts[i + 1];
      if (!sub) return null;
      const task = /^t-\d{8}-(?:\d+-)?(.+)$/i.exec(sub);
      return task ? task[1] : sub;
    }
  }
  return baseName(cwd);
}

// A rollout stays in the day folder it was created in, so every day folder is walked.
function collect(dir, archived, depth, cutoff, found, keep, stat = fs.statSync) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth < 3 && DATE_DIR.test(entry.name)) collect(full, archived, depth + 1, cutoff, found, keep, stat);
      continue;
    }
    const match = ROLLOUT.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    let st;
    try {
      st = stat(full);
    } catch {
      continue;
    }
    const id = match[1].toLowerCase();
    const mtimeMs = fileActivityMs(st);
    if (mtimeMs >= cutoff || keep.has(id)) found.push({ file: full, id, archived, mtimeMs });
  }
}

function newThread({ file, id, archived }) {
  return {
    file,
    id,
    archived,
    meta: null,
    headSize: -1, // file size at the last failed attempt to read the head line
    size: -1,
    mtimeMs: -1,
    ctimeMs: -1,
    started: false,
    partial: false, // the first read began in the middle of the file
    tail: new JsonlTail(file, { maxInitialBytes: TAIL_BYTES }),
    state: newState(),
  };
}

function newState() {
  return {
    firstAt: null,
    lastAt: null,
    model: null,
    effort: null,
    cwd: null,
    firstPrompt: null,
    turnOpen: false,
    turnId: null,
    turnStartedAt: null,
    closedAt: null,
    lastError: false,
    sawTurn: false,
    pending: new Map(), // call_id -> { tool, detail, at }, oldest first
    lastText: null,
    links: [],
    spawns: new Map(), // call_id -> link, until the spawn output names the agent path
    paths: new Map(), // agent path -> thread id, from SubAgentActivity items
    completed: new Map(), // child thread id -> time its completion was recorded here
    received: [], // { at, from, label } for messages other threads sent here, oldest first
    shellSpawns: [], // CLI worker launches seen in exec/shell commands
    stdinSessions: new Map(), // write_stdin call_id -> background PTY session_id
    waitCells: new Map(), // wait call_id -> code-mode background cell_id
    codeStore: new Map(), // code-mode store(key, template) definitions
    used: null, // tokens in the context (memory) after the newest model call
    size: null, // how many tokens the model's context holds
    squeezes: 0, // "compacted" records Pleni has read; a long file is read from its end, so maybe more
    squeezedAt: null,
  };
}

// ---- reading ----

function refresh(thread, snippets, stat = fs.statSync) {
  try {
    const st = stat(thread.file);
    const mtimeMs = fileActivityMs(st);
    if (st.size === thread.size && mtimeMs === thread.mtimeMs && st.ctimeMs === thread.ctimeMs) return;
    if (!thread.meta && !loadMeta(thread, st.size)) return;
    if (thread.started && st.size - thread.tail.offset > CATCH_UP_BYTES) restart(thread);
    const out = thread.tail.read();
    const fresh = out.reset || !thread.started;
    if (fresh) {
      if (out.reset) {
        thread.state = newState();
        loadMeta(thread, -1);
      }
      thread.started = true;
      thread.partial = out.size > TAIL_BYTES;
    }
    if (fresh && thread.partial) scanSpawnsBeforeTail(thread, out.size - TAIL_BYTES);
    for (const rec of out.records) {
      try {
        apply(thread, rec, snippets);
      } catch {
        // One unexpected record must not drop the rest of the session's turns.
      }
    }
    if (fresh && thread.partial && (!thread.state.model || thread.state.firstPrompt === null)) scanHeadFacts(thread);
    thread.size = st.size;
    thread.mtimeMs = mtimeMs;
    thread.ctimeMs = st.ctimeMs;
  } catch {
    // One unreadable file must not hide the others; try again on the next poll.
  }
}

// Polls stop while nobody has the page open, and a busy file can grow by hundreds of megabytes
// meanwhile. Rather than parse all of that in one go, start again near the end, as on the first
// read, keeping the facts that stay true.
function restart(thread) {
  const old = thread.state;
  thread.state = {
    ...newState(),
    firstAt: old.firstAt,
    model: old.model,
    effort: old.effort,
    cwd: old.cwd,
    firstPrompt: old.firstPrompt,
    links: old.links,
    paths: old.paths,
    completed: old.completed,
    received: old.received,
    shellSpawns: old.shellSpawns,
    codeStore: old.codeStore,
    used: old.used,
    size: old.size,
    squeezes: old.squeezes,
    squeezedAt: old.squeezedAt,
  };
  thread.tail = new JsonlTail(thread.file, { maxInitialBytes: TAIL_BYTES });
  thread.started = false;
}

// The meta line comes first and can be megabytes long. Records are not read until it is known,
// because a sub-agent's inherited history can only be skipped with it.
function loadMeta(thread, size) {
  if (size !== -1 && size === thread.headSize) return false;
  const head = readHeadLine(thread.file, HEAD_BYTES);
  if (head) {
    thread.meta = head.type === 'session_meta' && isObject(head.payload) ? pickMeta(head.payload) : {};
    thread.id = idOf(thread.meta.id) ?? thread.id;
    return true;
  }
  thread.headSize = size;
  if (size > HEAD_BYTES && !thread.meta) {
    thread.meta = {}; // the head is too big to read; show the thread without it
    return true;
  }
  return Boolean(thread.meta);
}

// Keeps only the fields Pleni uses. The rest of the head line (instructions and the like) can be
// megabytes, and up to 300 threads are held at once.
function pickMeta(p) {
  const sub = isObject(p.source) && isObject(p.source.subagent) ? p.source.subagent : null;
  const spawn = isObject(sub?.thread_spawn) ? sub.thread_spawn : null;
  return {
    id: p.id,
    timestamp: p.timestamp,
    cwd: p.cwd,
    originator: p.originator,
    session_id: p.session_id,
    git: isObject(p.git) ? { branch: p.git.branch } : null,
    parent_thread_id: p.parent_thread_id,
    agent_nickname: p.agent_nickname,
    agent_path: p.agent_path,
    subagent_history_start_ordinal: p.subagent_history_start_ordinal,
    source: sub && {
      subagent: {
        other: sub.other,
        thread_spawn: spawn && {
          parent_thread_id: spawn.parent_thread_id,
          agent_path: spawn.agent_path,
          agent_nickname: spawn.agent_nickname,
        },
      },
    },
  };
}

// In a big file the latest turn_context or the first user prompt can lie before the tail we read;
// scan the head once for missing model and first-prompt facts.
function scanHeadFacts(thread) {
  const s = thread.state;
  const needModel = !s.model;
  const needPrompt = s.firstPrompt === null;
  let promptDone = !needPrompt;
  let lastCtx = null;
  const headStores = new Map();
  scanHead(thread.file, HEAD_SCAN_BYTES, (rec) => {
    if (isInherited(thread.meta, rec)) return false;
    if (needModel && rec.type === 'turn_context' && str(rec.payload?.model)) lastCtx = rec;
    if (rec.type === 'response_item' && rec.payload?.type === 'custom_tool_call' && rec.payload?.name === 'exec') {
      collectCodeStores(rec.payload.input, headStores);
    }
    if (!promptDone && rec.type === 'response_item' && rec.payload?.type === 'message' && rec.payload?.role === 'user') {
      const raw = messageText(rec.payload.content).trim();
      if (raw && !INJECTED.test(raw)) {
        s.firstPrompt = clip(raw, 2000);
        promptDone = true;
      }
    }
    return false;
  });
  for (const [k, v] of headStores) {
    if (!s.codeStore.has(k)) s.codeStore.set(k, v);
  }
  if (lastCtx) {
    s.model = lastCtx.payload.model;
    s.effort = str(lastCtx.payload.effort);
  }
}

// Long Codex rollouts (> 4 MiB) can launch CLI workers before the tail window. Scan up to 32 MiB
// before the tail using a raw-byte prefilter so non-exec lines are skipped without JSON.parse.
function scanSpawnsBeforeTail(thread, tailStart) {
  if (tailStart <= 0) return;
  const s = thread.state;
  const openCallIds = new Map();
  const pendingAuxIds = new Map();
  let openPtys = 0;
  let openCells = 0;

  const recount = () => {
    openPtys = 0;
    openCells = 0;
    for (const sp of s.shellSpawns) {
      if (sp.endAt !== null || typeof sp.taskId !== 'string') continue;
      if (sp.taskId.startsWith('pty:')) openPtys++;
      else if (sp.taskId.startsWith('cell:')) openCells++;
    }
  };

  const hasSpawnKeyword = (buf) => buf.includes(CCRUN_WORD_BUF) || buf.includes(CLAUDE_WORD_BUF)
    || buf.includes(AGY_WORD_BUF) || buf.includes(CODEX_EXEC_BUF) || buf.includes(GROK_WORD_BUF);

  const prefilter = (buf) => {
    if (buf.includes(TURN_CTX_BUF) || buf.includes(EXEC_NAME_BUF) || buf.includes(SHELL_NAME_BUF)) return true;
    for (const idBuf of openCallIds.values()) if (buf.includes(idBuf)) return true;
    for (const idBuf of pendingAuxIds.values()) if (buf.includes(idBuf)) return true;
    if (openCells > 0 && buf.includes(WAIT_NAME_BUF)) return true;
    if (buf.includes(CMD_EXEC_BUF) && (openPtys > 0 || hasSpawnKeyword(buf))) return true;
    if (buf.includes(SESSION_ID_BUF) && (buf.includes(CCRUN_TAG_BUF) || buf.includes(CLAUDE_WORD_BUF) || buf.includes(GEMINI_WORD_BUF))) return true;
    if (openPtys > 0 && (buf.includes(CMD_SESS_BUF) || buf.includes(STDIN_NAME_BUF))) return true;
    return false;
  };

  scanLines(thread.file, { start: Math.max(0, tailStart - SPAWN_SCAN_BYTES), end: tailStart, prefilter }, (rec) => {
    if (isInherited(thread.meta, rec)) return;
    const p = isObject(rec.payload) ? rec.payload : {};
    const at = time(rec.timestamp);
    const defaultCwd = s.cwd ?? normalizePath(str(thread.meta?.cwd));
    if (rec.type === 'turn_context') {
      s.cwd = str(p.cwd) ?? s.cwd;
      return;
    }
    if (rec.type === 'world_state') {
      onWorldState(s, p, at);
      recount();
      return;
    }
    if (rec.type === 'event_msg' && p.type === 'item_completed' && isObject(p.item)
      && p.item.type === 'CommandExecution' && p.item.process_id !== undefined && p.item.process_id !== null) {
      const stamp = at ?? s.lastAt;
      if (stamp !== null) {
        onCommandCompleted(s, p.item, stamp, defaultCwd);
        recount();
      }
      return;
    }
    if (rec.type !== 'response_item') return;
    if (CALLS.has(p.type)) {
      const name = str(p.name);
      const callId = str(p.call_id);
      const args = p.type === 'function_call' ? parseObject(p.arguments) : null;
      if (name === 'exec' || name === 'exec_command' || name === 'shell') {
        const direct = shellCommandText(args?.cmd ?? args?.command);
        const candidates = direct ? [{ cmd: direct, hint: null }] : resolveCodeModeExec(p.input, s.codeStore);
        for (const resolved of candidates) {
          if (!resolved?.cmd) continue;
          const added = addShellSpawns(
            s.shellSpawns,
            callId,
            resolved.cmd,
            defaultCwd,
            at,
            resolved.hint ? { hint: resolved.hint } : undefined,
          );
          if (added.length && callId) openCallIds.set(callId, Buffer.from(callId));
        }
      } else if (name === 'wait' && openCells > 0) {
        const cellId = str(args?.cell_id);
        if (callId && cellId) {
          s.waitCells.set(callId, cellId);
          pendingAuxIds.set(callId, Buffer.from(callId));
        }
      } else if (name === 'write_stdin' && openPtys > 0) {
        if (callId && args?.session_id !== undefined && args?.session_id !== null) {
          s.stdinSessions.set(callId, String(args.session_id));
          pendingAuxIds.set(callId, Buffer.from(callId));
        }
      }
      return;
    }
    if (OUTPUTS.has(p.type)) {
      const callId = str(p.call_id);
      const outText = outputText(p.output) ?? '';
      const tracked = callId && (openCallIds.has(callId) || pendingAuxIds.has(callId));
      if (!tracked && !hasRuntimePtySignal(outText)) return;
      applyShellOutput(s, callId, outText, at ?? s.lastAt, defaultCwd);
      if (callId) {
        openCallIds.delete(callId);
        pendingAuxIds.delete(callId);
      }
      recount();
    }
  });
}

function apply(thread, rec, snippets) {
  if (isInherited(thread.meta, rec)) return;
  const s = thread.state;
  const payload = isObject(rec.payload) ? rec.payload : {};
  const at = time(rec.timestamp);
  switch (rec.type) {
    case 'turn_context':
      if (str(payload.model)) {
        s.model = payload.model;
        s.effort = str(payload.effort);
      }
      s.cwd = str(payload.cwd) ?? s.cwd;
      return;
    case 'response_item':
      touch(s, at);
      onItem(thread, payload, at, snippets);
      return;
    case 'event_msg':
      touch(s, at);
      onEvent(s, payload, at, normalizePath(str(thread.meta?.cwd)));
      return;
    case 'world_state':
      touch(s, at);
      onWorldState(s, payload, at);
      return;
    case 'compacted':
      touch(s, at);
      s.squeezes++;
      if (at !== null) s.squeezedAt = at;
      return;
  }
}

function onEvent(s, p, at, metaCwd = null) {
  switch (p.type) {
    case 'task_started':
      s.turnOpen = true;
      s.turnId = str(p.turn_id);
      s.turnStartedAt = at;
      s.sawTurn = true;
      s.pending.clear();
      return;
    case 'task_complete':
      if (str(p.last_agent_message)) s.lastText = flat(p.last_agent_message, 280);
      closeTurn(s, str(p.turn_id), at, Boolean(p.error));
      return;
    case 'turn_aborted':
      closeTurn(s, str(p.turn_id), at, false);
      return;
    case 'item_completed':
      if (isObject(p.item)) {
        if (p.item.type === 'SubAgentActivity') onSubAgent(s, p.item, at);
        else if (p.item.type === 'CommandExecution' && p.item.process_id !== undefined && p.item.process_id !== null) {
          const stamp = at ?? s.lastAt;
          if (stamp !== null) onCommandCompleted(s, p.item, stamp, s.cwd ?? metaCwd);
        }
      }
      return;
    case 'token_count':
      onTokens(s, p.info);
      return;
  }
}

// How full the context is: the newest model call's tokens, out of what the model holds.
function onTokens(s, info) {
  if (!isObject(info)) return;
  const last = isObject(info.last_token_usage) ? info.last_token_usage : {};
  if (tokens(last.total_tokens) > 0) s.used = tokens(last.total_tokens);
  if (tokens(info.model_context_window) > 0) s.size = tokens(info.model_context_window);
}

function tokens(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function closeTurn(s, turnId, at, error) {
  s.sawTurn = true;
  // A late close for an older turn does not close the turn that is running now.
  if (s.turnOpen && turnId && s.turnId && turnId !== s.turnId) return;
  s.turnOpen = false;
  s.turnId = null;
  s.closedAt = at;
  s.lastError = error;
  s.pending.clear();
}

function onItem(thread, p, at, snippets) {
  const s = thread.state;
  // Reading began mid-file and no turn boundary has been seen yet: we are inside a turn.
  if (thread.partial && !s.sawTurn && !s.turnOpen && (CALLS.has(p.type) || p.type === 'message')) s.turnOpen = true;
  if (CALLS.has(p.type)) onCall(thread, p, at);
  else if (OUTPUTS.has(p.type)) {
    onOutput(thread, p, at);
    if (p.type === 'function_call_output' && p.name === RECEIVED_TOOL) onReceived(thread, p, at, snippets);
  } else if (p.type === 'message') {
    const raw = messageText(p.content).trim();
    if (p.role === 'assistant') {
      const text = flat(raw, 280);
      if (text) s.lastText = text;
    } else if (p.role === 'user' && raw && !INJECTED.test(raw) && s.firstPrompt === null) {
      s.firstPrompt = clip(raw, 2000);
    }
  }
}

function onCall(thread, p, at) {
  const s = thread.state;
  const name = str(p.name) ?? 'tool';
  const args = p.type === 'function_call' ? parseObject(p.arguments) : null;
  const callId = str(p.call_id);
  if (callId) {
    s.pending.delete(callId);
    s.pending.set(callId, { tool: name, detail: toolDetail(args, p.input), at });
  }
  const own = agentPathOf(thread.meta);
  if (name === 'spawn_agent') {
    const task = str(args?.task_name);
    const link = addLink(s, { at, dir: 'down', id: null, path: task ? fullAgentPath(own, task) : null, label: task ? clip(task, 140) : null });
    if (callId) s.spawns.set(callId, link);
  } else if (name === 'exec' || name === 'exec_command' || name === 'shell') {
    const direct = shellCommandText(args?.cmd ?? args?.command);
    const candidates = direct ? [{ cmd: direct, hint: null }] : resolveCodeModeExec(p.input, s.codeStore);
    const defaultCwd = s.cwd ?? normalizePath(str(thread.meta?.cwd));
    for (const resolved of candidates) {
      if (!resolved?.cmd) continue;
      addShellSpawns(
        s.shellSpawns,
        callId,
        resolved.cmd,
        defaultCwd,
        at,
        resolved.hint ? { hint: resolved.hint } : undefined,
      );
    }
  } else if (name === 'wait') {
    const cellId = str(args?.cell_id);
    if (callId && cellId) {
      s.waitCells.set(callId, cellId);
      if (s.waitCells.size > 200) s.waitCells.delete(s.waitCells.keys().next().value);
    }
  } else if (name === 'write_stdin') {
    if (callId && args?.session_id !== undefined && args?.session_id !== null) {
      s.stdinSessions.set(callId, String(args.session_id));
      if (s.stdinSessions.size > 200) s.stdinSessions.delete(s.stdinSessions.keys().next().value);
    }
  } else if (MESSAGE_TOOLS.has(name)) {
    const target = str(args?.target);
    if (target) addLink(s, messageLink(own, parentIdOf(thread.meta), target, at));
  }
}

function onWorldState(s, payload, at) {
  const sessions = payload?.state?.command_sessions?.sessions;
  if (!isObject(sessions)) return;
  const stamp = at ?? s.lastAt;
  if (stamp === null) return;
  for (const [sid, info] of Object.entries(sessions)) {
    if (info === null || (isObject(info) && typeof info.status === 'string' && info.status !== 'Running')) {
      const code = isObject(info) && typeof info.exit_code === 'number' ? info.exit_code : 0;
      closeShellSpawnByTask(s.shellSpawns, `pty:${sid}`, stamp, { error: code !== 0 });
    }
  }
  if (payload.full === true) {
    for (const sp of s.shellSpawns) {
      if (sp.endAt === null && typeof sp.taskId === 'string' && sp.taskId.startsWith('pty:')) {
        const info = sessions[sp.taskId.slice(4)];
        if (!isObject(info) || (typeof info.status === 'string' && info.status !== 'Running')) {
          closeShellSpawnByTask(s.shellSpawns, sp.taskId, stamp);
        }
      }
    }
  }
}

function resolveCodeModeExec(input, codeStore) {
  if (typeof input !== 'string' || !input) return [];
  const active = collectCodeStores(input, codeStore).trim();
  if (!active) return [];

  const found = [];
  // Check stored helper invocations: e.g. await eval(load("opus"))("opus-native-c", ...)
  // or await eval(load("startReviews"))(1, ...) fanning out over ["Fable","Carbon"].
  const loadRe = /(?:eval\s*\(\s*)?\bload\s*\(\s*(['"])([A-Za-z0-9_.-]{1,64})\1\s*\)\s*\)?\s*\(/g;
  let m;
  while ((m = loadRe.exec(active)) !== null) {
    const key = m[2];
    const stored = readCodeStore(codeStore, key);
    if (!stored) continue;
    const callArgs = parseCallArgs(active, loadRe.lastIndex, codeStore);
    for (const expanded of expandStoredHelper(key, stored, callArgs, codeStore)) {
      if (expanded?.cmd) found.push(expanded);
    }
  }
  if (found.length) return found;

  // Direct tools.exec_command({ cmd: ... }) (one or several inside Promise.all)
  const cmdFieldRe = /\bexec_command\s*\(\s*\{[\s\S]{0,4000}?\bcmd\s*:\s*/g;
  const envVal = readCodeStore(codeStore, 'env');
  const envPrefix = envVal ? `${envVal}\n` : '';
  while ((m = cmdFieldRe.exec(active)) !== null) {
    const lit = scanJsStringExpr(active, m.index + m[0].length, codeStore);
    if (lit) {
      found.push({ cmd: `${envPrefix}${lit.value}`, hint: null });
      cmdFieldRe.lastIndex = lit.end;
    }
  }
  if (found.length) return found;
  return [{ cmd: active, hint: null }];
}

function readCodeStore(codeStore, key) {
  if (!codeStore || !codeStore.has(key)) return undefined;
  const val = codeStore.get(key);
  codeStore.delete(key);
  codeStore.set(key, val);
  return val;
}

function collectCodeStores(input, codeStore) {
  if (typeof input !== 'string' || !input) return '';
  const ranges = [];
  const storeRe = /\bstore\s*\(\s*(['"])([A-Za-z0-9_.-]{1,64})\1\s*,/g;
  let m;
  while ((m = storeRe.exec(input)) !== null) {
    const lit = scanJsStringExpr(input, storeRe.lastIndex, codeStore);
    if (!lit) continue;
    if (codeStore) {
      codeStore.delete(m[2]);
      codeStore.set(m[2], lit.value.slice(0, 65536));
      if (codeStore.size > 256) codeStore.delete(codeStore.keys().next().value);
    }
    let end = lit.end;
    while (end < input.length && /\s/.test(input[end])) end++;
    if (input[end] === ')') end++;
    ranges.push([m.index, end]);
    storeRe.lastIndex = end;
  }
  if (!ranges.length) return input;
  let out = '';
  let pos = 0;
  for (const [s, e] of ranges) {
    out += input.slice(pos, s);
    pos = e;
  }
  out += input.slice(pos);
  return out;
}

const GENERIC_HELPER_KEYS = /^(?:claude|codex|fable|opus|sonnet|haiku|astra|grok|agy|run|ps|cmd|script|exec|init|env)$/i;

function helperPrefixes(key, stored, codeStore) {
  if (!codeStore) return '';
  const seen = new Set([key]);
  const parts = [];
  const addKey = (k) => {
    if (!k || seen.has(k)) return;
    seen.add(k);
    const val = readCodeStore(codeStore, k);
    if (typeof val === 'string' && val.trim() && !/^\s*(?:async\s*)?\([^)]*\)\s*=>/.test(val)) {
      parts.push(val);
    }
  };
  addKey('env');
  const refRe = /\bload\s*\(\s*(['"])([A-Za-z0-9_.-]{1,64})\1\s*\)/g;
  let m;
  while ((m = refRe.exec(stored)) !== null) addKey(m[2]);
  return parts.length ? `${parts.join('\n')}\n` : '';
}

function expandStoredHelper(key, stored, callArgs, codeStore) {
  const prefix = helperPrefixes(key, stored, codeStore);
  const fnMatch = /^\s*(?:async\s*)?\(([^)]*)\)\s*=>/.exec(stored);
  const params = fnMatch
    ? fnMatch[1].split(',').map((p) => p.split('=')[0].trim()).filter(Boolean)
    : [];

  // Wrapper like load("ps")(cmd) or load("run")(load("fable")): first call argument IS the shell script
  if (params.length > 0 && /^(?:cmd|command|script)$/i.test(params[0]) && typeof callArgs[0]?.value === 'string') {
    const lk = callArgs[0].loadKey;
    const hint = lk && !GENERIC_HELPER_KEYS.test(lk) ? lk : null;
    return [{ cmd: `${prefix}${callArgs[0].value}`, hint }];
  }

  // Fan-out helpers like `Promise.all(["Fable","Carbon"].map(...))` calling `load("run"+kind)` directly
  // or via a one-hop helper `load("reviewCmd")`.
  const fanOut = expandDynamicFanOut(stored, prefix, codeStore);
  if (fanOut.length) return fanOut;

  let body = stored;
  const innerTpl = /\b(?:cmd|script|command)\s*=\s*(?=String\.raw\s*`|[`'"]|load\s*\()/.exec(stored);
  if (innerTpl) {
    const eqPos = stored.indexOf('=', innerTpl.index) + 1;
    const parsedBody = scanJsStringExpr(stored, eqPos, codeStore);
    if (parsedBody) body = parsedBody.value;
  }

  let hint = null;
  for (let i = 0; i < params.length && i < callArgs.length; i++) {
    const val = callArgs[i]?.value;
    if (typeof val !== 'string') continue;
    body = body.split(`\${${params[i]}}`).join(val);
    if (!hint && /^(?:name|slice|job|label|task_name|id)$/i.test(params[i]) && val.trim()) {
      hint = val.trim();
    }
  }
  const firstVal = callArgs[0]?.value;
  if (!hint && typeof firstVal === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{1,80}$/.test(firstVal)) {
    hint = firstVal;
  }
  return [{ cmd: `${prefix}${body}`, hint }];
}

function expandDynamicFanOut(stored, prefix, codeStore) {
  if (!codeStore) return [];
  const arrMatch = /\[\s*((?:['"][A-Za-z0-9_.-]{1,40}['"]\s*,\s*)*['"][A-Za-z0-9_.-]{1,40}['"])\s*\]/.exec(stored);
  if (!arrMatch) return [];
  const items = [];
  for (const m of arrMatch[1].matchAll(/['"]([A-Za-z0-9_.-]{1,40})['"]/g)) items.push(m[1]);
  if (!items.length || items.length > 12) return [];

  // Look for `load("prefix" + var)` in `stored` itself or any one-hop helper it calls.
  const sources = [stored];
  for (const m of stored.matchAll(/\bload\s*\(\s*(['"])([A-Za-z0-9_.-]{1,64})\1\s*\)/g)) {
    const sub = readCodeStore(codeStore, m[2]);
    if (typeof sub === 'string') sources.push(sub);
  }
  const prefixes = new Set();
  for (const src of sources) {
    for (const m of src.matchAll(/\bload\s*\(\s*(['"])([A-Za-z0-9_.-]{1,32})\1\s*\+\s*[A-Za-z_$][A-Za-z0-9_$]*\s*\)/g)) {
      prefixes.add(m[2]);
    }
  }
  const out = [];
  for (const pfx of prefixes) {
    for (const item of items) {
      const target = readCodeStore(codeStore, `${pfx}${item}`);
      if (typeof target === 'string' && target.trim()) {
        out.push({ cmd: `${prefix}${target}`, hint: GENERIC_HELPER_KEYS.test(item) ? null : item });
      }
    }
  }
  return out;
}

const MAX_CALL_ARGS = 64;
const MAX_JS_NEST = 16;
const LOAD_CALL_AT = /load\s*\(\s*(['"])([A-Za-z0-9_.-]{1,64})\1\s*\)/y;

function parseCallArgs(src, start, codeStore) {
  const args = [];
  let i = start;
  while (i < src.length && args.length < MAX_CALL_ARGS) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (i >= src.length || src[i] === ')' || src[i] === ']' || src[i] === '}') break;
    const prev = i;
    const lit = scanJsStringExpr(src, i, codeStore);
    if (lit) {
      i = lit.end;
      while (i < src.length && /\s/.test(src[i])) i++;
      if (i >= src.length || src[i] === ',' || src[i] === ')') {
        args.push({ value: lit.value, loadKey: lit.loadKey });
      } else {
        // Skip trailing expression tokens (e.g. `.trim()` or `+ fn(...)`) up to the next argument.
        i = skipJsArg(src, i);
        args.push({ value: lit.value, loadKey: null });
      }
    } else {
      i = skipJsArg(src, i);
      args.push(null);
    }
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === ',') i++;
    else if (i === prev) break;
  }
  return args;
}

function skipJsArg(src, start) {
  let i = start;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipJsString(src, i, 0);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      i = close === -1 ? src.length : close + 2;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) break;
      depth--;
    } else if (ch === ',' && depth === 0) break;
    i++;
  }
  return i;
}

function skipJsString(src, start, nest) {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (quote === '`' && ch === '$' && src[i + 1] === '{' && nest < MAX_JS_NEST) {
      i = skipBalancedBraces(src, i + 2, nest + 1);
      continue;
    }
    i++;
  }
  return src.length;
}

function skipBalancedBraces(src, start, nest) {
  let i = start;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if ((ch === "'" || ch === '"' || ch === '`') && nest < MAX_JS_NEST) {
      i = skipJsString(src, i, nest + 1);
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2);
      i = close === -1 ? src.length : close + 2;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    i++;
  }
  return i;
}

// Scans a string literal, load("key"), or '+'-concatenated chain of them.
function scanJsStringExpr(src, start, codeStore) {
  const scanAtom = (pos) => {
    let i = pos;
    while (i < src.length && /\s/.test(src[i])) i++;
    const lit = scanJsString(src, i);
    if (lit) return { value: lit.value, end: lit.end, loadKey: null };
    LOAD_CALL_AT.lastIndex = i;
    const loadCall = LOAD_CALL_AT.exec(src);
    if (loadCall) {
      const k = loadCall[2];
      const val = readCodeStore(codeStore, k);
      if (typeof val === 'string') return { value: val, end: i + loadCall[0].length, loadKey: k };
    }
    return null;
  };
  const first = scanAtom(start);
  if (!first) return null;
  let value = first.value;
  let end = first.end;
  let loadKey = first.loadKey;
  let parts = 1;
  while (end < src.length) {
    let i = end;
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] !== '+') break;
    const next = scanAtom(i + 1);
    if (!next) break;
    value += next.value;
    end = next.end;
    parts++;
  }
  if (parts > 1) loadKey = null;
  return { value, end, loadKey };
}

function scanJsString(src, start) {
  let i = start;
  while (i < src.length && /\s/.test(src[i])) i++;
  let raw = false;
  if (src.startsWith('String.raw', i) && /[\s`]/.test(src[i + 10] || '')) {
    raw = true;
    i += 10;
    while (i < src.length && /\s/.test(src[i])) i++;
  }
  const quote = src[i];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  i++;
  let out = '';
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\' && i + 1 < src.length) {
      const next = src[++i];
      if (raw) {
        out += `\\${next}`;
      } else if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else out += next;
      i++;
      continue;
    }
    if (ch === quote) {
      return { value: out, end: i + 1 };
    }
    if (quote === '`' && ch === '$' && src[i + 1] === '{') {
      const end = skipBalancedBraces(src, i + 2, 0);
      out += src.slice(i, end);
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return null;
}

function hasRuntimePtySignal(outText) {
  if (!outText) return false;
  return (outText.includes('"session_id"') || outText.includes('"session"') || outText.includes('Process running with session ID'))
    && (outText.includes('[ccrun]') || outText.includes('claude-') || outText.includes('gemini-'));
}

function extractPtyEntries(outText) {
  if (!outText) return [];
  const entries = [];
  const seen = new Set();
  const push = (entry) => {
    if (!entry?.sid || seen.has(entry.sid)) return;
    seen.add(entry.sid);
    entries.push(entry);
  };

  const inspectVal = (val, labelHint = null) => {
    if (Array.isArray(val)) {
      if (val.length === 2 && typeof val[0] === 'string' && isObject(val[1])) {
        inspectVal(val[1], val[0]);
      } else {
        for (const el of val) inspectVal(el, labelHint);
      }
      return;
    }
    if (!isObject(val)) return;
    const rawSid = val.session_id ?? val.session;
    if (typeof rawSid === 'number' && Number.isSafeInteger(rawSid) && rawSid > 0) {
      const exited = typeof val.exit_code === 'number';
      push({
        sid: String(rawSid),
        output: typeof val.output === 'string' ? val.output : '',
        exited,
        exitCode: exited ? val.exit_code : null,
        labelHint,
      });
    }
  };

  for (const line of outText.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) continue;
    if (!trimmed.includes('"session_id"') && !trimmed.includes('"session"')) continue;
    try {
      inspectVal(JSON.parse(trimmed));
    } catch {
      // Fall back to regex below.
    }
  }

  if (!entries.length) {
    const classic = /Process running with session ID (\d+)/.exec(outText);
    const classicExit = /Process exited with code (\d+)/.exec(outText);
    if (classic) {
      push({
        sid: classic[1],
        output: outText,
        exited: Boolean(classicExit),
        exitCode: classicExit ? Number(classicExit[1]) : null,
        labelHint: null,
      });
    } else {
      const jsonSid = /"(?:session_id|session)"\s*:\s*(\d+)/.exec(outText);
      const jsonExit = /"exit_code"\s*:\s*(-?\d+)/.exec(outText);
      if (jsonSid) {
        push({
          sid: jsonSid[1],
          output: outText,
          exited: Boolean(jsonExit),
          exitCode: jsonExit ? Number(jsonExit[1]) : null,
          labelHint: null,
        });
      }
    }
  }
  return entries;
}

// Infers an AI CLI spawn from a background PTY's startup output (such as `[ccrun] mode=...`,
// Claude stream-json init, or Antigravity `agy` init) when the launch script itself was opaque JS.
function inferSpawnFromOutput(output, cwd) {
  if (typeof output !== 'string' || !output) return null;
  const effortOf = () => {
    const m = /"(?:effort|effortLevel)"\s*:\s*"(minimal|low|medium|high|xhigh|max)"/i.exec(output)
      ?? /--effort[=\s]+(minimal|low|medium|high|xhigh|max)\b/i.exec(output)
      ?? /\bclaude-[a-z0-9.-]+\s+(minimal|low|medium|high|xhigh|max)\b/i.exec(output)
      ?? /\beffort\s+(minimal|low|medium|high|xhigh|max)\b/i.exec(output);
    return m ? m[1].toLowerCase() : null;
  };
  const claudeModel = /"model"\s*:\s*"(claude-[a-z0-9._-]+)"/i.exec(output)?.[1]
    ?? /\b(claude-(?:fable|opus|sonnet|haiku)-[0-9][a-z0-9._-]*)\b/i.exec(output)?.[1]
    ?? null;
  if (output.includes('[ccrun] mode=') || (claudeModel && /(?:"permissionMode"|"claude_code_version"|"subtype"\s*:\s*"init")/i.test(output))) {
    const sid = /"session_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i.exec(output)?.[1]?.toLowerCase() ?? null;
    const effort = effortOf();
    const out = { tool: 'claude', targetId: sid, cwd: cwd ?? null };
    if (claudeModel) out.model = claudeModel;
    if (effort) out.effort = effort;
    return out;
  }
  const geminiModel = /"model"\s*:\s*"(gemini-[a-z0-9._-]+)"/i.exec(output)?.[1]
    ?? (/\bagy\b/i.test(output) ? /\b(gemini-[0-9][a-z0-9._-]+)\b/i.exec(output)?.[1] : null)
    ?? null;
  if (geminiModel && /(?:"permission_mode"|\bconversation\b|"conversation_id"|\bagy\b)/i.test(output)) {
    const conv = /"conversation_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i.exec(output)?.[1]?.toLowerCase()
      ?? /\bconversation\s+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(output)?.[1]?.toLowerCase()
      ?? null;
    const effort = effortOf();
    const out = { tool: 'antigravity', targetId: conv, cwd: cwd ?? null, model: geminiModel };
    if (effort) out.effort = effort;
    return out;
  }
  const gptModel = /"model"\s*:\s*"(gpt-[a-z0-9._-]+)"/i.exec(output)?.[1] ?? null;
  if (gptModel && /(?:"thread_id"|OpenAI Codex)/i.test(output)) {
    const tid = /"thread_id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i.exec(output)?.[1]?.toLowerCase() ?? null;
    return { tool: 'codex', targetId: tid, cwd: cwd ?? null, model: gptModel };
  }
  const grokModel = /"model"\s*:\s*"(grok-[a-z0-9._-]+)"/i.exec(output)?.[1] ?? null;
  if (grokModel && /(?:"session_id"|"type"\s*:\s*"init")/i.test(output)) {
    return { tool: 'grok', targetId: null, cwd: cwd ?? null, model: grokModel };
  }
  return null;
}

function mergeSpawnFacts(sp, facts) {
  if (!sp || !facts) return;
  if (!sp.model && facts.model) sp.model = facts.model;
  if (!sp.effort && facts.effort) sp.effort = facts.effort;
  if (!sp.targetId && facts.targetId) sp.targetId = facts.targetId;
  if (!sp.cwd && facts.cwd) sp.cwd = facts.cwd;
  if (!sp.label && facts.label) sp.label = facts.label;
  if (!sp.ephemeral && facts.ephemeral) sp.ephemeral = true;
}

function bindPtyEntry(s, callId, sourceKey, isCell, pty, stamp, defaultCwd) {
  const taskId = `pty:${pty.sid}`;
  const inferred = inferSpawnFromOutput(pty.output, defaultCwd);
  let target = s.shellSpawns.find((sp) => sp.taskId === taskId);
  if (!target) {
    let bound = false;
    if (isCell) {
      bound = redeferShellSpawn(s.shellSpawns, `cell:${sourceKey}`, taskId, { tool: inferred?.tool ?? null });
      if (!bound && !inferred) bound = redeferShellSpawn(s.shellSpawns, `cell:${sourceKey}`, taskId);
    } else if (sourceKey) {
      bound = deferShellSpawn(s.shellSpawns, sourceKey, taskId, { tool: inferred?.tool ?? null });
      if (!bound && !inferred) bound = deferShellSpawn(s.shellSpawns, sourceKey, taskId);
    }
    if (bound) target = s.shellSpawns.find((sp) => sp.taskId === taskId);
  }
  if (target) {
    mergeSpawnFacts(target, inferred);
    if (pty.exited && stamp !== null && target.endAt === null) {
      target.endAt = stamp;
      if (pty.exitCode !== 0) target.error = true;
    }
    return;
  }
  if (inferred && stamp !== null) {
    addParsedShellSpawn(s.shellSpawns, callId, inferred, stamp, {
      taskId,
      endAt: pty.exited ? stamp : null,
      error: pty.exited && pty.exitCode !== 0,
    });
  }
}

function applyShellOutput(s, callId, outText, stamp, defaultCwd = null) {
  if (callId && s.stdinSessions.has(callId)) {
    const sid = s.stdinSessions.get(callId);
    s.stdinSessions.delete(callId);
    const exitMatch = /Process exited with code (\d+)/.exec(outText);
    if (exitMatch && stamp !== null) {
      closeShellSpawnByTask(s.shellSpawns, `pty:${sid}`, stamp, { error: Number(exitMatch[1]) !== 0 });
    }
  } else if (callId && s.waitCells.has(callId)) {
    const cellId = s.waitCells.get(callId);
    s.waitCells.delete(callId);
    const runningCell = /Script running with cell ID ([A-Za-z0-9_.:-]+)/.exec(outText);
    const ptys = extractPtyEntries(outText);
    for (const pty of ptys) bindPtyEntry(s, callId, cellId, true, pty, stamp, defaultCwd);
    if (!runningCell && stamp !== null && /Script (?:completed|failed|aborted|terminated)/i.test(outText)) {
      const failed = /Script (?:failed|aborted|terminated)/i.test(outText);
      closeShellSpawnByTask(s.shellSpawns, `cell:${cellId}`, stamp, { error: failed });
    }
  } else {
    const runningCell = /Script running with cell ID ([A-Za-z0-9_.:-]+)/.exec(outText);
    const ptys = extractPtyEntries(outText);
    const exitMatch = /Process exited with code (\d+)/.exec(outText);
    if (ptys.length) {
      for (const pty of ptys) bindPtyEntry(s, callId, callId, false, pty, stamp, defaultCwd);
    }
    if (runningCell && callId) {
      deferShellSpawn(s.shellSpawns, callId, `cell:${runningCell[1]}`);
    } else if (!ptys.length && stamp !== null && callId) {
      closeShellSpawn(s.shellSpawns, callId, stamp, { error: exitMatch ? Number(exitMatch[1]) !== 0 : false });
    }
  }
}

function durationMsOf(dur) {
  if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) return dur;
  if (isObject(dur) && typeof dur.secs === 'number' && Number.isFinite(dur.secs)) {
    const nanos = typeof dur.nanos === 'number' && Number.isFinite(dur.nanos) ? dur.nanos : 0;
    return Math.max(0, Math.round(dur.secs * 1000 + nanos / 1e6));
  }
  return 0;
}

function onCommandCompleted(s, item, stamp, defaultCwd) {
  const taskId = `pty:${item.process_id}`;
  const code = typeof item.exit_code === 'number' ? item.exit_code : 0;
  const failed = code !== 0 || item.status === 'failed';
  const cmd = shellCommandText(item.command);
  const cwd = normalizePath(str(item.cwd)) ?? defaultCwd;
  const parsedList = cmd ? parseShellSpawns(cmd, cwd) : [];
  const existing = s.shellSpawns.filter((sp) => sp.taskId === taskId);
  if (existing.length) {
    closeShellSpawnByTask(s.shellSpawns, taskId, stamp, { error: failed });
    for (const sp of existing) {
      const match = parsedList.find((p) => p.tool === sp.tool) ?? parsedList[0];
      if (match) mergeSpawnFacts(sp, match);
    }
    return;
  }
  if (!parsedList.length) return;
  const durMs = durationMsOf(item.duration);
  const startAt = durMs > 0 && durMs < 24 * HOUR ? Math.max(0, stamp - durMs) : stamp;
  for (const parsed of parsedList) {
    const dup = s.shellSpawns.find((sp) => sp.tool === parsed.tool
      && (!sp.model || !parsed.model || sp.model === parsed.model)
      && Math.abs(sp.at - startAt) <= 15_000
      && (sp.endAt === null || Math.abs(sp.endAt - stamp) <= 15_000));
    if (dup) {
      mergeSpawnFacts(dup, parsed);
      if (dup.endAt === null) {
        dup.endAt = stamp;
        if (failed) dup.error = true;
      }
      continue;
    }
    addParsedShellSpawn(s.shellSpawns, null, parsed, startAt, { taskId, endAt: stamp, error: failed });
  }
}

function onOutput(thread, p, at) {
  const s = thread.state;
  const callId = str(p.call_id);
  if (!callId) return;
  s.pending.delete(callId);
  const outText = outputText(p.output) ?? '';
  const stamp = at ?? s.lastAt;
  const defaultCwd = s.cwd ?? normalizePath(str(thread.meta?.cwd));
  applyShellOutput(s, callId, outText, stamp, defaultCwd);
  const link = s.spawns.get(callId);
  if (!link) return;
  s.spawns.delete(callId);
  // spawn_agent answers with the new agent's full path, e.g. {"task_name":"/root/scout"}.
  const result = parseObject(outputText(p.output));
  const spawned = str(result?.task_name) ?? str(result?.agent_path);
  if (spawned?.startsWith('/')) link.path = spawned;
}

// Another thread's message to this one. Only the sender and a short label are kept, never the text.
function onReceived(thread, p, at, snippets) {
  if (at === null) return;
  const message = delegationOf(outputText(p.output), snippets);
  if (!message || message.from === thread.id) return;
  const s = thread.state;
  s.received.push({ at, from: message.from, label: message.label });
  if (s.received.length > MAX_RECEIVED) s.received.shift();
}

// <codex_delegation><source_thread_id>UUID</source_thread_id><input>TEXT</input></codex_delegation>,
// possibly with whitespace and other tags around it. The sender id is looked for outside <input>,
// so a message cannot claim to come from someone else.
function delegationOf(text, snippets) {
  const start = text.indexOf(DELEGATION_OPEN);
  const end = text.lastIndexOf(DELEGATION_CLOSE);
  if (start === -1 || end < start) return null;
  const block = text.slice(start + DELEGATION_OPEN.length, end);
  const input = DELEGATION_INPUT.exec(block);
  const rest = input ? block.slice(0, input.index) + block.slice(input.index + input[0].length) : block;
  const from = idOf(DELEGATION_SOURCE.exec(rest)?.[1]);
  if (!from || !UUID.test(from)) return null;
  return { from, label: snippets && input ? firstLine(input[1], 140) : null };
}

function onSubAgent(s, item, at) {
  const id = idOf(item.agent_thread_id);
  const agentPath = str(item.agent_path);
  if (id && agentPath) s.paths.set(agentPath, id);
  if (item.kind !== 'completed' || !(id || agentPath)) return;
  addLink(s, { at, dir: 'up', id, path: agentPath, label: null });
  if (id && at !== null) s.completed.set(id, at);
}

// A message to an ancestor (usually "/root", or the parent's thread id) is a report up;
// anything else goes down.
function messageLink(own, parentId, target, at) {
  if (UUID.test(target)) {
    const id = target.toLowerCase();
    return { at, dir: id === parentId ? 'up' : 'down', id, path: null, label: null };
  }
  const full = fullAgentPath(own, target);
  const up = own !== null && own.startsWith(`${full}/`);
  return { at, dir: up ? 'up' : 'down', id: null, path: full, label: null };
}

function addLink(s, link) {
  s.links.push(link);
  if (s.links.length > MAX_LINKS) s.links.shift();
  return link;
}

function touch(s, at) {
  if (at === null) return;
  if (s.lastAt === null || at > s.lastAt) s.lastAt = at;
  if (s.firstAt === null || at < s.firstAt) s.firstAt = at;
}

function isInherited(meta, rec) {
  const start = meta?.subagent_history_start_ordinal;
  return typeof start === 'number' && typeof rec.ordinal === 'number' && rec.ordinal < start;
}

// ---- snapshot helpers ----

function contextOf(list) {
  const byId = new Map(list.map((thread) => [thread.id, thread]));
  const trees = new Map(list.map((thread) => [thread.id, treeOf(thread, byId)]));
  const ids = new Map(); // tree id + agent path -> thread id
  const done = new Map(); // child thread id -> newest completion time
  for (const thread of list) {
    const own = agentPathOf(thread.meta);
    if (own) ids.set(pathKey(trees.get(thread.id), own), thread.id);
  }
  for (const thread of list) {
    const tree = trees.get(thread.id);
    for (const [agentPath, id] of thread.state.paths) {
      const key = pathKey(tree, agentPath);
      if (!ids.has(key)) ids.set(key, id);
    }
    for (const [id, at] of thread.state.completed) {
      if (!(done.get(id) >= at)) done.set(id, at);
    }
  }
  return { trees, ids, done, byId };
}

// ---- coordinator registry ----

const EMPTY_REGISTRY = Object.freeze({ workers: new Map(), coordinators: new Set(), superintendent: null, imported: new Set() });

// Codex coordinators record the workers they start in coordinators/registry.sqlite3 (one JSON record
// per row), and the suite superintendent in coordinators/superintendent.json. Opened read-only and
// closed again at once; any problem means "no registry".
export function readRegistry(root) {
  const dir = path.join(root, 'coordinators');
  const out = {
    workers: new Map(),
    coordinators: new Set(),
    superintendent: idOf(readJsonFile(path.join(dir, 'superintendent.json'))?.threadId),
    imported: importedThreads(root),
  };
  const file = path.join(dir, 'registry.sqlite3');
  if (!sqlite || !isFile(file)) return out;
  let db = null;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    // Each project has one current coordinator; replaced ones are marked "retired". A worker hangs
    // under the current coordinator of its project, which is the Sergeant of the repo it works in,
    // even when an older coordinator thread started it.
    const current = new Map(); // project id -> { id, at }
    for (const record of records(db, 'coordinators')) {
      const id = idOf(record.threadId);
      if (!id || record.state === 'retired') continue;
      out.coordinators.add(id);
      const project = typeof record.projectId === 'string' ? record.projectId : null;
      const at = Date.parse(record.updatedAt ?? record.createdAt ?? '') || 0;
      if (project && !(current.get(project)?.at > at)) current.set(project, { id, at });
    }
    for (const record of records(db, 'worker_tasks')) {
      const id = idOf(record.threadId);
      const project = typeof record.projectId === 'string' ? current.get(record.projectId)?.id : null;
      const boss = project ?? idOf(record.coordinatorThreadId);
      if (id && boss && id !== boss) out.workers.set(id, boss);
    }
  } catch {
    return { ...EMPTY_REGISTRY, superintendent: out.superintendent, imported: out.imported };
  } finally {
    try {
      db?.close();
    } catch {
      // Already closed.
    }
  }
  return out;
}

// Threads Codex made by importing another tool's sessions (external_agent_session_imports.json).
// They copy sessions Pleni already shows from that tool, so they are left out like archived ones.
function importedThreads(root) {
  const out = new Set();
  const raw = readJsonFile(path.join(root, 'external_agent_session_imports.json'));
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? Object.values(raw).flat() : [];
  for (const item of list) {
    const id = idOf(item?.imported_thread_id);
    if (id) out.add(id);
  }
  return out;
}

function records(db, table) {
  const out = [];
  for (const row of db.prepare(`SELECT record FROM ${table}`).all()) {
    try {
      const record = JSON.parse(String(row.record));
      if (record && typeof record === 'object') out.push(record);
    } catch {
      // A damaged row is skipped.
    }
  }
  return out;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// Agent paths such as "/root/scout" are only unique inside one tree of threads.
function treeOf(thread, byId) {
  const session = idOf(thread.meta.session_id);
  if (session) return session;
  let current = thread;
  for (let hops = 0; hops < 20; hops++) {
    const parent = parentIdOf(current.meta);
    if (!parent) return current.id;
    if (!byId.has(parent)) return parent;
    current = byId.get(parent);
  }
  return current.id;
}

function linksOf(thread, ctx, snippets) {
  const tree = ctx.trees.get(thread.id);
  const links = [];
  for (const link of thread.state.links) {
    const other = otherOf(link, tree, ctx);
    if (!other || link.at === null) continue;
    links.push({ at: link.at, dir: link.dir, other, label: snippets ? link.label : null });
  }
  return links;
}

function otherOf(link, tree, ctx) {
  if (link.id) return `codex:${link.id}`;
  if (!link.path) return null;
  const id = ctx.ids.get(pathKey(tree, link.path));
  return id ? `codex:${id}` : `path:${link.path}`;
}

function statusOf(s, doneAt, t, w) {
  // The parent's "completed" counts only if it is newer than the sub-agent's latest turn.
  const finished = doneAt !== undefined && (s.turnStartedAt === null || doneAt >= s.turnStartedAt);
  if (s.turnOpen && !finished) {
    return s.lastAt !== null && t - s.lastAt <= w.staleMinutes * MINUTE ? 'working' : 'idle';
  }
  if (s.lastError) return 'error';
  if (finished) return 'done';
  if (s.closedAt !== null && t - s.closedAt <= w.activeMinutes * MINUTE) return 'ready';
  return 'idle';
}

// A turn held open by an unanswered request for the person's input. The async form returns at once,
// so only the waiting form counts. It stays until answered, however long that takes.
function needsOf(s) {
  if (!s.turnOpen) return null;
  for (const call of s.pending.values()) {
    if (call.tool === 'request_user_input') return { kind: 'input', at: call.at ?? s.lastAt };
  }
  return null;
}

function isReviewer(meta, s) {
  return meta.source?.subagent?.other === 'guardian' || s.model === 'codex-auto-review';
}

function parentIdOf(meta) {
  return idOf(meta?.parent_thread_id) ?? idOf(meta?.source?.subagent?.thread_spawn?.parent_thread_id);
}

function agentPathOf(meta) {
  const own = str(meta?.agent_path) ?? str(meta?.source?.subagent?.thread_spawn?.agent_path);
  if (own) return own;
  return parentIdOf(meta) ? null : ROOT_AGENT;
}

function fullAgentPath(own, name) {
  if (name.startsWith('/') || !own) return name;
  return `${own}/${name}`;
}

function pathKey(tree, agentPath) {
  return `${tree}\n${agentPath}`;
}

function windowOf(settings) {
  const w = isObject(settings?.window) ? settings.window : {};
  const pick = (name) => (Number.isFinite(w[name]) && w[name] > 0 ? w[name] : WINDOW[name]);
  return { activeMinutes: pick('activeMinutes'), recentHours: pick('recentHours'), staleMinutes: pick('staleMinutes') };
}

// ---- detail ----

// Reads complete lines from `since` (or the last DETAIL_BYTES) to the end. If the file grows
// between the size check and the read, the window would shift, so try again.
function readFrom(file, since) {
  for (let attempt = 1; ; attempt++) {
    const size = fs.statSync(file).size;
    const from = since !== null && since <= size ? Math.max(since, size - DETAIL_BYTES) : Math.max(0, size - DETAIL_BYTES);
    const tail = new JsonlTail(file, { maxInitialBytes: size - from });
    const out = tail.read();
    if (out.size === size || attempt >= 3) return { records: out.records, next: tail.offset };
  }
}

function eventsOf(records, meta, snippets) {
  const tools = new Map(); // call_id -> tool name
  const events = [];
  const push = (at, kind, tool, text) => {
    events.push({ at, kind, tool, text: snippets && text ? clip(text, 2000) : null });
  };
  for (const rec of records) {
    if (isInherited(meta, rec)) continue;
    const p = isObject(rec.payload) ? rec.payload : {};
    const at = time(rec.timestamp);
    if (rec.type === 'response_item') {
      if (p.type === 'message') {
        const text = messageText(p.content).trim();
        if (p.role === 'assistant') push(at, 'assistant', null, text);
        else if (p.role === 'user' && !INJECTED.test(text)) push(at, 'user', null, text);
      } else if (p.type === 'reasoning') {
        push(at, 'thinking', null, null);
      } else if (CALLS.has(p.type)) {
        const name = str(p.name) ?? 'tool';
        if (str(p.call_id)) tools.set(p.call_id, name);
        push(at, 'tool', name, toolDetail(p.type === 'function_call' ? parseObject(p.arguments) : null, p.input));
      } else if (OUTPUTS.has(p.type)) {
        push(at, 'result', tools.get(p.call_id) ?? str(p.name), outputText(p.output).trim());
      }
    } else if (rec.type === 'event_msg') {
      if (p.type === 'task_complete' && p.error) push(at, 'error', null, errorText(p.error));
      else if (p.type === 'turn_aborted') push(at, 'error', null, str(p.reason) ? `Stopped: ${p.reason}` : 'Stopped');
    }
  }
  return events;
}

function cursorOf(since) {
  if (typeof since === 'number' && Number.isSafeInteger(since) && since >= 0) return since;
  if (typeof since === 'string' && /^\d{1,15}$/.test(since)) return Number(since);
  return null;
}

function errorText(error) {
  if (typeof error === 'string') return error;
  return str(error?.message) ?? 'The turn ended with an error.';
}

// ---- text helpers ----

// Short words about what a tool call does (<=140 chars), from its arguments or free-form input.
function toolDetail(args, input) {
  let text = null;
  if (args) text = argsDetail(args);
  else if (typeof input === 'string') {
    const patched = PATCH_FILE.exec(input);
    text = patched ? baseName(patched[1].trim()) : firstLine(input, 80);
  }
  return text ? clip(text, 140) : null;
}

function argsDetail(a) {
  const description = str(a.description);
  if (description) return firstLine(description, 80);
  const command = commandText(a.cmd ?? a.command);
  if (command) return firstLine(command, 80);
  const file = str(a.file_path) ?? str(a.path);
  if (file) return baseName(file);
  const pattern = str(a.pattern) ?? str(a.query);
  if (pattern) return pattern;
  const agent = str(a.task_name) ?? str(a.target);
  if (agent) return agent;
  const url = str(a.url);
  return url ? hostOf(url) : null;
}

function commandText(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((part) => typeof part === 'string').join(' ');
  return null;
}

// Unwraps argv arrays like ['powershell.exe', '-Command', '<multiline script>'] losslessly.
function shellCommandText(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value) || value.length === 0) return null;
  const parts = value.filter((part) => typeof part === 'string');
  if (!parts.length) return null;
  const bin = (parts[0].split(/[\\/]+/).pop() || '').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  if (bin === 'powershell' || bin === 'pwsh' || bin === 'bash' || bin === 'sh' || bin === 'zsh' || bin === 'cmd') {
    for (let i = 1; i < parts.length - 1; i++) {
      const flag = parts[i].toLowerCase();
      if (flag === '-command' || flag === '-c' || flag === '-lc' || flag === '/c') return parts[i + 1];
    }
  }
  return parts.map((p) => (/\s/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p)).join(' ');
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((part) => isObject(part) && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function outputText(output) {
  if (typeof output === 'string') return output;
  return messageText(output);
}

function firstLine(text, max) {
  const line = text.split('\n').map((part) => part.trim()).find(Boolean);
  return line ? clip(line.replace(/\s+/g, ' '), max) : null;
}

function flat(text, max) {
  if (typeof text !== 'string') return null;
  const value = text.replace(/\s+/g, ' ').trim();
  return value ? clip(value, max) : null;
}

function clip(text, max) {
  if (text.length <= max) return text;
  let end = max - 1;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end--; // do not split a surrogate pair
  return `${text.slice(0, end)}…`;
}

function baseName(file) {
  const parts = normalizePath(file).split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

function hostOf(url) {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

// Windows long paths: \\?\C:\x becomes C:\x and \\?\UNC\server\share becomes \\server\share.
function normalizePath(value) {
  if (typeof value !== 'string' || !value) return null;
  if (value.startsWith('\\\\?\\UNC\\')) return `\\\\${value.slice(8)}`;
  if (value.startsWith('\\\\?\\')) return value.slice(4);
  return value;
}

// ---- small helpers ----

function fileKey(file) {
  return process.platform === 'win32' ? file.toLowerCase() : file;
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function idOf(value) {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase();
  return THREAD_ID.test(id) ? id : null;
}

function str(value) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function time(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parseObject(text) {
  if (typeof text !== 'string') return null;
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
