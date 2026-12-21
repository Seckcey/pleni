import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULTS,
  PROJECT_LIMITS,
  cleanProjectList,
  cleanSettings,
  configDir,
  isNodeKey,
  isRelayKey,
  loadSettings,
  resolveRoots,
  saveSettings,
  settingsFile,
} from '../src/config.js';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pleni-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const UUID = '0f8e2c4a-1b3d-4e5f-8a9b-0c1d2e3f4a5b';

test('defaults are complete and frozen', () => {
  assert.equal(DEFAULTS.version, 1);
  assert.equal(DEFAULTS.port, 8790);
  assert.equal(DEFAULTS.groupBy, 'project');
  assert.equal(DEFAULTS.mapDensity, 'detailed');
  assert.ok(Object.isFrozen(DEFAULTS));
  assert.ok(Object.isFrozen(DEFAULTS.sources.mailbox));
  assert.ok(Object.isFrozen(DEFAULTS.modelTiers.senior));
  assert.ok(Object.isFrozen(DEFAULTS.orchestrator));
  assert.deepEqual(DEFAULTS.sources.mailbox, { enabled: true, root: null });
  assert.deepEqual(DEFAULTS.actions, { answers: false });
  assert.deepEqual(DEFAULTS.models, { edit: true });
  assert.deepEqual(DEFAULTS.orchestrator, {
    plannerModel: 'gpt-5.4',
    plannerEffort: 'high',
    coordinatorModel: 'gpt-5.4',
    coordinatorEffort: 'high',
  });
  assert.equal('chain' in DEFAULTS, false);
  assert.equal('rollSoon' in DEFAULTS, false);
  assert.equal('codexCloud' in DEFAULTS, false);
});

test('cleanSettings fills in defaults for empty or wrong input', () => {
  for (const raw of [undefined, null, {}, [], 'settings', 42]) {
    assert.deepEqual(cleanSettings(raw), DEFAULTS);
  }
});

test('cleanSettings returns a fresh copy that can be changed', () => {
  const settings = cleanSettings({});
  settings.window.activeMinutes = 99;
  settings.modelTiers.senior.push('new');
  settings.remote.hosts.push('box.example.ts.net');
  assert.equal(DEFAULTS.window.activeMinutes, 10);
  assert.deepEqual(DEFAULTS.modelTiers.senior, ['opus', 'fable', 'astra']);
  assert.deepEqual(DEFAULTS.remote.hosts, []);
});

test('cleanSettings keeps good values', () => {
  const root = path.resolve(os.tmpdir(), 'claude-root');
  const raw = {
    version: 1,
    port: 9100,
    displayName: 'Ada',
    titles: 'military',
    content: 'none',
    groupBy: 'none',
    mapDensity: 'compact',
    toolTiles: true,
    watchOnly: true,
    window: { activeMinutes: 15, recentHours: 48, staleMinutes: 60 },
    showReviewers: true,
    modelTiers: { senior: ['opus'], junior: [] },
    sources: {
      claude: { enabled: false, root, roots: [{ path: path.resolve(os.tmpdir(), 'claude-api'), label: 'Console (API credits)', billing: 'api' }] },
      claudeDesktop: { enabled: true, root: null },
      codex: { enabled: true, root: null },
      grok: { enabled: true, root: null },
      grokbot: { enabled: false, root: null },
      antigravity: { enabled: false, root: null },
      mailbox: { enabled: false, root },
    },
    people: { you: { label: 'Ada' }, [`claude:${UUID}`]: { label: 'Builder', role: 'coordinator', watch: true, answer: true }, relay: { watch: true } },
    projects: { pleni: { label: 'Pleni', hidden: false } },
    projectList: [{ id: 'abcd1234ef56', name: 'App', folders: [{ path: '/home/ada/code/app', label: 'Web app' }], repos: [{ repo: 'example/app', label: null }] }],
    remote: { hosts: ['box.example.ts.net'], tailscaleUsers: ['ada@example.com'], lan: true, lanAddresses: ['192.168.1.23'] },
    actions: { answers: true },
    send: { mode: 'edit' },
    answers: { waitMinutes: 25 },
    github: { live: true, merge: true, mergeMethod: 'rebase' },
    models: { edit: false },
    alerts: { stoppedMinutes: 20 },
    orchestrator: {
      plannerModel: 'gpt-6.1-astra',
      plannerEffort: 'xhigh',
      coordinatorModel: 'opus',
      coordinatorEffort: 'medium',
    },
  };
  assert.deepEqual(cleanSettings(raw), raw);
});

test('Wi-Fi access is off unless it is turned on with a real true', () => {
  assert.equal(cleanSettings({}).remote.lan, false);
  for (const lan of ['true', 1, null, {}]) assert.equal(cleanSettings({ remote: { lan } }).remote.lan, false);
  assert.equal(cleanSettings({ remote: { lan: true } }).remote.lan, true);
});

test('the chosen Wi-Fi addresses keep only IPv4 addresses, once each, the newest 10', () => {
  const addresses = (lanAddresses) => cleanSettings({ remote: { lanAddresses } }).remote.lanAddresses;
  assert.deepEqual(addresses(['192.168.1.23', ' 10.0.0.5 ', '192.168.1.23', 'fe80::1', '300.1.1.1', 'box.local', 5, null]), ['192.168.1.23', '10.0.0.5']);
  const many = Array.from({ length: 12 }, (_, i) => `192.168.1.${i + 1}`);
  assert.deepEqual(addresses(many), many.slice(2));
  assert.deepEqual(addresses('192.168.1.23'), []);
});

test('the Models page may change Codex settings by default unless turned off with a real false', () => {
  assert.deepEqual(cleanSettings({}).models, { edit: true });
  for (const edit of ['true', 'false', 0, 1, null, {}]) assert.deepEqual(cleanSettings({ models: { edit } }).models, { edit: true });
  assert.deepEqual(cleanSettings({ models: 'on' }).models, { edit: true });
  assert.deepEqual(cleanSettings({ models: { edit: false, extra: 1 } }).models, { edit: false });
  assert.deepEqual(cleanSettings({ models: { edit: true, extra: 1 } }).models, { edit: true });
});

