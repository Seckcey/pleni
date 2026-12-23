import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXED_LAB_BOXES, createWorkspace, stripApiKeys } from '../src/workspace.js';

const RELAY_SRC_DIR = fileURLToPath(new URL('../relay', import.meta.url));

function tempDir(t, prefix = 'pleni-workspace-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }));
  return dir;
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function waitForPidsExit(pids, timeoutMs = 5000) {
  const list = pids.filter((pid) => Number.isInteger(pid) && pid > 0);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (list.every((pid) => !isPidAlive(pid))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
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

test('without the relay files (a copy from npm) the workspace writes nothing and starts nothing', async (t) => {
  const root = tempDir(t);
  const projectsDir = path.join(root, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const started = [];
  const ws = createWorkspace({
    dir: path.join(root, 'pleni', 'mailboxes'),
    relaySrcDir: path.join(root, 'pleni', 'relay'),
    projectsDir,
    platform: 'win32',
    env: { PATH: '' },
    spawn: (...args) => { started.push(args); return { once() {}, unref() {} }; },
    execFile: (...args) => { started.push(args); args.at(-1)?.(null, '', ''); },
  });
  assert.equal(ws.installed, false);
  assert.equal(ws.hqRoot, null, 'no folder to offer as the mailbox');
  ws.ensure({ orchestrator: { plannerModel: 'gpt-5.4' } });

  const status = ws.status({});
  assert.deepEqual([status.ok, status.clone, status.supported, status.running, status.halted], [true, false, false, false, false]);
  assert.deepEqual(status.boxes, []);
  for (const run of [ws.start({}), ws.stop({}), ws.clearHalt('all', {}), ws.enroll({})]) {
    const result = await run;
    assert.deepEqual([result.ok, result.status], [false, 409]);
    assert.match(result.error, /comes only with a clone of Pleni/);
  }
  // The AI tools can still be checked: that needs no mailbox.
  const checked = await ws.checkTools({});
  assert.deepEqual(checked.tools.items.map((tool) => tool.id), ['codex', 'claude', 'antigravity', 'grok']);
  assert.deepEqual(started, []);
  assert.deepEqual(fs.readdirSync(root), ['projects']);
  assert.deepEqual(fs.readdirSync(projectsDir), []);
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
    assert.equal(call.args.includes('-NonInteractive'), true);
    assert.equal(call.options.detached, false);
    assert.equal(call.options.stdio, 'ignore');
    assert.equal(call.options.windowsHide, true);
    assert.equal('OPENAI_API_KEY' in call.options.env, false);
    assert.equal('ANTHROPIC_API_KEY' in call.options.env, false);
    assert.equal('XAI_API_KEY' in call.options.env, false);
    assert.equal('GEMINI_API_KEY' in call.options.env, false);
    assert.equal(call.options.env.PATH, 'C:\\Windows\\System32');
  }
});

test('start waits for relays that are still starting, and not for ones that ended', async (t) => {
  const root = tempDir(t);
  // A stand-in for PowerShell: `run(box, child)` says what it does once it is started.
  const start = (name, startWaitMs, run) => {
    const projectsDir = path.join(root, name, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });
    const spawn = (file, args, { cwd }) => {
      const child = Object.assign(new EventEmitter(), { pid: process.pid, unref() {}, kill() {} });
      run(cwd, child);
      return child;
    };
    const dir = path.join(root, name, 'mailboxes');
    return createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir, platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, spawn, startWaitMs }).start();
  };
  const run = (box) => {
    fs.mkdirSync(path.join(box, '.relay'), { recursive: true });
    fs.writeFileSync(path.join(box, '.relay', 'state.json'), '{}');
    fs.writeFileSync(path.join(box, '.relay', 'relay.lock'), JSON.stringify({ pid: process.pid, mode: 'Start' }));
  };

  const slow = await start('slow', 20_000, (box) => setTimeout(run, 700, box));
  assert.deepEqual(slow.boxes.map((b) => b.running), [true, true, true, true, true]);
  assert.equal(slow.message, undefined);

  const before = Date.now();
  const ended = await start('ended', 20_000, (box, child) => setTimeout(() => child.emit('exit', 1), 50));
  assert.ok(Date.now() - before < 5_000, 'it answers once they have all ended');
  assert.equal(ended.running, false);
  assert.match(ended.message, /stopped right after starting/);

  const late = await start('late', 300, () => {});
  assert.deepEqual([late.running, late.starting], [false, true]);
  assert.match(late.message, /still starting/);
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
    notes: {
      'n-1': { state: 'pending' },
    },
    starts: {
      'T-1/W1': { task: 'T-1', worker: 'W1', state: 'launching' },
      'T-2/W1': { task: 'T-2', worker: 'W1', state: 'completed' },
      'T-5/W1': { task: 'T-5', worker: 'W1', state: 'known' },
    },
  }));

  for (const [id, state, addStart] of [
    ['T-1', 'QUEUED', true],
    ['T-2', 'IN_REVIEW', false],
    ['T-3', 'QUEUED', true],
    ['T-4', 'DONE', true],
    ['T-5', 'QUEUED', true],
  ]) {
    const tDir = path.join(claudeDir, 'tasks', id, 'workers');
    fs.mkdirSync(tDir, { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'tasks', id, 'status.md'), `**Current state:** ${state}\n`);
    if (addStart) fs.writeFileSync(path.join(tDir, 'W1-start.md'), '# Start\n');
  }

  // Without a coordinator enrolled, undeliverable state.notes are ignored; known starts still count.
  const st = ws.status();
  const claudeBox = st.boxes.find((b) => b.id === 'claude');
  assert.equal(claudeBox.pending, 3);

  // With a coordinator enrolled, state.notes pending items also count.
  fs.writeFileSync(path.join(claudeDir, '.relay', 'coordinator.json'), JSON.stringify({ session_id: 's-1' }));
  const stWithCoord = ws.status();
  assert.equal(stWithCoord.boxes.find((b) => b.id === 'claude').pending, 4);
});

