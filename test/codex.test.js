import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import v8 from 'node:v8';
import vm from 'node:vm';
import { cleanSettings } from '../src/config.js';
import { createCodexSource } from '../src/sources/codex.js';

const MiB = 1024 * 1024;
const MINUTE = 60 * 1000;
const T0 = Math.floor(Date.now() / 1000) * 1000;

const MAIN = '0199a000-0000-7000-8000-000000000001';
const CHILD = '0199a000-0000-7000-8000-000000000002';
const OTHER = '0199a000-0000-7000-8000-000000000003';
const GUARD = '0199a000-0000-7000-8000-000000000004';
const STRANGER = '0199a000-0000-7000-8000-0000000000ff';
const idAt = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, '0')}`;

// ---- fixture helpers ----

function codexHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pleni-codex-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const iso = (ms) => new Date(ms).toISOString();
const line = (record) => `${JSON.stringify(record)}\n`;

function rollout(root, id, { day = '2026/10/12', archived = false, meta = {}, records = [], mtime = T0 - MINUTE, at = T0 - 30 * MINUTE } = {}) {
  const dir = archived ? path.join(root, 'archived_sessions') : path.join(root, 'sessions', ...day.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2026-10-12T09-00-00-${id}.jsonl`);
  const head = {
    timestamp: iso(at),
    ordinal: 0,
    type: 'session_meta',
    payload: {
      id,
      timestamp: iso(at),
      cwd: '/home/ada/project',
      originator: 'codex_cli_rs',
      cli_version: '1.0.0',
      git: { branch: 'main' },
      ...meta,
    },
  };
  fs.writeFileSync(file, [head, ...records].map(line).join(''));
  setMtime(file, mtime);
  return file;
}

function setMtime(file, ms) {
  fs.utimesSync(file, ms / 1000, ms / 1000);
}

const append = (file, ...records) => fs.appendFileSync(file, records.map(line).join(''));

const rec = (type, ms, payload, ordinal) => ({ timestamp: iso(ms), ...(ordinal === undefined ? {} : { ordinal }), type, payload });
const started = (ms, turn = 't1', ord) => rec('event_msg', ms, { type: 'task_started', turn_id: turn }, ord);
const completed = (ms, turn = 't1', extra = {}, ord) =>
  rec('event_msg', ms, { type: 'task_complete', turn_id: turn, last_agent_message: null, ...extra }, ord);
const aborted = (ms, turn = 't1') => rec('event_msg', ms, { type: 'turn_aborted', turn_id: turn, reason: 'interrupted' });
const context = (ms, model, effort, ord) => rec('turn_context', ms, { model, effort, cwd: '/home/ada/project' }, ord);
const say = (ms, text, ord) => rec('response_item', ms, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }, ord);
const ask = (ms, text) => rec('response_item', ms, { type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
const think = (ms) => rec('response_item', ms, { type: 'reasoning', summary: [], encrypted_content: 'zz' });
const call = (ms, name, args, callId, ord) =>
  rec('response_item', ms, { type: 'function_call', name, arguments: JSON.stringify(args), call_id: callId }, ord);
const exec = (ms, input, callId) =>
  rec('response_item', ms, { type: 'custom_tool_call', name: 'exec', input, call_id: callId, status: 'completed' });
const output = (ms, callId, text, type = 'function_call_output') => rec('response_item', ms, { type, call_id: callId, output: text });
// A message another thread sent: recorded in the recipient's file as the output of send_message_to_thread.
const delegation = (from, text) =>
  `<codex_delegation>\n  <source_thread_id>${from}</source_thread_id>\n  <input>${text}</input>\n</codex_delegation>`;
const received = (ms, out, ord, extra = {}) =>
  rec('response_item', ms, { type: 'function_call_output', name: 'send_message_to_thread', namespace: 'codex_app', output: out, ...extra }, ord);
const subAgent = (ms, kind, threadId, agentPath) =>
  rec('event_msg', ms, {
    type: 'item_completed',
    thread_id: MAIN,
    turn_id: 't1',
    item: { type: 'SubAgentActivity', id: 'x', kind, agent_thread_id: threadId, agent_path: agentPath },
  });

function childMeta(extra = {}) {
  return {
    parent_thread_id: MAIN,
    session_id: MAIN,
    agent_nickname: 'Scout',
    agent_path: '/root/scout',
    subagent_history_start_ordinal: 5,
    source: {
      subagent: { thread_spawn: { parent_thread_id: MAIN, depth: 1, agent_path: '/root/scout', agent_nickname: 'Scout', agent_role: null } },
    },
    ...extra,
  };
}

function open(root, { content = 'snippets', window } = {}) {
  const clock = { now: T0 };
  const settings = cleanSettings({ content, window });
  const source = createCodexSource({ root, settings, now: () => clock.now });
  const poll = () => {
    const result = source.poll();
    assert.equal(result.ok, true, result.error);
    return result;
  };
  const session = (id) => poll().sessions.find((s) => s.id === id);
  return { clock, source, poll, session };
}

// ---- discovery ----

test('finds rollouts in every day folder and in archived_sessions', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { day: '2026/10/12' });
  rollout(root, idAt(2), { day: '2026/09/01', mtime: T0 - 2 * 60 * MINUTE }); // old folder, still being written
  rollout(root, idAt(3), { day: '2026/09/01', mtime: T0 - 48 * 60 * MINUTE }); // older than recentHours
  rollout(root, idAt(4), { archived: true });
  fs.writeFileSync(path.join(root, 'sessions', '2026', '10', '12', 'notes.txt'), 'hello\n');
  fs.writeFileSync(path.join(root, 'sessions', '2026', '10', '12', 'rollout-no-id.jsonl'), '{}\n');

  const { sessions, root: reported } = open(root).poll();
  assert.equal(reported, root);
  assert.deepEqual(sessions.map((s) => s.id), [idAt(1), idAt(2), idAt(4)]);
  assert.deepEqual(sessions.map((s) => s.archived), [false, false, true]);
  assert.equal(sessions[0].key, `codex:${idAt(1)}`);
  assert.equal(sessions[0].platform, 'codex');
});

test('keeps only the newest 300 rollouts', (t) => {
  const root = codexHome(t);
  for (let n = 1; n <= 305; n++) rollout(root, idAt(n), { mtime: T0 - n * 1000 });
  const ids = open(root).poll().sessions.map((s) => s.id);
  assert.equal(ids.length, 300);
  for (let n = 301; n <= 305; n++) assert.ok(!ids.includes(idAt(n)), `${n} should be left out`);
  assert.ok(ids.includes(idAt(300)));
});

test('looks for new rollout files every 30 seconds', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1));
  const { clock, poll } = open(root);
  assert.equal(poll().sessions.length, 1);

  rollout(root, idAt(2), { mtime: T0 });
  clock.now = T0 + 10 * 1000;
  assert.equal(poll().sessions.length, 1);
  clock.now = T0 + 31 * 1000;
  assert.equal(poll().sessions.length, 2);
});

test('a missing Codex folder is reported, not thrown', (t) => {
  const root = codexHome(t);
  const gone = createCodexSource({ root: path.join(root, 'nope'), settings: cleanSettings({}) }).poll();
  assert.equal(gone.ok, false);
  assert.match(gone.error, /could not find/);
  assert.deepEqual(gone.sessions, []);

  const unset = createCodexSource({ root: null, settings: cleanSettings({}) }).poll();
  assert.equal(unset.ok, false);
  assert.equal(typeof unset.error, 'string');
});

test('a folder with no sessions yet is fine', (t) => {
  const root = codexHome(t);
  const result = open(root).poll();
  assert.deepEqual(result.sessions, []);
});

// ---- session_meta ----

test('reads a session_meta head line that is several megabytes long', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    meta: { cwd: '/home/ada/big', git: { branch: 'feature/x' }, originator: 'codex_vscode', base_instructions: { text: 'x'.repeat(5 * MiB) } },
    records: [
      context(T0 - 5 * MINUTE, 'gpt-test', 'high'),
      started(T0 - 5 * MINUTE),
      say(T0 - 4 * MINUTE, 'All set.'),
      completed(T0 - 3 * MINUTE),
    ],
  });
  const s = open(root).session(MAIN);
  assert.equal(s.cwd, '/home/ada/big');
  assert.equal(s.branch, 'feature/x');
  assert.equal(s.entrypoint, 'codex_vscode');
  assert.equal(s.startedAt, T0 - 30 * MINUTE);
  assert.equal(s.lastAt, T0 - 3 * MINUTE);
  assert.equal(s.model, 'gpt-test');
  assert.equal(s.status, 'ready');
  assert.equal(s.lastText, 'All set.');
  assert.equal(s.kind, 'session');
  assert.equal(s.parentKey, null);
});

test('only the session_meta fields Pleni uses are kept in memory', (t) => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const root = codexHome(t);
  const big = { text: 'x'.repeat(MiB) };
  for (let n = 1; n <= 40; n++) rollout(root, idAt(n), { meta: { base_instructions: big } });
  gc();
  const before = process.memoryUsage().heapUsed;
  const { source } = open(root);
  source.poll();
  gc();
  const held = process.memoryUsage().heapUsed - before;
  assert.ok(held < 16 * MiB, `the source holds ${Math.round(held / MiB)} MiB`);
  const s = source.poll().sessions;
  assert.equal(s.length, 40);
  assert.equal(s[0].cwd, '/home/ada/project');
  assert.equal(s[0].branch, 'main');
});

test('\\\\?\\ prefixes are removed from cwd', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { meta: { cwd: '\\\\?\\C:\\Users\\ada\\project' } });
  rollout(root, idAt(2), { meta: { cwd: '\\\\?\\UNC\\server\\share\\ada' } });
  const { poll } = open(root);
  const [a, b] = poll().sessions;
  assert.equal(a.cwd, 'C:\\Users\\ada\\project');
  assert.equal(b.cwd, '\\\\server\\share\\ada');
});

// ---- sub-agents and reviewers ----

test('a sub-agent skips the history it inherited from its parent', (t) => {
  const root = codexHome(t);
  rollout(root, CHILD, {
    meta: childMeta(),
    records: [
      context(T0 - 20 * MINUTE, 'parent-model', 'xhigh', 1),
      started(T0 - 20 * MINUTE, 'p1', 2),
      say(T0 - 19 * MINUTE, 'parent words', 3),
      call(T0 - 19 * MINUTE, 'exec_command', { cmd: 'parent command' }, 'p-call', 4),
      context(T0 - 3 * MINUTE, 'gpt-test-mini', 'low', 5),
      started(T0 - 3 * MINUTE, 'c1', 6),
      say(T0 - 2 * MINUTE, 'child words', 7),
      completed(T0 - 2 * MINUTE, 'c1', { last_agent_message: 'child done' }, 8),
    ],
  });
  const { session, source } = open(root);
  const s = session(CHILD);
  assert.equal(s.kind, 'agent');
  assert.equal(s.parentKey, `codex:${MAIN}`);
  assert.equal(s.title, 'Scout');
  assert.equal(s.titleSource, 'agent_nickname');
  assert.equal(s.model, 'gpt-test-mini');
  assert.equal(s.effort, 'low');
  assert.equal(s.lastText, 'child done');
  assert.equal(s.status, 'ready');
  assert.equal(s.activity, null);

  const texts = source.detail(`codex:${CHILD}`).events.map((e) => e.text);
  assert.ok(texts.includes('child words'));
  assert.ok(!texts.includes('parent words'));
});

