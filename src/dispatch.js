// Dispatch task: writes a new task folder and assignment.md into a relay mailbox (opt-in).
// Zero external dependencies; uses atomic temp-file + fsync + rename inside the new task folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readHqProjects } from './sources/mailbox.js';

export const DISPATCH_TOOLS = Object.freeze(['claude', 'codex', 'gemini', 'grok', 'kimi']);
export const DISPATCH_PRIORITIES = Object.freeze(['1', '2', '3', '4', '5']);
export const DISPATCH_EFFORTS = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);

export const DISPATCH_MESSAGES = Object.freeze({
  off: 'The Dispatch Task button is off in Settings.',
  remote: 'Sign in from this computer, Tailscale, or your Wi-Fi to dispatch a task.',
  demo: 'Dispatch Task is off in the demo.',
  noMailbox: 'Turn on a mailbox folder in Settings first.',
  badBox: 'That mailbox is not in your settings.',
  badMailbox: 'That folder does not look like a relay mailbox (it needs a tasks folder or CODEX-QUEUE.md).',
  badTitle: 'Give the task a short title.',
  badInstructions: 'Add task instructions before dispatching.',
  badTool: 'Pick one of the listed AI tools.',
  badPriority: 'Priority must be from 1 to 5.',
  badWorker: 'That worker type name is too long.',
  badModel: 'That model name is not valid.',
  badEffort: 'Pick a valid effort level.',
  rateLimit: 'Too many tasks dispatched in one minute. Wait a moment and try again.',
  tooMany: 'Too many tasks were dispatched today in this mailbox.',
  writeFailed: 'Pleni could not write the task file to the mailbox.',
});

const WINDOW_MS = 60_000;
const MAX_PER_MINUTE = 20;
const MAX_TITLE = 120;
const MAX_INSTRUCTIONS = 32768;
const MAX_WORKER = 80;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/;
const PRIORITY_LABELS = Object.freeze({
  1: 'Urgent',
  2: 'High',
  3: 'Normal',
  4: 'Low',
  5: 'Backlog',
});
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

// Lists the mailboxes available for dispatch: either an HQ and its project mailboxes, or the lone
// configured mailbox. Checks settings.sources.mailbox.enabled and roots.mailbox.
export function listMailboxes({ settings, roots, platform = process.platform } = {}) {
  const mailboxRoot = typeof roots?.mailbox === 'string' ? roots.mailbox.trim() : '';
  if (settings?.sources?.mailbox?.enabled !== true || !mailboxRoot) {
    return { ok: false, hq: false, boxes: [], error: DISPATCH_MESSAGES.noMailbox };
  }
  const p = platform === 'win32' ? path.win32 : path.posix;
  const resolvedRoot = p.resolve(mailboxRoot);
  const hq = readHqProjects(mailboxRoot, { platform });
  if (hq !== null) {
    return {
      ok: true,
      hq: true,
      boxes: [
        { id: 'hq', name: 'HQ', root: resolvedRoot },
        ...hq.projects.map((proj) => ({ id: proj.id, name: proj.name, root: proj.root })),
      ],
    };
  }
  return {
    ok: true,
    hq: false,
    boxes: [{ id: 'default', name: 'Mailbox', root: resolvedRoot }],
  };
}