test('alerts: the stopped time stays in range, and only a real true watches a tile', () => {
  assert.deepEqual(cleanSettings({}).alerts, { stoppedMinutes: 15 });
  const minutes = (value) => cleanSettings({ alerts: { stoppedMinutes: value } }).alerts.stoppedMinutes;
  assert.equal(minutes(0), 1);
  assert.equal(minutes(7.6), 8);
  assert.equal(minutes(5000), 1440);
  assert.equal(minutes('30'), 15);
  assert.deepEqual(cleanSettings({ alerts: 'on' }).alerts, { stoppedMinutes: 15 });
  const people = cleanSettings({ people: {
    [`claude:${UUID}`]: { watch: 'yes' },
    relay: { watch: 1 },
    [`codex:${UUID}`]: { watch: true, label: 'Planner' },
  } }).people;
  assert.deepEqual(people, { [`codex:${UUID}`]: { label: 'Planner', watch: true } });
});

test('actions only tracks answers (off unless turned on with a real true) and drops removed action flags', () => {
  const off = { answers: false };
  assert.deepEqual(cleanSettings({}).actions, off);
  for (const value of ['true', 1, null, {}, []]) {
    assert.deepEqual(cleanSettings({ actions: { answers: value } }).actions, off, String(value));
  }
  assert.deepEqual(cleanSettings({ actions: 'on' }).actions, off);
  assert.deepEqual(
    cleanSettings({
      actions: {
        answers: true,
        openTerminal: true,
        rollover: true,
        newAgent: true,
        teleport: true,
        send: true,
        limits: true,
        dispatchTask: true,
        other: true,
      },
    }).actions,
    { answers: true },
  );
});

test('Pleni holds a question 1 to 60 minutes, 10 by default, and only a real true answers for a session', () => {
  assert.deepEqual(cleanSettings({}).answers, { waitMinutes: 10 });
  const minutes = (value) => cleanSettings({ answers: { waitMinutes: value } }).answers.waitMinutes;
  assert.equal(minutes(0), 1);
  assert.equal(minutes(90), 60);
  assert.equal(minutes(12.4), 12);
  assert.equal(minutes('30'), 10);
  const people = cleanSettings({ people: { [`claude:${UUID}`]: { answer: 'yes' }, [`codex:${UUID}`]: { answer: true } } }).people;
  assert.deepEqual(people, { [`codex:${UUID}`]: { answer: true } });
});

test('a message sent from Pleni only reads and answers unless edit is chosen', () => {
  assert.deepEqual(cleanSettings({}).send, { mode: 'read' });
  for (const mode of ['EDIT', 'bypassPermissions', 'write', 1, null, {}]) assert.deepEqual(cleanSettings({ send: { mode } }).send, { mode: 'read' }, String(mode));
  assert.deepEqual(cleanSettings({ send: 'edit' }).send, { mode: 'read' });
  assert.deepEqual(cleanSettings({ send: { mode: 'edit', extra: 1 } }).send, { mode: 'edit' });
});

test('GitHub stays off unless turned on with a real true, and merges one of three known ways', () => {
  const off = { live: false, merge: false, mergeMethod: 'squash' };
  assert.deepEqual(cleanSettings({}).github, off);
  for (const value of ['true', 1, null, {}, []]) {
    assert.deepEqual(cleanSettings({ github: { live: value, merge: value } }).github, off, String(value));
  }
  assert.deepEqual(cleanSettings({ github: 'on' }).github, off);
  assert.deepEqual(cleanSettings({ github: { live: true, other: true } }).github, { ...off, live: true });
  for (const method of ['squash', 'merge', 'rebase']) assert.equal(cleanSettings({ github: { mergeMethod: method } }).github.mergeMethod, method);
  for (const method of ['admin', 'SQUASH', '--squash', 1]) assert.equal(cleanSettings({ github: { mergeMethod: method } }).github.mergeMethod, 'squash', String(method));
});

test('orchestrator keeps valid model and effort choices and legacy removed sections are dropped', () => {
  assert.deepEqual(cleanSettings({}).orchestrator, {
    plannerModel: 'gpt-5.4',
    plannerEffort: 'high',
    coordinatorModel: 'gpt-5.4',
    coordinatorEffort: 'high',
  });
  for (const effort of ['low', 'medium', 'high', 'xhigh']) {
    const out = cleanSettings({ orchestrator: { plannerEffort: effort, coordinatorEffort: effort } }).orchestrator;
    assert.equal(out.plannerEffort, effort);
    assert.equal(out.coordinatorEffort, effort);
  }
  const cleaned = cleanSettings({
    orchestrator: {
      plannerModel: '  gpt-6.0:fast  ',
      plannerEffort: 'extreme',
      coordinatorModel: 'bad model name',
      coordinatorEffort: 99,
      extra: 1,
    },
    chain: [{ match: 'Sergeant', reportsTo: 'you' }],
    rollSoon: { memoryPercent: 80 },
    codexCloud: { live: true },
    sources: { kimi: { enabled: true }, gemini: { enabled: true }, mailbox: { planner: 'x', coordinator: 'y' } },
  });
  assert.deepEqual(cleaned.orchestrator, {
    plannerModel: 'gpt-6.0:fast',
    plannerEffort: 'high',
    coordinatorModel: 'gpt-5.4',
    coordinatorEffort: 'high',
  });
  assert.equal('chain' in cleaned, false);
  assert.equal('rollSoon' in cleaned, false);
  assert.equal('codexCloud' in cleaned, false);
  assert.equal('kimi' in cleaned.sources, false);
  assert.equal('gemini' in cleaned.sources, false);
  assert.deepEqual(cleaned.sources.mailbox, { enabled: true, root: null });
});

