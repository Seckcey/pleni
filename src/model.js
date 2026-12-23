// Builds the snapshot the page draws: the person, projects, sessions and
// sub-agents as a tree, the lines between them, and a feed of hand-offs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { cleanSettings, isNodeKey } from './config.js';
import { githubRepo } from './repos.js';

export const PULSE_MS = 120000;

const MAX_EVENTS = 200;
const MAX_TITLE = 120;
const MAX_TEXT = 280;
const MAX_LABEL = 40;
const MAX_SOURCE = 4000;
const SPAWN_GRACE_MS = 60000;
const HOUR_MS = 3600000;
const MINUTE_MS = 60000;
const STATUSES = ['working', 'ready', 'idle', 'done', 'error'];
const KINDS = ['session', 'agent', 'reviewer'];
const NO_PROJECT = 'Other';
// The AI tools whose sessions Pleni reads, and the names their tiles show (settings.toolTiles).
const TOOLS = ['claude', 'codex', 'grok', 'grokbot', 'antigravity'];
const TOOL_NAMES = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok', grokbot: 'Grok Bot', antigravity: 'Antigravity CLI' };
const GIT_CACHE_MAX = 500;
const GITHUB_PATH = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

const RANKS = {
  plain: { superintendent: 'Superintendent', coordinator: 'Coordinator', lead: 'Lead', worker: 'Agent' },
  military: { person: 'General', superintendent: 'Colonel', coordinator: 'Sergeant', lead: 'Sergeant', worker: 'Private' },
  company: { person: 'Owner', superintendent: 'Vice President', coordinator: 'Manager', lead: 'Supervisor', worker: 'Worker' },
};

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const gitCache = new Map();

// `actions` says which actions the page may offer: { openTerminal, newAgent, send, answers, dispatchTask,
// relay }, each true when that button can work on this computer.
// `asks` are the questions Pleni holds for the person (src/answers.js), as createAsks().list() gives them.
export function buildSnapshot({ now, settings, claude = null, codex = null, grok = null, grokbot = null, antigravity = null, mailbox = null, dismissed = null, actions = null, asks = null, demo = false } = {}) {
  const s = cleanSettings(settings);
  const ctx = {
    now: Number.isFinite(now) ? now : Date.now(),
    settings: s,
    snippets: s.content === 'snippets',
    projectFolders: projectFolders(s.projectList),
    projectIdsByCwd: new Map(),
  };
  const all = collectSessions([claude, codex, grok, grokbot, antigravity]);
  // A tile for each AI tool that is on and was found, even with no sessions (settings.toolTiles).
  ctx.tools = s.toolTiles ? availableTools({ claude, codex, grok, grokbot, antigravity }) : [];
  // The mailbox in Settings and, when it is an HQ, the project mailboxes it lists.
  ctx.boxes = mailboxBoxes(mailbox, s);
  ctx.linkedTiles = linkedTiles(ctx.boxes);
  const workers = boxWorkers(ctx.boxes, ctx, all);
  for (const worker of workers) all.set(worker.key, worker);
  linkShellWorkers(all, ctx);
  const tree = buildTree(all, ctx);
  const links = linkParts(tree, all, ctx);
  const runs = workerRuns(workers, tree, links.pairs, ctx);
  const mail = mailboxParts(ctx.boxes, tree, ctx);
  const hidden = dismissedAt(dismissed);
  const wakes = plannerWakeParts(ctx.boxes, tree, links.pairs);
  const nodes = tree.order.map((key) => tree.nodes.get(key));
  shareProjectIds(tree.nodes, all);
  markWatched(nodes, ctx);
  const sessionNodes = nodes.filter((node) => KINDS.includes(node.kind));
  // A dismissed ask stops showing as "Needs you" until a newer one comes.
  for (const node of sessionNodes) {
    if (node.needs && hidden(`${node.key}|needs`) >= (node.needs.at ?? 0)) node.needs = null;
  }
  const tasks = ctx.boxes.length ? cleanTasks(ctx.boxes, ctx) : null;
  const held = heldAsks(asks, tree, ctx);
  return {
    version: 1,
    now: ctx.now,
    // The page shows made-up data and offers no changes that only make sense for real data.
    demo: demo === true,
    sources: {
      claude: sourceInfo(claude, sessionsOf(claude).length),
      codex: sourceInfo(codex, sessionsOf(codex).length),
      grok: sourceInfo(grok, sessionsOf(grok).length),
      grokbot: sourceInfo(grokbot, sessionsOf(grokbot).length),
      antigravity: sourceInfo(antigravity, sessionsOf(antigravity).length),
      mailbox: tasks ? sourceInfo(mailbox, tasks.length) : null,
    },
    nodes,
    edges: mergeEdges([...treeEdges(tree, links.pairs, ctx), ...messageEdges(tree, links.pairs, ctx)], mail.edges, ctx),
    events: sortEvents([...links.events, ...runs, ...mail.events, ...wakes, ...errorEvents(sessionNodes, ctx)]),
    counts: countStatuses(sessionNodes),
    attention: attentionList(sessionNodes, tasks ?? [], [...held.attention, ...mailboxAttention(ctx.boxes, tree, ctx), ...watchAttention(nodes, all, ctx)])
      .filter((item) => !(hidden(item.id) >= item.at)),
    asks: held.asks,
    tasks,
    // Only for an HQ: HQ and its project mailboxes, HQ first. Never a folder path.
    ...boxList(ctx.boxes),
    hiddenSessions: hiddenSessions(all, ctx),
    // The Projects page: no folder path here, only the name, each folder's label and the repositories.
    projects: s.projectList.map(({ id, name, folders, repos }) => {
      const merged = repos.map(({ repo, label }) => ({ repo, label }));
      if (!demo) {
        const seen = new Set(merged.map((r) => r.repo.toLowerCase()));
        for (const f of folders) {
          const detected = githubRepo(f.path, { now: ctx.now });
          if (detected && GITHUB_PATH.test(detected) && !seen.has(detected.toLowerCase())) {
            seen.add(detected.toLowerCase());
            merged.push({ repo: detected, label: f.label ?? null });
          }
        }
      }
      return {
        id,
        name,
        folders: folders.map(({ label }) => ({ label })),
        repos: merged,
      };
    }),
    actions: {
      openTerminal: actions?.openTerminal === true,
      newAgent: actions?.newAgent === true,
      send: actions?.send === true,
      answers: actions?.answers === true,
      dispatchTask: actions?.dispatchTask === true,
      relay: actions?.relay === true,
    },
    // Whether the Map's AI tools button is pressed: each AI tool has a tile, with its sessions under it.
    toolTiles: s.toolTiles,
    mapDensity: s.mapDensity,
    watchOnly: s.watchOnly,
  };
}

// The snapshot's weak ETag. `now` is left out: it changes on every build even when nothing else
// does, and the page uses it only to allow for a clock difference, so a 304 can skip it.
export function snapshotTag(snapshot) {
  const json = JSON.stringify(isObject(snapshot) ? { ...snapshot, now: 0 } : snapshot ?? null);
  return `W/"${crypto.createHash('sha1').update(json).digest('hex')}"`;
}

// ---- names and labels ----

// The last folder of `cwd`, or the repository folder when `cwd` is inside a worktrees folder.
export function projectName(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return NO_PROJECT;
  const { prefix, parts } = pathParts(cwd);
  if (parts.length === 0) return NO_PROJECT;
  const name = worktreeRepo(parts, prefix) || parts[parts.length - 1];
  return clipName(name);
}

// A folder path split into its parts. `prefix` is '//' for a network folder, '/' for an absolute one.
function pathParts(cwd) {
  const clean = cwd.trim().replace(/^\\\\\?\\(UNC\\)?/i, (m) => (m.length > 4 ? '//' : '')).replace(/\\/g, '/');
  const prefix = clean.startsWith('//') ? '//' : clean.startsWith('/') ? '/' : '';
  return { prefix, parts: clean.split('/').filter((part) => part && part !== '.') };
}

function worktreeRepo(parts, prefix) {
  const lower = parts.map((part) => part.toLowerCase());
  for (let i = 0; i < parts.length; i++) {
    // <home>/.codex/worktrees/<id>/<repo>
    if (lower[i] === '.codex' && lower[i + 1] === 'worktrees' && parts[i + 3]) return parts[i + 3];
    // <repo>/.claude/worktrees/<name>
    if (lower[i] === '.claude' && lower[i + 1] === 'worktrees' && i > 0) return parts[i - 1];
    // <anywhere>/_worktrees/<slice>, _worktrees/<tool>/<slice>, or _worktrees/<tool>/<taskId>/<repoName>.
    if (lower[i] === '_worktrees' && parts[i + 1]) {
      const wt = underWorktrees(parts, lower, i, prefix, true);
      return wt.info?.name || wt.fallback;
    }
  }
  return null;
}

// The worktree slice or task id of `cwd` when Git branch metadata is absent (e.g. 'oauth-fix').
function worktreeSlice(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return null;
  const { parts } = pathParts(cwd);
  const lower = parts.map((part) => part.toLowerCase());
  for (let i = 0; i < parts.length; i++) {
    if (lower[i] === '.claude' && lower[i + 1] === 'worktrees' && parts[i + 2]) return text(parts[i + 2], MAX_TITLE);
    if (lower[i] === '_worktrees' && parts[i + 1]) {
      const wt = underWorktrees(parts, lower, i, '', false);
      return wt.slice ? text(wt.slice, MAX_TITLE) : null;
    }
  }
  return null;
}

function underWorktrees(parts, lower, i, prefix = '', readGit = true) {
  if (!TOOLS.includes(lower[i + 1])) {
    const dirParts = parts.slice(0, i + 2);
    return { dirParts, info: readGit ? gitInfo(dirParts, prefix) : null, fallback: parts[i + 1], slice: parts[i + 1] };
  }
  if (!parts[i + 2]) {
    const dirParts = parts.slice(0, i + 2);
    return { dirParts, info: readGit ? gitInfo(dirParts, prefix) : null, fallback: parts[i + 1], slice: null };
  }
  const slice = parts[i + 2];
  if (/^t-\d{8}-/i.test(slice) && parts[i + 3]) {
    const deep = parts.slice(0, i + 4);
    const deepInfo = readGit ? gitInfo(deep, prefix) : null;
    if (deepInfo?.name) return { dirParts: deep, info: deepInfo, fallback: parts[i + 3], slice };
    const shallow = parts.slice(0, i + 3);
    const shallowInfo = readGit ? gitInfo(shallow, prefix) : null;
    if (shallowInfo?.name) return { dirParts: shallow, info: shallowInfo, fallback: parts[i + 3], slice };
    return { dirParts: deep, info: deepInfo, fallback: parts[i + 3], slice };
  }
  const dirParts = parts.slice(0, i + 3);
  return { dirParts, info: readGit ? gitInfo(dirParts, prefix) : null, fallback: slice, slice };
}

// A worktree has a `.git` file that points into `<repo>/.git/worktrees/<name>`.
// Only local absolute folders are read: a network share could stall every snapshot.
// { name, folder } of the repository a worktree belongs to, or nulls. Never throws.
function gitInfo(dirParts, prefix) {
  const none = { name: null, folder: null };
  const local = prefix === '/' || (process.platform === 'win32' && /^[a-z]:$/i.test(dirParts[0]));
  if (!local) return none;
  const dir = prefix + dirParts.join('/');
  if (gitCache.has(dir)) return gitCache.get(dir);
  let info = none;
  try {
    const file = `${dir}/.git`;
    // stat first: a pipe or a huge file must not block or fill memory.
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size <= 4096) info = repoFromGitFile(fs.readFileSync(file, 'utf8'), dirParts, prefix);
  } catch {
    // Not a worktree, or it was removed: the caller falls back to the folder name.
  }
  if (gitCache.size >= GIT_CACHE_MAX) gitCache.clear();
  gitCache.set(dir, info);
  return info;
}