test('createWorkspace.start launches live Windows PowerShell relays, bumps known start requests, and stops cleanly', { skip: process.platform !== 'win32' }, async (t) => {
  const root = tempDir(t, 'pleni-ada, llc - projects-');
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'repos');
  fs.mkdirSync(projectsDir, { recursive: true });

  const ws = createWorkspace({ dir, relaySrcDir: RELAY_SRC_DIR, projectsDir, platform: 'win32' });
  t.after(async () => {
    try {
      await ws.stop();
    } catch {
      // Best-effort shutdown before temp dir cleanup.
    }
    ws.close();
  });
  ws.ensure();

  // Seed a pre-existing baseline state where T-20261130-01-smoke/W1 was recorded as known.
  const agyDir = path.join(dir, 'antigravity');
  const wDir = path.join(agyDir, 'tasks', 'T-20261130-01-smoke', 'workers');
  fs.mkdirSync(path.join(agyDir, '.relay'), { recursive: true });
  fs.mkdirSync(wDir, { recursive: true });
  const startPath = path.join(wDir, 'W1-start.md');
  const startText = '# Start request\n- **Tool:** antigravity\n- **Type:** implementation\n- **Requested:** 2020-01-01 00:00:00\n';
  fs.writeFileSync(startPath, startText, 'utf8');
  fs.writeFileSync(path.join(agyDir, 'tasks', 'T-20261130-01-smoke', 'status.md'), '**Current state:** QUEUED\n', 'utf8');
  fs.writeFileSync(path.join(agyDir, '.relay', 'state.json'), JSON.stringify({
    starts: {
      'T-20261130-01-smoke/W1': { task: 'T-20261130-01-smoke', worker: 'W1', state: 'known' },
    },
  }), 'utf8');

  const started = await ws.start();
  assert.equal(started.ok, true);
  assert.equal(started.running, true);
  for (const box of started.boxes) {
    assert.equal(box.running, true, `${box.id} relay should stay running`);
    assert.ok(Number.isInteger(box.pid) && box.pid > 0, `${box.id} should have live pid`);
    assert.equal(fs.existsSync(path.join(dir, box.id, '.relay', 'relay.lock')), true);
  }
  assert.notEqual(fs.readFileSync(startPath, 'utf8'), startText, 'known W1-start.md should be bumped');

  const stopped = await ws.stop();
  assert.equal(stopped.running, false);
  await waitForPidsExit(started.boxes.map((b) => b.pid));
});

