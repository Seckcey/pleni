import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
const GROK = 'grok:dddddddd-0000-4000-8000-000000000001';
const GROKBOT = 'grokbot:ffffffff-0000-4000-8000-000000000001';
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

function snap({ settings = {}, claude = [], codex = [], grok = null, grokbot = null, antigravity = null, mailbox = null, now = NOW, dismissed = null } = {}) {
  return buildSnapshot({
    now,
    settings: cleanSettings({ groupBy: 'project', ...settings }),
    claude: { ok: true, error: null, root: '/home/ada/.claude', sessions: claude },
    codex: { ok: true, error: null, root: '/home/ada/.codex', sessions: codex },
    ...(grok ? { grok: { ok: true, error: null, root: '/home/ada/.grok', sessions: grok } } : {}),
    ...(grokbot ? { grokbot: { ok: true, error: null, root: '/home/ada/.config/Grok Bot', sessions: grokbot } } : {}),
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

const ALPHA_PROJ = { id: 'projalpha1', name: 'alpha', folders: [{ path: '/home/ada/code/alpha', label: null }], repos: [] };
const BETA_PROJ = { id: 'projbeta01', name: 'beta', folders: [{ path: '/home/ada/code/beta', label: null }], repos: [] };
const GAMMA_PROJ = { id: 'projgamma1', name: 'gamma', folders: [{ path: '/home/ada/code/gamma', label: null }], repos: [] };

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
    ['claude-fable-5-2', 'Fable 5.2'],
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
  const s = snap({ ...cast(), settings: { projectList: [ALPHA_PROJ, BETA_PROJ] } });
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
  const s = snap({ ...cast(), settings: { projectList: [ALPHA_PROJ, BETA_PROJ] } });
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
  const s = snap({ claude: claude.filter((x) => x.key !== LEAD), settings: { projectList: [ALPHA_PROJ] } });
  assert.equal(node(s, HELPER).parent, 'project:alpha');
  assert.equal(edgeTo(s, HELPER).kind, 'contains');
  assert.equal(node(s, NESTED).parent, HELPER);
});

test('a sub-agent with no folder tracks its parent project label and inherits placement when parent is visible', () => {
  const hiddenParent = snap({
    claude: [
      session(LEAD, { cwd: '/home/ada/code/gamma', archived: true }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', cwd: null }),
    ],
    settings: { projectList: [GAMMA_PROJ] },
  });
  assert.equal(node(hiddenParent, HELPER).parent, 'you');
  assert.equal(node(hiddenParent, HELPER).project, 'gamma');

  const liveParent = snap({
    claude: [
      session(LEAD, { cwd: '/home/ada/code/gamma', archived: false }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', cwd: null }),
    ],
    settings: { projectList: [GAMMA_PROJ] },
  });
  assert.equal(node(liveParent, LEAD).parent, 'project:gamma');
  assert.equal(node(liveParent, HELPER).parent, LEAD);
  assert.deepEqual(node(liveParent, HELPER).projectIds, ['projgamma1']);
  assert.equal(node(liveParent, HELPER).project, 'gamma');
});

test('groupBy none puts sessions straight under the person', () => {
  const s = snap({ ...cast(), settings: { groupBy: 'none', projectList: [ALPHA_PROJ, BETA_PROJ] } });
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
      projectList: [ALPHA_PROJ, BETA_PROJ],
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
    settings: { showReviewers: true, projectList: [ALPHA_PROJ, BETA_PROJ], people: { [PLANNER]: { role: 'superintendent' }, [OTHER]: { role: 'coordinator' } } },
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
  const s = snap({ ...cast(), settings: { projectList: [ALPHA_PROJ, BETA_PROJ] } });
  const lead = node(s, LEAD);
  assert.equal(lead.tier, 'senior');
  assert.equal(lead.modelLabel, 'Opus 5.5');
  assert.equal(node(s, HELPER).tier, 'junior');
  assert.equal(node(s, CHILD).modelLabel, 'GPT-6.1 Sol');
  assert.equal(node(s, 'you').tier, null);
  assert.deepEqual(Object.keys(lead), [
    'key', 'parent', 'spawnedBy', 'spawnedByTitle', 'platform', 'kind', 'title', 'subtitle', 'rank', 'role', 'tier', 'model', 'modelLabel',
    'effort', 'workerType', 'chosen', 'accountLabel', 'billing', 'readOnly', 'tokens', 'costUsd',
    'status', 'startedAt', 'lastAt', 'activity', 'lastText', 'needs', 'project', 'projectLabel', 'projectIds', 'entrypoint',
    'hidden', 'archived', 'named', 'placement', 'memory', 'github', 'conflicts', 'watched', 'answering',
  ]);
  assert.deepEqual(Object.keys(node(s, 'you')), Object.keys(lead));
  assert.deepEqual(Object.keys(node(s, 'project:alpha')), Object.keys(lead));
});

test('nodes carry account labels, billing kind, readOnly flag, tokens and API cost', () => {
  const s = snap({
    settings: { people: { [LEAD]: { answer: true } } },
    claude: [
      session(LEAD, {
        accountLabel: 'Console (API credits)',
        billing: 'api',
        readOnly: true,
        model: 'claude-fable-5-2',
        tokens: { input: 1200, output: 350, cacheRead: 5000, cacheWrite: 400, total: 1950 },
        costUsd: 0.425,
      }),
      session(OTHER, { accountLabel: 'Ultra plan', billing: 'plan', readOnly: false }),
    ],
  });
  const apiNode = node(s, LEAD);
  assert.equal(apiNode.accountLabel, 'Console (API credits)');
  assert.equal(apiNode.billing, 'api');
  assert.equal(apiNode.readOnly, true);
  assert.equal(apiNode.modelLabel, 'Fable 5.2');
  assert.deepEqual(apiNode.tokens, { input: 1200, output: 350, cacheRead: 5000, cacheWrite: 400, total: 1950 });
  assert.equal(apiNode.costUsd, 0.425);
  assert.equal(apiNode.answering, false, 'read-only Console sessions never enable hook answering');

  const planNode = node(s, OTHER);
  assert.equal(planNode.accountLabel, 'Ultra plan');
  assert.equal(planNode.billing, 'plan');
  assert.equal(planNode.readOnly, false);
  assert.equal(planNode.tokens, null);
  assert.equal(planNode.costUsd, null);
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
  assert.equal(s.nodes.length, 3);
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
    settings: { projectList: [ALPHA_PROJ] },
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
  const settings = { sources: { mailbox: { enabled: true } } };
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
  const settings = { sources: { mailbox: { enabled: true } } };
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
  const s = snap({ ...sessions, mailbox: box, settings: { people, sources: { mailbox: { enabled: true } } } });
  assert.deepEqual(stopped(s), [
    { key: LEAD, kind: 'stopped', text: 'Billing API refactor has done no work for 15 minutes or more.', at: NOW - 20 * MIN, id: `${LEAD}|stopped` },
    { key: 'relay', kind: 'stopped', text: 'The relay has not run for 15 minutes or more, so nothing wakes the coordinator.', at: NOW - 40 * MIN, id: 'relay|stopped' },
  ], 'the working child, the asking planner and the session with an error have their own state');
  assert.equal(node(s, LEAD).watched, true);
  assert.equal(node(s, 'relay').watched, true);
  assert.equal(node(s, HELPER).watched, false);
  assert.equal(node(s, 'you').watched, false);

  const longer = snap({ ...sessions, mailbox: box, settings: { people, alerts: { stoppedMinutes: 30 }, sources: { mailbox: { enabled: true } } } });
  assert.deepEqual(stopped(longer).map((a) => a.key), ['relay'], 'twenty minutes is not yet thirty');
  assert.match(stopped(longer)[0].text, /30 minutes/);

  // The relay writes state.json on every pass, even while paused: a fresh file is not stopped, and an
  // old one is, even when the program is still there (it is stuck).
  const paused = mailbox({ relay: relayState({ running: true, paused: true, lastAt: NOW - MIN }) });
  assert.equal(stopped(snap({ ...sessions, mailbox: paused, settings: { people } })).some((a) => a.key === 'relay'), false, 'a paused relay that still runs is not stopped');
  const stuck = mailbox({ relay: relayState({ running: true, lastAt: NOW - 40 * MIN }) });
  assert.equal(stopped(snap({ ...sessions, mailbox: stuck, settings: { people } })).some((a) => a.key === 'relay'), true, 'a stuck relay is stopped');

  const one = snap({ ...sessions, mailbox: box, settings: { people, alerts: { stoppedMinutes: 1 }, sources: { mailbox: { enabled: true } } } });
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
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ plannerKey: PLANNER }) });
  const s = snap({ ...cast(), mailbox: box, settings: { sources: { mailbox: { enabled: true } } } });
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
  assert.deepEqual(mail[0], { at: NOW - 2 * MIN, kind: 'mailbox', dir: 'up', from: LEAD, to: PLANNER, text: 'T-1: Q1 Which tax year?' });
  assert.equal(mail[1].from, PLANNER);
  assert.equal(mail[1].dir, 'down');
  assert.deepEqual(s.sources.mailbox, { enabled: true, ok: true, error: null, count: 3 });
  assert.equal(s.tasks.length, 3);
});

