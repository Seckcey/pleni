// Workspace mailboxes: keeps HQ and the four fixed AI tool lab mailboxes ready, checks their
// relay status, and starts, stops, or clears halts for them on Windows PowerShell.
import { execFile as nodeExecFile, spawn as nodeSpawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanOrchestrator, renameWithRetry } from './config.js';
import { stripBom } from './jsonl.js';

export const FIXED_LAB_BOXES = Object.freeze([
  Object.freeze({ id: 'codex', name: 'OpenAI Codex', tool: 'codex' }),
  Object.freeze({ id: 'claude', name: 'Claude Code', tool: 'claude' }),
  Object.freeze({ id: 'antigravity', name: 'Antigravity Gemini', tool: 'antigravity' }),
  Object.freeze({ id: 'grok', name: 'Grok Build', tool: 'grok' }),
]);

export const ORCHESTRATOR_EFFORTS = Object.freeze(['low', 'medium', 'high', 'xhigh']);

const STRIPPED_API_KEYS = new Set([
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'XAI_API_KEY',
  'GROK_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
]);

const DEFAULT_REPO_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PLAIN_WINDOWS_DIR = /^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$/;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_LOCK_BYTES = 64 * 1024;
const MAX_ALERT_BYTES = 64 * 1024;
const MAX_ALERT_CHARS = 300;
const START_SETTLE_MS = 300;
const START_WAIT_MS = 30_000; // a slow computer can need many seconds to start five relays
const RELAY_COMMAND_TIMEOUT_MS = 45_000;
const TOOL_CHECK_TIMEOUT_MS = 15_000;
const ENROLL_TIMEOUT_MS = 90_000;

const MESSAGES = Object.freeze({
  windowsOnly: 'The mailbox relay runs on Windows PowerShell.',
  cloneOnly: 'The mailbox relay comes only with a clone of Pleni. The guide on GitHub says how to get one.',
  unknownBox: 'Unknown mailbox.',
  codexMissing: 'Codex CLI was not found on this computer. Install Codex and run "codex login" first.',
  enrollDirMissing: 'Create the projects folder before enrolling HQ.',
});

const AI_TOOLS = Object.freeze([
  Object.freeze({
    id: 'codex',
    name: 'Codex',
    cmd: 'codex',
    fallbackDirs: Object.freeze(['LocalAppData\\Programs\\OpenAI\\Codex\\bin', 'AppData\\npm']),
    versionArgs: Object.freeze(['--version']),
    statusArgs: Object.freeze(['login', 'status']),
    loginCommand: 'codex login',
    updateCommand: 'npm install -g @openai/codex@latest',
  }),
  Object.freeze({
    id: 'claude',
    name: 'Claude Code',
    cmd: 'claude',
    fallbackDirs: Object.freeze(['.local\\bin', 'AppData\\npm', 'LocalAppData\\Programs\\claude-code']),
    versionArgs: Object.freeze(['--version']),
    statusArgs: Object.freeze(['auth', 'status']),
    loginCommand: 'claude auth login',
    updateCommand: 'claude update',
  }),
  Object.freeze({
    id: 'antigravity',
    name: 'Antigravity',
    cmd: 'agy',
    fallbackDirs: Object.freeze(['LocalAppData\\agy\\bin', 'LocalAppData\\Programs\\antigravity\\bin']),
    versionArgs: Object.freeze(['--version']),
    statusArgs: Object.freeze(['models']),
    loginCommand: 'agy',
    updateCommand: 'agy update',
  }),
  Object.freeze({
    id: 'grok',
    name: 'Grok',
    cmd: 'grok',
    fallbackDirs: Object.freeze(['.grok\\bin']),
    versionArgs: Object.freeze(['--version']),
    statusArgs: Object.freeze(['models']),
    loginCommand: 'grok login',
    updateCommand: 'grok update',
  }),
]);

// Returns a shallow copy of env with API billing keys removed (matching case-insensitively on
// Windows keys), so child processes strictly use local subscriptions.
export function stripApiKeys(env = process.env) {
  const out = {};
  if (!env || typeof env !== 'object') return out;
  for (const [key, value] of Object.entries(env)) {
    if (!STRIPPED_API_KEYS.has(key.toUpperCase())) out[key] = value;
  }
  return out;
}

