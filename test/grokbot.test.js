import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanSettings } from '../src/config.js';
import { createGrokBotSource, decodeBase32 } from '../src/sources/grokbot.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const T0 = Math.floor(Date.now() / 1000) * 1000;

const ACCT = 'grok|user_01EXAMPLE0000000000000001';
const ACCT_ENC = encodeURIComponent(ACCT);
const ACCT_OLD = 'grok|user_01EXAMPLE0000000000000002';
const ACCT_OLD_ENC = encodeURIComponent(ACCT_OLD);

const BOT_A = '0199c000-0000-7000-8000-000000000001';
const BOT_B = '0199c000-0000-7000-8000-000000000002';
const BOT_OLD = '0199c000-0000-7000-8000-000000000003';
const GROUP_C = '0199c000-0000-7000-8000-000000000004';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

// RFC 4648 base32 encoder (lower-case, unpadded), matching Grok Bot's .blob file names.
function encodeBase32(text) {
  const bytes = Buffer.from(text, 'utf8');
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function grokBotHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pleni-grokbot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeBlob(root, sliceName, payload, { mtime = T0 - MINUTE, flat = false } = {}) {
  const dir = flat ? root : path.join(root, 'sand-client-persistence');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${encodeBase32(sliceName)}.blob`);
  fs.writeFileSync(file, JSON.stringify(payload));
  fs.utimesSync(file, mtime / 1000, mtime / 1000);
  return file;
}

function writeAccountSlot(root, value = ACCT, opts = {}) {
  return writeBlob(root, 'sand.client.slice.client-meta.account-slot', { schemaVersion: 1, value }, opts);
}

function writeRoster(root, rows, { account = ACCT_ENC, mtime = T0 - MINUTE, flat = false } = {}) {
  return writeBlob(
    root,
    `sand.client.slice.account.${account}.roster.last-roster`,
    { schemaVersion: 4, value: { rows } },
    { mtime, flat },
  );
}

function writeReplica(root, id, entries, { account = ACCT_ENC, mtime = T0 - MINUTE, flat = false } = {}) {
  return writeBlob(
    root,
    `sand.client.slice.account.${account}.transcript.replicas.${id}`,
    { schemaVersion: 1, value: { entries, persistedAt: mtime, cloudAgentPeerIds: [] } },
    { mtime, flat },
  );
}

function row(id, extra = {}) {
  return {
    id,
    name: 'Release Helper',
    description: 'Helps prepare releases',
    title: '',
    createdAt: T0 - 2 * HOUR,
    updatedAt: T0 - 3 * MINUTE,
    lastActivityAt: T0 - 3 * MINUTE,
    path: `/home/box/agents/${id}`,
    lastEntry: { kind: 'text', text: 'Ready to check the notes.' },
    awaitingUserResponse: null,
    isHiddenFromSidebar: false,
    isGroup: false,
    memberIds: [],
    ...extra,
  };
}

const userMsg = (seq, at, content, extra = {}) => ({
  kind: 'message',
  id: `m-${seq}`,
  role: 'user',
  content,
  isStreaming: false,
  timestampMs: at,
  seq,
  ...extra,
});

const botReply = (seq, at, content, extra = {}) => ({
  kind: 'send-message',
  id: `s-${seq}`,
  message: { type: 'text', content },
  timestampMs: at,
  seq,
  ...extra,
});

test('decodeBase32 round-trips slice keys and rejects bad input', () => {
  const sample = `sand.client.slice.account.${ACCT_ENC}.transcript.replicas.${BOT_A}`;
  assert.equal(decodeBase32(encodeBase32(sample)), sample);
  assert.equal(decodeBase32(encodeBase32('hello').toUpperCase() + '===='), 'hello');
  assert.equal(decodeBase32(''), null);
  assert.equal(decodeBase32('not-valid-base32!'), null);
});

test('missing or unset folder returns ok: false with plain words', () => {
  const unset = createGrokBotSource({ root: null, settings: cleanSettings({}), now: () => T0 }).poll();
  assert.equal(unset.ok, false);
  assert.match(unset.error, /No Grok Bot folder/);
  assert.deepEqual(unset.sessions, []);

  const missing = createGrokBotSource({
    root: path.join(os.tmpdir(), `pleni-grokbot-missing-${Date.now()}`),
    settings: cleanSettings({}),
    now: () => T0,
  }).poll();
  assert.equal(missing.ok, false);
  assert.match(missing.error, /could not find the Grok Bot folder/);
  assert.deepEqual(missing.sessions, []);
});

test('reads roster and replicas, derives status and hides cloud box paths', (t) => {
  const root = grokBotHome(t);
  writeAccountSlot(root);
  writeRoster(root, [
    row(BOT_A, { name: 'Tax Scout', lastActivityAt: T0 - 2 * MINUTE }),
    row(BOT_B, { name: 'Build Watcher', lastActivityAt: T0 - 20 * MINUTE }),
    row(BOT_OLD, { name: 'Old Bot', lastActivityAt: T0 - 48 * HOUR, updatedAt: T0 - 48 * HOUR }),
    row(GROUP_C, { name: 'Launch Crew', isGroup: true, isHiddenFromSidebar: true, lastActivityAt: T0 - 4 * MINUTE }),
  ]);
  writeReplica(root, BOT_A, [
    userMsg(1, T0 - 5 * MINUTE, 'Check the release checklist.'),
    botReply(2, T0 - 2 * MINUTE, 'All checks look green.'),
  ]);
  writeReplica(root, BOT_B, [
    userMsg(1, T0 - 20 * MINUTE, 'Watch the build.'),
  ]);
  writeReplica(root, BOT_OLD, [
    botReply(1, T0 - 48 * HOUR, 'Long ago.'),
  ], { mtime: T0 - 48 * HOUR });

  const source = createGrokBotSource({ root, settings: cleanSettings({}), now: () => T0 });
  const res = source.poll();
  assert.equal(res.ok, true);
  assert.equal(res.error, null);
  assert.deepEqual(res.sessions.map((s) => s.id), [BOT_A, BOT_B, GROUP_C]);

  const a = res.sessions.find((s) => s.id === BOT_A);
  assert.equal(a.platform, 'grokbot');
  assert.equal(a.key, `grokbot:${BOT_A}`);
  assert.equal(a.title, 'Tax Scout');
  assert.equal(a.titleSource, 'name');
  assert.equal(a.cwd, null);
  assert.equal(a.model, null);
  assert.equal(a.entrypoint, 'grok-bot-desktop');
  assert.equal(a.status, 'ready');
  assert.equal(a.lastText, 'All checks look green.');
  assert.equal(a.needs, null);
  assert.equal(a.archived, false);

  // Last chat entry is from the user within staleMinutes -> working.
  const b = res.sessions.find((s) => s.id === BOT_B);
  assert.equal(b.status, 'working');

  // Group bot marked hidden in sidebar -> archived, group entrypoint, falls back to roster lastEntry.
  const c = res.sessions.find((s) => s.id === GROUP_C);
  assert.equal(c.entrypoint, 'grok-bot-group');
  assert.equal(c.archived, true);
  assert.equal(c.lastText, 'Ready to check the notes.');
});

test('detects streaming, pending approvals, widgets, forms, secret requests, and peer bot links', (t) => {
  const root = grokBotHome(t);
  writeAccountSlot(root);
  writeRoster(root, [
    row(BOT_A, { name: 'Ops Bot', lastActivityAt: T0 - MINUTE }),
    row(BOT_B, { name: 'QA Bot', lastActivityAt: T0 - 40 * MINUTE }),
  ]);
  writeReplica(root, BOT_A, [
    userMsg(1, T0 - 10 * MINUTE, 'Run the migration check.'),
    // Resolved approval should not stay pending.
    {
      kind: 'send-message',
      id: 'a1',
      message: { type: 'auto-review-approval', approval: { summary: 'Read status', status: 'always' } },
      timestampMs: T0 - 9 * MINUTE,
      seq: 2,
    },
    // Bot-to-bot hand-off becomes a down link.
    {
      kind: 'message',
      id: 'm3',
      role: 'assistant',
      content: 'Please test the checkout flow.',
      isStreaming: false,
      toAgent: { id: BOT_B, name: 'QA Bot', kind: 'agent' },
      timestampMs: T0 - 5 * MINUTE,
      seq: 3,
    },
    // Unresolved approval -> permission need.
    {
      kind: 'send-message',
      id: 'a4',
      message: { type: 'auto-review-approval', approval: { summary: 'Run deploy script', status: 'pending' } },
      timestampMs: T0 - MINUTE,
      seq: 4,
    },
  ]);
  writeReplica(root, BOT_B, [
    {
      kind: 'send-message',
      id: 'w1',
      message: { type: 'widget', widget: { prompt: 'Which environment should I test?', dismissOnMoveOn: true } },
      timestampMs: T0 - 40 * MINUTE,
      seq: 1,
    },
  ]);

  const snippetsOn = createGrokBotSource({ root, settings: cleanSettings({ content: 'snippets' }), now: () => T0 }).poll();
  const a = snippetsOn.sessions.find((s) => s.id === BOT_A);
  assert.deepEqual(a.needs, { kind: 'permission', text: 'Run deploy script', at: T0 - MINUTE });
  assert.equal(a.links.length, 1);
  assert.deepEqual(a.links[0], { at: T0 - 5 * MINUTE, dir: 'down', other: `grokbot:${BOT_B}`, label: 'Please test the checkout flow.' });

  const b = snippetsOn.sessions.find((s) => s.id === BOT_B);
  assert.deepEqual(b.needs, { kind: 'question', text: 'Which environment should I test?', at: T0 - 40 * MINUTE });
  assert.equal(b.status, 'idle');

  // With content: 'none', no text snippets leak in lastText, needs, or links.
  const privateRes = createGrokBotSource({ root, settings: cleanSettings({ content: 'none' }), now: () => T0 }).poll();
  const ap = privateRes.sessions.find((s) => s.id === BOT_A);
  assert.equal(ap.lastText, null);
  assert.deepEqual(ap.needs, { kind: 'permission', text: null, at: T0 - MINUTE });
  assert.equal(ap.links[0].label, null);
});

test('never opens secret files or unrelated slices and supports pointing directly at sand-client-persistence', (t) => {
  const root = grokBotHome(t);
  const persist = path.join(root, 'sand-client-persistence');
  fs.mkdirSync(persist, { recursive: true });
  // Place fake secret files that Pleni must never touch.
  fs.writeFileSync(path.join(root, 'sand-secrets.json'), '{not valid json secret}');
  writeBlob(root, `sand.client.slice.account.${ACCT_ENC}.send-journal`, { value: { secret: 'nope' } });
  writeRoster(root, [row(BOT_A, { name: 'Direct Bot', lastActivityAt: T0 - MINUTE })]);

  const opened = [];
  const origRead = fs.readFileSync;
  const origOpen = fs.openSync;
  t.mock.method(fs, 'readFileSync', function (file, ...rest) {
    opened.push(String(file));
    return origRead.call(fs, file, ...rest);
  });
  t.mock.method(fs, 'openSync', function (file, ...rest) {
    opened.push(String(file));
    return origOpen.call(fs, file, ...rest);
  });

  // Pointing directly at sand-client-persistence also works.
  const res = createGrokBotSource({ root: persist, settings: cleanSettings({}), now: () => T0 }).poll();
  assert.equal(res.ok, true);
  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].title, 'Direct Bot');
  assert.equal(opened.some((f) => f.includes('sand-secrets.json')), false);
  // Only the roster blob was read, not the send-journal blob.
  assert.equal(opened.filter((f) => f.endsWith('.blob')).length, 1);
});

test('handles streaming replies, unresolved forms, roster awaiting flag, and keeps last good state on damaged blob', (t) => {
  const root = grokBotHome(t);
  writeRoster(root, [
    row(BOT_A, { name: 'Stream Bot', lastActivityAt: T0 - MINUTE }),
    row(BOT_B, { name: 'Form Bot', lastActivityAt: T0 - 2 * MINUTE }),
    row(GROUP_C, { name: 'Waiting Bot', lastActivityAt: T0 - 2 * HOUR, awaitingUserResponse: { kind: 'question', prompt: 'Pick a slot' } }),
  ]);
  const streamFile = writeReplica(root, BOT_A, [
    { kind: 'message', id: 'm1', role: 'assistant', content: 'Working on it...', isStreaming: true, timestampMs: T0 - MINUTE, seq: 1 },
  ]);
  writeReplica(root, BOT_B, [
    { kind: 'send-message', id: 'f1', message: { type: 'user-form', formRequest: { title: 'Confirm rollout window' } }, timestampMs: T0 - 2 * MINUTE, seq: 1 },
    botReply(2, T0 - MINUTE, 'Fill in the form above when ready.'),
  ]);

  const source = createGrokBotSource({ root, settings: cleanSettings({}), now: () => T0 });
  const first = source.poll();
  const a = first.sessions.find((s) => s.id === BOT_A);
  const b = first.sessions.find((s) => s.id === BOT_B);
  const c = first.sessions.find((s) => s.id === GROUP_C);
  assert.equal(a.status, 'working');
  assert.deepEqual(b.needs, { kind: 'input', text: 'Confirm rollout window', at: T0 - 2 * MINUTE });
  assert.deepEqual(c.needs, { kind: 'question', text: 'Pick a slot', at: T0 - 2 * HOUR });

  // Half-written/corrupt replica keeps the last good parsed state.
  fs.writeFileSync(streamFile, '{"schemaVersion":1,"value":');
  fs.utimesSync(streamFile, (T0 + 2000) / 1000, (T0 + 2000) / 1000);
  const second = source.poll();
  assert.equal(second.sessions.find((s) => s.id === BOT_A).status, 'working');
});

test('prefers the active account when two accounts share a bot id', (t) => {
  const root = grokBotHome(t);
  writeAccountSlot(root, ACCT);
  writeRoster(root, [row(BOT_A, { name: 'Active Account Bot', lastActivityAt: T0 - 2 * MINUTE })], { account: ACCT_ENC, mtime: T0 - 5 * MINUTE });
  writeRoster(root, [row(BOT_A, { name: 'Older Account Bot', lastActivityAt: T0 - MINUTE })], { account: ACCT_OLD_ENC, mtime: T0 });

  const res = createGrokBotSource({ root, settings: cleanSettings({}), now: () => T0 }).poll();
  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].title, 'Active Account Bot');
});

test('detail returns ordered chat events, respects cursor, resets on smaller seq, and hides text when snippets are off', (t) => {
  const root = grokBotHome(t);
  writeAccountSlot(root);
  writeRoster(root, [row(BOT_A, { name: 'Chat Bot', lastActivityAt: T0 - MINUTE })]);
  writeReplica(root, BOT_A, [
    botReply(2, T0 - 4 * MINUTE, 'First reply.'),
    userMsg(1, T0 - 5 * MINUTE, 'Hello bot.'),
    { kind: 'event', id: 'e3', event: { type: 'name-changed', from: 'A', to: 'B' }, timestampMs: T0 - 3 * MINUTE, seq: 3 },
    {
      kind: 'send-message',
      id: 's4',
      message: { type: 'attachment', file_name: 'report.pdf', url: 'https://example.test/report.pdf' },
      timestampMs: T0 - 2 * MINUTE,
      seq: 4,
    },
    {
      kind: 'send-message',
      id: 's5',
      message: { type: 'secret-request', secretRequest: { label: 'Deploy token' } },
      secretProvided: true,
      timestampMs: T0 - MINUTE,
      seq: 5,
    },
  ]);

  const source = createGrokBotSource({ root, settings: cleanSettings({ content: 'snippets' }), now: () => T0 });
  source.poll();
  const first = source.detail(`grokbot:${BOT_A}`, null);
  assert.equal(first.next, 5);
  assert.deepEqual(first.events.map((e) => [e.kind, e.tool, e.text]), [
    ['user', null, 'Hello bot.'],
    ['assistant', null, 'First reply.'],
    ['assistant', null, 'Attached report.pdf'],
    ['tool', 'secret', 'Secret requested: Deploy token'],
  ]);

  // Same cursor: no new events.
  assert.deepEqual(source.detail(`grokbot:${BOT_A}`, first.next), { events: [], next: 5 });

  // Append a new message and poll detail with cursor.
  writeReplica(root, BOT_A, [
    userMsg(1, T0 - 5 * MINUTE, 'Hello bot.'),
    botReply(2, T0 - 4 * MINUTE, 'First reply.'),
    botReply(6, T0, 'All done!'),
  ], { mtime: T0 });
  const more = source.detail(`grokbot:${BOT_A}`, first.next);
  assert.equal(more.next, 6);
  assert.deepEqual(more.events, [{ at: T0, kind: 'assistant', tool: null, text: 'All done!' }]);

  // If seq resets below cursor, detail returns reset: true with the full recent list.
  writeReplica(root, BOT_A, [userMsg(1, T0, 'Fresh thread.')], { mtime: T0 + 1000 });
  const reset = source.detail(`grokbot:${BOT_A}`, 6);
  assert.equal(reset.reset, true);
  assert.equal(reset.next, 1);
  assert.deepEqual(reset.events, [{ at: T0, kind: 'user', tool: null, text: 'Fresh thread.' }]);

  // Privacy mode: no text returned.
  const quiet = createGrokBotSource({ root, settings: cleanSettings({ content: 'none' }), now: () => T0 });
  quiet.poll();
  assert.deepEqual(quiet.detail(`grokbot:${BOT_A}`, null).events, [{ at: T0, kind: 'user', tool: null, text: null }]);
});