test('cleanSettings clamps and rounds numbers', () => {
  const low = cleanSettings({ port: 80, window: { activeMinutes: 0, recentHours: 0, staleMinutes: 1 } });
  assert.equal(low.port, 1024);
  assert.deepEqual(low.window, { activeMinutes: 1, recentHours: 1, staleMinutes: 5 });

  const high = cleanSettings({ port: 70000, window: { activeMinutes: 1000, recentHours: 9999, staleMinutes: 99999 } });
  assert.equal(high.port, 65535);
  assert.deepEqual(high.window, { activeMinutes: 240, recentHours: 720, staleMinutes: 1440 });

  assert.equal(cleanSettings({ port: 8080.6 }).port, 8081);
  assert.equal(cleanSettings({ port: '9000' }).port, 8790);
  assert.equal(cleanSettings({ port: Number.NaN }).port, 8790);
  assert.equal(cleanSettings({ port: Infinity }).port, 8790);
  assert.equal(cleanSettings({ window: { activeMinutes: '5' } }).window.activeMinutes, 10);
});

test('cleanSettings trims and clips text', () => {
  assert.equal(cleanSettings({ displayName: '  Ada  ' }).displayName, 'Ada');
  assert.equal(cleanSettings({ displayName: 'x'.repeat(100) }).displayName, 'x'.repeat(40));
  assert.equal(cleanSettings({ displayName: '   ' }).displayName, 'You');
  assert.equal(cleanSettings({ displayName: 7 }).displayName, 'You');
  assert.equal(cleanSettings({ displayName: 'Ada\n\tLovelace' }).displayName, 'Ada Lovelace');
  // Clipping never splits a character made of two UTF-16 units.
  assert.equal(cleanSettings({ displayName: '\u{1F600}'.repeat(50) }).displayName, '\u{1F600}'.repeat(40));

  const people = cleanSettings({ people: { you: { label: 'y'.repeat(200) } } }).people;
  assert.equal(people.you.label, 'y'.repeat(80));
});

test('cleanSettings drops unknown keys', () => {
  const settings = cleanSettings({
    extra: 1,
    version: 7,
    window: { activeMinutes: 5, extra: 2 },
    modelTiers: { senior: ['opus'], middle: ['x'] },
    sources: { other: { enabled: true }, claude: { enabled: true, extra: 1 } },
    remote: { hosts: [], extra: true },
    people: { you: { label: 'Ada', extra: 1 } },
    projects: { pleni: { hidden: true, extra: 1 } },
  });
  assert.equal(settings.version, 1);
  assert.equal('extra' in settings, false);
  assert.deepEqual(Object.keys(settings), Object.keys(DEFAULTS));
  assert.deepEqual(Object.keys(settings.window), ['activeMinutes', 'recentHours', 'staleMinutes']);
  assert.deepEqual(Object.keys(settings.modelTiers), ['senior', 'junior']);
  assert.deepEqual(Object.keys(settings.sources), ['claude', 'claudeDesktop', 'codex', 'grok', 'grokbot', 'antigravity', 'mailbox']);
  assert.deepEqual(settings.sources.claude, { enabled: true, root: null, roots: null });
  assert.deepEqual(settings.sources.mailbox, { enabled: true, root: null });
  assert.deepEqual(settings.remote, { hosts: [], tailscaleUsers: [], lan: false, lanAddresses: [] });
  assert.deepEqual(settings.people, { you: { label: 'Ada' } });
  assert.deepEqual(settings.projects, { pleni: { hidden: true } });
});

test('cleanSettings replaces wrong types with defaults', () => {
  const settings = cleanSettings({
    titles: 'royal',
    content: 5,
    groupBy: ['project'],
    mapDensity: ['compact'],
    toolTiles: 'yes',
    watchOnly: 'yes',
    window: 'soon',
    showReviewers: 'yes',
    modelTiers: 'opus',
    sources: { claude: { enabled: 'no', root: 5 }, mailbox: 'on' },
    people: ['you'],
    projects: 'pleni',
    remote: { hosts: 'box', tailscaleUsers: null },
  });
  assert.deepEqual(settings, DEFAULTS);
  assert.equal(cleanSettings({ watchOnly: true }).watchOnly, true);
  assert.equal(cleanSettings({ watchOnly: false }).watchOnly, false);
});

test('cleanSettings cleans lists: lower case, no repeats, no blanks, capped', () => {
  const settings = cleanSettings({
    modelTiers: { senior: ['Opus', 'opus', ' FABLE ', '', 3, 'two words'], junior: ['Haiku'] },
    remote: {
      hosts: ['Box.Example.ts.net', 'box.example.ts.net', ...Array.from({ length: 30 }, (_, i) => `h${i}.example`)],
      tailscaleUsers: ['Ada@Example.com', 'ada@example.com', null, 'x'.repeat(300)],
    },
  });
  assert.deepEqual(settings.modelTiers, { senior: ['opus', 'fable'], junior: ['haiku'] });
  assert.equal(settings.remote.hosts.length, 20);
  assert.equal(settings.remote.hosts[0], 'box.example.ts.net');
  assert.equal(settings.remote.hosts[1], 'h0.example');
  assert.deepEqual(settings.remote.tailscaleUsers, ['ada@example.com']);
});

test('isNodeKey accepts only real node keys', () => {
  const good = [
    'you',
    'claude:0123abcd',
    `claude:${UUID}`,
    `codex:${UUID}`,
    `claude:${UUID}/a1b2c3d4e5f6`,
    `claude:${UUID}/agent_one-2`,
    `grok:${UUID}`,
    `grokbot:${UUID}`,
    `antigravity:${UUID}`,
    'project:pleni',
    'project:My Project (old)',
    `project:${'p'.repeat(120)}`,
  ];
  for (const key of good) assert.equal(isNodeKey(key), true, key);

  const bad = [
    '',
    'You',
    'you ',
    'claude:0123abc',
    'claude:0123ABCD',
    'claude:0123abcz',
    `claude:${'a'.repeat(65)}`,
    `claude:${UUID}/`,
    `claude:${UUID}/Agent`,
    `claude:${UUID}/a/b`,
    `other:${UUID}`,
    `kimi:${UUID}`,
    `gemini:${UUID}`,
    `gemini:${UUID}/Agent.One`,
    `antigravity:${UUID.toUpperCase()}`,
    `agy:${UUID}`,
    `claude:${UUID}\n`,
    'project:',
    `project:${'p'.repeat(121)}`,
    'project:a\nb',
    'project:a\u0000b',
    null,
    42,
  ];
  for (const key of bad) assert.equal(isNodeKey(key), false, String(key));
});