// `gitdir:` may be relative to the worktree folder (git worktree add --relative-paths).
function repoFromGitFile(text, dirParts, prefix = '/') {
  const none = { name: null, folder: null };
  const match = /^gitdir:\s*(.+)$/m.exec(text);
  if (!match) return none;
  const target = match[1].trim().replace(/\\/g, '/');
  const absolute = target.startsWith('/') || /^[a-z]:/i.test(target);
  const parts = [];
  for (const part of [...(absolute ? [] : dirParts), ...target.split('/')]) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  const root = absolute ? (target.startsWith('//') ? '//' : target.startsWith('/') ? '/' : '') : prefix;
  const at = parts.map((part) => part.toLowerCase()).lastIndexOf('worktrees');
  if (at >= 2 && parts[at - 1].toLowerCase() === '.git') return { name: parts[at - 2], folder: root + parts.slice(0, at - 1).join('/') };
  if (at >= 1 && /.\.git$/i.test(parts[at - 1])) return { name: parts[at - 1].slice(0, -4), folder: root + parts.slice(0, at).join('/') };
  return none;
}

// ---- projects ----

// True when `cwd` is `folder` or inside it. Both are tidied first: backslashes become /, repeated /
// collapse, a trailing / goes (a bare root stays). Case is ignored on Windows and macOS, and for
// any path that starts with a drive letter. /a/app does not hold /a/apple.
export function inFolder(cwd, folder, platform = process.platform) {
  const a = tidyFolder(cwd);
  const b = tidyFolder(folder);
  return a !== '' && b !== '' && within(a, b, caseless(platform, a, b));
}

function tidyFolder(value) {
  if (typeof value !== 'string') return '';
  const { prefix, parts: raw } = pathParts(value);
  // A typed folder may hold "..": /home/ada/code/../app is /home/ada/app. A drive letter stays.
  const parts = [];
  for (const part of raw) {
    if (part !== '..') parts.push(part);
    else if (parts.length && !(parts.length === 1 && !prefix && /^[a-z]:$/i.test(parts[0]))) parts.pop();
  }
  if (parts.length === 0) return prefix ? '/' : '';
  return (prefix ? '/' : '') + parts.join('/') + (!prefix && parts.length === 1 && /^[a-z]:$/i.test(parts[0]) ? '/' : '');
}

function caseless(platform, ...paths) {
  return platform === 'win32' || platform === 'darwin' || paths.some((p) => /^[a-z]:/i.test(p));
}

function within(cwd, folder, nocase) {
  const c = nocase ? cwd.toLowerCase() : cwd;
  const f = nocase ? folder.toLowerCase() : folder;
  if (c === f) return true;
  return c.startsWith(f.endsWith('/') ? f : `${f}/`);
}

// A Codex or _worktrees folder is not inside its repository. This is the folder to read the
// worktree's .git file in, and the repository name to fall back on; null for any other folder.
function worktreeSpot(parts, prefix) {
  const lower = parts.map((part) => part.toLowerCase());
  for (let i = 0; i < parts.length; i++) {
    if (lower[i] === '.codex' && lower[i + 1] === 'worktrees' && parts[i + 3]) return { dirParts: parts.slice(0, i + 4), name: parts[i + 3] };
    if (lower[i] === '.claude' && lower[i + 1] === 'worktrees' && i > 0) return null;
    if (lower[i] === '_worktrees' && parts[i + 1]) {
      const wt = underWorktrees(parts, lower, i, prefix, true);
      return { dirParts: wt.dirParts, name: wt.info?.name || null };
    }
  }
  return null;
}

// The ids of every project with a folder that holds `cwd`, in list order. A worktree outside its
// repository belongs to the repository's project: found from its .git file, else by the repository
// name matching the last part of the project's folder.
function projectIdsFor(cwd, ctx) {
  if (typeof cwd !== 'string' || !cwd.trim() || ctx.projectFolders.length === 0) return [];
  const cached = ctx.projectIdsByCwd.get(cwd);
  if (cached) return cached;
  const platform = process.platform;
  const here = tidyFolder(cwd);
  const { prefix, parts } = pathParts(cwd);
  const spot = worktreeSpot(parts, prefix);
  let home = null;
  let name = null;
  if (spot) {
    const info = gitInfo(spot.dirParts, prefix);
    home = info.folder ? tidyFolder(info.folder) : null;
    name = info.name || spot.name || projectName(cwd);
  }
  const ids = [];
  for (const project of ctx.projectFolders) {
    const nocase = caseless(platform, here, project.folder);
    let hit = here !== '' && within(here, project.folder, nocase);
    if (!hit && home) hit = within(home, project.folder, caseless(platform, home, project.folder));
    if (!hit && spot && !home && name) hit = sameName(name, project.last, caseless(platform, project.folder));
    if (hit && ids[ids.length - 1] !== project.id) ids.push(project.id);
  }
  if (ctx.projectIdsByCwd.size >= GIT_CACHE_MAX) ctx.projectIdsByCwd.clear();
  ctx.projectIdsByCwd.set(cwd, ids);
  return ids;
}

function sameName(a, b, nocase) {
  return nocase ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// One entry for each folder of each project, in list order, so a project's folders sit together.
function projectFolders(list) {
  return list.flatMap((project) => project.folders.map((entry) => {
    const folder = tidyFolder(entry.path);
    return { id: project.id, folder, last: folder.split('/').filter(Boolean).pop() ?? '' };
  })).filter((project) => project.folder !== '');
}

// A helper with no folder of its own works where its boss works.
function shareProjectIds(nodes, all) {
  const doneIds = new Map();
  const doneGh = new Map();
  const idsOf = (key, depth = 0) => {
    if (doneIds.has(key)) return doneIds.get(key);
    const node = nodes.get(key);
    if (!node || !KINDS.includes(node.kind)) return [];
    let ids = node.projectIds;
    if (!all.get(key)?.cwd && depth < 32) {
      const parent = node.parent;
      if (parent && parent !== key && !key.startsWith('mailbox:')) ids = idsOf(parent, depth + 1);
    }
    doneIds.set(key, ids);
    return ids;
  };
  const githubOf = (key, depth = 0) => {
    if (doneGh.has(key)) return doneGh.get(key);
    const node = nodes.get(key);
    if (!node || !KINDS.includes(node.kind)) return null;
    let gh = node.github || null;
    if (!gh && !all.get(key)?.cwd && depth < 32) {
      const parent = node.parent;
      if (parent && parent !== key && !key.startsWith('mailbox:')) gh = githubOf(parent, depth + 1);
    }
    doneGh.set(key, gh);
    return gh;
  };
  for (const [key, node] of nodes) {
    if (KINDS.includes(node.kind)) {
      node.projectIds = [...idsOf(key)];
      if (!node.github) node.github = githubOf(key);
    }
  }
}

function clipName(name) {
  const flat = name.replace(/\p{Cc}+/gu, ' ').trim();
  const chars = Array.from(flat);
  const clipped = chars.length <= 120 ? flat : chars.slice(0, 120).join('').trim();
  return clipped || NO_PROJECT;
}

// A short readable model name: 'claude-opus-5-5' -> 'Opus 5.5', 'gpt-6.1-sol' -> 'GPT-6.1 Sol'.
export function modelLabel(model) {
  if (typeof model !== 'string') return null;
  const m = model
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, '')
    .replace(/^.*\//, '')
    .replace(/^([a-z]{2}\.)?anthropic\./, '')
    .replace(/-v\d+(:\d+)?$/, '')
    .replace(/[@-]\d{8}$/, '');
  if (!m || m.startsWith('<')) return null;
  let match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(m);
  if (match) return clipLabel(`${capital(match[1])} ${version(match[2], match[3])}`);
  match = /^claude-(\d+)(?:-(\d{1,2}))?-([a-z]+)$/.exec(m);
  if (match) return clipLabel(`${capital(match[3])} ${version(match[1], match[2])}`);
  match = /^gpt-(\d[a-z0-9.]*)((?:-[a-z0-9.]+)*)$/.exec(m);
  if (match) return clipLabel([`GPT-${match[1]}`, ...words(match[2])].join(' '));
  return clipLabel(words(m).join(' ')) || null;
}

function version(major, minor) {
  return minor ? `${major}.${minor}` : major;
}

function words(text) {
  return text
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => (/^[a-z]+$/.test(word) ? capital(word) : word));
}

function capital(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function clipLabel(label) {
  return label.length <= MAX_LABEL ? label : label.slice(0, MAX_LABEL).trim();
}

// 'senior', 'junior' or null, from whole-word matches of the tier words in the model name.
export function modelTier(model, tiers) {
  if (typeof model !== 'string' || !model) return null;
  const name = model.toLowerCase();
  // A model picked by its exact name wins over the words, so "gpt-6.1-sol" can be senior even
  // while the word "sol" is junior.
  if (Array.isArray(tiers?.senior) && tiers.senior.includes(name)) return 'senior';
  if (Array.isArray(tiers?.junior) && tiers.junior.includes(name)) return 'junior';
  if (hasAnyWord(name, tiers?.senior)) return 'senior';
  if (hasAnyWord(name, tiers?.junior)) return 'junior';
  return null;
}

function hasAnyWord(name, list) {
  return Array.isArray(list) && list.some((word) => typeof word === 'string' && hasWord(name, word.toLowerCase()));
}

function hasWord(name, word) {
  if (!word) return false;
  for (let i = name.indexOf(word); i !== -1; i = name.indexOf(word, i + 1)) {
    const end = i + word.length;
    if (!isWordChar(name[i - 1]) && !isWordChar(name[end])) return true;
  }
  return false;
}

function isWordChar(ch) {
  return ch !== undefined && /[a-z0-9]/.test(ch);
}

function rankOf(theme, role, kind, tier) {
  const ranks = RANKS[theme] || RANKS.plain;
  if (kind === 'person') return ranks.person ?? null;
  if (kind === 'project') return null;
  if (theme === 'plain' && kind === 'reviewer' && role === 'worker') return 'Reviewer';
  if (theme === 'military' && role === 'worker' && tier === 'senior') return 'Specialist';
  return ranks[role] ?? null;
}

// ---- sessions ----

function collectSessions(results) {
  const byKey = new Map();
  for (const result of results) {
    for (const raw of sessionsOf(result)) {
      const session = cleanSession(raw);
      if (session && !byKey.has(session.key)) byKey.set(session.key, session);
    }
  }
  return byKey;
}

function cleanSession(raw) {
  if (!isObject(raw) || typeof raw.key !== 'string' || !/^(claude|codex|grok|grokbot|antigravity):./.test(raw.key)) return null;
  const parentKey = typeof raw.parentKey === 'string' && raw.parentKey && raw.parentKey !== raw.key ? raw.parentKey : null;
  return {
    key: raw.key,
    platform: raw.key.slice(0, raw.key.indexOf(':')),
    parentKey,
    parentTitle: text(raw.parentTitle, MAX_TITLE),
    kind: KINDS.includes(raw.kind) ? raw.kind : parentKey ? 'agent' : 'session',
    // A source may know a session's role, such as a Codex coordinator from its registry.
    role: ['superintendent', 'coordinator'].includes(raw.role) ? raw.role : null,
    spawned: raw.spawned === true,
    title: text(raw.title, MAX_TITLE),
    cwd: typeof raw.cwd === 'string' && raw.cwd.trim() ? raw.cwd.trim() : null,
    branch: text(raw.branch, MAX_TITLE),
    // Only the demo names a repository itself; real sessions are looked up from their folder.
    github: typeof raw.github === 'string' && GITHUB_PATH.test(raw.github) ? raw.github : null,
    entrypoint: text(raw.entrypoint, 80),
    model: text(raw.model, 120),
    effort: text(raw.effort, 40),
    workerType: text(raw.workerType, 80),
    chosen: cleanChosen(raw.chosen),
    accountLabel: text(raw.accountLabel, 60),
    billing: ['plan', 'api'].includes(raw.billing) ? raw.billing : null,
    readOnly: raw.readOnly === true,
    tokens: cleanTokens(raw.tokens),
    costUsd: cleanCost(raw.costUsd),
    startedAt: time(raw.startedAt),
    lastAt: time(raw.lastAt),
    status: STATUSES.includes(raw.status) ? raw.status : 'idle',
    activity: cleanActivity(raw.activity),
    lastText: snippet(raw.lastText, MAX_TEXT),
    needs: cleanNeeds(raw.needs),
    links: Array.isArray(raw.links) ? raw.links : [],
    shellSpawns: cleanShellSpawns(raw.shellSpawns),
    archived: raw.archived === true,
    context: cleanContext(raw.context),
  };
}

function cleanShellSpawns(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const s of raw) {
    if (!isObject(s) || !TOOLS.includes(s.tool)) continue;
    const at = time(s.at);
    if (at === null) continue;
    const targetId = typeof s.targetId === 'string' && s.targetId.trim() ? s.targetId.trim().toLowerCase() : null;
    const cwd = typeof s.cwd === 'string' && s.cwd.trim() ? s.cwd.trim() : null;
    const slice = text(s.slice, MAX_TITLE);
    const model = text(s.model, 120);
    const effort = text(s.effort, 40);
    const label = snippet(s.label, MAX_TITLE);
    const ephemeral = s.ephemeral === true;
    const error = s.error === true;
    const endAt = time(s.endAt);
    if (!targetId && !cwd && !slice && !ephemeral && !model && !label && endAt !== null) continue;
    out.push({ tool: s.tool, targetId, cwd, slice, model, effort, label, ephemeral, error, at, endAt });
  }
  return out;
}