// Creates a stateful dispatcher with a 20-dispatches-per-60s rate limit.
export function createTaskDispatcher({ now = Date.now, platform = process.platform } = {}) {
  const times = [];

  function dispatch(input = {}) {
    const clean = validateInput(input);
    if (!clean.ok) return clean;

    const t = now();
    while (times.length && (t - times[0] >= WINDOW_MS || t < times[0])) times.shift();
    if (times.length >= MAX_PER_MINUTE) return fail(429, DISPATCH_MESSAGES.rateLimit);

    const listed = listMailboxes({ settings: input?.settings, roots: input?.roots, platform });
    if (!listed.ok) return fail(409, listed.error);

    const target = pickTargetBox(listed.boxes, input?.box);
    if (!target) return fail(400, DISPATCH_MESSAGES.badBox);

    if (!looksLikeMailbox(target.root)) return fail(409, DISPATCH_MESSAGES.badMailbox);

    const tasksDir = path.join(target.root, 'tasks');
    try {
      fs.mkdirSync(tasksDir, { recursive: true });
    } catch {
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }

    const allocated = allocateTaskDir(tasksDir, clean.title, t);
    if (!allocated.ok) return allocated;

    const { taskId, taskDir, stamp } = allocated;
    const markdown = buildMarkdown({
      taskId,
      stamp,
      title: clean.title,
      priority: clean.priority,
      tool: clean.tool,
      workerType: clean.workerType,
      model: clean.model,
      effort: clean.effort,
      instructions: clean.instructions,
    });

    const temp = path.join(taskDir, `.assignment.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    const targetFile = path.join(taskDir, 'assignment.md');
    try {
      writeSynced(temp, markdown);
      renameWithRetry(temp, targetFile);
    } catch {
      cleanupFailedWrite(temp, taskDir);
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }

    times.push(t);
    return {
      ok: true,
      id: taskId,
      box: target.id,
      boxName: target.name,
      file: `tasks/${taskId}/assignment.md`,
    };
  }

  return { dispatch };
}

function validateInput(input) {
  if (!input || typeof input !== 'object') return fail(400, DISPATCH_MESSAGES.badTitle);

  const title = cleanSingleLine(input.title);
  if (!title || Array.from(title).length > MAX_TITLE) return fail(400, DISPATCH_MESSAGES.badTitle);

  if (typeof input.instructions !== 'string' || input.instructions.includes('\0')) {
    return fail(400, DISPATCH_MESSAGES.badInstructions);
  }
  const instructions = input.instructions.replace(/\r\n?/g, '\n').trim();
  if (!instructions || instructions.length > MAX_INSTRUCTIONS) {
    return fail(400, DISPATCH_MESSAGES.badInstructions);
  }

  const tool = typeof input.tool === 'string' ? input.tool.trim().toLowerCase() : '';
  if (!DISPATCH_TOOLS.includes(tool)) return fail(400, DISPATCH_MESSAGES.badTool);

  const priority = cleanPriority(input.priority);
  if (!priority) return fail(400, DISPATCH_MESSAGES.badPriority);

  let workerType = '';
  if (input.workerType !== undefined && input.workerType !== null) {
    if (typeof input.workerType !== 'string') return fail(400, DISPATCH_MESSAGES.badWorker);
    workerType = cleanSingleLine(input.workerType);
    if (Array.from(workerType).length > MAX_WORKER) return fail(400, DISPATCH_MESSAGES.badWorker);
  }

  let model = '';
  if (input.model !== undefined && input.model !== null) {
    if (typeof input.model !== 'string') return fail(400, DISPATCH_MESSAGES.badModel);
    model = input.model.trim();
    if (model && !MODEL_NAME.test(model)) return fail(400, DISPATCH_MESSAGES.badModel);
  }

  let effort = '';
  if (input.effort !== undefined && input.effort !== null) {
    if (typeof input.effort !== 'string') return fail(400, DISPATCH_MESSAGES.badEffort);
    effort = input.effort.trim().toLowerCase();
    if (effort && !DISPATCH_EFFORTS.includes(effort)) return fail(400, DISPATCH_MESSAGES.badEffort);
  }

  return { ok: true, title, instructions, tool, priority, workerType, model, effort };
}

function cleanSingleLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').trim();
}

function cleanPriority(value) {
  if (value === undefined || value === null || value === '') return '3';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).trim();
  return DISPATCH_PRIORITIES.includes(text) ? text : '';
}

function pickTargetBox(boxes, box) {
  if (boxes.length === 1 && (box === undefined || box === null || box === '')) {
    return boxes[0];
  }
  if (typeof box !== 'string') return null;
  return boxes.find((entry) => entry.id === box) ?? null;
}

function looksLikeMailbox(root) {
  return isDir(root) && (isDir(path.join(root, 'tasks')) || isFile(path.join(root, 'CODEX-QUEUE.md')));
}

function allocateTaskDir(tasksDir, title, timeMs) {
  const d = new Date(timeMs);
  const pad2 = (n) => String(n).padStart(2, '0');
  const yyyy = String(d.getFullYear()).padStart(4, '0');
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  const yyyymmdd = `${yyyy}${mm}${dd}`;
  const stamp = `${yyyy}-${mm}-${dd} ${hh}:${mi}`;

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'task';

  const prefixRe = new RegExp(`^T-${yyyymmdd}-(\\d{2})-`);
  let maxSeq = 0;
  try {
    for (const entry of fs.readdirSync(tasksDir)) {
      const m = prefixRe.exec(entry);
      if (m) {
        const n = Number(m[1]);
        if (n > maxSeq) maxSeq = n;
      }
    }
  } catch {
    return fail(500, DISPATCH_MESSAGES.writeFailed);
  }

  for (let seq = maxSeq + 1; seq <= 99; seq++) {
    const taskId = `T-${yyyymmdd}-${pad2(seq)}-${slug}`;
    const taskDir = path.join(tasksDir, taskId);
    if (path.relative(tasksDir, taskDir) !== taskId) {
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }
    try {
      fs.mkdirSync(taskDir, { recursive: false });
      return { ok: true, taskId, taskDir, stamp };
    } catch (err) {
      if (err && err.code === 'EEXIST') continue;
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }
  }
  return fail(409, DISPATCH_MESSAGES.tooMany);
}

function buildMarkdown({ taskId, stamp, title, priority, tool, workerType, model, effort, instructions }) {
  const modelEffort = [model, effort].filter(Boolean).join(', ');
  return [
    `# ${title}`,
    '',
    `- **Task ID:** ${taskId}`,
    `- **Assigned:** ${stamp} via Pleni`,
    `- **Priority:** ${priority} (${PRIORITY_LABELS[priority]})`,
    `- **AI Tool / Lab:** ${tool}`,
    `- **Worker type:** ${workerType || 'Default'}`,
    `- **Model & effort:** ${modelEffort || 'Default'}`,
    `- **Goal (one line):** ${title}`,
    '',
    `## ${stamp} — Dispatched`,
    '',
    '## Instructions & acceptance criteria',
    '',
    instructions,
    '',
  ].join('\n');
}

function writeSynced(file, text) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// On Windows a virus scanner or sync tool can hold a file for a moment.
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (attempt >= 5 || !RETRY_CODES.has(err?.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * attempt);
    }
  }
}

function cleanupFailedWrite(temp, taskDir) {
  try {
    fs.rmSync(temp, { force: true });
  } catch {
    // Keep going to remove the empty task folder if possible.
  }
  try {
    fs.rmdirSync(taskDir);
  } catch {
    // Leave anything non-empty untouched.
  }
}

function isDir(dir) {
  try {
    return fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

function fail(status, error) {
  return { ok: false, status, error };
}