test('cleanSettings validates node keys, roles and entry limits', () => {
  const people = {
    you: { role: 'superintendent' },
    'claude:NOT-A-KEY': { label: 'Bad' },
    [`codex:${UUID}`]: { label: 'Planner', role: 'boss' },
    [`claude:${UUID}`]: { role: 'hidden' },
    'project:pleni': {},
    'project:other': 'lead',
  };
  for (let i = 0; i < 600; i++) people[`claude:${String(i).padStart(8, '0')}`] = { role: 'worker' };

  const settings = cleanSettings({ people });
  assert.deepEqual(settings.people.you, { role: 'superintendent' });
  assert.deepEqual(settings.people[`codex:${UUID}`], { label: 'Planner' });
  assert.deepEqual(settings.people[`claude:${UUID}`], { role: 'hidden' });
  assert.equal('claude:NOT-A-KEY' in settings.people, false);
  assert.equal('project:pleni' in settings.people, false);
  assert.equal('project:other' in settings.people, false);
  assert.equal(Object.keys(settings.people).length, 500);
});

test('cleanSettings validates project names and handles odd keys safely', () => {
  const raw = JSON.parse('{"projects":{"__proto__":{"label":"Proto"},"ok":{"hidden":true},"":{"hidden":true},"bad\\u0001":{"hidden":true},"none":{"label":"   "}}}');
  const { projects } = cleanSettings(raw);
  assert.deepEqual(Object.keys(projects), ['__proto__', 'ok']);
  assert.equal(Object.getPrototypeOf(projects), Object.prototype);
  assert.deepEqual(projects.ok, { hidden: true });
  assert.deepEqual(Object.getOwnPropertyDescriptor(projects, '__proto__').value, { label: 'Proto' });

  const many = {};
  for (let i = 0; i < 250; i++) many[`project-${i}`] = { hidden: true };
  assert.equal(Object.keys(cleanSettings({ projects: many }).projects).length, 200);
});

test('cleanSettings keeps only absolute roots', () => {
  const absolute = path.resolve(os.tmpdir(), 'session-root');
  const roots = (root) => cleanSettings({ sources: { claude: { root }, mailbox: { root } } }).sources;

  assert.equal(roots(absolute).claude.root, absolute);
  assert.equal(roots(`  ${absolute}  `).mailbox.root, absolute);
  for (const bad of ['relative/dir', './here', '../up', '~/.claude', 'C:folder', '', '   ', 5, {}, `${absolute}\u0000x`]) {
    assert.equal(roots(bad).claude.root, null, String(bad));
    assert.equal(roots(bad).mailbox.root, null, String(bad));
  }
});

test('configDir and settingsFile follow each platform', () => {
  assert.equal(
    configDir({ APPDATA: 'C:\\Users\\ada\\AppData\\Roaming' }, 'win32', 'C:\\Users\\ada'),
    'C:\\Users\\ada\\AppData\\Roaming\\pleni',
  );
  assert.equal(configDir({}, 'win32', 'C:\\Users\\ada'), 'C:\\Users\\ada\\AppData\\Roaming\\pleni');
  assert.equal(configDir({}, 'darwin', '/Users/ada'), '/Users/ada/Library/Application Support/pleni');
  assert.equal(configDir({}, 'linux', '/home/ada'), '/home/ada/.config/pleni');
  assert.equal(configDir({ XDG_CONFIG_HOME: '/home/ada/.cfg' }, 'linux', '/home/ada'), '/home/ada/.cfg/pleni');
  assert.equal(configDir({ XDG_CONFIG_HOME: '' }, 'linux', '/home/ada'), '/home/ada/.config/pleni');

  assert.equal(configDir({ PLENI_HOME: '/srv/pleni', XDG_CONFIG_HOME: '/x' }, 'linux', '/home/ada'), '/srv/pleni');
  assert.equal(configDir({ PLENI_HOME: 'D:\\pleni' }, 'win32', 'C:\\Users\\ada'), 'D:\\pleni');
  assert.equal(configDir({ PLENI_HOME: '/opt/pleni' }, 'darwin', '/Users/ada'), '/opt/pleni');

  assert.equal(settingsFile({}, 'linux', '/home/ada'), '/home/ada/.config/pleni/settings.json');
  assert.equal(
    settingsFile({ APPDATA: 'C:\\Users\\ada\\AppData\\Roaming' }, 'win32', 'C:\\Users\\ada'),
    'C:\\Users\\ada\\AppData\\Roaming\\pleni\\settings.json',
  );
});

test('configDir uses this computer when called with no arguments', () => {
  assert.ok(path.isAbsolute(configDir()));
  assert.equal(path.basename(settingsFile()), 'settings.json');
});