// Whether the session that started a sub-agent chose its model and its effort; null when unknown.
function cleanChosen(raw) {
  if (!isObject(raw)) return null;
  return { model: raw.model === true, effort: raw.effort === true };
}

function cleanTokens(raw) {
  if (!isObject(raw)) return null;
  const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  const input = whole(raw.input);
  const output = whole(raw.output);
  const cacheRead = whole(raw.cacheRead);
  const cacheWrite = whole(raw.cacheWrite);
  const total = Number.isSafeInteger(raw.total) && raw.total >= 0 ? raw.total : input + output + cacheWrite;
  return { input, output, cacheRead, cacheWrite, total };
}

function cleanCost(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e6
    ? Math.round(value * 1e6) / 1e6
    : null;
}

// How full a session's context (its memory of the conversation) is, and how often it was squeezed
// (compacted). Numbers only. `size` is what the model holds, or for Claude Code the size at its
// newest automatic squeeze, which is where the next one comes; null while unknown.
function cleanContext(raw) {
  if (!isObject(raw)) return null;
  const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  return {
    used: whole(raw.used),
    size: whole(raw.size) || null,
    squeezes: whole(raw.squeezes) ?? 0,
    squeezesAtLeast: raw.squeezesAtLeast === true,
    squeezedAt: time(raw.squeezedAt),
  };
}

const NEEDS = ['question', 'plan', 'blocked', 'input', 'permission'];
function cleanNeeds(raw) {
  if (!isObject(raw) || !NEEDS.includes(raw.kind)) return null;
  return { kind: raw.kind, text: snippet(raw.text, MAX_TEXT), at: time(raw.at) };
}

function cleanActivity(raw) {
  if (!isObject(raw)) return null;
  const at = time(raw.at);
  if (at === null) return null;
  return { tool: text(raw.tool, 80), detail: snippet(raw.detail, 140), at };
}

function isListed(session, ctx) {
  const { settings } = ctx;
  const at = session.lastAt ?? session.startedAt;
  if (at === null || at < ctx.now - settings.window.recentHours * HOUR_MS) return false;
  if (session.archived) return false;
  if (entry(settings.people, session.key)?.role === 'hidden') return false;
  return session.kind !== 'reviewer' || settings.showReviewers;
}

// A coordinator waiting for the person goes quiet, but it is still the boss of those below it. It
// stays on the map while something on the map works for it. Other quiet coordinators drop off like
// any old session.
function quietBosses(all, ctx) {
  const keep = new Set();
  const quiet = (s) => !s.archived && (s.role === 'coordinator' || s.role === 'superintendent') && !isListed(s, ctx);
  for (const session of all.values()) {
    if (!isListed(session, ctx)) continue;
    const boss = all.get(session.parentKey ?? '');
    if (boss && quiet(boss)) keep.add(boss.key);
  }
  return keep;
}

// A sub-agent with no folder of its own belongs to its parent's project.
function projectFor(session, all, memo, depth = 0) {
  if (memo.has(session.key)) return memo.get(session.key);
  let name = NO_PROJECT;
  if (session.cwd) name = projectName(session.cwd);
  else if (session.parentKey && all.has(session.parentKey) && depth < 32) {
    name = projectFor(all.get(session.parentKey), all, memo, depth + 1);
  }
  memo.set(session.key, name);
  return name;
}

// ---- tree ----

function buildTree(all, ctx) {
  const { settings } = ctx;
  const memo = new Map();
  const nodes = new Map();
  const homes = new Map();
  const projectsById = new Map(settings.projectList.map((p) => [p.id, p]));
  if (settings.groupBy === 'project' && !settings.toolTiles) {
    for (const p of settings.projectList) {
      if (entry(settings.projects, p.name)?.hidden === true) continue;
      const key = projectKey(p.name);
      if (nodes.has(key)) continue;
      nodes.set(key, projectNode(key, entry(settings.projects, p.name)?.label || p.name, p.name));
      homes.set(key, 'you');
    }
  }
  const keep = quietBosses(all, ctx);
  for (const session of [...all.values()].sort(byKey)) {
    if (!isListed(session, ctx) && !keep.has(session.key)) continue;
    const name = projectFor(session, all, memo);
    const project = entry(settings.projects, name);
    if (project?.hidden === true) continue;
    const node = sessionNode(session, name, ctx);
    nodes.set(session.key, node);
    homes.set(session.key, homeOf(session, name, settings, node.projectIds, ctx.linkedTiles, projectsById));
  }
  // Each linked project mailbox of an HQ has a tile, whatever groupBy says, and each mailbox with
  // relay files has a relay tile: HQ's (or a lone mailbox's) is 'relay', a project's 'relay:<box>'.
  for (const box of ctx.boxes) {
    if (box.tile && !nodes.has(box.tile)) {
      nodes.set(box.tile, projectNode(box.tile, entry(settings.projects, box.tileName)?.label || box.tileName, box.tileName));
      homes.set(box.tile, 'you');
    }
    if (!isObject(box.state.relay)) continue;
    const relay = relayNode(box, settings);
    nodes.set(box.relayKey, relay);
    homes.set(box.relayKey, box.tile ?? 'you');
  }

  const parentOf = new Map();
  for (const [key, node] of nodes) {
    const parentKey = all.get(key)?.parentKey ?? null;
    parentOf.set(key, parentKey && nodes.has(parentKey) ? parentKey : homes.get(key));
    node.parent = parentOf.get(key);
  }
  boxKeys(ctx.boxes, nodes);
  applyMailboxRoles(ctx.boxes, nodes, all, settings);
  applySpawnedBy(nodes, all, ctx.boxes, settings);
  applyPlacement(nodes, parentOf, homes, ctx.boxes, settings);
  breakCycles(nodes, parentOf, homes);

  nodes.set('you', personNode(settings.displayName, settings.titles));
  if (settings.toolTiles) addToolTiles(nodes, parentOf, ctx.tools);
  for (const [key, parent] of parentOf) {
    nodes.get(key).parent = parent;
  }
  applyConflicts(nodes, all, parentOf);

  const order = treeOrder(nodes, parentOf);
  rollUp(nodes, order);
  return { nodes, parentOf, order };
}

// Where a session hangs when nothing else places it: its AI tool's tile, a configured project's
// tile, or you.
function homeOf(session, project, settings, ids = [], linked = null, projectsById = null) {
  if (settings.toolTiles && TOOLS.includes(session.platform)) return toolKey(session.platform);
  if (settings.groupBy === 'project' && ids.length > 0 && projectsById) {
    for (const id of ids) {
      const p = projectsById.get(id);
      if (p && entry(settings.projects, p.name)?.hidden !== true) {
        return linked?.get(id) ?? projectKey(p.name);
      }
    }
  }
  return 'you';
}

// A tile under you for each available AI tool, and for any other tool a session hangs under.
function addToolTiles(nodes, parentOf, available) {
  const tools = new Set(available);
  for (const parent of parentOf.values()) {
    if (parent.startsWith('tool:')) tools.add(parent.slice('tool:'.length));
  }
  for (const tool of TOOLS) {
    if (!tools.has(tool)) continue;
    nodes.set(toolKey(tool), toolNode(tool));
    parentOf.set(toolKey(tool), 'you');
  }
}

// An AI tool counts when its source is on and found its folder, or when it has sessions.
function availableTools(results) {
  return TOOLS.filter((tool) => {
    const result = results[tool];
    return isObject(result) && (result.ok !== false || sessionsOf(result).length > 0);
  });
}

// ---- chain of command ----

// A key that is listed, 'you', or the newest listed session whose name contains the text. Newest by
// last activity, so a choice follows a role when a new session takes it over.
function findSession(ref, nodes, self = null) {
  if (typeof ref !== 'string' || !ref) return null;
  if (ref === 'you') return 'you';
  if (nodes.has(ref)) return ref === self ? null : ref;
  if (ref.startsWith('project:')) return null;
  const needle = ref.toLowerCase();
  const whole = bareName(needle);
  let best = null;
  let bestScore = null;
  for (const [key, node] of nodes) {
    const title = String(node.title || '').toLowerCase();
    if (key === self || !title.includes(needle)) continue;
    const score = [bareName(title) === whole ? 1 : 0, node.lastAt ?? -Infinity];
    const better = !best || score[0] > bestScore[0] || (score[0] === bestScore[0] && (score[1] > bestScore[1] || (score[1] === bestScore[1] && key < best)));
    if (better) {
      best = key;
      bestScore = score;
    }
  }
  return best;
}