test('automatic reviewers are marked as reviewers', (t) => {
  const root = codexHome(t);
  rollout(root, GUARD, { meta: { parent_thread_id: MAIN, source: { subagent: { other: 'guardian' } } } });
  rollout(root, OTHER, { meta: { parent_thread_id: MAIN }, records: [context(T0 - MINUTE, 'codex-auto-review', 'low')] });
  rollout(root, MAIN);
  const { poll } = open(root);
  const byId = Object.fromEntries(poll().sessions.map((s) => [s.id, s]));
  assert.equal(byId[GUARD].kind, 'reviewer');
  assert.equal(byId[GUARD].parentKey, `codex:${MAIN}`);
  assert.equal(byId[GUARD].title, null);
  assert.equal(byId[OTHER].kind, 'reviewer');
  assert.equal(byId[MAIN].kind, 'session');
});

test('model and effort come from the latest turn_context', (t) => {
  const root = codexHome(t);
  const file = rollout(root, MAIN, { records: [context(T0 - 9 * MINUTE, 'gpt-old', 'low'), context(T0 - 8 * MINUTE, 'gpt-new', 'high')] });
  const { session } = open(root);
  assert.equal(session(MAIN).model, 'gpt-new');
  assert.equal(session(MAIN).effort, 'high');

  append(file, context(T0 - 7 * MINUTE, 'gpt-plain'));
  assert.equal(session(MAIN).model, 'gpt-plain');
  assert.equal(session(MAIN).effort, null);
});

// ---- turns and status ----

test('turn status: working, stale, ready, old, error, aborted', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - MINUTE)] });
  rollout(root, idAt(2), { records: [started(T0 - 40 * MINUTE)] });
  rollout(root, idAt(3), { records: [started(T0 - 5 * MINUTE), completed(T0 - 4 * MINUTE)] });
  rollout(root, idAt(4), { records: [started(T0 - 25 * MINUTE), completed(T0 - 20 * MINUTE)] });
  const failure = { error: { message: 'Quota reached', codex_error_info: 'other' } };
  rollout(root, idAt(5), { records: [started(T0 - 2 * MINUTE), completed(T0 - MINUTE, 't1', failure)] });
  rollout(root, idAt(6), { records: [started(T0 - 3 * MINUTE), aborted(T0 - 2 * MINUTE)] });
  rollout(root, idAt(7), { records: [started(T0 - 3 * MINUTE, 'a'), started(T0 - 2 * MINUTE, 'b'), completed(T0 - MINUTE, 'a')] });
  rollout(root, idAt(8));

  const status = Object.fromEntries(open(root).poll().sessions.map((s) => [s.id, s.status]));
  assert.deepEqual(status, {
    [idAt(1)]: 'working',
    [idAt(2)]: 'idle',
    [idAt(3)]: 'ready',
    [idAt(4)]: 'idle',
    [idAt(5)]: 'error',
    [idAt(6)]: 'ready',
    [idAt(7)]: 'working',
    [idAt(8)]: 'idle',
  });
});

test('the stale and active windows come from settings', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 40 * MINUTE)] });
  rollout(root, idAt(2), { records: [completed(T0 - 20 * MINUTE)] });
  const status = Object.fromEntries(
    open(root, { window: { staleMinutes: 60, activeMinutes: 30 } }).poll().sessions.map((s) => [s.id, s.status]),
  );
  assert.deepEqual(status, { [idAt(1)]: 'working', [idAt(2)]: 'ready' });
});

test('a sub-agent is done once its parent records it completed', (t) => {
  const root = codexHome(t);
  const parent = rollout(root, MAIN, { records: [started(T0 - 10 * MINUTE, 'm1')] });
  const child = rollout(root, CHILD, {
    meta: childMeta(),
    records: [started(T0 - 5 * MINUTE, 'c1', 5), completed(T0 - 3 * MINUTE, 'c1', { last_agent_message: 'found it' }, 6)],
  });
  const { session, clock } = open(root);
  assert.equal(session(CHILD).status, 'ready');

  append(parent, subAgent(T0 - 2 * MINUTE, 'completed', CHILD, '/root/scout'));
  assert.equal(session(CHILD).status, 'done');

  // A follow-up starts a new turn after the completion: working again.
  clock.now = T0 + MINUTE;
  append(child, started(T0 + MINUTE, 'c2', 7));
  assert.equal(session(CHILD).status, 'working');

  append(child, completed(T0 + 2 * MINUTE, 'c2', {}, 8));
  append(parent, subAgent(T0 + 2 * MINUTE, 'completed', CHILD, '/root/scout'));
  clock.now = T0 + 3 * MINUTE;
  assert.equal(session(CHILD).status, 'done');
});

test('a turn that began before the read window still counts as open', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    records: [
      context(T0 - 3 * MINUTE, 'gpt-early', 'medium'),
      started(T0 - 2 * MINUTE),
      exec(T0 - 2 * MINUTE, 'cat big.log', 'c1'),
      output(T0 - 2 * MINUTE, 'c1', 'y'.repeat(5 * MiB), 'custom_tool_call_output'),
      exec(T0 - MINUTE, 'npm test', 'c2'),
    ],
  });
  const s = open(root).session(MAIN);
  assert.equal(s.status, 'working');
  assert.deepEqual(s.activity, { tool: 'exec', detail: 'npm test', at: T0 - MINUTE });
  // The turn_context is outside the tail, so it is found near the start of the file.
  assert.equal(s.model, 'gpt-early');
  assert.equal(s.effort, 'medium');
});

test('after a long pause, a file that grew a lot is read again from near its end', (t) => {
  const root = codexHome(t);
  const file = rollout(root, MAIN, {
    records: [
      context(T0 - 20 * MINUTE, 'gpt-test', 'high'),
      started(T0 - 20 * MINUTE, 't1'),
      call(T0 - 19 * MINUTE, 'spawn_agent', { task_name: 'scout' }, 's1'),
    ],
  });
  const { session } = open(root);
  assert.equal(session(MAIN).links.length, 1);

  // While nobody polls, about 20 MiB arrive. The message lies far from the end, so it is skipped.
  append(file, call(T0 - 18 * MINUTE, 'send_message', { target: '/root/gap' }, 'g1'));
  for (let n = 0; n < 20; n++) append(file, output(T0 - 10 * MINUTE, `f${n}`, 'y'.repeat(MiB)));
  append(file, completed(T0 - 5 * MINUTE, 't1'), started(T0 - MINUTE, 't2'), exec(T0 - MINUTE, 'npm test', 'c1'));

  const s = session(MAIN);
  assert.deepEqual(s.links.map((link) => link.other), ['path:/root/scout']);
  assert.equal(s.status, 'working');
  assert.deepEqual(s.activity, { tool: 'exec', detail: 'npm test', at: T0 - MINUTE });
  assert.equal(s.model, 'gpt-test');
  assert.equal(s.startedAt, T0 - 30 * MINUTE);
});

// ---- activity and text ----

test('an open tool call is the activity until its output arrives', (t) => {
  const root = codexHome(t);
  const file = rollout(root, MAIN, { records: [started(T0 - 2 * MINUTE), exec(T0 - MINUTE, '\n  npm   test \nnpm run lint', 'c1')] });
  const { session } = open(root);
  assert.deepEqual(session(MAIN).activity, { tool: 'exec', detail: 'npm test', at: T0 - MINUTE });

  append(file, output(T0 - MINUTE, 'c1', 'ok', 'custom_tool_call_output'));
  assert.equal(session(MAIN).activity, null);
  assert.equal(session(MAIN).status, 'working');

  append(file, call(T0 - MINUTE, 'shell', { command: ['bash', '-lc', 'ls'], description: 'List the files' }, 'c2'));
  assert.deepEqual(session(MAIN).activity, { tool: 'shell', detail: 'List the files', at: T0 - MINUTE });

  // A closed turn leaves no activity behind.
  append(file, completed(T0 - MINUTE));
  assert.equal(session(MAIN).activity, null);
});

test('tool details use file names, patterns, agents and host names', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    records: [
      started(T0 - 2 * MINUTE),
      call(T0 - MINUTE, 'read_file', { file_path: 'C:\\Users\\ada\\project\\src\\main.js' }, 'a'),
      call(T0 - MINUTE, 'grep', { pattern: 'TODO' }, 'b'),
      call(T0 - MINUTE, 'spawn_agent', { task_name: 'scout', message: 'look around' }, 'c'),
      call(T0 - MINUTE, 'fetch', { url: 'https://example.com/a/b?c=d' }, 'd'),
      call(T0 - MINUTE, 'shell', { cmd: 'x'.repeat(200) }, 'e'),
      call(T0 - MINUTE, 'mystery', { other: 1 }, 'f'),
      rec('response_item', T0 - MINUTE, {
        type: 'custom_tool_call',
        name: 'apply_patch',
        input: '*** Begin Patch\n*** Update File: /home/ada/project/README.md\n',
        call_id: 'g',
      }),
    ],
  });
  const tools = open(root).source;
  tools.poll();
  const details = tools.detail(`codex:${MAIN}`).events.filter((e) => e.kind === 'tool').map((e) => e.text);
  assert.deepEqual(details.slice(0, 4), ['main.js', 'TODO', 'scout', 'example.com']);
  assert.equal(details[4].length, 80);
  assert.ok(details[4].endsWith('…'));
  assert.equal(details[5], null);
  assert.equal(details[6], 'README.md');
});

test('lastText prefers the final answer and collapses whitespace', (t) => {
  const root = codexHome(t);
  const file = rollout(root, MAIN, { records: [started(T0 - 3 * MINUTE), say(T0 - 3 * MINUTE, 'Working   on\n\nit')] });
  const { session } = open(root);
  assert.equal(session(MAIN).lastText, 'Working on it');

  append(file, completed(T0 - 2 * MINUTE, 't1', { last_agent_message: 'All  done\n\nnow' }));
  assert.equal(session(MAIN).lastText, 'All done now');

  append(file, started(T0 - MINUTE, 't2'), say(T0 - MINUTE, 'z'.repeat(400)));
  const long = session(MAIN).lastText;
  assert.equal(long.length, 280);
  assert.ok(long.endsWith('…'));
});