test('resolveRoots uses platform defaults', () => {
  assert.deepEqual(resolveRoots(DEFAULTS, {}, 'linux', '/home/ada'), {
    claude: '/home/ada/.claude',
    claudeExtra: [{ path: '/home/ada/.claude-api', label: 'Console (API credits)', billing: 'api' }],
    claudeDesktop: '/home/ada/.config/Claude',
    codex: '/home/ada/.codex',
    grok: '/home/ada/.grok',
    grokbot: '/home/ada/.config/Grok Bot',
    antigravity: '/home/ada/.gemini/antigravity-cli',
    mailbox: null,
  });
  assert.deepEqual(resolveRoots(DEFAULTS, {}, 'darwin', '/Users/ada'), {
    claude: '/Users/ada/.claude',
    claudeExtra: [{ path: '/Users/ada/.claude-api', label: 'Console (API credits)', billing: 'api' }],
    claudeDesktop: '/Users/ada/Library/Application Support/Claude',
    codex: '/Users/ada/.codex',
    grok: '/Users/ada/.grok',
    grokbot: '/Users/ada/Library/Application Support/Grok Bot',
    antigravity: '/Users/ada/.gemini/antigravity-cli',
    mailbox: null,
  });
  assert.deepEqual(resolveRoots(DEFAULTS, { APPDATA: 'C:\\Users\\ada\\AppData\\Roaming' }, 'win32', 'C:\\Users\\ada'), {
    claude: 'C:\\Users\\ada\\.claude',
    claudeExtra: [{ path: 'C:\\Users\\ada\\.claude-api', label: 'Console (API credits)', billing: 'api' }],
    claudeDesktop: 'C:\\Users\\ada\\AppData\\Roaming\\Claude',
    codex: 'C:\\Users\\ada\\.codex',
    grok: 'C:\\Users\\ada\\.grok',
    grokbot: 'C:\\Users\\ada\\AppData\\Roaming\\Grok Bot',
    antigravity: 'C:\\Users\\ada\\.gemini\\antigravity-cli',
    mailbox: null,
  });
  assert.equal(resolveRoots(DEFAULTS, {}, 'win32', 'C:\\Users\\ada').claudeDesktop, 'C:\\Users\\ada\\AppData\\Roaming\\Claude');
});

test('resolveRoots honours environment variables', () => {
  const env = { CLAUDE_CONFIG_DIR: '/opt/claude', CODEX_HOME: '/opt/codex' };
  const roots = resolveRoots(DEFAULTS, env, 'linux', '/home/ada');
  assert.equal(roots.claude, '/opt/claude');
  assert.equal(roots.codex, '/opt/codex');

  const win = resolveRoots(DEFAULTS, { CLAUDE_CONFIG_DIR: 'D:\\claude', CODEX_HOME: 'D:\\codex' }, 'win32', 'C:\\Users\\ada');
  assert.equal(win.claude, 'D:\\claude');
  assert.equal(win.codex, 'D:\\codex');

  const blank = resolveRoots(DEFAULTS, { CLAUDE_CONFIG_DIR: '  ', CODEX_HOME: '' }, 'linux', '/home/ada');
  assert.equal(blank.claude, '/home/ada/.claude');
  assert.equal(blank.codex, '/home/ada/.codex');
});

test('resolveRoots prefers roots from settings', () => {
  const settings = {
    sources: {
      claude: { enabled: true, root: '/data/claude' },
      claudeDesktop: { enabled: true, root: '/data/desktop' },
      codex: { enabled: false, root: 'relative/codex' },
      mailbox: { enabled: true, root: '/data/mailbox' },
    },
  };
  const env = { CLAUDE_CONFIG_DIR: '/opt/claude', CODEX_HOME: '/opt/codex' };
  assert.deepEqual(resolveRoots(settings, env, 'linux', '/home/ada'), {
    claude: '/data/claude',
    claudeExtra: [{ path: '/home/ada/.claude-api', label: 'Console (API credits)', billing: 'api' }],
    claudeDesktop: '/data/desktop',
    codex: '/opt/codex',
    grok: '/home/ada/.grok',
    grokbot: '/home/ada/.config/Grok Bot',
    antigravity: '/home/ada/.gemini/antigravity-cli',
    mailbox: '/data/mailbox',
  });
  assert.deepEqual(resolveRoots(null, {}, 'linux', '/home/ada').mailbox, null);
});

test('sources.claude.roots cleans configurable list of third/additional roots and deduplicates against primary', () => {
  const r1 = path.resolve(os.tmpdir(), 'claude-api');
  const r2 = path.resolve(os.tmpdir(), 'claude-client');
  const cleaned = cleanSettings({
    sources: {
      claude: {
        enabled: true,
        root: null,
        roots: [
          r1,
          { path: ` ${r2} `, label: '  Client API  ', billing: 'api' },
          { path: r1, label: 'duplicate' },
          { path: 'relative/path', label: 'bad' },
        ],
      },
    },
  });
  assert.deepEqual(cleaned.sources.claude.roots, [
    { path: r1, label: null, billing: 'api' },
    { path: r2, label: 'Client API', billing: 'api' },
  ]);

  const resolved = resolveRoots(
    {
      sources: {
        claude: {
          enabled: true,
          root: '/home/ada/.claude',
          roots: [
            { path: '/home/ada/.claude-api', label: null, billing: 'api' },
            { path: '/home/ada/.claude-team', label: 'Team Console', billing: 'api' },
            { path: '/home/ada/.claude', label: 'Same as primary', billing: 'plan' },
          ],
        },
      },
    },
    {},
    'linux',
    '/home/ada',
  );
  assert.deepEqual(resolved.claudeExtra, [
    { path: '/home/ada/.claude-api', label: 'Console (API credits)', billing: 'api' },
    { path: '/home/ada/.claude-team', label: 'Team Console', billing: 'api' },
  ]);

  // If CLAUDE_CONFIG_DIR itself points at ~/.claude-api, automatic claudeExtra skips duplicating it.
  const sameEnv = resolveRoots(DEFAULTS, { CLAUDE_CONFIG_DIR: 'C:\\Users\\ada\\.claude-api' }, 'win32', 'C:\\Users\\ada');
  assert.equal(sameEnv.claude, 'C:\\Users\\ada\\.claude-api');
  assert.deepEqual(sameEnv.claudeExtra, []);
});

