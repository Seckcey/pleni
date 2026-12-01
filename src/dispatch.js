// Dispatch task: creates, reads, edits, updates state, and deletes tasks in a relay mailbox (opt-in).
// Zero external dependencies; uses atomic temp-file + fsync + rename inside the task folder.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readJsonFile, stripBom } from './jsonl.js';
import { parseStamp, readHqProjects } from './sources/mailbox.js';

export const DISPATCH_TOOLS = Object.freeze(['codex', 'claude', 'antigravity', 'grok']);
export const DISPATCH_PRIORITIES = Object.freeze(['1', '2', '3', '4', '5']);
export const DISPATCH_EFFORTS = Object.freeze(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
export const DISPATCH_STATES = Object.freeze(['NEW', 'QUEUED', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'DONE', 'CANCELLED']);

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
  badRepo: 'That repository folder path is too long or not valid.',
  badGitRepo: 'Pick a local Git repository folder that already has at least one commit so the worker can create a worktree.',
  badTaskId: 'That task id is not valid.',
  notFound: 'That task could not be found.',
  badState: 'Pick a valid task state.',
  badBatch: 'Pick between 1 and 200 tasks to delete.',
  rateLimit: 'Too many tasks dispatched in one minute. Wait a moment and try again.',
  tooMany: 'Too many tasks were dispatched today in this mailbox.',
  writeFailed: 'Pleni could not write the task file to the mailbox.',
  deleteFailed: 'Pleni could not delete that task.',
});