function bareName(text) {
  return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

// Links top-level CLI workers started via shell commands (`codex exec`, `claude -p`) under the lead
// session that spawned or resumed them, synthesizes nodes for `--ephemeral` or not-yet-indexed
// background CLI workers, adds down/up hand-offs, and rolls up working state.
function linkShellWorkers(all, ctx) {
  const boxes = ctx.boxes;
  const protectedKeys = new Set();
  for (const box of boxes) {
    if (box.plannerKey) protectedKeys.add(box.plannerKey);
    if (box.state?.relay?.coordinatorKey) protectedKeys.add(box.state.relay.coordinatorKey);
    for (const w of box.workers ?? []) protectedKeys.add(w.key);
  }
  const candidates = [...all.values()].filter((s) => !s.parentKey && !s.archived && !s.role && !protectedKeys.has(s.key));

  const hasWinDrive = [...all.values()].some((s) => typeof s.cwd === 'string' && /^[a-z]:/i.test(s.cwd));
  const normCwd = (cwd) => {
    if (typeof cwd !== 'string') return null;
    const raw = (process.platform === 'win32' || hasWinDrive)
      ? cwd.trim().replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:')
      : cwd;
    const clean = tidyFolder(raw);
    if (!clean || pathParts(clean).parts.length < 2) return null;
    return caseless(process.platform, clean) ? clean.toLowerCase() : clean;
  };
  const { matched, used } = candidates.length
    ? matchShellSpawns(all, candidates, normCwd, ctx)
    : { matched: new Map(), used: new Set() };
  applyShellMatches(all, matched);
  synthesizeShellWorkers(all, used, ctx);
}

function matchShellSpawns(all, candidates, normCwd, ctx) {
  const leads = [...all.values()].sort((a, b) => cmp(a.key, b.key));
  const isLive = (s) => isListed(s, ctx);
  const sessionId = (s) => s.key.slice(s.key.indexOf(':') + 1).toLowerCase();
  const matched = new Map();
  const used = new Set();
  const byTarget = new Map();

  for (const lead of leads) {
    for (const sp of lead.shellSpawns ?? []) {
      if (!sp.targetId) continue;
      const k = `${sp.tool}:${sp.targetId}`;
      if (!byTarget.has(k)) byTarget.set(k, []);
      byTarget.get(k).push({ lead, sp });
    }
  }
  for (const w of candidates) {
    const hits = (byTarget.get(`${w.platform}:${sessionId(w)}`) ?? []).filter((h) => h.lead.key !== w.key);
    if (!hits.length) continue;
    const liveHits = hits.filter((h) => isLive(h.lead));
    const pool = liveHits.length ? liveHits : hits;
    pool.sort((a, b) => a.sp.at - b.sp.at || cmp(a.lead.key, b.lead.key));
    const lead = pool[pool.length - 1].lead;
    const spawns = hits.filter((h) => h.lead.key === lead.key).map((h) => h.sp);
    for (const sp of spawns) used.add(sp);
    matched.set(w.key, { lead, spawns });
  }

  const untargeted = [];
  for (const lead of leads) {
    for (const sp of lead.shellSpawns ?? []) {
      if (sp.targetId || sp.ephemeral) continue;
      const cwd = sp.cwd ? normCwd(sp.cwd) : null;
      const slice = sp.slice ? sp.slice.toLowerCase() : null;
      if (cwd || slice) untargeted.push({ lead, live: isLive(lead), sp, cwd, slice });
    }
  }
  // Live leads match before archived/unlisted leads so an archived session never steals an active worker.
  untargeted.sort((a, b) => Number(b.live) - Number(a.live) || a.sp.at - b.sp.at || cmp(a.lead.key, b.lead.key));
  for (const { lead, sp, cwd, slice } of untargeted) {
    if (used.has(sp)) continue;
    let best = null;
    let bestRank = Infinity;
    let bestDiff = Infinity;
    for (const w of candidates) {
      if (matched.has(w.key) || w.platform !== sp.tool || w.key === lead.key || w.startedAt === null) continue;
      const rank = matchesUntargeted(w, sp, cwd, slice, normCwd);
      if (rank === null) continue;
      const diff = Math.abs(w.startedAt - sp.at);
      if (rank < bestRank || (rank === bestRank && (diff < bestDiff || (diff === bestDiff && cmp(w.key, best.key) < 0)))) {
        best = w;
        bestRank = rank;
        bestDiff = diff;
      }
    }
    if (best) {
      used.add(sp);
      matched.set(best.key, { lead, spawns: [sp] });
    }
  }
  return { matched, used };
}

function matchesUntargeted(w, sp, cwd, slice, normCwd) {
  if (w.startedAt < sp.at - 15_000 || w.startedAt > sp.at + 120_000) return null;
  if (slice) {
    const wSlice = worktreeSlice(w.cwd)?.toLowerCase() ?? null;
    const branch = w.branch?.toLowerCase() ?? null;
    if (wSlice === slice || branch === slice || branch === `${sp.tool}/${slice}`) return 0;
  }
  if (!cwd) return null;
  const wCwd = normCwd(w.cwd);
  if (!wCwd) return null;
  if (wCwd === cwd) return 0;
  const spSlice = worktreeSlice(sp.cwd)?.toLowerCase() ?? null;
  const wSlice = worktreeSlice(w.cwd)?.toLowerCase() ?? null;
  if (spSlice && wSlice && spSlice === wSlice && projectName(sp.cwd).toLowerCase() === projectName(w.cwd).toLowerCase()) return 1;
  if (within(cwd, wCwd, false) || within(wCwd, cwd, false)) return 2;
  return null;
}

function applyShellMatches(all, matched) {
  const working = [];
  for (const [wKey, { lead, spawns }] of matched) {
    const w = all.get(wKey);
    if (!w) continue;
    w.parentKey = lead.key;
    w.kind = 'agent';
    w.spawned = true;
    lead.links = [...lead.links];
    w.links = [...w.links];
    let closedAt = null;
    let latestAt = -Infinity;
    for (const sp of spawns) {
      lead.links.push({ at: sp.at, dir: 'down', other: w.key, label: w.title });
      if (sp.at > latestAt) latestAt = sp.at;
      if (sp.endAt !== null && (closedAt === null || sp.endAt > closedAt)) closedAt = sp.endAt;
    }
    if (closedAt === null && (w.status === 'ready' || w.status === 'done') && w.lastAt !== null && w.lastAt >= latestAt) {
      closedAt = w.lastAt;
    }
    if (closedAt !== null) w.links.push({ at: closedAt, dir: 'up', other: lead.key, label: w.lastText });
    if (w.status === 'working') working.push(w);
  }
  for (const w of working) {
    liftWorkingParents(all, w);
  }
}

function liftWorkingParents(all, w) {
  const seen = new Set([w.key]);
  for (let p = all.get(w.parentKey ?? ''); p && !p.archived && !seen.has(p.key) && (p.status === 'ready' || p.status === 'idle'); p = all.get(p.parentKey ?? '')) {
    seen.add(p.key);
    p.status = 'working';
  }
}

function synthesizeShellWorkers(all, used, ctx) {
  const leads = [...all.values()].sort(byKey);
  const staleMs = ctx.settings.window.staleMinutes * MINUTE_MS;
  const working = [];

  for (const lead of leads) {
    if (lead.archived || !lead.shellSpawns?.length) continue;
    const rawId = lead.key.slice(lead.key.indexOf(':') + 1);
    const [baseUuid, subPart] = rawId.split('/');
    if (!/^[0-9a-f-]{8,64}$/.test(baseUuid)) continue;
    const slugCounts = new Map();
    lead.links = [...lead.links];

    for (const sp of lead.shellSpawns) {
      if (used.has(sp)) continue;
      if (sp.targetId && all.has(`${sp.tool}:${sp.targetId}`)) continue;
      if (!sp.ephemeral && sp.endAt !== null && !sp.error) continue;

      const stamp = Math.max(0, Math.trunc(sp.at)).toString(36);
      const subClean = subPart ? subPart.toLowerCase().replace(/[^0-9a-z_-]/g, '').slice(0, 16) : '';
      const prefix = subClean ? `${subClean}-${stamp}` : stamp;
      const count = (slugCounts.get(prefix) ?? 0) + 1;
      slugCounts.set(prefix, count);
      const slug = (count === 1 ? `spawn-${prefix}` : `spawn-${prefix}-${count}`).slice(0, 64);
      const key = `${sp.tool}:${baseUuid}/${slug}`;
      if (!isNodeKey(key) || all.has(key)) continue;

      const heartbeat = Math.max(sp.at, lead.lastAt ?? sp.at);
      const isLive = sp.endAt === null && ctx.now - heartbeat <= staleMs;
      const status = sp.endAt === null ? (isLive ? 'working' : 'idle') : (sp.error ? 'error' : 'done');
      const fallbackWords = sp.slice
        ? `${sp.model && /astra/i.test(sp.model) ? 'Astra' : 'CLI worker'} · ${sp.slice}`
        : sp.model
          ? `${modelLabel(sp.model) || sp.model} CLI run`
          : 'Background CLI run';
      const title = ctx.snippets ? text(sp.label || fallbackWords, MAX_TITLE) : null;
      const cliName = sp.tool === 'codex' ? 'codex exec' : sp.tool === 'claude' ? 'claude -p' : `${sp.tool} cli`;
      const doneWords = sp.error ? 'Background CLI run exited with an error.' : 'Background CLI run finished.';
      const lastText = ctx.snippets && sp.endAt !== null ? doneWords : null;
      const cwd = sp.cwd || lead.cwd || null;
      const branch = sp.cwd && lead.cwd && sp.cwd !== lead.cwd ? null : (lead.branch ?? null);
      const links = [];

      lead.links.push({ at: sp.at, dir: 'down', other: key, label: title });
      if (sp.endAt !== null) links.push({ at: sp.endAt, dir: 'up', other: lead.key, label: lastText });

      const synth = {
        key,
        platform: sp.tool,
        parentKey: lead.key,
        kind: 'agent',
        role: null,
        spawned: true,
        title,
        cwd,
        branch,
        github: null,
        entrypoint: sp.ephemeral ? 'ephemeral cli' : 'background cli',
        model: sp.model ?? null,
        effort: sp.effort ?? null,
        workerType: null,
        chosen: null,
        accountLabel: null,
        billing: null,
        readOnly: true,
        tokens: null,
        costUsd: null,
        startedAt: sp.at,
        lastAt: sp.endAt ?? (isLive ? heartbeat : sp.at),
        status,
        activity: isLive ? { tool: cliName, detail: ctx.snippets ? (sp.label || null) : null, at: sp.at } : null,
        lastText,
        needs: null,
        links,
        shellSpawns: [],
        archived: false,
        context: null,
      };
      all.set(key, synth);
      if (status === 'working') working.push(synth);
    }
  }
  for (const w of working) liftWorkingParents(all, w);
}

// Each box's planner, coordinator and worker runs (box.keys). In an HQ, the planner is the
// orchestrator: the Codex thread HQ's relay wakes (.relay/codex.json), and it is every project
// mailbox's planner too. Each mailbox's coordinator is the one its relay names. A session
// coordinates one mailbox at most.
function boxKeys(boxes, nodes) {
  const sessions = new Map([...nodes].filter(([, node]) => KINDS.includes(node.kind)));
  const named = (box) => (typeof box.state.relay?.coordinatorKey === 'string' ? box.state.relay.coordinatorKey : null);
  const isProjectBox = (box) => Boolean(box.prefix);
  const theirs = new Set(boxes.filter(isProjectBox).map(named).filter(Boolean));
  const free = theirs.size ? new Map([...sessions].filter(([key]) => !theirs.has(key))) : sessions;
  const taken = new Set();
  let planner = null;
  for (const box of boxes) {
    let coordinator = null;
    if (!isProjectBox(box)) {
      const found = findSession(named(box), free);
      coordinator = found === 'you' ? null : found;
      // The planner is never the coordinator itself, even when one name contains the other.
      planner = box.plannerKey && sessions.has(box.plannerKey) && box.plannerKey !== coordinator ? box.plannerKey : null;
    } else if (named(box) && sessions.has(named(box)) && !taken.has(named(box)) && named(box) !== planner) {
      coordinator = named(box);
    }
    if (coordinator) taken.add(coordinator);
    box.keys = { planner, coordinator, workers: new Set(box.workers.map((worker) => worker.key)) };
  }
}

// Gives enrolled HQ planners and mailbox coordinators clear names and ranks when unnamed.
function applyMailboxRoles(boxes, nodes, all, settings) {
  const applyRole = (key, role, defaultTitle) => {
    const node = key ? nodes.get(key) : null;
    if (!node) return;
    const rawRole = all.get(key)?.role ?? null;
    const chosenRole = entry(settings.people, key)?.role ?? null;
    if (!chosenRole && !rawRole) {
      node.role = role;
      node.rank = rankOf(settings.titles, role, node.kind, node.tier);
    }
    if (!node.named && defaultTitle) {
      node.title = defaultTitle;
      node.named = true;
    }
  };
  for (const box of boxes) {
    if (!box.prefix && box.keys.planner) applyRole(box.keys.planner, 'superintendent', 'HQ orchestrator');
    if (box.keys.coordinator) {
      const title = box.name ? `${box.name} coordinator` : 'Coordinator';
      applyRole(box.keys.coordinator, 'coordinator', title);
    }
  }
}

// Records which session (or mailbox coordinator/relay) spawned each session tile, even when the
// tile was manually moved or its spawner is archived or no longer listed on the map.
function applySpawnedBy(nodes, all, boxes, settings) {
  const boxSpawner = new Map();
  for (const box of boxes) {
    const spawner = box.keys.coordinator ?? (nodes.has(box.relayKey) ? box.relayKey : null);
    if (!spawner) continue;
    for (const key of box.keys.workers) boxSpawner.set(key, spawner);
  }
  for (const [key, node] of nodes) {
    if (!KINDS.includes(node.kind)) continue;
    const session = all.get(key);
    const spawnerKey = session?.parentKey || boxSpawner.get(key) || null;
    if (!spawnerKey || spawnerKey === key) continue;
    node.spawnedBy = spawnerKey;
    node.spawnedByTitle = spawnerTitle(spawnerKey, session, nodes, all, settings);
  }
}

function spawnerTitle(spawnerKey, session, nodes, all, settings) {
  const live = nodes.get(spawnerKey);
  if (live) return live.title;
  const custom = entry(settings.people, spawnerKey)?.label;
  if (custom) return custom;
  const raw = all.get(spawnerKey);
  if (raw) return raw.title || fallbackTitle(raw);
  if (session?.parentTitle) return session.parentTitle;
  const tail = spawnerKey.slice(Math.max(spawnerKey.lastIndexOf('/'), spawnerKey.indexOf(':')) + 1);
  const word = spawnerKey.includes('/') ? 'Agent' : 'Session';
  return `${word} ${tail.slice(0, 8)}`.trim();
}

// Who reports to whom, strongest first: the person's own choice (People, the Reports to menu or a
// drag on the map), the mailbox (planner -> relay -> coordinator -> its workers), and last what
// the session files say. A choice whose boss is not on the map changes nothing. A project mailbox's
// tile goes only where its mailbox puts it.
function applyPlacement(nodes, parentOf, homes, boxes, settings) {
  for (const [key, node] of nodes) {
    const tile = node.kind === 'project';
    let boss = null;
    let placement = 'auto';
    const chosen = tile ? null : entry(settings.people, key)?.reportsTo;
    if (chosen === 'you') {
      boss = 'you';
      placement = 'manual';
    } else if (chosen) {
      boss = findSession(chosen, nodes, key);
      if (boss && !nodes.has(boss)) boss = null;
      if (boss) placement = 'manual';
    }
    if (!boss) boss = mailboxBoss(key, nodes, boxes);
    if (boss === 'you') parentOf.set(key, 'you');
    else if (boss && nodes.has(boss)) parentOf.set(key, boss);
    if (!tile) node.placement = placement;
  }
  throughRelay(nodes, parentOf, homes, boxes);
}

// A relay carries the coordinator's work to and from the boss the relay reports to. So when the
// coordinator is put right under that same boss (a choice made before the relay had a tile, say),
// it goes under the relay instead, which sits between them the way the work really runs.
function throughRelay(nodes, parentOf, homes, boxes) {
  for (const box of boxes) {
    const { coordinator } = box.keys;
    const boss = parentOf.get(box.relayKey);
    if (!coordinator || !nodes.has(box.relayKey) || !nodes.has(coordinator) || !boss || boss === coordinator) continue;
    if (boss !== homes.get(box.relayKey) && parentOf.get(coordinator) === boss) parentOf.set(coordinator, box.relayKey);
  }
}

// Where a mailbox puts a tile: a relay under its planner (a project's relay under its project's
// tile, and that tile under the orchestrator), the coordinator under its relay, and its worker runs
// under the coordinator.
function mailboxBoss(key, nodes, boxes) {
  for (const box of boxes) {
    const { planner, coordinator, workers } = box.keys;
    const relay = nodes.has(box.relayKey) ? box.relayKey : null;
    if (key === box.tile) return planner;
    if (key === box.relayKey) return box.tile ?? planner;
    if (key === coordinator) return relay ?? box.tile ?? (planner !== key ? planner : null);
    if (workers.has(key)) return coordinator ?? relay ?? box.tile;
  }
  return null;
}

// Malformed parent links could form a loop; the first member of a loop moves to its home (you, its
// AI tool or its project). A home can be in the loop too (a project mailbox's tile hangs under the
// orchestrator), and then it moves under you.
function breakCycles(nodes, parentOf, homes) {
  const looped = (key) => {
    const seen = new Set();
    for (let p = parentOf.get(key); nodes.has(p); p = parentOf.get(p)) {
      if (p === key) return true;
      if (seen.has(p)) return false;
      seen.add(p);
    }
    return false;
  };
  for (const key of [...nodes.keys()].sort()) {
    if (!looped(key)) continue;
    parentOf.set(key, homes.get(key));
    if (looped(key)) parentOf.set(key, 'you');
  }
}

function treeOrder(nodes, parentOf) {
  const children = new Map();
  for (const [key, parent] of parentOf) {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(key);
  }
  const compare = (a, b) => collator.compare(nodes.get(a).title, nodes.get(b).title) || (a < b ? -1 : a > b ? 1 : 0);
  const order = [];
  const stack = ['you'];
  while (stack.length) {
    const key = stack.pop();
    order.push(key);
    const kids = (children.get(key) || []).sort(compare);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return order;
}

// Projects, AI tools and the person show how many sessions they hold and when anything last moved.
function rollUp(nodes, order) {
  const counts = new Map();
  for (let i = order.length - 1; i > 0; i--) {
    const node = nodes.get(order[i]);
    const parent = nodes.get(node.parent);
    if (!parent) continue;
    const own = KINDS.includes(node.kind) ? 1 : 0;
    counts.set(parent.key, (counts.get(parent.key) || 0) + own + (counts.get(node.key) || 0));
    if (node.lastAt !== null && (parent.lastAt === null || node.lastAt > parent.lastAt)) parent.lastAt = node.lastAt;
  }
  for (const node of nodes.values()) {
    if (node.kind !== 'project' && node.kind !== 'tool') continue;
    const n = counts.get(node.key) || 0;
    node.subtitle = n === 0 ? 'No sessions now' : n === 1 ? '1 session' : `${n} sessions`;
  }
}

function sessionNode(session, project, ctx) {
  const { settings, snippets } = ctx;
  const person = entry(settings.people, session.key);
  const role = person?.role || session.role || (session.kind === 'session' ? 'lead' : 'worker');
  const tier = modelTier(session.model, settings.modelTiers);
  const activity = session.activity && { ...session.activity, detail: snippets ? session.activity.detail : null };
  return {
    key: session.key,
    parent: null,
    spawnedBy: null,
    spawnedByTitle: null,
    platform: session.platform,
    kind: session.kind,
    title: person?.label || session.title || fallbackTitle(session),
    subtitle: session.branch || worktreeSlice(session.cwd),
    rank: rankOf(settings.titles, role, session.kind, tier),
    role,
    tier,
    model: session.model,
    modelLabel: modelLabel(session.model),
    effort: session.effort,
    workerType: session.workerType ?? null,
    chosen: session.chosen ?? null,
    accountLabel: session.accountLabel ?? null,
    billing: session.billing ?? null,
    readOnly: session.readOnly === true,
    tokens: session.tokens ?? null,
    costUsd: session.costUsd ?? null,
    status: session.status,
    startedAt: session.startedAt,
    lastAt: session.lastAt,
    activity,
    lastText: snippets ? session.lastText : null,
    needs: session.needs && { ...session.needs, text: snippets ? session.needs.text : null },
    project,
    projectLabel: entry(settings.projects, project)?.label || project,
    projectIds: session.key.startsWith('mailbox:') ? [] : projectIdsFor(session.cwd, ctx),
    entrypoint: session.entrypoint,
    hidden: false,
    archived: false,
    named: Boolean(person?.label || session.title),
    placement: 'auto',
    memory: memoryOf(session),
    github: session.github ?? githubRepo(session.cwd),
    conflicts: [],
  };
}

// Flags active working sessions from different chains that share the exact same folder.
// Raw folder paths stay server-side; each node receives only the colliding session keys.
function applyConflicts(nodes, all, parentOf) {
  const hasWinDrive = [...all.values()].some((s) => typeof s.cwd === 'string' && /^[a-z]:/i.test(s.cwd));
  const normCwd = (cwd) => {
    if (typeof cwd !== 'string') return null;
    const raw = (process.platform === 'win32' || hasWinDrive)
      ? cwd.trim().replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:')
      : cwd;
    const clean = tidyFolder(raw);
    if (!clean || pathParts(clean).parts.length < 2) return null;
    return caseless(process.platform, clean) ? clean.toLowerCase() : clean;
  };
  const chainRoot = (key) => {
    let cur = key;
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      const p = parentOf.get(cur);
      const pn = p ? nodes.get(p) : null;
      if (!pn || !KINDS.includes(pn.kind)) return cur;
      cur = p;
    }
    return cur;
  };
  const byDir = new Map();
  for (const [key, node] of nodes) {
    if (!KINDS.includes(node.kind) || node.kind === 'reviewer' || node.readOnly) continue;
    const s = all.get(key);
    if (!s || s.status !== 'working') continue;
    const dir = normCwd(s.cwd);
    if (!dir) continue;
    let list = byDir.get(dir);
    if (!list) byDir.set(dir, (list = []));
    list.push({ key, chain: chainRoot(key) });
  }
  for (const list of byDir.values()) {
    if (list.length < 2) continue;
    for (const item of list) {
      const others = list.filter((o) => o.chain !== item.chain).map((o) => o.key).sort();
      if (others.length) nodes.get(item.key).conflicts = others;
    }
  }
}

// The side panel's numbers: { used, size, percent, squeezes, squeezesAtLeast, squeezedAt } for a
// main Claude Code session or Codex thread, else null.
function memoryOf(session) {
  const c = session.context;
  if (!c || session.kind !== 'session') return null;
  const percent = c.used !== null && c.size ? Math.min(100, Math.round((c.used / c.size) * 100)) : null;
  return { used: c.used, size: c.size, percent, squeezes: c.squeezes, squeezesAtLeast: c.squeezesAtLeast, squeezedAt: c.squeezedAt };
}

// Sessions that would be on the map but the person hid (Role: Hide it), so the page can count them
// and Settings can name them: [{ key, title, platform, kind }], by title.
function hiddenSessions(all, ctx) {
  const { settings } = ctx;
  const out = [];
  for (const session of all.values()) {
    const person = entry(settings.people, session.key);
    if (person?.role !== 'hidden' || session.archived) continue;
    const at = session.lastAt ?? session.startedAt;
    if (at === null || at < ctx.now - settings.window.recentHours * HOUR_MS) continue;
    out.push({ key: session.key, title: person.label || session.title || fallbackTitle(session), platform: session.platform, kind: session.kind });
  }
  return out.sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.key, b.key));
}

