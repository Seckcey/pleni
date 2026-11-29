import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { cleanSettings } from '../src/config.js';
import { PULSE_MS, buildSnapshot, inFolder, modelLabel, modelTier, projectName } from '../src/model.js';

const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
const MIN = 60000;
const HOUR = 60 * MIN;

const LEAD = 'claude:aaaaaaaa-0000-4000-8000-000000000001';
const HELPER = `${LEAD}/a1b2c3d4e5f60001`;
const NESTED = `${LEAD}/a1b2c3d4e5f60002`;
const PLANNER = 'codex:bbbbbbbb-0000-4000-8000-000000000001';
const CHILD = 'codex:bbbbbbbb-0000-4000-8000-000000000002';
const REVIEWER = 'codex:bbbbbbbb-0000-4000-8000-000000000003';
const OTHER = 'claude:cccccccc-0000-4000-8000-000000000001';
const GEMINI = 'gemini:dddddddd-0000-4000-8000-000000000001';
const AGY = 'antigravity:eeeeeeee-0000-4000-8000-000000000001';
const AGY_HELPER = 'antigravity:eeeeeeee-0000-4000-8000-000000000002';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pleni-model-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function session(key, extra = {}) {
  return {
    platform: key.slice(0, key.indexOf(':')),
    key,
    id: key.slice(key.indexOf(':') + 1),
    parentKey: null,
    kind: 'session',
    title: null,
    titleSource: null,
    cwd: '/home/ada/code/alpha',
    branch: 'main',
    entrypoint: 'cli',
    model: 'claude-opus-5-5',
    effort: null,
    startedAt: NOW - 30 * MIN,
    lastAt: NOW - MIN,
    status: 'idle',
    activity: null,
    lastText: null,
    links: [],
    archived: false,
    ...extra,
  };
}

function snap({ settings = {}, claude = [], codex = [], gemini = null, antigravity = null, mailbox = null, now = NOW, dismissed = null } = {}) {
  return buildSnapshot({
    now,
    settings: cleanSettings({ groupBy: 'project', ...settings }),
    claude: { ok: true, error: null, root: '/home/ada/.claude', sessions: claude },
    codex: { ok: true, error: null, root: '/home/ada/.codex', sessions: codex },
    ...(gemini ? { gemini: { ok: true, error: null, root: '/home/ada/.gemini', sessions: gemini } } : {}),
    ...(antigravity ? { antigravity: { ok: true, error: null, root: '/home/ada/.gemini/antigravity-cli', sessions: antigravity } } : {}),
    mailbox,
    dismissed,
  });
}

function node(snapshot, key) {
  return snapshot.nodes.find((n) => n.key === key);
}

function edgeTo(snapshot, key, kind) {
  return snapshot.edges.find((e) => e.to === key && (!kind || e.kind === kind));
}