test('without a planner only the relay leg shows', () => {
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
  const s = snap({ claude, mailbox: mailbox(), settings: { content: 'none', sources: { mailbox: { enabled: true } } } });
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
  const s = snap({ claude, mailbox: box, settings: { sources: { mailbox: { enabled: true } } } });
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

// ---- mailbox placement and workers ----

const COLONEL_OLD = 'codex:dddddddd-0000-4000-8000-000000000001';
const COLONEL = 'codex:dddddddd-0000-4000-8000-000000000002';
const SGT_A = 'codex:dddddddd-0000-4000-8000-000000000003';
const SGT_CLAUDE = 'codex:dddddddd-0000-4000-8000-000000000004';
const CLAUDE_SGT = 'claude:dddddddd-0000-4000-8000-000000000005';
const WORKER = 'codex:dddddddd-0000-4000-8000-000000000006';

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

test('the mailbox runs planner -> relay -> coordinator, one line each', () => {
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none' } });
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
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: SGT_A, plannerKey: SGT_CLAUDE }) });
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none' } });
  assert.equal(node(s, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(s, SGT_A).parent, 'relay');
  assert.equal(s.edges.filter((e) => e.to === 'relay').length, 1);
  const lines = s.edges.filter((e) => e.to === SGT_A);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].kind, 'mailbox');
});

test('a choice by the person moves tiles manually, and a missing boss falls back', () => {
  const people = { [SGT_A]: { reportsTo: 'you' }, [WORKER]: { reportsTo: COLONEL } };
  const s = snap({ ...army(), settings: { groupBy: 'none', people } });
  assert.equal(node(s, SGT_A).parent, 'you');
  assert.equal(node(s, SGT_A).placement, 'manual');
  assert.equal(node(s, WORKER).parent, COLONEL);
  assert.equal(node(s, SGT_CLAUDE).placement, 'auto');
  const gone = snap({ ...army(), settings: { groupBy: 'none', people: { [WORKER]: { reportsTo: 'codex:eeeeeeee-0000-4000-8000-000000000009' } } } });
  assert.equal(node(gone, WORKER).parent, SGT_A, 'an unknown boss leaves the source parent in charge');
  assert.equal(node(gone, WORKER).placement, 'auto');
});