test('saveSettings writes atomically and loadSettings reads it back', (t) => {
  const dir = path.join(tempDir(t), 'nested', 'pleni');
  const file = path.join(dir, 'settings.json');
  const wanted = cleanSettings({
    port: 9000,
    displayName: 'Ada',
    titles: 'company',
    people: { you: { label: 'Ada' } },
    remote: { hosts: ['box.example.ts.net'], tailscaleUsers: ['ada@example.com'] },
  });

  const saved = saveSettings({ ...wanted, extra: 'dropped', port: 80 }, file);
  assert.equal(saved.port, 1024);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.endsWith('}\n'));
  assert.equal(text.includes('extra'), false);

  saveSettings(wanted, file);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  assert.deepEqual(loadSettings(file), { settings: wanted, file, error: null });
});

test('loadSettings gives defaults and no error when the file is missing', (t) => {
  const file = path.join(tempDir(t), 'settings.json');
  assert.deepEqual(loadSettings(file), { settings: DEFAULTS, file, error: null });
});

test('loadSettings tolerates a byte order mark', (t) => {
  const file = path.join(tempDir(t), 'settings.json');
  fs.writeFileSync(file, '\ufeff{"port":9001,"titles":"military"}');
  const { settings, error } = loadSettings(file);
  assert.equal(error, null);
  assert.equal(settings.port, 9001);
  assert.equal(settings.titles, 'military');
});

test('loadSettings gives defaults and an error for a broken file', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'settings.json');

  fs.writeFileSync(file, '{"port": 9001, "secret-looking-text"');
  const broken = loadSettings(file);
  assert.deepEqual(broken.settings, DEFAULTS);
  assert.equal(broken.file, file);
  assert.equal(typeof broken.error, 'string');
  assert.equal(broken.error.includes('secret-looking-text'), false);

  fs.writeFileSync(file, '[1, 2, 3]');
  const notObject = loadSettings(file);
  assert.deepEqual(notObject.settings, DEFAULTS);
  assert.equal(typeof notObject.error, 'string');

  const folder = loadSettings(dir);
  assert.deepEqual(folder.settings, DEFAULTS);
  assert.equal(typeof folder.error, 'string');
});

test('node keys include the relay and mailbox worker runs, and people keep a valid reportsTo', () => {
  for (const key of ['relay', 'mailbox:T-20261013-02-business/W1', 'mailbox:T-1/W12']) assert.equal(isNodeKey(key), true, key);
  for (const key of ['relay2', 'mailbox:T-1', 'mailbox:T-1/X1', 'mailbox:/W1', 'mailbox:T 1/W1']) assert.equal(isNodeKey(key), false, key);
  const k = `claude:${UUID}`;
  const badProject = `codex:${UUID}/a2`;
  const people = cleanSettings({ people: {
    [k]: { reportsTo: 'relay' },
    relay: { reportsTo: `codex:${UUID}`, label: 'Pleni relay' },
    'mailbox:T-1/W1': { reportsTo: 'you' },
    [`codex:${UUID}`]: { reportsTo: `codex:${UUID}` },
    [`codex:${UUID}/a1`]: { reportsTo: 'project:alpha' },
    [badProject]: { reportsTo: 'project:' },
  } }).people;
  assert.deepEqual(people[k], { reportsTo: 'relay' });
  assert.deepEqual(people.relay, { label: 'Pleni relay', reportsTo: `codex:${UUID}` });
  assert.deepEqual(people['mailbox:T-1/W1'], { reportsTo: 'you' });
  assert.equal(people[`codex:${UUID}`], undefined, 'not itself');
  assert.deepEqual(people[`codex:${UUID}/a1`], { reportsTo: 'project:alpha' });
  assert.equal(people[badProject], undefined, 'invalid project key dropped');
});

test('mapDensity defaults to detailed and accepts only detailed or compact', () => {
  assert.equal(DEFAULTS.mapDensity, 'detailed');
  assert.equal(cleanSettings({}).mapDensity, 'detailed');
  for (const value of ['detailed', 'compact']) {
    assert.equal(cleanSettings({ mapDensity: value }).mapDensity, value);
  }
  for (const bad of ['COMPACT', 'tiny', '', null, 42, {}, []]) {
    assert.equal(cleanSettings({ mapDensity: bad }).mapDensity, 'detailed', String(bad));
  }
});

test('Grok and Antigravity CLI have their own folders, environment variables and node keys', () => {
  const home = path.resolve(os.tmpdir(), 'home-ada');
  const roots = resolveRoots(cleanSettings({}), {}, process.platform, home);
  assert.equal(roots.grok, path.join(home, '.grok'));
  const grokHome = path.resolve(os.tmpdir(), 'grok-home');
  const fromEnv = resolveRoots(cleanSettings({}), { GROK_HOME: grokHome }, process.platform, home);
  assert.equal(fromEnv.grok, grokHome);
  const off = cleanSettings({ sources: { grok: { enabled: false, root: 'not absolute' } } });
  assert.deepEqual(off.sources.grok, { enabled: false, root: null });
  assert.deepEqual(cleanSettings({}).sources.grok, { enabled: true, root: null });
  for (const key of [`grok:${UUID}`, `antigravity:${UUID}`]) assert.equal(isNodeKey(key), true, key);
  for (const key of [`kimi:${UUID}`, `gemini:${UUID}`, `other:${UUID}`]) assert.equal(isNodeKey(key), false, key);
});

test('Antigravity CLI keeps its files in .gemini/antigravity-cli, which no environment variable moves', () => {
  const home = path.resolve(os.tmpdir(), 'home-ada');
  assert.equal(resolveRoots(cleanSettings({}), {}, process.platform, home).antigravity, path.join(home, '.gemini', 'antigravity-cli'));
  const env = { GEMINI_CLI_HOME: path.resolve(os.tmpdir(), 'ignored-home'), KIMI_CODE_HOME: path.resolve(os.tmpdir(), 'ignored-kimi') };
  assert.equal(resolveRoots(cleanSettings({}), env, process.platform, home).antigravity, path.join(home, '.gemini', 'antigravity-cli'));
  assert.equal(resolveRoots(cleanSettings({}), {}, 'win32', 'C:\\Users\\ada').antigravity, 'C:\\Users\\ada\\.gemini\\antigravity-cli');
  const own = path.resolve(os.tmpdir(), 'my-antigravity');
  assert.equal(resolveRoots(cleanSettings({ sources: { antigravity: { root: own } } }), env, process.platform, home).antigravity, own);
  assert.deepEqual(cleanSettings({}).sources.antigravity, { enabled: true, root: null });
  assert.deepEqual(cleanSettings({ sources: { antigravity: { enabled: false, root: 'not absolute' } } }).sources.antigravity, { enabled: false, root: null });
});

