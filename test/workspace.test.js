import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXED_LAB_BOXES, createWorkspace, stripApiKeys } from '../src/workspace.js';

const RELAY_SRC_DIR = fileURLToPath(new URL('../relay', import.meta.url));

function tempDir(t, prefix = 'pleni-workspace-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('stripApiKeys removes all 8 API billing env keys case-insensitively and preserves normal vars', () => {
  const input = {
    OPENAI_API_KEY: 'sk-openai',
    openai_base_url: 'https://api.example.test/v1',
    Anthropic_Api_Key: 'sk-ant',
    ANTHROPIC_AUTH_TOKEN: 'tok-ant',
    xai_api_key: 'xai-key',
    GROK_API_KEY: 'grok-key',
    Gemini_Api_Key: 'gem-key',
    google_api_key: 'goo-key',
    PATH: 'C:\\Windows\\System32',
    SystemRoot: 'C:\\Windows',
    PLENI_HOME: 'C:\\Users\\ada\\pleni',
    NODE_ENV: 'test',
    CUSTOM_FLAG: 'keep-me',
  };

  const out = stripApiKeys(input);

  assert.equal('OPENAI_API_KEY' in out, false);
  assert.equal('openai_base_url' in out, false);
  assert.equal('Anthropic_Api_Key' in out, false);
  assert.equal('ANTHROPIC_AUTH_TOKEN' in out, false);
  assert.equal('xai_api_key' in out, false);
  assert.equal('GROK_API_KEY' in out, false);
  assert.equal('Gemini_Api_Key' in out, false);
  assert.equal('google_api_key' in out, false);

  // Also test exact upper-case variants in a second pass.
  const upperOut = stripApiKeys({
    OPENAI_API_KEY: '1',
    OPENAI_BASE_URL: '2',
    ANTHROPIC_API_KEY: '3',
    ANTHROPIC_AUTH_TOKEN: '4',
    XAI_API_KEY: '5',
    GROK_API_KEY: '6',
    GEMINI_API_KEY: '7',
    GOOGLE_API_KEY: '8',
    SAFE_VAR: 'ok',
  });
  assert.deepEqual(upperOut, { SAFE_VAR: 'ok' });

  assert.deepEqual(out, {
    PATH: 'C:\\Windows\\System32',
    SystemRoot: 'C:\\Windows',
    PLENI_HOME: 'C:\\Users\\ada\\pleni',
    NODE_ENV: 'test',
    CUSTOM_FLAG: 'keep-me',
  });

  // Does not mutate caller object.
  assert.equal(input.OPENAI_API_KEY, 'sk-openai');
  assert.deepEqual(stripApiKeys(null), {});
});

test('createWorkspace.ensure creates HQ and the 4 lab mailboxes with expected files and settings', (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });

  const ws = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir });
  ws.ensure();

  const expectedPs1 = fs
    .readdirSync(path.join(RELAY_SRC_DIR, 'bin'))
    .filter((name) => name.endsWith('.ps1'))
    .sort();
  const expectedTemplates = fs
    .readdirSync(path.join(RELAY_SRC_DIR, 'templates'))
    .filter((name) => name.endsWith('.md'))
    .sort();
  const protocolText = fs.readFileSync(path.join(RELAY_SRC_DIR, 'PROTOCOL.md'), 'utf8');
  const coordinatorText = fs.readFileSync(path.join(RELAY_SRC_DIR, 'COORDINATOR.md'), 'utf8');
  const orchestratorText = fs.readFileSync(path.join(RELAY_SRC_DIR, 'ORCHESTRATOR.md'), 'utf8');

  const boxNames = ['hq', 'codex', 'claude', 'antigravity', 'grok'];
  for (const name of boxNames) {
    const boxDir = path.join(dir, name);
    assert.equal(fs.statSync(boxDir).isDirectory(), true, `${name} directory exists`);
    assert.equal(fs.statSync(path.join(boxDir, 'tasks')).isDirectory(), true, `${name}/tasks exists`);

    const binFiles = fs
      .readdirSync(path.join(boxDir, 'bin'))
      .filter((f) => f.endsWith('.ps1'))
      .sort();
    assert.deepEqual(binFiles, expectedPs1, `${name}/bin/*.ps1 match`);

    const tmplFiles = fs
      .readdirSync(path.join(boxDir, 'templates'))
      .filter((f) => f.endsWith('.md'))
      .sort();
    assert.deepEqual(tmplFiles, expectedTemplates, `${name}/templates/*.md match`);

    assert.equal(fs.readFileSync(path.join(boxDir, 'README.md'), 'utf8'), protocolText);
    assert.equal(fs.readFileSync(path.join(boxDir, 'CLAUDE.md'), 'utf8'), coordinatorText);
    assert.equal(fs.readFileSync(path.join(boxDir, 'coordinator', 'AGENTS.md'), 'utf8'), coordinatorText);
    assert.equal(fs.existsSync(path.join(boxDir, 'CODEX-QUEUE.md')), true);
    assert.equal(fs.existsSync(path.join(boxDir, 'STATUS.md')), true);
    assert.equal(fs.existsSync(path.join(boxDir, 'bin', 'relay-settings.json')), true);
  }

  assert.equal(fs.readFileSync(path.join(dir, 'hq', 'AGENTS.md'), 'utf8'), orchestratorText);
  for (const lab of FIXED_LAB_BOXES) {
    assert.equal(fs.existsSync(path.join(dir, lab.id, 'AGENTS.md')), false);
  }

  const hqSettings = JSON.parse(fs.readFileSync(path.join(dir, 'hq', 'bin', 'relay-settings.json'), 'utf8'));
  assert.deepEqual(hqSettings, {
    role: 'hq',
    projects_dir: projectsDir,
    worker_tools: ['codex', 'claude', 'antigravity', 'grok'],
    agent_tools: [],
    start_requests: true,
    projects: [
      { id: 'codex', name: 'OpenAI Codex', mailbox: path.join(dir, 'codex') },
      { id: 'claude', name: 'Claude Code', mailbox: path.join(dir, 'claude') },
      { id: 'antigravity', name: 'Antigravity Gemini', mailbox: path.join(dir, 'antigravity') },
      { id: 'grok', name: 'Grok Build', mailbox: path.join(dir, 'grok') },
    ],
  });

  for (const lab of FIXED_LAB_BOXES) {
    const labSettings = JSON.parse(fs.readFileSync(path.join(dir, lab.id, 'bin', 'relay-settings.json'), 'utf8'));
    assert.deepEqual(labSettings, {
      hq_dir: path.join(dir, 'hq'),
      projects_dir: projectsDir,
      worker_tools: [lab.tool],
      agent_tools: [],
      start_requests: true,
    });
  }
});