test('content "none" hides text, details and labels', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    records: [started(T0 - 2 * MINUTE), say(T0 - 2 * MINUTE, 'secret words'), call(T0 - MINUTE, 'spawn_agent', { task_name: 'scout' }, 'c1')],
  });
  const { session, source } = open(root, { content: 'none' });
  const s = session(MAIN);
  assert.equal(s.lastText, null);
  assert.deepEqual(s.activity, { tool: 'spawn_agent', detail: null, at: T0 - MINUTE });
  assert.equal(s.links[0].label, null);
  assert.ok(source.detail(`codex:${MAIN}`).events.every((e) => e.text === null));
});

test('U+2028 and U+2029 inside JSON strings do not split records', (t) => {
  const root = codexHome(t);
  const text = 'line one\u2028line two\u2029end';
  const file = rollout(root, MAIN, { records: [started(T0 - 2 * MINUTE), say(T0 - 2 * MINUTE, text), completed(T0 - MINUTE)] });
  assert.ok(fs.readFileSync(file, 'utf8').includes('\u2028'), 'the fixture holds a raw U+2028');
  const { session, source } = open(root);
  const s = session(MAIN);
  assert.equal(s.lastText, 'line one line two end');
  assert.equal(s.status, 'ready');
  assert.deepEqual(source.detail(`codex:${MAIN}`).events.map((e) => e.text), [text]);
});

// ---- titles ----

test('titles come from session_index.jsonl, the last line per id wins', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  rollout(root, CHILD, { meta: childMeta() });
  const index = path.join(root, 'session_index.jsonl');
  fs.writeFileSync(index, [
    { id: MAIN, thread_name: 'First name', updated_at: iso(T0 - 9 * MINUTE) },
    { id: OTHER, thread_name: 'Someone else', updated_at: iso(T0 - 8 * MINUTE) },
    { id: MAIN, thread_name: 'Second   name', updated_at: iso(T0 - 7 * MINUTE) },
  ].map(line).join(''));
  const { session } = open(root);
  assert.equal(session(MAIN).title, 'Second name');
  assert.equal(session(MAIN).titleSource, 'session_index');
  assert.equal(session(CHILD).title, 'Scout');

  fs.appendFileSync(index, line({ id: MAIN, thread_name: 'Third name', updated_at: iso(T0) }));
  assert.equal(session(MAIN).title, 'Third name');
});

test('titles fall back to the first non-injected prompt, ignoring enrollment probes and content "none"', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), {
    records: [
      ask(T0 - 5 * MINUTE, '<environment_context>\n  <cwd>/home/ada/project</cwd>\n</environment_context>'),
      ask(T0 - 5 * MINUTE, '# AGENTS.md instructions for /home/ada/project\n\n<INSTRUCTIONS>\nShort replies.\n</INSTRUCTIONS>'),
      ask(T0 - 4 * MINUTE, '## - Fix the   billing webhook\nMore detail on line two'),
      ask(T0 - 3 * MINUTE, 'Second prompt should not replace the first'),
    ],
  });
  rollout(root, idAt(2), { records: [ask(T0 - 4 * MINUTE, 'Reply with READY only.')] });
  rollout(root, idAt(3), {
    records: [
      ask(T0 - 5 * MINUTE, 'From the head of the file'),
      exec(T0 - 4 * MINUTE, 'cat big.log', 'c1'),
      output(T0 - 4 * MINUTE, 'c1', 'y'.repeat(5 * MiB), 'custom_tool_call_output'),
      started(T0 - MINUTE),
    ],
  });
  rollout(root, idAt(4), {
    records: [ask(T0 - 2 * MINUTE, `${'Long '.repeat(35)}end`)],
  });
  fs.writeFileSync(path.join(root, 'session_index.jsonl'), line({ id: idAt(4), thread_name: 'Indexed wins', updated_at: iso(T0) }));

  const { session } = open(root);
  assert.equal(session(idAt(1)).title, 'Fix the billing webhook');
  assert.equal(session(idAt(1)).titleSource, 'first-prompt');
  assert.equal(session(idAt(2)).title, null);
  assert.equal(session(idAt(2)).titleSource, null);
  assert.equal(session(idAt(3)).title, 'From the head of the file');
  assert.equal(session(idAt(3)).titleSource, 'first-prompt');
  assert.equal(session(idAt(4)).title, 'Indexed wins');
  assert.equal(session(idAt(4)).titleSource, 'session_index');

  const quiet = open(root, { content: 'none' }).session(idAt(1));
  assert.equal(quiet.title, null);
  assert.equal(quiet.titleSource, null);
});

test('worker-brief and CHANGES NEEDED prompts produce readable Astra or Worker titles', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), {
    meta: { cwd: '/home/ada/_worktrees/coastmark-feed', git: { branch: 'feat/bank-feed' } },
    records: [
      context(T0 - 4 * MINUTE, 'gpt-6.2-astra', 'max'),
      ask(T0 - 4 * MINUTE, 'You are a build worker for a Codex lead.\n\n# Context\nIgnore.\n\n## Coastmark Bank Feed Sync\nDetails here.'),
    ],
  });
  rollout(root, idAt(2), {
    meta: { cwd: '/home/ada/_worktrees/claude/T-20261201-01-fix-oauth/widget', git: { branch: 'main' } },
    records: [
      context(T0 - 3 * MINUTE, 'gpt-6.2-astra', 'xhigh'),
      ask(T0 - 3 * MINUTE, 'CHANGES NEEDED\n\nPlease fix the failing test.'),
    ],
  });
  rollout(root, idAt(3), {
    meta: { cwd: '/home/ada/code/billing', git: { branch: 'fix/refund-race' } },
    records: [
      context(T0 - 2 * MINUTE, 'gpt-6.1-sol', 'medium'),
      ask(T0 - 2 * MINUTE, 'You are Codex worker W1 (implementation). Follow the brief.'),
    ],
  });

  const { session } = open(root);
  assert.equal(session(idAt(1)).title, 'Astra · Coastmark Bank Feed Sync');
  assert.equal(session(idAt(1)).titleSource, 'first-prompt');
  assert.equal(session(idAt(2)).title, 'Astra · fix-oauth');
  assert.equal(session(idAt(3)).title, 'Worker · fix/refund-race');
});

// ---- links ----

test('links: spawns and messages go down, completed reports come up', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    records: [
      started(T0 - 10 * MINUTE),
      call(T0 - 9 * MINUTE, 'spawn_agent', { task_name: 'scout', message: 'look around', fork_turns: 'none' }, 's1'),
      output(T0 - 9 * MINUTE, 's1', JSON.stringify({ task_name: '/root/scout' })),
      call(T0 - 8 * MINUTE, 'spawn_agent', { task_name: 'ghost', message: 'never written' }, 's2'),
      call(T0 - 7 * MINUTE, 'followup_task', { target: 'scout', message: 'and the tests?' }, 'f1'),
      call(T0 - 6 * MINUTE, 'send_message', { target: '/root/scout', message: 'hurry' }, 'm1'),
      subAgent(T0 - 5 * MINUTE, 'interacted', CHILD, '/root/scout'),
      subAgent(T0 - 4 * MINUTE, 'completed', CHILD, '/root/scout'),
      subAgent(T0 - 3 * MINUTE, 'completed', STRANGER, '/root/elsewhere'),
    ],
  });
  rollout(root, CHILD, {
    meta: childMeta(),
    records: [started(T0 - 9 * MINUTE, 'c1', 5), call(T0 - 5 * MINUTE, 'send_message', { target: '/root', message: 'report' }, 'r1', 6)],
  });
  const { session } = open(root);
  assert.deepEqual(session(MAIN).links, [
    { at: T0 - 9 * MINUTE, dir: 'down', other: `codex:${CHILD}`, label: 'scout' },
    { at: T0 - 8 * MINUTE, dir: 'down', other: 'path:/root/ghost', label: 'ghost' },
    { at: T0 - 7 * MINUTE, dir: 'down', other: `codex:${CHILD}`, label: null },
    { at: T0 - 6 * MINUTE, dir: 'down', other: `codex:${CHILD}`, label: null },
    { at: T0 - 4 * MINUTE, dir: 'up', other: `codex:${CHILD}`, label: null },
    { at: T0 - 3 * MINUTE, dir: 'up', other: `codex:${STRANGER}`, label: null },
  ]);
  assert.deepEqual(session(CHILD).links, [{ at: T0 - 5 * MINUTE, dir: 'up', other: `codex:${MAIN}`, label: null }]);
});

test('a message to the parent thread id is a report up', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  rollout(root, CHILD, {
    meta: childMeta(),
    records: [
      call(T0 - 2 * MINUTE, 'send_message', { target: MAIN.toUpperCase(), message: 'report' }, 'r1', 6),
      call(T0 - MINUTE, 'send_message', { target: OTHER, message: 'hello' }, 'r2', 7),
    ],
  });
  assert.deepEqual(open(root).session(CHILD).links, [
    { at: T0 - 2 * MINUTE, dir: 'up', other: `codex:${MAIN}`, label: null },
    { at: T0 - MINUTE, dir: 'down', other: `codex:${OTHER}`, label: null },
  ]);
});

test('a spawn resolves to the thread id once the child appears', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, { records: [call(T0 - 9 * MINUTE, 'spawn_agent', { task_name: 'scout' }, 's1')] });
  const { session, clock } = open(root);
  assert.equal(session(MAIN).links[0].other, 'path:/root/scout');

  rollout(root, CHILD, { meta: childMeta(), mtime: T0 });
  clock.now = T0 + 31 * 1000;
  assert.equal(session(MAIN).links[0].other, `codex:${CHILD}`);
});

test('links keep the newest 50', (t) => {
  const root = codexHome(t);
  const records = [];
  for (let n = 0; n < 60; n++) records.push(call(T0 - (60 - n) * 1000, 'send_message', { target: `/root/w${n}` }, `m${n}`));
  rollout(root, MAIN, { records });
  const links = open(root).session(MAIN).links;
  assert.equal(links.length, 50);
  assert.equal(links[0].other, 'path:/root/w10');
  assert.equal(links[49].other, 'path:/root/w59');
});

// ---- messages between threads ----

