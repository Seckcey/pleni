// Extracts child CLI worker launches (`codex exec`, `codex review`, `claude -p`, `agy -p`, `grok -p`)
// from shell tool commands so Pleni can attach cross-tool workers — including `--ephemeral` and
// background runs that write no session file of their own — under the lead session that started them.
const MAX_SHELL_SPAWNS = 120;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f-]{8,56}$/i;
const RUNCODEX_SCRIPT = /^runcodex[\w.-]*\.sh$/i;
const SLICE_ARG = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const MODEL_ARG = /^(?:gpt-|claude-|o[134](?:[-.]|$)|codex-|grok-|gemini-)[a-z0-9._:\[\]-]{0,80}$/i;
const CLEAN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,99}$/;
const CLEAN_EFFORT = /^(?:minimal|low|medium|high|xhigh|max|ultra|on|off)$/i;
const GENERIC_STEM = /^(?:brief|lastmsg|prompt|input|output|out|report|review|msg|task)$/i;
const ASSIGN_NAME = /^(?:\$(?:env:)?)?([A-Za-z_][A-Za-z0-9_]*)$/i;
const CODEX_VALUE_FLAGS = new Set([
  '-c', '--config', '-m', '--model', '-p', '--profile', '-s', '--sandbox',
  '-a', '--ask-for-approval', '-C', '--cd', '-i', '--image', '-o', '--output-last-message', '--add-dir',
]);
const CLAUDE_VALUE_FLAGS = new Set([
  '--model', '-m', '--effort', '--resume', '-r', '--session-id', '--permission-mode',
  '--output-format', '--input-format', '--max-turns', '--max-budget-usd', '--allowedTools', '--disallowedTools',
  '--tools', '--mcp-config', '--agents', '--agent', '--betas', '--fallback-model',
  '--json-schema', '--plugin-dir', '--settings', '--setting-sources',
  '--add-dir', '--system-prompt', '--append-system-prompt',
]);
const NON_WRAPPER_CMDS = new Set([
  'git', 'rg', 'grep', 'select-string', 'findstr', 'echo', 'write-output', 'write-host',
  'printf', 'curl', 'wget', 'sed', 'awk', 'jq', 'node', 'python', 'python3', 'py', 'npm',
  'npx', 'gh', 'docker', 'ssh', 'scp', 'tar', 'zip', 'unzip', 'cp', 'mv', 'rm', 'mkdir',
  'ls', 'dir', 'get-childitem', 'set-content', 'add-content', 'out-file', 'test-path',
  'get-command', 'gcm',
]);
const CLAUDE_WRAPPER_FLAGS = new Set([
  '--allowedtools', '--disallowedtools', '--permission-mode',
  '--no-session-persistence', '--mcp-config', '--append-system-prompt',
]);
const READER_VALUE_FLAGS = new Set([
  '-encoding', '-tail', '-totalcount', '-head', '-first', '-last', '-readcount', '-delimiter',
]);
const SLASH_PROBE = /^\/[a-z][\w-]*$/i;
const REDIRECT_TOK = /^(?:\d*>>?|\d*>&\d+|<\S*)/;
const PIPE_READERS = new Set(['get-content', 'gc', 'cat', 'type']);
const INLINE_CMD_RHS = new Set(['&', 'get-content', 'gc', 'cat', 'type', 'claude', 'ccrun', 'codex', 'agy', 'grok', 'start-process', 'saps']);

export function parseShellSpawn(command, defaultCwd = null, options = {}) {
  return parseShellSpawns(command, defaultCwd, options)[0] ?? null;
}