test('createWorkspace.ensure preserves existing tasks and custom queue/status files on re-run', (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });

  const ws = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir });
  ws.ensure();

  const customTaskDir = path.join(dir, 'codex', 'tasks', 'TASK-101');
  fs.mkdirSync(customTaskDir, { recursive: true });
  fs.writeFileSync(path.join(customTaskDir, 'assignment.md'), '# Task 101\nKeep this task.\n', 'utf8');

  const hqQueueFile = path.join(dir, 'hq', 'CODEX-QUEUE.md');
  const codexQueueFile = path.join(dir, 'codex', 'CODEX-QUEUE.md');
  const hqStatusFile = path.join(dir, 'hq', 'STATUS.md');
  fs.writeFileSync(hqQueueFile, '# Custom HQ queue\n- item 1\n', 'utf8');
  fs.writeFileSync(codexQueueFile, '# Custom Codex queue\n- item 2\n', 'utf8');
  fs.writeFileSync(hqStatusFile, '# Custom Status\nAll green.\n', 'utf8');

  // Seed coordinator and planner model files to verify orchestrator updates apply safely.
  fs.mkdirSync(path.join(dir, 'hq', '.relay'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'hq', '.relay', 'coordinator.json'),
    JSON.stringify({ threadId: 't-coord', model: 'gpt-5.4', effort: 'high' }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'hq', '.relay', 'codex.json'),
    JSON.stringify({ threadId: 't-plan', model: 'gpt-5.4', effort: 'high' }),
    'utf8',
  );

  ws.ensure({
    orchestrator: {
      plannerModel: 'gpt-6.1-astra',
      plannerEffort: 'xhigh',
      coordinatorModel: 'opus',
      coordinatorEffort: 'medium',
    },
  });

  assert.equal(fs.readFileSync(path.join(customTaskDir, 'assignment.md'), 'utf8'), '# Task 101\nKeep this task.\n');
  assert.equal(fs.readFileSync(hqQueueFile, 'utf8'), '# Custom HQ queue\n- item 1\n');
  assert.equal(fs.readFileSync(codexQueueFile, 'utf8'), '# Custom Codex queue\n- item 2\n');
  assert.equal(fs.readFileSync(hqStatusFile, 'utf8'), '# Custom Status\nAll green.\n');

  const coord = JSON.parse(fs.readFileSync(path.join(dir, 'hq', '.relay', 'coordinator.json'), 'utf8'));
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'hq', '.relay', 'codex.json'), 'utf8'));
  assert.deepEqual(coord, { threadId: 't-coord', model: 'opus', effort: 'medium' });
  assert.deepEqual(plan, { threadId: 't-plan', model: 'gpt-6.1-astra', effort: 'xhigh' });
});