const WINDOW_MS = 60_000;
const MAX_PER_MINUTE = 20;
const MAX_BATCH_DELETE = 200;
const MAX_TITLE = 120;
const MAX_INSTRUCTIONS = 32768;
const MAX_WORKER = 80;
const MAX_REPO_FOLDER = 500;
const MAX_TASK_DOC_BYTES = 512 * 1024;
const MAX_LOG_CHARS = 8000;
const MAX_RUN_BYTES = 64 * 1024;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/;
const REPO_LEAF = /^[A-Za-z0-9._-]{1,100}$/;
const GIT_SHA = /^[0-9a-f]{7,40}$/i;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const RUN_FILE = /^([A-Za-z0-9][A-Za-z0-9._-]{0,120})\.run\.json$/;
const STATE_LINE = /^\s*(?:[-*+]\s+)?\*\*Current state:?\*\*:?\s*(.*)$/is;
const H1_LINE = /^ {0,3}#(?![#])[ \t]+(.+)$/;
const SUBHEADING_LINE = /^ {0,3}(#{2,6})[ \t]+(.+)$/;
const BULLET_LINE = /^\s*[-*+]\s+\*\*([^*]+?)\*\*:?\s*(.*)$/;
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const WORKER_ORDER = new Intl.Collator('en', { numeric: true });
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

// Creates a stateful dispatcher with a 20-dispatches-per-60s rate limit and task lifecycle tools.
export function createTaskDispatcher({ now = Date.now, platform = process.platform, readHeadSha = null } = {}) {
  const times = [];

  function resolveTaskDir({ settings, roots, box, id } = {}) {
    const listed = listMailboxes({ settings, roots, platform });
    if (!listed.ok) return fail(409, listed.error);

    const target = pickTargetBox(listed.boxes, box);
    if (!target) return fail(400, DISPATCH_MESSAGES.badBox);

    if (typeof id !== 'string' || !TASK_ID.test(id)) return fail(400, DISPATCH_MESSAGES.badTaskId);

    const tasksDir = path.join(target.root, 'tasks');
    const taskDir = path.join(tasksDir, id);
    if (path.relative(tasksDir, taskDir) !== id) return fail(400, DISPATCH_MESSAGES.badTaskId);

    const lstat = statRealDir(taskDir);
    if (!lstat) return fail(404, DISPATCH_MESSAGES.notFound);

    return { ok: true, target, tasksDir, taskDir };
  }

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

    const relaySettings = readRealJson(path.join(target.root, 'bin', 'relay-settings.json'));
    const coordinator = readRealJson(path.join(target.root, '.relay', 'coordinator.json'));
    const hasCoordinator = Boolean(coordinator && typeof coordinator.session_id === 'string' && coordinator.session_id.trim());
    const canStageWorker = input?.spawnWorker !== false && relaySettings?.start_requests === true && !hasCoordinator && Boolean(clean.repoFolder);
    let workerPlan = null;
    if (canStageWorker) {
      workerPlan = planWorkerStart(target.root, relaySettings, clean.repoFolder, platform, readHeadSha);
      if (!workerPlan.ok) return workerPlan;
    }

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
      repoFolder: workerPlan ? workerPlan.repoFolder : clean.repoFolder,
      instructions: clean.instructions,
    });

    const temp = path.join(taskDir, `.assignment.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    const targetFile = path.join(taskDir, 'assignment.md');
    try {
      writeSynced(temp, markdown);
      renameWithRetry(temp, targetFile);
      if (workerPlan) {
        const workersDir = path.join(taskDir, 'workers');
        fs.mkdirSync(workersDir, { recursive: true });
        const statusMd = `# Status — ${taskId}\n\n**Current state:** QUEUED\n\n## Log (append at bottom)\n\n### ${stamp} — QUEUED\n- Dispatched from Pleni with worker W1 queued for the relay.\n`;
        const briefMd = buildWorkerBrief({ taskId, targetRoot: target.root, worktreeDir: path.join(workerPlan.worktreesDir, taskId, workerPlan.repoName), repoFolder: workerPlan.repoFolder, headSha: workerPlan.headSha, clean });
        const startMd = buildWorkerStart({ taskId, stampSec: formatStampSeconds(t), clean });
        if (!writeAtomicInTask(taskDir, '.status', 'status.md', statusMd)) throw new Error('status');
        if (!writeAtomicInTask(workersDir, '.brief', 'W1-brief.md', briefMd)) throw new Error('brief');
        if (!writeAtomicInTask(workersDir, '.start', 'W1-start.md', startMd)) throw new Error('start');
      }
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
      workerStaged: Boolean(workerPlan),
    };
  }

  function readTask({ settings, roots, box, id } = {}) {
    const found = resolveTaskDir({ settings, roots, box, id });
    if (!found.ok) return found;

    const { target, taskDir } = found;
    const assignmentRaw = readTaskText(path.join(taskDir, 'assignment.md'));
    const statusRaw = readTaskText(path.join(taskDir, 'status.md'));
    const questionsRaw = readTaskText(path.join(taskDir, 'questions.md'));
    const handoffRaw = readTaskText(path.join(taskDir, 'handoff.md'));
    const parsed = parseAssignment(assignmentRaw, id);
    const state = parseStatusState(statusRaw);
    const workers = readWorkers(taskDir);
    const relayState = readRealJson(path.join(target.root, '.relay', 'state.json'));
    const startRec = relayState?.starts && typeof relayState.starts === 'object' ? relayState.starts[`${id}/W1`] : null;
    const startState = typeof startRec?.state === 'string' ? startRec.state : null;
    const workerReport = readTaskText(path.join(taskDir, 'workers', 'W1-report.md'));
    const rawLog = readTaskText(path.join(taskDir, 'workers', 'W1.log'));
    const rawErr = readTaskText(path.join(taskDir, 'workers', 'W1.log.err'));
    const briefRaw = readTaskText(path.join(taskDir, 'workers', 'W1-brief.md'));
    const brief = parseWorkerBrief(briefRaw);
    const w1Run = readRealJson(path.join(taskDir, 'workers', 'W1.run.json'));
    const worktree = brief.worktree || workers.find((w) => w.worktree)?.worktree || '';
    const branch = brief.branch || (typeof w1Run?.branch === 'string' ? w1Run.branch.trim() : '');
    const workerLogErr = rawErr.length > MAX_LOG_CHARS ? rawErr.slice(-MAX_LOG_CHARS) : rawErr;
    const combinedLog = rawLog && rawErr
      ? `${rawLog.trimEnd()}\n\n--- Errors (W1.log.err) ---\n${rawErr}`
      : (rawLog || rawErr);
    const workerLog = combinedLog.length > MAX_LOG_CHARS ? combinedLog.slice(-MAX_LOG_CHARS) : combinedLog;
    const w1Note = typeof w1Run?.note === 'string' ? w1Run.note.trim() : '';
    const firstErrLine = rawErr.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
    const workerFailed = workers.some((w) => /^(failed|error)\b/i.test(String(w.state || '')));
    const startError = startState === 'refused' && typeof startRec?.message === 'string'
      ? startRec.message.trim()
      : (workerFailed ? (w1Note || firstErrLine) : '');

    return {
      ok: true,
      task: {
        id,
        box: target.id,
        boxName: target.name,
        title: parsed.title,
        state,
        startState,
        startError,
        priority: parsed.priority,
        tool: parsed.tool,
        workerType: parsed.workerType,
        model: parsed.model,
        effort: parsed.effort,
        repoFolder: parsed.repoFolder,
        worktree,
        branch,
        instructions: parsed.instructions,
        assignmentRaw,
        statusRaw,
        questionsRaw,
        handoffRaw,
        workerReport,
        workerLog,
        workerLogErr,
        workers,
      },
    };
  }

  function updateTask(input = {}) {
    const clean = validateInput(input);
    if (!clean.ok) return clean;

    const found = resolveTaskDir({ settings: input?.settings, roots: input?.roots, box: input?.box, id: input?.id });
    if (!found.ok) return found;

    const { target, taskDir } = found;
    const assignmentFile = path.join(taskDir, 'assignment.md');
    if (isUnsafeTarget(assignmentFile)) return fail(500, DISPATCH_MESSAGES.writeFailed);

    const stamp = formatStamp(now());
    const existing = readTaskText(assignmentFile);
    const assigned = (existing ? parseAssignment(existing, input.id).assigned : '') || `${stamp} via Pleni`;
    const markdown = buildMarkdown({
      taskId: input.id,
      stamp,
      assigned,
      updated: `${stamp} via Pleni`,
      headingLabel: 'Updated',
      title: clean.title,
      priority: clean.priority,
      tool: clean.tool,
      workerType: clean.workerType,
      model: clean.model,
      effort: clean.effort,
      repoFolder: clean.repoFolder,
      instructions: clean.instructions,
    });

    if (!writeAtomicInTask(taskDir, '.assignment', 'assignment.md', markdown)) {
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }
    return { ok: true, id: input.id, box: target.id, boxName: target.name };
  }

  function setTaskState({ settings, roots, box, id, state } = {}) {
    const nextState = typeof state === 'string' ? state.trim().toUpperCase() : '';
    if (!DISPATCH_STATES.includes(nextState)) return fail(400, DISPATCH_MESSAGES.badState);

    const found = resolveTaskDir({ settings, roots, box, id });
    if (!found.ok) return found;

    const { target, taskDir } = found;
    const statusFile = path.join(taskDir, 'status.md');
    if (isUnsafeTarget(statusFile)) return fail(500, DISPATCH_MESSAGES.writeFailed);

    const stamp = formatStamp(now());
    const existing = readTaskText(statusFile);
    const nextText = updateStatusMarkdown(existing, id, nextState, stamp);

    if (!writeAtomicInTask(taskDir, '.status', 'status.md', nextText)) {
      return fail(500, DISPATCH_MESSAGES.writeFailed);
    }
    return { ok: true, id, box: target.id, state: nextState };
  }

  function deleteTask({ settings, roots, box, id } = {}) {
    const found = resolveTaskDir({ settings, roots, box, id });
    if (!found.ok) return found;

    const { target, tasksDir, taskDir } = found;
    if (path.relative(tasksDir, taskDir) !== id || !statRealDir(taskDir)) {
      return fail(404, DISPATCH_MESSAGES.notFound);
    }

    try {
      fs.rmSync(taskDir, { recursive: true, force: false });
    } catch (err) {
      if (err?.code === 'ENOENT') return fail(404, DISPATCH_MESSAGES.notFound);
      return fail(500, DISPATCH_MESSAGES.deleteFailed);
    }
    return { ok: true, id, box: target.id };
  }

  function deleteTasks({ settings, roots, tasks } = {}) {
    if (!Array.isArray(tasks) || tasks.length === 0 || tasks.length > MAX_BATCH_DELETE) {
      return fail(400, DISPATCH_MESSAGES.badBatch);
    }
    const deleted = [];
    const failed = [];
    for (const item of tasks) {
      if (!item || typeof item !== 'object') {
        failed.push({ box: '', id: '', error: DISPATCH_MESSAGES.badTaskId });
        continue;
      }
      const res = deleteTask({ settings, roots, box: item.box, id: item.id });
      if (res.ok) deleted.push({ box: res.box, id: res.id });
      else failed.push({ box: typeof item.box === 'string' ? item.box : '', id: typeof item.id === 'string' ? item.id : '', error: res.error });
    }
    if (!deleted.length && failed.length) {
      return fail(404, failed[0].error || DISPATCH_MESSAGES.notFound);
    }
    return { ok: true, deletedCount: deleted.length, deleted, failed };
  }

  return { dispatch, readTask, updateTask, setTaskState, deleteTask, deleteTasks };
}