// Manages the local HQ and 4 fixed lab mailboxes under `dir`. Only a clone holds the relay's files.
// A copy from npm has none, and the next update replaces its folder, so a task kept there would be
// lost: without them (`installed` is false) nothing is written or started, and `hqRoot` is null.
export function createWorkspace({
  dir = path.join(DEFAULT_REPO_DIR, 'mailboxes'),
  relaySrcDir = path.join(DEFAULT_REPO_DIR, 'relay'),
  projectsDir = path.dirname(DEFAULT_REPO_DIR),
  platform = process.platform,
  spawn = nodeSpawn,
  execFile = nodeExecFile,
  env = process.env,
  now = Date.now,
  startWaitMs = START_WAIT_MS,
} = {}) {
  const installed = fs.existsSync(path.join(relaySrcDir, 'bin', 'bridge-relay.ps1'));
  const hqRoot = path.join(dir, 'hq');
  const boxes = [
    { id: 'hq', name: 'HQ', tool: 'codex', root: hqRoot, isHq: true },
    ...FIXED_LAB_BOXES.map((b) => ({ id: b.id, name: b.name, tool: b.tool, root: path.join(dir, b.id), isHq: false })),
  ];
  const tracked = new Set();
  const coordDir = projectsDir ? path.join(projectsDir, '_coordinators', 'hq') : '';
  let lastSettings = null;
  let lastTools = null;

  function ensure(settings) {
    if (settings !== undefined) lastSettings = settings;
    if (!installed) return;
    const current = settings ?? lastSettings;
    fs.mkdirSync(dir, { recursive: true });
    for (const box of boxes) {
      ensureBox(box, current);
    }
  }

  function ensureBox(box, settings) {
    fs.mkdirSync(box.root, { recursive: true });
    copyDirFiles(path.join(relaySrcDir, 'bin'), path.join(box.root, 'bin'), '.ps1');
    copyDirFiles(path.join(relaySrcDir, 'templates'), path.join(box.root, 'templates'), '.md');
    copyIfSourceExists(path.join(relaySrcDir, 'PROTOCOL.md'), path.join(box.root, 'README.md'));
    const coordSrc = path.join(relaySrcDir, 'COORDINATOR.md');
    copyIfSourceExists(coordSrc, path.join(box.root, 'CLAUDE.md'));
    copyIfSourceExists(coordSrc, path.join(box.root, 'coordinator', 'AGENTS.md'));
    if (box.isHq) {
      copyIfSourceExists(path.join(relaySrcDir, 'ORCHESTRATOR.md'), path.join(box.root, 'AGENTS.md'));
      if (coordDir && projectsDir && fs.existsSync(projectsDir)) {
        copyIfSourceExists(coordSrc, path.join(coordDir, 'AGENTS.md'));
      }
    }

    fs.mkdirSync(path.join(box.root, 'tasks'), { recursive: true });
    writeIfMissing(path.join(box.root, 'CODEX-QUEUE.md'), '# Codex queue\n');
    writeIfMissing(path.join(box.root, 'STATUS.md'), '# Status board\n');

    if (!readLockStatus(box.root).running) {
      const relaySettings = box.isHq
        ? {
            role: 'hq',
            projects_dir: projectsDir,
            worker_tools: ['codex', 'claude', 'antigravity', 'grok'],
            agent_tools: [],
            start_requests: true,
            projects: FIXED_LAB_BOXES.map((b) => ({
              id: b.id,
              name: b.name,
              mailbox: path.join(dir, b.id),
            })),
          }
        : {
            hq_dir: hqRoot,
            projects_dir: projectsDir,
            worker_tools: [box.tool],
            agent_tools: [],
            start_requests: true,
          };
      writeJsonIfChanged(path.join(box.root, 'bin', 'relay-settings.json'), relaySettings);
    }

    const orch = settings?.orchestrator;
    if (isObject(orch)) {
      updateModelFile(path.join(box.root, '.relay', 'coordinator.json'), orch.coordinatorModel, orch.coordinatorEffort);
      updateModelFile(path.join(box.root, '.relay', 'codex.json'), orch.plannerModel, orch.plannerEffort);
    }
  }

  function status(settings) {
    if (settings !== undefined) lastSettings = settings;
    const current = settings ?? lastSettings;
    const list = (installed ? boxes : []).map((box) => {
      const lock = readLockStatus(box.root);
      const state = readJson(path.join(box.root, '.relay', 'state.json'), MAX_JSON_BYTES);
      const coord = readJson(path.join(box.root, '.relay', 'coordinator.json'), MAX_JSON_BYTES);
      const codex = readJson(path.join(box.root, '.relay', 'codex.json'), MAX_JSON_BYTES);
      const lastAlert = readLastAlertLine(path.join(box.root, '.relay', 'alerts.md'));
      const health = boxHealth(state, lastAlert);
      const hasCoord = isObject(coord);
      return {
        id: box.id,
        name: box.name,
        tool: box.tool,
        running: lock.running,
        pid: lock.pid,
        halted: health.halted,
        haltReason: health.haltReason,
        pending: countBoxPending(box.root, state, hasCoord ? health.pending : 0),
        coordinator: hasCoord,
        planner: isObject(codex),
      };
    });
    return {
      ok: true,
      demo: false,
      clone: installed,
      supported: installed && platform === 'win32',
      running: list.some((b) => b.running),
      halted: list.some((b) => b.halted),
      orchestrator: cleanOrchestrator(current?.orchestrator),
      boxes: list,
      tools: lastTools,
    };
  }

  async function start(settings) {
    if (!installed) return refuse(409, MESSAGES.cloneOnly);
    if (platform !== 'win32') return refuse(409, MESSAGES.windowsOnly);
    if (settings !== undefined) lastSettings = settings;
    ensure(settings);
    const psExe = powershellExe(env);
    const childEnv = stripApiKeys(env);
    let spawned = 0;
    const starting = []; // [{ box, child }]
    let hasLiveChild = false;
    for (const box of boxes) {
      if (readLockStatus(box.root).running) continue;
      const script = path.join(box.root, 'bin', 'bridge-relay.ps1');
      let child = null;
      try {
        // Windows PowerShell 5.1 exits immediately when launched detached without a console buffer,
        // so keep detached false with windowsHide true (CREATE_NO_WINDOW) and unref the handle.
        child = spawn(
          psExe,
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Start', '-DebounceSeconds', '3', '-PollSeconds', '4'],
          {
            cwd: box.root,
            env: childEnv,
            detached: false,
            stdio: 'ignore',
            windowsHide: true,
          },
        );
      } catch {
        child = null;
      }
      if (!child) continue;
      spawned++;
      if (toPid(child.pid) && processAlive(child.pid)) hasLiveChild = true;
      starting.push({ box, child });
      tracked.add(child);
      child.once?.('exit', () => tracked.delete(child));
      child.once?.('close', () => tracked.delete(child));
      child.once?.('error', () => tracked.delete(child));
      child.unref?.();
    }
    if (spawned > 0) {
      if (hasLiveChild) {
        // A relay is settled once it runs, or once its program has ended.
        const settled = ({ box, child }) => !tracked.has(child)
          || (readLockStatus(box.root).running && fs.existsSync(path.join(box.root, '.relay', 'state.json')));
        const deadline = now() + startWaitMs;
        while (now() < deadline && !starting.every(settled)) await delay(150, now);
        for (const box of boxes) {
          const stateFile = path.join(box.root, '.relay', 'state.json');
          if (!fs.existsSync(stateFile)) continue;
          const boxState = readJson(stateFile, MAX_JSON_BYTES);
          bumpQueuedStartRequests(box.root, boxState, now());
        }
      } else {
        await delay(START_SETTLE_MS, now);
      }
    }
    const result = status(settings);
    if (hasLiveChild && !result.running) {
      result.starting = starting.some(({ child }) => tracked.has(child));
      result.message = result.starting
        ? 'The relay is still starting. That can take a minute on a slow computer.'
        : 'The relay stopped right after starting. Restart Pleni if you just updated it, then try Start relay again.';
    }
    return result;
  }

  async function stop(settings) {
    if (!installed) return refuse(409, MESSAGES.cloneOnly);
    if (settings !== undefined) lastSettings = settings;
    if (platform === 'win32') {
      const psExe = powershellExe(env);
      const childEnv = stripApiKeys(env);
      await runPs(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(hqRoot, 'bin', 'bridge-relay.ps1'), '-StopAll'], hqRoot, childEnv);
      for (const box of boxes) {
        if (!readLockStatus(box.root).running) continue;
        await runPs(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(box.root, 'bin', 'bridge-relay.ps1'), '-Stop'], box.root, childEnv);
      }
    }
    terminateTracked(tracked);
    return status(settings);
  }

  async function clearHalt(boxId = 'all', settings) {
    if (!installed) return refuse(409, MESSAGES.cloneOnly);
    if (settings !== undefined) lastSettings = settings;
    if (typeof boxId !== 'string') return refuse(400, MESSAGES.unknownBox);
    const targets = boxId === 'all' ? boxes : boxes.filter((b) => b.id === boxId);
    if (targets.length === 0) return refuse(400, MESSAGES.unknownBox);
    if (platform !== 'win32') return refuse(409, MESSAGES.windowsOnly);
    const psExe = powershellExe(env);
    const childEnv = stripApiKeys(env);
    for (const box of targets) {
      await runPs(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(box.root, 'bin', 'bridge-relay.ps1'), '-ClearHalt'], box.root, childEnv);
    }
    return status(settings);
  }

  async function checkTools(settings) {
    if (settings !== undefined) lastSettings = settings;
    const childEnv = stripApiKeys(env);
    const psExe = powershellExe(env);
    const checked = [];
    for (const spec of AI_TOOLS) {
      checked.push(await inspectTool(spec, execFile, psExe, env, childEnv, platform, hqRoot));
    }
    lastTools = { checkedAt: now(), items: checked };
    return status(settings);
  }

  async function enroll(settings) {
    if (!installed) return refuse(409, MESSAGES.cloneOnly);
    if (settings !== undefined) lastSettings = settings;
    if (platform !== 'win32') return refuse(409, MESSAGES.windowsOnly);
    if (!coordDir || !projectsDir || !fs.existsSync(projectsDir)) {
      return refuse(400, MESSAGES.enrollDirMissing);
    }

    ensure(settings);
    const current = settings ?? lastSettings;
    const orch = cleanOrchestrator(current?.orchestrator);
    const psExe = powershellExe(env);
    const childEnv = stripApiKeys(env);

    // Stop HQ relay before rewriting planner/coordinator enrollments so its lock and stamps stay consistent.
    if (readLockStatus(hqRoot).running) {
      await runPs(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(hqRoot, 'bin', 'bridge-relay.ps1'), '-Stop'], hqRoot, childEnv);
    }

    const codexSpec = AI_TOOLS[0];
    const codexBin = findCliBinary(codexSpec.cmd, codexSpec.fallbackDirs, env, platform);
    const plannerJson = readJson(path.join(hqRoot, '.relay', 'codex.json'), MAX_JSON_BYTES);
    const coordJson = readJson(path.join(hqRoot, '.relay', 'coordinator.json'), MAX_JSON_BYTES);
    const hasPlanner = typeof plannerJson?.thread_id === 'string' && plannerJson.thread_id.trim().length > 0;
    const hasCoord = coordJson?.tool === 'codex' && typeof coordJson?.thread_id === 'string' && coordJson.thread_id.trim().length > 0;

    if ((!hasPlanner || !hasCoord) && !codexBin) {
      return refuse(409, MESSAGES.codexMissing);
    }

    if (!hasPlanner) {
      const boot = await runCodexThread(execFile, psExe, codexBin, hqRoot, orch.plannerModel, orch.plannerEffort, 'Reply with READY only. Do not create tasks or edit files yet.', childEnv, platform);
      if (!boot.ok) return refuse(409, boot.error);
      const enr = await execResult(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(hqRoot, 'bin', 'bridge-relay.ps1'), '-EnrollCodex', '-ThreadId', boot.threadId], { cwd: hqRoot, env: childEnv, timeout: RELAY_COMMAND_TIMEOUT_MS, windowsHide: true });
      if (enr.code !== 0) return refuse(500, firstText(enr.stderr, enr.stdout, 'Could not save HQ planner enrollment.'));
    }

    if (!hasCoord) {
      copyIfSourceExists(path.join(relaySrcDir, 'COORDINATOR.md'), path.join(coordDir, 'AGENTS.md'));
      const boot = await runCodexThread(execFile, psExe, codexBin, coordDir, orch.coordinatorModel, orch.coordinatorEffort, 'Reply with READY only. Wait for relay turns.', childEnv, platform);
      if (!boot.ok) return refuse(409, boot.error);
      const enr = await execResult(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(hqRoot, 'bin', 'bridge-relay.ps1'), '-Enroll', '-Tool', 'codex', '-ThreadId', boot.threadId, '-Model', orch.coordinatorModel, '-Effort', orch.coordinatorEffort], { cwd: hqRoot, env: childEnv, timeout: RELAY_COMMAND_TIMEOUT_MS, windowsHide: true });
      if (enr.code !== 0) return refuse(500, firstText(enr.stderr, enr.stdout, 'Could not save HQ coordinator enrollment.'));
    }

    ensure(settings);
    await runPs(execFile, psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(hqRoot, 'bin', 'bridge-relay.ps1'), '-ClearHalt'], hqRoot, childEnv);
    return start(settings);
  }

  function close() {
    terminateTracked(tracked);
  }

  return { dir, hqRoot: installed ? hqRoot : null, installed, ensure, status, start, stop, clearHalt, checkTools, enroll, close };
}