test('createWorkspace.status reports stopped, running, and halted states without exposing paths', (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });

  const ws = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir, platform: 'win32' });
  ws.ensure();

  // 1. Stopped state
  const stopped = ws.status();
  assert.equal(stopped.ok, true);
  assert.equal(stopped.demo, false);
  assert.equal(stopped.supported, true);
  assert.equal(stopped.running, false);
  assert.equal(stopped.halted, false);
  assert.deepEqual(
    stopped.boxes.map((b) => b.id),
    ['hq', 'codex', 'claude', 'antigravity', 'grok'],
  );
  for (const box of stopped.boxes) {
    assert.equal(box.running, false);
    assert.equal(box.pid, null);
    assert.equal(box.halted, false);
  }
  assert.equal(JSON.stringify(stopped).includes(dir), false);
  assert.equal(JSON.stringify(stopped).includes(projectsDir), false);

  // 2. Running state (live PID in HQ .relay/relay.lock)
  const hqRelay = path.join(dir, 'hq', '.relay');
  fs.mkdirSync(hqRelay, { recursive: true });
  fs.writeFileSync(path.join(hqRelay, 'relay.lock'), JSON.stringify({ pid: process.pid }), 'utf8');

  const running = ws.status();
  assert.equal(running.running, true);
  assert.equal(running.halted, false);
  const hqRunning = running.boxes.find((b) => b.id === 'hq');
  assert.equal(hqRunning.running, true);
  assert.equal(hqRunning.pid, process.pid);
  assert.equal(running.boxes.find((b) => b.id === 'codex').running, false);
  assert.equal(JSON.stringify(running).includes(dir), false);
  assert.equal(JSON.stringify(running).includes(projectsDir), false);

  // 3. Halted state (failures: 3 in grok .relay/state.json)
  const grokRelay = path.join(dir, 'grok', '.relay');
  fs.mkdirSync(grokRelay, { recursive: true });
  fs.writeFileSync(path.join(grokRelay, 'state.json'), JSON.stringify({ failures: 3 }), 'utf8');

  const halted = ws.status();
  assert.equal(halted.halted, true);
  const grokHalted = halted.boxes.find((b) => b.id === 'grok');
  assert.equal(grokHalted.halted, true);
  assert.equal(halted.boxes.find((b) => b.id === 'codex').halted, false);
  assert.equal(JSON.stringify(halted).includes(dir), false);
  assert.equal(JSON.stringify(halted).includes(projectsDir), false);
});

test('createWorkspace enforces Windows PowerShell checks and strips API keys on relay start', async (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });

  const nonWin = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir, platform: 'linux' });
  const badStart = await nonWin.start();
  assert.equal(badStart.ok, false);
  assert.equal(badStart.status, 409);

  const spawnCalls = [];
  const winWs = createWorkspace({
    dir,
    relaySrcDir: RELAY_SRC_DIR,
    projectsDir,
    platform: 'win32',
    env: {
      SystemRoot: 'C:\\Windows',
      OPENAI_API_KEY: 'sk-secret',
      ANTHROPIC_API_KEY: 'sk-ant',
      XAI_API_KEY: 'xai-secret',
      GEMINI_API_KEY: 'gem-secret',
      PATH: 'C:\\Windows\\System32',
    },
    spawn: (file, args, options) => {
      spawnCalls.push({ file, args, options });
      return { once() {}, unref() {}, kill() {} };
    },
  });

  await winWs.start();
  assert.equal(spawnCalls.length, 5);
  for (const call of spawnCalls) {
    assert.equal('OPENAI_API_KEY' in call.options.env, false);
    assert.equal('ANTHROPIC_API_KEY' in call.options.env, false);
    assert.equal('XAI_API_KEY' in call.options.env, false);
    assert.equal('GEMINI_API_KEY' in call.options.env, false);
    assert.equal(call.options.env.PATH, 'C:\\Windows\\System32');
  }
});

test('status counts waiting starts and unstarted open W*-start files in pending without double-counting', (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const ws = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir, platform: 'win32' });
  ws.ensure();

  const claudeDir = path.join(dir, 'claude');
  fs.mkdirSync(path.join(claudeDir, '.relay'), { recursive: true });
  fs.writeFileSync(path.join(claudeDir, '.relay', 'state.json'), JSON.stringify({
    starts: {
      'T-1/W1': { task: 'T-1', worker: 'W1', state: 'launching' },
      'T-2/W1': { task: 'T-2', worker: 'W1', state: 'completed' },
    },
  }));

  for (const [id, state, addStart] of [
    ['T-1', 'QUEUED', true],
    ['T-2', 'IN_REVIEW', false],
    ['T-3', 'QUEUED', true],
    ['T-4', 'DONE', true],
  ]) {
    const tDir = path.join(claudeDir, 'tasks', id, 'workers');
    fs.mkdirSync(tDir, { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'tasks', id, 'status.md'), `**Current state:** ${state}\n`);
    if (addStart) fs.writeFileSync(path.join(tDir, 'W1-start.md'), '# Start\n');
  }

  const st = ws.status();
  const claudeBox = st.boxes.find((b) => b.id === 'claude');
  assert.equal(claudeBox.pending, 2);
});
