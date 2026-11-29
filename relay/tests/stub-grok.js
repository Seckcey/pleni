// Stub standing in for Grok CLI (grok) in bin\bridge-relay-check.ps1. Costs $0: no network, no model, no login.
// bin\spawn-worker.ps1 runs it as: node stub-grok.js <the exact grok arguments>  (grok_exe <path>.js in
// bin\relay-settings.json).
// Behaviour per invocation comes from <RELAY_STUB_DIR>\grok-mode.txt:
//   ok             print NDJSON events: init (a new session id), assistant message, and a success result with usage (exit 0)
//   write          like ok, but first change a file in cwd, the way a real worker does
//   sleep:<s>      like ok, but the run takes <s> seconds after init
//   exit:1         print an ERROR result and a message on stderr (exit 1)
//   result-error   init, then an ERROR result, exit 0
// It records each call in <RELAY_STUB_DIR>\grok-calls.jsonl: the arguments, cwd, and whether XAI_API_KEY or
// GROK_API_KEY is set (boolean only, never the value).
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);
const stubDir = process.env.RELAY_STUB_DIR || '';
let mode = 'ok';
try { mode = fs.readFileSync(path.join(stubDir, 'grok-mode.txt'), 'utf8').trim() || 'ok'; } catch (e) { /* default */ }

function opt(name) {
  const i = argv.indexOf(name);
  return (i >= 0 && i + 1 < argv.length) ? argv[i + 1] : null;
}

function log(rec) {
  if (stubDir) fs.appendFileSync(path.join(stubDir, 'grok-calls.jsonl'), JSON.stringify(rec) + '\n');
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function event(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

let input = '';
try { input = fs.readFileSync(0, 'utf8'); } catch (e) { /* no stdin */ }

const sessionId = randomUUID();
const running = stubDir ? path.join(stubDir, 'grok-running-' + process.pid) : null;
const start = Date.now();

log({
  phase: 'start',
  t: start,
  pid: process.pid,
  mode,
  args: argv,
  stdin: input,
  cwd: process.cwd(),
  cwd_flag: opt('--cwd'),
  prompt: opt('-p'),
  model: opt('-m'),
  effort: opt('--reasoning-effort'),
  permission_mode: opt('--permission-mode'),
  output_format: opt('--output-format'),
  disable_web_search: argv.includes('--disable-web-search'),
  session_id: sessionId,
  xai_key_present: !!(process.env.XAI_API_KEY || process.env.GROK_API_KEY),
  other_keys_present: !!(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.GEMINI_API_KEY)
});
if (running) fs.writeFileSync(running, String(start));

function finish(code, outcome, stderrText) {
  if (stderrText) process.stderr.write(stderrText + '\n');
  log({ phase: 'end', t: Date.now(), pid: process.pid, outcome, code });
  if (running) {
    try { fs.unlinkSync(running); } catch (e) { /* ignore */ }
  }
  process.exitCode = code;
}

if (mode === 'exit:1') {
  const why = 'simulated Grok CLI failure';
  event({ type: 'result', status: 'ERROR', error: { message: why }, session_id: sessionId });
  finish(1, 'exit-1', 'Error: ' + why);
} else {
  event({ type: 'init', session_id: sessionId, model: opt('-m') || 'grok-stub' });
  const sm = /^sleep:(\d+)$/.exec(mode);
  if (sm) sleep(Number(sm[1]) * 1000);
  if (mode === 'result-error') {
    event({ type: 'result', status: 'ERROR', error: { message: 'simulated Grok result error' }, session_id: sessionId });
    finish(0, 'result-error', 'warning: the Grok turn ended with an error');
  } else {
    if (mode === 'write') {
      fs.writeFileSync(path.join(process.cwd(), 'grok-stub-change.txt'), 'changed by the stub Grok worker\n');
    }
    const usage = { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 800, total_tokens: 1500 };
    event({ type: 'message', role: 'assistant', content: 'stub Grok worker run done' });
    event({ type: 'result', status: 'success', session_id: sessionId, usage });
    finish(0, mode === 'write' ? 'write' : 'ok', null);
  }
}