export function parseShellSpawns(command, defaultCwd = null, options = {}) {
  if (typeof command !== 'string' || !command.trim()) return [];
  const hint = typeof options?.hint === 'string' ? options.hint : null;
  const clauses = flattenClauses(splitClauses(stripHereStrings(command)));
  const vars = new Map();
  const arrayVars = new Map();
  const psi = new Map();
  const results = [];
  let cwd = cleanWinPrefix(defaultCwd);
  const winDrive = /^[a-z]:(?:[\\/]|$)/i.test(cwd || '') || /\b[a-z]:[\\/]/i.test(command);
  cwd = normalizeMsys(cwd, winDrive);
  let pipedFile = null;

  const pushParsed = (parsed) => {
    if (!parsed) return;
    if (Array.isArray(parsed)) {
      for (const item of parsed) if (item) results.push(item);
    } else {
      results.push(parsed);
    }
  };

  for (const clause of clauses) {
    if (!clause.pipedIn) pipedFile = null;
    const trimmed = clause.text.trim();
    const psiMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)\.(FileName|Arguments|WorkingDirectory)\s*=\s*([\s\S]+)$/i.exec(trimmed);
    if (psiMatch) {
      const varKey = psiMatch[1].toLowerCase();
      const prop = psiMatch[2].toLowerCase();
      const rhs = psiMatch[3].trim();
      let entry = psi.get(varKey);
      if (!entry) psi.set(varKey, (entry = { fileName: null, args: null, cwd: null }));
      if (prop === 'filename') entry.fileName = psExeName(rhs, vars);
      else if (prop === 'arguments') entry.args = psArgList(rhs, vars, arrayVars);
      else if (prop === 'workingdirectory') {
        const toks = tokenize(rhs);
        const wd = toks.length === 1 ? expandToken(toks[0], vars) : expandToken(rhs, vars);
        if (wd) entry.cwd = resolveDir(cwd, wd, winDrive);
      }
      continue;
    }
    const arrMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)\s*=\s*@\(([\s\S]*)\)\s*$/.exec(trimmed);
    if (arrMatch) {
      arrayVars.set(arrMatch[1].toLowerCase(), parseArrayItems(arrMatch[2], vars));
      continue;
    }
    const tokens = tokenize(clause.text);
    let idx = 0;
    while (idx < tokens.length) {
      // Handle compact PowerShell assignments like `$raw=Get-Content ...` or `$out=& ...`
      // without consuming the command name as a variable value.
      const inlineCmd = tokens.length > idx + 1 ? /^\$[A-Za-z_][A-Za-z0-9_]*=(.+)$/.exec(tokens[idx]) : null;
      if (inlineCmd && INLINE_CMD_RHS.has(commandBase(inlineCmd[1]))) {
        tokens[idx] = inlineCmd[1];
        break;
      }
      const assign = consumeAssign(tokens, idx, vars);
      if (!assign) break;
      if (assign.name) vars.set(assign.name, assign.value);
      idx = assign.next;
    }
    let args = [];
    for (const tok of tokens.slice(idx)) {
      const splat = /^@([A-Za-z_][A-Za-z0-9_]*)$/.exec(tok);
      if (splat && arrayVars.has(splat[1].toLowerCase())) {
        args.push(...arrayVars.get(splat[1].toLowerCase()));
      } else {
        args.push(expandToken(tok, vars));
      }
    }
    args = unwrapCallExpr(unwrapPrefix(args, vars), vars);
    if (args.length === 0) continue;
    const cmd = commandBase(args[0]);
    if (cmd === 'cd' || cmd === 'pushd' || cmd === 'set-location') {
      const nextDir = cdTarget(args.slice(1), cwd, winDrive);
      if (nextDir) cwd = nextDir;
      continue;
    }
    if (PIPE_READERS.has(cmd)) {
      pipedFile = readerTarget(args.slice(1));
      continue;
    }
    if (cmd === 'start-process' || cmd === 'saps') {
      pushParsed(parseStartProcess(args.slice(1), cwd, winDrive, hint, pipedFile, options, vars, arrayVars));
      continue;
    }
    pushParsed(dispatchCommand(cmd, args.slice(1), cwd, winDrive, hint, pipedFile, options));
  }
  for (const entry of psi.values()) {
    if (!entry.fileName || !entry.args?.length) continue;
    pushParsed(dispatchCommand(commandBase(entry.fileName), entry.args, entry.cwd || cwd, winDrive, hint, pipedFile, options));
  }
  return results;
}

// Collapses PowerShell call expressions like `& (Join-Path $bin 'ccrun.cmd') -p ...` or
// `& (Get-Command ccrun).Source -p ...` into `[resolvedPath, ...remainingArgs]`.
function unwrapCallExpr(args, vars) {
  if (!args.length) return args;
  const first = args[0];
  if (!first.startsWith('(') && !first.startsWith('$(')) return args;
  let depth = 0;
  let end = -1;
  const parts = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    parts.push(t);
    for (const ch of t) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    if (depth <= 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return args;
  let expr = parts.join(' ').trim();
  if (expr.startsWith('$(')) expr = expr.slice(2);
  else if (expr.startsWith('(')) expr = expr.slice(1);
  expr = expr.replace(/\)(?:\.(?:Source|Path|Definition))?$/i, '').trim();
  let resolved = null;
  if (/\b(?:get-command|gcm)\b/i.test(expr)) {
    resolved = psExeName(expr, vars);
  } else if (/^join-path\b/i.test(expr)) {
    resolved = tryJoinPath(tokenize(expr), vars);
  } else {
    const toks = tokenize(expr);
    if (toks.length === 1) resolved = expandToken(toks[0], vars);
  }
  if (!resolved) return args;
  return [resolved, ...args.slice(end + 1)];
}