test('a message between threads is a down link on the sender', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  const long = 'w'.repeat(300);
  const file = rollout(root, OTHER, {
    records: [
      started(T0 - 5 * MINUTE),
      received(T0 - 4 * MINUTE, `Note from a peer:\n${delegation(MAIN.toUpperCase(), '\n\n   Please   review\tthe PR  \nThe rest of the message.')}\n<other_tag/>`),
      received(T0 - 3 * MINUTE, [{ type: 'input_text', text: delegation(MAIN, `${long}\nsecond line`) }]),
    ],
  });
  const { session } = open(root);
  assert.deepEqual(session(MAIN).links, [
    { at: T0 - 4 * MINUTE, dir: 'down', other: `codex:${OTHER}`, label: 'Please review the PR' },
    { at: T0 - 3 * MINUTE, dir: 'down', other: `codex:${OTHER}`, label: `${'w'.repeat(139)}…` },
  ]);
  assert.deepEqual(session(OTHER).links, []);

  // Messages that arrive later are picked up on the next poll.
  append(file, received(T0 - 2 * MINUTE, delegation(MAIN, 'One more thing')));
  const links = session(MAIN).links;
  assert.equal(links.length, 3);
  assert.deepEqual(links[2], { at: T0 - 2 * MINUTE, dir: 'down', other: `codex:${OTHER}`, label: 'One more thing' });
});

test('content "none" leaves message links without labels', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  rollout(root, OTHER, { records: [received(T0 - 2 * MINUTE, delegation(MAIN, 'secret plans'))] });
  const { session } = open(root, { content: 'none' });
  assert.deepEqual(session(MAIN).links, [{ at: T0 - 2 * MINUTE, dir: 'down', other: `codex:${OTHER}`, label: null }]);
});

test('a message from a thread that is not listed adds nothing', (t) => {
  const root = codexHome(t);
  rollout(root, OTHER, { records: [received(T0 - 2 * MINUTE, delegation(STRANGER, 'hello'))] });
  const { poll } = open(root);
  const { sessions } = poll();
  assert.deepEqual(sessions.map((s) => s.id), [OTHER]);
  assert.deepEqual(sessions[0].links, []);
});

test('malformed or self-sent messages add nothing', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  rollout(root, OTHER, {
    records: [
      received(T0 - 9 * MINUTE, '<codex_delegation><input>no sender</input></codex_delegation>'),
      received(T0 - 8 * MINUTE, delegation('not a thread id', 'bad id')),
      received(T0 - 8 * MINUTE, delegation('0199a000', 'short id')),
      received(T0 - 7 * MINUTE, delegation(OTHER, 'talking to myself')),
      received(T0 - 6 * MINUTE, `<source_thread_id>${MAIN}</source_thread_id><input>no block</input>`),
      received(T0 - 6 * MINUTE, `<codex_delegation><source_thread_id>${MAIN}</source_thread_id><input>unclosed</input>`),
      // A sender id written inside the message text does not count.
      received(T0 - 5 * MINUTE, `<codex_delegation><input>see <source_thread_id>${MAIN}</source_thread_id></input></codex_delegation>`),
      received(T0 - 4 * MINUTE, { text: delegation(MAIN, 'not a string or parts') }),
      received(T0 - 3 * MINUTE, delegation(MAIN, 'wrong tool'), undefined, { name: 'exec' }),
      received(T0 - 3 * MINUTE, delegation(MAIN, 'wrong type'), undefined, { type: 'custom_tool_call_output' }),
      { timestamp: 'never', type: 'response_item', payload: { type: 'function_call_output', name: 'send_message_to_thread', output: delegation(MAIN, 'no time') } },
    ],
  });
  const { session } = open(root);
  assert.deepEqual(session(MAIN).links, []);
  assert.deepEqual(session(OTHER).links, []);
});

test('message links keep the newest 50, mixed with the sender\'s own links', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, { records: [call(T0 - 10 * MINUTE, 'spawn_agent', { task_name: 'scout' }, 's1')] });
  const toFirst = [];
  const toSecond = [];
  for (let n = 0; n < 60; n++) (n % 2 ? toSecond : toFirst).push(received(T0 - (60 - n) * 1000, delegation(MAIN, `note ${n}`)));
  rollout(root, idAt(1), { records: toFirst });
  rollout(root, idAt(2), { records: toSecond });
  const links = open(root).session(MAIN).links;
  assert.equal(links.length, 50);
  assert.deepEqual(links.map((link) => link.label), Array.from({ length: 50 }, (_, i) => `note ${i + 10}`));
  assert.equal(links[0].other, `codex:${idAt(1)}`);
  assert.equal(links[1].other, `codex:${idAt(2)}`);
  assert.equal(links[49].at, T0 - 1000);
});

test('messages in a sub-agent\'s inherited history are ignored', (t) => {
  const root = codexHome(t);
  rollout(root, OTHER);
  rollout(root, CHILD, {
    meta: childMeta(),
    records: [
      received(T0 - 20 * MINUTE, delegation(OTHER, 'old news'), 3),
      started(T0 - 3 * MINUTE, 'c1', 5),
      received(T0 - 2 * MINUTE, delegation(OTHER, 'fresh news'), 6),
    ],
  });
  assert.deepEqual(open(root).session(OTHER).links, [{ at: T0 - 2 * MINUTE, dir: 'down', other: `codex:${CHILD}`, label: 'fresh news' }]);
});

test('received messages survive reading a fast-growing file again from near its end', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN);
  const file = rollout(root, OTHER, { records: [started(T0 - 20 * MINUTE), received(T0 - 19 * MINUTE, delegation(MAIN, 'before the pause'))] });
  const { session } = open(root);
  assert.equal(session(MAIN).links.length, 1);

  append(file, received(T0 - 18 * MINUTE, delegation(MAIN, 'lost in the gap')));
  for (let n = 0; n < 20; n++) append(file, output(T0 - 10 * MINUTE, `f${n}`, 'y'.repeat(MiB)));
  append(file, received(T0 - MINUTE, delegation(MAIN, 'after the pause')));
  assert.deepEqual(session(MAIN).links.map((link) => link.label), ['before the pause', 'after the pause']);
});

test('records CLI workers started or resumed via exec or shell tool calls', (t) => {
  const root = codexHome(t);
  const CLAUDE_W = '0199a000-0000-7000-8000-0000000000d1';
  const WT = '/home/ada/_worktrees/auth-fix';
  rollout(root, MAIN, {
    records: [
      started(T0 - 4 * MINUTE),
      exec(T0 - 4 * MINUTE, `cd ${WT} && codex exec --json - < brief.md`, 'c1'),
      output(T0 - 3 * MINUTE, 'c1', 'ok', 'custom_tool_call_output'),
      call(T0 - 2 * MINUTE, 'exec_command', { cmd: `claude -p --resume ${CLAUDE_W}` }, 'c2'),
    ],
  });
  assert.deepEqual(open(root).session(MAIN).shellSpawns, [
    { tool: 'codex', targetId: null, cwd: WT, at: T0 - 4 * MINUTE, endAt: T0 - 3 * MINUTE },
    { tool: 'claude', targetId: CLAUDE_W, cwd: '/home/ada/project', at: T0 - 2 * MINUTE, endAt: null },
  ]);
});

// ---- detail ----

test('detail returns recent events and a cursor for the next poll', (t) => {
  const root = codexHome(t);
  const file = rollout(root, MAIN, {
    records: [
      started(T0 - 5 * MINUTE),
      ask(T0 - 5 * MINUTE, '<environment_context>\n  <cwd>/home/ada/project</cwd>\n</environment_context>'),
      ask(T0 - 5 * MINUTE, 'Please run the tests'),
      think(T0 - 4 * MINUTE),
      exec(T0 - 4 * MINUTE, 'npm test', 'c1'),
      output(T0 - 4 * MINUTE, 'c1', [{ type: 'input_text', text: '12 passing' }], 'custom_tool_call_output'),
      say(T0 - 3 * MINUTE, 'The tests pass.'),
      completed(T0 - 2 * MINUTE, 't1', { error: { message: 'Connection lost' } }),
      started(T0 - MINUTE, 't2'),
      aborted(T0 - MINUTE, 't2'),
    ],
  });
  fs.appendFileSync(file, '{broken\n');
  const { source, poll } = open(root);
  poll();
  const first = source.detail(`codex:${MAIN}`);
  assert.deepEqual(first.events.map((e) => [e.kind, e.tool, e.text]), [
    ['user', null, 'Please run the tests'],
    ['thinking', null, null],
    ['tool', 'exec', 'npm test'],
    ['result', 'exec', '12 passing'],
    ['assistant', null, 'The tests pass.'],
    ['error', null, 'Connection lost'],
    ['error', null, 'Stopped: interrupted'],
  ]);
  assert.equal(first.events[0].at, T0 - 5 * MINUTE);
  assert.equal(first.next, fs.statSync(file).size);

  assert.deepEqual(source.detail(`codex:${MAIN}`, first.next).events, []);
  append(file, say(T0, 'One more thing.'));
  const second = source.detail(`codex:${MAIN}`, String(first.next));
  assert.deepEqual(second.events, [{ at: T0, kind: 'assistant', tool: null, text: 'One more thing.' }]);
  assert.equal(second.next, fs.statSync(file).size);
});

test('the drawer skips the AGENTS.md instructions Codex adds as a user message', (t) => {
  const root = codexHome(t);
  rollout(root, MAIN, {
    records: [
      ask(T0 - 2 * MINUTE, '# AGENTS.md instructions for /home/ada/project\n\n<INSTRUCTIONS>\nBe brief.\n</INSTRUCTIONS>'),
      ask(T0 - MINUTE, 'Fix the build'),
    ],
  });
  const { source, poll } = open(root);
  poll();
  const events = source.detail(`codex:${MAIN}`).events;
  assert.deepEqual(events.map((e) => [e.kind, e.text]), [['user', 'Fix the build']]);
});

test('detail returns at most 200 events and ignores unknown keys', (t) => {
  const root = codexHome(t);
  const records = [];
  for (let n = 0; n < 250; n++) records.push(say(T0 - (250 - n) * 1000, `message ${n}`));
  rollout(root, MAIN, { records });
  const { source, poll } = open(root);
  poll();
  const { events } = source.detail(`codex:${MAIN}`, 'not a number');
  assert.equal(events.length, 200);
  assert.equal(events[0].text, 'message 50');
  assert.equal(events[199].text, 'message 249');

  assert.deepEqual(source.detail(`codex:${STRANGER}`), { events: [], next: null });
  assert.deepEqual(source.detail('claude:0199a000'), { events: [], next: null });
  assert.deepEqual(source.detail(null), { events: [], next: null });
});