function fallbackTitle(session) {
  const tail = session.key.slice(Math.max(session.key.lastIndexOf('/'), session.key.indexOf(':')) + 1);
  const word = session.kind === 'session' ? 'Session' : session.kind === 'reviewer' ? 'Reviewer' : 'Agent';
  return `${word} ${tail.slice(0, 8)}`.trim();
}

function personNode(displayName, theme) {
  return groupNode({ key: 'you', parent: null, platform: 'human', kind: 'person', title: displayName, rank: rankOf(theme, null, 'person', null) });
}

// An AI tool's tile (settings.toolTiles): its sessions hang under it.
function toolNode(tool) {
  return groupNode({ key: toolKey(tool), parent: 'you', platform: tool, kind: 'tool', title: TOOL_NAMES[tool], rank: 'AI tool' });
}

function projectNode(key, title, name) {
  return groupNode({ key, parent: 'you', platform: 'group', kind: 'project', title, rank: null, project: name });
}

function groupNode({ key, parent, platform, kind, title, rank, project = null }) {
  return {
    key, parent, spawnedBy: null, spawnedByTitle: null, platform, kind, title, subtitle: null, rank, role: null, tier: null,
    model: null, modelLabel: null, effort: null, workerType: null, chosen: null,
    accountLabel: null, billing: null, readOnly: false, tokens: null, costUsd: null,
    status: null, startedAt: null, lastAt: null,
    activity: null, lastText: null, needs: null, project, projectLabel: project, projectIds: [], entrypoint: null, hidden: false, archived: false,
    named: false, placement: null, memory: null, github: null, conflicts: [],
  };
}