function dispatchCommand(cmd, args, cwd, winDrive, hint, pipedFile, options) {
  if (cmd === 'codex') return parseCodexExec(args, cwd, winDrive, hint, pipedFile);
  if (cmd === 'claude' || cmd === 'ccrun') return parseClaudePrint(args, cwd, winDrive, hint, pipedFile);
  if (cmd === 'agy') return parseSimplePrint('antigravity', args, cwd, winDrive, hint, pipedFile);
  if (cmd === 'grok') return parseSimplePrint('grok', args, cwd, winDrive, hint, pipedFile);
  if (cmd === 'bash' || cmd === 'sh' || cmd === 'powershell' || cmd === 'pwsh' || cmd === 'cmd') {
    return parseShellRunner(cmd, args, cwd, winDrive, options);
  }
  if (RUNCODEX_SCRIPT.test(cmd)) return parseRunCodex(args, cwd, winDrive, hint);
  return parseWrapper(cmd, args, cwd, winDrive, hint, pipedFile);
}

// Recognizes user wrapper scripts (such as a .cmd/.ps1/.sh front-end) that pass through
// unambiguous AI CLI flags or model names. Standard system/search utilities are excluded.
function parseWrapper(cmd, args, cwd, winDrive, hint, pipedFile) {
  if (!cmd || NON_WRAPPER_CMDS.has(cmd) || !args.length) return null;
  const claude = parseClaudePrint(args, cwd, winDrive, hint, pipedFile);
  if (claude && (/^claude-/i.test(claude.model || '') || hasClaudeWrapperFlag(args))) return claude;
  const codex = parseCodexExec(args, cwd, winDrive, hint, pipedFile);
  if (codex && (/^gpt-/i.test(codex.model || '') || codex.ephemeral || hasCodexWrapperFlag(args))) return codex;
  const grok = parseSimplePrint('grok', args, cwd, winDrive, hint, pipedFile);
  if (grok && /^grok-/i.test(grok.model || '')) return grok;
  const agy = parseSimplePrint('antigravity', args, cwd, winDrive, hint, pipedFile);
  if (agy && /^gemini-/i.test(agy.model || '')) return agy;
  return null;
}

function hasClaudeWrapperFlag(args) {
  for (const a of args) {
    const low = a.toLowerCase();
    const name = low.includes('=') ? low.slice(0, low.indexOf('=')) : low;
    if (CLAUDE_WRAPPER_FLAGS.has(name)) return true;
  }
  return false;
}

function hasCodexWrapperFlag(args) {
  for (const a of args) {
    const low = a.toLowerCase();
    if (low === '--output-last-message' || low.startsWith('--output-last-message=')) return true;
    if (low === '--ask-for-approval' || low.startsWith('--ask-for-approval=')) return true;
    if (low.includes('model_reasoning_effort=')) return true;
  }
  return false;
}