function planWorkerStart(targetRoot, relaySettings, repoFolder, platform, readHeadSha) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const trimmed = String(repoFolder || '').trim();
  if (!trimmed || !p.isAbsolute(trimmed)) return fail(400, DISPATCH_MESSAGES.badGitRepo);
  const resolved = p.resolve(trimmed).replace(/[\\/]+$/, '');
  if (!statRealDir(resolved)) return fail(409, DISPATCH_MESSAGES.badGitRepo);
  const repoName = p.basename(resolved);
  if (!REPO_LEAF.test(repoName) || /^\.+$/.test(repoName)) return fail(400, DISPATCH_MESSAGES.badGitRepo);
  const sha = typeof readHeadSha === 'function' ? readHeadSha(resolved) : gitHeadSha(resolved);
  if (!sha || !GIT_SHA.test(sha)) return fail(409, DISPATCH_MESSAGES.badGitRepo);
  const rawWt = typeof relaySettings.worktrees_dir === 'string' && relaySettings.worktrees_dir.trim()
    ? relaySettings.worktrees_dir.trim()
    : relaySettings.projects_dir && typeof relaySettings.projects_dir === 'string' && relaySettings.projects_dir.trim()
      ? p.join(relaySettings.projects_dir.trim(), '_worktrees', 'claude')
      : p.join(p.dirname(p.dirname(targetRoot)), '_worktrees', 'claude');
  return { ok: true, repoFolder: resolved, repoName, headSha: sha, worktreesDir: p.resolve(rawWt) };
}