test('Grok Bot uses the desktop app folder on each platform and accepts custom roots', () => {
  assert.equal(resolveRoots(DEFAULTS, { APPDATA: 'C:\\Users\\ada\\AppData\\Roaming' }, 'win32', 'C:\\Users\\ada').grokbot, 'C:\\Users\\ada\\AppData\\Roaming\\Grok Bot');
  assert.equal(resolveRoots(DEFAULTS, {}, 'darwin', '/Users/ada').grokbot, '/Users/ada/Library/Application Support/Grok Bot');
  assert.equal(resolveRoots(DEFAULTS, { XDG_CONFIG_HOME: '/home/ada/.cfg' }, 'linux', '/home/ada').grokbot, '/home/ada/.cfg/Grok Bot');
  const own = path.resolve(os.tmpdir(), 'my-grokbot');
  assert.equal(resolveRoots(cleanSettings({ sources: { grokbot: { root: own } } }), {}, process.platform, os.tmpdir()).grokbot, own);
  assert.equal(isNodeKey(`grokbot:${UUID}`), true);
  assert.deepEqual(cleanSettings({ sources: { grokbot: { enabled: false, root: 'relative' } } }).sources.grokbot, { enabled: false, root: null });
});

// A project in the shape Pleni saves, with one folder and maybe one repository.
const project = (id, name, folder, repo = null) => ({
  id,
  name,
  folders: [{ path: folder, label: null }],
  repos: repo ? [{ repo, label: null }] : [],
});

test('cleanProjectList keeps good entries as exactly { id, name, folders, repos }', () => {
  const list = cleanProjectList([
    {
      id: 'abcd1234',
      name: '  Billing ',
      folders: [{ path: ' /home/ada/code/billing ', label: ' API ', extra: 1 }, '/home/ada/code/billing-web'],
      repos: [{ repo: ' example/billing ', label: 'API' }, 'example/billing-web'],
      extra: true,
    },
    { id: 'zz99zz99zz99', name: 'Field app', folders: [{ path: '/home/ada/code/field' }], repos: [] },
  ]);
  assert.deepEqual(list, [
    {
      id: 'abcd1234',
      name: 'Billing',
      folders: [{ path: '/home/ada/code/billing', label: 'API' }, { path: '/home/ada/code/billing-web', label: null }],
      repos: [{ repo: 'example/billing', label: 'API' }, { repo: 'example/billing-web', label: null }],
    },
    project('zz99zz99zz99', 'Field app', '/home/ada/code/field'),
  ]);
  assert.deepEqual(DEFAULTS.projectList, []);
  assert.deepEqual(cleanSettings({}).projectList, []);
  for (const bad of [null, undefined, 'x', {}, 7]) assert.deepEqual(cleanProjectList(bad), []);
});

test('cleanProjectList reads an older entry with one folder and one repository as lists of one', () => {
  const list = cleanProjectList([
    { id: 'abcd1234', name: 'App', folder: '/home/ada/code/app', repo: 'example/app' },
    { id: 'abcd5678', name: 'Notes', folder: '/home/ada/code/notes', repo: null },
    { id: 'abcd9999', name: 'Odd', folder: '/home/ada/code/odd', repo: 'not a repo' },
    { id: 'abcd0000', name: 'Lost', folder: 'code/lost', repo: 'example/lost' },
  ]);
  assert.deepEqual(list, [
    project('abcd1234', 'App', '/home/ada/code/app', 'example/app'),
    project('abcd5678', 'Notes', '/home/ada/code/notes'),
    project('abcd9999', 'Odd', '/home/ada/code/odd'),
  ]);
  // The new lists win over the older single values, and a save keeps only the new shape.
  const both = cleanProjectList([{ id: 'abcd1234', name: 'App', folder: '/home/ada/old', repo: 'example/old', folders: ['/home/ada/new'], repos: [] }]);
  assert.deepEqual(both, [project('abcd1234', 'App', '/home/ada/new')]);
  const saved = cleanSettings({ projectList: [{ id: 'abcd1234', name: 'App', folder: '/home/ada/code/app', repo: 'example/app' }] });
  assert.equal('folder' in saved.projectList[0], false);
  assert.equal('repo' in saved.projectList[0], false);
});

test('cleanProjectList drops what cannot be used', () => {
  const good = project('abcd1234', 'App', '/home/ada/code/app');
  const one = (folder) => ({ ...good, folders: [{ path: folder, label: null }] });
  const list = cleanProjectList([
    { ...good, id: 'abcd0001', name: '   ' },
    { ...good, id: 'abcd0002', name: undefined },
    { ...one('code/app'), id: 'abcd0003' },
    { ...one(`/home/ada/${'a'.repeat(500)}`), id: 'abcd0004' },
    { ...one('/home/ada/co\u0000de'), id: 'abcd0005' },
    { ...one(42), id: 'abcd0006' },
    { ...good, id: 'abcd0007', folders: [] },
    { ...good, id: 'abcd0008', folders: 'not a list' },
    { ...good, id: 'BAD ID!' },
    { ...good, id: 'short' },
    { ...good, id: 'x'.repeat(33) },
    { ...good, id: 7 },
    'text',
    null,
    good,
    { ...good, name: 'Same id again' },
  ]);
  assert.deepEqual(list, [good]);
  // A folder of exactly 500 characters is kept.
  const edge = `/${'a'.repeat(499)}`;
  assert.equal(cleanProjectList([one(edge)])[0].folders[0].path, edge);
});