function psExeName(rhs, vars) {
  const getCmd = /\b(?:get-command|gcm)\s+(?:-name\s+)?(['"]?)([^\s'")]+)\1/i.exec(rhs);
  if (getCmd) return expandToken(getCmd[2], vars);
  const toks = tokenize(rhs);
  if (!toks.length) return null;
  return expandToken(toks[0], vars);
}

function psArgList(rhs, vars, arrayVars) {
  const trimmed = rhs.trim();
  const arr = /^@\(([\s\S]*)\)$/.exec(trimmed);
  if (arr) return parseArrayItems(arr[1], vars);
  const splat = /^@([A-Za-z_][A-Za-z0-9_]*)$/.exec(trimmed);
  if (splat && arrayVars.has(splat[1].toLowerCase())) return [...arrayVars.get(splat[1].toLowerCase())];
  const toks = tokenize(trimmed);
  if (toks.length === 1) return tokenize(expandToken(toks[0], vars));
  return toks.map((t) => expandToken(t, vars));
}

function parseStartProcess(args, cwd, winDrive, hint, pipedFile, options, vars, arrayVars) {
  let filePath = null;
  let argTokens = [];
  let workDir = cwd;

  const takeValue = (i) => {
    let val = args[i];
    if (val.startsWith('(') && !val.includes(')')) {
      const parts = [val];
      let depth = (val.match(/\(/g) || []).length - (val.match(/\)/g) || []).length;
      while (depth > 0 && i + 1 < args.length) {
        val = args[++i];
        parts.push(val);
        depth += (val.match(/\(/g) || []).length - (val.match(/\)/g) || []).length;
      }
      return { value: parts.join(' '), next: i };
    }
    return { value: val, next: i };
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const low = a.toLowerCase();
    if ((low === '-filepath' || low === '-file') && i + 1 < args.length) {
      const taken = takeValue(++i);
      i = taken.next;
      filePath = psExeName(taken.value, vars);
      continue;
    }
    if ((low === '-workingdirectory' || low === '-wd') && i + 1 < args.length) {
      const taken = takeValue(++i);
      i = taken.next;
      workDir = resolveDir(workDir, expandToken(taken.value, vars), winDrive);
      continue;
    }
    if ((low === '-argumentlist' || low === '-args') && i + 1 < args.length) {
      const rawParts = [];
      while (i + 1 < args.length && !/^-[a-z]/i.test(args[i + 1])) {
        rawParts.push(args[++i]);
      }
      for (const part of rawParts) {
        for (const piece of part.split(',')) {
          const p = piece.trim();
          if (!p) continue;
          const splat = /^@([A-Za-z_][A-Za-z0-9_]*)$/.exec(p);
          if (splat && arrayVars.has(splat[1].toLowerCase())) {
            argTokens.push(...arrayVars.get(splat[1].toLowerCase()));
          } else if (/\s/.test(p)) {
            argTokens.push(...tokenize(expandToken(p, vars)));
          } else {
            argTokens.push(expandToken(p, vars));
          }
        }
      }
      continue;
    }
    if (!filePath && !a.startsWith('-')) {
      const taken = takeValue(i);
      i = taken.next;
      filePath = psExeName(taken.value, vars);
    }
  }
  if (!filePath || !argTokens.length) return null;
  return dispatchCommand(commandBase(filePath), argTokens, workDir, winDrive, hint, pipedFile, options);
}

export function addParsedShellSpawn(list, callId, parsed, at, optionsOrMax = MAX_SHELL_SPAWNS) {
  if (!parsed || !Number.isFinite(at)) return null;
  const opts = typeof optionsOrMax === 'number' ? { max: optionsOrMax } : (optionsOrMax || {});
  const max = Number.isSafeInteger(opts.max) && opts.max > 0 ? opts.max : MAX_SHELL_SPAWNS;
  const item = {
    callId: callId || null,
    taskId: typeof opts.taskId === 'string' && opts.taskId ? opts.taskId : null,
    tool: parsed.tool,
    targetId: parsed.targetId ?? null,
    cwd: parsed.cwd ?? null,
    at,
    endAt: Number.isFinite(opts.endAt) ? opts.endAt : null,
  };
  if (parsed.slice) item.slice = parsed.slice;
  if (parsed.model) item.model = parsed.model;
  if (parsed.effort) item.effort = parsed.effort;
  if (parsed.ephemeral) item.ephemeral = true;
  if (parsed.label) item.label = parsed.label;
  if (opts.error) item.error = true;
  list.push(item);
  if (list.length > max) list.shift();
  return item;
}

export function addShellSpawns(list, callId, command, cwd, at, optionsOrMax = MAX_SHELL_SPAWNS) {
  if (!Number.isFinite(at)) return [];
  const opts = typeof optionsOrMax === 'number' ? { max: optionsOrMax } : (optionsOrMax || {});
  const found = parseShellSpawns(command, cwd, opts);
  const added = [];
  for (const parsed of found) {
    const item = addParsedShellSpawn(list, callId, parsed, at, opts);
    if (item) added.push(item);
  }
  return added;
}

export function addShellSpawn(list, callId, command, cwd, at, optionsOrMax = MAX_SHELL_SPAWNS) {
  return addShellSpawns(list, callId, command, cwd, at, optionsOrMax)[0] ?? null;
}

export function deferShellSpawn(list, callId, taskId, { tool = null } = {}) {
  if (!callId || typeof taskId !== 'string' || !taskId) return false;
  let updated = false;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].callId === callId && list[i].endAt === null && !list[i].taskId) {
      if (tool && list[i].tool !== tool) continue;
      list[i].taskId = taskId;
      updated = true;
      if (tool) return true;
    }
  }
  return updated;
}

export function redeferShellSpawn(list, oldTaskId, newTaskId, { tool = null } = {}) {
  if (typeof oldTaskId !== 'string' || !oldTaskId || typeof newTaskId !== 'string' || !newTaskId) return false;
  let updated = false;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].taskId === oldTaskId && list[i].endAt === null) {
      if (tool && list[i].tool !== tool) continue;
      list[i].taskId = newTaskId;
      updated = true;
      if (tool) return true;
    }
  }
  return updated;
}

export function closeShellSpawn(list, callId, at, { error = false, force = false } = {}) {
  if (!callId || !Number.isFinite(at)) return false;
  let closed = false;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].callId === callId && list[i].endAt === null) {
      if (list[i].taskId && !force) continue;
      list[i].endAt = at;
      if (error) list[i].error = true;
      closed = true;
    }
  }
  return closed;
}

export function closeShellSpawnByTask(list, taskId, at, { error = false } = {}) {
  if (typeof taskId !== 'string' || !taskId || !Number.isFinite(at)) return false;
  let closed = false;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].taskId === taskId && list[i].endAt === null) {
      list[i].endAt = at;
      if (error) list[i].error = true;
      closed = true;
    }
  }
  return closed;
}