// ---- mailbox relay and its workers ----

const RELAY = 'relay';
const WORKER_ID = /^W\d{1,4}$/;
const BOX_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MAX_BOX_NAME = 80;

// The mailboxes on the map, each a "box": the folder in Settings (a lone mailbox, or an HQ), then,
// in an HQ, each project mailbox it lists, with its id and name. HQ and a lone mailbox keep the old
// keys (relay, task:<id>, mailbox:<task>/W<n>); a project mailbox's hold its id (relay:<box>,
// task:<box>:<id>, mailbox:<box>:<task>/W<n>), and it hangs under a project tile of its own.
function mailboxBoxes(mailbox, settings) {
  if (!isObject(mailbox)) return [];
  const hq = isObject(mailbox.hq) ? mailbox.hq : null;
  const plannerKey = hq && typeof mailbox.relay?.plannerKey === 'string' ? mailbox.relay.plannerKey : null;
  const boxes = [{ id: hq ? 'hq' : null, name: hq ? 'HQ' : null, state: mailbox, relayKey: RELAY, prefix: '', tile: null, tileName: null, linked: null, plannerKey }];
  if (!hq) return boxes;
  const seen = new Set();
  for (const project of Array.isArray(hq.projects) ? hq.projects : []) {
    if (!isObject(project) || typeof project.id !== 'string' || !BOX_ID.test(project.id) || project.id === 'hq' || seen.has(project.id)) continue;
    seen.add(project.id);
    const name = text(project.name, MAX_BOX_NAME) || project.id;
    const state = isObject(project.mailbox) ? project.mailbox : { ok: false, error: 'Pleni could not read this mailbox just now.', tasks: [], events: [], notes: [], relay: null };
    const tile = boxTile(project.id, name, settings.projectList);
    boxes.push({
      id: project.id,
      name,
      state,
      relayKey: `${RELAY}:${project.id}`,
      prefix: `${project.id}:`,
      tile: tile ? projectKey(tile.name) : null,
      tileName: tile ? tile.name : null,
      linked: tile ? tile.linked : null,
      plannerKey: null,
    });
  }
  return boxes;
}

// The configured project a project mailbox hangs under, by its name in HQ. The first match wins:
// the Projects page project with the same name (ignoring case), then the one whose name as a slug
// is the project's id, else null (so unlinked mailboxes never invent project tiles).
function boxTile(id, name, list) {
  const lower = name.toLowerCase();
  const found = list.find((p) => p.name.toLowerCase() === lower) ?? list.find((p) => slug(p.name) === id);
  return found ? { name: found.name, linked: found.id } : null;
}

// "Field App" -> "field-app": small letters and digits, and a '-' for every other character.
function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '-');
}

// Projects page id -> the tile of the project mailbox linked to it.
function linkedTiles(boxes) {
  const out = new Map();
  for (const box of boxes) if (box.linked && !out.has(box.linked)) out.set(box.linked, box.tile);
  return out;
}

// What the page learns about the mailboxes of an HQ, as { boxes }: HQ first ({ id: 'hq', name:
// 'HQ' }), then each project mailbox, with its error and the name of its tile. A lone mailbox adds
// nothing, so its snapshot keeps the shape it always had.
function boxList(boxes) {
  if (boxes[0]?.id !== 'hq') return {};
  return {
    boxes: boxes.map((box) => ({
      id: box.id,
      name: box.name,
      root: null,
      error: box.state.ok === false ? text(box.state.error, MAX_TEXT) || 'Pleni could not read this mailbox.' : null,
      project: box.tileName,
    })),
  };
}

// 'The relay' for a lone mailbox; in an HQ, 'The HQ relay' or 'The Notes relay'.
function relayWords(box) {
  return box?.id ? `The ${box.name} relay` : 'The relay';
}

// The relay between a mailbox's planner and coordinator, as a tile of its own.
function relayNode(box, settings) {
  const relay = box.state.relay;
  const node = groupNode({
    key: box.relayKey, parent: null, platform: 'relay', kind: 'relay',
    title: entry(settings.people, box.relayKey)?.label || (box.id ? `${box.name} relay` : 'Relay'), rank: 'Relay',
  });
  node.subtitle = text(box.state.name, 80);
  node.status = relay.halted ? 'error' : relay.running && !relay.paused ? 'working' : 'idle';
  node.named = true;
  node.placement = 'auto';
  return node;
}

// Every box's worker runs (box.workers). A session is one box's worker at most.
function boxWorkers(boxes, ctx, all) {
  const taken = new Set();
  for (const box of boxes) {
    box.workers = mailboxWorkers(box, ctx, all).filter((worker) => !taken.has(worker.key));
    for (const worker of box.workers) taken.add(worker.key);
  }
  return boxes.flatMap((box) => box.workers);
}

// Each relay worker run goes under the coordinator. When its run note names a session that Pleni
// can see, in the AI tool the worker ran in, that session is the worker's tile, so it can be
// watched and opened. Older runs kept no session file, so their run note becomes a session-like
// node instead, with the tool's mark.
function mailboxWorkers(box, ctx, all) {
  const out = [];
  const tasks = box.state.tasks;
  if (!Array.isArray(tasks)) return out;
  for (const task of tasks) {
    if (!isObject(task) || typeof task.id !== 'string' || !Array.isArray(task.workers)) continue;
    const about = ctx.snippets ? snippet(task.title, MAX_TITLE) : null;
    for (const run of task.workers) {
      if (!isObject(run) || typeof run.id !== 'string' || !WORKER_ID.test(run.id)) continue;
      const key = `mailbox:${box.prefix}${task.id}/${run.id}`;
      if (!isNodeKey(key)) continue;
      const startedAt = time(run.startedAt);
      const finishedAt = time(run.finishedAt);
      const name = about && about !== task.id ? `${run.id} · ${task.id}: ${about}` : `${run.id} · ${task.id}`;
      const runInfo = { startedAt, finishedAt, label: about ? `${task.id}: ${about}` : task.id };
      const tool = workerTool(run.tool);
      const own = tool && typeof run.sessionId === 'string' ? all.get(`${tool}:${run.sessionId}`) : null;
      if (own && !own.parentKey && !own.archived) {
        out.push({ ...own, title: text(name, MAX_TITLE), role: 'worker', run: runInfo });
        continue;
      }
      out.push({
        key, platform: tool ?? 'relay', parentKey: null, kind: 'agent', role: null,
        title: text(name, MAX_TITLE),
        cwd: typeof run.worktree === 'string' && run.worktree.trim() ? run.worktree.trim() : null,
        branch: null, entrypoint: 'relay worker', model: text(run.model, 120), effort: null,
        startedAt, lastAt: finishedAt ?? startedAt, status: runStatus(run.state, finishedAt),
        activity: null, lastText: null, needs: null, links: [], archived: false,
        run: runInfo,
      });
    }
  }
  return out;
}

// The AI tool a relay worker ran in. A run note with no tool comes from an older relay, which
// started only Claude Code workers. A tool this Pleni does not read has no sessions to look up, so
// its run-note tile shows the mailbox's mark instead of another tool's.
function workerTool(tool) {
  if (tool === null || tool === undefined) return 'claude';
  return TOOLS.includes(tool) ? tool : null;
}

function runStatus(state, finishedAt) {
  const s = typeof state === 'string' ? state.toLowerCase() : '';
  if (s.startsWith('fail') || s === 'error') return 'error';
  if ((s === 'running' || s === 'launching') && finishedAt === null) return 'working';
  if (finishedAt !== null || ['finished', 'done', 'complete', 'completed', 'succeeded'].includes(s)) return 'done';
  return 'idle';
}

// A worker run lights the line from whoever it hangs under: work going down when it started, a
// report coming up when it finished.
function workerRuns(workers, tree, pairs, ctx) {
  const events = [];
  for (const worker of workers) {
    const node = tree.nodes.get(worker.key);
    const boss = node ? tree.nodes.get(node.parent) : null;
    if (!boss || boss.kind === 'person' || boss.kind === 'project') continue;
    const { startedAt, finishedAt, label } = worker.run;
    const words = ctx.snippets ? label : null;
    if (startedAt !== null) {
      lightPair(pairs, boss.key, worker.key, { dir: 'down', at: startedAt, label: words });
      events.push({ at: startedAt, kind: 'spawn', from: boss.key, to: worker.key, text: words });
    }
    if (finishedAt !== null) {
      lightPair(pairs, boss.key, worker.key, { dir: 'up', at: finishedAt, label: words });
      events.push({ at: finishedAt, kind: 'report', from: worker.key, to: boss.key, text: words });
    }
  }
  return events;
}

// Messages between tiles that are not joined by a tree line (two Sergeants, say, or mail between
// the person and an agent) get a line of their own, but only while they are moving, so the map
// does not fill up with old traffic.
function messageEdges(tree, pairs, ctx) {
  const out = [];
  for (const [id, pair] of pairs) {
    const [from, to] = id.split('\n');
    const a = tree.nodes.get(from);
    const b = tree.nodes.get(to);
    if (!a || !b || a.kind === 'project' || b.kind === 'project') continue;
    if (b.parent === from || a.parent === to) continue;
    const line = edge(from, to, 'message', pair, ctx);
    if (line.active) out.push(line);
  }
  return out;
}

function projectKey(name) {
  return `project:${name}`;
}

function toolKey(tool) {
  return `tool:${tool}`;
}

// ---- links, edges and events ----

function linkParts(tree, all, ctx) {
  // Directions follow the map as drawn, after the person's choices, so a report
  // from a Sergeant to the Colonel it was moved under lights that line upward.
  const lineage = ancestry(tree.parentOf);
  const records = new Map();
  for (const key of tree.order) {
    if (!all.has(key)) continue;
    const session = all.get(key);
    for (const link of session.links.slice(-50)) {
      const record = cleanLink(link, session, lineage, ctx);
      if (!record) continue;
      const id = `${record.at}|${record.dir}|${record.upper}|${record.lower}`;
      if (!records.has(id)) records.set(id, record);
    }
  }
  const sorted = [...records.values()].sort(
    (a, b) => a.at - b.at || cmp(a.dir, b.dir) || cmp(a.upper, b.upper) || cmp(a.lower, b.lower) || cmp(a.label, b.label),
  );

  const pairs = new Map();
  const seenDown = new Set();
  const events = [];
  for (const record of sorted) {
    let kind = 'report';
    if (record.dir === 'down') {
      const pairId = `${record.upper}\n${record.lower}`;
      const lowerStart = all.get(record.lower)?.startedAt ?? null;
      const first = !seenDown.has(pairId);
      seenDown.add(pairId);
      // Only a parent starts a sub-agent; a hand-off that skips a level is a message.
      const spawn = first && record.hops.length === 1 && (lowerStart === null || record.at <= lowerStart + SPAWN_GRACE_MS);
      kind = spawn ? 'spawn' : 'message';
    }
    const from = record.dir === 'down' ? record.upper : record.lower;
    const to = record.dir === 'down' ? record.lower : record.upper;
    // A known session that is not shown (hidden, archived, old, a reviewer) keeps its hand-offs
    // out of the feed, and off the lines of the sessions in between.
    if (leftOut(tree, all, from) || leftOut(tree, all, to)) continue;
    for (const [upper, lower] of record.hops) lightPair(pairs, upper, lower, record);
    const event = { at: record.at, kind, from: listed(tree, from), to: listed(tree, to), text: record.label };
    if (event.from || event.to) events.push(event);
  }
  return { pairs, events };
}