function gitHeadSha(repoDir) {
  try {
    return execFileSync('git', ['-C', repoDir, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
    }).trim();
  } catch {
    return '';
  }
}

function formatStampSeconds(timeMs) {
  const d = new Date(timeMs);
  const pad2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function normalizeStartEffort(tool, effort) {
  const e = String(effort || '').trim().toLowerCase();
  if (!e) return 'high';
  if (e === 'minimal') return 'low';
  if (e === 'ultra') return 'xhigh';
  if (tool !== 'claude' && e === 'max') return 'xhigh';
  return e;
}

function normalizeStartModel(tool, model) {
  const m = String(model || '').trim();
  if (!m) return '';
  if (tool !== 'claude' && /^(claude|opus|sonnet|haiku|fable)/i.test(m)) return '';
  return m;
}

export function buildWorkerBrief({ taskId, targetRoot, worktreeDir, repoFolder, headSha, clean }) {
  const workerType = /review/i.test(clean.workerType) ? 'read-only review' : 'implementation';
  const effort = normalizeStartEffort(clean.tool, clean.effort);
  const model = normalizeStartModel(clean.tool, clean.model) || 'default';
  const isReview = workerType === 'read-only review';
  return [
    `# Worker brief — ${taskId} / W1   (owner: coordinator)`,
    '',
    'You are a **worker** session dispatched through Pleni.',
    '',
    `- **Type:** ${workerType}`,
    `- **Worktree (your only working directory):** ${worktreeDir}`,
    `- **Repo folder:** ${repoFolder}`,
    `- **Branch:** claude/${taskId}`,
    `- **Base commit:** ${headSha}`,
    `- **Model and effort:** ${model}, ${effort}   (why: chosen when the task was dispatched)`,
    `- **Tool:** ${clean.tool}`,
    ...(clean.workerType ? [`- **Worker type:** ${clean.workerType}`] : []),
    '',
    '## Do',
    `1. Complete the task instructions for "${clean.title}".`,
    '',
    clean.instructions,
    '',
    '## Do not',
    '- Edit files outside your worktree.',
    '- Push, merge, rebase, tag, or touch other branches or worktrees.',
    '- Add dependencies or install packages unless explicitly asked.',
    '',
    '## When finished',
    ...(isReview ? [] : [`- Commit locally on the branch: \`${taskId}: ${clean.title}\``]),
    `- Write \`${targetRoot}\\tasks\\${taskId}\\workers\\W1-report.md\` with what you did and checked. Stop.`,
    '',
  ].join('\n');
}

function buildWorkerStart({ taskId, stampSec, clean }) {
  const startType = /review/i.test(clean.workerType) ? 'review' : 'implementation';
  const effort = normalizeStartEffort(clean.tool, clean.effort);
  const model = normalizeStartModel(clean.tool, clean.model);
  return [
    `# Start request - ${taskId} / W1   (owner: coordinator)`,
    '',
    'The relay starts this worker automatically.',
    '',
    `- **Tool:** ${clean.tool}`,
    `- **Type:** ${startType}`,
    '- **Budget USD:** 3',
    `- **Model:**${model ? ` ${model}` : ''}`,
    `- **Effort:** ${effort}`,
    '- **New worktree:** yes',
    `- **Requested:** ${stampSec}`,
    '',
  ].join('\n');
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

  let repoFolder = '';
  if (input.repoFolder !== undefined && input.repoFolder !== null) {
    if (typeof input.repoFolder !== 'string' || input.repoFolder.includes('\0')) {
      return fail(400, DISPATCH_MESSAGES.badRepo);
    }
    repoFolder = cleanSingleLine(input.repoFolder);
    if (Array.from(repoFolder).length > MAX_REPO_FOLDER) return fail(400, DISPATCH_MESSAGES.badRepo);
  }

  return { ok: true, title, instructions, tool, priority, workerType, model, effort, repoFolder };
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

function formatStamp(timeMs) {
  const d = new Date(timeMs);
  const pad2 = (n) => String(n).padStart(2, '0');
  const yyyy = String(d.getFullYear()).padStart(4, '0');
  const mm = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  const hh = pad2(d.getHours());
  const mi = pad2(d.getMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
}

function allocateTaskDir(tasksDir, title, timeMs) {
  const stamp = formatStamp(timeMs);
  const yyyymmdd = stamp.slice(0, 10).replace(/-/g, '');
  const pad2 = (n) => String(n).padStart(2, '0');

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

function buildMarkdown({
  taskId,
  stamp,
  assigned = `${stamp} via Pleni`,
  updated = null,
  headingLabel = 'Dispatched',
  title,
  priority,
  tool,
  workerType,
  model,
  effort,
  repoFolder = '',
  instructions,
}) {
  const modelEffort = [model, effort].filter(Boolean).join(', ');
  return [
    `# ${title}`,
    '',
    `- **Task ID:** ${taskId}`,
    `- **Assigned:** ${assigned}`,
    ...(updated ? [`- **Updated:** ${updated}`] : []),
    `- **Priority:** ${priority} (${PRIORITY_LABELS[priority]})`,
    `- **AI Tool / Lab:** ${tool}`,
    `- **Worker type:** ${workerType || 'Default'}`,
    `- **Model & effort:** ${modelEffort || 'Default'}`,
    `- **Goal (one line):** ${title}`,
    ...(repoFolder ? [`- **Repo folder:** ${repoFolder}`] : []),
    '',
    `## ${stamp} — ${headingLabel}`,
    '',
    '## Instructions & acceptance criteria',
    '',
    instructions,
    '',
  ].join('\n');
}

function parseAssignment(text, id) {
  const out = {
    title: id,
    assigned: '',
    priority: '3',
    tool: '',
    workerType: '',
    model: '',
    effort: '',
    repoFolder: '',
    instructions: '',
  };
  if (!text) return out;

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let fence = null;
  let foundTitle = false;
  let sawSubheading = false;
  let lastHeaderLine = -1;
  let instructionsLine = -1;
  let fallbackInstLine = -1;
  let acceptanceLine = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      fence = open[1];
      continue;
    }

    const h1 = H1_LINE.exec(line);
    if (h1 && !foundTitle) {
      out.title = withoutClosingHashes(h1[1]).replace(/[\s\p{Cc}]+/gu, ' ').trim() || id;
      foundTitle = true;
      if (!sawSubheading) lastHeaderLine = i;
      continue;
    }

    const sub = SUBHEADING_LINE.exec(line);
    if (sub) {
      sawSubheading = true;
      const heading = withoutClosingHashes(sub[2]).replace(/[\s\p{Cc}]+/gu, ' ').trim();
      if (instructionsLine === -1 && /^instructions\s*&\s*acceptance\s+criteria$/i.test(heading)) {
        instructionsLine = i;
      } else if (fallbackInstLine === -1 && /^instructions$/i.test(heading)) {
        fallbackInstLine = i;
      } else if (acceptanceLine === -1 && /^acceptance\s+criteria$/i.test(heading)) {
        acceptanceLine = i;
      }
      continue;
    }

    if (sawSubheading) continue;
    const bullet = BULLET_LINE.exec(line);
    if (!bullet) continue;
    lastHeaderLine = i;
    const key = bullet[1].replace(/:+$/, '').trim().toLowerCase();
    const val = bullet[2].trim();
    if (key === 'assigned') {
      out.assigned = val;
    } else if (key === 'priority') {
      out.priority = /^([1-5])\b/.exec(val)?.[1] ?? '3';
    } else if (key === 'ai tool / lab' || key === 'ai tool' || key === 'tool') {
      const candidate = val.toLowerCase();
      out.tool = DISPATCH_TOOLS.includes(candidate) ? candidate : '';
    } else if (key === 'worker type') {
      out.workerType = /^default$/i.test(val) ? '' : cleanSingleLine(val);
    } else if (key === 'model & effort') {
      const parsed = parseModelEffort(val);
      out.model = parsed.model;
      out.effort = parsed.effort;
    } else if (key === 'model' && !out.model) {
      out.model = /^default$/i.test(val) ? '' : val;
    } else if (key === 'effort' && !out.effort) {
      const lower = val.toLowerCase();
      out.effort = DISPATCH_EFFORTS.includes(lower) ? lower : '';
    } else if (key === 'repo folder') {
      out.repoFolder = cleanSingleLine(val);
    }
  }

  const bodyStart = instructionsLine !== -1
    ? instructionsLine + 1
    : fallbackInstLine !== -1
      ? fallbackInstLine + 1
      : acceptanceLine !== -1
        ? acceptanceLine + 1
        : lastHeaderLine + 1;
  out.instructions = lines.slice(bodyStart).join('\n').trim();
  return out;
}

function parseModelEffort(val) {
  const trimmed = val.trim();
  if (!trimmed || /^default$/i.test(trimmed)) return { model: '', effort: '' };
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1) {
    const lower = parts[0].toLowerCase();
    if (DISPATCH_EFFORTS.includes(lower)) return { model: '', effort: lower };
    return { model: /^default$/i.test(parts[0]) ? '' : parts[0], effort: '' };
  }
  const model = /^default$/i.test(parts[0]) ? '' : parts[0];
  const rawEffort = parts[1].toLowerCase();
  const effort = DISPATCH_EFFORTS.includes(rawEffort) ? rawEffort : '';
  return { model, effort };
}

function parseStatusState(text) {
  if (!text) return null;
  let fence = null;
  for (const raw of text.split(/\r?\n/)) {
    if (fence) {
      if (closesFence(raw, fence)) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(raw);
    if (open) {
      fence = open[1];
      continue;
    }
    const m = STATE_LINE.exec(raw);
    if (m) return stateWord(m[1]);
  }
  return null;
}

// Leading run of capital words joined with '_', or the first word uppercased.
function stateWord(value) {
  const caps = /^[\s`*_]*([A-Z][A-Z0-9_-]*(?:[ \t]+[A-Z][A-Z0-9_-]+)*)(?![A-Za-z0-9])/.exec(value);
  const m = caps ?? /^[\s`*_]*([A-Za-z][A-Za-z0-9_-]*)/.exec(value);
  return m ? m[1].toUpperCase().replace(/[ \t]+|-/g, '_').slice(0, 40) : null;
}

function updateStatusMarkdown(existing, id, nextState, stamp) {
  const entry = `\n### ${stamp} — ${nextState}\n- Updated in Pleni.\n`;
  if (!existing.trim()) {
    return `# Status — ${id}\n\n**Current state:** ${nextState}\n\n## Log (append at bottom)\n${entry}`;
  }

  const lines = existing.replace(/\r\n?/g, '\n').split('\n');
  let fence = null;
  let stateIdx = -1;
  let h1Idx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      fence = open[1];
      continue;
    }
    if (h1Idx === -1 && H1_LINE.test(line)) h1Idx = i;
    if (stateIdx === -1 && STATE_LINE.test(line)) {
      stateIdx = i;
      break;
    }
  }

  if (stateIdx !== -1) {
    lines[stateIdx] = `**Current state:** ${nextState}`;
  } else if (h1Idx !== -1) {
    const nextIsBlank = lines[h1Idx + 1] === '';
    const insert = nextIsBlank
      ? ['', `**Current state:** ${nextState}`]
      : ['', `**Current state:** ${nextState}`, ''];
    lines.splice(h1Idx + 1, 0, ...insert);
  } else {
    lines.unshift(`**Current state:** ${nextState}`, '');
  }

  const body = lines.join('\n');
  return (body.endsWith('\n') ? body : `${body}\n`) + entry;
}