test('a rollout whose head line is still being written waits for it', (t) => {
  const root = codexHome(t);
  const dir = path.join(root, 'sessions', '2026', '10', '12');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2026-10-12T09-00-00-${MAIN}.jsonl`);
  const meta = { id: MAIN, cwd: '/home/ada/project', timestamp: iso(T0 - MINUTE) };
  const head = line({ timestamp: iso(T0 - MINUTE), type: 'session_meta', payload: meta });
  fs.writeFileSync(file, head.slice(0, 20));
  const { poll } = open(root);
  assert.deepEqual(poll().sessions, []);

  fs.writeFileSync(file, head + line(started(T0 - MINUTE)));
  const [s] = poll().sessions;
  assert.equal(s.id, MAIN);
  assert.equal(s.status, 'working');
});

// ---- needs you ----

test('a turn waiting on request_user_input needs the person until it is answered', (t) => {
  const root = codexHome(t);
  const file = rollout(root, idAt(1), {
    records: [started(T0 - 50 * MINUTE), call(T0 - 49 * MINUTE, 'request_user_input', { questions: [] }, 'c1')],
  });
  const { session } = open(root);
  assert.deepEqual(session(idAt(1)).needs, { kind: 'input', at: T0 - 49 * MINUTE });
  append(file, output(T0 - MINUTE, 'c1', 'answered'), completed(T0 - 30000));
  assert.equal(session(idAt(1)).needs, null);
});

test('the async input request and a finished reply do not need the person', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 3 * MINUTE), call(T0 - 2 * MINUTE, 'request_user_input_async', {}, 'c1')] });
  rollout(root, idAt(2), { records: [started(T0 - 3 * MINUTE), say(T0 - 2 * MINUTE, 'Done. Anything else?'), completed(T0 - 2 * MINUTE)] });
  const { session } = open(root);
  assert.equal(session(idAt(1)).needs, null);
  assert.equal(session(idAt(2)).status, 'ready');
  assert.equal(session(idAt(2)).needs, null);
});

// ---- coordinator registry ----

function writeRegistry(root, { coordinators = [], workers = [], superintendent = null }) {
  const dir = path.join(root, 'coordinators');
  fs.mkdirSync(dir, { recursive: true });
  if (superintendent) fs.writeFileSync(path.join(dir, 'superintendent.json'), JSON.stringify({ threadId: superintendent }));
  const db = new DatabaseSync(path.join(dir, 'registry.sqlite3'));
  db.exec('CREATE TABLE coordinators (key TEXT PRIMARY KEY, record TEXT NOT NULL); CREATE TABLE worker_tasks (key TEXT PRIMARY KEY, record TEXT NOT NULL);');
  const add = (table, key, record) => db.prepare(`INSERT INTO ${table} (key, record) VALUES (?, ?)`).run(key, JSON.stringify(record));
  coordinators.forEach((c, i) => add('coordinators', `c${i}`, typeof c === 'string' ? { threadId: c, state: 'active' } : c));
  workers.forEach(([id, boss, projectId], i) => add('worker_tasks', `w${i}`, { threadId: id, coordinatorThreadId: boss, projectId, state: 'ready' }));
  add('worker_tasks', 'junk', { threadId: 'not an id', coordinatorThreadId: idAt(1) });
  db.prepare("INSERT INTO worker_tasks (key, record) VALUES ('broken', '{ broken')").run();
  db.close();
}

test('registry workers hang under their coordinator with roles and hand-off lines', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 40 * MINUTE), completed(T0 - 39 * MINUTE)] });
  rollout(root, idAt(2), { records: [started(T0 - 30 * MINUTE), say(T0 - 29 * MINUTE, 'Working on it')] });
  rollout(root, idAt(3), { at: T0 - 20 * MINUTE, records: [started(T0 - 20 * MINUTE), completed(T0 - 10 * MINUTE)] });
  rollout(root, idAt(4), { records: [started(T0 - 5 * MINUTE)] });
  writeRegistry(root, { superintendent: idAt(4), coordinators: [idAt(1)], workers: [[idAt(2), idAt(1)], [idAt(3), idAt(1)]] });
  const { session } = open(root);
  const boss = session(idAt(1));
  assert.equal(boss.role, 'coordinator');
  assert.equal(session(idAt(4)).role, 'superintendent');
  for (const id of [idAt(2), idAt(3)]) {
    assert.equal(session(id).parentKey, `codex:${idAt(1)}`);
    assert.equal(session(id).kind, 'agent');
  }
  const downs = boss.links.filter((l) => l.dir === 'down').map((l) => [l.other, l.at]);
  assert.deepEqual(downs, [[`codex:${idAt(2)}`, T0 - 30 * MINUTE], [`codex:${idAt(3)}`, T0 - 20 * MINUTE]]);
  // Only the worker whose turn finished reports back.
  assert.deepEqual(session(idAt(3)).links.filter((l) => l.dir === 'up').map((l) => [l.other, l.at]), [[`codex:${idAt(1)}`, T0 - 10 * MINUTE]]);
  assert.equal(session(idAt(2)).links.some((l) => l.dir === 'up'), false);
});

test('without a registry, or with a broken one, Codex threads show as before', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 5 * MINUTE)] });
  assert.equal(open(root).session(idAt(1)).parentKey, null);
  fs.mkdirSync(path.join(root, 'coordinators'), { recursive: true });
  fs.writeFileSync(path.join(root, 'coordinators', 'registry.sqlite3'), 'not a database');
  const s = open(root).session(idAt(1));
  assert.equal(s.parentKey, null);
  assert.equal(s.role, null);
});

test('a worker hangs under the current coordinator of its project, not the one that started it', (t) => {
  const root = codexHome(t);
  for (const n of [1, 2, 3, 4]) rollout(root, idAt(n), { records: [started(T0 - 20 * MINUTE), completed(T0 - 19 * MINUTE)] });
  writeRegistry(root, {
    coordinators: [
      { threadId: idAt(1), state: 'ready', projectId: 'suite', updatedAt: '2026-10-12T10:00:00Z' },
      { threadId: idAt(2), state: 'retired', projectId: 'app', updatedAt: '2026-10-11T10:00:00Z' },
      { threadId: idAt(3), state: 'ready', projectId: 'app', updatedAt: '2026-10-12T09:00:00Z' },
    ],
    // Started by the suite coordinator (and by a replaced app coordinator), but working on the app.
    workers: [[idAt(4), idAt(1), 'app']],
  });
  const { session } = open(root);
  assert.equal(session(idAt(4)).parentKey, `codex:${idAt(3)}`);
  assert.equal(session(idAt(2)).role, null, 'a retired coordinator is not a coordinator any more');
  assert.equal(session(idAt(3)).role, 'coordinator');
});

test('threads Codex imported from another tool are left out like archived ones', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 5 * MINUTE)] });
  rollout(root, idAt(2), { records: [started(T0 - 5 * MINUTE)] });
  fs.writeFileSync(path.join(root, 'external_agent_session_imports.json'), JSON.stringify({
    records: [{ imported_thread_id: idAt(2), source_path: '/home/ada/.claude/projects/x.jsonl' }],
    detected_connector_records: [],
  }));
  const { session } = open(root);
  assert.equal(session(idAt(1)).archived, false);
  assert.equal(session(idAt(2)).archived, true);
});

test('registered coordinators are followed however long they have been quiet', (t) => {
  const root = codexHome(t);
  rollout(root, idAt(1), { records: [started(T0 - 3 * 24 * 60 * MINUTE), completed(T0 - 3 * 24 * 60 * MINUTE)], mtime: T0 - 3 * 24 * 60 * MINUTE, at: T0 - 3 * 24 * 60 * MINUTE });
  rollout(root, idAt(2), { records: [started(T0 - 3 * 24 * 60 * MINUTE)], mtime: T0 - 3 * 24 * 60 * MINUTE, at: T0 - 3 * 24 * 60 * MINUTE });
  writeRegistry(root, { coordinators: [idAt(1)] });
  const { poll } = open(root);
  const ids = poll().sessions.map((s) => s.id);
  assert.ok(ids.includes(idAt(1)), 'the quiet coordinator is kept');
  assert.equal(ids.includes(idAt(2)), false, 'an ordinary quiet thread is not');
});

// ---- how full the context is ----

test('reads how full the context is from token counts, and counts squeezes', (t) => {
  const root = codexHome(t);
  const tokens = (ms, total, size) => rec('event_msg', ms, { type: 'token_count', info: { total_token_usage: { total_tokens: total * 3 }, last_token_usage: { input_tokens: total - 100, output_tokens: 100, total_tokens: total }, model_context_window: size } });
  const file = rollout(root, MAIN, { records: [tokens(T0 - 20 * MINUTE, 50000, 272000)] });
  const src = open(root);
  assert.deepEqual(src.session(MAIN).context, { used: 50000, size: 272000, squeezes: 0, squeezesAtLeast: false, squeezedAt: null });
  append(file, rec('compacted', T0 - 10 * MINUTE, { message: 'summary' }), tokens(T0 - 9 * MINUTE, 30000, 272000));
  setMtime(file, T0);
  const c = src.session(MAIN).context;
  assert.equal(c.squeezes, 1);
  assert.equal(c.used, 30000);
  assert.equal(c.squeezedAt, T0 - 10 * MINUTE);
  // A token count with no usage keeps what was known.
  append(file, rec('event_msg', T0 - 8 * MINUTE, { type: 'token_count', info: null }));
  setMtime(file, T0 + 1000);
  assert.equal(src.session(MAIN).context.used, 30000);
});

test('promptTitle formats Read and follow brief-file prompts into slice and round titles', (t) => {
  const root = codexHome(t);
  const ctx = (ms, model) => rec('turn_context', ms, { model, effort: 'high' });
  rollout(root, idAt(1), {
    meta: { cwd: 'C:\\Users\\ada\\_worktrees\\codex\\agent-install-s6', git: { branch: 'codex/agent-install-s6' } },
    records: [
      ctx(T0 - 5 * MINUTE, 'gpt-6.2-astra'),
      ask(T0 - 5 * MINUTE, 'Read and follow C:/Users/ada/_worktrees/codex/agent-install-s6-brief.md exactly. Return summary when done.'),
    ],
  });
  rollout(root, idAt(2), {
    meta: { cwd: 'C:\\Users\\ada\\_worktrees\\codex\\agent-install-s6', git: { branch: 'codex/agent-install-s6' } },
    records: [
      ctx(T0 - 4 * MINUTE, 'gpt-6.2-astra'),
      ask(T0 - 4 * MINUTE, 'Read and follow "C:/Users/ada/_worktrees/codex/agent-install-s6-brief-3.md" and fix review items.'),
    ],
  });
  rollout(root, idAt(3), {
    meta: { cwd: '/home/ada/_worktrees/codex/billing-s2', git: null },
    records: [
      ctx(T0 - 3 * MINUTE, 'gpt-6.2-astra'),
      ask(T0 - 3 * MINUTE, 'Read and follow /home/ada/_worktrees/codex/W1-brief.md carefully.'),
    ],
  });
  const { session } = open(root);
  assert.equal(session(idAt(1)).title, 'Astra · agent-install-s6');
  assert.equal(session(idAt(2)).title, 'Astra · agent-install-s6 #3');
  assert.equal(session(idAt(3)).title, 'Astra · billing-s2');
});

test('keeps background exec_command shellSpawns open until write_stdin reports process exit', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 4 * MINUTE;
  const file = rollout(root, MAIN, {
    meta: { cwd: '/home/ada/kalshi_btc_better' },
    records: [
      started(t0),
      call(t0 + 1000, 'exec_command', { cmd: 'claude -p --model claude-fable-5-2 --no-session-persistence "Audit risk checks"' }, 'c_bg'),
      output(t0 + 1500, 'c_bg', 'Chunk ID: 1a2b\nWall time: 0.5 seconds\nProcess running with session ID 4421\nOutput:\n'),
    ],
  });
  const src = open(root);
  let s = src.session(MAIN);
  assert.equal(s.shellSpawns.length, 1);
  assert.equal(s.shellSpawns[0].tool, 'claude');
  assert.equal(s.shellSpawns[0].model, 'claude-fable-5-2');
  assert.equal(s.shellSpawns[0].ephemeral, true);
  assert.equal(s.shellSpawns[0].endAt, null, 'background PTY session is still running');

  const doneAt = t0 + 45_000;
  append(
    file,
    call(doneAt - 500, 'write_stdin', { session_id: 4421, chars: '' }, 'c_poll'),
    output(doneAt, 'c_poll', 'Chunk ID: 3c4d\nProcess exited with code 0\nOutput:\nLGTM'),
  );
  setMtime(file, doneAt);
  s = src.session(MAIN);
  assert.equal(s.shellSpawns[0].endAt, doneAt);
});

test('tracks Codex code-mode store/load helpers, yielded cell waits, and world_state / CommandExecution exits', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 10 * MINUTE;
  const customCall = (at, input, callId) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', status: 'completed', call_id: callId, name: 'exec', input },
  });
  const customOut = (at, callId, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: callId, output: out },
  });

  const envCode = 'store("env",String.raw`$panel = \'C:\\Users\\ada\\_worktrees\\widget-panel\'\n`)\n'
    + 'store(\'ps\',`async (cmd,opts={})=>{return await tools.exec_command({cmd:load(\'env\')+cmd,...opts})}`)';
  const helperDef = 'store(\'opus\',`async (name,cwd,task,opts={})=>{\n'
    + 'const cmd=String.raw\\`\n'
    + 'Set-Location -LiteralPath \\${cwd}\n'
    + '$claudeOptions = @(\'--print\',\'--no-session-persistence\',\'--model\',\'claude-opus-5-5\',\'--effort\',\'max\',\'--tools\',\'Read,Edit\')\n'
    + '$probe = claude @claudeOptions \'/model\'\n'
    + '$task | claude @claudeOptions 2>$null\n'
    + '\\`\n'
    + 'await eval(load(\'ps\'))(cmd,{yield_time_ms:1000,...opts})\n'
    + '}`)';

  const file = rollout(root, MAIN, {
    meta: { cwd: 'C:\\Users\\ada\\Projects\\widget-suite' },
    records: [
      started(t0),
      // 0-turn /model probe in direct exec_command template literal must be ignored
      customCall(t0 + 500, 'await tools.exec_command({cmd:`claude --print --no-session-persistence --model claude-opus-5-5 --effort max \'/model\'`})', 'c_probe'),
      customOut(t0 + 800, 'c_probe', 'Script completed\n'),
      // Storing env + opus helper without calling opus yet emits 0 spawns
      customCall(t0 + 1000, envCode, 'c_env'),
      customOut(t0 + 1100, 'c_env', [{ type: 'input_text', text: 'Script completed\n' }]),
      customCall(t0 + 1200, helperDef, 'c_def'),
      customOut(t0 + 1300, 'c_def', [{ type: 'input_text', text: 'Script completed\n' }]),
    ],
  });

  const src = open(root);
  assert.equal(src.session(MAIN).shellSpawns.length, 0, 'probes and helper definitions emit no spawns');

  // Round B: direct code-mode call returning JSON session_id 61806, later closed by CommandExecution
  const tB = t0 + 10_000;
  append(
    file,
    customCall(tB, 'await eval(load(\'opus\'))("opus-native-b","$panel","Implement native B")', 'c_run_b'),
    customOut(tB + 2000, 'c_run_b', [
      { type: 'input_text', text: 'Script completed\nWall time 2.0 seconds\nOutput:\n' },
      { type: 'input_text', text: '{"session_id":61806,"output":"Opus 5.5 max verified"}' },
    ]),
  );
  setMtime(file, tB + 2000);
  let s = src.session(MAIN);
  assert.equal(s.shellSpawns.length, 1);
  assert.deepEqual(s.shellSpawns[0], {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\_worktrees\\widget-panel',
    model: 'claude-opus-5-5',
    effort: 'max',
    ephemeral: true,
    label: 'opus-native-b',
    at: tB,
    endAt: null,
  });

  const tBDone = tB + 60_000;
  append(file, {
    timestamp: iso(tBDone),
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'CommandExecution', process_id: '61806', exit_code: 0, status: 'completed' },
    },
  });
  setMtime(file, tBDone);
  assert.equal(src.session(MAIN).shellSpawns[0].endAt, tBDone);

  // Round C: yielded cell ID g15:109 -> wait({cell_id:"g15:109"}) -> session_id 58456 -> stays open until world_state exit
  const tC = tBDone + 10_000;
  append(
    file,
    customCall(tC, '// @exec: {"yield_time_ms": 1}\nawait eval(load("opus"))("opus-native-c","$panel",load("taskC"))', 'c_run_c'),
    customOut(tC + 50, 'c_run_c', 'Script running with cell ID g15:109\nWall time 0.0 seconds\nOutput:\n'),
    call(tC + 5000, 'wait', { cell_id: 'g15:109', yield_time_ms: 5000 }, 'c_wait_c'),
    output(tC + 5200, 'c_wait_c', [
      { type: 'input_text', text: 'Script completed\nWall time 0.2 seconds\nOutput:\n' },
      { type: 'input_text', text: '{"session_id":58456,"output":"Opus 5.5 max verified"}' },
    ]),
    // Periodic poll returning empty output chunk while session_id 58456 is still running
    customCall(tC + 30_000, 'await eval(load("poll"))(58456,25000,150)', 'c_poll_c'),
    customOut(tC + 55_000, 'c_poll_c', [
      { type: 'input_text', text: 'Script completed\n' },
      { type: 'input_text', text: '{"chunk_id":"abc","session_id":58456,"output":""}' },
    ]),
  );
  setMtime(file, tC + 55_000);
  s = src.session(MAIN);
  assert.equal(s.shellSpawns.length, 2);
  assert.equal(s.shellSpawns[1].label, 'opus-native-c');
  assert.equal(s.shellSpawns[1].endAt, null, 'opus-native-c stays working while PTY 58456 is running');

  const tCDone = tC + 90_000;
  append(file, {
    timestamp: iso(tCDone),
    type: 'world_state',
    payload: { full: false, state: { command_sessions: { sessions: { 58456: null } } } },
  });
  setMtime(file, tCDone);
  assert.equal(src.session(MAIN).shellSpawns[1].endAt, tCDone);
});