// A typical cast: a Claude lead with a helper, a nested helper and a Codex planner with a child.
function cast() {
  return {
    claude: [
      session(LEAD, { title: 'Billing API refactor', status: 'working' }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', title: 'Refund tests', model: 'claude-sonnet-5-5', status: 'done' }),
      session(NESTED, { parentKey: HELPER, kind: 'agent', title: 'Fixture builder', model: 'claude-haiku-5-5', status: 'ready' }),
      session(OTHER, { title: 'Map tile cache', cwd: '/home/ada/code/beta', status: 'error', lastText: 'The server did not start.' }),
    ],
    codex: [
      session(PLANNER, { title: 'Q4 plan', model: 'gpt-6.1-astra', status: 'ready' }),
      session(CHILD, { parentKey: PLANNER, kind: 'agent', title: 'Schema review', model: 'gpt-6.1-sol', status: 'working' }),
    ],
  };
}

test('projectName uses the last folder of the path', () => {
  assert.equal(projectName('/home/ada/code/billing-service'), 'billing-service');
  assert.equal(projectName('/home/ada/code/billing-service/'), 'billing-service');
  assert.equal(projectName('C:\\Users\\ada\\project\\'), 'project');
  assert.equal(projectName('\\\\?\\C:\\Users\\ada\\project'), 'project');
  assert.equal(projectName('\\\\?\\UNC\\server\\share\\repo'), 'repo');
  assert.equal(projectName('\\\\server\\share\\repo'), 'repo');
});

test('projectName gives a fallback name when there is no folder', () => {
  for (const cwd of [null, undefined, '', '   ', '/', '\\', 42]) assert.equal(projectName(cwd), 'Other');
});

test('projectName uses the repository folder inside Claude and Codex worktrees', () => {
  assert.equal(projectName('/home/ada/code/alpha/.claude/worktrees/fix-login'), 'alpha');
  assert.equal(projectName('/home/ada/code/alpha/.claude/worktrees/fix-login/src/lib'), 'alpha');
  assert.equal(projectName('C:\\Users\\ada\\code\\alpha\\.Claude\\Worktrees\\fix-login'), 'alpha');
  assert.equal(projectName('/home/ada/.codex/worktrees/7f3a/alpha'), 'alpha');
  assert.equal(projectName('C:\\Users\\ada\\.codex\\worktrees\\7f3a\\alpha\\packages\\web'), 'alpha');
});

test('projectName reads the repository of a _worktrees folder from its .git file', (t) => {
  const dir = tempDir(t);
  const repoGit = path.join(dir, 'repos', 'beta', '.git', 'worktrees', 'beta-fix');
  fs.mkdirSync(repoGit, { recursive: true });
  const tree = path.join(dir, '_worktrees', 'beta-fix');
  fs.mkdirSync(path.join(tree, 'src'), { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${repoGit}\n`);

  const bare = path.join(dir, '_worktrees', 'gamma-docs');
  fs.mkdirSync(bare, { recursive: true });
  fs.writeFileSync(path.join(bare, '.git'), 'gitdir: /home/ada/repos/gamma.git/worktrees/gamma-docs\n');

  assert.equal(projectName(tree), 'beta');
  assert.equal(projectName(path.join(tree, 'src')), 'beta');
  assert.equal(projectName(bare), 'gamma');
  // A removed worktree (no .git file) falls back to its own folder name.
  assert.equal(projectName(path.join(dir, '_worktrees', 'delta-fix', 'src')), 'delta-fix');
});

test('projectName follows a relative gitdir and skips .git folders', (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, 'alpha');
  fs.mkdirSync(path.join(repo, '.git', 'worktrees', 'fix'), { recursive: true });
  const tree = path.join(repo, '_worktrees', 'fix');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), 'gitdir: ../../.git/worktrees/fix\n');
  assert.equal(projectName(tree), 'alpha');

  // A whole repository kept in a _worktrees folder has a .git folder, not a file.
  const plain = path.join(dir, '_worktrees', 'epsilon');
  fs.mkdirSync(path.join(plain, '.git'), { recursive: true });
  assert.equal(projectName(plain), 'epsilon');
});

test('projectName never reads from a network share', (t) => {
  const stat = t.mock.method(fs, 'statSync');
  const read = t.mock.method(fs, 'readFileSync');
  assert.equal(projectName('\\\\server\\share\\_worktrees\\fix'), 'fix');
  assert.equal(projectName('\\\\?\\UNC\\server\\share\\_worktrees\\fix\\src'), 'fix');
  assert.equal(projectName('//server/share/_worktrees/fix'), 'fix');
  assert.equal(stat.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
});

test('modelLabel makes short readable names', () => {
  const cases = [
    ['claude-opus-5-5', 'Opus 5.5'],
    ['claude-sonnet-5-5', 'Sonnet 5.5'],
    ['claude-sonnet-4-5-20250929', 'Sonnet 4.5'],
    ['claude-opus-4-1', 'Opus 4.1'],
    ['claude-opus-4', 'Opus 4'],
    ['claude-3-5-haiku-20241022', 'Haiku 3.5'],
    ['claude-opus-4-6[1m]', 'Opus 4.6'],
    ['gpt-6.1-sol', 'GPT-6.1 Sol'],
    ['gpt-6.1', 'GPT-6.1'],
    ['gpt-5-codex-mini', 'GPT-5 Codex Mini'],
    ['gpt-4o', 'GPT-4o'],
    ['codex-auto-review', 'Codex Auto Review'],
    ['o3', 'o3'],
    ['grok-4.7', 'Grok 4.7'],
    ['k3', 'Kimi K3'],
    ['kimi-code/k3', 'Kimi K3'],
    ['kimi-k2-turbo-preview', 'Kimi K2 Turbo Preview'],
    ['kimi-for-coding-highspeed', 'Kimi For Coding Highspeed'],
    ['gemini-3-pro-preview', 'Gemini 3 Pro Preview'],
    ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
  ];
  for (const [model, label] of cases) assert.equal(modelLabel(model), label, model);
  for (const model of [null, undefined, '', '<synthetic>', 7]) assert.equal(modelLabel(model), null);
});

test('modelTier matches whole words from the tier lists', () => {
  const tiers = cleanSettings({}).modelTiers;
  assert.equal(modelTier('claude-opus-5-5', tiers), 'senior');
  assert.equal(modelTier('gpt-6.1-astra', tiers), 'senior');
  assert.equal(modelTier('claude-sonnet-5-5', tiers), 'junior');
  assert.equal(modelTier('gpt-6.1-sol', tiers), 'junior');
  assert.equal(modelTier('gpt-5-codex-mini', tiers), 'junior');
  assert.equal(modelTier('gpt-6.1-solar', tiers), null);
  assert.equal(modelTier('gpt-6.1', tiers), null);
  assert.equal(modelTier(null, tiers), null);
  assert.equal(modelTier('gpt-6.1-pro', { senior: ['6.1-pro'], junior: [] }), 'senior');
});

test('the tree runs from the person through projects to sessions and sub-agents', () => {
  const s = snap({ ...cast() });
  assert.deepEqual(s.nodes.map((n) => n.key), [
    'you',
    'project:alpha',
    LEAD,
    HELPER,
    NESTED,
    PLANNER,
    CHILD,
    'project:beta',
    OTHER,
  ]);
  assert.equal(node(s, 'you').parent, null);
  assert.equal(node(s, 'project:alpha').parent, 'you');
  assert.equal(node(s, LEAD).parent, 'project:alpha');
  assert.equal(node(s, NESTED).parent, HELPER);
  assert.equal(node(s, CHILD).parent, PLANNER);
  assert.equal(node(s, 'you').platform, 'human');
  assert.equal(node(s, 'project:alpha').platform, 'group');
  assert.equal(node(s, 'project:alpha').subtitle, '5 sessions');
  assert.equal(node(s, 'project:beta').subtitle, '1 session');
  assert.equal(node(s, 'project:alpha').lastAt, NOW - MIN);
  assert.equal(node(s, LEAD).project, 'alpha');
  assert.equal(node(s, LEAD).subtitle, 'main');
});

test('edges join every node to its parent', () => {
  const s = snap({ ...cast() });
  assert.equal(s.edges.length, s.nodes.length - 1);
  assert.equal(edgeTo(s, 'project:alpha').kind, 'contains');
  assert.equal(edgeTo(s, LEAD).kind, 'contains');
  assert.equal(edgeTo(s, HELPER).kind, 'spawn');
  assert.equal(edgeTo(s, HELPER).from, LEAD);
  assert.equal(edgeTo(s, NESTED).from, HELPER);
  for (const e of s.edges) {
    assert.deepEqual(Object.keys(e), ['from', 'to', 'kind', 'lastDown', 'lastUp', 'downLabel', 'upLabel', 'active']);
  }
});

test('a sub-agent whose parent is not listed hangs under its project', () => {
  const { claude } = cast();
  const s = snap({ claude: claude.filter((x) => x.key !== LEAD) });
  assert.equal(node(s, HELPER).parent, 'project:alpha');
  assert.equal(edgeTo(s, HELPER).kind, 'contains');
  assert.equal(node(s, NESTED).parent, HELPER);
});

test('a sub-agent with no folder uses its parent project', () => {
  const s = snap({
    claude: [
      session(LEAD, { cwd: '/home/ada/code/gamma', archived: true }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', cwd: null }),
    ],
  });
  assert.equal(node(s, HELPER).parent, 'project:gamma');
  assert.equal(node(s, HELPER).project, 'gamma');
});

test('groupBy none puts sessions straight under the person', () => {
  const s = snap({ ...cast(), settings: { groupBy: 'none' } });
  assert.equal(s.nodes.filter((n) => n.kind === 'project').length, 0);
  assert.equal(node(s, LEAD).parent, 'you');
  assert.equal(node(s, OTHER).parent, 'you');
  assert.equal(node(s, LEAD).project, 'alpha');
});

test('old, archived, hidden and reviewer sessions are left out', () => {
  const claude = [
    session(LEAD, { title: 'Recent' }),
    session(OTHER, { lastAt: NOW - 25 * HOUR, startedAt: NOW - 26 * HOUR }),
    session('claude:dddddddd-0000-4000-8000-000000000001', { archived: true }),
    session('claude:dddddddd-0000-4000-8000-000000000002', { title: 'Secret' }),
    session('claude:dddddddd-0000-4000-8000-000000000003', { cwd: '/home/ada/code/private' }),
    session('claude:dddddddd-0000-4000-8000-000000000004', { lastAt: null, startedAt: null }),
  ];
  const codex = [
    session(PLANNER, { model: 'gpt-6.1' }),
    session(REVIEWER, { parentKey: PLANNER, kind: 'reviewer', model: 'codex-auto-review' }),
  ];
  const settings = {
    people: { 'claude:dddddddd-0000-4000-8000-000000000002': { role: 'hidden' } },
    projects: { private: { hidden: true } },
  };
  const s = snap({ claude, codex, settings });
  const keys = s.nodes.filter((n) => n.kind !== 'person' && n.kind !== 'project').map((n) => n.key);
  assert.deepEqual(keys, [LEAD, PLANNER]);
  assert.equal(node(s, 'project:private'), undefined);
  assert.equal(s.counts.total, 2);

  const withReviewers = snap({ claude, codex, settings: { ...settings, showReviewers: true } });
  assert.equal(node(withReviewers, REVIEWER).parent, PLANNER);
  assert.equal(node(withReviewers, REVIEWER).kind, 'reviewer');

  const longer = snap({ claude, codex, settings: { ...settings, window: { recentHours: 48 } } });
  assert.ok(node(longer, OTHER));
});

test('settings rename projects and people', () => {
  const s = snap({
    ...cast(),
    settings: {
      displayName: 'Ada',
      projects: { alpha: { label: 'Alpha app' } },
      people: { [LEAD]: { label: 'Main lead' } },
    },
  });
  assert.equal(node(s, 'you').title, 'Ada');
  assert.equal(node(s, 'project:alpha').title, 'Alpha app');
  // `project` stays the folder name: it is the key the Settings page edits.
  assert.equal(node(s, LEAD).project, 'alpha');
  assert.equal(node(s, 'project:alpha').project, 'alpha');
  assert.equal(node(s, LEAD).title, 'Main lead');
  assert.equal(node(s, HELPER).title, 'Refund tests');
});

test('sessions without a title get a short plain name', () => {
  const s = snap({ claude: [session(LEAD), session(HELPER, { parentKey: LEAD, kind: 'agent' })] });
  assert.equal(node(s, LEAD).title, 'Session aaaaaaaa');
  assert.equal(node(s, HELPER).title, 'Agent a1b2c3d4');
});

test('ranks follow the plain theme', () => {
  const s = snap({
    ...cast(),
    codex: [...cast().codex, session(REVIEWER, { parentKey: PLANNER, kind: 'reviewer', model: 'codex-auto-review' })],
    settings: { showReviewers: true, people: { [PLANNER]: { role: 'superintendent' }, [OTHER]: { role: 'coordinator' } } },
  });
  assert.equal(node(s, 'you').rank, null);
  assert.equal(node(s, 'project:alpha').rank, null);
  assert.equal(node(s, LEAD).rank, 'Lead');
  assert.equal(node(s, HELPER).rank, 'Agent');
  assert.equal(node(s, REVIEWER).rank, 'Reviewer');
  assert.equal(node(s, PLANNER).rank, 'Superintendent');
  assert.equal(node(s, OTHER).rank, 'Coordinator');
  assert.equal(node(s, LEAD).role, 'lead');
  assert.equal(node(s, HELPER).role, 'worker');
  assert.equal(node(s, PLANNER).role, 'superintendent');
});

test('ranks follow the military theme', () => {
  const s = snap({
    ...cast(),
    settings: {
      titles: 'military',
      people: { [PLANNER]: { role: 'superintendent' }, [OTHER]: { role: 'coordinator' }, [NESTED]: { role: 'worker' } },
    },
  });
  assert.equal(node(s, 'you').rank, 'General');
  assert.equal(node(s, PLANNER).rank, 'Colonel');
  assert.equal(node(s, OTHER).rank, 'Sergeant');
  assert.equal(node(s, LEAD).rank, 'Sergeant');
  assert.equal(node(s, HELPER).rank, 'Private');
  assert.equal(node(s, NESTED).rank, 'Private');

  const senior = snap({
    claude: [session(LEAD), session(HELPER, { parentKey: LEAD, kind: 'agent', model: 'claude-opus-5-5' })],
    settings: { titles: 'military' },
  });
  assert.equal(node(senior, HELPER).tier, 'senior');
  assert.equal(node(senior, HELPER).rank, 'Specialist');
});

test('ranks follow the company theme', () => {
  const s = snap({
    ...cast(),
    settings: { titles: 'company', people: { [PLANNER]: { role: 'superintendent' }, [OTHER]: { role: 'coordinator' } } },
  });
  assert.equal(node(s, 'you').rank, 'Owner');
  assert.equal(node(s, PLANNER).rank, 'Vice President');
  assert.equal(node(s, OTHER).rank, 'Manager');
  assert.equal(node(s, LEAD).rank, 'Supervisor');
  assert.equal(node(s, HELPER).rank, 'Worker');
});

test('nodes carry tier, model label and session fields', () => {
  const s = snap({ ...cast() });
  const lead = node(s, LEAD);
  assert.equal(lead.tier, 'senior');
  assert.equal(lead.modelLabel, 'Opus 5.5');
  assert.equal(node(s, HELPER).tier, 'junior');
  assert.equal(node(s, CHILD).modelLabel, 'GPT-6.1 Sol');
  assert.equal(node(s, 'you').tier, null);
  assert.deepEqual(Object.keys(lead), [
    'key', 'parent', 'platform', 'kind', 'title', 'subtitle', 'rank', 'role', 'tier', 'model', 'modelLabel',
    'effort', 'workerType', 'chosen', 'status', 'startedAt', 'lastAt', 'activity', 'lastText', 'needs', 'project', 'projectLabel', 'projectIds', 'entrypoint',
    'hidden', 'archived', 'named', 'placement', 'memory', 'rollSoon', 'github', 'mail', 'watched', 'answering',
  ]);
  assert.deepEqual(Object.keys(node(s, 'you')), Object.keys(lead));
  assert.deepEqual(Object.keys(node(s, 'project:alpha')), Object.keys(lead));
});

test('a worker carries its type and whether its model and effort were chosen for it', () => {
  const s = snap({
    claude: [
      session(LEAD),
      session(HELPER, { parentKey: LEAD, kind: 'agent', workerType: 'general-purpose', chosen: { model: true, effort: 'yes' } }),
      session(CHILD, { parentKey: LEAD, kind: 'agent', workerType: 7, chosen: 'both' }),
    ],
  });
  assert.equal(node(s, HELPER).workerType, 'general-purpose');
  assert.deepEqual(node(s, HELPER).chosen, { model: true, effort: false }, 'only true counts as chosen');
  assert.equal(node(s, CHILD).workerType, null);
  assert.equal(node(s, CHILD).chosen, null, 'a value that is not an object is unknown');
  assert.equal(node(s, LEAD).chosen, null);
  assert.equal(node(s, 'you').chosen, null);
});

test('a session in a GitHub repository carries owner/name; a named one is kept; other tiles have none', (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:ada/billing.git\n');
  const s = snap({
    claude: [session(LEAD, { cwd: dir }), session(OTHER, { github: 'ada/field-app' }), session(HELPER, { parentKey: LEAD, kind: 'agent', cwd: dir, github: 'not a repo' })],
  });
  assert.equal(node(s, LEAD).github, 'ada/billing');
  assert.equal(node(s, OTHER).github, 'ada/field-app');
  assert.equal(node(s, HELPER).github, 'ada/billing', 'a bad name is dropped and the folder is read');
  assert.equal(node(s, 'you').github, null);
});

test('links become spawn, message and report events and light the spawn edge', () => {
  const links = [
    { at: NOW - 20 * MIN - 1000, dir: 'down', other: HELPER, label: 'Write the refund tests' },
    { at: NOW - 5 * MIN, dir: 'up', other: HELPER, label: 'First tests pass' },
    { at: NOW - 30000, dir: 'down', other: HELPER, label: 'Add one for partial refunds' },
  ];
  const s = snap({
    claude: [
      session(LEAD, { links }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', startedAt: NOW - 20 * MIN, status: 'working' }),
    ],
  });
  const e = edgeTo(s, HELPER);
  assert.equal(e.lastDown, NOW - 30000);
  assert.equal(e.downLabel, 'Add one for partial refunds');
  assert.equal(e.lastUp, NOW - 5 * MIN);
  assert.equal(e.upLabel, 'First tests pass');
  assert.equal(e.active, 'down');
  assert.deepEqual(s.events.map((ev) => [ev.kind, ev.from, ev.to, ev.text]), [
    ['message', LEAD, HELPER, 'Add one for partial refunds'],
    ['report', HELPER, LEAD, 'First tests pass'],
    ['spawn', LEAD, HELPER, 'Write the refund tests'],
  ]);
});

test('edges are active only within PULSE_MS', () => {
  const build = (downAgo, upAgo) => snap({
    claude: [
      session(LEAD, {
        links: [
          { at: NOW - downAgo, dir: 'down', other: HELPER, label: null },
          { at: NOW - upAgo, dir: 'up', other: HELPER, label: null },
        ],
      }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', startedAt: NOW - HOUR }),
    ],
  });
  assert.equal(edgeTo(build(10000, 5000), HELPER).active, 'both');
  assert.equal(edgeTo(build(PULSE_MS, PULSE_MS + 1), HELPER).active, 'down');
  assert.equal(edgeTo(build(PULSE_MS + 1, 1000), HELPER).active, 'up');
  assert.equal(edgeTo(build(PULSE_MS + 1, PULSE_MS + 1), HELPER).active, null);
  assert.equal(edgeTo(build(10000, 5000), LEAD).active, null);
});

test('a hand-off recorded by both sides is counted once', () => {
  const at = NOW - 10000;
  const s = snap({
    codex: [
      session(PLANNER, { links: [{ at, dir: 'up', other: CHILD, label: 'Done' }] }),
      session(CHILD, { parentKey: PLANNER, kind: 'agent', links: [{ at, dir: 'up', other: PLANNER, label: 'Done' }] }),
    ],
  });
  assert.equal(s.events.length, 1);
  assert.deepEqual(s.events[0], { at, kind: 'report', from: CHILD, to: PLANNER, text: 'Done' });
  assert.equal(edgeTo(s, CHILD).active, 'up');
});

test('a message from deep down to any ancestor is a report drawn up the tree', () => {
  const GRAND = 'codex:bbbbbbbb-0000-4000-8000-000000000004';
  const at = NOW - 10000;
  const s = snap({
    codex: [
      session(PLANNER, { startedAt: NOW - HOUR }),
      session(CHILD, { parentKey: PLANNER, kind: 'agent', startedAt: NOW - HOUR }),
      // A sub-agent two levels down sends to "/root". One source marks it up, one marks it down.
      session(GRAND, {
        parentKey: CHILD,
        kind: 'agent',
        startedAt: NOW - HOUR,
        links: [
          { at, dir: 'up', other: PLANNER, label: 'Found the slow query' },
          { at: NOW - 20000, dir: 'down', other: PLANNER, label: 'Still looking' },
        ],
      }),
    ],
  });
  assert.deepEqual(s.events.map((e) => [e.kind, e.from, e.to, e.text]), [
    ['report', GRAND, PLANNER, 'Found the slow query'],
    ['report', GRAND, PLANNER, 'Still looking'],
  ]);
  for (const key of [CHILD, GRAND]) {
    const e = edgeTo(s, key);
    assert.equal(e.kind, 'spawn');
    assert.equal(e.lastUp, at, key);
    assert.equal(e.upLabel, 'Found the slow query', key);
    assert.equal(e.lastDown, null, key);
    assert.equal(e.active, 'up', key);
  }
  assert.equal(edgeTo(s, PLANNER).active, null);

  // A report to a hidden ancestor stays off the lines in between.
  const hidden = snap({
    codex: [
      session(PLANNER, { startedAt: NOW - HOUR }),
      session(CHILD, { parentKey: PLANNER, kind: 'agent', startedAt: NOW - HOUR }),
      session(GRAND, { parentKey: CHILD, kind: 'agent', links: [{ at, dir: 'up', other: PLANNER, label: 'Private note' }] }),
    ],
    settings: { people: { [PLANNER]: { role: 'hidden' } } },
  });
  assert.deepEqual(hidden.events, []);
  assert.equal(JSON.stringify(hidden).includes('Private note'), false);
});

test('a message a sub-agent keeps toward its own parent is a report up', () => {
  const s = snap({
    claude: [
      session(LEAD),
      session(HELPER, { parentKey: LEAD, kind: 'agent' }),
      session(NESTED, { parentKey: HELPER, kind: 'agent', links: [{ at: NOW - 3000, dir: 'down', other: HELPER, label: 'Done here' }] }),
    ],
  });
  assert.deepEqual(s.events, [{ at: NOW - 3000, kind: 'report', from: NESTED, to: HELPER, text: 'Done here' }]);
  assert.equal(edgeTo(s, NESTED).active, 'up');
  assert.equal(edgeTo(s, HELPER).active, null);
});

test('a message to a descendant goes down every edge in between and is not a spawn', () => {
  const at = NOW - 5000;
  const s = snap({
    claude: [
      session(LEAD, {
        links: [
          { at, dir: 'down', other: NESTED, label: 'Use the small fixture' },
          { at: NOW - 2000, dir: 'up', other: NESTED, label: 'Fixture ready' },
        ],
      }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', startedAt: NOW - HOUR }),
      session(NESTED, { parentKey: HELPER, kind: 'agent', startedAt: at - 1000 }),
    ],
  });
  assert.deepEqual(s.events.map((e) => [e.kind, e.from, e.to, e.text]), [
    ['report', NESTED, LEAD, 'Fixture ready'],
    ['message', LEAD, NESTED, 'Use the small fixture'],
  ]);
  for (const key of [HELPER, NESTED]) {
    const e = edgeTo(s, key);
    assert.equal(e.lastDown, at, key);
    assert.equal(e.downLabel, 'Use the small fixture', key);
    assert.equal(e.lastUp, NOW - 2000, key);
    assert.equal(e.upLabel, 'Fixture ready', key);
    assert.equal(e.active, 'both', key);
  }
});

test('a message between relatives that are not in one line keeps its own direction', () => {
  const SIBLING = `${LEAD}/a1b2c3d4e5f60003`;
  const s = snap({
    claude: [
      session(LEAD),
      session(HELPER, { parentKey: LEAD, kind: 'agent', links: [{ at: NOW - 4000, dir: 'down', other: SIBLING, label: 'Your turn' }] }),
      session(SIBLING, { parentKey: LEAD, kind: 'agent', startedAt: NOW - HOUR }),
    ],
  });
  assert.deepEqual(s.events, [{ at: NOW - 4000, kind: 'message', from: HELPER, to: SIBLING, text: 'Your turn' }]);
  // The tree lines stay dark; the message gets a line of its own while it is moving.
  assert.ok(s.edges.filter((e) => e.kind !== 'message').every((e) => e.active === null));
  const line = s.edges.find((e) => e.kind === 'message');
  assert.equal(line.from, HELPER);
  assert.equal(line.to, SIBLING);
  assert.equal(line.active, 'down');
  // Once it is old, the extra line goes away.
  const later = snap({ now: NOW + 10 * MIN, claude: [session(LEAD), session(HELPER, { parentKey: LEAD, kind: 'agent', links: [{ at: NOW - 4000, dir: 'down', other: SIBLING, label: 'Your turn' }] }), session(SIBLING, { parentKey: LEAD, kind: 'agent', startedAt: NOW - HOUR })] });
  assert.equal(later.edges.some((e) => e.kind === 'message'), false);
});

test('a loop of parent links with hand-offs still finishes', () => {
  const s = snap({
    claude: [
      session(LEAD, { parentKey: OTHER, kind: 'agent', links: [{ at: NOW - 1000, dir: 'down', other: OTHER, label: 'Ping' }] }),
      session(OTHER, { parentKey: LEAD, kind: 'agent', links: [{ at: NOW - 900, dir: 'down', other: LEAD, label: 'Pong' }] }),
    ],
  });
  assert.equal(s.events.length, 2);
  assert.equal(s.nodes.length, 4);
});

test('hand-offs to an unknown codex agent path keep the known side', () => {
  const s = snap({
    codex: [session(PLANNER, { links: [{ at: NOW - 1000, dir: 'down', other: 'path:/root/worker_1', label: 'Check the docs' }] })],
  });
  assert.deepEqual(s.events, [{ at: NOW - 1000, kind: 'spawn', from: PLANNER, to: null, text: 'Check the docs' }]);
});

test('hand-offs with a hidden session or reviewer stay out of the feed', () => {
  const claude = [
    session(LEAD, { links: [{ at: NOW - 5000, dir: 'down', other: HELPER, label: 'Private helper job' }] }),
    session(HELPER, { parentKey: LEAD, kind: 'agent' }),
  ];
  const codex = [
    session(PLANNER, { links: [{ at: NOW - 4000, dir: 'down', other: REVIEWER, label: 'Review the plan' }] }),
    session(REVIEWER, { parentKey: PLANNER, kind: 'reviewer' }),
  ];
  const s = snap({ claude, codex, settings: { people: { [HELPER]: { role: 'hidden' } } } });
  assert.deepEqual(s.events, []);
  assert.equal(JSON.stringify(s).includes('Private helper job'), false);

  const shown = snap({ claude, codex, settings: { showReviewers: true } });
  assert.deepEqual(shown.events.map((e) => e.to), [REVIEWER, HELPER]);
});

test('bad links and sessions are skipped', () => {
  const s = snap({
    claude: [
      null,
      'session',
      { key: 'you', status: 'working', lastAt: NOW },
      { key: 'project:alpha', lastAt: NOW },
      session(LEAD, {
        status: 'busy',
        links: [null, { at: 'soon', dir: 'down', other: HELPER }, { at: NOW, dir: 'sideways', other: HELPER }, { at: NOW, dir: 'up' }],
      }),
      session(LEAD, { title: 'Duplicate' }),
    ],
  });
  assert.equal(s.counts.total, 1);
  assert.equal(node(s, LEAD).status, 'idle');
  assert.equal(node(s, LEAD).title, 'Session aaaaaaaa');
  assert.deepEqual(s.events, []);
});

test('a loop of parent links does not lose sessions', () => {
  const s = snap({
    claude: [
      session(LEAD, { parentKey: OTHER, kind: 'agent' }),
      session(OTHER, { parentKey: LEAD, kind: 'agent' }),
      session(HELPER, { parentKey: LEAD, kind: 'agent' }),
    ],
  });
  assert.equal(s.nodes.length, 5);
  assert.equal(node(s, LEAD).parent, 'project:alpha');
  assert.equal(node(s, OTHER).parent, LEAD);
  assert.equal(node(s, HELPER).parent, LEAD);
});

function mailbox(extra = {}) {
  return {
    ok: true,
    error: null,
    root: '/home/ada/mailbox',
    name: 'mailbox',
    tasks: [
      { id: 'T-1', title: 'Split the service', state: 'IN_PROGRESS', updatedAt: NOW - 2 * MIN, attention: ['question'], workers: [] },
      { id: 'T-2', title: 'Refund rules', state: 'IN_REVIEW', updatedAt: NOW - 3 * MIN, attention: ['review'], workers: [] },
      { id: 'T-3', title: 'Old work', state: 'DONE', updatedAt: NOW - HOUR, attention: [], workers: [] },
    ],
    events: [
      { at: NOW - 2 * MIN, dir: 'up', taskId: 'T-1', file: 'questions.md', title: 'Q1 Which tax year?' },
      { at: NOW - 10 * MIN, dir: 'down', taskId: 'T-1', file: 'assignment.md', title: 'Split the service' },
    ],
    relay: { running: true, paused: false, halted: false, coordinatorKey: LEAD },
    ...extra,
  };
}

// A relay as the mailbox source reports it, with nothing to say unless a test adds it.
function relayState(extra = {}) {
  return { running: true, paused: false, halted: false, coordinatorKey: LEAD, lastAt: NOW - 5000, pausedAt: null, haltReason: null, alerts: null, ...extra };
}

test('mailbox notices: a relay alert, a paused relay and a note for the person', () => {
  const box = mailbox({
    relay: relayState({ paused: true, pausedAt: NOW - 3 * MIN, alerts: { count: 2, at: NOW - 10 * MIN, text: 'Coordinator turn R1 ended with an error.' } }),
    notes: [
      { file: 'NEEDS-ADA.md', count: 3, at: NOW - 20 * MIN, text: '**Approve** the budget' },
      { file: 'NEEDS-OLD.md', count: 1, at: NOW - 30 * HOUR, text: 'Older than the window' },
    ],
  });
  const settings = { sources: { mailbox: { enabled: true, planner: PLANNER } } };
  const find = (s, kind) => s.attention.find((a) => a.kind === kind);
  const s = snap({ ...cast(), mailbox: box, settings });
  assert.deepEqual(find(s, 'alert'), { key: 'relay', kind: 'alert', text: 'The relay wrote an alert: Coordinator turn R1 ended with an error.', at: NOW - 10 * MIN, id: 'relay|alert' });
  assert.deepEqual(find(s, 'paused'), {
    key: 'relay', kind: 'paused', text: 'The relay is paused, so it sends nothing. To go on, delete the PAUSE file in its .relay folder.', at: NOW - 3 * MIN, id: 'relay|paused',
  });
  assert.deepEqual(find(s, 'note'), { key: LEAD, kind: 'note', text: 'New note for you in NEEDS-ADA.md: Approve the budget', at: NOW - 20 * MIN, id: `${LEAD}|note` });

  const none = snap({ ...cast(), mailbox: box, settings: { ...settings, content: 'none' } });
  assert.equal(find(none, 'alert').text, 'The relay wrote an alert for you.');
  assert.equal(find(none, 'note').text, 'There is a new note for you in NEEDS-ADA.md.');

  const old = mailbox({ relay: relayState({ alerts: { count: 1, at: NOW - 30 * HOUR, text: 'old' } }), notes: [{ file: 'NEEDS-ADA.md', count: 1, at: NOW - 30 * HOUR, text: 'old' }] });
  const quiet = snap({ ...cast(), mailbox: old, settings });
  assert.equal(find(quiet, 'alert'), undefined, 'an alert older than the window is not news');
  assert.equal(find(quiet, 'note'), undefined);

  const dismissed = snap({ ...cast(), mailbox: box, settings, dismissed: { 'relay|alert': NOW - 10 * MIN } });
  assert.equal(find(dismissed, 'alert'), undefined, 'a dismissed alert stays hidden');
  const newer = mailbox({ relay: relayState({ alerts: { count: 3, at: NOW - MIN, text: 'A new one.' } }) });
  assert.ok(find(snap({ ...cast(), mailbox: newer, settings, dismissed: { 'relay|alert': NOW - 10 * MIN } }), 'alert'), 'until a newer alert comes');
});

test('a note for the person goes to the person when the coordinator is not on the map', () => {
  const box = mailbox({ relay: null, notes: [{ file: 'NEEDS-ADA.md', count: 1, at: NOW - MIN, text: 'Sign in again' }] });
  const s = snap({ codex: cast().codex, mailbox: box });
  assert.equal(s.attention.find((a) => a.kind === 'note').key, 'you');
});

test('a halted relay says why, once, and how to go on', () => {
  const box = mailbox({
    relay: relayState({ halted: true, haltReason: '3 consecutive dispatch failures; last: no login', alerts: { count: 1, at: NOW - MIN, text: 'Relay halted after 3 failures.' } }),
  });
  const settings = { sources: { mailbox: { enabled: true, planner: PLANNER } } };
  const relayItems = (s) => s.attention.filter((a) => a.key === 'relay');
  assert.deepEqual(relayItems(snap({ ...cast(), mailbox: box, settings })), [{
    key: 'relay',
    kind: 'halted',
    text: 'The relay stopped sending (3 consecutive dispatch failures; last: no login). Fix the cause, then run bridge-relay.ps1 -ClearHalt.',
    at: NOW - MIN,
    id: 'relay|halted',
  }]);
  const none = relayItems(snap({ ...cast(), mailbox: box, settings: { ...settings, content: 'none' } }));
  assert.equal(none[0].text, 'The relay stopped sending. Its alerts.md file says why. Fix the cause, then run bridge-relay.ps1 -ClearHalt.');
});

test('a watched session or relay that stops working shows as stopped', () => {
  const sessions = cast();
  sessions.claude[0] = session(LEAD, { title: 'Billing API refactor', status: 'idle', lastAt: NOW - 20 * MIN });
  sessions.codex[0] = session(PLANNER, { title: 'Q4 plan', status: 'ready', lastAt: NOW - 40 * MIN, needs: { kind: 'question', text: null, at: NOW - 40 * MIN } });
  const people = { [LEAD]: { watch: true }, [PLANNER]: { watch: true }, [CHILD]: { watch: true }, [OTHER]: { watch: true }, relay: { watch: true } };
  const box = mailbox({ relay: relayState({ running: false, lastAt: NOW - 40 * MIN }) });
  const stopped = (s) => s.attention.filter((a) => a.kind === 'stopped');
  const s = snap({ ...sessions, mailbox: box, settings: { people, sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.deepEqual(stopped(s), [
    { key: LEAD, kind: 'stopped', text: 'Billing API refactor has done no work for 15 minutes or more.', at: NOW - 20 * MIN, id: `${LEAD}|stopped` },
    { key: 'relay', kind: 'stopped', text: 'The relay has not run for 15 minutes or more, so nothing wakes the coordinator.', at: NOW - 40 * MIN, id: 'relay|stopped' },
  ], 'the working child, the asking planner and the session with an error have their own state');
  assert.equal(node(s, LEAD).watched, true);
  assert.equal(node(s, 'relay').watched, true);
  assert.equal(node(s, HELPER).watched, false);
  assert.equal(node(s, 'you').watched, false);

  const longer = snap({ ...sessions, mailbox: box, settings: { people, alerts: { stoppedMinutes: 30 }, sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.deepEqual(stopped(longer).map((a) => a.key), ['relay'], 'twenty minutes is not yet thirty');
  assert.match(stopped(longer)[0].text, /30 minutes/);

  // The relay writes state.json on every pass, even while paused: a fresh file is not stopped, and an
  // old one is, even when the program is still there (it is stuck).
  const paused = mailbox({ relay: relayState({ running: true, paused: true, lastAt: NOW - MIN }) });
  assert.equal(stopped(snap({ ...sessions, mailbox: paused, settings: { people } })).some((a) => a.key === 'relay'), false, 'a paused relay that still runs is not stopped');
  const stuck = mailbox({ relay: relayState({ running: true, lastAt: NOW - 40 * MIN }) });
  assert.equal(stopped(snap({ ...sessions, mailbox: stuck, settings: { people } })).some((a) => a.key === 'relay'), true, 'a stuck relay is stopped');

  const one = snap({ ...sessions, mailbox: box, settings: { people, alerts: { stoppedMinutes: 1 }, sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.equal(stopped(one)[0].text, 'Billing API refactor has done no work for 1 minute or more.');
});

test('a relay worker run cannot be watched', () => {
  const box = mailbox();
  box.tasks[0].workers = [{ id: 'W1', state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt: NOW - 50 * MIN, worktree: null }];
  const s = snap({ ...cast(), mailbox: box, settings: { people: { 'mailbox:T-1/W1': { watch: true } } } });
  assert.equal(node(s, 'mailbox:T-1/W1').watched, false);
  assert.equal(s.attention.some((a) => a.kind === 'stopped'), false);
});

test('mailbox events light the line from the planner through the relay to the coordinator', () => {
  const s = snap({ ...cast(), mailbox: mailbox(), settings: { sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.equal(node(s, 'relay').parent, PLANNER);
  assert.equal(node(s, LEAD).parent, 'relay');
  const legs = s.edges.filter((e) => e.kind === 'mailbox').map((e) => [e.from, e.to]);
  assert.deepEqual(legs, [[PLANNER, 'relay'], ['relay', LEAD]]);
  const line = s.edges.find((e) => e.kind === 'mailbox' && e.to === LEAD);
  assert.deepEqual(line, {
    from: 'relay',
    to: LEAD,
    kind: 'mailbox',
    lastDown: NOW - 10 * MIN,
    lastUp: NOW - 2 * MIN,
    downLabel: 'T-1: Split the service',
    upLabel: 'T-1: Q1 Which tax year?',
    active: 'up',
  });
  const mail = s.events.filter((e) => e.kind === 'mailbox');
  assert.deepEqual(mail[0], { at: NOW - 2 * MIN, kind: 'mailbox', from: LEAD, to: PLANNER, text: 'T-1: Q1 Which tax year?' });
  assert.equal(mail[1].from, PLANNER);
  assert.deepEqual(s.sources.mailbox, { enabled: true, ok: true, error: null, count: 3 });
  assert.equal(s.tasks.length, 3);
});

test('a set coordinator wins over the one the relay names, and without a planner only the relay leg shows', () => {
  const settings = { sources: { mailbox: { enabled: true, planner: PLANNER, coordinator: OTHER } } };
  const s = snap({ ...cast(), mailbox: mailbox(), settings });
  assert.equal(s.edges.find((e) => e.kind === 'mailbox' && e.from === 'relay').to, OTHER);

  const none = snap({ ...cast(), mailbox: mailbox() });
  assert.deepEqual(none.edges.filter((e) => e.kind === 'mailbox').map((e) => [e.from, e.to]), [['relay', LEAD]]);
  assert.equal(node(none, 'relay').parent, 'you');
  assert.equal(none.events.filter((e) => e.kind === 'mailbox')[0].from, LEAD);
  assert.equal(none.events.filter((e) => e.kind === 'mailbox')[0].to, null);
});

test('counts add up the listed sessions by status', () => {
  const s = snap({ ...cast() });
  assert.deepEqual(s.counts, { working: 2, ready: 2, idle: 0, done: 1, error: 1, needs: 0, total: 6 });
});

test('attention lists real asks, errors and mailbox tasks, newest first', () => {
  const s = snap({ ...cast(), mailbox: mailbox() });
  // A session that only finished a reply ("ready") is not waiting for anyone.
  assert.deepEqual(s.attention.map((a) => [a.key, a.kind]), [
    [OTHER, 'error'],
    ['task:T-1', 'question'],
    ['task:T-2', 'review'],
  ]);
  assert.equal(s.attention[0].text, 'Map tile cache stopped with an error.');
});

test('a session that asks, wants a plan approved, is blocked or wants input needs you', () => {
  const kinds = [['question', 'is asking you a question.'], ['plan', 'wants you to approve a plan.'],
    ['blocked', 'is blocked until you act.'], ['input', 'is asking for your input.']];
  for (const [kind, words] of kinds) {
    const s = snap({ claude: [session(LEAD, { title: 'Main lead', needs: { kind, text: 'Pick a **plan**', at: NOW - 1000 } })] });
    assert.deepEqual(node(s, LEAD).needs, { kind, text: 'Pick a plan', at: NOW - 1000 });
    assert.equal(s.counts.needs, 1);
    assert.deepEqual(s.attention.map((a) => [a.key, a.kind, a.text]), [[LEAD, 'needs', `Main lead ${words}`]]);
  }
  const hidden = snap({ claude: [session(LEAD, { needs: { kind: 'question', text: 'secret', at: NOW } })], settings: { content: 'none' } });
  assert.equal(node(hidden, LEAD).needs.text, null);
  const junk = snap({ claude: [session(LEAD, { needs: { kind: 'nope' } })] });
  assert.equal(node(junk, LEAD).needs, null);
  assert.equal(junk.attention.length, 0);
});

test('events are newest first, include errors and stop at 200', () => {
  const links = [];
  for (let i = 0; i < 50; i++) links.push({ at: NOW - (300 - i) * 1000, dir: i % 2 ? 'up' : 'down', other: HELPER, label: `Step ${i}` });
  const claude = [session(LEAD, { links }), session(HELPER, { parentKey: LEAD, kind: 'agent', startedAt: NOW - HOUR })];
  for (let n = 0; n < 5; n++) {
    const key = `claude:eeeeeeee-0000-4000-8000-00000000000${n}`;
    const child = `${key}/f${n}`;
    const many = [];
    for (let i = 0; i < 50; i++) many.push({ at: NOW - (1000 + i) * 1000, dir: 'down', other: child, label: null });
    claude.push(session(key, { links: many }), session(child, { parentKey: key, kind: 'agent' }));
  }
  claude.push(session(OTHER, { status: 'error', lastAt: NOW - 1, lastText: 'Crashed' }));
  const s = snap({ claude });
  assert.equal(s.events.length, 200);
  assert.deepEqual(s.events[0], { at: NOW - 1, kind: 'error', from: OTHER, to: null, text: 'Crashed' });
  for (let i = 1; i < s.events.length; i++) assert.ok(s.events[i - 1].at >= s.events[i].at);
});

test('content none removes snippets but keeps tool names', () => {
  const claude = [
    session(LEAD, {
      lastText: 'Working on refunds',
      activity: { tool: 'Bash', detail: 'npm test', at: NOW },
      links: [{ at: NOW - 1000, dir: 'down', other: HELPER, label: 'Write tests' }],
    }),
    session(HELPER, { parentKey: LEAD, kind: 'agent' }),
  ];
  const s = snap({ claude, mailbox: mailbox(), settings: { content: 'none', sources: { mailbox: { enabled: true, planner: LEAD } } } });
  assert.equal(node(s, LEAD).lastText, null);
  assert.deepEqual(node(s, LEAD).activity, { tool: 'Bash', detail: null, at: NOW });
  assert.equal(edgeTo(s, HELPER).downLabel, null);
  assert.ok(s.events.every((e) => e.text === null || /^T-\d$/.test(e.text)));
  // Task titles come from the assignment text, so they go too.
  assert.deepEqual(s.tasks.map((task) => task.title), ['T-1', 'T-2', 'T-3']);
  assert.equal(JSON.stringify(s.attention).includes('Split the service'), false);
  assert.equal(JSON.stringify(s).includes('Refund rules'), false);
});

function lastTextOf(lastText) {
  return node(snap({ claude: [session(LEAD, { lastText })] }), LEAD).lastText;
}

test('snippets turn Markdown into plain words', () => {
  const cases = [
    [
      '## Summary\n- **Fixed** the [refund bug](https://example.com/issues/12) in `refund.js`\n- See <https://docs.example.com/guide/refunds>',
      'Summary Fixed the refund bug in refund.js See docs.example.com',
    ],
    ['> __Note:__ tests   pass', 'Note: tests pass'],
    ['* one\n+ two\n  - three\n> - four', 'one two three four'],
    ['### Done\n---\nNext step', 'Done Next step'],
    ['![chart](https://example.com/c.png) is ready', 'chart is ready'],
    ['Read [the **guide**](https://example.com/a_(b)) first', 'Read the guide first'],
    ['See [the guide](https://example.com/gui', 'See the guide'],
    ['Keep `__init__` and ``a ** b`` as typed', 'Keep __init__ and a ** b as typed'],
    ['```js\nconst x = 1;\n```', 'js const x = 1;'],
    ['<http://localhost:8080/health> answered', 'localhost answered'],
  ];
  for (const [input, output] of cases) assert.equal(lastTextOf(input), output, input);
});

test('snippets leave ordinary text alone', () => {
  const cases = [
    'Use a < b and Array<string> here',
    'C# and F# are fine, so is issue #12',
    'It is -5 outside and 3 * 4 = 12',
    'A *single* star stays',
    'Generics like Map<K, V> stay',
    'snake_case and a_b_c stay',
  ];
  for (const input of cases) assert.equal(lastTextOf(input), input);
  assert.equal(lastTextOf('**  **'), null);
  assert.equal(lastTextOf(42), null);
});

test('snippets keep their length limits after Markdown is removed', () => {
  const long = lastTextOf('**word** '.repeat(200));
  assert.equal(long.includes('*'), false);
  assert.ok(Array.from(long).length <= 280 && long.length > 270, String(long.length));
  const huge = lastTextOf(`# Title\n${'x'.repeat(100000)}`);
  assert.equal(huge, `Title ${'x'.repeat(274)}`);
});

test('activity, hand-off, mailbox and attention text are plain words too', () => {
  const claude = [
    session(LEAD, {
      title: '**Main** lead',
      status: 'ready',
      activity: { tool: 'Bash', detail: '> Run `npm test`', at: NOW },
      links: [{ at: NOW - 1000, dir: 'down', other: HELPER, label: '- Write the **refund** tests' }],
    }),
    session(HELPER, { parentKey: LEAD, kind: 'agent' }),
    session(OTHER, { status: 'error', lastText: '## Failed\nSee [the log](https://example.com/log)' }),
  ];
  const box = mailbox();
  box.tasks[0].title = '__Split__ the [service](https://example.com/t1)';
  box.events[0].title = '**Q1** Which `tax` year?';
  const s = snap({ claude, mailbox: box, settings: { sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.deepEqual(node(s, LEAD).activity, { tool: 'Bash', detail: 'Run npm test', at: NOW });
  assert.equal(edgeTo(s, HELPER).downLabel, 'Write the refund tests');
  assert.ok(s.events.some((e) => e.from === LEAD && e.to === HELPER && e.text === 'Write the refund tests'));
  assert.ok(s.events.some((e) => e.kind === 'mailbox' && e.text === 'T-1: Q1 Which tax year?'));
  assert.ok(s.events.some((e) => e.kind === 'error' && e.text === 'Failed See the log'));
  const texts = s.attention.map((a) => a.text);
  assert.ok(texts.includes('Split the service has a question that is holding up work.'), texts.join(' | '));
});

test('odd mailbox tasks are skipped', () => {
  const box = mailbox();
  box.tasks = [null, 'T-9', { id: 7 }, { id: '' }, ...box.tasks];
  const s = snap({ mailbox: box });
  assert.deepEqual(s.tasks.map((task) => task.id), ['T-1', 'T-2', 'T-3']);
  assert.equal(s.sources.mailbox.count, 3);
});

test('sorting is by title, then key, and never by activity', () => {
  const titles = ['Agent 10', 'agent 2', 'Agent 1', 'Same', 'Same'];
  const kids = titles.map((title, i) => session(`${LEAD}/k${i}`, {
    parentKey: LEAD,
    kind: 'agent',
    title,
    lastAt: NOW - i * 1000,
    status: i % 2 ? 'working' : 'idle',
  }));
  const one = snap({ claude: [session(LEAD), ...kids] });
  const two = snap({ claude: [...kids].reverse().concat(session(LEAD)) });
  const order = one.nodes.filter((n) => n.parent === LEAD).map((n) => n.title + ' ' + n.key.slice(-2));
  assert.deepEqual(order, ['Agent 1 k2', 'agent 2 k1', 'Agent 10 k0', 'Same k3', 'Same k4']);
  assert.deepEqual(two, one);

  const busier = kids.map((k) => ({ ...k, status: 'working', lastAt: NOW, activity: { tool: 'Bash', detail: null, at: NOW } }));
  const three = snap({ claude: [session(LEAD), ...busier] });
  assert.deepEqual(three.nodes.map((n) => n.key), one.nodes.map((n) => n.key));
});

test('source info reports what each source said', () => {
  const s = buildSnapshot({
    now: NOW,
    settings: cleanSettings({}),
    claude: { ok: false, error: 'Pleni could not open the Claude folder.', root: '/home/ada/.claude', sessions: [] },
    codex: null,
    mailbox: null,
  });
  assert.deepEqual(s.sources.claude, { enabled: true, ok: false, error: 'Pleni could not open the Claude folder.', count: 0 });
  assert.deepEqual(s.sources.codex, { enabled: false, ok: true, error: null, count: 0 });
  assert.equal(s.sources.mailbox, null);
  assert.equal(s.tasks, null);
  assert.equal(s.version, 1);
  assert.equal(s.now, NOW);
  assert.deepEqual(s.nodes.map((n) => n.key), ['you']);
  assert.deepEqual(s.counts, { working: 0, ready: 0, idle: 0, done: 0, error: 0, needs: 0, total: 0 });
});

test('buildSnapshot copes with missing settings and sources', () => {
  const s = buildSnapshot({ now: NOW });
  assert.equal(s.nodes[0].title, 'You');
  assert.deepEqual(s.edges, []);
  assert.deepEqual(s.events, []);
  assert.deepEqual(s.attention, []);
});

test('a role a source knows sets the rank unless the person chose one', () => {
  const s = snap({ claude: [session(LEAD, { role: 'coordinator' }), session(OTHER, { role: 'boss' })], settings: { titles: 'military' } });
  assert.equal(node(s, LEAD).role, 'coordinator');
  assert.equal(node(s, LEAD).rank, 'Sergeant');
  assert.equal(node(s, OTHER).role, 'lead');
  const chosen = snap({ claude: [session(LEAD, { role: 'coordinator' })], settings: { people: { [LEAD]: { role: 'superintendent' } } } });
  assert.equal(node(chosen, LEAD).role, 'superintendent');
});

// ---- chain of command ----

const COLONEL_OLD = 'codex:dddddddd-0000-4000-8000-000000000001';
const COLONEL = 'codex:dddddddd-0000-4000-8000-000000000002';
const SGT_A = 'codex:dddddddd-0000-4000-8000-000000000003';
const SGT_CLAUDE = 'codex:dddddddd-0000-4000-8000-000000000004';
const CLAUDE_SGT = 'claude:dddddddd-0000-4000-8000-000000000005';
const WORKER = 'codex:dddddddd-0000-4000-8000-000000000006';
const CHAIN = [
  { match: 'Colonel', reportsTo: 'you', role: 'superintendent' },
  { match: 'Sergeant', reportsTo: 'Colonel', role: 'coordinator' },
];

function army(extra = {}) {
  return {
    codex: [
      session(COLONEL_OLD, { title: '***Colonel - Suite', lastAt: NOW - 5 * HOUR }),
      session(COLONEL, { title: '***Colonel - Suite', lastAt: NOW - MIN }),
      session(SGT_A, { title: '**Sergeant Lark' }),
      session(SGT_CLAUDE, { title: '**Sergeant Claude', parentKey: COLONEL, kind: 'agent' }),
      session(WORKER, { title: 'Fix the updater', parentKey: SGT_A, kind: 'agent' }),
    ],
    claude: [session(CLAUDE_SGT, { title: null, entrypoint: 'sdk-cli' })],
    ...extra,
  };
}

test('chain rules put sessions under the newest boss whose name matches, with the rule rank', () => {
  const s = snap({ ...army(), settings: { titles: 'military', groupBy: 'none', chain: CHAIN } });
  assert.equal(node(s, COLONEL).parent, 'you');
  assert.equal(node(s, COLONEL_OLD).parent, 'you');
  assert.equal(node(s, SGT_A).parent, COLONEL, 'the newest Colonel, not the replaced one');
  assert.equal(node(s, SGT_CLAUDE).parent, COLONEL);
  assert.equal(node(s, WORKER).parent, SGT_A, 'no rule: the source parent stays');
  assert.equal(node(s, COLONEL).rank, 'Colonel');
  assert.equal(node(s, SGT_A).rank, 'Sergeant');
  assert.equal(node(s, SGT_CLAUDE).rank, 'Sergeant');
  assert.equal(edgeTo(s, SGT_A).from, COLONEL);
});

test('the mailbox runs planner -> relay -> coordinator, the planner found by name, one line each', () => {
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  assert.equal(node(s, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(s, 'relay').status, 'working');
  assert.equal(node(s, CLAUDE_SGT).parent, 'relay');
  assert.equal(s.edges.filter((e) => e.to === 'relay').length, 1);
  const lines = s.edges.filter((e) => e.to === CLAUDE_SGT);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, 'mailbox');
  assert.equal(lines[0].lastUp, NOW - 2 * MIN);
  assert.equal(lines[0].active, 'up');
});

test('a coordinator in Codex sits under the relay by its codex: key, one line into the relay', () => {
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: SGT_A } });
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  assert.equal(node(s, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(s, SGT_A).parent, 'relay', 'the mailbox wins over the Sergeant chain rule');
  assert.equal(s.edges.filter((e) => e.to === 'relay').length, 1);
  const lines = s.edges.filter((e) => e.to === SGT_A);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, 'mailbox');
});

test('a rule whose boss is missing, or that would make a loop, does no harm', () => {
  const lonely = snap({ ...army(), settings: { groupBy: 'none', chain: [{ match: 'Sergeant', reportsTo: 'Nobody here', role: null }] } });
  assert.equal(node(lonely, SGT_A).parent, 'you');
  assert.equal(node(lonely, SGT_CLAUDE).parent, COLONEL, 'keeps its source parent');
  const loop = snap({ ...army(), settings: { groupBy: 'none', chain: [{ match: 'Colonel', reportsTo: 'Sergeant Lark' }, { match: 'Sergeant Lark', reportsTo: 'Colonel' }] } });
  const keys = loop.nodes.map((n) => n.key);
  for (const k of [COLONEL, SGT_A]) assert.ok(keys.includes(k));
  // Every node still reaches the person.
  for (const n of loop.nodes) {
    let at = n;
    for (let i = 0; at && at.key !== 'you' && i < 20; i++) at = node(loop, at.parent);
    assert.equal(at?.key, 'you', n.key);
  }
});

test('a choice by the person beats rules and the mailbox, and a missing boss falls back', () => {
  const people = { [SGT_A]: { reportsTo: 'you' }, [WORKER]: { reportsTo: COLONEL } };
  const s = snap({ ...army(), settings: { groupBy: 'none', chain: CHAIN, people } });
  assert.equal(node(s, SGT_A).parent, 'you');
  assert.equal(node(s, SGT_A).placement, 'manual');
  assert.equal(node(s, WORKER).parent, COLONEL);
  assert.equal(node(s, SGT_CLAUDE).placement, 'rule');
  assert.equal(node(s, COLONEL_OLD).placement, 'rule');
  const gone = snap({ ...army(), settings: { groupBy: 'none', chain: CHAIN, people: { [SGT_A]: { reportsTo: 'codex:eeeeeeee-0000-4000-8000-000000000009' } } } });
  assert.equal(node(gone, SGT_A).parent, COLONEL, 'an unknown boss leaves the rule in charge');
  assert.equal(node(gone, SGT_A).placement, 'rule');
});

test('relay workers hang under the coordinator and light their line when they start and finish', () => {
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  box.tasks[0].workers = [
    { id: 'W1', state: 'finished', model: 'claude-opus-5-5', startedAt: NOW - 20 * MIN, finishedAt: NOW - MIN, worktree: '/home/ada/work/T-1/billing' },
    { id: 'W2', state: 'running', model: 'claude-sonnet-5-5', startedAt: NOW - 30000, finishedAt: null, worktree: null },
    { id: 'bad', state: 'running' },
  ];
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  const w1 = node(s, 'mailbox:T-1/W1');
  const w2 = node(s, 'mailbox:T-1/W2');
  assert.equal(w1.parent, CLAUDE_SGT);
  assert.equal(w1.status, 'done');
  assert.equal(w1.title, 'W1 · T-1: Split the service');
  assert.equal(w1.project, 'billing');
  assert.equal(w2.status, 'working');
  assert.equal(s.nodes.some((n) => n.key === 'mailbox:T-1/bad'), false);
  const line = edgeTo(s, 'mailbox:T-1/W2');
  assert.equal(line.from, CLAUDE_SGT);
  assert.equal(line.active, 'down');
  assert.equal(edgeTo(s, 'mailbox:T-1/W1').active, 'up');
  assert.ok(s.events.some((e) => e.kind === 'spawn' && e.to === 'mailbox:T-1/W2'));
  assert.ok(s.events.some((e) => e.kind === 'report' && e.from === 'mailbox:T-1/W1'));
  assert.ok(s.counts.total >= 2);
});

test('a relay worker with a saved session shows as that session, under the coordinator', () => {
  const OWN = 'claude:dddddddd-0000-4000-8000-0000000000aa';
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  box.tasks[0].workers = [
    { id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null, tool: null, sessionId: OWN.slice('claude:'.length) },
    { id: 'W2', state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt: NOW - 30 * MIN, worktree: null, sessionId: 'dddddddd-0000-4000-8000-0000000000bb' },
  ];
  const claude = [
    session(CLAUDE_SGT, { title: null, entrypoint: 'sdk-cli' }),
    session(OWN, { title: 'You are Claude worker W1 (implementation).', entrypoint: 'sdk-cli', status: 'working' }),
  ];
  const s = snap({ ...army({ claude }), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  const own = node(s, OWN);
  assert.equal(own.parent, CLAUDE_SGT);
  assert.equal(own.title, 'W1 · T-1: Split the service');
  assert.equal(own.status, 'working');
  assert.equal(own.role, 'worker', 'a run note with no tool (null) still finds its Claude Code session, as a worker');
  assert.equal(s.nodes.some((n) => n.key === 'mailbox:T-1/W1'), false, 'no second tile for the same worker');
  assert.equal(edgeTo(s, OWN).active, 'down');
  assert.equal(node(s, 'mailbox:T-1/W2').parent, CLAUDE_SGT, 'a session Pleni cannot see keeps the run-note tile');
  assert.equal(node(s, 'mailbox:T-1/W2').platform, 'claude', 'a run note with no tool key counts as Claude Code');
});

test('a relay worker in another AI tool shows as that tool\'s session, or with that tool\'s mark', () => {
  const ID = 'dddddddd-0000-4000-8000-0000000000c1';
  const CODEX_OWN = `codex:${ID}`;
  const GEMINI_OWN = 'gemini:dddddddd-0000-4000-8000-0000000000c3';
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  const run = (id, tool, sessionId, finishedAt = NOW - 10 * MIN) => ({ id, state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt, worktree: null, tool, sessionId });
  const ARCHIVED = 'codex:dddddddd-0000-4000-8000-0000000000c4';
  box.tasks[0].workers = [
    run('W1', 'codex', ID, null),
    run('W2', 'gemini', 'dddddddd-0000-4000-8000-0000000000c2'),
    run('W3', 'gemini', GEMINI_OWN.slice('gemini:'.length)),
    run('W4', 'claude', ID),
    run('W5', 'robot', ID),
    run('W6', 'codex', ARCHIVED.slice('codex:'.length)),
  ];
  Object.assign(box.tasks[0].workers[0], { state: 'running', startedAt: NOW - MIN });
  const codex = [
    ...army().codex,
    session(CODEX_OWN, { title: 'You are Codex worker W1 (implementation).', entrypoint: 'exec', status: 'working' }),
    session(ARCHIVED, { title: 'You are Codex worker W6 (implementation).', entrypoint: 'exec', status: 'done', archived: true }),
  ];
  const gemini = [session(GEMINI_OWN, { title: 'You are Gemini worker W3 (review).', status: 'idle' })];
  const s = snap({ ...army(), codex, gemini, mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  const own = node(s, CODEX_OWN);
  assert.equal(own.parent, CLAUDE_SGT);
  assert.equal(own.platform, 'codex');
  assert.equal(own.title, 'W1 · T-1: Split the service');
  assert.equal(own.role, 'worker', 'a worker shown as its own session keeps the worker rank');
  assert.equal(own.rank, 'Agent');
  assert.equal(node(s, GEMINI_OWN).role, 'worker');
  assert.equal(edgeTo(s, CODEX_OWN).active, 'down');
  assert.equal(s.nodes.some((n) => n.key === 'mailbox:T-1/W1'), false, 'no second tile for the same worker');
  assert.equal(node(s, GEMINI_OWN).parent, CLAUDE_SGT, 'a Gemini worker that Pleni can see is its own session');
  assert.equal(node(s, GEMINI_OWN).title, 'W3 · T-1: Split the service');
  const w2 = node(s, 'mailbox:T-1/W2');
  assert.equal(w2.platform, 'gemini', 'a Gemini worker that Pleni cannot see keeps its tool on the run-note tile');
  assert.equal(w2.parent, CLAUDE_SGT);
  assert.equal(node(s, 'mailbox:T-1/W4').platform, 'claude', 'a Claude worker never takes the Codex thread with the same id');
  assert.equal(node(s, 'mailbox:T-1/W5').platform, 'relay', 'a tool that Pleni does not read gets the mailbox mark');
  assert.equal(node(s, 'mailbox:T-1/W5').parent, CLAUDE_SGT);
  const w6 = node(s, 'mailbox:T-1/W6');
  assert.equal(w6 && w6.platform, 'codex', 'a worker whose session was archived keeps its run-note tile');
  assert.equal(w6.parent, CLAUDE_SGT);
  assert.equal(node(s, ARCHIVED), undefined);
});

test('a relay worker in Antigravity CLI shows as its conversation, or keeps a run-note tile with that tool\'s mark', () => {
  const OWN = 'antigravity:eeeeeeee-0000-4000-8000-0000000000d1';
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  const run = (id, sessionId, extra = {}) => ({ id, state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt: NOW - 10 * MIN, worktree: null, tool: 'antigravity', sessionId, ...extra });
  box.tasks[0].workers = [
    run('W1', OWN.slice('antigravity:'.length), { state: 'running', startedAt: NOW - MIN, finishedAt: null }),
    run('W2', 'eeeeeeee-0000-4000-8000-0000000000d2'),
  ];
  const antigravity = [session(OWN, { title: 'You are Antigravity worker W1 (implementation).', model: null, status: 'working' })];
  const s = snap({ ...army(), antigravity, mailbox: box, settings: { groupBy: 'none', chain: CHAIN, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  const own = node(s, OWN);
  assert.equal(own.parent, CLAUDE_SGT, 'an Antigravity CLI worker that Pleni can see is its own conversation, under the coordinator');
  assert.equal(own.platform, 'antigravity');
  assert.equal(own.role, 'worker');
  assert.equal(own.title, 'W1 · T-1: Split the service');
  assert.equal(edgeTo(s, OWN).active, 'down');
  assert.equal(s.nodes.some((n) => n.key === 'mailbox:T-1/W1'), false, 'no second tile for the same worker');
  const w2 = node(s, 'mailbox:T-1/W2');
  assert.equal(w2.platform, 'antigravity', 'an Antigravity CLI worker that Pleni cannot see keeps its tool on the run-note tile');
  assert.equal(w2.parent, CLAUDE_SGT);
});

test('a report from a session moved under a boss lights that line upward', () => {
  const codex = army().codex.map((x) => (x.key === SGT_A ? { ...x, links: [{ at: NOW - 30000, dir: 'down', other: COLONEL, label: 'Done with the update' }] } : x));
  const s = snap({ codex, claude: [], settings: { groupBy: 'none', chain: CHAIN } });
  const line = edgeTo(s, SGT_A);
  assert.equal(line.from, COLONEL);
  assert.equal(line.active, 'up');
  assert.ok(s.events.some((e) => e.kind === 'report' && e.from === SGT_A && e.to === COLONEL));
});

test('coordinators stay listed when quiet, and rules leave helpers under the session that started them', () => {
  const old = NOW - 3 * 24 * HOUR;
  const codex = army().codex.map((x) => (x.key === COLONEL ? { ...x, lastAt: old, startedAt: old, role: 'coordinator' }
    : x.key === COLONEL_OLD ? { ...x, lastAt: old - HOUR, startedAt: old - HOUR } : x));
  const helper = session(`${CLAUDE_SGT}/a1b2c3d4e5f60009`, { title: 'Code review helper', parentKey: CLAUDE_SGT, kind: 'agent', spawned: true });
  const s = snap({ codex, claude: [session(CLAUDE_SGT, { title: 'Claude Code lead' }), helper], settings: { groupBy: 'none', chain: [...CHAIN, { match: 'Code', reportsTo: 'Sergeant Claude', role: null }] } });
  assert.ok(node(s, COLONEL), 'the quiet Colonel is still on the map');
  assert.equal(node(s, COLONEL_OLD), undefined, 'a replaced, quiet Colonel thread drops off');
  assert.equal(node(s, SGT_A).parent, COLONEL);
  assert.equal(node(s, helper.key).parent, CLAUDE_SGT, 'the rule does not pull a helper out');
  assert.equal(node(s, CLAUDE_SGT).parent, SGT_CLAUDE, 'the rule still sorts the session');
  const quietOther = snap({ codex: [session(SGT_A, { title: 'Plain thread', lastAt: old, startedAt: old })], settings: { groupBy: 'none' } });
  assert.equal(quietOther.nodes.some((n) => n.key === SGT_A), false, 'an ordinary quiet thread still drops off');
});

test('a quiet coordinator stays only when a rule names it or something listed works for it', () => {
  const old = NOW - 3 * 24 * HOUR;
  const QUIET_A = 'codex:dddddddd-0000-4000-8000-0000000000a1';
  const QUIET_B = 'codex:dddddddd-0000-4000-8000-0000000000b1';
  const WORKS = 'codex:dddddddd-0000-4000-8000-0000000000b2';
  const codex = [
    session(QUIET_A, { title: 'Project Coordinator - Paperclip', role: 'coordinator', lastAt: old, startedAt: old }),
    session(QUIET_B, { title: 'Project Coordinator - Waypoint', role: 'coordinator', lastAt: old, startedAt: old }),
    session(WORKS, { title: 'Fix the map', parentKey: QUIET_B, kind: 'agent' }),
  ];
  const s = snap({ codex, settings: { groupBy: 'none' } });
  assert.equal(node(s, QUIET_A), undefined);
  assert.equal(node(s, WORKS).parent, QUIET_B);
  const named = snap({ codex, settings: { groupBy: 'none', chain: [{ match: 'Paperclip', reportsTo: 'you', role: null }] } });
  assert.ok(node(named, QUIET_A));
});

test('a rule does not pull the relay coordinator or its workers off the relay', () => {
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  box.tasks[0].workers = [{ id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null }];
  const people = { [CLAUDE_SGT]: { label: 'Sergeant Claude Code' }, relay: { label: 'Pleni relay' } };
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', titles: 'military', chain: CHAIN, people, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  assert.equal(node(s, CLAUDE_SGT).parent, 'relay');
  assert.equal(node(s, CLAUDE_SGT).rank, 'Sergeant', 'the rule still gives its rank');
  assert.equal(node(s, 'relay').title, 'Pleni relay');
  assert.equal(node(s, 'mailbox:T-1/W1').parent, CLAUDE_SGT);
  // The person can still move it.
  const moved = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, people: { [CLAUDE_SGT]: { reportsTo: COLONEL } }, sources: { mailbox: { enabled: true, planner: 'Sergeant Claude' } } } });
  assert.equal(node(moved, CLAUDE_SGT).parent, COLONEL);
});

test('a coordinator put right under its planner stays below the relay, which sits between them', () => {
  const box = mailbox({ relay: { running: true, paused: false, halted: false, coordinatorKey: CLAUDE_SGT } });
  box.tasks[0].workers = [{ id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null }];
  const mailboxOn = { enabled: true, planner: 'Sergeant Claude' };
  // Sergeant Claude Code was moved under **Sergeant Claude before the relay had a tile of its own.
  const people = { [CLAUDE_SGT]: { label: 'Sergeant Claude Code', reportsTo: SGT_CLAUDE }, relay: { label: 'Pleni relay' } };
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: CHAIN, people, sources: { mailbox: mailboxOn } } });
  assert.equal(node(s, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(s, CLAUDE_SGT).parent, 'relay', 'planner -> relay -> coordinator');
  assert.equal(node(s, CLAUDE_SGT).placement, 'manual', 'it is still the person\'s choice');
  assert.equal(node(s, 'mailbox:T-1/W1').parent, CLAUDE_SGT, 'the worker stays under the coordinator');
  assert.deepEqual(s.edges.filter((e) => e.kind === 'mailbox').map((e) => [e.from, e.to]), [[SGT_CLAUDE, 'relay'], ['relay', CLAUDE_SGT]]);
  // A relay placed by a rule instead of the planner setting works the same way.
  const ruled = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', chain: [...CHAIN, { match: 'Pleni relay', reportsTo: 'Sergeant Claude', role: null }], people, sources: { mailbox: { enabled: true } } } });
  assert.equal(node(ruled, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(ruled, CLAUDE_SGT).parent, 'relay');
  // Under the person, with no planner, the choice is kept: there is no boss for the relay to stand in front of.
  const home = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', people: { [CLAUDE_SGT]: { reportsTo: 'you' } }, sources: { mailbox: { enabled: true } } } });
  assert.equal(node(home, 'relay').parent, 'you');
  assert.equal(node(home, CLAUDE_SGT).parent, 'you');
});

test('a whole-name match wins over a longer name that contains it', () => {
  const s = snap({ ...army(), claude: [session(CLAUDE_SGT, { title: 'Sergeant Claude Code', lastAt: NOW })], settings: { groupBy: 'none', chain: [{ match: 'Fix the updater', reportsTo: 'Sergeant Claude', role: null }] } });
  assert.equal(node(s, WORKER).parent, SGT_CLAUDE, '"Sergeant Claude" means "**Sergeant Claude", not "Sergeant Claude Code"');
});

test('attention items carry an id, and dismissed ones stay hidden until a newer one', () => {
  const box = mailbox();
  const base = { claude: [session(LEAD, { title: 'Main lead', needs: { kind: 'question', text: null, at: NOW - 1000 } })], mailbox: box };
  const s = snap(base);
  assert.deepEqual(s.attention.map((a) => a.id).sort(), [`${LEAD}|needs`, 'task:T-1|question', 'task:T-2|review']);
  assert.ok(s.attention.every((a) => Number.isFinite(a.at)));
  const dismissed = new Map([[`${LEAD}|needs`, NOW - 1000], ['task:T-1|question', NOW]]);
  const d = buildSnapshot({ now: NOW, settings: cleanSettings({ groupBy: 'project' }), claude: { ok: true, sessions: base.claude }, codex: null, mailbox: box, dismissed });
  assert.deepEqual(d.attention.map((a) => a.id), ['task:T-2|review']);
  assert.equal(d.nodes.find((n) => n.key === LEAD).needs, null);
  assert.equal(d.counts.needs, 0);
  const newer = buildSnapshot({ now: NOW, settings: cleanSettings({}), claude: { ok: true, sessions: [session(LEAD, { needs: { kind: 'question', text: null, at: NOW - 10 } })] }, dismissed: { [`${LEAD}|needs`]: NOW - 1000 } });
  assert.equal(newer.attention.length, 1, 'a newer ask comes back');
});

test('a model picked by its exact name beats the words', () => {
  const tiers = { senior: ['opus', 'fable', 'astra', 'gpt-6.1-sol'], junior: ['sonnet', 'haiku', 'sol', 'luna', 'gpt-6-astra'] };
  assert.equal(modelTier('gpt-6.1-sol', tiers), 'senior');
  assert.equal(modelTier('GPT-6.1-Sol', tiers), 'senior');
  assert.equal(modelTier('gpt-6-sol', tiers), 'junior');
  assert.equal(modelTier('gpt-6-astra', tiers), 'junior', 'an exact junior pick beats the senior word astra');
  assert.equal(modelTier('claude-opus-5-5', tiers), 'senior');
  const s = snap({ codex: [session(PLANNER, { title: 'Sergeant', model: 'gpt-6.1-sol' }), session(CHILD, { parentKey: PLANNER, kind: 'agent', model: 'gpt-6.1-sol' })], settings: { titles: 'military', modelTiers: tiers } });
  assert.equal(node(s, CHILD).rank, 'Specialist');
});

test('the snapshot says which window buttons the page may offer', () => {
  const build = (actions) => buildSnapshot({ now: NOW, settings: cleanSettings({}), actions }).actions;
  const off = { openTerminal: false, rollover: false, newAgent: false, teleport: false, send: false, answers: false, dispatchTask: false };
  assert.deepEqual(build(undefined), off);
  assert.deepEqual(build({ openTerminal: true }), { ...off, openTerminal: true });
  assert.deepEqual(build({ rollover: true }), { ...off, rollover: true });
  assert.deepEqual(build({ newAgent: true }), { ...off, newAgent: true });
  assert.deepEqual(build({ teleport: true }), { ...off, teleport: true });
  assert.deepEqual(build({ send: true }), { ...off, send: true });
  assert.deepEqual(build({ answers: true }), { ...off, answers: true });
  assert.deepEqual(build({ dispatchTask: true }), { ...off, dispatchTask: true });
  assert.deepEqual(build({ openTerminal: 'yes', rollover: 1, newAgent: {}, teleport: 'on', send: 'yes', dispatchTask: 'yes' }), off);
});

test('hiddenSessions names the recent sessions the person hid, which are not on the map', () => {
  const shown = 'claude:dddddddd-0000-4000-8000-000000000101';
  const hid = 'claude:dddddddd-0000-4000-8000-000000000102';
  const old = 'claude:dddddddd-0000-4000-8000-000000000103';
  const archived = 'codex:dddddddd-0000-4000-8000-000000000104';
  const labelled = 'codex:dddddddd-0000-4000-8000-000000000105';
  const claude = [
    session(shown, { title: 'Still here' }),
    session(hid, { title: 'Test run' }),
    session(old, { title: 'Long gone', startedAt: NOW - 50 * HOUR, lastAt: NOW - 49 * HOUR }),
  ];
  const codex = [session(archived, { title: 'Archived', archived: true }), session(labelled, { title: 'Planner' })];
  const people = { [hid]: { role: 'hidden' }, [old]: { role: 'hidden' }, [archived]: { role: 'hidden' }, [labelled]: { role: 'hidden', label: 'Old planner' } };
  const s = snap({ claude, codex, settings: { people } });
  assert.deepEqual(s.hiddenSessions, [
    { key: labelled, title: 'Old planner', platform: 'codex', kind: 'session' },
    { key: hid, title: 'Test run', platform: 'claude', kind: 'session' },
  ]);
  assert.equal(node(s, hid), undefined);
  assert.ok(node(s, shown));
  assert.deepEqual(snap({ claude }).hiddenSessions, []);
});

test('rollSoon gives plain reasons when a main session passes a limit, and memory gives the numbers', () => {
  const day = 24 * HOUR;
  const full = 'claude:dddddddd-0000-4000-8000-000000000201';
  const fresh = 'claude:dddddddd-0000-4000-8000-000000000202';
  const thread = 'codex:dddddddd-0000-4000-8000-000000000203';
  const claude = [
    session(full, { startedAt: NOW - 9 * day, context: { used: 680000, size: 780000, squeezes: 3, squeezesAtLeast: false, squeezedAt: NOW - HOUR } }),
    session(fresh, { context: { used: 40000, size: null, squeezes: 0, squeezesAtLeast: false, squeezedAt: null } }),
    session(`${full}/a1b2c3d4e5f60001`, { parentKey: full, kind: 'agent', context: { used: 1, size: 2, squeezes: 9 } }),
  ];
  const codex = [session(thread, { context: { used: 200000, size: 272000, squeezes: 2, squeezesAtLeast: true, squeezedAt: null } })];
  const s = snap({ claude, codex });
  assert.deepEqual(node(s, full).rollSoon, ['Memory 87% full', 'Squeezed 3 times', '9 days old']);
  assert.deepEqual(node(s, full).memory, { used: 680000, size: 780000, percent: 87, squeezes: 3, squeezesAtLeast: false, squeezedAt: NOW - HOUR });
  assert.equal(node(s, fresh).rollSoon, null);
  assert.equal(node(s, fresh).memory.percent, null, 'no size known yet');
  assert.equal(node(s, `${full}/a1b2c3d4e5f60001`).memory, null, 'helpers are not rolled over');
  assert.deepEqual(node(s, thread).rollSoon, ['Memory 74% full', 'Squeezed twice or more']);
  // Each limit can be changed or turned off with 0.
  const off = snap({ claude, codex, settings: { rollSoon: { memoryPercent: 0, squeezes: 4, days: 10 } } });
  assert.equal(node(off, full).rollSoon, null);
  assert.equal(node(off, thread).rollSoon, null);
  assert.equal(node(snap({ claude: [session(fresh)] }), fresh).memory, null, 'a source without numbers');
});

// ---- agent mail ----

const BOSS = 'codex:eeeeeeee-0000-4000-8000-000000000001';
const SERGEANT = 'codex:eeeeeeee-0000-4000-8000-000000000002';
const SERGEANT_TWO = 'codex:eeeeeeee-0000-4000-8000-000000000003';

function mailTeam() {
  return [
    session(BOSS, { title: 'Colonel', model: 'gpt-5.5' }),
    session(SERGEANT, { title: 'Sergeant Ada', model: 'gpt-5.5' }),
    session(SERGEANT_TWO, { title: '**Sergeant Bo**', model: 'gpt-5.5' }),
  ];
}

// A mailbox with agent mail, as the mailbox source reports it.
function mailState(mail = {}) {
  return { ok: true, error: null, root: '/home/ada/mailbox', name: 'mailbox', tasks: [], events: [], notes: [], relay: null, mail: { owner: 'Ada', agents: [], messages: [], ...mail } };
}

function agent(key, name, extra = {}) {
  return { key, name, unread: 0, since: null, wakes: false, threadId: null, ...extra };
}

test('agent mail: each tile shows what waits for it and whether the relay wakes it', () => {
  const box = mailState({
    agents: [
      agent('sergeant-ada', 'Sergeant Ada', { unread: 2, since: NOW - 5 * MIN, wakes: true, threadId: SERGEANT.slice(6) }),
      agent('colonel', 'Colonel'),
      agent('sergeant-bo', 'Sergeant Bo', { unread: 1, since: NOW - MIN }),
      agent('sergeant', 'Sergeant', { unread: 4, since: NOW - MIN }),
      agent('ada', 'Ada', { unread: 1, since: NOW - 2 * MIN }),
    ],
  });
  const s = snap({ codex: mailTeam(), mailbox: box });
  assert.deepEqual(node(s, SERGEANT).mail, { name: 'Sergeant Ada', unread: 2, since: NOW - 5 * MIN, wakes: true, toYou: 0 });
  assert.deepEqual(node(s, BOSS).mail, { name: 'Colonel', unread: 0, since: null, wakes: false, toYou: 0 });
  assert.deepEqual(node(s, SERGEANT_TWO).mail, { name: 'Sergeant Bo', unread: 1, since: NOW - MIN, wakes: false, toYou: 0 }, 'the marks around a name do not count');
  assert.deepEqual(node(s, 'you').mail, { name: 'Ada', unread: 1, since: NOW - 2 * MIN, wakes: false, toYou: 0 }, "the relay's owner_name is the person");
  assert.equal(node(s, 'project:alpha').mail, null);
  assert.ok(s.nodes.every((n) => n.mail === null || n.mail.unread !== 4), 'a name must match a whole title');

  const named = snap({ codex: mailTeam(), mailbox: mailState({ owner: null, agents: [agent('owner', 'Owner', { unread: 1 }), agent('commander-ada', 'Commander Ada', { unread: 2 })] }), settings: { displayName: 'Commander Ada' } });
  assert.equal(node(named, 'you').mail.unread, 3, "'Owner' and the name in Settings are the person too");
  assert.equal(snap({ codex: mailTeam() }).nodes.every((n) => n.mail === null), true, 'no mailbox, no mail');
});

test('agent mail: the thread the relay wakes beats the newest tile with that name', () => {
  const OLD_ONE = 'codex:eeeeeeee-0000-4000-8000-000000000009';
  const codex = [...mailTeam(), session(OLD_ONE, { title: 'Sergeant Ada', lastAt: NOW - 20 * MIN })];
  const byName = snap({ codex, mailbox: mailState({ agents: [agent('sergeant-ada', 'Sergeant Ada', { unread: 1 })] }) });
  assert.equal(node(byName, SERGEANT).mail.unread, 1, 'the newest tile with the name');
  assert.equal(node(byName, OLD_ONE).mail, null);
  const byThread = snap({ codex, mailbox: mailState({ agents: [agent('sergeant-ada', 'Sergeant Ada', { unread: 1, wakes: true, threadId: OLD_ONE.slice(6) })] }) });
  assert.equal(node(byThread, OLD_ONE).mail.unread, 1);
  assert.equal(node(byThread, SERGEANT).mail, null);
});

const CLAUDE_AGENT = 'claude:ffffffff-0000-4000-8000-000000000001';
const GEMINI_AGENT = 'gemini:ffffffff-0000-4000-8000-000000000002';
const AGY_AGENT = 'antigravity:ffffffff-0000-4000-8000-000000000003';

test('agent mail: an agent in any AI tool finds its tile by the session the relay wakes', () => {
  const sessions = {
    claude: [
      session(CLAUDE_AGENT, { title: 'Mail desk helper', lastAt: NOW - 20 * MIN }),
      session('claude:ffffffff-0000-4000-8000-0000000000aa', { title: 'Mail desk', lastAt: NOW - MIN }),
    ],
    gemini: [session(GEMINI_AGENT, { title: 'Night shift', platform: 'gemini', lastAt: NOW - 20 * MIN })],
    antigravity: [session(AGY_AGENT, { title: 'Far desk', platform: 'antigravity', lastAt: NOW - 20 * MIN })],
    codex: mailTeam(),
  };
  const snapWith = (agents) => snap({ ...sessions, mailbox: mailState({ agents }) });
  const box = [
    agent('mail-desk', 'Mail desk', { unread: 1, since: NOW - MIN, wakes: true, tool: 'claude', sessionKey: CLAUDE_AGENT }),
    agent('night-shift', 'Night shift owl', { unread: 2, since: NOW - 2 * MIN, wakes: true, tool: 'gemini', sessionKey: GEMINI_AGENT }),
    agent('far-desk', 'Far desk', { unread: 3, since: NOW - 3 * MIN, wakes: true, tool: 'antigravity', sessionKey: null }),
  ];
  const s = snapWith(box);
  assert.deepEqual(node(s, CLAUDE_AGENT).mail, { name: 'Mail desk', unread: 1, since: NOW - MIN, wakes: true, toYou: 0 }, 'the session it wakes, not the newer tile with the same name');
  assert.equal(node(s, 'claude:ffffffff-0000-4000-8000-0000000000aa').mail, null);
  assert.deepEqual(node(s, GEMINI_AGENT).mail, { name: 'Night shift owl', unread: 2, since: NOW - 2 * MIN, wakes: true, toYou: 0 }, 'a Gemini CLI session, whatever the agent is called');
  // A tool Pleni does not know is never an agent's session: with a made-up key, a thread or an Antigravity tile.
  assert.equal(node(s, AGY_AGENT).mail.unread, 3, 'with no session key, only the tile with the same name is found, as always');
  for (const odd of [{ sessionKey: AGY_AGENT, tool: 'antigravity' }, { sessionKey: AGY_AGENT.replace('antigravity', 'grok'), tool: 'grok' }, { sessionKey: 'mailbox:T-1/W1', tool: 'x' }, { sessionKey: null, tool: 'grok', threadId: SERGEANT.slice(6) }]) {
    const t = snapWith([agent('zed-desk', 'Zed', { unread: 1, wakes: true, ...odd })]);
    assert.ok(t.nodes.every((n) => n.mail === null), JSON.stringify(odd));
  }
  // A session that is not on the map falls back to the name, as a missing Codex thread always did.
  const away = snapWith([agent('mail-desk', 'Mail desk', { unread: 1, wakes: true, tool: 'claude', sessionKey: 'claude:ffffffff-0000-4000-8000-0000000000ee' })]);
  assert.equal(node(away, 'claude:ffffffff-0000-4000-8000-0000000000aa').mail.unread, 1);
  // A mailbox from before tools came has neither field: the Codex thread, then the name, as before.
  const old = snapWith([agent('sergeant-ada', 'Sergeant Ada', { unread: 1, wakes: true, threadId: SERGEANT.slice(6) }), agent('colonel', 'Colonel')]);
  assert.equal(node(old, SERGEANT).mail.unread, 1);
  assert.equal(node(old, BOSS).mail.name, 'Colonel');
  // The planner's mail name: a Codex agent entry with its thread.
  const planner = snapWith([agent('orchestrator', 'Orchestrator', { unread: 1, wakes: true, threadId: SERGEANT_TWO.slice(6), tool: 'codex', sessionKey: SERGEANT_TWO })]);
  assert.equal(node(planner, SERGEANT_TWO).mail.unread, 1);
});

test('agent mail: a message from another mailbox finds its sender among that mailbox\'s agents', () => {
  const HQ_BOT = 'claude:ffffffff-0000-4000-8000-0000000000b1';
  const NOTES_BOT = 'gemini:ffffffff-0000-4000-8000-0000000000b2';
  const HQ_SAME_NAME = 'codex:ffffffff-0000-4000-8000-0000000000b3';
  const ORCH = 'codex:ffffffff-0000-4000-8000-0000000000b4';
  const sessions = {
    claude: [session(HQ_BOT, { title: 'Desk bot' })],
    gemini: [session(NOTES_BOT, { title: 'Notes bot', platform: 'gemini' })],
    codex: [session(HQ_SAME_NAME, { title: 'Helper', lastAt: NOW - 30 * MIN }), session(ORCH, { title: 'Orchestrator' })],
  };
  const notes = mailbox({
    relay: relayState({ coordinatorKey: null }),
    mail: {
      owner: 'Ada',
      agents: [agent('helper', 'Notes bot', { wakes: true, tool: 'gemini', sessionKey: NOTES_BOT })],
      messages: [],
    },
  });
  const hqMail = {
    owner: 'Ada',
    agents: [
      agent('orchestrator', 'Orchestrator', { unread: 2, since: NOW - 3 * MIN, wakes: true, tool: 'codex', sessionKey: ORCH, threadId: ORCH.slice(6) }),
      agent('helper', 'Helper', { wakes: true, tool: 'claude', sessionKey: HQ_BOT }),
    ],
    messages: [
      { to: 'orchestrator', from: 'helper', fromName: 'Notes bot', fromBox: 'notes', at: NOW - 2 * MIN, unread: true, text: 'From the notes box.' },
      { to: 'orchestrator', from: 'helper', fromName: 'Helper', at: NOW - 3 * MIN, unread: true, text: 'From HQ.' },
      { to: 'orchestrator', from: 'helper', fromName: 'Helper', fromBox: 'hq', at: NOW - 4 * MIN, unread: true, text: 'A line that names its own box.' },
      { to: 'orchestrator', from: 'helper', fromName: 'Helper', fromBox: 'ghost', at: NOW - 5 * MIN, unread: true, text: 'A box that is not in HQ.' },
    ],
  };
  const hq = { ...mailbox({ relay: relayState({ coordinatorKey: null, plannerKey: ORCH }), mail: hqMail }), hq: { projects: [{ id: 'notes', name: 'Notes', mailbox: notes }], skipped: [] } };
  const s = snap({ ...sessions, mailbox: hq, settings: { sources: { mailbox: { enabled: true } } } });
  const mail = s.events.filter((e) => e.kind === 'mail').map((e) => [e.text, e.from, e.to]);
  assert.deepEqual(mail, [
    ['From the notes box.', NOTES_BOT, ORCH],
    ['From HQ.', HQ_BOT, ORCH],
    ['A line that names its own box.', HQ_BOT, ORCH],
    ['A box that is not in HQ.', HQ_BOT, ORCH],
  ], "the notes box's sender is its own agent, not the HQ agent with the same mail name");
  const line = s.edges.find((e) => [e.from, e.to].includes(NOTES_BOT) && [e.from, e.to].includes(ORCH));
  assert.deepEqual([line.from, line.to, line.kind, line.lastUp, line.upLabel, line.active], [ORCH, NOTES_BOT, 'message', NOW - 2 * MIN, 'From the notes box.', 'up'], 'the line is drawn from the sender in the other box');
  // A line from a box that is not in the snapshot, or a mailbox with no such agent, keeps the old way.
  const lone = { ...mailbox({ mail: hqMail, relay: relayState({ coordinatorKey: null }) }) };
  const alone = snap({ ...sessions, mailbox: lone, settings: { sources: { mailbox: { enabled: true } } } });
  assert.deepEqual(alone.events.filter((e) => e.kind === 'mail').map((e) => e.from), [HQ_BOT, HQ_BOT, HQ_BOT, HQ_BOT]);
});

test('the answer command adds -Box when the message came from another mailbox', () => {
  // The page is a browser module, so only the one function is cut out of it and run here.
  const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function mailAnswerCommand(');
  const end = source.indexOf('\n}\n', start);
  assert.ok(start > 0 && end > start, 'the function is in the page');
  const run = (roots, ...args) => vm.runInNewContext(`${source.slice(start, end + 2)}\nmailAnswerCommand(...args)`, { S: { roots }, args });
  const roots = { mailbox: 'C:\\Users\\ada\\hq\\' };
  const own = "& 'C:\\Users\\ada\\hq\\bin\\agent-mail.ps1' -Send -From 'Ada' -To 'Notes bot'";
  assert.equal(run(roots, 'Ada', 'Notes bot'), `${own} -Text 'your answer'`, 'no box: the command is as it was');
  assert.equal(run(roots, 'Ada', 'Notes bot', 'hq', null), `${own} -Text 'your answer'`);
  assert.equal(run(roots, 'Ada', 'Notes bot', 'hq', 'hq'), `${own} -Text 'your answer'`, 'mail from the same mailbox needs no -Box');
  assert.equal(run(roots, 'Ada', 'Notes bot', 'hq', 'notes'), `${own} -Box 'notes' -Text 'your answer'`, 'the answer goes back to the sender\'s mailbox');
  assert.equal(run(roots, 'Ada', 'Notes bot', null, 'hq'), `${own} -Box 'hq' -Text 'your answer'`, 'a lone mailbox answers a message from HQ with -Box hq');
  assert.equal(run(roots, 'Ada', "O'Hara", 'notes', 'hq'), ".\\bin\\agent-mail.ps1 -Send -From 'Ada' -To 'O''Hara' -Box 'hq' -Text 'your answer'", 'a project mailbox\'s command runs in its own folder');
  assert.equal(run({}, 'Ada', 'Bo', null, 'hq'), ".\\bin\\agent-mail.ps1 -Send -From 'Ada' -To 'Bo' -Box 'hq' -Text 'your answer'");
});

test('agent mail lights the line between sender and receiver and goes in the feed', () => {
  const box = mailState({
    agents: [agent('colonel', 'Colonel'), agent('sergeant-ada', 'Sergeant Ada', { unread: 1 })],
    messages: [
      { to: 'colonel', from: 'sergeant-bo', fromName: 'Sergeant Bo', at: NOW - 30000, unread: false, text: 'Done.' },
      { to: 'sergeant-ada', from: 'colonel', fromName: 'Colonel', at: NOW - MIN, unread: true, text: '## Plan\nCheck the **build**.' },
      { to: 'colonel', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - 3 * HOUR, unread: false, text: 'Old report.' },
      { to: 'nobody', from: 'stranger', fromName: 'Stranger', at: NOW - MIN, unread: true, text: 'Not on the map.' },
    ],
  });
  const settings = { people: { [SERGEANT]: { reportsTo: BOSS } } };
  const s = snap({ codex: mailTeam(), mailbox: box, settings });
  const down = s.edges.find((e) => e.from === BOSS && e.to === SERGEANT);
  assert.deepEqual(down, {
    from: BOSS, to: SERGEANT, kind: 'spawn', lastDown: NOW - MIN, lastUp: NOW - 3 * HOUR, downLabel: 'Plan Check the build.', upLabel: 'Old report.', active: 'down',
  });
  const across = s.edges.find((e) => e.kind === 'message');
  assert.deepEqual(across, {
    from: BOSS, to: SERGEANT_TWO, kind: 'message', lastDown: null, lastUp: NOW - 30000, downLabel: null, upLabel: 'Done.', active: 'up',
  }, 'tiles side by side get a line of their own while mail moves');
  assert.deepEqual(s.events.filter((e) => e.kind === 'mail'), [
    { at: NOW - 30000, kind: 'mail', from: SERGEANT_TWO, to: BOSS, text: 'Done.', fromName: 'Sergeant Bo', toName: 'Colonel' },
    { at: NOW - MIN, kind: 'mail', from: BOSS, to: SERGEANT, text: 'Plan Check the build.', fromName: 'Colonel', toName: 'Sergeant Ada' },
    { at: NOW - 3 * HOUR, kind: 'mail', from: SERGEANT, to: BOSS, text: 'Old report.', fromName: 'Sergeant Ada', toName: 'Colonel' },
  ]);

  const later = snap({ codex: mailTeam(), mailbox: box, settings, now: NOW + PULSE_MS });
  assert.equal(later.edges.some((e) => e.kind === 'message'), false, 'the line across goes once the mail stops moving');
  const none = snap({ codex: mailTeam(), mailbox: box, settings: { ...settings, content: 'none' } });
  assert.ok(none.events.filter((e) => e.kind === 'mail').every((e) => e.text === null));
  assert.equal(none.edges.find((e) => e.from === BOSS && e.to === SERGEANT).downLabel, null);
});

test('agent mail: an older message does not dim a line a newer hand-off lit', () => {
  const lead = session(BOSS, { title: 'Colonel', links: [{ other: SERGEANT, dir: 'down', at: NOW - MIN, label: 'Newer hand-off' }] });
  const box = mailState({ messages: [{ to: 'sergeant-ada', from: 'colonel', fromName: 'Colonel', at: NOW - 10 * MIN, unread: false, text: 'Older mail' }] });
  const s = snap({ codex: [lead, session(SERGEANT, { title: 'Sergeant Ada', parentKey: BOSS, kind: 'agent' })], mailbox: box });
  const e = s.edges.find((x) => x.from === BOSS && x.to === SERGEANT);
  assert.equal(e.lastDown, NOW - MIN);
  assert.equal(e.downLabel, 'Newer hand-off');
});

test('mail for the person goes under Needs you, one notice for each tile that sent some', () => {
  const box = mailState({
    agents: [agent('ada', 'Ada', { unread: 4, since: NOW - 4 * MIN })],
    messages: [
      { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - 2 * MIN, unread: true, text: 'First.' },
      { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - MIN, unread: true, text: 'Merge **PR 4**?' },
      { to: 'ada', from: 'stranger', fromName: 'Stranger', at: NOW - 3 * MIN, unread: true, text: 'Hello' },
      { to: 'ada', from: 'other', fromName: 'Other One', at: NOW - 4 * MIN, unread: true, text: 'Hi' },
      { to: 'ada', from: 'colonel', fromName: 'Colonel', at: NOW - 5 * MIN, unread: false, text: 'Read already.' },
    ],
  });
  const mailItems = (s) => s.attention.filter((a) => a.kind === 'mail');
  const s = snap({ codex: mailTeam(), mailbox: box });
  assert.deepEqual(mailItems(s), [
    { key: SERGEANT, kind: 'mail', text: 'Sergeant Ada sent you 2 messages. The newest: Merge PR 4?', at: NOW - MIN, id: `${SERGEANT}|mail` },
    { key: 'you', kind: 'mail', text: 'Stranger and Other One sent you 2 messages. The newest: Hello', at: NOW - 3 * MIN, id: 'you|mail' },
  ]);
  assert.equal(node(s, SERGEANT).mail.toYou, 2);
  assert.equal(node(s, SERGEANT).mail.unread, 0);
  assert.deepEqual(s.events.find((e) => e.fromName === 'Stranger'), { at: NOW - 3 * MIN, kind: 'mail', from: null, to: 'you', text: 'Hello', fromName: 'Stranger', toName: 'Ada' });

  const none = snap({ codex: mailTeam(), mailbox: box, settings: { content: 'none' } });
  assert.deepEqual(mailItems(none).map((a) => a.text), ['Sergeant Ada sent you 2 messages.', 'Stranger and Other One sent you 2 messages.']);
  const one = snap({ codex: mailTeam(), mailbox: mailState({ messages: [box.mail.messages[1]] }) });
  assert.equal(mailItems(one)[0].text, 'Sergeant Ada sent you mail: Merge PR 4?');

  const dismissed = snap({ codex: mailTeam(), mailbox: box, dismissed: { [`${SERGEANT}|mail`]: NOW - MIN } });
  assert.deepEqual(mailItems(dismissed).map((a) => a.key), ['you'], 'a dismissed notice stays hidden');
  const newer = mailState({ messages: [...box.mail.messages, { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - 1000, unread: true, text: 'Again.' }] });
  assert.equal(mailItems(snap({ codex: mailTeam(), mailbox: newer, dismissed: { [`${SERGEANT}|mail`]: NOW - MIN } })).length, 2, 'until newer mail comes');
});

test('odd agent mail is skipped', () => {
  const odd = [
    mailState({ agents: 'nonsense', messages: 'nonsense' }),
    mailState({ agents: [null, { key: 'Bad Key', unread: 3 }, { key: '', unread: 1 }, { key: 'ada', unread: -1 }, { key: 'ada', unread: 'two' }], messages: [null, { to: 1, from: 'x', at: NOW }, { to: 'ada', from: 'x', at: 'soon' }, { to: 'ada', from: null, at: NOW }] }),
    { ...mailState(), mail: 'nonsense' },
    { ...mailState(), mail: null },
  ];
  for (const box of odd) {
    const s = snap({ codex: mailTeam(), mailbox: box });
    assert.equal(s.events.some((e) => e.kind === 'mail'), false);
    assert.equal(s.attention.some((a) => a.kind === 'mail'), false);
    assert.ok(s.nodes.every((n) => n.mail === null || n.mail.unread === 0));
  }
});

test('mail with the person lights a line from the person, down when they sent it', () => {
  const box = mailState({
    agents: [agent('ada', 'Ada'), agent('sergeant-ada', 'Sergeant Ada')],
    messages: [
      { to: 'sergeant-ada', from: 'ada', fromName: 'Ada', at: NOW - 60000, unread: false, text: 'Test of agent mail.' },
      { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - 30000, unread: true, text: 'Got it.' },
    ],
  });
  const s = snap({ codex: mailTeam(), mailbox: box });
  assert.deepEqual(s.edges.find((e) => e.from === 'you' && e.kind === 'message'), {
    from: 'you', to: SERGEANT, kind: 'message', lastDown: NOW - 60000, lastUp: NOW - 30000, downLabel: 'Test of agent mail.', upLabel: 'Got it.', active: 'both',
  });
  // A session right under the person: the tree line itself lights.
  const flat = snap({ codex: mailTeam(), mailbox: box, settings: { groupBy: 'none' } });
  const line = flat.edges.find((e) => e.from === 'you' && e.to === SERGEANT);
  assert.equal(line.kind, 'contains');
  assert.equal(line.active, 'both');
  assert.ok(flat.edges.filter((e) => e.kind === 'contains' && e.to !== SERGEANT).every((e) => e.active === null), 'other tree lines stay dark');
});

test('a relay wake lights the line from the relay to the agent and goes in the feed', () => {
  const relay = { running: true, paused: false, halted: false, coordinatorKey: null, lastAt: NOW - 5000, pausedAt: null, haltReason: null, alerts: null };
  const box = {
    ...mailState({ agents: [agent('sergeant-ada', 'Sergeant Ada', { wakes: true, threadId: SERGEANT.slice(6) })] }),
    relay: {
      ...relay,
      wakes: [
        { key: 'sergeant-ada', name: 'Sergeant Ada', at: NOW - 20000, endAt: null, running: true, count: 2 },
        { key: 'sergeant-zed', name: 'Sergeant Zed', at: NOW - 3 * HOUR, endAt: NOW - 3 * HOUR + 60000, running: false, count: 1 },
      ],
    },
  };
  const s = snap({ codex: mailTeam(), mailbox: box });
  assert.deepEqual(s.edges.find((e) => e.from === 'relay' && e.to === SERGEANT), {
    from: 'relay', to: SERGEANT, kind: 'message', lastDown: NOW - 20000, lastUp: null, downLabel: 'Woke it to read 2 new messages', upLabel: null, active: 'down',
  });
  assert.deepEqual(s.events.filter((e) => e.kind === 'wake'), [
    { at: NOW - 20000, kind: 'wake', from: 'relay', to: SERGEANT, text: 'To read 2 new messages.', toName: 'Sergeant Ada' },
    { at: NOW - 3 * HOUR, kind: 'wake', from: 'relay', to: null, text: 'To read 1 new message.', toName: 'Sergeant Zed' },
  ]);
  const later = snap({ codex: mailTeam(), mailbox: box, now: NOW + PULSE_MS });
  assert.equal(later.edges.find((e) => e.from === 'relay' && e.to === SERGEANT), undefined, 'the line goes once the wake is old');
  // The relay hangs under the agent it wakes (a planner, say): their tree line lights.
  const under = snap({ codex: mailTeam(), mailbox: box, settings: { people: { relay: { reportsTo: SERGEANT } } } });
  const tree = under.edges.find((e) => e.from === SERGEANT && e.to === 'relay');
  assert.equal(tree.active, 'up');
  assert.equal(tree.upLabel, 'Woke it to read 2 new messages');
  assert.equal(snap({ codex: mailTeam(), mailbox: { ...box, relay: null } }).events.some((e) => e.kind === 'wake'), false, 'no relay tile, no wakes');
});

test('mail the person marked as read in Pleni stops counting as new', () => {
  const box = mailState({
    agents: [agent('ada', 'Ada', { unread: 2, since: NOW - 4 * MIN })],
    messages: [
      { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - 4 * MIN, unread: true, text: 'Older.' },
      { to: 'ada', from: 'sergeant-ada', fromName: 'Sergeant Ada', at: NOW - MIN, unread: true, text: 'Newer.' },
    ],
  });
  const before = snap({ codex: mailTeam(), mailbox: box });
  assert.deepEqual(before.mail, { name: 'Ada', unread: 2, lastAt: NOW - MIN });
  assert.equal(node(before, SERGEANT).mail.toYou, 2);
  const half = snap({ codex: mailTeam(), mailbox: box, dismissed: { 'you|mailread': NOW - 4 * MIN } });
  assert.equal(node(half, 'you').mail.unread, 1);
  assert.equal(node(half, 'you').mail.since, NOW - MIN);
  assert.equal(node(half, SERGEANT).mail.toYou, 1);
  assert.equal(half.attention.find((a) => a.kind === 'mail').text, 'Sergeant Ada sent you mail: Newer.');
  const all = snap({ codex: mailTeam(), mailbox: box, dismissed: { 'you|mailread': NOW - MIN } });
  assert.deepEqual(all.mail, { name: 'Ada', unread: 0, lastAt: NOW - MIN });
  assert.equal(all.attention.some((a) => a.kind === 'mail'), false);
  assert.equal(snap({ codex: mailTeam() }).mail, null, 'no mailbox, no mail');
});

// ---- projects ----

const APP = { id: 'proj0001', name: 'App', folder: '/home/ada/code/app', repo: 'example/app' };
const FAR = 'claude:dddddddd-0000-4000-8000-000000000001';
const BETA = { id: 'proj0002', name: 'Beta', folder: '/home/ada/code/beta', repo: null };

test('inFolder is true for the folder itself and for folders inside it', () => {
  assert.equal(inFolder('/home/ada/code/app', '/home/ada/code/app', 'linux'), true);
  assert.equal(inFolder('/home/ada/code/app/src/lib', '/home/ada/code/app', 'linux'), true);
  assert.equal(inFolder('/home/ada/code/app/', '/home/ada/code/app', 'linux'), true);
  assert.equal(inFolder('/home/ada/code/app', '/home/ada/code/app/', 'linux'), true);
  assert.equal(inFolder('/home/ada//code///app/src', '/home/ada/code/app', 'linux'), true);
  assert.equal(inFolder('/home/ada/code', '/home/ada/code/app', 'linux'), false, 'a parent is not inside');
  assert.equal(inFolder('/anything', '/', 'linux'), true, 'a bare root holds everything');
});

test('inFolder does not match a sibling that starts with the same letters', () => {
  assert.equal(inFolder('/a/apple', '/a/app', 'linux'), false);
  assert.equal(inFolder('/a/app-old/src', '/a/app', 'linux'), false);
  assert.equal(inFolder('C:\\a\\apple', 'C:\\a\\app', 'win32'), false);
});

test('inFolder takes backslashes and the Windows long-path prefix', () => {
  assert.equal(inFolder('C:\\Users\\ada\\app\\src', 'C:\\Users\\ada\\app', 'win32'), true);
  assert.equal(inFolder('C:/Users/ada/app/src', 'C:\\Users\\ada\\app\\', 'win32'), true);
  assert.equal(inFolder('\\\\?\\C:\\Users\\ada\\app\\src', 'C:\\Users\\ada\\app', 'win32'), true);
  assert.equal(inFolder('\\\\?\\UNC\\server\\share\\app\\src', '\\\\server\\share\\app', 'win32'), true);
  assert.equal(inFolder('C:\\x', 'C:\\', 'win32'), true, 'a drive root holds its folders');
});

test('inFolder ignores case on Windows and macOS, and for drive letters, but not on Linux', () => {
  assert.equal(inFolder('C:\\USERS\\Ada\\App\\src', 'c:\\users\\ada\\app', 'win32'), true);
  assert.equal(inFolder('/Users/Ada/App/src', '/users/ada/app', 'darwin'), true);
  assert.equal(inFolder('/home/ada/App', '/home/ada/app', 'linux'), false);
  assert.equal(inFolder('/home/ada/app', '/home/ada/app', 'linux'), true);
  assert.equal(inFolder('c:/Users/Ada/App', 'C:/users/ada/app', 'linux'), true, 'a drive path is compared without case anywhere');
});

test('inFolder is false for anything that is not a folder path', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}]) {
    assert.equal(inFolder(bad, '/home/ada/app', 'linux'), false);
    assert.equal(inFolder('/home/ada/app', bad, 'linux'), false);
  }
});

test('sessions carry the ids of the projects whose folder holds them, in project list order', () => {
  const s = snap({
    settings: { projectList: [BETA, APP, { id: 'proj0003', name: 'Code', folder: '/home/ada/code', repo: null }] },
    claude: [
      session(LEAD, { cwd: '/home/ada/code/app/packages/web' }),
      session(OTHER, { cwd: '/home/ada/code/beta' }),
      session(FAR, { cwd: '/home/ada/other/app' }),
    ],
  });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0001', 'proj0003']);
  assert.deepEqual(node(s, OTHER).projectIds, ['proj0002', 'proj0003']);
  assert.deepEqual(node(s, FAR).projectIds, []);
});

test('a Claude worktree inside the repository belongs to its project', () => {
  const s = snap({
    settings: { projectList: [APP] },
    claude: [session(LEAD, { cwd: '/home/ada/code/app/.claude/worktrees/fix-login' })],
  });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0001']);
});

test('a Codex worktree is found through the repository named in its .git file', (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, 'code', 'app');
  const gitdir = path.join(repo, '.git', 'worktrees', 'app');
  fs.mkdirSync(gitdir, { recursive: true });
  const tree = path.join(dir, 'home', '.codex', 'worktrees', '7f3a', 'app');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${gitdir}\n`);
  const spare = path.join(dir, '_worktrees', 'app-fix');
  fs.mkdirSync(spare, { recursive: true });
  fs.writeFileSync(path.join(spare, '.git'), `gitdir: ${gitdir}\n`);

  const s = snap({
    settings: { projectList: [{ ...APP, folder: repo }, { ...BETA, folder: path.join(dir, 'code', 'beta') }] },
    claude: [session(LEAD, { cwd: tree }), session(OTHER, { cwd: path.join(spare, 'src') })],
  });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0001']);
  assert.deepEqual(node(s, OTHER).projectIds, ['proj0001']);
});

test('a worktree whose .git file names another repository does not match by name', (t) => {
  const dir = tempDir(t);
  const gitdir = path.join(dir, 'code', 'other', '.git', 'worktrees', 'app');
  fs.mkdirSync(gitdir, { recursive: true });
  const tree = path.join(dir, 'home', '.codex', 'worktrees', '7f3a', 'app');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${gitdir}\n`);
  // The folder is called "app", but the .git file says the repository is "other".
  const s = snap({ settings: { projectList: [{ ...APP, folder: '/home/ada/code/app' }] }, claude: [session(LEAD, { cwd: tree })] });
  assert.deepEqual(node(s, LEAD).projectIds, []);
});

test('a Codex worktree with no readable .git file falls back to the repository name', () => {
  const s = snap({
    settings: { projectList: [APP, BETA] },
    claude: [
      session(LEAD, { cwd: '/home/ada/.codex/worktrees/7f3a/app' }),
      session(OTHER, { cwd: '/home/ada/.codex/worktrees/7f3a/App/src' }),
    ],
  });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0001']);
  // The name is compared without case on Windows and macOS (as their folders are), with case elsewhere.
  const caseless = process.platform === 'win32' || process.platform === 'darwin';
  assert.deepEqual(node(s, OTHER).projectIds, caseless ? ['proj0001'] : [], 'the name follows this computer\'s case rule');
  // A plain folder with the same name is not a worktree, so the name alone does not match.
  const plain = snap({ settings: { projectList: [APP] }, claude: [session(LEAD, { cwd: '/srv/elsewhere/app' })] });
  assert.deepEqual(node(plain, LEAD).projectIds, []);
});

test('a helper with no folder takes the project ids of its boss', () => {
  const s = snap({
    settings: { projectList: [APP, BETA] },
    claude: [
      session(LEAD, { cwd: '/home/ada/code/app' }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', cwd: null }),
      session(NESTED, { parentKey: HELPER, kind: 'agent', cwd: null }),
      session(OTHER, { cwd: null }),
    ],
  });
  assert.deepEqual(node(s, HELPER).projectIds, ['proj0001']);
  assert.deepEqual(node(s, NESTED).projectIds, ['proj0001']);
  assert.deepEqual(node(s, OTHER).projectIds, []);
});

test('a session with no folder and no parent key takes the project ids of the boss a chain rule gave it', () => {
  const colonel = 'codex:dddddddd-0000-4000-8000-000000000012';
  const sergeant = 'codex:dddddddd-0000-4000-8000-000000000013';
  const s = snap({
    settings: {
      projectList: [APP, BETA],
      groupBy: 'none',
      chain: [{ match: 'Colonel', reportsTo: 'you', role: null }, { match: 'Sergeant', reportsTo: 'Colonel', role: null }],
    },
    codex: [
      session(colonel, { title: '***Colonel - Suite', cwd: '/home/ada/code/app' }),
      session(sergeant, { title: '**Sergeant Lark', cwd: null }),
    ],
  });
  assert.equal(node(s, sergeant).parent, colonel);
  assert.deepEqual(node(s, sergeant).projectIds, ['proj0001']);
});

test('every node has projectIds, and the other tiles have none', () => {
  const s = snap({ settings: { projectList: [APP] }, ...cast() });
  for (const n of s.nodes) assert.ok(Array.isArray(n.projectIds), n.key);
  assert.deepEqual(node(s, 'you').projectIds, []);
  assert.deepEqual(node(s, 'project:alpha').projectIds, []);
});

test('the snapshot lists the projects without their folders', () => {
  const suite = {
    id: 'proj0009',
    name: 'Suite',
    folders: [{ path: '/home/ada/code/portal', label: 'Portal' }, { path: '/home/ada/code/api', label: null }],
    repos: [{ repo: 'example/portal', label: 'Portal' }, { repo: 'example/api', label: null }],
  };
  const s = snap({ settings: { projectList: [APP, BETA, suite] }, ...cast() });
  assert.deepEqual(s.projects, [
    { id: 'proj0001', name: 'App', folders: [{ label: null }], repos: [{ repo: 'example/app', label: null }] },
    { id: 'proj0002', name: 'Beta', folders: [{ label: null }], repos: [] },
    {
      id: 'proj0009',
      name: 'Suite',
      folders: [{ label: 'Portal' }, { label: null }],
      repos: [{ repo: 'example/portal', label: 'Portal' }, { repo: 'example/api', label: null }],
    },
  ]);
  const json = JSON.stringify(s);
  for (const folder of ['/home/ada/code/app', '/home/ada/code/portal', '/home/ada/code/api']) {
    assert.equal(json.includes(folder), false, 'a project folder never reaches the snapshot');
  }
  assert.deepEqual(snap({ ...cast() }).projects, []);
});

test('a session belongs to a project when any of its folders holds it, and counts once', () => {
  const suite = {
    id: 'proj0009',
    name: 'Suite',
    folders: [
      { path: '/home/ada/code/portal', label: 'Portal' },
      { path: '/home/ada/code/api', label: 'API' },
      { path: '/home/ada/code', label: 'All code' },
    ],
    repos: [],
  };
  const s = snap({
    settings: { projectList: [BETA, suite] },
    claude: [
      session(LEAD, { cwd: '/home/ada/code/portal/web' }),
      session(OTHER, { cwd: '/home/ada/code/api/.claude/worktrees/fix-login' }),
      session(FAR, { cwd: '/home/ada/other/portal' }),
    ],
  });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0009']);
  assert.deepEqual(node(s, OTHER).projectIds, ['proj0009']);
  assert.deepEqual(node(s, FAR).projectIds, []);
  const beta = snap({ settings: { projectList: [BETA, suite] }, claude: [session(LEAD, { cwd: '/home/ada/code/beta/src' })] });
  assert.deepEqual(node(beta, LEAD).projectIds, ['proj0002', 'proj0009'], 'in list order, each project once');
});

test('a Codex worktree matches a project by any of its folders', (t) => {
  const dir = tempDir(t);
  const repo = path.join(dir, 'code', 'api');
  const gitdir = path.join(repo, '.git', 'worktrees', 'api');
  fs.mkdirSync(gitdir, { recursive: true });
  const tree = path.join(dir, 'home', '.codex', 'worktrees', '7f3a', 'api');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${gitdir}\n`);
  const suite = {
    id: 'proj0009',
    name: 'Suite',
    folders: [{ path: path.join(dir, 'code', 'portal'), label: null }, { path: repo, label: null }],
    repos: [],
  };
  const s = snap({ settings: { projectList: [suite] }, claude: [session(LEAD, { cwd: tree })] });
  assert.deepEqual(node(s, LEAD).projectIds, ['proj0009']);
  // With no .git file to read, the repository name matches the last part of any of the folders.
  const named = snap({
    settings: { projectList: [{ ...suite, folders: [{ path: '/home/ada/code/portal', label: null }, { path: '/home/ada/code/api', label: null }] }] },
    claude: [session(LEAD, { cwd: '/home/ada/.codex/worktrees/7f3a/api' })],
  });
  assert.deepEqual(node(named, LEAD).projectIds, ['proj0009']);
});

test('inFolder tidies ".." in a typed folder, but never climbs above a drive', () => {
  assert.equal(inFolder('/home/ada/app/src', '/home/ada/code/../app'), true);
  assert.equal(inFolder('/home/ada/code/app', '/home/ada/code/../app'), false);
  assert.equal(inFolder('C:\\Users\\ada\\app', 'C:\\..\\Users\\ada\\app', 'win32'), true);
});

// ---- AI tool tiles (settings.toolTiles) ----

function toolSnap({ settings = {}, claude = [], codex = [], grok, kimi, gemini, antigravity, mailbox = null } = {}) {
  const found = (root, sessions) => (sessions === null ? null : { ok: true, error: null, root, sessions });
  return buildSnapshot({
    now: NOW,
    settings: cleanSettings({ toolTiles: true, ...settings }),
    claude: found('/home/ada/.claude', claude),
    codex: found('/home/ada/.codex', codex),
    grok,
    kimi,
    gemini,
    antigravity,
    mailbox,
  });
}

test('AI tool tiles: each tool that is on and found has a tile under you, with its sessions under it', () => {
  const s = toolSnap({
    ...cast(),
    settings: { groupBy: 'project' },
    grok: { ok: true, error: null, root: '/home/ada/.grok', sessions: [] },
    kimi: { ok: false, error: 'Pleni could not find the Kimi Code folder.', root: '/home/ada/.kimi-code', sessions: [] },
    gemini: { ok: true, error: null, root: '/home/ada/.gemini', sessions: [session(GEMINI, { title: 'Docs pass', model: 'gemini-3-pro-preview' })] },
    // Antigravity CLI names no model, and its helper is a conversation of its own.
    antigravity: {
      ok: true,
      error: null,
      root: '/home/ada/.gemini/antigravity-cli',
      sessions: [
        session(AGY, { title: 'Faster checkout', model: null, entrypoint: null }),
        session(AGY_HELPER, { parentKey: AGY, kind: 'agent', title: 'Slow query finder', model: null, entrypoint: null, status: 'done' }),
      ],
    },
  });
  assert.equal(s.toolTiles, true);
  const tiles = s.nodes.filter((n) => n.kind === 'tool');
  assert.deepEqual(tiles.map((n) => [n.key, n.title, n.platform, n.parent, n.subtitle]), [
    ['tool:antigravity', 'Antigravity CLI', 'antigravity', 'you', '2 sessions'],
    ['tool:claude', 'Claude Code', 'claude', 'you', '4 sessions'],
    ['tool:codex', 'Codex', 'codex', 'you', '2 sessions'],
    ['tool:gemini', 'Gemini CLI', 'gemini', 'you', '1 session'],
    ['tool:grok', 'Grok', 'grok', 'you', 'No sessions now'],
  ]);
  assert.equal(node(s, GEMINI).parent, 'tool:gemini');
  assert.equal(node(s, GEMINI).modelLabel, 'Gemini 3 Pro Preview');
  assert.deepEqual(s.sources.gemini, { enabled: true, ok: true, error: null, count: 1 });
  assert.equal(node(s, AGY).parent, 'tool:antigravity');
  assert.equal(node(s, AGY).platform, 'antigravity');
  assert.equal(node(s, AGY).modelLabel, null);
  assert.equal(node(s, AGY_HELPER).parent, AGY, 'an Antigravity CLI helper stays under the conversation that started it');
  assert.deepEqual(s.sources.antigravity, { enabled: true, ok: true, error: null, count: 2 });
  assert.equal(node(s, 'tool:grok').rank, 'AI tool');
  assert.deepEqual(node(s, 'tool:grok').projectIds, []);
  assert.equal(node(s, LEAD).parent, 'tool:claude');
  assert.equal(node(s, OTHER).parent, 'tool:claude');
  assert.equal(node(s, HELPER).parent, LEAD, 'a helper stays under the session that started it');
  assert.equal(node(s, PLANNER).parent, 'tool:codex');
  assert.equal(node(s, CHILD).parent, PLANNER);
  assert.equal(s.nodes.some((n) => n.kind === 'project'), false, 'grouping by folder waits while the tool tiles show');
});

test('AI tool tiles are off unless the person turns them on', () => {
  const s = snap(cast());
  assert.equal(s.toolTiles, false);
  assert.equal(s.nodes.some((n) => n.kind === 'tool'), false);
  assert.equal(node(s, LEAD).parent, 'project:alpha');
});

test('AI tool tiles: the mailbox chain still goes planner, relay, coordinator', () => {
  const s = toolSnap({ ...cast(), mailbox: mailbox(), settings: { sources: { mailbox: { enabled: true, planner: PLANNER } } } });
  assert.equal(node(s, PLANNER).parent, 'tool:codex');
  assert.equal(node(s, 'relay').parent, PLANNER);
  assert.equal(node(s, LEAD).parent, 'relay');
  assert.equal(node(s, OTHER).parent, 'tool:claude');
});

test('AI tool tiles: a tool that is off has no tile, unless something on the map still hangs under it', () => {
  const off = toolSnap({ claude: null, codex: cast().codex });
  assert.equal(node(off, 'tool:claude'), undefined);
  assert.equal(node(off, 'tool:codex').subtitle, '2 sessions');
  // A relay worker run with no session file of its own, and no relay or coordinator on the map.
  const box = mailbox({
    relay: null,
    tasks: [{ id: 'T-1', title: 'Split the service', state: 'IN_PROGRESS', updatedAt: NOW - 2 * MIN, attention: [], workers: [{ id: 'W1', state: 'running', startedAt: NOW - 2 * MIN }] }],
  });
  const s = toolSnap({ claude: null, codex: cast().codex, mailbox: box, settings: { sources: { mailbox: { enabled: true } } } });
  assert.equal(node(s, 'mailbox:T-1/W1').parent, 'tool:claude');
  assert.equal(node(s, 'tool:claude').subtitle, '1 session');
});