test('cleanProjectList leaves out bad and repeated folders and repositories, and keeps the entry', () => {
  const [kept] = cleanProjectList([{
    id: 'abcd1234',
    name: 'App',
    folders: ['code/app', '/home/ada/code/app', { path: '/home/ada/code/app', label: 'Again' }, null, { label: 'No path' }, '/home/ada/code/api'],
    repos: ['example/app', 'Example/App', 'app', 'a/b/c', 'https://github.com/example/app', 'example/', '/app', 'exa mple/app', '../app', './app', 'example/..', '', 5, {}, null, { repo: 'example/api', label: 'x'.repeat(60) }],
  }]);
  assert.deepEqual(kept.folders, [{ path: '/home/ada/code/app', label: null }, { path: '/home/ada/code/api', label: null }]);
  assert.deepEqual(kept.repos.map((r) => r.repo), ['example/app', 'example/api']);
  // A label is clipped to 40 characters; an empty or blank one is null.
  assert.equal(kept.repos[1].label, 'x'.repeat(PROJECT_LIMITS.label));
  const blank = cleanProjectList([{ ...project('abcd1234', 'App', '/home/ada/code/app'), repos: [{ repo: 'example/app', label: '  ' }] }]);
  assert.equal(blank[0].repos[0].label, null);
});

test('cleanProjectList keeps at most 20 folders and 20 repositories a project, and 100 of each in all', () => {
  assert.deepEqual(PROJECT_LIMITS, { projects: 50, folders: 20, repos: 20, allFolders: 100, allRepos: 100, folderLength: 500, label: 40 });
  const big = (id) => ({
    id,
    name: id,
    folders: Array.from({ length: 25 }, (_, i) => `/home/ada/${id}/f${i}`),
    repos: Array.from({ length: 25 }, (_, i) => `example/${id}-r${i}`),
  });
  const kept = cleanProjectList(['proj0001', 'proj0002', 'proj0003', 'proj0004', 'proj0005', 'proj0006'].map(big));
  assert.deepEqual(kept.map((p) => p.folders.length), [20, 20, 20, 20, 20]);
  assert.deepEqual(kept.map((p) => p.repos.length), [20, 20, 20, 20, 20]);
  assert.equal(kept[0].folders[19].path, '/home/ada/proj0001/f19');
  // The sixth project has no room for a folder left, so it is not kept.
  assert.equal(kept.some((p) => p.id === 'proj0006'), false);
  // When only the repositories run out, a later project is kept with no repositories.
  const manyRepos = (id) => ({ ...big(id), folders: [`/home/ada/${id}`] });
  const late = cleanProjectList([
    ...['proj0001', 'proj0002', 'proj0003', 'proj0004', 'proj0005'].map(manyRepos),
    { id: 'proj0009', name: 'Late', folders: ['/home/ada/late'], repos: ['example/late'] },
  ]);
  assert.equal(late.length, 6);
  assert.deepEqual(late[5], { id: 'proj0009', name: 'Late', folders: [{ path: '/home/ada/late', label: null }], repos: [] });
});

test('cleanProjectList keeps at most 50 entries and clips a long name', () => {
  const many = Array.from({ length: 60 }, (_, i) => project(`proj${String(i).padStart(4, '0')}`, `P${i}`, `/home/ada/code/p${i}`));
  const kept = cleanProjectList(many);
  assert.equal(kept.length, 50);
  assert.equal(kept[49].id, 'proj0049');
  const long = cleanProjectList([project('abcd1234', 'n'.repeat(120), '/home/ada/code/app')]);
  assert.equal(Array.from(long[0].name).length, 80);
});

test('a saved project list survives cleaning and is part of cleanSettings', () => {
  const projectList = [{
    id: 'abcd1234',
    name: '8 West example',
    folders: [{ path: '/home/ada/code/portal', label: 'Portal' }, { path: '/home/ada/code/api', label: null }],
    repos: [{ repo: 'example/portal', label: 'Portal' }, { repo: 'example/api', label: 'API' }, { repo: 'example/shared', label: null }],
  }];
  const clean = cleanSettings({ projectList });
  assert.deepEqual(clean.projectList, projectList);
  assert.deepEqual(cleanSettings(clean), clean);
  // The older "projects" map (labels and hiding, by folder name) is a different thing.
  assert.deepEqual(cleanSettings({ projects: { app: { label: 'App' } } }).projects, { app: { label: 'App' } });
});

test('node keys include the relay and worker runs of a project mailbox in an HQ, by its id', () => {
  const good = ['relay:notes', 'relay:field-app', 'relay:a', `relay:${'a'.repeat(40)}`, 'mailbox:notes:T-1/W1', 'mailbox:field-app:T-20261013-02-business/W12', 'mailbox:hq/W1'];
  for (const key of good) assert.equal(isNodeKey(key), true, key);
  const bad = ['relay:', 'relay:hq', 'relay:Notes', 'relay:-notes', `relay:${'a'.repeat(41)}`, 'relay:notes/W1', 'mailbox:hq:T-1/W1', 'mailbox:Notes:T-1/W1', 'mailbox:notes:T:1/W1', 'mailbox:notes:/W1', 'mailbox:a:b:c/W1'];
  for (const key of bad) assert.equal(isNodeKey(key), false, key);
  assert.deepEqual(['relay', 'relay:notes', 'relay:hq', 'relay2', 'mailbox:notes:T-1/W1', null].map(isRelayKey), [true, true, false, false, false, false]);
  // A project relay's choices are kept like the relay's: a label, watching it, and who it reports to.
  const people = cleanSettings({ people: { 'relay:notes': { label: 'Notes runner', watch: true, reportsTo: `claude:${UUID}` }, 'relay:hq': { watch: true } } }).people;
  assert.deepEqual(people, { 'relay:notes': { label: 'Notes runner', reportsTo: `claude:${UUID}`, watch: true } });
  assert.equal(cleanSettings({ people: { [`claude:${UUID}`]: { reportsTo: 'relay:notes' } } }).people[`claude:${UUID}`].reportsTo, 'relay:notes');
});