// Links are mostly kept by the upper party. A session records only what it did itself, so a link
// it keeps toward any of its ancestors (a parent, or "/root" two levels up) is a report up. A link
// toward a descendant keeps its own direction. `hops` are the tree edges the line runs along.
function cleanLink(link, session, lineage, ctx) {
  if (!isObject(link) || typeof link.other !== 'string' || !link.other) return null;
  const at = time(link.at);
  if (at === null || (link.dir !== 'down' && link.dir !== 'up')) return null;
  const label = ctx.snippets ? snippet(link.label, MAX_TITLE) : null;
  const above = lineage(session.key);
  const up = above.indexOf(link.other);
  if (up !== -1) {
    const chain = [session.key, ...above.slice(0, up + 1)];
    return { at, dir: 'up', upper: link.other, lower: session.key, hops: hops(chain), label };
  }
  const below = lineage(link.other);
  const down = below.indexOf(session.key);
  const chain = down === -1 ? [link.other, session.key] : [link.other, ...below.slice(0, down + 1)];
  return { at, dir: link.dir, upper: session.key, lower: link.other, hops: hops(chain), label };
}

// Each session's known ancestors, nearest first. A parent that is not a known session ends the
// chain; so do a loop and a very deep chain.
function ancestry(parentOf) {
  const memo = new Map();
  const up = (key) => {
    const p = parentOf.get(key) ?? null;
    return p === 'you' || (typeof p === 'string' && p.startsWith('project:')) ? null : p;
  };
  return (key) => {
    if (!memo.has(key)) {
      const chain = [];
      let p = up(key);
      while (p && p !== key && !chain.includes(p) && chain.length < 32) {
        chain.push(p);
        p = up(p);
      }
      memo.set(key, chain);
    }
    return memo.get(key);
  };
}

// [child, parent, grandparent, ...] -> [[parent, child], [grandparent, parent], ...]
function hops(chain) {
  const list = [];
  for (let i = 1; i < chain.length; i++) list.push([chain[i], chain[i - 1]]);
  return list;
}

// Records arrive oldest first, so the last one on each edge wins.
function lightPair(pairs, upper, lower, record) {
  const id = `${upper}\n${lower}`;
  if (!pairs.has(id)) pairs.set(id, { lastDown: null, lastUp: null, downLabel: null, upLabel: null });
  const pair = pairs.get(id);
  if (record.dir === 'down') Object.assign(pair, { lastDown: record.at, downLabel: record.label });
  else Object.assign(pair, { lastUp: record.at, upLabel: record.label });
}

function treeEdges(tree, pairs, ctx) {
  const edges = [];
  for (const key of tree.order) {
    const node = tree.nodes.get(key);
    if (!node.parent) continue;
    const parent = tree.nodes.get(node.parent);
    if (parent.kind === 'person' || parent.kind === 'project') {
      // Only mail between the person and a session right under them lights one of these.
      edges.push(edge(parent.key, key, 'contains', pairs.get(`${parent.key}\n${key}`), ctx));
    } else {
      edges.push(edge(parent.key, key, 'spawn', pairs.get(`${parent.key}\n${key}`), ctx));
    }
  }
  return edges;
}

// When the mailbox coordinator hangs under its planner, the tree line and the mailbox line are the
// same line: keep one, lit by whichever moved last.
function mergeEdges(treeList, mailList, ctx) {
  const out = [...treeList];
  for (const mail of mailList) {
    const same = out.find((e) => e.from === mail.from && e.to === mail.to);
    if (!same) {
      out.push(mail);
      continue;
    }
    const newer = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
    if (mail.lastDown !== null && (same.lastDown === null || mail.lastDown >= same.lastDown)) same.downLabel = mail.downLabel;
    if (mail.lastUp !== null && (same.lastUp === null || mail.lastUp >= same.lastUp)) same.upLabel = mail.upLabel;
    same.lastDown = newer(same.lastDown, mail.lastDown);
    same.lastUp = newer(same.lastUp, mail.lastUp);
    same.kind = 'mailbox';
    same.active = activeFor(same.lastDown, same.lastUp, ctx.now);
  }
  return out;
}

function edge(from, to, kind, stats, ctx) {
  const lastDown = stats?.lastDown ?? null;
  const lastUp = stats?.lastUp ?? null;
  return {
    from,
    to,
    kind,
    lastDown,
    lastUp,
    downLabel: stats?.downLabel ?? null,
    upLabel: stats?.upLabel ?? null,
    active: activeFor(lastDown, lastUp, ctx.now),
  };
}

function activeFor(lastDown, lastUp, now) {
  const down = lastDown !== null && now - lastDown <= PULSE_MS;
  const up = lastUp !== null && now - lastUp <= PULSE_MS;
  if (down && up) return 'both';
  return down ? 'down' : up ? 'up' : null;
}

function mailboxParts(boxes, tree, ctx) {
  const out = { edges: [], events: [] };
  for (const box of boxes) {
    const { planner, coordinator } = box.keys;
    const relay = tree.nodes.has(box.relayKey) ? box.relayKey : null;
    const stats = { lastDown: null, lastUp: null, downLabel: null, upLabel: null };
    const raw = Array.isArray(box.state.events) ? box.state.events : [];
    for (const item of [...raw].filter(isObject).sort((a, b) => (time(a.at) ?? 0) - (time(b.at) ?? 0))) {
      const at = time(item.at);
      if (at === null || (item.dir !== 'down' && item.dir !== 'up')) continue;
      const label = taskText(item, ctx);
      const down = item.dir === 'down';
      if (down && (stats.lastDown === null || at >= stats.lastDown)) Object.assign(stats, { lastDown: at, downLabel: label });
      if (!down && (stats.lastUp === null || at >= stats.lastUp)) Object.assign(stats, { lastUp: at, upLabel: label });
      out.events.push({ at, kind: 'mailbox', dir: item.dir, from: down ? planner : coordinator, to: down ? coordinator : planner, text: label });
    }
    // With a relay the work runs planner -> relay -> coordinator, and both legs light together. A
    // project mailbox's runs from the orchestrator through the project's tile to its relay.
    const legs = relay ? [...treeLegs(tree, planner, relay), [relay, coordinator]] : treeLegs(tree, planner, coordinator);
    out.edges.push(...legs.filter(([a, b]) => a && b && a !== b).map(([a, b]) => edge(a, b, 'mailbox', stats, ctx)));
  }
  return out;
}

// The tree lines from `upper` down to `lower` when `upper` is above it on the map, else the two
// as one leg of their own.
function treeLegs(tree, upper, lower) {
  const legs = [];
  for (let key = lower; upper && key && legs.length < 32;) {
    const parent = tree.parentOf.get(key);
    if (!parent || !tree.nodes.has(parent)) break;
    legs.unshift([parent, key]);
    if (parent === upper) return legs;
    key = parent;
  }
  return [[upper, lower]];
}

function taskText(item, ctx) {
  const id = text(item.taskId, 121);
  const title = ctx.snippets ? snippet(item.title, MAX_TITLE) : null;
  if (id && title) return `${id}: ${title}`;
  return id || title;
}

// ---- orchestrator wakes ----

// In an HQ, each turn its relay started to wake the orchestrator for new items lights the line
// from the relay to the orchestrator and goes in the feed.
function plannerWakeParts(boxes, tree, pairs) {
  const events = [];
  const lineage = ancestry(tree.parentOf);
  for (const box of boxes) {
    const from = box.relayKey;
    const wakes = Array.isArray(box.state.relay?.wakes) ? box.state.relay.wakes : [];
    if (!tree.nodes.has(from)) continue;
    const valid = (w) => isObject(w) && time(w.at) !== null && w.planner === true;
    for (const wake of [...wakes].filter(valid).sort((a, b) => a.at - b.at)) {
      const tile = plannerTile(box, wake, tree);
      const count = Number.isSafeInteger(wake.count) && wake.count > 0 ? wake.count : 0;
      const what = checkWords(count);
      if (tile && tile !== 'you') {
        const label = `Woke it ${what}`;
        if (lineage(tile).includes(from) || lineage(from).includes(tile)) lightWakePath(pairs, lineage, from, tile, wake.at, label);
        else lightNewer(pairs, from, tile, { dir: 'down', at: wake.at, label });
      }
      events.push({ at: wake.at, kind: 'wake', from, to: tile === 'you' ? null : tile, text: `${what[0].toUpperCase()}${what.slice(1)}.`, toName: 'the orchestrator' });
    }
  }
  return events;
}

// The tile of the Codex thread a planner wake woke, else the box's planner, when it is on the map.
function plannerTile(box, wake, tree) {
  const thread = typeof wake.threadId === 'string' ? `codex:${wake.threadId}` : null;
  if (thread && KINDS.includes(tree.nodes.get(thread)?.kind)) return thread;
  const planner = box.keys?.planner;
  return planner && tree.nodes.has(planner) ? planner : null;
}

function checkWords(count) {
  return count ? `to check ${count === 1 ? '1 new item' : `${count} new items`}` : 'to check what waits for it';
}

function lightWakePath(pairs, lineage, from, to, at, label) {
  const below = lineage(to).indexOf(from);
  if (below !== -1) {
    for (const [upper, lower] of hops([to, ...lineage(to).slice(0, below + 1)])) lightNewer(pairs, upper, lower, { dir: 'down', at, label });
    return;
  }
  const above = lineage(from).indexOf(to);
  if (above !== -1) {
    for (const [upper, lower] of hops([from, ...lineage(from).slice(0, above + 1)])) lightNewer(pairs, upper, lower, { dir: 'up', at, label });
  }
}

// lightPair for records that are not sorted with what already lit the line: an older one changes nothing.
function lightNewer(pairs, upper, lower, record) {
  const pair = pairs.get(`${upper}\n${lower}`);
  const last = record.dir === 'down' ? pair?.lastDown : pair?.lastUp;
  if (last != null && last > record.at) return;
  lightPair(pairs, upper, lower, record);
}

function errorEvents(sessionNodes, ctx) {
  return sessionNodes
    .filter((node) => node.status === 'error')
    .map((node) => ({ at: node.lastAt ?? node.startedAt ?? ctx.now, kind: 'error', from: node.key, to: null, text: node.lastText }));
}

function sortEvents(events) {
  return events
    .sort((a, b) => b.at - a.at || cmp(a.kind, b.kind) || cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.text, b.text))
    .slice(0, MAX_EVENTS);
}

// ---- counts and attention ----

function countStatuses(sessionNodes) {
  const counts = { working: 0, ready: 0, idle: 0, done: 0, error: 0, needs: 0, total: sessionNodes.length };
  for (const node of sessionNodes) {
    counts[node.status]++;
    if (node.needs) counts.needs++;
  }
  return counts;
}

const NEEDS_TEXT = {
  question: 'is asking you a question.',
  plan: 'wants you to approve a plan.',
  blocked: 'is blocked until you act.',
  input: 'is asking for your input.',
  permission: 'is asking for permission to use a tool.',
};