export function publicShellSpawns(list) {
  return list.map((item) => {
    const out = {
      tool: item.tool,
      targetId: item.targetId,
      cwd: item.cwd,
    };
    if (item.slice) out.slice = item.slice;
    if (item.model) out.model = item.model;
    if (item.effort) out.effort = item.effort;
    if (item.ephemeral) out.ephemeral = true;
    if (item.label) out.label = item.label;
    if (item.error) out.error = true;
    out.at = item.at;
    out.endAt = item.endAt;
    return out;
  });
}

function unwrapPrefix(args, vars) {
  let i = 0;
  while (i < args.length) {
    const tok = args[i];
    if (tok === '&' || tok === 'nohup' || tok === 'time') {
      i++;
      continue;
    }
    const base = commandBase(tok);
    if (base === 'env') {
      i++;
      while (i < args.length) {
        if (args[i] === '-i') {
          i++;
          continue;
        }
        if (args[i] === '-u' && i + 1 < args.length) {
          i += 2;
          continue;
        }
        const assign = matchAssign(args[i], vars);
        if (assign) {
          vars.set(assign[0], assign[1]);
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    if (base === 'timeout' && i + 2 < args.length) {
      i++;
      while (i < args.length && args[i].startsWith('-')) i++;
      if (i < args.length && /^\d+[smhd]?$/i.test(args[i])) i++;
      continue;
    }
    break;
  }
  return i > 0 ? args.slice(i) : args;
}

function readerTarget(args) {
  let fallback = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a) continue;
    const low = a.toLowerCase();
    if ((low === '-path' || low === '-literalpath') && i + 1 < args.length) return args[i + 1];
    if (READER_VALUE_FLAGS.has(low)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    if (!fallback) fallback = a;
  }
  return fallback;
}

function parseShellRunner(cmd, args, baseCwd, winDrive, options) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const lower = a.toLowerCase();
    if ((lower === '-c' || lower === '-lc' || lower === '-command' || lower === '/c') && i + 1 < args.length) {
      return parseShellSpawns(args[i + 1], baseCwd, options);
    }
    if (!a || a.startsWith('-') || a.startsWith('<') || a.startsWith('>')) continue;
    if ((cmd === 'bash' || cmd === 'sh') && RUNCODEX_SCRIPT.test(commandBase(a))) {
      return parseRunCodex(args.slice(i + 1), baseCwd, winDrive, options?.hint ?? null);
    }
    return null;
  }
  return null;
}

function parseRunCodex(args, baseCwd, winDrive, hint = null) {
  let slice = null;
  let model = null;
  for (const a of args) {
    if (!a || a.startsWith('-') || a.startsWith('<') || a.startsWith('>')) continue;
    if (!slice) {
      if (!SLICE_ARG.test(a)) return null;
      slice = a;
      continue;
    }
    if (!model && MODEL_ARG.test(a)) model = a;
  }
  if (!slice) return null;
  return buildParsed({
    tool: 'codex',
    targetId: null,
    cwd: normalizeMsys(cleanWinPrefix(baseCwd), winDrive),
    slice,
    model,
    label: cleanHint(hint),
  });
}

function parseCodexExec(args, baseCwd, winDrive, hint, pipedFile) {
  let subcmd = null;
  let seenResume = false;
  let targetId = null;
  let cwd = baseCwd;
  let model = null;
  let effort = null;
  let ephemeral = false;
  let fileHint = pipedFile;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') break;
    if (a === '--help' || a === '-h' || a === '--version' || a === '-v') return null;
    if (a === '--ephemeral') {
      ephemeral = true;
      continue;
    }
    if (a.startsWith('--cd=')) {
      cwd = resolveDir(cwd, a.slice(5), winDrive);
      continue;
    }
    if ((a === '-C' || a === '--cd') && i + 1 < args.length) {
      cwd = resolveDir(cwd, args[++i], winDrive);
      continue;
    }
    if (a.startsWith('--model=')) {
      model = cleanModel(a.slice('--model='.length)) ?? model;
      continue;
    }
    if ((a === '-m' || a === '--model') && i + 1 < args.length) {
      model = cleanModel(args[++i]) ?? model;
      continue;
    }
    if (a.startsWith('--effort=')) {
      effort = cleanEffort(a.slice('--effort='.length)) ?? effort;
      continue;
    }
    if ((a === '-c' || a === '--config') && i + 1 < args.length) {
      const cfg = parseConfigKv(args[++i]);
      if (cfg) {
        if (cfg.key === 'model') model = cleanModel(cfg.value) ?? model;
        if (cfg.key === 'model_reasoning_effort' || cfg.key === 'reasoning_effort' || cfg.key === 'effort') {
          effort = cleanEffort(cfg.value) ?? effort;
        }
      }
      continue;
    }
    if (a.startsWith('--output-last-message=')) {
      fileHint = fileHint || a.slice('--output-last-message='.length);
      continue;
    }
    if ((a === '-o' || a === '--output-last-message') && i + 1 < args.length) {
      const out = args[++i];
      fileHint = fileHint || out;
      continue;
    }
    if (a === '<<' || a === '<<-' || a === '<<<') {
      i++;
      continue;
    }
    if (a.startsWith('<<')) continue;
    if (a === '<' && i + 1 < args.length) {
      fileHint = fileHint || args[++i];
      continue;
    }
    if (a.startsWith('<') && a.length > 1) {
      fileHint = fileHint || a.slice(1);
      continue;
    }
    if (CODEX_VALUE_FLAGS.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    if (!subcmd) {
      if (a !== 'exec' && a !== 'review') return null;
      subcmd = a;
      continue;
    }
    if (subcmd === 'exec' && a === 'resume' && !seenResume) {
      seenResume = true;
      continue;
    }
    if (seenResume && !targetId && ID_RE.test(a)) {
      targetId = a.toLowerCase();
    }
  }
  if (!subcmd) return null;
  return buildParsed({
    tool: 'codex',
    targetId,
    cwd: normalizeMsys(cleanWinPrefix(cwd), winDrive),
    model,
    effort,
    ephemeral,
    label: deriveLabel(hint, fileHint),
  });
}

