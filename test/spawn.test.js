import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addShellSpawn, closeShellSpawn, parseShellSpawn, publicShellSpawns } from '../src/spawn.js';

const CODEX_ID = '0199a000-0000-7000-8000-0000000000c1';
const CLAUDE_ID = '11111111-1111-4111-8111-111111111111';

test('parseShellSpawn handles cd, -C, --cd=, variables, and Windows paths', () => {
  assert.deepEqual(
    parseShellSpawn('cd /home/ada/_worktrees/feed && codex exec -m gpt-6.2-astra --json -', '/home/ada/other'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/_worktrees/feed' },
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
    { tool: 'codex', targetId: null, cwd: 'C:\\Users\\ada\\_worktrees\\claude\\rel', slice: 'agent-install-s3' },
  );
  assert.deepEqual(
    parseShellSpawn('./release/runcodex-review.sh billing-s2', '/home/ada/repo'),
    { tool: 'codex', targetId: null, cwd: '/home/ada/repo', slice: 'billing-s2' },
  );
  assert.deepEqual(
    parseShellSpawn('cd /c/Users/ada/_worktrees/codex/s4 && codex exec -m gpt-6.2-astra --json -', 'C:\\Users\\ada\\repo'),
    { tool: 'codex', targetId: null, cwd: 'C:/Users/ada/_worktrees/codex/s4' },
  );

  const list = [];
  addShellSpawn(list, 'r1', 'bash ./runcodex.sh slice-one', '/home/ada/rel', 5000);
  closeShellSpawn(list, 'r1', 9000);
  assert.deepEqual(publicShellSpawns(list), [
    { tool: 'codex', targetId: null, cwd: '/home/ada/rel', slice: 'slice-one', at: 5000, endAt: 9000 },
  ]);
});