test('spawn-worker.ps1 -NewWorktree runs a stub worker in a path with spaces and a comma', { skip: process.platform !== 'win32' }, async (t) => {
  const root = tempDir(t, 'pleni-ada, llc - projects-');
  const projectsDir = path.join(root, 'repos');
  const repoDir = path.join(projectsDir, 'demo-app');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', repoDir], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'ada@example.com'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Ada'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(repoDir, 'index.js'), 'console.log(1);\n', 'utf8');
  execFileSync('git', ['-C', repoDir, 'add', '.'], { stdio: 'ignore' });
  execFileSync('git', ['-C', repoDir, 'commit', '-m', 'init'], { stdio: 'ignore' });
  const sha = execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  const boxRoot = path.join(root, 'mailboxes', 'antigravity');
  const wDir = path.join(boxRoot, 'tasks', 'T-20261130-02-path', 'workers');
  fs.mkdirSync(path.join(boxRoot, 'bin'), { recursive: true });
  fs.mkdirSync(wDir, { recursive: true });
  for (const f of fs.readdirSync(path.join(RELAY_SRC_DIR, 'bin'))) {
    if (f.endsWith('.ps1')) fs.copyFileSync(path.join(RELAY_SRC_DIR, 'bin', f), path.join(boxRoot, 'bin', f));
  }
  const stubAgy = path.join(root, 'stub-agy.js');
  fs.writeFileSync(
    stubAgy,
    [
      'console.log(JSON.stringify({ event: "init", conversation_id: "conv-path", init: { model: "gemini-2.5-pro" } }));',
      'console.log(JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "ok" } }));',
    ].join('\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(boxRoot, 'bin', 'relay-settings.json'),
    JSON.stringify({ projects_dir: projectsDir, worker_tools: ['antigravity'], antigravity_exe: stubAgy }, null, 2),
    'utf8',
  );
  const wtDir = path.join(projectsDir, '_worktrees', 'claude', 'T-20261130-02-path', 'demo-app');
  fs.writeFileSync(
    path.join(wDir, 'W1-brief.md'),
    [
      '# Worker brief',
      '- **Type:** implementation',
      `- **Worktree (your only working directory):** ${wtDir}`,
      `- **Repo folder:** ${repoDir}`,
      '- **Branch:** claude/T-20261130-02-path',
      `- **Base commit:** ${sha}`,
      '- **Tool:** antigravity',
    ].join('\n') + '\n',
    'utf8',
  );

  const psExe = `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const out = execFileSync(
    psExe,
    [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(boxRoot, 'bin', 'spawn-worker.ps1'),
      '-TaskId', 'T-20261130-02-path', '-Worker', 'W1', '-Type', 'implementation',
      '-Tool', 'antigravity', '-Effort', 'high', '-NewWorktree',
    ],
    { cwd: os.tmpdir(), encoding: 'utf8' },
  );
  assert.match(out, /Made the worktree/);
  const runFile = path.join(wDir, 'W1.run.json');
  const runsLedger = path.join(wDir, 'runs.md');
  let runJson = null;
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(runFile) && fs.existsSync(runsLedger)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(runFile, 'utf8').replace(/^\uFEFF/, ''));
        if (parsed.state && parsed.state !== 'running') {
          runJson = parsed;
          break;
        }
      } catch {
        // Runner may still be finishing its write.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.ok(runJson, 'W1.run.json should reach a terminal state');
  assert.equal(runJson.state, 'finished');
  assert.equal(fs.realpathSync.native(runJson.worktree), fs.realpathSync.native(wtDir));
  await waitForPidsExit([runJson.pid]);
});

test('createWorkspace.checkTools checks AI CLIs with stripped billing keys and hides local paths', async (t) => {
  const root = tempDir(t, 'pleni-ws-tools-');
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  for (const exe of ['codex.exe', 'claude.exe', 'agy.exe', 'grok.exe']) {
    fs.writeFileSync(path.join(binDir, exe), '', 'utf8');
  }

  const seenEnvs = [];
  const execStub = (file, args, opts, cb) => {
    seenEnvs.push(opts.env);
    const base = path.basename(file).toLowerCase();
    if (args[0] === '--version') {
      return cb(null, `${base} 1.2.3\n`, '');
    }
    if (base === 'codex.exe') return cb(null, 'Logged in using ChatGPT\n', '');
    if (base === 'claude.exe') return cb(Object.assign(new Error('not logged in'), { code: 1 }), JSON.stringify({ loggedIn: false }), '');
    if (base === 'agy.exe') return cb(null, 'gemini-4-neon-high\n', '');
    if (base === 'grok.exe') return cb(Object.assign(new Error('unauth'), { code: 1 }), '', 'You are not authenticated.');
    return cb(null, '', '');
  };

  const ws = createWorkspace({
    dir,
    relaySrcDir: RELAY_SRC_DIR,
    projectsDir,
    platform: 'win32',
    execFile: execStub,
    env: {
      PATH: binDir,
      SystemRoot: 'C:\\Windows',
      OPENAI_API_KEY: 'sk-secret',
      ANTHROPIC_API_KEY: 'ant-secret',
      XAI_API_KEY: 'xai-secret',
      GEMINI_API_KEY: 'gem-secret',
    },
    now: () => 1700000000000,
  });

  const st = await ws.checkTools();
  assert.equal(st.ok, true);
  assert.equal(st.tools.checkedAt, 1700000000000);
  const byId = Object.fromEntries(st.tools.items.map((item) => [item.id, item]));
  assert.equal(byId.codex.installed, true);
  assert.equal(byId.codex.signedIn, true);
  assert.equal(byId.codex.version, '1.2.3');
  assert.equal(byId.claude.signedIn, false);
  assert.equal(byId.antigravity.signedIn, true);
  assert.equal(byId.grok.signedIn, false);
  assert.equal(JSON.stringify(st).includes(binDir), false);
  assert.equal(JSON.stringify(st).includes(projectsDir), false);
  for (const envUsed of seenEnvs) {
    assert.equal('OPENAI_API_KEY' in envUsed, false);
    assert.equal('ANTHROPIC_API_KEY' in envUsed, false);
    assert.equal('XAI_API_KEY' in envUsed, false);
    assert.equal('GEMINI_API_KEY' in envUsed, false);
  }
});

test('createWorkspace.enroll creates HQ coordinator orders, enrolls planner and coordinator threads, and clears halt', async (t) => {
  const root = tempDir(t, 'pleni-ws-enroll-');
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, 'codex.exe'), '', 'utf8');

  const calls = [];
  const execStub = (file, args, opts, cb) => {
    calls.push({ file, args, cwd: opts.cwd });
    if (file.endsWith('codex.exe')) {
      const threadId = opts.cwd === path.join(dir, 'hq') ? 'thread-planner-1' : 'thread-coord-2';
      return cb(null, `${JSON.stringify({ type: 'thread.started', thread_id: threadId })}\n`, '');
    }
    return cb(null, 'OK', '');
  };
  const spawnStub = () => ({ pid: 0, once() {}, unref() {} });

  const ws = createWorkspace({
    dir,
    relaySrcDir: RELAY_SRC_DIR,
    projectsDir,
    platform: 'win32',
    execFile: execStub,
    spawn: spawnStub,
    env: { PATH: binDir, SystemRoot: 'C:\\Windows' },
  });

  const res = await ws.enroll({
    orchestrator: { plannerModel: 'gpt-5.4', plannerEffort: 'high', coordinatorModel: 'gpt-5.4-mini', coordinatorEffort: 'medium' },
  });
  assert.equal(res.ok, true);
  assert.equal(
    fs.existsSync(path.join(projectsDir, '_coordinators', 'hq', 'AGENTS.md')),
    true,
  );
  const psCalls = calls.filter((c) => c.args.includes('-EnrollCodex') || c.args.includes('-Enroll') || c.args.includes('-ClearHalt'));
  assert.ok(psCalls.some((c) => c.args.includes('-EnrollCodex') && c.args.includes('thread-planner-1')));
  assert.ok(psCalls.some((c) => c.args.includes('-Enroll') && c.args.includes('thread-coord-2')));
  assert.ok(psCalls.some((c) => c.args.includes('-ClearHalt')));
});

test('createWorkspace.enroll falls back to Codex default model when requested -m model is unsupported', async (t) => {
  const root = tempDir(t, 'pleni-ws-model-fallback-');
  const dir = path.join(root, 'mailboxes');
  const projectsDir = path.join(root, 'projects');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, 'codex.exe'), '', 'utf8');

  const execStub = (file, args, opts, cb) => {
    if (file.endsWith('codex.exe')) {
      if (args.includes('-m')) {
        return cb(null, [
          JSON.stringify({ type: 'thread.started', thread_id: 'bad-thread' }),
          JSON.stringify({ type: 'event_msg', payload: { error: { message: 'model_not_found' } } }),
        ].join('\n'), '');
      }
      const tid = opts.cwd === path.join(dir, 'hq') ? 'fallback-planner-1' : 'fallback-coord-2';
      return cb(null, `${JSON.stringify({ type: 'thread.started', thread_id: tid })}\n`, '');
    }
    return cb(null, 'OK', '');
  };
  const spawnStub = () => ({ pid: 0, once() {}, unref() {} });

  const ws = createWorkspace({
    dir,
    relaySrcDir: RELAY_SRC_DIR,
    projectsDir,
    platform: 'win32',
    execFile: execStub,
    spawn: spawnStub,
    env: { PATH: binDir, SystemRoot: 'C:\\Windows' },
  });

  const res = await ws.enroll({
    orchestrator: { plannerModel: 'gpt-5.4', plannerEffort: 'high', coordinatorModel: 'gpt-5.4', coordinatorEffort: 'high' },
  });
  assert.equal(res.ok, true);
});