function parseClaudePrint(args, baseCwd, winDrive, hint, pipedFile) {
  let headless = false;
  let targetId = null;
  let model = null;
  let effort = null;
  let ephemeral = false;
  let fileHint = pipedFile;
  const positionals = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (a === '--help' || a === '-h' || a === '--version' || a === '-v') return null;
    if (a === '-p' || a === '--print') {
      headless = true;
      continue;
    }
    if (a === '--no-session-persistence') {
      ephemeral = true;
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
    if (a.startsWith('--model=')) {
      model = cleanModel(a.slice('--model='.length)) ?? model;
      continue;
    }
    if ((a === '--model' || a === '-m') && i + 1 < args.length) {
      model = cleanModel(args[++i]) ?? model;
      continue;
    }
    if (a.startsWith('--effort=')) {
      effort = cleanEffort(a.slice('--effort='.length)) ?? effort;
      continue;
    }
    if (a === '--effort' && i + 1 < args.length) {
      effort = cleanEffort(args[++i]) ?? effort;
      continue;
    }
    if (a === '<<' || a === '<<-' || a === '<<<') {
      i++;
      continue;
    }
    if (a.startsWith('<<')) continue;
    if (a === '<' && i + 1 < args.length) {
      fileHint = fileHint || args[++i];
      continue;
    }
    if (REDIRECT_TOK.test(a)) {
      if ((a === '>' || a === '>>' || a === '2>' || a === '2>>') && i + 1 < args.length) i++;
      continue;
    }
    if (CLAUDE_VALUE_FLAGS.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    positionals.push(a);
  }
  if (!headless) return null;
  if (positionals.length > 0 && SLASH_PROBE.test(positionals[0].trim())) return null;
  return buildParsed({
    tool: 'claude',
    targetId,
    cwd: normalizeMsys(cleanWinPrefix(baseCwd), winDrive),
    model,
    effort,
    ephemeral,
    label: deriveLabel(hint, fileHint),
  });
}

function parseSimplePrint(tool, args, baseCwd, winDrive, hint, pipedFile) {
  let headless = false;
  let model = null;
  let effort = null;
  let targetId = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--version' || a === '-v' || a === '--help' || a === '-h' || a === 'models' || a === 'auth' || a === 'login') return null;
    if (a === '-p' || a === '--prompt' || a === '--print') {
      headless = true;
      continue;
    }
    if (tool === 'antigravity' && (a === '--input-format' || a === '--output-format' || a === '--print-timeout'
      || a.startsWith('--input-format=') || a.startsWith('--output-format=') || a.startsWith('--print-timeout='))) {
      headless = true;
      if (!a.includes('=') && i + 1 < args.length) i++;
      continue;
    }
    if (a.startsWith('--model=')) {
      model = cleanModel(a.slice('--model='.length)) ?? model;
      continue;
    }
    if ((a === '-m' || a === '--model') && i + 1 < args.length) {
      model = cleanModel(args[++i]) ?? model;
      continue;
    }
    if (a.startsWith('--effort=')) {
      effort = cleanEffort(a.slice('--effort='.length)) ?? effort;
      continue;
    }
    if (a === '--effort' && i + 1 < args.length) {
      effort = cleanEffort(args[++i]) ?? effort;
      continue;
    }
    if ((a === '--conversation' || a === '--resume' || a === '-r') && i + 1 < args.length) {
      const id = args[++i];
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
      continue;
    }
    if (a.startsWith('--conversation=')) {
      const id = a.slice('--conversation='.length);
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
      continue;
    }
    if (a.startsWith('--resume=')) {
      const id = a.slice('--resume='.length);
      if (!targetId && ID_RE.test(id)) targetId = id.toLowerCase();
    }
  }
  if (!headless) return null;
  return buildParsed({
    tool,
    targetId,
    cwd: normalizeMsys(cleanWinPrefix(baseCwd), winDrive),
    model,
    effort,
    label: deriveLabel(hint, pipedFile),
  });
}