test('sub-agent carries parentTitle from session_index even when its parent rollout is absent', (t) => {
  const root = codexHome(t);
  const childId = idAt(2);
  fs.writeFileSync(
    path.join(root, 'session_index.jsonl'),
    `${JSON.stringify({ id: MAIN, thread_name: 'Release planner', updated_at: iso(T0 - MINUTE) })}\n`,
  );
  rollout(root, childId, {
    meta: { parent_thread_id: MAIN, agent_nickname: 'Scout' },
    records: [started(T0 - MINUTE)],
  });
  const { session } = open(root);
  const sub = session(childId);
  assert.equal(sub.parentKey, `codex:${MAIN}`);
  assert.equal(sub.parentTitle, 'Release planner');
});

test('scans shellSpawns before the 4 MiB tail in long Codex rollouts', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 20 * MINUTE;
  const pad = 'y'.repeat(256 * 1024);
  const records = [
    context(t0, 'gpt-6.3', 'high'),
    started(t0, 'turn-1'),
    call(t0 + 1000, 'exec_command', { cmd: 'claude -p --model claude-opus-5-5 "Review early slice"' }, 'c_early_1'),
    output(t0 + 20_000, 'c_early_1', 'Process exited with code 0'),
    call(t0 + 25_000, 'exec_command', { cmd: 'claude -p --model claude-opus-5-5 --no-session-persistence "Long background review"' }, 'c_early_bg'),
    output(t0 + 26_000, 'c_early_bg', 'Process running with session ID 77112'),
  ];
  for (let i = 0; i < 20; i++) {
    records.push(say(t0 + 30_000 + i * 1000, `Chunk ${i}: ${pad}`));
  }
  const bgDoneAt = t0 + 10 * MINUTE;
  records.push({
    timestamp: iso(bgDoneAt),
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'CommandExecution', process_id: '77112', exit_code: 0, status: 'completed' },
    },
  });
  records.push(
    call(t0 + 11 * MINUTE, 'exec_command', { cmd: 'claude -p --model claude-opus-5-5 "Tail slice"' }, 'c_tail_1'),
    output(t0 + 12 * MINUTE, 'c_tail_1', 'Process exited with code 0'),
    completed(t0 + 13 * MINUTE, 'turn-1'),
  );
  const file = rollout(root, MAIN, { meta: { cwd: '/home/ada/project' }, records });
  assert.ok(fs.statSync(file).size > 4 * MiB, 'fixture exceeds TAIL_BYTES');

  const s = open(root).session(MAIN);
  assert.equal(s.shellSpawns.length, 3);
  assert.equal(s.shellSpawns[0].tool, 'claude');
  assert.equal(s.shellSpawns[0].endAt, t0 + 20_000);
  assert.equal(s.shellSpawns[1].ephemeral, true);
  assert.equal(s.shellSpawns[1].endAt, bgDoneAt);
  assert.equal(s.shellSpawns[2].endAt, t0 + 12 * MINUTE);
});

