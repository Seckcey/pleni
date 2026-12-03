// Extracts child CLI worker launches (`codex exec`, `claude -p`) from shell tool commands so Pleni
// can attach cross-tool workers under the lead session that started or resumed them.
const MAX_SHELL_SPAWNS = 50;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f-]{8,56}$/i;
const RUNCODEX_SCRIPT = /^runcodex[\w.-]*\.sh$/i;
const SLICE_ARG = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const CODEX_VALUE_FLAGS = new Set(['-c', '--config', '-m', '--model', '-p', '--profile', '-s', '--sandbox', '-a', '--ask-for-approval', '-C', '--cd', '-i', '--image', '-o', '--output-last-message', '--add-dir']);
const CLAUDE_VALUE_FLAGS = new Set(['--model', '--effort', '--resume', '-r', '--session-id', '--permission-mode', '--output-format', '--input-format', '--max-turns', '--allowedTools', '--disallowedTools', '--add-dir', '--system-prompt', '--append-system-prompt']);

export function parseShellSpawn(command, defaultCwd = null) {
  if (typeof command !== 'string' || !command.trim()) return null;
  const statements = splitStatements(command);
  const vars = new Map();
  let cwd = cleanWinPrefix(defaultCwd);
  const winDrive = /^[a-z]:(?:[\\/]|$)/i.test(cwd || '') || /\b[a-z]:[\\/]/i.test(command);
  cwd = normalizeMsys(cwd, winDrive);

  for (const rawStmt of statements) {
    const tokens = tokenize(rawStmt);
    let idx = 0;
    while (idx < tokens.length) {
      const assign = matchAssign(tokens[idx], vars);
      if (!assign) break;
      vars.set(assign[0], assign[1]);
      idx++;
    }
    const args = tokens.slice(idx).map((tok) => expandToken(tok, vars));
    if (args.length === 0) continue;
    const cmd = commandBase(args[0]);
    if (cmd === 'cd' || cmd === 'pushd' || cmd === 'set-location') {
      const nextDir = cdTarget(args.slice(1), cwd, winDrive);
      if (nextDir) cwd = nextDir;
      continue;
    }
    if (cmd === 'codex') {
      const parsed = parseCodexExec(args.slice(1), cwd, winDrive);
      if (parsed) return parsed;
    }
    if (cmd === 'claude') {
      const parsed = parseClaudePrint(args.slice(1), cwd, winDrive);
      if (parsed) return parsed;
    }
    if (cmd === 'bash' || cmd === 'sh') {
      const parsed = parseShellRunner(args.slice(1), cwd, winDrive);
      if (parsed) return parsed;
    }
    if (RUNCODEX_SCRIPT.test(cmd)) {
      const parsed = parseRunCodex(args.slice(1), cwd, winDrive);
      if (parsed) return parsed;
    }
  }
  return null;
}

export function addShellSpawn(list, callId, command, cwd, at, max = MAX_SHELL_SPAWNS) {
  if (!Number.isFinite(at)) return;
  const parsed = parseShellSpawn(command, cwd);
  if (!parsed) return;
  const item = { callId: callId || null, tool: parsed.tool, targetId: parsed.targetId, cwd: parsed.cwd, at, endAt: null };
  if (parsed.slice) item.slice = parsed.slice;
  list.push(item);
  if (list.length > max) list.shift();
}

export function closeShellSpawn(list, callId, at) {
  if (!callId || !Number.isFinite(at)) return;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].callId === callId && list[i].endAt === null) {
      list[i].endAt = at;
      return;
    }
  }
}

export function publicShellSpawns(list) {
  return list.map(({ tool, targetId, cwd, slice, at, endAt }) => (
    slice ? { tool, targetId, cwd, slice, at, endAt } : { tool, targetId, cwd, at, endAt }
  ));
}

function parseShellRunner(args, baseCwd, winDrive) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c' && i + 1 < args.length) return parseShellSpawn(args[i + 1], baseCwd);
    if (!a || a.startsWith('-') || a.startsWith('<') || a.startsWith('>')) continue;
    if (RUNCODEX_SCRIPT.test(commandBase(a))) return parseRunCodex(args.slice(i + 1), baseCwd, winDrive);
    return null;
  }
  return null;
}

function parseRunCodex(args, baseCwd, winDrive) {
  for (const a of args) {
    if (!a || a.startsWith('-') || a.startsWith('<') || a.startsWith('>')) continue;
    if (!SLICE_ARG.test(a)) return null;
    return { tool: 'codex', targetId: null, cwd: normalizeMsys(cleanWinPrefix(baseCwd), winDrive), slice: a };
  }
  return null;
}