function buildParsed({ tool, targetId, cwd, slice = null, model = null, effort = null, ephemeral = false, label = null }) {
  const out = { tool, targetId, cwd };
  if (slice) out.slice = slice;
  if (model) out.model = model;
  if (effort) out.effort = effort;
  if (ephemeral) out.ephemeral = true;
  if (label) out.label = label;
  return out;
}

function parseConfigKv(raw) {
  if (typeof raw !== 'string') return null;
  const eq = raw.indexOf('=');
  if (eq <= 0) return null;
  const key = raw.slice(0, eq).trim().toLowerCase();
  const value = raw.slice(eq + 1).trim().replace(/^['"]+|['"]+$/g, '');
  return key && value ? { key, value } : null;
}

function cleanModel(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^['"]+|['"]+$/g, '');
  return CLEAN_MODEL.test(v) ? v : null;
}

function cleanEffort(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^['"]+|['"]+$/g, '').toLowerCase();
  return CLEAN_EFFORT.test(v) ? v : null;
}

function cleanHint(raw) {
  if (typeof raw !== 'string') return null;
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  const stripped = flat.replace(/^(?:launch|run|start|execute|spawn)\s+(?=\S{2,})/i, '').trim();
  const chosen = stripped.length >= 4 ? stripped : flat;
  return chosen.length <= 120 ? chosen : chosen.slice(0, 120).trim();
}

function deriveLabel(hint, fileCandidate) {
  const fromHint = cleanHint(hint);
  if (fromHint) return fromHint;
  if (typeof fileCandidate !== 'string') return null;
  const base = (fileCandidate.trim().split(/[\\/]+/).pop() || '').trim();
  if (!base || base === '-' || /^(?:nul|null|dev)$/i.test(base) || base.startsWith('$')) return null;
  const stem = base
    .replace(/\.(?:md|txt|json|jsonl|prompt)$/i, '')
    .replace(/(?:[_-](?:brief|lastmsg|prompt|input|output|out))(?=[_-]|$)/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stem || stem.length < 3 || GENERIC_STEM.test(stem)) return null;
  return stem.length <= 120 ? stem : stem.slice(0, 120).trim();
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
  if (!clean || clean.startsWith('$') || /(?:^|[\\/])\$[A-Za-z_]/i.test(clean)) return base;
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

function stripHereStrings(text) {
  const noPs = text
    .replace(/@'\r?\n[\s\S]*?\r?\n[ \t]*'@/g, "'__herestring__'")
    .replace(/@"\r?\n[\s\S]*?\r?\n[ \t]*"@/g, '"__herestring__"');
  return stripBashHeredocs(noPs);
}

function stripBashHeredocs(text) {
  if (!text.includes('<<')) return text;
  const lines = text.split(/\r?\n/);
  const out = [];
  const pending = [];
  for (const line of lines) {
    if (pending.length > 0) {
      const top = pending[0];
      const check = top.stripTabs ? line.replace(/^\t+/, '') : line;
      if (check === top.delim) pending.shift();
      continue;
    }
    const found = findHeredocs(line);
    if (found.length) pending.push(...found);
    out.push(line);
  }
  return out.join('\n');
}

function findHeredocs(line) {
  const out = [];
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < line.length) i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '<' && line[i + 1] === '<') {
      if (line[i + 2] === '<') {
        i += 2;
        continue;
      }
      let j = i + 2;
      const stripTabs = line[j] === '-';
      if (stripTabs) j++;
      while (j < line.length && (line[j] === ' ' || line[j] === '\t')) j++;
      let delim = '';
      if (line[j] === "'" || line[j] === '"') {
        const q = line[j++];
        const start = j;
        while (j < line.length && line[j] !== q) j++;
        if (j < line.length) {
          delim = line.slice(start, j);
          j++;
        }
      } else {
        if (line[j] === '\\') j++;
        const start = j;
        while (j < line.length && /[A-Za-z0-9_.-]/.test(line[j])) j++;
        delim = line.slice(start, j);
      }
      if (delim) out.push({ delim, stripTabs });
      i = j - 1;
    }
  }
  return out;
}

function flattenClauses(clauses, depth = 0) {
  if (depth >= 4) return clauses;
  const out = [];
  for (const clause of clauses) {
    const trimmed = clause.text.trim();
    const inner = unwrapSubshell(trimmed);
    if (inner !== null) {
      const sub = flattenClauses(splitClauses(inner), depth + 1);
      if (sub.length > 0 && clause.pipedIn) sub[0] = { ...sub[0], pipedIn: true };
      out.push(...sub);
    } else {
      out.push(clause);
    }
  }
  return out;
}

function unwrapSubshell(text) {
  if (!text.startsWith('(') || !text.endsWith(')')) return null;
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < text.length) i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i === text.length - 1 ? text.slice(1, -1) : null;
    }
  }
  return null;
}