function closesFence(line, fence) {
  const m = FENCE_CLOSE.exec(line);
  return m !== null && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function withoutClosingHashes(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--;
  let start = end;
  while (start > 0 && text[start - 1] === '#') start--;
  if (start < end && start > 0 && (text[start - 1] === ' ' || text[start - 1] === '\t')) end = start;
  return text.slice(0, end);
}

function parseWorkerBrief(text) {
  if (typeof text !== 'string' || !text) return { worktree: '', branch: '' };
  const worktreeMatch = /^- \*\*Worktree[^:]*:\*\*\s*(.+)$/mi.exec(text);
  const branchMatch = /^- \*\*Branch:\*\*\s*(.+)$/mi.exec(text);
  return {
    worktree: worktreeMatch ? worktreeMatch[1].trim() : '',
    branch: branchMatch ? branchMatch[1].trim() : '',
  };
}

function readWorkers(taskDir) {
  const workersDir = path.join(taskDir, 'workers');
  if (!statRealDir(workersDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(workersDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const runs = [];
  for (const entry of entries) {
    const m = RUN_FILE.exec(entry.name);
    if (!m || entry.isSymbolicLink() || !entry.isFile()) continue;
    runs.push({ id: m[1], file: path.join(workersDir, entry.name) });
  }
  runs.sort((a, b) => WORKER_ORDER.compare(a.id, b.id));
  return runs.map(({ id, file }) => {
    const run = readRealJson(file) ?? {};
    const models = Array.isArray(run.models) ? run.models.find((m) => typeof m === 'string') : run.models;
    const rawTool = typeof run.tool === 'string' ? run.tool.trim().toLowerCase() : '';
    const rawState = run.state ?? run.status;
    const rawModel = run.model ?? models;
    const rawSession = run.session_id ?? run.sessionId;
    return {
      id,
      state: typeof rawState === 'string' && rawState.trim() ? rawState.trim().slice(0, 40) : null,
      model: typeof rawModel === 'string' && rawModel.trim() ? rawModel.trim().slice(0, 80) : null,
      startedAt: toMillis(run.startedAt ?? run.started_at ?? run.started),
      finishedAt: toMillis(run.finishedAt ?? run.finished_at ?? run.finished ?? run.endedAt ?? run.ended_at),
      worktree: typeof run.worktree === 'string' && run.worktree.trim() ? run.worktree.trim().slice(0, 500) : null,
      tool: rawTool ? (/^[a-z][a-z0-9-]{0,19}$/.test(rawTool) ? rawTool : 'unknown') : null,
      sessionId: typeof rawSession === 'string' && rawSession.trim() ? rawSession.trim().slice(0, 128) : null,
    };
  });
}

function readRealJson(file) {
  try {
    const lstat = fs.lstatSync(file);
    if (lstat.isSymbolicLink() || !lstat.isFile()) return null;
    return readJsonFile(file, MAX_RUN_BYTES);
  } catch {
    return null;
  }
}

function toMillis(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value !== 'string') return null;
  const stamp = parseStamp(value);
  if (stamp) return stamp.at;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readTaskText(filePath) {
  let lstat;
  try {
    lstat = fs.lstatSync(filePath);
  } catch {
    return '';
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) return '';
  try {
    if (lstat.size <= MAX_TASK_DOC_BYTES) {
      return stripBom(fs.readFileSync(filePath, 'utf8'));
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(MAX_TASK_DOC_BYTES);
      let got = 0;
      while (got < MAX_TASK_DOC_BYTES) {
        const n = fs.readSync(fd, buf, got, MAX_TASK_DOC_BYTES - got, got);
        if (n <= 0) break;
        got += n;
      }
      return stripBom(buf.subarray(0, got).toString('utf8'));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function statRealDir(dir) {
  try {
    const lstat = fs.lstatSync(dir);
    return !lstat.isSymbolicLink() && lstat.isDirectory() ? lstat : null;
  } catch {
    return null;
  }
}

function isUnsafeTarget(file) {
  try {
    const lstat = fs.lstatSync(file);
    return lstat.isSymbolicLink() || !lstat.isFile();
  } catch (err) {
    return err?.code !== 'ENOENT';
  }
}

function writeAtomicInTask(taskDir, prefix, targetName, text) {
  const targetFile = path.join(taskDir, targetName);
  if (isUnsafeTarget(targetFile)) return false;
  const temp = path.join(taskDir, `${prefix}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    writeSynced(temp, text);
    renameWithRetry(temp, targetFile);
    return true;
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Leave cleanup best-effort.
    }
    return false;
  }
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