function powershellExe(env) {
  const sys = env?.SystemRoot ?? env?.SYSTEMROOT;
  const winDir = typeof sys === 'string' && PLAIN_WINDOWS_DIR.test(sys) ? sys.replace(/\\+$/, '') : 'C:\\Windows';
  return `${winDir}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

function runPs(execFile, file, args, cwd, env) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { cwd, env, timeout: RELAY_COMMAND_TIMEOUT_MS, windowsHide: true }, () => resolve());
    } catch {
      resolve();
    }
  });
}

function execResult(execFile, file, args, opts) {
  return new Promise((resolve) => {
    try {
      const child = execFile(file, args, opts, (err, stdout = '', stderr = '') => {
        const code = err ? (Number.isInteger(err.code) ? err.code : 1) : 0;
        resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || ''), err: err || null });
      });
      child?.stdin?.end?.();
    } catch (err) {
      resolve({ code: 1, stdout: '', stderr: err?.message ? String(err.message) : '', err });
    }
  });
}

function runCli(execFile, psExe, binPath, args, cwd, childEnv, platform, timeoutMs = TOOL_CHECK_TIMEOUT_MS) {
  if (platform === 'win32' && /\.(?:cmd|ps1)$/i.test(binPath)) {
    const psEnv = { ...childEnv, PLENI_CLI_BIN: binPath, PLENI_CLI_ARGS: JSON.stringify(args) };
    return execResult(execFile, psExe, ['-NoProfile', '-NonInteractive', '-Command', '$a = @((ConvertFrom-Json $env:PLENI_CLI_ARGS)); & $env:PLENI_CLI_BIN @a'], { cwd, env: psEnv, timeout: timeoutMs, windowsHide: true });
  }
  return execResult(execFile, binPath, args, { cwd, env: childEnv, timeout: timeoutMs, windowsHide: true });
}

function findCliBinary(cmd, fallbackDirs, env, platform) {
  const pathVal = env?.PATH ?? env?.Path ?? env?.path ?? '';
  const dirs = String(pathVal).split(path.delimiter).filter(Boolean);
  if (platform === 'win32') {
    const roots = [
      env?.LOCALAPPDATA ? path.dirname(env.LOCALAPPDATA) : '',
      env?.USERPROFILE || '',
      os.homedir(),
    ].filter(Boolean);
    for (const rel of fallbackDirs || []) {
      for (const base of roots) {
        if (/^(LocalAppData|AppData)\\/i.test(rel)) {
          const special = /^LocalAppData\\/i.test(rel) ? env?.LOCALAPPDATA : env?.APPDATA;
          if (special) dirs.push(path.join(special, rel.replace(/^(?:LocalAppData|AppData)\\/i, '')));
        } else {
          dirs.push(path.join(base, rel));
        }
      }
    }
    const exts = ['.exe', '.cmd', '.ps1'];
    for (const ext of exts) {
      for (const dir of dirs) {
        const candidate = path.join(dir, `${cmd}${ext}`);
        try {
          if (fs.statSync(candidate).isFile()) return candidate;
        } catch {
          // Try next directory or extension.
        }
      }
    }
    return '';
  }
  for (const dir of dirs) {
    const candidate = path.join(dir, cmd);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Try next directory.
    }
  }
  return '';
}

function parseVersionText(raw) {
  const first = String(raw || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const m = /(\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)/.exec(first);
  return m ? m[1] : clipText(first, 40) || '';
}

async function inspectTool(spec, execFile, psExe, env, childEnv, platform, cwd) {
  const binPath = findCliBinary(spec.cmd, spec.fallbackDirs, env, platform);
  if (!binPath) {
    return {
      id: spec.id,
      name: spec.name,
      cmd: spec.cmd,
      installed: false,
      version: '',
      signedIn: false,
      summary: `Not found on PATH. Install ${spec.name} on this computer, then run "${spec.loginCommand}".`,
      loginCommand: spec.loginCommand,
      updateCommand: spec.updateCommand,
    };
  }
  const safeCwd = fs.existsSync(cwd) ? cwd : os.tmpdir();
  const verRes = await runCli(execFile, psExe, binPath, [...spec.versionArgs], safeCwd, childEnv, platform);
  const version = parseVersionText(verRes.stdout || verRes.stderr);
  const stRes = await runCli(execFile, psExe, binPath, [...spec.statusArgs], safeCwd, childEnv, platform);
  const evaluated = evaluateToolStatus(spec, stRes);
  return {
    id: spec.id,
    name: spec.name,
    cmd: spec.cmd,
    installed: true,
    version,
    signedIn: evaluated.signedIn,
    summary: evaluated.summary,
    loginCommand: spec.loginCommand,
    updateCommand: spec.updateCommand,
  };
}

function evaluateToolStatus(spec, res) {
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  const authErrRe = /(not authenticated|not signed in|not logged in|unauthorized|authentication required|sign in)/i;
  if (spec.id === 'claude') {
    const jsonMatch = /\{[\s\S]*\}/.exec(res.stdout || '');
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.loggedIn === true) {
          return { signedIn: true, summary: 'Signed in with your Claude subscription.' };
        }
        return { signedIn: false, summary: `Not signed in. Run "${spec.loginCommand}" in PowerShell and pick your Claude subscription.` };
      } catch {
        // Fall through to plain text check.
      }
    }
  }
  if (spec.id === 'codex') {
    if (/logged in/i.test(combined) && !/not logged in/i.test(combined)) {
      return { signedIn: true, summary: clipText(combined.split(/\r?\n/)[0], 140) || 'Signed in with ChatGPT.' };
    }
    return { signedIn: false, summary: `Not signed in. Run "${spec.loginCommand}" in PowerShell to sign in with ChatGPT.` };
  }
  if (authErrRe.test(combined)) {
    return { signedIn: false, summary: `Not signed in. Run "${spec.loginCommand}" in PowerShell on this computer.` };
  }
  if (res.code === 0 && combined.length > 0) {
    return { signedIn: true, summary: `Signed in to ${spec.name}.` };
  }
  return { signedIn: false, summary: `Could not confirm sign-in. Run "${spec.loginCommand}" in PowerShell.` };
}

async function runCodexThread(execFile, psExe, codexBin, cwd, model, effort, prompt, childEnv, platform) {
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', cwd];
  if (model) args.push('-m', model);
  if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
  args.push(prompt);
  const res = await runCli(execFile, psExe, codexBin, args, cwd, childEnv, platform, ENROLL_TIMEOUT_MS);
  let threadId = '';
  let turnError = '';
  for (const line of String(res.stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const ev = JSON.parse(trimmed);
      if (ev.type === 'thread.started' && typeof ev.thread_id === 'string' && ev.thread_id.trim()) {
        threadId = ev.thread_id.trim();
      }
      const msg = ev.error?.message ?? ev.payload?.error?.message;
      if (typeof msg === 'string' && msg.trim()) turnError = msg.trim();
    } catch {
      // Ignore non-JSON line.
    }
  }
  if (turnError && model) {
    return runCodexThread(execFile, psExe, codexBin, cwd, '', effort, prompt, childEnv, platform);
  }
  if (threadId && !turnError) return { ok: true, threadId };
  const combined = `${turnError}\n${res.stderr || ''}\n${res.stdout || ''}`;
  if (/(not logged in|not signed in|unauthorized|sign in)/i.test(combined)) {
    return { ok: false, error: 'Codex is not signed in. Run "codex login" in PowerShell first.' };
  }
  return { ok: false, error: firstText(turnError, res.stderr, res.stdout, 'Codex did not return a conversation thread id.') };
}

function delay(ms, _now) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function terminateTracked(tracked) {
  for (const child of [...tracked]) {
    tracked.delete(child);
    try {
      child.kill?.();
    } catch {
      // Child already exited.
    }
  }
}

function copyDirFiles(srcDir, destDir, ext) {
  let entries;
  try {
    entries = fs.readdirSync(srcDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(ext)) continue;
    copyIfSourceExists(path.join(srcDir, entry.name), path.join(destDir, entry.name));
  }
}

function copyIfSourceExists(src, dest) {
  let data;
  try {
    const stat = fs.statSync(src, { throwIfNoEntry: false });
    if (!stat?.isFile()) return;
    data = fs.readFileSync(src);
  } catch {
    return;
  }
  try {
    const existing = fs.readFileSync(dest);
    if (Buffer.compare(data, existing) === 0) return;
  } catch {
    // Missing or unreadable target gets written below.
  }
  writeAtomicBuffer(dest, data);
}

function writeIfMissing(file, text) {
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, text, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  }
}

function writeJsonIfChanged(file, value) {
  const next = `${JSON.stringify(value, null, 2)}\n`;
  try {
    if (fs.readFileSync(file, 'utf8') === next) return;
  } catch {
    // Missing or unreadable file gets written below.
  }
  writeAtomicBuffer(file, Buffer.from(next, 'utf8'));
}

function updateModelFile(file, model, effort) {
  const nextModel = typeof model === 'string' && model.trim() ? model.trim() : null;
  const nextEffort = typeof effort === 'string' && effort.trim() ? effort.trim() : null;
  if (!nextModel && !nextEffort) return;
  const data = readJson(file, MAX_JSON_BYTES);
  if (!isObject(data)) return;
  let changed = false;
  const next = { ...data };
  if (nextModel && next.model !== nextModel) {
    next.model = nextModel;
    changed = true;
  }
  if (nextEffort && next.effort !== nextEffort) {
    next.effort = nextEffort;
    changed = true;
  }
  if (changed) writeAtomicBuffer(file, Buffer.from(`${JSON.stringify(next, null, 2)}\n`, 'utf8'));
}

function writeAtomicBuffer(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  try {
    const fd = fs.openSync(temp, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, data);
    } finally {
      fs.closeSync(fd);
    }
    renameWithRetry(temp, file);
  } catch (err) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Keep the original write error.
    }
    throw err;
  }
}

function readLockStatus(boxRoot) {
  const file = path.join(boxRoot, '.relay', 'relay.lock');
  let text;
  try {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > MAX_LOCK_BYTES) return { running: false, pid: null };
    text = stripBom(fs.readFileSync(file, 'utf8'));
  } catch {
    return { running: false, pid: null };
  }
  const pid = parseLockPid(text);
  const running = Boolean(pid && processAlive(pid));
  return { running, pid: running ? pid : null };
}

function parseLockPid(text) {
  try {
    const value = JSON.parse(text);
    if (isObject(value)) return toPid(value.pid);
    return toPid(value);
  } catch {
    const m = /^\s*(?:pid\s*[:=]\s*)?(\d{1,10})\s*$/im.exec(text);
    return m ? toPid(Number(m[1])) : null;
  }
}

function toPid(value) {
  const pid = typeof value === 'string' && /^\d{1,10}$/.test(value.trim()) ? Number(value) : value;
  return Number.isSafeInteger(pid) && pid > 0 && pid <= 0x7fffffff ? pid : null;
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readJson(file, maxBytes) {
  try {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > maxBytes) return null;
    return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function readLastAlertLine(file) {
  try {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size === 0) return null;
    let text;
    if (st.size <= MAX_ALERT_BYTES) {
      text = stripBom(fs.readFileSync(file, 'utf8'));
    } else {
      const fd = fs.openSync(file, 'r');
      try {
        const buf = Buffer.alloc(MAX_ALERT_BYTES);
        let got = 0;
        while (got < MAX_ALERT_BYTES) {
          const n = fs.readSync(fd, buf, got, MAX_ALERT_BYTES - got, st.size - MAX_ALERT_BYTES + got);
          if (n <= 0) break;
          got += n;
        }
        text = buf.toString('utf8', 0, got);
        const nl = text.indexOf('\n');
        if (nl !== -1) text = text.slice(nl + 1);
      } finally {
        fs.closeSync(fd);
      }
    }
    const lines = text.split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const trimmed = lines[i].trim();
      if (trimmed) return clipText(trimmed, MAX_ALERT_CHARS);
    }
    return null;
  } catch {
    return null;
  }
}

function boxHealth(state, lastAlert) {
  const failures = typeof state?.failures === 'number' && Number.isFinite(state.failures) ? state.failures : 0;
  const haltText = firstText(state?.halt_reason, state?.halt, state?.guard_halt, state?.codex_halt);
  const halted = Boolean(state?.halted === true || haltText !== null || failures >= 3);
  const haltReason = halted ? (haltText ?? lastAlert ?? null) : null;
  return {
    halted,
    haltReason,
    pending: countPending(state?.notes),
  };
}

function countPending(notes) {
  const list = Array.isArray(notes) ? notes : isObject(notes) ? Object.values(notes) : [];
  let count = 0;
  for (const item of list) {
    if (isObject(item) && item.state === 'pending') count++;
  }
  return count;
}

function countBoxPending(boxRoot, state, noteCount) {
  let count = noteCount;
  const trackedStarts = new Set();
  const starts = isObject(state?.starts) ? Object.values(state.starts) : [];
  for (const item of starts) {
    if (!isObject(item)) continue;
    if (item.state === 'new' || item.state === 'launching') count++;
    if (item.task && item.worker && item.state !== 'known') {
      trackedStarts.add(`${item.task}/${item.worker}`);
    }
  }
  const tasksDir = path.join(boxRoot, 'tasks');
  let taskEntries;
  try {
    taskEntries = fs.readdirSync(tasksDir, { withFileTypes: true });
  } catch {
    return count;
  }
  for (const entry of taskEntries) {
    if (!entry.isDirectory()) continue;
    const taskDir = path.join(tasksDir, entry.name);
    if (isTaskClosed(path.join(taskDir, 'status.md'))) continue;
    const workersDir = path.join(taskDir, 'workers');
    let workerFiles;
    try {
      workerFiles = fs.readdirSync(workersDir);
    } catch {
      continue;
    }
    const startMatch = workerFiles.find((f) => /^W\d{1,3}-start\.md$/i.test(f));
    if (!startMatch) continue;
    const workerId = startMatch.replace(/-start\.md$/i, '').toUpperCase();
    if (trackedStarts.has(`${entry.name}/${workerId}`)) continue;
    if (fs.existsSync(path.join(workersDir, `${workerId}.run.json`))) continue;
    count++;
  }
  return count;
}

function isTaskClosed(statusFile) {
  try {
    const st = fs.statSync(statusFile, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size > MAX_LOCK_BYTES) return false;
    const text = stripBom(fs.readFileSync(statusFile, 'utf8'));
    const m = /^\s*(?:[-*+]\s+)?\*\*Current state:?\*\*:?\s*(.*)$/im.exec(text);
    if (!m) return false;
    const stateWord = m[1].trim().split(/[\s.(]/)[0].toUpperCase();
    return /^(DONE|CANCELL?ED|COMPLETED?|NO_CLAUDE_DISPATCH)(_|$)/.test(stateWord);
  } catch {
    return false;
  }
}

function bumpQueuedStartRequests(boxRoot, state, nowMs) {
  const tasksDir = path.join(boxRoot, 'tasks');
  let taskEntries;
  try {
    taskEntries = fs.readdirSync(tasksDir, { withFileTypes: true });
  } catch {
    return;
  }
  const stamp = formatStartStamp(nowMs);
  for (const entry of taskEntries) {
    if (!entry.isDirectory()) continue;
    const taskDir = path.join(tasksDir, entry.name);
    if (isTaskClosed(path.join(taskDir, 'status.md'))) continue;
    const workersDir = path.join(taskDir, 'workers');
    let workerFiles;
    try {
      workerFiles = fs.readdirSync(workersDir);
    } catch {
      continue;
    }
    for (const file of workerFiles) {
      if (!/^W\d{1,3}-start\.md$/i.test(file)) continue;
      const workerId = file.replace(/-start\.md$/i, '').toUpperCase();
      if (fs.existsSync(path.join(workersDir, `${workerId}.run.json`))) continue;
      const rec = isObject(state?.starts) ? state.starts[`${entry.name}/${workerId}`] : null;
      if (isObject(rec) && rec.state !== 'known') continue;
      const full = path.join(workersDir, file);
      try {
        const text = fs.readFileSync(full, 'utf8');
        const applyStamp = (s) => (text.includes('- **Requested:**')
          ? text.replace(/^-\s*\*\*Requested:\*\*.*$/m, `- **Requested:** ${s}`)
          : `${text.trimEnd()}\n- **Requested:** ${s}\n`);
        let next = applyStamp(stamp);
        if (next === text) next = applyStamp(formatStartStamp(nowMs + 1000));
        if (next !== text) writeAtomicBuffer(full, Buffer.from(next, 'utf8'));
      } catch {
        // Skip unreadable start request.
      }
    }
  }
}

function formatStartStamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function firstText(...values) {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return clipText(v, MAX_ALERT_CHARS);
  }
  return null;
}

function clipText(value, max) {
  const flat = String(value).replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function refuse(status, error) {
  return { ok: false, status, error };
}