test('relay workers hang under the coordinator and light their line when they start and finish', () => {
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  box.tasks[0].workers = [
    { id: 'W1', state: 'finished', model: 'claude-opus-5-5', startedAt: NOW - 20 * MIN, finishedAt: NOW - MIN, worktree: '/home/ada/work/T-1/billing' },
    { id: 'W2', state: 'running', model: 'claude-sonnet-5-5', startedAt: NOW - 30000, finishedAt: null, worktree: null },
    { id: 'bad', state: 'running' },
  ];
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none' } });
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
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  box.tasks[0].workers = [
    { id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null, tool: null, sessionId: OWN.slice('claude:'.length) },
    { id: 'W2', state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt: NOW - 30 * MIN, worktree: null, sessionId: 'dddddddd-0000-4000-8000-0000000000bb' },
  ];
  const claude = [
    session(CLAUDE_SGT, { title: null, entrypoint: 'sdk-cli' }),
    session(OWN, { title: 'You are Claude worker W1 (implementation).', entrypoint: 'sdk-cli', status: 'working' }),
  ];
  const s = snap({ ...army({ claude }), mailbox: box, settings: { groupBy: 'none' } });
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
  const GROK_OWN = 'grok:dddddddd-0000-4000-8000-0000000000c3';
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  const run = (id, tool, sessionId, finishedAt = NOW - 10 * MIN) => ({ id, state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt, worktree: null, tool, sessionId });
  const ARCHIVED = 'codex:dddddddd-0000-4000-8000-0000000000c4';
  box.tasks[0].workers = [
    run('W1', 'codex', ID, null),
    run('W2', 'grok', 'dddddddd-0000-4000-8000-0000000000c2'),
    run('W3', 'grok', GROK_OWN.slice('grok:'.length)),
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
  const grok = [session(GROK_OWN, { title: 'You are Grok worker W3 (review).', status: 'idle' })];
  const s = snap({ ...army(), codex, grok, mailbox: box, settings: { groupBy: 'none' } });
  const own = node(s, CODEX_OWN);
  assert.equal(own.parent, CLAUDE_SGT);
  assert.equal(own.platform, 'codex');
  assert.equal(own.title, 'W1 · T-1: Split the service');
  assert.equal(own.role, 'worker', 'a worker shown as its own session keeps the worker rank');
  assert.equal(own.rank, 'Agent');
  assert.equal(node(s, GROK_OWN).role, 'worker');
  assert.equal(edgeTo(s, CODEX_OWN).active, 'down');
  assert.equal(s.nodes.some((n) => n.key === 'mailbox:T-1/W1'), false, 'no second tile for the same worker');
  assert.equal(node(s, GROK_OWN).parent, CLAUDE_SGT, 'a Grok worker that Pleni can see is its own session');
  assert.equal(node(s, GROK_OWN).title, 'W3 · T-1: Split the service');
  const w2 = node(s, 'mailbox:T-1/W2');
  assert.equal(w2.platform, 'grok', 'a Grok worker that Pleni cannot see keeps its tool on the run-note tile');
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
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  const run = (id, sessionId, extra = {}) => ({ id, state: 'finished', model: null, startedAt: NOW - HOUR, finishedAt: NOW - 10 * MIN, worktree: null, tool: 'antigravity', sessionId, ...extra });
  box.tasks[0].workers = [
    run('W1', OWN.slice('antigravity:'.length), { state: 'running', startedAt: NOW - MIN, finishedAt: null }),
    run('W2', 'eeeeeeee-0000-4000-8000-0000000000d2'),
  ];
  const antigravity = [session(OWN, { title: 'You are Antigravity worker W1 (implementation).', model: null, status: 'working' })];
  const s = snap({ ...army(), antigravity, mailbox: box, settings: { groupBy: 'none' } });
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
  const s = snap({ codex, claude: [], settings: { groupBy: 'none', people: { [SGT_A]: { reportsTo: COLONEL } } } });
  const line = edgeTo(s, SGT_A);
  assert.equal(line.from, COLONEL);
  assert.equal(line.active, 'up');
  assert.ok(s.events.some((e) => e.kind === 'report' && e.from === SGT_A && e.to === COLONEL));
});

test('the relay coordinator and its workers hang under the relay unless the person moves them', () => {
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  box.tasks[0].workers = [{ id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null }];
  const people = { [CLAUDE_SGT]: { label: 'Sergeant Claude Code', role: 'coordinator' }, relay: { label: 'Pleni relay' } };
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', titles: 'military', people } });
  assert.equal(node(s, CLAUDE_SGT).parent, 'relay');
  assert.equal(node(s, CLAUDE_SGT).rank, 'Sergeant');
  assert.equal(node(s, 'relay').title, 'Pleni relay');
  assert.equal(node(s, 'mailbox:T-1/W1').parent, CLAUDE_SGT);
  const moved = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', people: { [CLAUDE_SGT]: { reportsTo: COLONEL } } } });
  assert.equal(node(moved, CLAUDE_SGT).parent, COLONEL);
});

test('a coordinator put right under its planner stays below the relay, which sits between them', () => {
  const box = mailbox({ hq: { projects: [] }, relay: relayState({ coordinatorKey: CLAUDE_SGT, plannerKey: SGT_CLAUDE }) });
  box.tasks[0].workers = [{ id: 'W1', state: 'running', model: null, startedAt: NOW - MIN, finishedAt: null, worktree: null }];
  const people = { [CLAUDE_SGT]: { label: 'Sergeant Claude Code', reportsTo: SGT_CLAUDE }, relay: { label: 'Pleni relay' } };
  const s = snap({ ...army(), mailbox: box, settings: { groupBy: 'none', people } });
  assert.equal(node(s, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(s, CLAUDE_SGT).parent, 'relay', 'planner -> relay -> coordinator');
  assert.equal(node(s, CLAUDE_SGT).placement, 'manual', 'it is still the person\'s choice');
  assert.equal(node(s, 'mailbox:T-1/W1').parent, CLAUDE_SGT, 'the worker stays under the coordinator');
  assert.deepEqual(s.edges.filter((e) => e.kind === 'mailbox').map((e) => [e.from, e.to]), [[SGT_CLAUDE, 'relay'], ['relay', CLAUDE_SGT]]);
  const byPeople = snap({
    ...army(),
    mailbox: mailbox({ relay: relayState({ coordinatorKey: CLAUDE_SGT }) }),
    settings: { groupBy: 'none', people: { ...people, relay: { label: 'Pleni relay', reportsTo: SGT_CLAUDE } } },
  });
  assert.equal(node(byPeople, 'relay').parent, SGT_CLAUDE);
  assert.equal(node(byPeople, CLAUDE_SGT).parent, 'relay');
  const home = snap({ ...army(), mailbox: mailbox({ relay: relayState({ coordinatorKey: CLAUDE_SGT }) }), settings: { groupBy: 'none', people: { [CLAUDE_SGT]: { reportsTo: 'you' } } } });
  assert.equal(node(home, 'relay').parent, 'you');
  assert.equal(node(home, CLAUDE_SGT).parent, 'you');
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
  const off = { openTerminal: false, newAgent: false, send: false, answers: false, dispatchTask: false, relay: false };
  assert.deepEqual(build(undefined), off);
  assert.deepEqual(build({ openTerminal: true }), { ...off, openTerminal: true });
  assert.deepEqual(build({ newAgent: true }), { ...off, newAgent: true });
  assert.deepEqual(build({ send: true }), { ...off, send: true });
  assert.deepEqual(build({ answers: true }), { ...off, answers: true });
  assert.deepEqual(build({ dispatchTask: true }), { ...off, dispatchTask: true });
  assert.deepEqual(build({ relay: true }), { ...off, relay: true });
  assert.deepEqual(build({ openTerminal: 'yes', newAgent: {}, send: 'yes', answers: 'on', dispatchTask: 'yes', rollover: true, teleport: true }), off);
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

test('memory gives the numbers for a main session, and helpers keep null', () => {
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
  assert.deepEqual(node(s, full).memory, { used: 680000, size: 780000, percent: 87, squeezes: 3, squeezesAtLeast: false, squeezedAt: NOW - HOUR });
  assert.equal('rollSoon' in node(s, full), false);
  assert.equal(node(s, fresh).memory.percent, null, 'no size known yet');
  assert.equal(node(s, `${full}/a1b2c3d4e5f60001`).memory, null, 'helpers keep null');
  assert.deepEqual(node(s, thread).memory, { used: 200000, size: 272000, percent: 74, squeezes: 2, squeezesAtLeast: true, squeezedAt: null });
  assert.equal(node(snap({ claude: [session(fresh)] }), fresh).memory, null, 'a source without numbers');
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

test('a session with no folder and no parent key takes the project ids of the boss the person gave it', () => {
  const colonel = 'codex:dddddddd-0000-4000-8000-000000000012';
  const sergeant = 'codex:dddddddd-0000-4000-8000-000000000013';
  const s = snap({
    settings: {
      projectList: [APP, BETA],
      groupBy: 'none',
      people: { [sergeant]: { reportsTo: colonel } },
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
  assert.deepEqual(node(s, 'project:App').projectIds, []);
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

function toolSnap({ settings = {}, claude = [], codex = [], grok, grokbot, antigravity, mailbox = null } = {}) {
  const found = (root, sessions) => (sessions === null ? null : { ok: true, error: null, root, sessions });
  return buildSnapshot({
    now: NOW,
    settings: cleanSettings({ toolTiles: true, ...settings }),
    claude: found('/home/ada/.claude', claude),
    codex: found('/home/ada/.codex', codex),
    grok,
    grokbot,
    antigravity,
    mailbox,
  });
}

test('AI tool tiles: each tool that is on and found has a tile under you, with its sessions under it', () => {
  const s = toolSnap({
    ...cast(),
    settings: { groupBy: 'project' },
    grok: { ok: true, error: null, root: '/home/ada/.grok', sessions: [session(GROK, { title: 'Docs pass', model: 'grok-4.7' })] },
    grokbot: {
      ok: true,
      error: null,
      root: '/home/ada/.config/Grok Bot',
      sessions: [session(GROKBOT, { title: 'Release helper', cwd: null, model: null, entrypoint: 'grok-bot-desktop' })],
    },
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
    ['tool:grok', 'Grok', 'grok', 'you', '1 session'],
    ['tool:grokbot', 'Grok Bot', 'grokbot', 'you', '1 session'],
  ]);
  assert.equal(node(s, GROK).parent, 'tool:grok');
  assert.equal(node(s, GROK).modelLabel, 'Grok 4.7');
  assert.deepEqual(s.sources.grok, { enabled: true, ok: true, error: null, count: 1 });
  assert.equal(node(s, GROKBOT).parent, 'tool:grokbot');
  assert.equal(node(s, GROKBOT).platform, 'grokbot');
  assert.equal(node(s, GROKBOT).modelLabel, null);
  assert.deepEqual(s.sources.grokbot, { enabled: true, ok: true, error: null, count: 1 });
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
  const s = snap({ ...cast(), settings: { projectList: [ALPHA_PROJ, BETA_PROJ] } });
  assert.equal(s.toolTiles, false);
  assert.equal(s.nodes.some((n) => n.kind === 'tool'), false);
  assert.equal(node(s, LEAD).parent, 'project:alpha');
});

test('AI tool tiles: the mailbox chain still goes planner, relay, coordinator', () => {
  const s = toolSnap({ ...cast(), mailbox: mailbox({ hq: { projects: [] }, relay: relayState({ plannerKey: PLANNER }) }), settings: { sources: { mailbox: { enabled: true } } } });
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

test('strict Pleni projects: unconfigured folders hang directly under you with no auto project tiles', () => {
  const s = buildSnapshot({
    now: NOW,
    settings: cleanSettings({}),
    claude: { ok: true, error: null, root: '/home/ada/.claude', sessions: [session(LEAD, { cwd: '/home/ada/code/alpha' }), session(OTHER, { cwd: '/home/ada/code/beta' })] },
    codex: { ok: true, error: null, root: '/home/ada/.codex', sessions: [session(PLANNER, { cwd: '/home/ada/code/gamma' })] },
  });
  assert.equal(s.nodes.some((n) => n.kind === 'project'), false);
  assert.equal(node(s, LEAD).parent, 'you');
  assert.equal(node(s, OTHER).parent, 'you');
  assert.equal(node(s, PLANNER).parent, 'you');
});

test('strict Pleni projects: configured projectList creates tiles under you even with zero sessions', () => {
  const emptyProj = { id: 'projempty1', name: 'Empty App', folders: [{ path: '/home/ada/code/empty', label: null }], repos: [] };
  const s = snap({
    settings: { projectList: [APP, emptyProj] },
    claude: [
      session(LEAD, { cwd: '/home/ada/code/app/web' }),
      session(OTHER, { cwd: '/home/ada/code/unlisted' }),
    ],
  });
  assert.equal(node(s, 'project:App').parent, 'you');
  assert.equal(node(s, 'project:App').subtitle, '1 session');
  assert.equal(node(s, LEAD).parent, 'project:App');
  assert.equal(node(s, 'project:Empty App').parent, 'you');
  assert.equal(node(s, 'project:Empty App').subtitle, 'No sessions now');
  assert.equal(node(s, OTHER).parent, 'you');
  assert.equal(node(s, 'project:unlisted'), undefined);
});

test('manual placement moves any session under a configured project tile or back under you', () => {
  const s = snap({
    settings: {
      projectList: [APP, BETA_PROJ],
      people: {
        [OTHER]: { reportsTo: 'project:App' },
        [LEAD]: { reportsTo: 'you' },
        [PLANNER]: { reportsTo: 'project:missing' },
      },
    },
    claude: [
      session(LEAD, { cwd: '/home/ada/code/app/web' }),
      session(OTHER, { cwd: '/home/ada/elsewhere' }),
    ],
    codex: [
      session(PLANNER, { cwd: '/home/ada/elsewhere' }),
    ],
  });
  assert.equal(node(s, OTHER).parent, 'project:App');
  assert.equal(node(s, OTHER).placement, 'manual');
  assert.equal(node(s, 'project:App').subtitle, '1 session');
  assert.equal(node(s, LEAD).parent, 'you');
  assert.equal(node(s, LEAD).placement, 'manual');
  assert.equal(node(s, PLANNER).parent, 'you');
  assert.equal(node(s, PLANNER).placement, 'auto');
});

test('buildSnapshot exposes mapDensity from settings', () => {
  const def = buildSnapshot({ now: NOW, settings: cleanSettings({}) });
  assert.equal(def.mapDensity, 'detailed');
  const compact = buildSnapshot({ now: NOW, settings: cleanSettings({ mapDensity: 'compact' }) });
  assert.equal(compact.mapDensity, 'compact');
});

test('relay _worktrees/claude/<taskId>/<repoName> resolves repo name, projectIds, and github', (t) => {
  const dir = tempDir(t);
  const repoDir = path.join(dir, 'widget');
  const wtAdmin = path.join(repoDir, '.git', 'worktrees', 'T-20261130-01-widget');
  fs.mkdirSync(wtAdmin, { recursive: true });
  fs.writeFileSync(path.join(repoDir, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/ada/widget.git\n');
  fs.writeFileSync(path.join(wtAdmin, 'commondir'), '../..\n');
  const treeDir = path.join(dir, '_worktrees', 'claude', 'T-20261130-01-widget', 'widget');
  fs.mkdirSync(treeDir, { recursive: true });
  fs.writeFileSync(path.join(treeDir, '.git'), `gitdir: ${wtAdmin}\n`);

  assert.equal(projectName(treeDir), 'widget');
  const s = snap({
    settings: { projectList: [{ id: 'projwidget1', name: 'Widget', folders: [{ path: repoDir, label: 'Core' }], repos: [] }] },
    claude: [session(LEAD, { cwd: treeDir })],
  });
  const lead = node(s, LEAD);
  assert.deepEqual(lead.projectIds, ['projwidget1']);
  assert.equal(lead.github, 'ada/widget');
  assert.deepEqual(s.projects[0].repos, [{ repo: 'ada/widget', label: 'Core' }]);
  assert.equal(JSON.stringify(s.projects).includes(repoDir), false);
});

test('helper sub-agent without cwd inherits github from parent session', () => {
  const s = snap({
    claude: [
      session(LEAD, { github: 'ada/widget', cwd: '/home/ada/widget' }),
      session(HELPER, { kind: 'agent', parentKey: LEAD, cwd: null, github: null }),
    ],
  });
  assert.equal(node(s, HELPER).github, 'ada/widget');
});

test('cross-tool CLI workers launched via shell hang under their lead, light edges, and lift working state', () => {
  const WT = '/home/ada/code/alpha/.claude/worktrees/bank-feed';
  const W1_ID = 'bbbbbbbb-0000-4000-8000-0000000000c1';
  const W2_ID = 'bbbbbbbb-0000-4000-8000-0000000000c2';
  const W1 = `codex:${W1_ID}`;
  const W2 = `codex:${W2_ID}`;
  const tSpawn = NOW - MIN;
  const tResume = NOW - 3 * MIN;
  const claude = [
    session(LEAD, {
      title: 'Lead · Coastmark',
      status: 'ready',
      lastAt: NOW - 4 * MIN,
      shellSpawns: [
        { tool: 'codex', targetId: null, cwd: WT, at: tSpawn, endAt: null },
        { tool: 'codex', targetId: W2_ID, cwd: WT, at: tResume, endAt: NOW - 10000 },
      ],
    }),
  ];
  const codex = [
    session(W1, { title: 'Astra · Bank Feed', cwd: WT, startedAt: tSpawn + 5000, lastAt: NOW - 5000, status: 'working', lastText: 'Writing tests.' }),
    session(W2, { title: 'Astra · Fix Retry', cwd: '/home/ada/elsewhere', startedAt: NOW - 40 * MIN, lastAt: NOW - 10000, status: 'ready', lastText: 'Fixed retry.' }),
    session(PLANNER, { title: 'Unrelated codex session', cwd: WT, startedAt: NOW - 20 * MIN, status: 'ready' }),
  ];
  const s = snap({ claude, codex, settings: { groupBy: 'none' } });
  const w1 = node(s, W1);
  const w2 = node(s, W2);
  assert.equal(w1.parent, LEAD, 'round 1 codex exec links by cwd and start window');
  assert.equal(w1.kind, 'agent');
  assert.equal(w2.parent, LEAD, 'round 2+ codex exec resume links by exact thread id');
  assert.equal(w2.kind, 'agent');
  assert.equal(node(s, PLANNER).parent, 'you', 'outside start window stays loose');
  assert.equal(node(s, LEAD).status, 'working', 'working shell worker lifts idle/ready lead');
  assert.equal(edgeTo(s, W1).active, 'down');
  assert.equal(edgeTo(s, W2).active, 'up');

  // Manual placement overrides auto-linking, and Node keys stay unchanged.
  const manual = snap({
    claude,
    codex,
    settings: { groupBy: 'none', people: { [W1]: { reportsTo: 'you' } } },
  });
  assert.equal(node(manual, W1).parent, 'you');
  assert.equal(node(manual, W1).placement, 'manual');
  assert.equal('shellSpawns' in node(s, LEAD), false);
});

test('unnamed HQ orchestrator and mailbox coordinators get readable role names and ranks automatically', () => {
  const ORCH_KEY = 'codex:dddddddd-0000-4000-8000-000000000091';
  const HQ_COORD = 'claude:dddddddd-0000-4000-8000-000000000092';
  const BOX_COORD = 'claude:dddddddd-0000-4000-8000-000000000093';
  const box = {
    ok: true,
    error: null,
    root: '/home/ada/mailboxes/hq',
    name: 'hq',
    tasks: [],
    events: [],
    notes: [],
    relay: { running: true, paused: false, halted: false, coordinatorKey: HQ_COORD, plannerKey: ORCH_KEY, lastAt: NOW - 5000, pausedAt: null, haltReason: null, alerts: null },
    hq: {
      projects: [
        {
          id: 'claude',
          name: 'Claude Code',
          mailbox: {
            ok: true,
            error: null,
            root: '/home/ada/mailboxes/claude',
            name: 'claude',
            tasks: [],
            events: [],
            notes: [],
            relay: { running: true, paused: false, halted: false, coordinatorKey: BOX_COORD, lastAt: NOW - 5000, pausedAt: null, haltReason: null, alerts: null },
          },
        },
      ],
      skipped: [],
    },
  };
  const s = snap({
    codex: [session(ORCH_KEY, { title: null })],
    claude: [session(HQ_COORD, { title: null }), session(BOX_COORD, { title: null })],
    mailbox: box,
    settings: { groupBy: 'none', titles: 'military' },
  });
  assert.equal(node(s, ORCH_KEY).title, 'HQ orchestrator');
  assert.equal(node(s, ORCH_KEY).named, true);
  assert.equal(node(s, ORCH_KEY).role, 'superintendent');
  assert.equal(node(s, ORCH_KEY).rank, 'Colonel');
  assert.equal(node(s, HQ_COORD).title, 'HQ coordinator');
  assert.equal(node(s, HQ_COORD).named, true);
  assert.equal(node(s, HQ_COORD).role, 'coordinator');
  assert.equal(node(s, HQ_COORD).rank, 'Sergeant');
  assert.equal(node(s, BOX_COORD).title, 'Claude Code coordinator');
  assert.equal(node(s, BOX_COORD).role, 'coordinator');

  // Explicit People labels keep winning.
  const custom = snap({
    codex: [session(ORCH_KEY, { title: null })],
    claude: [session(HQ_COORD, { title: 'My HQ lead' }), session(BOX_COORD, { title: null })],
    mailbox: box,
    settings: { groupBy: 'none', people: { [ORCH_KEY]: { label: 'Main planner' } } },
  });
  assert.equal(node(custom, ORCH_KEY).title, 'Main planner');
  assert.equal(node(custom, HQ_COORD).title, 'My HQ lead');
});

test('worktree folder slice fills subtitle when Git branch is missing', () => {
  const s = snap({
    settings: { groupBy: 'none' },
    claude: [
      session(LEAD, { branch: null, cwd: '/home/ada/code/app/.claude/worktrees/oauth-fix' }),
      session(OTHER, { branch: null, cwd: '/home/ada/_worktrees/claude/T-20261201-01-bank-feed/coastmark' }),
      session(PLANNER, { branch: null, cwd: '/home/ada/_worktrees/billing-v2' }),
      session(GROK, { branch: null, cwd: '/home/ada/code/app' }),
    ],
  });
  assert.equal(node(s, LEAD).subtitle, 'oauth-fix');
  assert.equal(node(s, OTHER).subtitle, 'T-20261201-01-bank-feed');
  assert.equal(node(s, PLANNER).subtitle, 'billing-v2');
  assert.equal(node(s, GROK).subtitle, null);
});

test('_worktrees/<lab>/<slice> resolves repository, project tile, and slice instead of the lab folder name', (t) => {
  const dir = tempDir(t);
  const repoDir = path.join(dir, 'milepost');
  const repoGitWt = path.join(repoDir, '.git', 'worktrees', 'agent-install-s6');
  fs.mkdirSync(repoGitWt, { recursive: true });
  const wtDir = path.join(dir, '_worktrees', 'codex', 'agent-install-s6');
  fs.mkdirSync(path.join(wtDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(wtDir, '.git'), `gitdir: ${repoGitWt}\n`);

  const claudeWt = path.join(dir, '_worktrees', 'claude', 'uiux-slice');
  fs.mkdirSync(path.join(repoDir, '.git', 'worktrees', 'uiux-slice'), { recursive: true });
  fs.mkdirSync(path.join(claudeWt, 'release'), { recursive: true });
  fs.writeFileSync(path.join(claudeWt, '.git'), `gitdir: ${path.join(repoDir, '.git', 'worktrees', 'uiux-slice')}\n`);

  assert.equal(projectName(wtDir), 'milepost');
  assert.equal(projectName(path.join(wtDir, 'src')), 'milepost');
  assert.equal(projectName(path.join(claudeWt, 'release')), 'milepost');
  // Removed worktree under a lab folder falls back to the slice name, never 'codex'.
  assert.equal(projectName(path.join(dir, '_worktrees', 'codex', 'gone-slice', 'src')), 'gone-slice');

  const MILEPOST_PROJ = { id: 'projmile01', name: 'Milepost', folders: [{ path: repoDir, label: null }], repos: [] };
  const s = snap({
    settings: { projectList: [MILEPOST_PROJ] },
    codex: [session(PLANNER, { cwd: wtDir, branch: null, status: 'working' })],
    claude: [session(LEAD, { cwd: path.join(claudeWt, 'release'), branch: null, status: 'working' })],
  });
  assert.equal(node(s, PLANNER).project, 'milepost');
  assert.deepEqual(node(s, PLANNER).projectIds, ['projmile01']);
  assert.equal(node(s, PLANNER).parent, 'project:Milepost');
  assert.equal(node(s, PLANNER).subtitle, 'agent-install-s6');
  assert.equal(node(s, LEAD).project, 'milepost');
  assert.deepEqual(node(s, LEAD).projectIds, ['projmile01']);
  assert.equal(node(s, LEAD).parent, 'project:Milepost');
  assert.equal(node(s, LEAD).subtitle, 'uiux-slice');
});

test('runcodex.sh slice spawns and Git-Bash drive paths attach multi-round Astra workers under their lead', () => {
  const W1 = 'codex:eeeeeeee-0000-4000-8000-000000000081';
  const W2 = 'codex:eeeeeeee-0000-4000-8000-000000000082';
  const W3 = 'codex:eeeeeeee-0000-4000-8000-000000000083';
  const t1 = NOW - 15 * MIN;
  const t2 = NOW - 4 * MIN;
  const t3 = NOW - MIN;
  const claude = [
    session(LEAD, {
      title: 'Lead: Agent Install S6',
      cwd: 'C:\\Users\\ada\\_worktrees\\claude\\uiux-rel',
      status: 'ready',
      shellSpawns: [
        { tool: 'codex', targetId: null, cwd: 'C:\\Users\\ada\\_worktrees\\claude\\uiux-rel', slice: 'agent-install-s6', at: t1, endAt: t1 + 5 * MIN },
        { tool: 'codex', targetId: null, cwd: 'C:\\Users\\ada\\_worktrees\\claude\\uiux-rel', slice: 'agent-install-s6', at: t2, endAt: null },
        { tool: 'codex', targetId: null, cwd: '/c/Users/ada/_worktrees/codex/s4', at: t3, endAt: null },
      ],
    }),
  ];
  const codex = [
    session(W1, { title: 'Astra · agent-install-s6', cwd: 'C:\\Users\\ada\\_worktrees\\codex\\agent-install-s6', branch: 'codex/agent-install-s6', startedAt: t1 + 4000, lastAt: t1 + 5 * MIN, status: 'ready' }),
    session(W2, { title: 'Astra · agent-install-s6 #2', cwd: 'C:\\Users\\ada\\_worktrees\\codex\\agent-install-s6', branch: 'codex/agent-install-s6', startedAt: t2 + 105_000, lastAt: NOW - 5000, status: 'working' }),
    session(W3, { title: 'Astra · s4', cwd: 'C:\\Users\\ada\\_worktrees\\codex\\s4', branch: 'codex/s4', startedAt: t3 + 2000, lastAt: NOW - 2000, status: 'working' }),
  ];
  const s = snap({ claude, codex, settings: { groupBy: 'none' } });
  assert.equal(node(s, W1).parent, LEAD, 'round 1 runcodex.sh matches by slice across lab worktree');
  assert.equal(node(s, W2).parent, LEAD, 'round 2 runcodex.sh matches within 120s window');
  assert.equal(node(s, W3).parent, LEAD, 'Git-Bash /c/... path matches C:\\... worker cwd');
  assert.equal(node(s, LEAD).status, 'working');
});

test('synthesizes background and --ephemeral CLI workers when no transcript file exists, without stealing persisted sessions', () => {
  const KALSHI = '/home/ada/code/kalshi_btc_better';
  const tStart = NOW - 9 * MIN;
  const antigravity = [
    session(AGY, {
      title: 'Gemini Kalshi lead',
      cwd: KALSHI,
      model: 'gemini-4-carbon-high',
      status: 'idle',
      lastAt: tStart,
      shellSpawns: [
        {
          tool: 'codex',
          targetId: null,
          cwd: KALSHI,
          model: 'gpt-6.3-astra',
          effort: 'max',
          ephemeral: true,
          label: 'Astra 6.3 max-effort Round 5 review',
          at: tStart,
          endAt: null,
        },
      ],
    }),
  ];
  // An unrelated persisted Codex session in the same folder started 10s later must NOT be stolen by --ephemeral
  const codex = [
    session(PLANNER, {
      title: 'Interactive Kalshi planner',
      cwd: KALSHI,
      model: 'gpt-6.2-sol',
      startedAt: tStart + 10_000,
      lastAt: NOW - MIN,
      status: 'ready',
    }),
  ];

  const s = snap({ antigravity, codex, settings: { groupBy: 'none' } });
  assert.equal(node(s, PLANNER).parent, 'you', 'ephemeral spawn does not steal persisted session');

  const synth = s.nodes.find((n) => n.key.startsWith('codex:') && n.key.includes('/spawn-'));
  assert.ok(synth, 'synthetic Astra worker node appears on the map');
  assert.equal(synth.parent, AGY);
  assert.equal(synth.platform, 'codex');
  assert.equal(synth.kind, 'agent');
  assert.equal(synth.status, 'working');
  assert.equal(synth.readOnly, true);
  assert.equal(synth.entrypoint, 'ephemeral cli');
  assert.equal(synth.title, 'Astra 6.3 max-effort Round 5 review');
  assert.equal(synth.model, 'gpt-6.3-astra');
  assert.equal(synth.modelLabel, 'GPT-6.3 Astra');
  assert.equal(synth.tier, 'senior');
  assert.equal(synth.effort, 'max');
  assert.equal(synth.project, 'kalshi_btc_better');
  assert.equal(node(s, AGY).status, 'working', 'running background CLI worker lifts quiet Gemini parent to working');

  // Once finished, status becomes done (or error) and reports back up
  const finished = snap({
    antigravity: [
      {
        ...antigravity[0],
        shellSpawns: [{ ...antigravity[0].shellSpawns[0], endAt: NOW - 10_000 }],
      },
    ],
    settings: { groupBy: 'none' },
  });
  const doneWorker = finished.nodes.find((n) => n.key === synth.key);
  assert.ok(doneWorker, 'key stays deterministic across polls');
  assert.equal(doneWorker.status, 'done');
  assert.equal(edgeTo(finished, synth.key).active, 'up');

  // content = 'none' hides prompt/command labels on synthetic workers
  const quiet = snap({ antigravity, settings: { groupBy: 'none', content: 'none' } });
  const quietWorker = quiet.nodes.find((n) => n.key === synth.key);
  assert.equal(quietWorker.named, false);
  assert.equal(quietWorker.activity.detail, null);

  // A long-running background CLI worker (>15 min) stays working while its parent session is still active
  const longRun = snap({
    antigravity: [
      {
        ...antigravity[0],
        lastAt: NOW - MIN,
        shellSpawns: [{ ...antigravity[0].shellSpawns[0], at: NOW - 25 * MIN, endAt: null }],
      },
    ],
    settings: { groupBy: 'none' },
  });
  const longWorker = longRun.nodes.find((n) => n.key.includes('/spawn-'));
  assert.equal(longWorker.status, 'working');
});

test('nodes carry spawnedBy and spawnedByTitle even when reparented or when the spawner is archived or unlisted', () => {
  const ARCHIVED_LEAD = 'claude:aaaaaaaa-0000-4000-8000-000000000099';
  const ORPHAN = 'claude:aaaaaaaa-0000-4000-8000-000000000098';
  const MISSING_PARENT = 'claude:aaaaaaaa-0000-4000-8000-000000000097';
  const s = snap({
    claude: [
      session(LEAD, { title: 'Billing API refactor' }),
      session(HELPER, { parentKey: LEAD, kind: 'agent', title: 'Refund tests' }),
      session(ARCHIVED_LEAD, { title: 'Retired coordinator', archived: true }),
      session(OTHER, { parentKey: ARCHIVED_LEAD, kind: 'session', title: 'Active side-session' }),
      session(ORPHAN, { parentKey: MISSING_PARENT, parentTitle: 'Old sprint lead', kind: 'session', title: 'Follow-up lead' }),
    ],
    settings: {
      groupBy: 'none',
      people: { [HELPER]: { reportsTo: 'you' } },
    },
  });
  assert.equal(node(s, LEAD).spawnedBy, null);
  assert.equal(node(s, LEAD).spawnedByTitle, null);
  assert.equal(node(s, HELPER).parent, 'you', 'manual placement wins on the map');
  assert.equal(node(s, HELPER).spawnedBy, LEAD);
  assert.equal(node(s, HELPER).spawnedByTitle, 'Billing API refactor');
  assert.equal(node(s, OTHER).parent, 'you', 'archived parent stays off the map');
  assert.equal(node(s, OTHER).spawnedBy, ARCHIVED_LEAD);
  assert.equal(node(s, OTHER).spawnedByTitle, 'Retired coordinator');
  assert.equal(node(s, ORPHAN).spawnedBy, MISSING_PARENT);
  assert.equal(node(s, ORPHAN).spawnedByTitle, 'Old sprint lead');
});

test('shell worker matching prefers live leads over archived leads and matches worktree subdirectories', () => {
  const ARCHIVED_LEAD = 'claude:aaaaaaaa-0000-4000-8000-000000000071';
  const W_RESUMED = 'codex:eeeeeeee-0000-4000-8000-000000000072';
  const W_SUBDIR = 'codex:eeeeeeee-0000-4000-8000-000000000073';
  const W_ARCHIVED_ONLY = 'codex:eeeeeeee-0000-4000-8000-000000000074';
  const t1 = NOW - 8 * MIN;
  const t2 = NOW - 4 * MIN;
  const t3 = NOW - 2 * MIN;
  const wtRoot = '/home/ada/_worktrees/claude/oauth-fix';
  const wtSub = '/home/ada/_worktrees/claude/oauth-fix/packages/web/src';

  const claude = [
    session(ARCHIVED_LEAD, {
      title: 'Old archived lead',
      cwd: wtRoot,
      archived: true,
      shellSpawns: [
        { tool: 'codex', targetId: W_RESUMED.slice(6), cwd: wtRoot, at: t1 + 5000, endAt: t1 + 20_000 },
        { tool: 'codex', targetId: null, cwd: wtRoot, at: t2, endAt: t2 + 10_000 },
        { tool: 'codex', targetId: null, cwd: '/home/ada/_worktrees/claude/retired-slice', at: t3, endAt: t3 + 10_000 },
      ],
    }),
    session(LEAD, {
      title: 'Live oauth lead',
      cwd: wtSub,
      status: 'ready',
      shellSpawns: [
        { tool: 'codex', targetId: W_RESUMED.slice(6), cwd: wtRoot, at: t1, endAt: null },
        { tool: 'codex', targetId: null, cwd: wtSub, at: t2 + 1000, endAt: null },
      ],
    }),
  ];
  const codex = [
    session(W_RESUMED, { title: 'Resumed Astra', cwd: wtRoot, startedAt: t1 - 60_000, lastAt: NOW - 10_000, status: 'working' }),
    session(W_SUBDIR, { title: 'Subdir Astra', cwd: wtRoot, startedAt: t2 + 3000, lastAt: NOW - 5000, status: 'working' }),
    session(W_ARCHIVED_ONLY, { title: 'Retired Astra', cwd: '/home/ada/_worktrees/claude/retired-slice', startedAt: t3 + 2000, lastAt: NOW - 30_000, status: 'ready' }),
  ];

  const s = snap({ claude, codex, settings: { groupBy: 'none' } });
  assert.equal(node(s, W_RESUMED).parent, LEAD, 'live lead beats archived lead even with an earlier resume timestamp');
  assert.equal(node(s, W_RESUMED).spawnedBy, LEAD);
  assert.equal(node(s, W_RESUMED).spawnedByTitle, 'Live oauth lead');
  assert.equal(node(s, W_SUBDIR).parent, LEAD, 'lead running from a worktree subdir matches worker at worktree root');
  assert.equal(node(s, W_SUBDIR).spawnedBy, LEAD);
  assert.equal(node(s, W_ARCHIVED_ONLY).parent, 'you', 'archived-only spawner stays off the map');
  assert.equal(node(s, W_ARCHIVED_ONLY).spawnedBy, ARCHIVED_LEAD, 'still records which archived lead spawned it');
  assert.equal(node(s, W_ARCHIVED_ONLY).spawnedByTitle, 'Old archived lead');
});

test('flags active working sessions from different chains sharing the exact same folder, without exposing paths', () => {
  const LEAD_A = 'claude:aaaaaaaa-0000-4000-8000-000000000081';
  const SUB_A = `${LEAD_A}/sub1`;
  const LEAD_B = 'codex:bbbbbbbb-0000-4000-8000-000000000082';
  const SUB_B = 'codex:cccccccc-0000-4000-8000-000000000083';
  const IDLE_C = 'claude:dddddddd-0000-4000-8000-000000000084';
  const RO_D = 'claude:eeeeeeee-0000-4000-8000-000000000085';
  const SHARED = '/home/ada/projects/acme';
  const OTHER_WT = '/home/ada/_worktrees/acme-fix';

  const s = snap({
    settings: { groupBy: 'none', watchOnly: true },
    claude: [
      session(LEAD_A, { title: 'Lead A', cwd: SHARED, status: 'working' }),
      session(SUB_A, { title: 'Helper A', parentKey: LEAD_A, kind: 'agent', cwd: SHARED, status: 'working' }),
      session(IDLE_C, { title: 'Idle C', cwd: SHARED, status: 'ready' }),
      session(RO_D, { title: 'Read-only D', cwd: SHARED, status: 'working', readOnly: true }),
    ],
    codex: [
      session(LEAD_B, { title: 'Lead B', cwd: OTHER_WT, status: 'ready' }),
      session(SUB_B, { title: 'Worker B', parentKey: LEAD_B, kind: 'agent', cwd: SHARED, status: 'working' }),
    ],
  });

  assert.equal(s.watchOnly, true);
  // Lead A and Helper A are in the same chain (A), while Worker B is in chain B — all working in SHARED.
  assert.deepEqual(node(s, LEAD_A).conflicts, [SUB_B]);
  assert.deepEqual(node(s, SUB_A).conflicts, [SUB_B]);
  assert.deepEqual(node(s, SUB_B).conflicts, [LEAD_A, SUB_A]);
  // Idle, read-only, and Lead B (rolled-up working only because its child is working, different cwd) have no conflicts.
  assert.deepEqual(node(s, LEAD_B).conflicts, []);
  assert.deepEqual(node(s, IDLE_C).conflicts, []);
  assert.deepEqual(node(s, RO_D).conflicts, []);
  // Privacy: no raw folder path leaks into the snapshot JSON.
  assert.equal(JSON.stringify(s).includes(SHARED), false);
});
