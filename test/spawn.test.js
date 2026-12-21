import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addShellSpawn,
  closeShellSpawn,
  closeShellSpawnByTask,
  deferShellSpawn,
  parseShellSpawn,
  parseShellSpawns,
  publicShellSpawns,
  redeferShellSpawn,
} from '../src/spawn.js';

const CODEX_ID = '0199a000-0000-7000-8000-0000000000c1';
const CLAUDE_ID = '11111111-1111-4111-8111-111111111111';

test('parseShellSpawn handles cd, -C, --cd=, variables, and Windows paths', () => {
  assert.deepEqual(
    parseShellSpawn('cd /home/ada/_worktrees/feed && codex exec -m gpt-6.2-astra --json -', '/home/ada/other'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/_worktrees/feed', model: 'gpt-6.2-astra' },
  );
  assert.deepEqual(
    parseShellSpawn('codex exec -C /home/ada/_worktrees/oauth -s workspace-write -', '/home/ada/root'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/_worktrees/oauth' },
  );
  assert.deepEqual(
    parseShellSpawn(`codex exec --cd=sub/wt resume ${CODEX_ID.toUpperCase()}`, '/home/ada/repo'),
    { tool: 'codex', targetId: CODEX_ID, cwd: '/home/ada/repo/sub/wt' },
  );
  assert.deepEqual(
    parseShellSpawn('WT="/home/ada/wt"; cd "$WT" && codex exec -', '/home/ada'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/wt' },
  );
  assert.deepEqual(
    parseShellSpawn('Set-Location "C:\\Users\\ada\\_worktrees\\app"; codex.exe exec --json -', 'C:\\Users\\ada'),
    { tool: 'codex', targetId: null, cwd: 'C:\\Users\\ada\\_worktrees\\app' },
  );
});

test('parseShellSpawn handles claude -p workers and ignores non-worker commands', () => {
  assert.deepEqual(
    parseShellSpawn(`claude -p --resume=${CLAUDE_ID} "finish"`, '/home/ada/app'),
    { tool: 'claude', targetId: CLAUDE_ID, cwd: '/home/ada/app' },
  );
  assert.deepEqual(
    parseShellSpawn(`claude --print --session-id ${CLAUDE_ID} "start"`, '/home/ada/app'),
    { tool: 'claude', targetId: CLAUDE_ID, cwd: '/home/ada/app' },
  );
  assert.equal(parseShellSpawn('codex --version', '/home/ada'), null);
  assert.equal(parseShellSpawn('claude auth status', '/home/ada'), null);
  assert.equal(parseShellSpawn('agy models', '/home/ada'), null);
  assert.equal(parseShellSpawn('grok --version', '/home/ada'), null);
  assert.equal(parseShellSpawn('npm test', '/home/ada'), null);
});

test('addShellSpawn, closeShellSpawn, and publicShellSpawns track start/end times and strip callId', () => {
  const list = [];
  addShellSpawn(list, 'c1', 'codex exec -', '/home/ada/app', 1000);
  addShellSpawn(list, 'c2', 'echo not a worker', '/home/ada/app', 1100);
  closeShellSpawn(list, 'c1', 2500);
  assert.deepEqual(publicShellSpawns(list), [
    { tool: 'codex', targetId: null, cwd: '/home/ada/app', at: 1000, endAt: 2500 },
  ]);
});

test('parseShellSpawn detects runcodex*.sh wrapper scripts and MSYS drive paths on Windows cwds', () => {
  assert.deepEqual(
    parseShellSpawn(
      'bash C:/Users/ada/_worktrees/claude/rel/runcodex.sh agent-install-s3 gpt-6.2-astra agent-install-s3-brief-2.md < /dev/null',
      'C:\\Users\\ada\\_worktrees\\claude\\rel',
    ),
    { tool: 'codex', targetId: null, cwd: 'C:\\Users\\ada\\_worktrees\\claude\\rel', slice: 'agent-install-s3', model: 'gpt-6.2-astra' },
  );
  assert.deepEqual(
    parseShellSpawn('./release/runcodex-review.sh billing-s2', '/home/ada/repo'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/repo', slice: 'billing-s2' },
  );
  assert.deepEqual(
    parseShellSpawn('cd /c/Users/ada/_worktrees/codex/s4 && codex exec -m gpt-6.2-astra --json -', 'C:\\Users\\ada\\repo'),
    { tool: 'codex', targetId: null, cwd: 'C:/Users/ada/_worktrees/codex/s4', model: 'gpt-6.2-astra' },
  );

  const list = [];
  addShellSpawn(list, 'r1', 'bash ./runcodex.sh slice-one', '/home/ada/rel', 5000);
  closeShellSpawn(list, 'r1', 9000);
  assert.deepEqual(publicShellSpawns(list), [
    { tool: 'codex', targetId: null, cwd: '/home/ada/rel', slice: 'slice-one', at: 5000, endAt: 9000 },
  ]);
});

test('parseShellSpawn handles PowerShell variable assignments with spaces, pipelines, & call operator, --ephemeral, models, efforts, and hints', () => {
  const psCmd = [
    'git status --short',
    "$codexExe = 'C:\\Users\\ada\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe'",
    "$briefPath = 'C:\\Users\\ada\\.gemini\\antigravity\\brain\\11111111-2222-4333-8444-555555555555\\scratch\\astra_6_3_review_brief_r5.md'",
    "$lastMsgPath = 'C:\\Users\\ada\\.gemini\\antigravity\\brain\\11111111-2222-4333-8444-555555555555\\scratch\\astra_6_3_review_r5_lastmsg.txt'",
    'Get-Content -Raw $briefPath | & $codexExe exec -m gpt-6.3-astra -c \'model_reasoning_effort="max"\' -c \'approval_policy="never"\' --ephemeral -o $lastMsgPath -',
  ].join('\n');

  assert.deepEqual(
    parseShellSpawn(psCmd, 'C:\\Users\\ada\\projects\\kalshi_btc_better', {
      hint: 'Launch Astra 6.3 max-effort Round 5 review',
    }),
    {
      tool: 'codex',
      targetId: null,
      cwd: 'C:\\Users\\ada\\projects\\kalshi_btc_better',
      model: 'gpt-6.3-astra',
      effort: 'max',
      ephemeral: true,
      label: 'Astra 6.3 max-effort Round 5 review',
    },
  );

  // Without a hint, derives a clean label from the brief file name
  assert.deepEqual(
    parseShellSpawn(psCmd, 'C:\\Users\\ada\\projects\\kalshi_btc_better'),
    {
      tool: 'codex',
      targetId: null,
      cwd: 'C:\\Users\\ada\\projects\\kalshi_btc_better',
      model: 'gpt-6.3-astra',
      effort: 'max',
      ephemeral: true,
      label: 'astra 6 3 review r5',
    },
  );

  // Claude headless with env prefix, --model, --effort, --no-session-persistence
  assert.deepEqual(
    parseShellSpawn(
      'env CLAUDE_CONFIG_DIR=/home/ada/.claude-api claude -p --model claude-fable-5-2 --effort high --no-session-persistence "Review auth"',
      '/home/ada/milepost',
    ),
    {
      tool: 'claude',
      targetId: null,
      cwd: '/home/ada/milepost',
      model: 'claude-fable-5-2',
      effort: 'high',
      ephemeral: true,
    },
  );

  // codex review subcommand
  assert.deepEqual(
    parseShellSpawn('codex review --uncommitted -m gpt-6.3-astra', '/home/ada/app'),
    {
      tool: 'codex',
      targetId: null,
      cwd: '/home/ada/app',
      model: 'gpt-6.3-astra',
    },
  );
});

test('deferShellSpawn keeps a background task open until closeShellSpawnByTask completes', () => {
  const list = [];
  addShellSpawn(list, 'call_bg', 'codex exec -m gpt-6.3-astra --ephemeral -', '/home/ada/app', 1000, {
    hint: 'Astra background review',
  });
  deferShellSpawn(list, 'call_bg', 'task-4288');
  // Immediate tool_result close for call_bg must NOT close a deferred background task
  closeShellSpawn(list, 'call_bg', 1100);
  assert.equal(publicShellSpawns(list)[0].endAt, null);

  // When the background task actually finishes with an error exit code, closeShellSpawnByTask closes it
  closeShellSpawnByTask(list, 'task-4288', 9500, { error: true });
  assert.deepEqual(publicShellSpawns(list), [
    {
      tool: 'codex',
      targetId: null,
      cwd: '/home/ada/app',
      model: 'gpt-6.3-astra',
      ephemeral: true,
      label: 'Astra background review',
      error: true,
      at: 1000,
      endAt: 9500,
    },
  ]);
});

test('parseShellSpawn handles PowerShell here-strings, array splatting (@opts), Join-Path, and skips /model probes', () => {
  // Standalone /model slash-command probe is NOT a worker session
  assert.equal(
    parseShellSpawn(
      "claude --print --no-session-persistence --model claude-opus-5-5 --effort max --tools Read,Edit '/model'",
      'C:\\Users\\ada\\app',
    ),
    null,
  );

  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "$outer = 'C:\\Users\\ada\\Projects\\widget-suite'",
    "$panel = 'C:\\Users\\ada\\_worktrees\\widget-panel'",
    "$here = Join-Path $outer 'run-01'",
    'Set-Location -LiteralPath $panel',
    "$assignment = @'",
    "You are the sole implementation author for Ada's assignment; keep pipes | and quotes intact.",
    "'@",
    "$claudeOptions = @('--print','--no-session-persistence','--safe-mode','--model','claude-opus-5-5','--effort','max','--tools','Read,Glob,Grep,Edit,Write','--permission-mode','acceptEdits')",
    "$probe = claude @claudeOptions '/model' | ForEach-Object { $_ }",
    '$assignment | claude @claudeOptions 2>$null | ForEach-Object { $_ }',
  ].join('\n');

  assert.deepEqual(
    parseShellSpawn(psScript, 'C:\\Users\\ada\\Projects\\widget-suite', { hint: 'opus-native-c' }),
    {
      tool: 'claude',
      targetId: null,
      cwd: 'C:\\Users\\ada\\_worktrees\\widget-panel',
      model: 'claude-opus-5-5',
      effort: 'max',
      ephemeral: true,
      label: 'opus-native-c',
    },
  );

  // redeferShellSpawn transfers a yielded cell task id to the underlying PTY session id
  const list = [];
  addShellSpawn(list, 'c_cell', psScript, 'C:\\Users\\ada\\Projects\\widget-suite', 2000, { hint: 'opus-native-c' });
  deferShellSpawn(list, 'c_cell', 'cell:g15:109');
  assert.equal(redeferShellSpawn(list, 'cell:g15:109', 'pty:58456'), true);
  closeShellSpawnByTask(list, 'cell:g15:109', 3000);
  assert.equal(publicShellSpawns(list)[0].endAt, null, 'old cell id no longer closes it');
  closeShellSpawnByTask(list, 'pty:58456', 8000);
  assert.equal(publicShellSpawns(list)[0].endAt, 8000);

  // Unexpanded environment variable in Set-Location keeps the parent defaultCwd
  assert.deepEqual(
    parseShellSpawn(
      'Set-Location -LiteralPath "$env:LOCALAPPDATA\\ScratchRun\\browser-c"; claude -p --model claude-opus-5-5 "Fix tests"',
      'C:\\Users\\ada\\Projects\\widget-suite',
    ),
    {
      tool: 'claude',
      targetId: null,
      cwd: 'C:\\Users\\ada\\Projects\\widget-suite',
      model: 'claude-opus-5-5',
    },
  );
});

test('parseShellSpawn strips Bash heredocs, ignores remote ssh heredocs, and unwraps subshells', () => {
  const withBrief = [
    'WT=/home/ada/_worktrees/claude/auth-fix',
    'cat <<\'EOF\' > "$WT/auth-brief.md"',
    "Don't touch the schema (keep unmatched quotes & parens safe.",
    'EOF',
    'codex exec -C "$WT" -m gpt-6.3-astra - < "$WT/auth-brief.md"',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(withBrief, '/home/ada/projects/app'), {
    tool: 'codex',
    targetId: null,
    cwd: '/home/ada/_worktrees/claude/auth-fix',
    model: 'gpt-6.3-astra',
    label: 'auth',
  });

  const inlineHeredoc = [
    'codex exec -C /home/ada/_worktrees/claude/auth-fix -m gpt-6.3-astra - <<-\'PROMPT\'',
    "\tDon't skip tests.",
    '\tPROMPT',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(inlineHeredoc, '/home/ada/projects/app'), {
    tool: 'codex',
    targetId: null,
    cwd: '/home/ada/_worktrees/claude/auth-fix',
    model: 'gpt-6.3-astra',
  });

  const remoteSsh = [
    'ssh ada@example.test <<\'EOF\'',
    'codex exec -m gpt-6.3-astra -',
    'EOF',
  ].join('\n');
  assert.equal(parseShellSpawn(remoteSsh, '/home/ada/projects/app'), null);

  assert.deepEqual(
    parseShellSpawn('(cd /home/ada/_worktrees/claude/auth-fix && codex exec -m gpt-6.3-astra -)', '/home/ada/projects/app'),
    {
      tool: 'codex',
      targetId: null,
      cwd: '/home/ada/_worktrees/claude/auth-fix',
      model: 'gpt-6.3-astra',
    },
  );
});

test('parseShellSpawn detects PowerShell ProcessStartInfo and Start-Process CLI launches', () => {
  const psiScript = [
    "$base = Join-Path $env:LOCALAPPDATA 'ScratchRun'",
    '$fb = "$base\\fable-run"',
    '$psi = New-Object Diagnostics.ProcessStartInfo',
    '$psi.FileName = (Get-Command claude.exe).Source',
    '$psi.WorkingDirectory = $fb',
    '$psi.UseShellExecute = $false',
    "$psi.Arguments = '--print --model claude-fable-5-2 --effort high --output-format stream-json --no-session-persistence --tools \"\"'",
    '$proc = [Diagnostics.Process]::Start($psi)',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(psiScript, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    ephemeral: true,
  });

  const psiResolvedDir = [
    '$wt = "C:\\Users\\ada\\_worktrees\\widget-fix"',
    '$psi = New-Object System.Diagnostics.ProcessStartInfo',
    "$psi.FileName = 'codex.exe'",
    "$psi.Arguments = 'exec -m gpt-6.3-astra --ephemeral -'",
    '$psi.WorkingDirectory = $wt',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(psiResolvedDir, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'codex',
    targetId: null,
    cwd: 'C:\\Users\\ada\\_worktrees\\widget-fix',
    model: 'gpt-6.3-astra',
    ephemeral: true,
  });

  const startProc = 'Start-Process -FilePath (Get-Command claude.exe).Source -WorkingDirectory "C:\\Users\\ada\\_worktrees\\widget-fix" -ArgumentList \'--print --model claude-fable-5-2 --effort max --no-session-persistence\' -NoNewWindow -PassThru';
  assert.deepEqual(parseShellSpawn(startProc, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\_worktrees\\widget-fix',
    model: 'claude-fable-5-2',
    effort: 'max',
    ephemeral: true,
  });
});

test('parseShellSpawn recognizes CLI wrapper scripts with AI model or tool flags', () => {
  const claudeWrapper = [
    "$dir = Join-Path (Get-Location).ProviderPath 'reports\\auth-review'",
    "$prompt = Join-Path $dir 'auth-review-prompt.md'",
    "$cli = Join-Path $env:LOCALAPPDATA 'cli-tools\\bin'",
    'Get-Content -Encoding utf8 -Raw -LiteralPath $prompt | & "$cli\\run-claude.cmd" -p --model claude-fable-5-2 --effort high --tools= --allowedTools= --disallowedTools \'mcp__*\' --permission-mode dontAsk --max-turns 1 --max-budget-usd 6.00 --no-session-persistence --output-format stream-json 2>&1 | ForEach-Object { $_ }',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(claudeWrapper, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    ephemeral: true,
    label: 'auth review',
  });

  const codexWrapper = '& "$cli\\run-codex.cmd" exec -C "C:\\Users\\ada\\_worktrees\\widget-fix" --model gpt-6.3-astra --ephemeral -';
  assert.deepEqual(parseShellSpawn(codexWrapper, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'codex',
    targetId: null,
    cwd: 'C:\\Users\\ada\\_worktrees\\widget-fix',
    model: 'gpt-6.3-astra',
    ephemeral: true,
  });

  const grokWrapper = './ask-grok.sh -p --model grok-4';
  assert.deepEqual(parseShellSpawn(grokWrapper, '/home/ada/projects/widget'), {
    tool: 'grok',
    targetId: null,
    cwd: '/home/ada/projects/widget',
    model: 'grok-4',
  });

  // Standard search/utility commands and wrappers without recognizable AI flags must not match.
  assert.equal(parseShellSpawn('rg -p --model claude-fable-5-2 src/', '/home/ada/projects/widget'), null);
  assert.equal(parseShellSpawn('echo -p --model claude-fable-5-2', '/home/ada/projects/widget'), null);
  assert.equal(parseShellSpawn('./my-tool.sh -p --model custom-local', '/home/ada/projects/widget'), null);
});

test('parseShellSpawn handles ccrun, PowerShell &(Join-Path ...) expressions, $var=Get-Content, and help probes', () => {
  const directCcrun = 'Get-Content .\\billing-brief.md -Raw | ccrun -p --model claude-fable-5-2 --effort high --allowedTools "WebSearch,WebFetch,Read" --max-turns 60 --output-format json | Out-File -Encoding utf8 .\\output.json';
  assert.deepEqual(parseShellSpawn(directCcrun, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    label: 'billing',
  });

  // Bare ccrun -p without --model or --allowedTools still counts as Claude.
  assert.deepEqual(parseShellSpawn('Get-Content .\\task.md -Raw | ccrun -p --max-turns 12', 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
  });

  // PowerShell & (Join-Path ...) and & (Get-Command ...).Source call expressions.
  const joinPathCall = [
    "$bin = Join-Path $env:LOCALAPPDATA 'claude-toggle\\bin'",
    "$packet = Join-Path $workspace 'reviews\\release-audit.md'",
    'Get-Content -LiteralPath $packet -Encoding utf8 -Raw | & (Join-Path $bin \'ccrun.cmd\') -p --model claude-fable-5-2 --effort max --bare --allowedTools Read --tools= --permission-mode dontAsk --strict-mcp-config --no-session-persistence --max-turns 2 --max-budget-usd 15 --output-format stream-json --verbose | ForEach-Object { $_ }',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(joinPathCall, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'max',
    ephemeral: true,
    label: 'release audit',
  });

  const getCmdCall = '& (Get-Command ccrun).Source -p --model claude-fable-5-2 --effort high';
  assert.deepEqual(parseShellSpawn(getCmdCall, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
  });

  // Assignment directly before Get-Content without spaces keeps the piped file hint.
  const assignPipe = [
    '$prompt = "C:\\Users\\ada\\Projects\\widget\\security-check.md"',
    '$raw=Get-Content -LiteralPath $prompt -Raw -Encoding UTF8 | & "$bin\\ccrun.cmd" -p --model claude-fable-5-2 --effort high --no-session-persistence',
  ].join('\n');
  assert.deepEqual(parseShellSpawn(assignPipe, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'claude',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'claude-fable-5-2',
    effort: 'high',
    ephemeral: true,
    label: 'security check',
  });

  // Help and version probes must never be mistaken for live spawns.
  assert.equal(parseShellSpawn('& (Join-Path $bin \'ccrun.cmd\') -p --help', 'C:\\Users\\ada\\Projects\\widget'), null);
  assert.equal(parseShellSpawn('claude -p --version', '/home/ada/projects/widget'), null);
  assert.equal(parseShellSpawn('codex exec --help', '/home/ada/projects/widget'), null);
});

test('parseShellSpawn handles agy stream-json headless runs, --effort, --conversation, and multi-spawn scripts', () => {
  const agyStream = '$event | agy --model gemini-4-carbon-high --effort high --disable-slash-commands --sandbox --print-timeout 18m --input-format stream-json --output-format stream-json | ForEach-Object { $_ }';
  assert.deepEqual(parseShellSpawn(agyStream, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'antigravity',
    targetId: null,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'gemini-4-carbon-high',
    effort: 'high',
  });

  const CONV = '0199a000-0000-7000-8000-000000000099';
  const agyResume = `$events | agy --conversation ${CONV} --model gemini-4-carbon-high --effort high --input-format stream-json --output-format stream-json`;
  assert.deepEqual(parseShellSpawn(agyResume, 'C:\\Users\\ada\\Projects\\widget'), {
    tool: 'antigravity',
    targetId: CONV,
    cwd: 'C:\\Users\\ada\\Projects\\widget',
    model: 'gemini-4-carbon-high',
    effort: 'high',
  });

  const twoSpawns = [
    'Get-Content .\\a.md -Raw | ccrun -p --model claude-fable-5-2 --effort max',
    '$event | agy --model gemini-4-carbon-high --effort high --input-format stream-json --output-format stream-json',
  ].join('\n');
  const all = parseShellSpawns(twoSpawns, 'C:\\Users\\ada\\Projects\\widget');
  assert.equal(all.length, 2);
  assert.equal(all[0].tool, 'claude');
  assert.equal(all[1].tool, 'antigravity');
});