function parseArrayItems(inner, vars) {
  let spaced = '';
  let quote = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      spaced += ch;
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        spaced += inner[++i];
      } else if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        spaced += inner[++i];
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      spaced += ch;
      continue;
    }
    spaced += ch === ',' ? ' ' : ch;
  }
  return tokenize(spaced).map((tok) => expandToken(tok, vars));
}

function splitClauses(text) {
  const out = [];
  let cur = '';
  let quote = '';
  let parenDepth = 0;
  let pipedIn = false;
  const push = (nextPiped) => {
    if (cur.trim()) out.push({ text: cur, pipedIn });
    cur = '';
    pipedIn = nextPiped;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (quote === '"' && ch === '\\' && i + 1 < text.length) {
        cur += text[++i];
      } else if (quote === "'" && ch === "'" && text[i + 1] === "'") {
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
    if (ch === '(') {
      parenDepth++;
      cur += ch;
      continue;
    }
    if (ch === ')' && parenDepth > 0) {
      parenDepth--;
      cur += ch;
      continue;
    }
    if (parenDepth === 0) {
      if (ch === ';' || ch === '\n' || ch === '\r') {
        push(false);
        continue;
      }
      if ((ch === '&' || ch === '|') && text[i + 1] === ch) {
        push(false);
        i++;
        continue;
      }
      if (ch === '|') {
        push(true);
        continue;
      }
    }
    cur += ch;
  }
  push(false);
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
      } else if (quote === "'" && ch === "'" && stmt[i + 1] === "'") {
        cur += "'";
        i++;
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

function consumeAssign(tokens, idx, vars) {
  const tok = tokens[idx];
  const single = matchAssign(tok, vars);
  if (single) {
    if (single[1] === '' && tok.endsWith('=') && idx + 1 < tokens.length) {
      if (tok.startsWith('$') && tokens.length > idx + 2) {
        const joined = tryJoinPath(tokens.slice(idx + 1), vars);
        if (joined !== null) return { name: single[0], value: joined, next: tokens.length };
        return { name: null, value: null, next: idx + 1 };
      }
      return { name: single[0], value: expandToken(tokens[idx + 1], vars), next: idx + 2 };
    }
    if (tok.startsWith('$') && single[1].toLowerCase() === 'join-path' && tokens.length > idx + 2) {
      const joined = tryJoinPath([single[1], ...tokens.slice(idx + 1)], vars);
      if (joined !== null) return { name: single[0], value: joined, next: tokens.length };
      return { name: null, value: null, next: tokens.length };
    }
    return { name: single[0], value: single[1], next: idx + 1 };
  }
  const nm = ASSIGN_NAME.exec(tok);
  if (nm && tokens[idx + 1] === '=' && idx + 2 < tokens.length) {
    if (tok.startsWith('$') && tokens.length > idx + 3) {
      const joined = tryJoinPath(tokens.slice(idx + 2), vars);
      if (joined !== null) return { name: nm[1], value: joined, next: tokens.length };
      return { name: null, value: null, next: idx + 2 };
    }
    return { name: nm[1], value: expandToken(tokens[idx + 2], vars), next: idx + 3 };
  }
  return null;
}

function tryJoinPath(args, vars) {
  if (!args.length || args[0].toLowerCase() !== 'join-path') return null;
  const parts = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    const low = a.toLowerCase();
    if (low === '-path' || low === '-childpath' || low === '-additionalchildpath') continue;
    if (a.startsWith('-')) continue;
    parts.push(expandToken(a, vars));
  }
  if (parts.length < 2) return null;
  const sep = parts[0].includes('\\') ? '\\' : '/';
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep);
}

function matchAssign(token, vars) {
  const m = /^(?:\$(?:env:)?)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/i.exec(token);
  if (!m) return null;
  return [m[1], expandToken(m[2], vars)];
}

function expandToken(token, vars) {
  return token.replace(/\$(?:env:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/gi, (full, envKey, braced, bare) => {
    const key = envKey || braced || bare;
    if (vars.has(key)) return vars.get(key);
    for (const [k, v] of vars) if (k.toLowerCase() === key.toLowerCase()) return v;
    return full;
  });
}

function commandBase(tok) {
  const base = tok.split(/[\\/]+/).pop() || '';
  return base.replace(/\.(exe|cmd|bat|ps1)$/i, '').toLowerCase();
}