function attentionList(sessionNodes, tasks, extra) {
  const list = [...extra];
  for (const node of sessionNodes) {
    const name = snippet(node.title, MAX_TITLE) || node.title;
    if (node.status === 'error') {
      list.push({ key: node.key, kind: 'error', text: `${name} stopped with an error.`, at: node.lastAt });
    }
    // Only a real ask counts. A session that just finished a reply is not waiting for anyone.
    if (node.needs) {
      list.push({ key: node.key, kind: 'needs', text: `${name} ${NEEDS_TEXT[node.needs.kind]}`, at: node.needs.at ?? node.lastAt });
    }
  }
  for (const task of tasks) {
    if (!isObject(task) || typeof task.id !== 'string' || !Array.isArray(task.attention)) continue;
    // In an HQ, a notice names the mailbox the task is in: "Split the service (Notes) ...".
    const name = (snippet(task.title, MAX_TITLE) || task.id) + (typeof task.boxName === 'string' ? ` (${task.boxName})` : '');
    const key = typeof task.box === 'string' && task.box !== 'hq' ? `task:${task.box}:${task.id}` : `task:${task.id}`;
    const at = time(task.updatedAt);
    if (task.attention.includes('question')) {
      list.push({ key, kind: 'question', text: `${name} has a question that is holding up work.`, at });
    }
    if (task.attention.includes('review')) {
      list.push({ key, kind: 'review', text: `${name} is ready for review.`, at });
    }
  }
  // Every item has an id to dismiss it by, and a time (0 when unknown) to tell a newer one apart.
  for (const item of list) {
    item.id = `${item.key}|${item.kind}`;
    item.at = item.at ?? 0;
  }
  // Two mailboxes can leave the same kind of notice on one tile (two notes for you, say); the
  // newest one stays.
  const seen = new Set();
  return list
    .sort((a, b) => b.at - a.at || cmp(a.key, b.key) || cmp(a.kind, b.kind))
    .filter((item) => !seen.has(item.id) && seen.add(item.id));
}

// What each mailbox left for the person: its relay's alerts, a paused or halted relay, and the
// newest note in a NEEDS-<NAME>.md file. Alerts and notes older than the window do not count. In an
// HQ, each notice names its mailbox.
function mailboxAttention(boxes, tree, ctx) {
  const out = [];
  const since = ctx.now - ctx.settings.window.recentHours * HOUR_MS;
  for (const box of boxes) {
    const state = box.state;
    const relay = isObject(state.relay) && tree.nodes.has(box.relayKey) ? state.relay : null;
    const words = relayWords(box);
    if (relay) {
      const alertAt = time(relay.alerts?.at);
      if (relay.halted) {
        const why = ctx.snippets ? snippet(relay.haltReason, MAX_TEXT) : null;
        const said = why ? `${words} stopped sending (${why}).` : `${words} stopped sending. Its alerts.md file says why.`;
        const where = box.id ? ' in its mailbox folder' : '';
        out.push({ key: box.relayKey, kind: 'halted', text: `${said} Fix the cause, then run bridge-relay.ps1 -ClearHalt${where}.`, at: alertAt });
      } else if (alertAt !== null && alertAt >= since) {
        // A halted relay's newest alert is the halt itself, so it is not said twice.
        const what = ctx.snippets ? snippet(relay.alerts.text, MAX_TEXT) : null;
        out.push({ key: box.relayKey, kind: 'alert', text: what ? `${words} wrote an alert: ${what}` : `${words} wrote an alert for you.`, at: alertAt });
      }
      if (relay.paused) {
        out.push({ key: box.relayKey, kind: 'paused', text: `${words} is paused, so it sends nothing. To go on, delete the PAUSE file in its .relay folder.`, at: time(relay.pausedAt) });
      }
    }
    const notes = Array.isArray(state.notes) ? state.notes.filter((note) => isObject(note) && time(note.at) !== null) : [];
    const newest = notes.sort((a, b) => b.at - a.at)[0];
    if (newest && newest.at >= since) {
      // On the coordinator's tile; in an HQ, else on its relay's; else on yours.
      const coordinator = box.keys?.coordinator;
      const key = coordinator && tree.nodes.has(coordinator) ? coordinator : box.id && tree.nodes.has(box.relayKey) ? box.relayKey : 'you';
      const file = text(newest.file, 80) || 'the mailbox';
      const place = box.name ? `${file} (${box.name})` : file;
      const what = ctx.snippets ? snippet(newest.text, MAX_TEXT) : null;
      out.push({ key, kind: 'note', text: what ? `New note for you in ${place}: ${what}` : `There is a new note for you in ${place}.`, at: newest.at });
    }
  }
  return out;
}

// "Tell me if this stops working": a watched session that has done no work for alerts.stoppedMinutes,
// or a watched relay that has not run for that long. A session that asks something, or stopped with
// an error, already has its own notice. A tile's lastAt also counts the work of everything below it
// on the map, so the session's own time is used: a boss whose team still works has still stopped.
// The relay rewrites state.json every few seconds, even while paused, so an old file means it stopped
// or is stuck, even if its program is still there.
function watchAttention(nodes, all, ctx) {
  const out = [];
  const minutes = ctx.settings.alerts.stoppedMinutes;
  const limit = minutes * MINUTE_MS;
  const span = minutes === 1 ? '1 minute' : `${minutes} minutes`;
  for (const node of nodes) {
    if (!node.watched) continue;
    if (node.kind === 'relay') {
      const box = ctx.boxes.find((b) => b.relayKey === node.key);
      const lastAt = time(box?.state.relay?.lastAt);
      if (lastAt === null || ctx.now - lastAt < limit) continue;
      // HQ's relay wakes the orchestrator; any other relay its own coordinator.
      const whom = box.id === 'hq' ? 'the orchestrator' : box.id ? 'its coordinator' : 'the coordinator';
      out.push({ key: node.key, kind: 'stopped', text: `${relayWords(box)} has not run for ${span} or more, so nothing wakes ${whom}.`, at: lastAt });
      continue;
    }
    const lastAt = time(all.get(node.key)?.lastAt);
    if (node.status === 'working' || node.status === 'error' || node.needs || lastAt === null || ctx.now - lastAt < limit) continue;
    const name = snippet(node.title, MAX_TITLE) || node.title;
    out.push({ key: node.key, kind: 'stopped', text: `${name} has done no work for ${span} or more.`, at: lastAt });
  }
  return out;
}

// Sessions and relays can be watched; mailbox worker runs and groups cannot.
function markWatched(nodes, ctx) {
  for (const node of nodes) {
    const can = node.kind === 'relay' || (KINDS.includes(node.kind) && !node.key.startsWith('mailbox:'));
    node.watched = can && entry(ctx.settings.people, node.key)?.watch === true;
    // "Answer its questions in Pleni", for a main Claude Code session.
    node.answering = node.kind === 'session' && node.platform === 'claude' && !node.readOnly && entry(ctx.settings.people, node.key)?.answer === true;
  }
}

// The questions Pleni holds (src/answers.js): { asks, attention }. Each ask keeps the words the page
// needs to answer it; Pleni holds questions only while session text is shown (content 'snippets').
// One "Needs you" per session, the oldest question first, on the session's tile, or on the person's
// when the session is not on the map.
function heldAsks(asks, tree, ctx) {
  const out = { asks: [], attention: [] };
  if (!Array.isArray(asks)) return out;
  const seen = new Set();
  const sorted = asks.filter((a) => isObject(a) && typeof a.id === 'string' && typeof a.key === 'string').sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  for (const ask of sorted) {
    const node = tree.nodes.get(ask.key) ?? null;
    const view = ctx.snippets ? askWords(ask) : { kind: ask.kind };
    out.asks.push({ id: ask.id, key: ask.key, on: node ? ask.key : 'you', at: time(ask.at) ?? 0, until: time(ask.until) ?? 0, ...view });
    if (seen.has(ask.key)) continue;
    seen.add(ask.key);
    const name = node ? snippet(node.title, MAX_TITLE) || node.title : 'A Claude Code session';
    out.attention.push({ key: node ? ask.key : 'you', kind: 'ask', text: `${name} ${askText(ask, ctx)}`, at: time(ask.at) ?? 0 });
  }
  return out;
}

function askWords(ask) {
  if (ask.kind === 'question') return { kind: 'question', questions: Array.isArray(ask.questions) ? ask.questions : [] };
  if (ask.kind === 'plan') return { kind: 'plan', plan: typeof ask.plan === 'string' ? ask.plan : null };
  if (ask.kind === 'permission') return { kind: 'permission', tool: ask.tool ?? null, detail: ask.detail ?? null };
  return { kind: 'unknown' };
}

function askText(ask, ctx) {
  if (ask.kind === 'question') {
    const first = ctx.snippets && Array.isArray(ask.questions) ? snippet(ask.questions[0]?.question, 160) : null;
    return first ? `asks you: ${first}` : 'is asking you a question.';
  }
  if (ask.kind === 'plan') return 'wants you to approve a plan.';
  const what = ctx.snippets && typeof ask.tool === 'string' ? ask.tool : 'a tool';
  return `asks to use ${what}.`;
}

// Reads dismissals given as a Map or a plain object of id -> time.
function dismissedAt(dismissed) {
  return (id) => {
    let at;
    if (dismissed instanceof Map) at = dismissed.get(id);
    else if (isObject(dismissed) && Object.hasOwn(dismissed, id)) at = dismissed[id];
    return Number.isFinite(at) ? at : -Infinity;
  };
}

// ---- small helpers ----

function sourceInfo(result, count) {
  if (!isObject(result)) return { enabled: false, ok: true, error: null, count: 0 };
  const error = typeof result.error === 'string' && result.error ? result.error : null;
  return { enabled: true, ok: result.ok !== false, ...(result.missing === true ? { missing: true } : {}), error, count };
}

function sessionsOf(result) {
  return isObject(result) && Array.isArray(result.sessions) ? result.sessions : [];
}

// Task titles come from assignment text, so with content 'none' a task shows only its id. Each task
// says which mailbox it is in: `box` and `boxName` are 'hq' and 'HQ' or a project's id and name in
// an HQ, and null for a lone mailbox.
function cleanTasks(boxes, ctx) {
  return boxes.flatMap((box) => (Array.isArray(box.state.tasks) ? box.state.tasks : [])
    .filter((task) => isObject(task) && typeof task.id === 'string' && task.id)
    .map((task) => ({ ...(ctx.snippets ? task : { ...task, title: task.id }), box: box.id, boxName: box.name })));
}

function leftOut(tree, all, key) {
  return all.has(key) && !tree.nodes.has(key);
}

function listed(tree, key) {
  return typeof key === 'string' && tree.nodes.has(key) && KINDS.includes(tree.nodes.get(key).kind) ? key : null;
}

function entry(map, key) {
  return isObject(map) && typeof key === 'string' && Object.hasOwn(map, key) && isObject(map[key]) ? map[key] : null;
}

function text(value, max) {
  if (typeof value !== 'string') return null;
  const flat = value.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  const chars = Array.from(flat);
  return chars.length <= max ? flat : chars.slice(0, max).join('').trim();
}

// Session text is often Markdown. A snippet shows it as plain words, then clips it like `text`.
function snippet(value, max) {
  if (typeof value !== 'string') return null;
  // Snippets are short, so a huge input only needs its start (and never half a character pair).
  const head = value.length > MAX_SOURCE ? value.slice(0, MAX_SOURCE).replace(/[\uD800-\uDBFF]$/, '') : value;
  return text(plainText(head), max);
}

// A line that is only a rule (---, ***, ___) goes; so do heading, quote and list marks at the
// start of a line. Code keeps what is inside its backticks, a link keeps its label, a bare <url>
// becomes its host name, and ** and __ go.
const RULE_LINE = /^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm;
const LINE_MARKS = /^[ \t]*(?:(?:#{1,6}|>|[-*+])(?:[ \t]+|$))+/gm;
const INLINE_MARKS = /(`+)([^`]+?)\1(?!`)|!?\[([^[\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)(?:\)|$)|<([a-z][a-z0-9+.-]*:\/\/[^\s<>]+)>|`+|\*\*|__/gi;

function plainText(value) {
  return value
    .replace(RULE_LINE, '')
    .replace(LINE_MARKS, '')
    .replace(INLINE_MARKS, (match, ticks, code, label, url, autolink) => {
      if (ticks) return code;
      if (label !== undefined) return plainText(label);
      if (autolink) return hostName(autolink);
      return '';
    });
}

function hostName(url) {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function time(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function cmp(a, b) {
  const x = a ?? '';
  const y = b ?? '';
  return x < y ? -1 : x > y ? 1 : 0;
}

function byKey(a, b) {
  return cmp(a.key, b.key);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