test('tracks code-mode load(run)(load(fable)) ProcessStartInfo spawns across >32 stored keys and yielded cell waits', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 10 * MINUTE;
  const customCall = (at, input, id) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', call_id: id, input },
  });
  const customOut = (at, id, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: id, output: out },
  });

  const records = [
    rec('turn_context', t0, { model: 'gpt-6.3-astra', effort: 'high', cwd: 'C:\\Users\\ada\\Projects\\widget' }),
    started(t0, 'turn-fable'),
    customCall(
      t0 + 1000,
      'store(\'init\', String.raw`$base=Join-Path $env:LOCALAPPDATA \'WidgetRun\'\n$E="$base\\win-1"\n`)\nstore(\'run\', `(cmd,o)=>(${load(\'ps\')})(load(\'init\')+cmd,o)`)',
      'c_init',
    ),
    customOut(t0 + 1200, 'c_init', 'Script completed\n'),
  ];
  // Fill >32 other store keys to verify run/init are not evicted in long sessions.
  for (let i = 0; i < 40; i++) {
    records.push(
      customCall(t0 + 2000 + i * 100, `store('tmp${i}', 'echo ${i}')`, `c_tmp_${i}`),
      customOut(t0 + 2050 + i * 100, `c_tmp_${i}`, 'Script completed\n'),
    );
  }
  const tLaunch = t0 + 20_000;
  records.push(
    customCall(tLaunch - 2000, 'store("init", load("init") + String.raw`$fb="$E\\fable-01"\n`)', 'c_init2'),
    customOut(tLaunch - 1800, 'c_init2', 'Script completed\n'),
    customCall(
      tLaunch,
      [
        '// @exec: {"yield_time_ms": 10}',
        'store("fable", String.raw`$ErrorActionPreference=\'Stop\'',
        '$psi=New-Object Diagnostics.ProcessStartInfo',
        '$psi.FileName=(Get-Command claude.exe).Source',
        '$psi.WorkingDirectory=$fb',
        '$psi.Arguments=\'--print --model claude-fable-5-2 --effort high --output-format stream-json --no-session-persistence --tools ""\'',
        '$proc=[Diagnostics.Process]::Start($psi)',
        '`)',
        'await eval(load("run"))(load(\'fable\'),{yield_time_ms:12000})',
      ].join('\n'),
      'c_fable',
    ),
    customOut(tLaunch + 50, 'c_fable', 'Script running with cell ID g3:219\nWall time 0.0 seconds\nOutput:\n'),
    call(tLaunch + 5000, 'wait', { cell_id: 'g3:219', yield_time_ms: 1000 }, 'c_wait_1'),
    output(tLaunch + 6000, 'c_wait_1', 'Script running with cell ID g3:219\nWall time 1.0 seconds\nOutput:\n'),
  );

  const file = rollout(root, MAIN, { meta: { cwd: 'C:\\Users\\ada\\Projects\\widget' }, records });
  const src = open(root);
  let s = src.session(MAIN);
  assert.equal(s.shellSpawns.length, 1);
  assert.deepEqual(s.shellSpawns[0], {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    ephemeral: true,
    at: tLaunch,
    endAt: null,
  });

  const tHandoff = tLaunch + 20_000;
  append(
    file,
    call(tHandoff - 1000, 'wait', { cell_id: 'g3:219', yield_time_ms: 1000 }, 'c_wait_2'),
    output(tHandoff, 'c_wait_2', [
      { type: 'input_text', text: 'Script completed\nWall time 0.0 seconds\nOutput:\n' },
      { type: 'input_text', text: '{"session":48598}' },
    ]),
  );
  setMtime(file, tHandoff);
  s = src.session(MAIN);
  assert.equal(s.shellSpawns[0].endAt, null, 'stays open after cell hands off to background PTY {"session":48598}');

  const tDone = tLaunch + 260_000;
  append(file, {
    timestamp: iso(tDone),
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      item: { type: 'CommandExecution', process_id: '48598', exit_code: 0, status: 'completed' },
    },
  });
  setMtime(file, tDone);
  s = src.session(MAIN);
  assert.equal(s.shellSpawns[0].endAt, tDone);
});

test('keeps long-running sessions whose Windows mtime stays stuck past recentHours while ctime updates', { skip: process.platform !== 'win32' && 'the rule is for Windows only' }, (t) => {
  const root = codexHome(t);
  const HOUR = 60 * MINUTE;
  const liveFile = rollout(root, MAIN, {
    at: T0 - 25 * HOUR,
    mtime: T0 - 25 * HOUR,
    records: [
      context(T0 - 25 * HOUR, 'gpt-6.3-astra', 'max'),
      started(T0 - 25 * HOUR, 't-live'),
      say(T0 - 2 * MINUTE, 'Still checking the release gate.'),
    ],
  });
  const oldFile = rollout(root, OTHER, {
    at: T0 - 48 * HOUR,
    mtime: T0 - 48 * HOUR,
    records: [
      context(T0 - 48 * HOUR, 'gpt-6.3-astra', 'high'),
      started(T0 - 48 * HOUR, 't-old'),
      completed(T0 - 47 * HOUR, 't-old'),
    ],
  });

  // Simulate Windows NTFS: liveFile was created 25h ago with mtime stuck at creation while ctime
  // updated 1 minute ago; oldFile is a newly-written fixture backdated to 48h ago.
  const norm = (p) => path.resolve(p).toLowerCase();
  const stat = (file) => {
    const st = fs.statSync(file);
    if (norm(file) === norm(liveFile)) {
      return {
        ...st,
        isFile: () => st.isFile(),
        isDirectory: () => st.isDirectory(),
        size: st.size,
        birthtimeMs: T0 - 25 * HOUR,
        mtimeMs: T0 - 25 * HOUR,
        ctimeMs: T0 - MINUTE,
      };
    }
    if (norm(file) === norm(oldFile)) {
      return {
        ...st,
        isFile: () => st.isFile(),
        isDirectory: () => st.isDirectory(),
        size: st.size,
        birthtimeMs: T0,
        mtimeMs: T0 - 48 * HOUR,
        ctimeMs: T0,
      };
    }
    return st;
  };

  const src = createCodexSource({
    root,
    settings: cleanSettings({ window: { recentHours: 24 } }),
    now: () => T0,
    stat,
  });
  const res = src.poll();
  assert.equal(res.ok, true);
  assert.deepEqual(res.sessions.map((s) => s.id), [MAIN]);
  assert.equal(res.sessions[0].status, 'working');
});

test('Codex code mode tracks a Claude review launched through a wrapper script via concatenated stored chunks', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 10 * MINUTE;
  const customCall = (at, input, id) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', input, call_id: id, status: 'completed' },
  });
  const customOut = (at, id, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: id, output: out },
  });

  const tLaunch = t0 + 30_000;
  const records = [
    rec('turn_context', t0, { model: 'gpt-6.3-astra', effort: 'max', cwd: 'C:\\Users\\ada\\Projects\\widget' }),
    started(t0, 'turn-wrap'),
    customCall(
      t0 + 1000,
      'store(\'run\', `async (cmd,opts={})=>{const r=await tools.exec_command({cmd:cmd,...opts});text(r.output)}`)',
      'c_run',
    ),
    customOut(t0 + 1100, 'c_run', 'Script completed\n'),
    customCall(
      t0 + 5000,
      'store(\'prep\', String.raw`$revDir=Join-Path (Get-Location).ProviderPath \'reports\\gate-review\'\n$revPrompt=Join-Path $revDir \'gate-review-prompt.md\'\n$cli=Join-Path $env:LOCALAPPDATA \'cli-tools\\bin\'\n`)',
      'c_prep',
    ),
    customOut(t0 + 5100, 'c_prep', 'Script completed\n'),
    customCall(
      tLaunch,
      [
        'store(\'review\', String.raw`Get-Content -LiteralPath $revPrompt -Encoding utf8 -Raw | & "$cli\\run-claude.cmd" -p --model claude-fable-5-2 --effort high --allowedTools= --disallowedTools \'mcp__*\' --permission-mode dontAsk --no-session-persistence --output-format stream-json 2>&1 | ForEach-Object { $_ }`)',
        'await eval(load(\'run\'))(load(\'prep\')+load(\'review\'),{yield_time_ms:8000})',
      ].join('\n'),
      'c_rev',
    ),
    customOut(tLaunch + 100, 'c_rev', 'Script running with cell ID g9:12\nWall time 0.1 seconds\nOutput:\n'),
  ];

  rollout(root, MAIN, { meta: { cwd: 'C:\\Users\\ada\\Projects\\widget' }, records });
  const src = open(root);
  const s = src.session(MAIN);
  assert.equal(s.shellSpawns.length, 1);
  assert.deepEqual(s.shellSpawns[0], {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    ephemeral: true,
    label: 'gate review',
    at: tLaunch,
    endAt: null,
  });
});