function parseCodexExec(args, baseCwd, winDrive) {
  let seenExec = false;
  let seenResume = false;
  let targetId = null;
  let cwd = baseCwd;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') break;
    if (a.startsWith('--cd=')) {
      cwd = resolveDir(cwd, a.slice(5), winDrive);
      continue;
    }
    if ((a === '-C' || a === '--cd') && i + 1 < args.length) {
      cwd = resolveDir(cwd, args[++i], winDrive);
      continue;
    }
    if (CODEX_VALUE_FLAGS.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    if (!seenExec) {
      if (a !== 'exec') return null;
      seenExec = true;
      continue;
    }
    if (a === 'resume' && !seenResume) {
      seenResume = true;
      continue;
    }
    if (seenResume && !targetId && ID_RE.test(a)) {
      targetId = a.toLowerCase();
      break;
    }
  }
  if (!seenExec) return null;
  return { tool: 'codex', targetId, cwd: normalizeMsys(cleanWinPrefix(cwd), winDrive) };
}

function parseClaudePrint(args, baseCwd, winDrive) {
  let headless = false;
  let targetId = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') break;
    if (a === '-p' || a === '--print') {
      headless = true;
      continue;
    }
    if ((a === '-r' || a === '--resume' || a === '--session-id') && i + 1 < args.length) {
      const id = args[++i];
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
      continue;
    }
    if (a.startsWith('--resume=')) {
      const id = a.slice('--resume='.length);
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
      continue;
    }
    if (a.startsWith('--session-id=')) {
      const id = a.slice('--session-id='.length);
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
      continue;
    }
    if (CLAUDE_VALUE_FLAGS.has(a)) {
      i++;
    }
  }
  if (!headless) return null;
  return { tool: 'claude', targetId, cwd: normalizeMsys(cleanWinPrefix(baseCwd), winDrive) };
}

function cdTarget(args, baseCwd, winDrive) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a || a === '/d' || a === '-LiteralPath' || a === '-Path') continue;
    if (a.startsWith('-')) continue;
    return resolveDir(baseCwd, a, winDrive);
  }
  return null;
}

function resolveDir(base, raw, winDrive) {
  const clean = normalizeMsys(cleanWinPrefix(raw), winDrive);
  if (!clean) return base;
  if (clean.startsWith('/') || clean.startsWith('\\\\') || /^[a-z]:/i.test(clean)) return clean;
  if (!base) return clean;
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/';
  return `${base.replace(/[\\/]+$/, '')}${sep}${clean}`;
}

function normalizeMsys(value, winDrive) {
  if (!value || !winDrive) return value;
  return value.replace(/^\/([a-zA-Z])(?=\/|$)/, (_, drive) => `${drive.toUpperCase()}:`);
}

function cleanWinPrefix(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('\\\\?\\UNC\\')) return `\\\\${trimmed.slice(8)}`;
  if (trimmed.startsWith('\\\\?\\')) return trimmed.slice(4);
  return trimmed;
}

function splitStatements(text) {
  const out = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === '\\' && i + 1 < text.length) {
        cur += text[++i];
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '\r') {
      if (cur.trim()) out.push(cur);
      cur = '';
      continue;
    }
    if ((ch === '&' || ch === '|') && text[i + 1] === ch) {
      if (cur.trim()) out.push(cur);
      cur = '';
      i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

function tokenize(stmt) {
  const tokens = [];
  let cur = '';
  let quote = '';
  let hasToken = false;
  for (let i = 0; i < stmt.length; i++) {
    const ch = stmt[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < stmt.length) {
        const next = stmt[++i];
        cur += next === '"' || next === '$' ? next : `\\${next}`;
      } else if (ch === quote) {
        quote = '';
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
      continue;
    }
    hasToken = true;
    cur += ch;
  }
  if (hasToken) tokens.push(cur);
  return tokens;
}

function matchAssign(token, vars) {
  const m = /^(?:\$)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(token);
  if (!m) return null;
  return [m[1], expandToken(m[2], vars)];
}

function expandToken(token, vars) {
  return token.replace(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g, (full, braced, bare) => {
    const key = braced || bare;
    return vars.has(key) ? vars.get(key) : full;
  });
}

function commandBase(tok) {
  const base = tok.split(/[\\/]+/).pop() || '';
  return base.replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
}
