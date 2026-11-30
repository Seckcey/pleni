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
const START_WAIT_MS = 8_000;
const RELAY_COMMAND_TIMEOUT_MS = 45_000;

const MESSAGES = Object.freeze({
  windowsOnly: 'The mailbox relay runs on Windows PowerShell.',
  unknownBox: 'Unknown mailbox.',
});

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

// Manages the local HQ and 4 fixed lab mailboxes under `dir`.
export function createWorkspace({
  dir = path.join(DEFAULT_REPO_DIR, 'mailboxes'),
  relaySrcDir = path.join(DEFAULT_REPO_DIR, 'relay'),
  projectsDir = path.dirname(DEFAULT_REPO_DIR),
  platform = process.platform,
  spawn = nodeSpawn,
  execFile = nodeExecFile,
  env = process.env,
  now = Date.now,
} = {}) {
  const hqRoot = path.join(dir, 'hq');
  const boxes = [
    { id: 'hq', name: 'HQ', tool: 'codex', root: hqRoot, isHq: true },
    ...FIXED_LAB_BOXES.map((b) => ({ id: b.id, name: b.name, tool: b.tool, root: path.join(dir, b.id), isHq: false })),
  ];
  const tracked = new Set();
  let lastSettings = null;

  function ensure(settings) {
    if (settings !== undefined) lastSettings = settings;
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
    const list = boxes.map((box) => {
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
      supported: platform === 'win32',
      running: list.some((b) => b.running),
      halted: list.some((b) => b.halted),
      orchestrator: cleanOrchestrator(current?.orchestrator),
      boxes: list,
    };
  }

  async function start(settings) {
    if (platform !== 'win32') return refuse(409, MESSAGES.windowsOnly);
    if (settings !== undefined) lastSettings = settings;
    ensure(settings);
    const psExe = powershellExe(env);
    const childEnv = stripApiKeys(env);
    let spawned = 0;
    const startedBoxes = [];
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
      startedBoxes.push(box);
      tracked.add(child);
      child.once?.('exit', () => tracked.delete(child));
      child.once?.('close', () => tracked.delete(child));
      child.once?.('error', () => tracked.delete(child));
      child.unref?.();
    }
    if (spawned > 0) {
      if (hasLiveChild) {
        const deadline = now() + START_WAIT_MS;
        while (now() < deadline) {
          const allReady = startedBoxes.every(
            (box) => readLockStatus(box.root).running && fs.existsSync(path.join(box.root, '.relay', 'state.json')),
          );
          if (allReady) break;
          await delay(150, now);
        }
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
      result.message = 'The relay stopped right after starting. Restart Pleni if you just updated it, then try Start relay again.';
    }
    return result;
  }

  async function stop(settings) {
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

  function close() {
    terminateTracked(tracked);
  }

  return { dir, hqRoot, ensure, status, start, stop, clearHalt, close };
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