test('Codex tracks parallel Promise.all Fable + Carbon PTY launches, opaque ccrun outputs, and CommandExecution fallbacks', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 40 * MINUTE;
  const CONV = '0199a000-0000-7000-8000-0000000000aa';
  const customCall = (at, input, id) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', input, call_id: id, status: 'completed' },
  });
  const customOut = (at, id, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: id, output: out },
  });

  const tLaunch = t0 + 5 * MINUTE;
  const tWait = tLaunch + 10_000;
  const tCarbonDone = tLaunch + 12 * MINUTE;
  const tOpaqueLaunch = tLaunch + 15 * MINUTE;
  const tCmdFallback = tLaunch + 20 * MINUTE;

  const records = [
    rec('turn_context', t0, { model: 'gpt-6.3-astra', effort: 'max', cwd: 'C:\\Users\\ada\\Projects\\widget' }),
    started(t0, 'turn-par'),
    // Store dynamic review launchers (like Promise.all(["Fable","Carbon"].map(...))).
    customCall(
      t0 + 1000,
      [
        'store(\'runFable\', String.raw`$bin=Join-Path $env:LOCALAPPDATA \'claude-toggle\\bin\'',
        'Get-Content -LiteralPath $packet -Raw | & (Join-Path $bin \'ccrun.cmd\') -p --model claude-fable-5-2 --effort max --bare --allowedTools Read --permission-mode dontAsk --no-session-persistence --output-format stream-json`)',
        'store(\'runCarbon\', String.raw`$event | agy --model gemini-4-carbon-high --effort high --disable-slash-commands --sandbox --print-timeout 18m --input-format stream-json --output-format stream-json`)',
      ].join('\n'),
      'c_defs',
    ),
    customOut(t0 + 1100, 'c_defs', 'Script completed\n'),
    customCall(
      tLaunch,
      [
        'store(\'reviewCmd\', `(kind,r)=>load("run"+kind).replace("18m","22m")`)',
        'store(\'startReviews\', `async (r)=>{ await Promise.all(["Fable","Carbon"].map(async kind=>{let cmd=eval(load(\'reviewCmd\'))(kind,r);let x=await tools.exec_command({cmd,yield_time_ms:1000});text([kind,x])}))}`)',
        'await eval(load("startReviews"))(1)',
      ].join('\n'),
      'c_par',
    ),
    customOut(tLaunch + 100, 'c_par', 'Script running with cell ID g17:344\nWall time 0.0 seconds\nOutput:\n'),
    call(tWait - 1000, 'wait', { cell_id: 'g17:344', yield_time_ms: 1000 }, 'c_wait_par'),
    output(tWait, 'c_wait_par', [
      { type: 'input_text', text: 'Script completed\nWall time 0.0 seconds\nOutput:\n' },
      {
        type: 'input_text',
        text: JSON.stringify([
          'Carbon',
          {
            session_id: 53937,
            output: `PowerShell PID 13860, agy print stream, gemini-4-carbon-high, effort high.\n{"model":"gemini-4-carbon-high","permission_mode":"request-review"}\nCarbon conversation ${CONV}\n`,
          },
        ]),
      },
      {
        type: 'input_text',
        text: JSON.stringify([
          'Fable',
          {
            session_id: 46042,
            output: 'PowerShell PID 27760, ccrun headless, credits mode, requested claude-fable-5-2 max.\n[ccrun] mode=credits (headless, Console key)\n{"model":"claude-fable-5-2","permissionMode":"dontAsk","tools":[]}\n',
          },
        ]),
      },
    ]),
    // Carbon exits at tCarbonDone while Fable (46042) stays running!
    rec('event_msg', tCarbonDone, {
      type: 'item_completed',
      item: {
        type: 'CommandExecution',
        process_id: '53937',
        command: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command', '$event | agy --model gemini-4-carbon-high --effort high --input-format stream-json --output-format stream-json'],
        cwd: 'C:\\Users\\ada\\Projects\\widget',
        status: 'completed',
        exit_code: 0,
        duration: { secs: 720, nanos: 0 },
      },
    }),
    // An completely opaque exec call whose wait output reveals a running ccrun PTY (session_id 77001).
    customCall(tOpaqueLaunch, 'await runOpaqueHelper()', 'c_opaque'),
    customOut(tOpaqueLaunch + 100, 'c_opaque', 'Script running with cell ID g17:999\n'),
    call(tOpaqueLaunch + 5000, 'wait', { cell_id: 'g17:999', yield_time_ms: 1000 }, 'c_wait_opaque'),
    output(tOpaqueLaunch + 6000, 'c_wait_opaque', [
      { type: 'input_text', text: 'Script completed\nOutput:\n' },
      {
        type: 'input_text',
        text: JSON.stringify({
          session_id: 77001,
          output: '[ccrun] mode=credits (headless, Console key)\n{"type":"system","subtype":"init","model":"claude-fable-5-2","effort":"high"}\n',
        }),
      },
    ]),
    // A completed CommandExecution whose launch call was never statically matched (backfilled on completion).
    rec('event_msg', tCmdFallback, {
      type: 'item_completed',
      item: {
        type: 'CommandExecution',
        process_id: '88002',
        command: [
          'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
          '-Command',
          'Get-Content .\\audit-prompt.md -Raw | ccrun -p --model claude-fable-5-2 --effort high --no-session-persistence',
        ],
        cwd: 'C:\\Users\\ada\\Projects\\widget',
        status: 'completed',
        exit_code: 0,
        duration: { secs: 120, nanos: 0 },
      },
    }),
  ];

  const file = rollout(root, MAIN, { meta: { cwd: 'C:\\Users\\ada\\Projects\\widget' }, records });
  const src = open(root);
  let s = src.session(MAIN);

  // Should have 4 spawns: Fable (open, pty:46042), Carbon (closed at tCarbonDone, targetId=CONV),
  // opaque ccrun (open, pty:77001), and CommandExecution fallback (closed, duration 120s).
  assert.equal(s.shellSpawns.length, 4);

  const fable = s.shellSpawns.find((x) => x.tool === 'claude' && x.effort === 'max');
  assert.ok(fable, 'Fable launch from Promise.all is tracked');
  assert.equal(fable.model, 'claude-fable-5-2');
  assert.equal(fable.ephemeral, true);
  assert.equal(fable.endAt, null, 'Fable stays open after Carbon exits');

  const carbon = s.shellSpawns.find((x) => x.tool === 'antigravity');
  assert.ok(carbon, 'Carbon launch from Promise.all is tracked');
  assert.equal(carbon.model, 'gemini-4-carbon-high');
  assert.equal(carbon.effort, 'high');
  assert.equal(carbon.targetId, CONV);
  assert.equal(carbon.endAt, tCarbonDone);

  const opaque = s.shellSpawns.find((x) => x.tool === 'claude' && x.endAt === null && x !== fable);
  assert.ok(opaque, 'Opaque runtime ccrun PTY is discovered from output');
  assert.equal(opaque.model, 'claude-fable-5-2');
  assert.equal(opaque.effort, 'high');

  const fallback = s.shellSpawns.find((x) => x.tool === 'claude' && x.endAt === tCmdFallback);
  assert.ok(fallback, 'Unmatched completed CommandExecution is backfilled');
  assert.equal(fallback.at, tCmdFallback - 120_000);
  assert.equal(fallback.ephemeral, true);
  assert.equal(fallback.label, 'audit');

  // When world_state clears PTY 77001 and CommandExecution finishes PTY 46042, both close cleanly.
  const tClose = T0 - 2 * MINUTE;
  append(
    file,
    rec('world_state', tClose, { full: false, state: { command_sessions: { sessions: { '77001': null } } } }),
    rec('event_msg', tClose + 1000, {
      type: 'item_completed',
      item: {
        type: 'CommandExecution',
        process_id: '46042',
        command: ['powershell.exe', '-Command', 'Get-Content .\\x.md -Raw | ccrun -p --model claude-fable-5-2 --effort max --no-session-persistence'],
        cwd: 'C:\\Users\\ada\\Projects\\widget',
        status: 'completed',
        exit_code: 0,
        duration: { secs: 2000, nanos: 0 },
      },
    }),
  );
  setMtime(file, tClose + 1000);
  s = src.session(MAIN);
  assert.equal(s.shellSpawns.filter((x) => x.endAt === null).length, 0);
});

test('code-mode load() helper calls with brackets or braces in string args do not hang or abort session reads', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 5 * MINUTE;
  const customCall = (at, input, id) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', call_id: id, input },
  });
  const customOut = (at, id, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: id, output: out },
  });

  const records = [
    started(t0, 'turn-1'),
    ask(t0 + 500, 'Patch the widget parser and run a quick review.'),
    customCall(
      t0 + 1000,
      [
        'store(\'patch\', `(edits)=>{return edits}`)',
        'store(\'ps\', `(cmd)=>tools.exec_command({cmd})` )',
        'store(\'hdr\', String.raw`$env:MODE="check"\n`)',
      ].join('\n'),
      'c_store',
    ),
    customOut(t0 + 1100, 'c_store', 'Script completed\n'),
    // Object argument whose nested strings hold unbalanced closing parens/brackets, plus a
    // trailing expression after a load() concatenation with an unmatched brace in a string.
    customCall(
      t0 + 2000,
      'await eval(load(\'patch\'))({\n\'app.js\': [[\'x))\', `return list[0] == foo["bar"]\']`]]\n})',
      'c_patch',
    ),
    customOut(t0 + 2100, 'c_patch', 'Script completed\n'),
    customCall(
      t0 + 3000,
      'await eval(load("ps"))(load(\'hdr\') + `echo "ok"` + fmt(\'a))}b\') + ` done`)',
      'c_concat',
    ),
    customOut(t0 + 3100, 'c_concat', 'Script completed\n'),
    // Trailing method call after a template literal with nested string inside ${...}
    customCall(
      t0 + 4000,
      'await eval(load(\'ps\'))(`claude -p --model claude-opus-5-5 "${obj["}"]}"`.trim(), { yield_time_ms: 5000 })',
      'c_spawn',
    ),
    customOut(t0 + 4100, 'c_spawn', 'Process exited with code 0'),
    // Records AFTER the code-mode calls must still be applied.
    rec('turn_context', t0 + 5000, { model: 'gpt-6.3-astra', effort: 'high', cwd: '/home/ada/widget' }),
    say(T0 - 30_000, 'Still running tests after patching.'),
  ];

  rollout(root, MAIN, { meta: { cwd: '/home/ada/widget' }, records });
  const tStart = Date.now();
  const s = open(root).session(MAIN);
  const elapsed = Date.now() - tStart;

  assert.ok(elapsed < 2000, `poll should finish quickly, took ${elapsed}ms`);
  assert.equal(s.status, 'working');
  assert.equal(s.model, 'gpt-6.3-astra');
  assert.equal(s.effort, 'high');
  assert.equal(s.title, 'Patch the widget parser and run a quick review.');
  assert.equal(s.lastAt, T0 - 30_000);
  assert.equal(s.lastText, 'Still running tests after patching.');
  assert.equal(s.shellSpawns.length, 1);
  assert.equal(s.shellSpawns[0].tool, 'claude');
  assert.equal(s.shellSpawns[0].model, 'claude-opus-5-5');
});

test('pre-tail scan survives code-mode load() calls with unmatched brackets in long rollouts', (t) => {
  const root = codexHome(t);
  const t0 = T0 - 20 * MINUTE;
  const pad = 'x'.repeat(240 * 1024);
  const customCall = (at, input, id) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call', name: 'exec', call_id: id, input },
  });
  const customOut = (at, id, out) => ({
    timestamp: iso(at),
    type: 'response_item',
    payload: { type: 'custom_tool_call_output', call_id: id, output: out },
  });

  const records = [
    rec('turn_context', t0, { model: 'gpt-6.3-astra', effort: 'high', cwd: '/home/ada/project' }),
    started(t0, 'turn-long'),
    customCall(t0 + 1000, 'store(\'patch\', `(x)=>x`)', 'c_s'),
    customOut(t0 + 1100, 'c_s', 'Script completed\n'),
    customCall(t0 + 2000, 'await eval(load(\'patch\'))([["a.js", "fn(x):`]\n"]])', 'c_bad'),
    customOut(t0 + 2100, 'c_bad', 'Script completed\n'),
    call(t0 + 3000, 'exec_command', { cmd: 'claude -p --model claude-opus-5-5 "Early slice"' }, 'c_early'),
    output(t0 + 4000, 'c_early', 'Process exited with code 0'),
  ];
  for (let i = 0; i < 20; i++) records.push(say(t0 + 10_000 + i * 1000, `Pad ${i}: ${pad}`));
  records.push(completed(T0 - 2 * MINUTE, 'turn-long'));

  const file = rollout(root, MAIN, { meta: { cwd: '/home/ada/project' }, records });
  assert.ok(fs.statSync(file).size > 4 * MiB, 'fixture exceeds TAIL_BYTES');

  const tStart = Date.now();
  const s = open(root).session(MAIN);
  const elapsed = Date.now() - tStart;

  assert.ok(elapsed < 2000, `pre-tail scan should finish quickly, took ${elapsed}ms`);
  assert.equal(s.status, 'ready');
  assert.equal(s.shellSpawns.length, 1);
  assert.equal(s.shellSpawns[0].tool, 'claude');
});
