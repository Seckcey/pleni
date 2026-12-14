import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addShellSpawn,
  closeShellSpawn,
  closeShellSpawnByTask,
  deferShellSpawn,
  parseShellSpawn,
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
