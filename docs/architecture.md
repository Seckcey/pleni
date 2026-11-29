# Pleni architecture

Pleni ("Plenipo Browser") is a small local web app. It reads the session files that Claude Code,
Codex, Grok, Kimi Code, Gemini CLI and Antigravity CLI already write on your computer, works out who is working on what, and shows it live in your
browser as an organization map with the hand-offs between agents drawn as moving lines.

Version 0.1 mostly **watches**. It never stops or changes a session, and it never writes into
Claude Code's, Codex's or a mailbox's folders, except for opt-in actions: with **Change models**
turned on (off by default), the Models page changes the model and effort values in Codex's and
Claude Code's settings after the person chooses Save (see `src/models.js` below). What it may start is a window the person asks for:
with **Open in PowerShell** turned on (off by default, Windows only), a button opens a PowerShell
window that runs `claude --resume` or `codex resume` for one Claude Code session or Codex thread,
and the person types there (see `src/open.js` below). With **Roll over** turned on (also off by
default), two buttons open such windows with one fixed message each, which the page shows first:
a request to the old session to write a handoff note, and the first message of a new session with
the same name (see `src/rollover.js` below). With **New agent** turned on (also off by default), a
button opens a window that starts a new named session in the folder of a session on the map, and
the person types its first message there (see `src/newagent.js` below). With **Bring a cloud
session here** turned on, a button opens a window in a Claude Code session's folder that runs
`claude --teleport`, where the person picks a claude.ai cloud session to go on with on this
computer. With **Live GitHub status** turned on (also off by default), Pleni runs the GitHub CLI
(`gh`) to read the pull requests of the repositories its sessions work in, and with **Merge** on as
well, it merges one after the person confirms (see `src/github.js` below). With
**Show my Codex cloud tasks** turned on (also off by default), Pleni runs the Codex program
(`codex cloud list --json --limit 20`) to list the person's Codex cloud tasks on the Cloud page
(see `src/cloud.js` below). With **Send messages** turned on
(also off by default, Windows only), the person types a message to an idle Claude Code session or
Codex thread in its side panel, and Pleni sends it as one hidden turn of that session, with the
message on the program's standard input (see `src/send.js` below). With **Answer questions**
connected (Connect adds Pleni's hooks to Claude Code's `settings.json`, after a copy), a Claude Code
session the person switched on, or a turn Pleni sent, asks Pleni first: its question, plan or "may
I run this?" waits on the page until the person answers it there or in the session's own window
(see `src/answers.js` below). With **Dispatch Task** turned on (off by default), the Tasks page
lets the person fill in a task form and writes only `tasks/<TASK-ID>/assignment.md` atomically in
the chosen HQ or project mailbox (see `src/dispatch.js` below).

## Ground rules

- **Zero runtime dependencies.** Node.js 22.12 or newer, ES modules, `node:` built-ins only. No
  build step: the files in `public/` are served as they are.
- **Local by default.** The server binds `127.0.0.1`. Other devices can reach it only through a
  reverse proxy you configure (for example `tailscale serve`), for the host names and Tailscale
  logins you list in settings, or, when the person turns on Wi-Fi access and a password is set,
  on the home-network addresses of this computer that the person chose (see Wi-Fi access). All
  mutating UI buttons and API endpoints work from any properly authenticated `controlSession`
  (`localhost` with key/device cookie, verified Tailscale request, or private LAN/Wi-Fi with a
  password-authenticated session). Unauthenticated requests are blocked (`401`/`403`), buttons are
  hidden when not signed in, `POST /api/hook` stays strictly localhost-only (`isLocalRequest`), and
  spoofed `x-forwarded-for` or `tailscale-user-login` headers on `Host: localhost` are rejected.
- **Only the person who started it.** Every account on the computer can reach `127.0.0.1`, so the
  API also needs Pleni's key, kept in its settings folder and printed in its address, or the pass a
  device got by signing in with Pleni's password (see Signing in and Server).
- **Read-only.** Pleni reads; it does not write anywhere on this computer except its own settings
  file, and, with the opt-in Models page, the model and effort values in Codex's `config.toml` and
  Claude Code's `settings.json`, and the worker type files in their `agents` folders (see Models),
  with the opt-in Connect of Answer questions and Plan limits, Pleni's own two hooks or status line
  in Claude Code's `settings.json` (see Answer questions and Plan limits), and with the opt-in
  Dispatch Task, only `tasks/<TASK-ID>/assignment.md` in the chosen HQ or project mailbox (see
  Dispatch Task). It starts no program except the opt-in Open in PowerShell, Roll over, New agent
  and Bring a cloud session here windows, only when the person clicks for one, the GitHub CLI
  (`gh`) for the opt-in Live GitHub status, the Codex CLI (`codex cloud list`, never `diff`,
  `apply` or `exec`) for the opt-in Codex cloud tasks, and, with the opt-in Send messages, one
  hidden `claude -p` or `codex exec` turn per message the person sends. The only messages it sends
  are Roll over's two fixed ones and the ones the person types for Send, and the only change it
  makes elsewhere is a merge on GitHub that the person confirms.
- **Private by default.** Nothing leaves the computer, except what the opt-in Live GitHub status
  asks GitHub through `gh`, what the opt-in Codex cloud tasks ask OpenAI through `codex` (with the
  person's own Codex login, which Pleni never reads), and the page itself for your own signed-in devices (through Tailscale,
  or over your Wi-Fi with Wi-Fi access). No telemetry, and no network calls of Pleni's own. The page shows short
  snippets of session text only when `content` is `"snippets"` (the default); `"none"` shows only
  tool names and states.
- **Robust to big, live files.** Session files can be gigabytes and are appended while we read them.
  Pleni reads from the end, splits only on `\n` bytes, never parses a line that has no newline yet,
  and treats every field as optional.
- **Stable layout.** Tiles never re-order because of activity. Order is by name, then key.

## Layout

```
bin/pleni.js            command line: node bin/pleni.js [--port N] [--demo] [--open] [--config FILE] [--new-key] [--url]
src/config.js           settings: defaults, validation, load/save, folder discovery
src/jsonl.js            safe incremental JSONL reading (tail, head scan, BOM)
src/sources/claude.js   Claude Code sessions and sub-agents
src/sources/codex.js    Codex threads and sub-agents
src/sources/grok.js     Grok sessions
src/sources/kimi.js     Kimi Code sessions and sub-agents
src/sources/gemini.js   Gemini CLI sessions and sub-agents
src/sources/antigravity.js  Antigravity CLI sessions and sub-agents
src/sources/mailbox.js  optional coordination mailbox (task folders of Markdown files), or an HQ and its project mailboxes
src/model.js            builds the snapshot the page draws (nodes, edges, events)
src/repos.js            the GitHub repository of a session's folder, from its git settings (remote address only)
src/store.js            owns the sources, polls them, caches the snapshot
src/open.js             Open in PowerShell: a Claude Code session or Codex thread in a new window (opt-in, Windows)
src/rollover.js         Roll over: a handoff note from a long session, then a new one with its name (opt-in, Windows)
src/newagent.js         New agent: a new named session in the folder of one on the map (opt-in, Windows)
src/send.js             Send: one message to an idle session, as a hidden turn of it (opt-in, Windows)
src/answers.js          Answer questions: Claude Code's hooks ask Pleni first; Connect and Disconnect (opt-in)
src/dispatch.js         Dispatch Task: write tasks/<TASK-ID>/assignment.md in a chosen HQ or project mailbox (opt-in)
src/github.js           Live GitHub status and Merge, through the GitHub CLI, gh (opt-in)
src/cloud.js            Codex cloud tasks for the Cloud page, through the Codex CLI, codex (opt-in)
src/models.js           the Models page: Codex's and Claude Code's models and effort, read always, changed on request (opt-in)
src/toml.js             a small TOML reader and one-line editor for src/models.js
src/usage.js            Usage: tokens used in the last 7 days per tool, and Codex's plan limits, read from session files (read-only)
src/statusline.js       Plan limits for Claude Code: Connect and Disconnect add and remove Pleni's status line (opt-in)
src/statusline-script.mjs  the status line script that Connect copies into Pleni's folder as pleni-statusline.mjs
src/frontmatter.js      a small reader and line editor for the settings block of a Claude Code agent file
src/demo.js             synthetic, moving demo data (no files needed)
src/signin.js           signing in from other devices: the password (an scrypt hash), a pass per device, the waits after wrong tries
src/lan.js              Wi-Fi access: listeners on this computer's home-network addresses (opt-in, needs a password)
src/server.js           HTTP server, security gate, routes
public/index.html       the page (no inline script or style)
public/app.js           the page logic (ES module, vanilla JS)
public/qr.js            a small QR code maker for the Wi-Fi address (ES module)
public/styles.css       Plenipo design tokens and page styles
public/brand/           logos, favicons, mascot
test/                   node:test suites; fixtures are generated into temp folders
relay/                  the mailbox relay: a separate Windows PowerShell program (relay/README.md); Pleni never runs it
```

## Settings (`src/config.js`)

Settings live outside the repository, in `PLENI_HOME` if set, else `%APPDATA%\pleni` on Windows,
`~/Library/Application Support/pleni` on macOS and `$XDG_CONFIG_HOME/pleni` (default
`~/.config/pleni`) elsewhere. The file is `settings.json` (UTF-8, a BOM is tolerated).

```js
export const DEFAULTS = {
  version: 1,
  port: 8790,
  displayName: 'You',                 // the person at the top of the map, max 40 chars
  titles: 'plain',                    // 'plain' | 'military' | 'company'
  content: 'snippets',                // 'snippets' | 'none'
  groupBy: 'none',                    // 'none' | 'project' (a folder tile between you and its sessions)
  toolTiles: false,                   // the Map's AI tools button: a tile for each AI tool, its sessions under it
  window: { activeMinutes: 10, recentHours: 24, staleMinutes: 30 },
  showReviewers: false,               // Codex automatic-review sub-agents
  modelTiers: { senior: ['opus', 'fable', 'astra'], junior: ['sonnet', 'haiku', 'sol', 'luna', 'mini'] },
  sources: {
    claude: { enabled: true, root: null },            // null = $CLAUDE_CONFIG_DIR or ~/.claude
    claudeDesktop: { enabled: true, root: null },     // null = platform default (see below)
    codex: { enabled: true, root: null },             // null = $CODEX_HOME or ~/.codex
    grok: { enabled: true, root: null },              // null = $GROK_HOME or ~/.grok
    kimi: { enabled: true, root: null },              // null = $KIMI_CODE_HOME or ~/.kimi-code
    gemini: { enabled: true, root: null },            // null = $GEMINI_CLI_HOME/.gemini or ~/.gemini
    antigravity: { enabled: true, root: null },       // null = ~/.gemini/antigravity-cli (no environment variable moves it)
    mailbox: { enabled: false, root: null, planner: null, coordinator: null }, // root: a mailbox or an HQ; planner/coordinator: node key or session name
  },
  people: {},      // { [nodeKey]: { label?: string (≤80), role?: Role, reportsTo?: nodeKey | 'you', watch?: true, answer?: true } }  max 500
  projects: {},    // { [projectName]: { label?: string (≤80), hidden?: boolean } }  max 200 (renames and hides a folder name on the map; not the Projects page)
  projectList: [], // the Projects page: [{ id, name, folders: [{ path, label }], repos: [{ repo, label }] }]  max 50
  chain: [],       // [{ match, reportsTo: 'you' | name, role: Role | null }]  max 50, first match wins
  remote: { hosts: [], tailscaleUsers: [], lan: false, lanAddresses: [] }, // hosts and logins: each max 20 entries, lower-cased; lan: Wi-Fi access, true only when set to true; lanAddresses: the chosen Wi-Fi addresses, IPv4 only, the newest 10
  actions: { openTerminal: false, rollover: false, newAgent: false, teleport: false, send: false, answers: false, limits: false, dispatchTask: false }, // the window buttons, Send, Answer questions, plan limits (the last two set by Connect and Disconnect), and Dispatch Task; each true only when set to true
  send: { mode: 'read' },                              // what a sent message may do: 'read' | 'edit'
  answers: { waitMinutes: 10 },                        // how long Pleni holds a question (1-60) before the session asks in its own window
  github: { live: false, merge: false, mergeMethod: 'squash' }, // Live GitHub status, the Merge button, 'squash' | 'merge' | 'rebase'
  codexCloud: { live: false },                         // the Cloud page lists the Codex cloud tasks (codex cloud list); true only when set to true
  models: { edit: false },                             // the Models page may change Codex's and Claude Code's model settings
  alerts: { stoppedMinutes: 15 },                      // a watched tile counts as stopped after this long without work
  rollSoon: { memoryPercent: 70, squeezes: 2, days: 7 }, // "Roll over soon" limits (0-100, 0-100, 0-365); 0 turns one off
}
// Role = 'superintendent' | 'coordinator' | 'lead' | 'worker' | 'hidden'
```

Exports:

- `configDir(env, platform, home)` and `settingsFile(env, platform, home)`.
- `cleanSettings(raw)` returns a complete, valid settings object: unknown keys dropped, wrong types
  replaced by defaults, strings trimmed and clipped, numbers clamped (`port` 1024–65535,
  `activeMinutes` 1–240, `recentHours` 1–720, `staleMinutes` 5–1440, `stoppedMinutes` 1–1440), arrays
  de-duplicated, node keys validated with `isNodeKey`, roots must be absolute paths or `null`.
  `people[key].watch` and `people[key].answer` are kept only when exactly `true`, and so are `actions.*`, `github.live`,
  `github.merge`, `codexCloud.live` and `models.edit`. `send.mode` is `'edit'` only when it is exactly that, else
  `'read'`. `answers.waitMinutes` is clamped to 1–60.
- `projectList` (`cleanProjectList(raw)`, also exported) keeps arrays only, at most 50 entries, each
  exactly `{ id, name, folders: [{ path, label }], repos: [{ repo, label }] }`. `id` is a string of
  8–32 lower-case letters and digits (the page makes 12 at random); an entry with a bad or repeated
  id is dropped. `name` is clipped to 80 characters, with control characters turned into spaces; an
  empty name drops the entry. A folder's `path` is an absolute path for the system Pleni runs on,
  checked like a source `root` but at most 500 characters, kept trimmed and as typed. A
  repository's `repo` is `owner/name` (the rule of `isRepoPath` in `src/github.js`), trimmed. A
  `label` is an optional short name for that folder or repository, such as the app it holds:
  clipped to 40 characters like `name`, else `null`. A bad folder or repository is left out, and so
  is a repeated one (the same `path`, or the same `repo` in any case). A project keeps at most 20
  folders and 20 repositories, and all projects together at most 100 of each (`PROJECT_LIMITS`,
  also exported), counted in list order; a project with no folder left is dropped. An older entry
  with one `folder` and one `repo` (`null` or a string) is read as lists of one, with no labels,
  when it has no `folders` or `repos` list; every save writes the new shape. At these limits the
  biggest list is about 140 KB, which fits the 256 KB limit of a settings save. This is not the
  older `projects` map above, which renames and hides a folder name that sessions already have.
- `loadSettings(file)` returns `{ settings, file, error }` and never throws (a missing file gives
  defaults and no error; a broken file gives defaults and an `error` string).
- `saveSettings(settings, file)` writes `cleanSettings(settings)` atomically (temp file, then rename),
  creating the folder.
- `renameWithRetry(from, to)` renames, trying again up to 5 times when Windows answers `EPERM`,
  `EACCES` or `EBUSY` (a virus scanner or sync tool holding the file). The key file uses it too.
- `resolveRoots(settings, env, platform, home)` returns `{ claude, claudeDesktop, codex, grok, kimi,
  gemini, antigravity, mailbox }` absolute paths or `null`. Defaults: `claude` = `$CLAUDE_CONFIG_DIR` or
  `~/.claude`; `codex` = `$CODEX_HOME` or `~/.codex`; `grok` = `$GROK_HOME` or `~/.grok`; `kimi` =
  `$KIMI_CODE_HOME` or `~/.kimi-code`; `gemini` = `.gemini` inside `$GEMINI_CLI_HOME` (which names
  the home folder that holds `.gemini`, not `.gemini` itself) or `~/.gemini`; `antigravity` =
  `~/.gemini/antigravity-cli` (no environment variable moves it); `claudeDesktop` =
  `%APPDATA%\Claude` on Windows, `~/Library/Application Support/Claude` on macOS,
  `~/.config/Claude` elsewhere; `mailbox` only when set.
- `isNodeKey(s)`: `/^(claude|codex|grok|kimi|gemini|antigravity):[0-9a-f-]{8,64}(\/[0-9a-z_-]{1,64})?$/`, `you`,
  `relay`, `mailbox:<task id>/W<n>`, or `project:<name>` (name 1–120 chars, no control characters). In
  an HQ (see Mailbox), a project mailbox's relay is `relay:<box>` and its worker runs
  `mailbox:<box>:<task id>/W<n>`, where `<box>` is the project's id (`/^[a-z0-9][a-z0-9-]{0,39}$/`,
  never `hq`). A task id never holds `:`. `isRelayKey(s)` is true for `relay` and `relay:<box>`.
- Environment overrides applied by the CLI: `PLENI_PORT`, `PLENI_HOME`.

## Reading JSONL (`src/jsonl.js`)

```js
export class JsonlTail {
  constructor(file, { maxInitialBytes = 4 * 1024 * 1024, maxLineBytes = 8 * 1024 * 1024 } = {})
  read()        // -> { records: object[], reset: boolean, size: number }
  get offset()  // byte offset of the next unread byte
  badLines      // count of skipped lines (invalid JSON or too long)
}
export function readHeadLine(file, maxBytes = 8 * 1024 * 1024)   // -> object | null
export function scanHead(file, maxBytes, predicate)              // -> object[] (complete lines only)
export function stripBom(text)
export function readJsonFile(file)                               // -> object | null (BOM tolerated)
```

`JsonlTail.read()` uses synchronous `fs` calls (`openSync`, `fstatSync`, `readSync`) in chunks of
1 MB:

- On the first call, if the file is larger than `maxInitialBytes`, start at
  `size - maxInitialBytes` and drop everything up to and including the first `\n` (a partial line).
- Afterwards read only from `offset` to the current size. If the file shrank, or its identity changed
  (`ino`/`birthtimeMs`), start again as on the first call and return `reset: true`.
- Split on the byte `0x0A` only. Never use `readline` or string `split` on decoded text that could
  break on U+2028 or U+2029. Bytes after the last `\n` are carried over and not parsed until their
  newline arrives.
- A line longer than `maxLineBytes` is skipped (and counted in `badLines`) but the offset still moves
  past it. Invalid JSON is skipped and counted. A trailing `\r` is removed before parsing.

## Sources

Every source is created once and then polled about every 2.5 seconds. Polling must be incremental:
directory listings are refreshed on their own slower timer, known files are checked with `fstat`, and
only new bytes are read. A source never throws from `poll()`; it returns `ok: false` and an `error`
message instead. Times are milliseconds since the epoch.

All sources return sessions in this common shape:

```js
Session = {
  platform: 'claude' | 'codex' | 'grok' | 'kimi' | 'gemini' | 'antigravity',
  key: string,              // 'claude:<sessionId>' | 'claude:<sessionId>/<agentId>' | 'codex:<threadId>' | …
                            // | 'gemini:<sessionId>' | 'gemini:<sessionId>/<agentId>'
                            // | 'antigravity:<conversationId>' (a helper too)
  id: string,               // session or thread id
  parentKey: string | null, // who started it, if anyone
  kind: 'session' | 'agent' | 'reviewer',
  title: string | null,     // best available name (≤120 chars)
  titleSource: string | null,
  cwd: string | null,       // normalised: no \\?\ prefix
  branch: string | null,
  entrypoint: string | null,// claude: 'claude-desktop' | 'claude-vscode' | 'cli' | 'sdk-cli'; codex: originator
  model: string | null,
  effort: string | null,
  workerType: string | null,  // claude sub-agents: the meta agentType ('general-purpose', 'Explore', a type from an agents folder); else null
  chosen: { model: boolean, effort: boolean } | null,  // claude sub-agents: whether the session that started it chose
                            // its model and its effort; null when the meta file does not say, and elsewhere
  mode: string | null,      // claude main sessions: the newest turn's permissionMode
                            // (default, acceptEdits, plan, auto, bypassPermissions, dontAsk); else null
  startedAt: number | null,
  lastAt: number | null,    // newest timestamp seen in a conversation record
  status: 'working' | 'ready' | 'idle' | 'done' | 'error',
  needs: null | { kind: 'question' | 'plan' | 'blocked' | 'input' | 'permission', text: string | null, at: number },
  activity: { tool: string | null, detail: string | null, at: number } | null,
  lastText: string | null,  // last assistant text, whitespace collapsed, ≤280 chars; null when content = 'none'
  links: Link[],            // hand-offs this session took part in, newest last, max 50
  archived: boolean,
  context: Context | null,  // main Claude Code sessions and Codex threads; null elsewhere
}
// How full the context (the model's memory of the conversation) is, and how often its history was
// squeezed into a summary (compacted). Numbers only, so they show with content = 'none' too.
Context = { used: number | null, size: number | null, squeezes: number, squeezesAtLeast: boolean, squeezedAt: number | null }
Link = { at: number, dir: 'down' | 'up', other: string /* node key, or 'path:<agentPath>' for codex */, label: string | null }
```

Status meanings: **working** = a turn is running and the file moved within `staleMinutes`; **ready** =
the last turn finished within `activeMinutes` (shown as "Finished"; it is not a request); **idle** = nothing recent, or a turn
that looks open but went stale; **done** = a sub-agent that finished; **error** = the last turn ended
in an error.

`detail` strings are short (≤140 chars) and only present when `content` is `"snippets"`. Build them
from tool inputs: a shell command's `description` or its first line (≤80 chars); the base name of a
`file_path`; a search `pattern`; a sub-agent `description`; the host name of a URL. Otherwise `null`.

Each source also exports `detail(key, since)` for the side drawer: up to 200 recent events
`{ at, kind: 'user' | 'assistant' | 'thinking' | 'tool' | 'result' | 'error', tool: string | null,
text: string | null }` (`text` ≤2000 chars and only with snippets; thinking text is never returned,
only the fact that the model was thinking) and a `next` cursor (a byte offset) for the following
poll. A source may also answer `reset: true`: its `events` are then the whole recent list, and the
page shows them in place of what it had (the Gemini CLI reader does this, because Gemini CLI writes a
message again whenever it changes, and so does the Antigravity CLI reader, because Antigravity CLI
writes a step again when it changes and the whole transcript again when it squeezes old history).

### Claude Code (`src/sources/claude.js`)

```js
export function createClaudeSource({ root, desktopRoot, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

- Transcripts: `<root>/projects/<encoded cwd>/<sessionId>.jsonl`. The folder name is a lossy
  encoding of `cwd`; always read `cwd` from the records. Refresh the folder listing every 15 s and
  track files modified within `recentHours`.
- Sub-agents: `<root>/projects/<enc>/<sessionId>/subagents/agent-<agentId>.jsonl` with
  `agent-<agentId>.meta.json` (`agentType`, `description`, `toolUseId`, `spawnDepth`,
  `parentAgentId`, `model`, `effort`, `launchedWithDefaults`). Claude Code writes `model` and
  `effort` only when the session that started the agent chose them (`model` is the name it asked
  for, such as `haiku`; a fork's is `inherit`, since a fork runs on its parent's model and effort),
  and `launchedWithDefaults: true` when no model was chosen. So `chosen` is `{ model, effort }`
  from those, `{ model: false, effort: false }` for a fork, and null when the file has none of
  them (older Claude Code). The meta `model` is the agent's model until its own records name one,
  except `inherit`. `workerType` is `agentType`. Workflow agents live in
  `subagents/workflows/<runId>/agent-*.jsonl`; their labels are in that folder's `journal.jsonl`
  `started` records (`agentId`, `label`). A sub-agent's key is `claude:<sessionId>/<agentId>`; its
  parent is `claude:<sessionId>/<parentAgentId>` when nested, else `claude:<sessionId>`.
- Conversation records are `user`, `assistant`, `attachment` and `system`. They carry `timestamp`
  (ISO), `sessionId`, `cwd`, `gitBranch`, `entrypoint`, `version`, and on turns `effort` and
  `permissionMode` (the newest known mode is the session's `mode`). Metadata records (`custom-title`,
  `agent-name`, `ai-title`, `last-prompt`, `cost-state`, `queue-operation`, …) have no timestamp and
  are re-appended often; the last one wins. Never use file mtime as `lastAt`.
- Titles: last `custom-title`/`agent-name`, else last `ai-title`, else the Claude desktop app's
  session title, else (sub-agents) the meta `description` or workflow label. `ai-title` can appear
  only near the start of a long file: if the tail has no title, `scanHead` the first 2 MB once.
- The Claude desktop app keeps per-session metadata in
  `<desktopRoot>/claude-code-sessions/<uuid>/<uuid>/local_<uuid>.json`. Read only `cliSessionId`,
  `title`, `titleSource`, `model`, `effort`, `cwd`, `isArchived`, `lastActivityAt`; cache by mtime;
  refresh the listing every 30 s; ignore every error. Archived sessions get `archived: true`.
- One API message can be split across several `assistant` lines (same `message.id`); treat them as
  one. Synthetic error turns have `message.model` `"<synthetic>"` and `isApiErrorMessage`.
- Context (main sessions only): `used` is the newest assistant message's `message.usage`
  `input_tokens + cache_creation_input_tokens + cache_read_input_tokens`. A squeeze is a `system`
  record with `subtype: 'compact_boundary'` and `compactMetadata` (`trigger` `auto` or `manual`,
  `preTokens`, `postTokens`, `cumulativeDroppedTokens`). The transcript does not say how much the
  model holds, so `size` is the newest automatic squeeze's `preTokens`: where the next one comes.
  After a squeeze, `used` is its `postTokens` until the next answer. Pleni reads only the end of a
  long file, so `squeezes` comes from the newest record's running total:
  `round(cumulativeDroppedTokens / (preTokens - postTokens))`, or one more than before when the
  record has no total. `squeezesAtLeast` is true when the file was read from its middle and no
  record had a total.
- Status: **working** if the last conversation record is a `user` record, an assistant record with
  `stop_reason` `tool_use`, or an assistant `tool_use` with no later `tool_result` for its id, and
  `lastAt` is within `staleMinutes`. **error** if the last assistant record is a synthetic error.
  **ready** if the last assistant record ended the turn (`end_turn` or `stop_sequence`) within
  `activeMinutes`. Otherwise **idle**. A sub-agent whose parent has received its result is **done**.
  Then, within each session's group, a session or sub-agent that would be **ready** or **idle** is
  **working** while any sub-agent below it (at any depth, workflow agents included) is
  **working**: it writes nothing to its own file while a long `Agent` or `Workflow` call runs, or
  while background helpers it launched do the work. **error** and **done** are never changed.
- Activity: the newest unanswered `tool_use` (name plus `detail`), else the newest text.
- Links: an assistant `tool_use` named `Agent` (or legacy `Task`) is a **down** link from the session
  to the sub-agent whose meta `toolUseId` equals the `tool_use.id` (label: its `description`). The
  matching `tool_result`, or for background agents the sub-agent's final assistant text, is the
  **up** link. `SendMessage` tool uses to a known sub-agent are **down** links too.

### Codex (`src/sources/codex.js`)

```js
export function createCodexSource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

- Rollouts: `<root>/sessions/YYYY/MM/DD/rollout-<local time>-<threadId>.jsonl`. A file stays in the
  folder of the day it was created, so discovery walks all day folders but keeps only files modified
  within `recentHours` (newest 300 at most). Refresh every 30 s. `archived_sessions/` holds archived
  threads (`archived: true`).
- Every line is `{ timestamp, ordinal?, type, payload }`. Line 1 is `session_meta` (read it with
  `readHeadLine`; it can be several MB): `id`, `timestamp`, `cwd`, `originator`, `cli_version`,
  `git { branch }`, and for sub-agents `parent_thread_id`, `agent_nickname`, `agent_path`,
  `subagent_history_start_ordinal`, `source.subagent.thread_spawn { parent_thread_id, depth }`.
  Records whose `ordinal` is below `subagent_history_start_ordinal` are the parent's inherited history;
  skip them.
- Automatic reviewers (`source.subagent.other === 'guardian'` or model `codex-auto-review`) get
  `kind: 'reviewer'`.
- Model and effort: the latest `turn_context` `model` and `effort`.
- Turns: `event_msg` `task_started { turn_id }` opens a turn; `task_complete { turn_id, error? }` or
  `turn_aborted` closes it. **working** = an open turn and `lastAt` within `staleMinutes`; **error** =
  the last `task_complete` has `error`; **ready** = the last turn closed within `activeMinutes`;
  **done** = a sub-agent whose parent recorded it completed; else **idle**.
- Activity: a `response_item` `function_call` or `custom_tool_call` with no output for its `call_id`
  yet (the shell tool is `exec`). `lastText`: `task_complete.last_agent_message`, else the last
  assistant `message` text.
- Messages between threads: when thread S sends thread X a message, X's rollout gets a
  `response_item` `function_call_output` named `send_message_to_thread` whose output holds
  `<codex_delegation><source_thread_id>S</source_thread_id><input>…</input></codex_delegation>`.
  Each one becomes a **down** link on S toward X (the model turns a link toward an ancestor into a
  report up), labelled with the first line of the message (≤140 chars, only with snippets). The
  sender id is read outside `<input>`, so message text cannot claim another sender.
- Coordinator registry (optional): Codex coordinators record the workers they start in
  `<root>/coordinators/registry.sqlite3` (tables `coordinators` and `worker_tasks`, one JSON
  `record` per row: `threadId`, `coordinatorThreadId`, `projectId`, `state`) and the suite
  superintendent in `<root>/coordinators/superintendent.json` (`threadId`). Pleni opens the database
  read-only with `node:sqlite` every 30 s and closes it at once. Each project has one current
  coordinator (replaced ones are `retired`); a worker's `parentKey` becomes the current coordinator
  of its `projectId` (the Sergeant of the repo it works in), else the coordinator that started it,
  the coordinator gets a **down** link at the worker's start and the worker an **up** link when its
  latest turn closes. Sessions get `role` `'coordinator'` or `'superintendent'`, which sets their
  rank unless `people[key].role` says otherwise. Without the registry, or without `node:sqlite`,
  threads show as before.
- Imported threads: threads listed in `<root>/external_agent_session_imports.json` (`records[]`
  `imported_thread_id`) are copies of another tool's sessions and get `archived: true`.
- Titles: `<root>/session_index.jsonl` `{ id, thread_name, updated_at }`, last line per id wins.
  Sub-agents are not in the index: use `agent_nickname`.
- Context: an `event_msg` of type `token_count` holds `info.last_token_usage.total_tokens` (`used`)
  and `info.model_context_window` (`size`); a `compacted` record is a squeeze. A file read from its
  middle may hold squeezes before that part, so `squeezesAtLeast` is true for it.
- Links: `function_call` `spawn_agent` is a **down** link (label: `task_name` when snippets);
  `send_message`/`followup_task` are **down** links to the named agent; an `item_completed` item of
  type `SubAgentActivity` with `kind: 'completed'` (`agent_thread_id`) is an **up** link from that
  child. Use `other: 'codex:<threadId>'` when the thread id is known, else `path:<agent_path>`.
- Paths: strip a leading `\\?\`; compare paths case-insensitively on Windows.

### Grok (`src/sources/grok.js`) and Kimi Code (`src/sources/kimi.js`)

The same contract as the Codex reader (`createGrokSource` / `createKimiSource`, `poll()` and
`detail()`), with keys `grok:<session id>` and `kimi:<session id>[/<agent id>]`.

- **Grok** keeps one folder per session in `<root>/sessions/<url-encoded working folder>/<id>/`:
  `summary.json` (id, working folder, generated title, model, effort, last active time),
  `events.jsonl` (turns, phases, tools started and completed, permission requested and resolved),
  `chat_history.jsonl` and `updates.jsonl`. An unresolved permission request is a `needs` of kind
  `'permission'`.
- **Kimi Code** keeps `<root>/sessions/wd_<folder>_<hash>/session_<id>/state.json` (title, working
  folder, times, and the session's agents: `main` plus sub-agents `agent-0`, `agent-1`, …) and an
  event log per agent, `agents/<agent id>/wire.jsonl` (prompts, turns, messages, model requests,
  usage, permission and plan mode). Sub-agents hang under the main agent with `spawned: true`.

### Gemini CLI (`src/sources/gemini.js`)

```js
export function createGeminiSource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

Read-only, like Grok and Kimi Code: no button in Pleni opens, sends to, rolls over, answers or
changes a Gemini CLI session. These are the files of Gemini CLI 0.66, as its source code describes
them.

- **Where:** `<root>/tmp/<project>/chats/session-<YYYY-MM-DDTHH-MM>-<first 8 of the id>.jsonl`, one
  per session. Version 0.38 and older wrote one `session-….json` object instead (`{ sessionId,
  projectHash, startTime, lastUpdated, messages, summary?, kind? }`): it is read whole, when it is
  at most 16 MB, and again when it changes. A helper's log is `chats/<session id>/<agent id>.jsonl`,
  and its metadata says `kind: 'subagent'`. The listing is refreshed every 30 s, and at once for the
  helper folder of a session that moved. It keeps files changed within `recentHours`: the newest
  300 sessions, and up to 50 helpers for each, 600 logs in all.
- **The working folder** is not in the session. `<root>/tmp/<project>/.project_root` (at most 4 KB,
  trimmed, an absolute path) names it; else `<root>/projects.json` does (`{ projects: { "<folder>":
  "<project>" } }`, read the other way round). An older project folder is named by the SHA-256 of
  its working folder (64 hex digits): the `projects.json` folder with that hash, which the
  metadata's `projectHash` can also name. A helper with none takes its session's.
- **Copies:** an older hash-named project folder may hold copies of the same sessions. Each key shows
  once: the copy with the newest `lastUpdated` (or, without one, the newest record time), and on a
  tie the newest file.
- **Reading a log:** the first line is the metadata (`{ sessionId, projectHash, startTime,
  lastUpdated, kind?, directories? }`), read with `readHeadLine`. The id comes from there, never from
  the file name. Each later line is one of these:
  - a message (with a string `id`). The same id again later is a newer copy of it: the newest copy
    wins, in the place where the first copy came;
  - `{ $set }`, merged into the metadata (`lastUpdated`, `summary`, `sessionId`, `kind`;
    `memoryScratchpad` and `directories` are never kept). An older `messages` key gives the whole
    list;
  - `{ $rewindTo: <id> }`: that message and every one after it go. When the message lies before the
    part that was read, all of that part goes;
  - `{ $patch }`: `id` with fields changes those fields of that message (tool calls are matched by
    their own id); `updates` does the same for each message it names (a list of `{ id, … }`), or
    gives more fields for `id`; `removeIds` takes messages out; `orderIds` puts the messages it
    names in its order, and the others keep their places. A message that was not read is left alone.

  A line that does not parse is skipped, and a half-written last line waits for its newline. Logs
  are tailed like Kimi Code's: about the last 4 MB at first, and near the end again after 16 MB of
  backlog. A log read from its middle gets its first prompt and a model from its first 2 MB, once.
  At most 5000 messages are kept per log, each cut short (1000 characters of text, and no tool
  results).
- **Messages** are `{ id, timestamp, type, content, displayContent? }`, with `type` `user`,
  `gemini`, `info`, `error` or `warning`. A `gemini` message may have `toolCalls` (`{ id, name,
  args, result?, status, timestamp, displayName?, description? }`), `thoughts`, `tokens` and
  `model`. `content` is text, or Gemini parts (`{ text }`, `{ functionCall }`, `{ functionResponse }`);
  `displayContent` is what the person typed, which Pleni shows first. The `thoughts` list and any part
  with `thought: true` are the model thinking: never kept or shown, only the fact that it thought. A
  tool call's `description` is the tool's own long description, so only its `args` give the detail.
  A `user` message whose parts hold a `functionResponse` is tool results going back to the model,
  not the person. User text that starts with `/`, `?`, `<session_context>` or `<hook_context>` is a
  command, help or added context, not the person either.
- **Keys:** `gemini:<session id>` (a lower-case UUID), and `gemini:<session id>/<agent id>` for a
  helper (kind `agent`, `spawned`, its parent the session). An id that does not fit `isNodeKey` is
  skipped. A log beside the sessions whose metadata says `subagent` names no parent, so it shows as
  a helper on its own.
- **Turns,** in message order: the person's prompt, or tool results going back to the model, starts
  a turn or keeps it going. A `gemini` message with a tool call that is `validating`, `scheduled`,
  `executing` or `awaiting_approval` keeps it going, with those calls open. One whose calls all
  ended keeps it going too, since their results go back to the model, unless every call was
  `cancelled` (the turn was stopped) or a helper's `complete_task` call succeeded (it handed back its
  result). A `gemini` message with no tool calls (and no function calls in its parts) ends the
  turn, and an `error` message ends it with an error. `info` and `warning` messages and commands
  change nothing.
- **Status:** **working** while a turn is going and `lastAt` is within `staleMinutes`, else
  **idle**; **error** when the turn ended with an error; for a helper, **done** when its turn ended,
  or when the session that started it has no tool call still open and wrote something after the
  helper's last word; **ready** when the turn ended within `activeMinutes`; else **idle**. A session
  whose helper is working is working too (only ready and idle are lifted).
- **Needs you:** a tool call that has been `awaiting_approval` for at least 2 seconds (approval
  rules answer most calls at once) gives `needs: { kind: 'permission', text, at }`, with `text`
  "Asks to use <tool>: <detail>" only with snippets. It stays until the call is answered or the turn
  ends.
- **The other fields:** `title` is the metadata's `summary`, else the first prompt (≤120 chars),
  and only with snippets, because both are session text (`titleSource` `summary` or `first-prompt`).
  `model` is the newest `gemini` message's `model`. `effort`, `branch` and `entrypoint` are null.
  `startedAt` is `startTime`. `lastAt` is the newest time of a message, tool call or thought;
  `lastUpdated` counts only when there is none, because it can change when nothing happened in the
  session. `lastText` is the newest reply's text. `activity`, while working, is the newest open tool
  call by its `displayName`, with a detail from its `args`.
- **Links:** a helper's start is a **down** link on its session (label: the helper's title), and its
  end an **up** link (label: its last reply); labels only with snippets.
- **Detail:** the last 2 MB of the log (an older `.json` file whole), read the same way, so each
  message shows once: the person's
  prompts (`user`), replies (`assistant`), one `thinking` mark for a reply that thought, each tool
  call (`tool`, by `displayName`, with its detail) and how it ended (`result`, or `error` with the
  error or "Stopped" for a cancelled call), tool results from `functionResponse` parts that no call
  showed, and `error` messages. Every answer is the whole recent list, with `reset: true`. When a
  `.jsonl` log has not grown since `since` (its size), the answer is `{ events: [], next: since }`.
- **Never opened:** Pleni reads only `tmp/*/chats/**`, `tmp/*/.project_root` and `projects.json`,
  so never `oauth_creds.json`, `google_accounts.json`, `gemini-credentials.json`, `settings.json`,
  `trustedFolders.json` or any `.env` file.

### Antigravity CLI (`src/sources/antigravity.js`)

```js
export function createAntigravitySource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

Read-only, like Grok, Kimi Code and Gemini CLI: no button in Pleni opens, sends to, rolls over,
answers or changes an Antigravity CLI session. Antigravity CLI (`agy`, version 1.4.12) is not open
source. Its documentation gives where its files are, the transcript's path, and its tools and their
arguments; the fields of a transcript's lines and of the cache and history files come from notes by
others who read the files, so every field is read as optional.

- **Where:** `<root>` is `~/.gemini/antigravity-cli` (on Windows, `%USERPROFILE%\.gemini\antigravity-cli`).
  No environment variable moves it, so only Settings can. Each conversation has a folder
  `<root>/brain/<conversation id>/` with `.system_generated/logs/transcript.jsonl`, and often the
  uncut `transcript_full.jsonl` beside it (`transcript.jsonl` cuts long tool results short), which
  Pleni reads when it is there. The listing of `brain` is refreshed every 30 s, and at once for a
  helper that a conversation names. It keeps the newest 600 transcripts changed within `recentHours`.
- **Steps:** one JSON object per line, with no header line: `{ step_index, source, type, status,
  created_at, content, tool_calls?, thinking? }`. `source` is `USER_EXPLICIT`, `MODEL` or `SYSTEM`;
  `status` is `DONE`, `RUNNING`, `CLEARED` (old history cleared to save space) or `ERROR`, and
  `PENDING`, `WAITING` and `CANCELED` are read too; `created_at` is a UTC time. Types, sources and
  statuses are read in capitals, with an older `CORTEX_STEP_TYPE_`, `CORTEX_STEP_SOURCE_` or
  `CORTEX_STEP_STATUS_` in front dropped. `ACTIVE` counts as `RUNNING`, `FAILED` as `ERROR`, and
  `CANCELLED` and `INTERRUPTED` as `CANCELED`; a step of type `ERROR` counts as an `ERROR_MESSAGE`.
  A line with the same `step_index` again is a newer copy of that step: the newest copy wins, in the
  place the first one came.
  - `USER_INPUT` is the person's request: the words inside `<USER_REQUEST>…</USER_REQUEST>`, or,
    without the tags, the content less the blocks Antigravity CLI adds: `<ADDITIONAL_METADATA>`,
    `<USER_INFORMATION>` (or `<user_information>`) and `<subagent_reminder>`, which may run on to
    the end of a text that was cut short, and any other block with an upper-case name that is
    closed and whose opening tag is on a line of its own. So a `<TODO>` or `<API_KEY>` in the
    person's own words stays.
  - `PLANNER_RESPONSE` is the model's reply, with `tool_calls: [{ name, args }]`. `args` is an object,
    or JSON text of one, and each value in it may itself be JSON text. `thinking` is the model
    thinking: never kept or shown, only the fact that it thought.
  - A tool's result is a step with a type of its own (`RUN_COMMAND`, `VIEW_FILE`, `SEARCH_WEB`,
    `INVOKE_SUBAGENT`, …). It answers the first call of the reply before it that still waits with the
    same name (`RUN_COMMAND` answers `run_command`), else the first one that still waits. The
    "Created At:" and "Completed At:" lines at its top are left out.
  - `CHECKPOINT` (old history squeezed down), `CONVERSATION_HISTORY`, `SYSTEM_MESSAGE`,
    `EPHEMERAL_MESSAGE` and any other step from `SYSTEM` keep the books: they change no turn and do
    not move `lastAt`. An `ERROR_MESSAGE` step is an error.
  - A transcript names no model and holds no token counts. A line that does name a `model` is
    believed.
- **Reading a transcript:** tailed like Gemini CLI's logs: about the last 4 MB at first, and near the
  end again after 16 MB of backlog. A line that does not parse is skipped, and a half-written last
  line waits for its newline. When Antigravity CLI squeezes old history it writes the file again.
  When the file got smaller, was replaced, or was written again in place (the 64 bytes just before
  where Pleni stopped reading changed, so it is noticed even when the file grew past that place),
  it is read again as on the first read: all of it when it is 4 MB or less, else its last 4 MB, with
  its first 2 MB and the 16 MB before that part looked through again. The first request, the start
  time and the helpers found before are kept. A transcript read from near its end (the first time,
  and again after it was written again or after 16 MB of backlog) gets its first request, its start
  time and whether it is a helper from its first 2 MB, and the helpers it started, with the roles
  their calls gave them, from the 16 MB before the part that is read and from the line that runs on
  into that part (read to its end when it ends within 1 MB, since that part starts after it). At
  most 5000 steps are kept per transcript, each cut short (1000 characters of text, and no tool
  results). A conversation shows only once the steps read hold a request, a reply, a tool's result
  or an error: one whose read part holds only steps that keep the books, or only the end of one
  line longer than 4 MB, is left out until its next step is written.
- **The working folder** is not in a transcript. It comes, in this order, from
  `<root>/cache/conversation_metadata.json` (`{ conversations: { "<id>": { summary: { WorkspaceURIs:
  ["file:///…"] } } } }`; the first `file://` address that gives a full folder path wins, and Pleni
  does not check that the folder is there), from `<root>/history.jsonl` (a line for
  each prompt the person sent, `{ display, timestamp, workspace, conversationId }`; the newest line
  wins), and from `<root>/cache/last_conversations.json` (`{ "<folder>": "<newest conversation id>" }`,
  read the other way round). The two cache files are read whole (at most 16 MB and 1 MB) when they
  changed, and `history.jsonl` is tailed (its last 4 MB at first), each when the listing is
  refreshed. A helper with none takes the folder of the conversation above it; with none at all,
  `cwd` is null.
- **Keys:** `antigravity:<conversation id>` (a lower-case UUID), for a conversation and a helper
  alike: a helper is a conversation of its own.
- **Helpers:** the result of an `INVOKE_SUBAGENT` step names the conversations it started: each
  conversation id where the result labels it (a `conversationId`, `conversation_id` or
  `ConversationId` field of JSON, or the text right after a `conversationId` or `conversation_id`
  label), or, only when it labels none, each conversation id in it. So an id that the helper's task
  only mentions makes no helper. Each takes its role when the result is JSON that gives one, else
  the role that the call the step answers gave the helper in the same place (`Subagents[].Role`):
  the n-th `invoke_subagent` call of the reply before the step, where n counts the `INVOKE_SUBAGENT`
  steps in between (each step once, in the place of its first copy, even when that copy came before
  the part that is read; a reply written again keeps its place and gives its newer calls), or, for
  the first of those steps, all the reply's calls together when it names the helpers of all of
  them. So a big transcript gives each helper the role a small one would. A named
  conversation that Pleni shows hangs under the one that named it (kind `agent`, `spawned`,
  `parentKey` that conversation's key). A conversation with `<subagent_reminder>` in its first 50
  steps is a helper too, on its own when no conversation names it. When a reminder there gives the
  id of the conversation that started it (after `id:` or `id=`, on the line that names the caller
  agent, else on any of its lines), it hangs under that conversation whenever Pleni shows it, even
  when no step names it any more: a fork (`/fork`, a switch of agent, a `/btw` question) copies its
  conversation's steps, so it names the same helpers. The last reminder there that gives an id
  counts, because a helper forked from a helper starts with a copy of that helper's steps, reminder
  and all. When its own reminder comes after the first 50 steps, only the copy is read, and a copied
  step keeps its time and its step_index (times are often whole seconds): so when the conversation
  the id names does not name the helper, but conversations whose reminder is that same one (the
  same id, time and step) do, the helper hangs under the one of them that the named conversation
  started, which holds the original, and else the steps decide. But a helper's own reminder is
  believed: when the step that started it was cleared in
  the conversation its reminder names, a helper forked from that conversation later, whose copy of
  its steps still holds that step, does not take it. A fork made in a helper's conversation (a
  `/btw` question or a switch of agent there) has only the helper's reminder, so it hangs under the
  helper's caller: the files do not tell it apart from a helper whose start was cleared. Only that
  id is kept. Else a helper named by two conversations stays with the first by id, and a link that
  would make a loop is left out.
- **Turns,** in step order: a request starts one. A reply that calls tools, or is still `RUNNING`,
  keeps it going, and so does each tool's result, which goes back to the model; a tool that failed
  does too, since the model sees the error and goes on. A reply with no tool calls ends the turn; a
  reply whose status is `ERROR`, or an `ERROR_MESSAGE` step, ends it with an error; a step that was
  stopped (`CANCELED`) ends it.
- **Status:** **working** while a turn is going and `lastAt` is within `staleMinutes`, or while a
  `RUNNING` (or `PENDING` or `WAITING`) step started within `staleMinutes`, since a command can run
  on after its turn ended; a turn that went quiet for longer is **idle**. **error** when the turn
  ended with an error; for a helper, **done** when its turn ended; **ready** when the turn ended
  within `activeMinutes`; else **idle**. A conversation whose helper is working is working too, all
  the way up, since a helper can start helpers of its own: ready, idle and done are lifted, and an
  error still shows as it is.
- **Needs you:** in interactive use, Antigravity CLI stops and waits for the person to allow a tool
  (only a run with `-p` and no person denies it quietly). A tool step of the turn going now (since
  the newest request), other than `INVOKE_SUBAGENT`, whose status is `WAITING` and that has waited
  more than 15 s (Auto mode's own reviewer can take about 10 s to answer first) gives `needs: {
  kind: 'permission', text, at }`, with `text` "Asks to use <tool>: <detail>" only with snippets and
  `at` the step's time. An `ask_question` call (or an `ASK_QUESTION` step) waits the same way for
  the person's answer, not for leave to use a tool: it gives `kind: 'question'`, with `text` the
  words of the first question of its `ask_question` call (none when the call the step answers has
  another name), only with snippets. It stays until the step changes or the turn ends. That
  `WAITING` is the word for this wait is Pleni's best guess: no saved transcript shows one.
  `PENDING` (not started yet) counts as running, not as waiting for the person.
- **The other fields:** `title`, only with snippets, is a helper's role, else the conversation's
  title in the metadata (`summary.Title` or `summary.title`), else its first request (≤120 chars),
  else its first prompt in `history.jsonl` that is not a command (`titleSource` `role`, `summary`,
  `first-prompt` or `history`). When a squeeze cleared the first request (its status is `CLEARED`,
  with no words left), so that the first request with words is a later one, the first prompt in
  `history.jsonl` comes before it. A first request that has no words for another reason (only a
  picture) leaves the order as it is.
  `model` is null (see above), and `effort`, `branch` and `entrypoint` are null. `startedAt` is the
  oldest step time seen and `lastAt` the newest, not counting the steps that keep the books.
  `lastText` is the newest reply's words. `activity`, while working, is the newest tool still
  running in the turn going now (since the newest request), else the first call of the newest reply
  that still waits for its result, else a tool that an earlier turn left running; a running step
  older than `staleMinutes` counts as gone. It shows the tool by its name, with a detail from its
  `args`: the first line of `CommandLine` (or `command`), a `Query` or `Pattern` (or `query`,
  `pattern`), the base name of `AbsolutePath`, `TargetFile`, `DirectoryPath`, `SearchDirectory`,
  `SearchPath` or `ImageName`, the host of a `Url` (or `url`), a helper's role, the `Recipient`
  of a `send_message` call (the agent the message goes to; never the message), or the words of the
  first of an `ask_question` call's `questions` (or `Questions`).
- **Links:** a helper's start is a **down** link on the conversation that started it (label: the
  helper's title), and its end an **up** link (label: its last reply); labels only with snippets.
- **Detail:** the last 2 MB of the transcript, read the same way, so each step shows once: the
  requests (`user`), replies (`assistant`), one `thinking` mark for a reply that thought, each tool
  call (`tool`, by its name, with its detail), each tool's result (`result`, or `error` with its
  words, "The tool failed." when it has none, or "Stopped"), and errors: a failed reply, and an
  error step with no words, say "Antigravity CLI stopped with an error.", and a stopped reply
  "Stopped". Every answer is the whole recent list, with `reset: true`. When the transcript has not
  changed size since `since`, the answer is `{ events: [], next: since }`.
- **Never opened:** Pleni lists `brain`, and opens only `brain/*/.system_generated/logs/transcript_full.jsonl`
  and `transcript.jsonl`, `cache/conversation_metadata.json`, `cache/last_conversations.json` and
  `history.jsonl`. So never the login (it is in the system's credential store or keychain, or a file
  such as `antigravity-oauth-token`), `settings.json`, the conversation databases (`.db` and `-wal`
  files, which are SQLite) or a conversation's plans and notes.

### Mailbox (`src/sources/mailbox.js`)

An optional folder that two agents use to coordinate through Markdown files: a **planner** assigns
work and a **coordinator** reports back.

```
<root>/QUEUE.md (or CODEX-QUEUE.md)   planner-owned queue and log
<root>/STATUS.md                      coordinator-owned board
<root>/tasks/<taskId>/assignment.md   planner
<root>/tasks/<taskId>/answers.md      planner
<root>/tasks/<taskId>/review.md       planner
<root>/tasks/<taskId>/status.md       coordinator; holds "**Current state:** <STATE>"
<root>/tasks/<taskId>/questions.md    coordinator; "## Q<n> — <time> — BLOCKING|NON-BLOCKING"
<root>/tasks/<taskId>/handoff.md      coordinator
<root>/tasks/<taskId>/workers/W<n>.run.json, W<n>-report.md   optional worker runs; tool names the AI tool the run used, such as claude, codex or gemini (none means claude), and session_id its session
<root>/NEEDS-<NAME>.md                optional notes for the person, such as NEEDS-ADA.md
<root>/.relay/coordinator.json        optional: { tool?, session_id, follow_name?, ... } of the coordinator's session; tool is claude (also when missing), codex or gemini
<root>/.relay/codex.json              optional: { thread_id, mail_name?, follow_name?, ... } of the planner's Codex thread, if the relay wakes it (Pleni reads thread_id for the orchestrator only in an HQ, and mail_name in every mailbox)
<root>/.relay/state.json, relay.lock, PAUSE, STOP   optional relay state
<root>/.relay/alerts.md               optional: the relay's alerts for the person
<root>/.relay/agents.json             optional: the agents the relay wakes for their mail, by name key: { name, tool?, session_id?, thread_id?, ... }; tool is claude, codex or gemini (none means codex)
<root>/mail/<name key>/name.txt       optional agent mail (relay/bin/agent-mail.ps1): the agent's name
<root>/mail/<name key>/new/*.md       its unread messages; read/*.md the ones it has read
<root>/bin/relay-settings.json        the relay's settings; Pleni reads only owner_name, the person's mail name, and role and projects (an HQ)
```

The relay that writes `.relay/` and starts the worker runs is the separate program in `relay/`
(`relay/README.md`; the mailbox rules are in `relay/PROTOCOL.md`). Pleni only reads what it writes.

```js
export function createMailboxSource({ root, settings, now = Date.now, hq = false })
// -> { poll(): MailboxState, mail({ keys, all }) }
MailboxState = {
  ok, error, root, name,
  tasks: [{ id, title, state, updatedAt, attention: ('question' | 'review')[], workers: [{ id, state, model, startedAt, finishedAt, worktree, tool, sessionId }] }],
                                                                 // tool: the run note's tool in small letters (a letter, then up to 19 letters,
                                                                 // digits or '-'), null when it names none or a blank one, else 'unknown'
  events: [{ at, dir: 'down' | 'up', taskId, file, title }],   // newest first, max 300
  notes: [{ file, count, at, text }],                            // one entry per NEEDS-<NAME>.md
  relay: null | {
    running, paused, halted, coordinatorKey,                     // coordinatorKey = '<tool>:<session_id>' (claude, codex or gemini), else null
    lastAt, pausedAt, haltReason,                                // times are null when unknown
    alerts: null | { count, at, text },                          // from .relay/alerts.md
    wakes: [{ key, name, at, endAt, running, count }],           // its mail wakes, newest first, at most 30
    plannerKey,                                                  // only with hq: 'codex:<thread_id>' from .relay/codex.json, or null
  },
  mail: null | {                                                 // null without a mail folder
    owner,                                                       // owner_name from bin/relay-settings.json, else null
    agents: [{ key, name, unread, since, wakes, threadId, tool, sessionKey }],  // by key, at most 50
    messages: [{ to, from, fromName, at, unread, text, fromBox? }],  // newest first, at most 300
  },
}
```

- Entries are Markdown headings (`##` or `###`) that contain a time stamp: ISO 8601, or
  `YYYY-MM-DD HH:MM[:SS]` read as local time (a trailing zone word such as `Pacific` is ignored).
  Planner files give **down** events, coordinator files and worker reports give **up** events. The
  event `title` is the heading text without the time stamp (≤120 chars, only with snippets).
- `state` comes from the `**Current state:**` line: its leading run of capital words joined with
  `_` (`NO CLAUDE DISPATCH — reason` → `NO_CLAUDE_DISPATCH`, `IN PROGRESS` → `IN_PROGRESS`), or,
  when the state is not written in capitals, its first word in capitals (`done` → `DONE`); `-`
  becomes `_`; at most 40 characters. `title` is the first heading of `assignment.md` (only with
  snippets; otherwise the task id).
- Finished states: `DONE`, `CANCELLED`, `CANCELED`, `COMPLETE`, `COMPLETED` and
  `NO_CLAUDE_DISPATCH`, alone or followed by `_` and more words (`DONE_PR`). Finished tasks are read
  again only when the task listing refreshes.
- Attention: a BLOCKING question without a matching answer, or a task in `IN_REVIEW` whose newest
  handoff is newer than its newest review. Finished tasks get none.
- Task ids must match `/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/`. Files may start with a UTF-8 BOM.
- `relay.running` is true when `.relay/relay.lock` names a process that is alive. `paused` is true
  with a `PAUSE` file, `halted` with a `STOP` file or a non-empty `halt` text in `state.json` (the
  relay sets it when it stops sending, such as after repeated failures; `haltReason` is that text, ≤300 chars, only with snippets).
  `lastAt` is when `state.json` was last written: the relay rewrites it on every pass, even while
  paused, so it shows the relay is still going. `pausedAt` is when the `PAUSE` file was made.
- Notes for the person: `NEEDS-<NAME>.md` files at the root (the name is 1–61 letters, digits, `_`
  or `-`). The relay's `.relay/alerts.md` is read the same way. Each heading (`#` to `###`) or
  top-level list item (`-`, `*` or `+`, at most one space in) whose text starts with a time stamp
  (`**` marks before it are fine) is one note; nested items and code blocks are skipped. `count` is
  the number of notes, `at` the newest note's time, and `text` that note without the stamp and `**`
  marks (≤300 chars, only with snippets, else `null`).
- With `hq` (an HQ, below), the relay also names the orchestrator: `plannerKey` is `codex:<thread_id>`
  from `.relay/codex.json` (the relay keeps `thread_id` current when it follows a newer thread with
  the same name), and `wakes` also holds the turns that woke the orchestrator for new items in HQ or
  a project, from `state.json` `codex_dispatches` (`state`, `items`, `started_utc`, `finished_utc`,
  `thread_id`): `{ key: null, name: null, at, endAt, running, count, planner: true, threadId }`. A
  turn that never reached the thread (`failed` or `abandoned`) is left out. A lone mailbox has
  neither.
- Agent mail: agents send each other messages by name with the relay's `agent-mail.ps1`
  (`relay/README.md`). A name's **key** is its folder name: the name in small letters, each run of
  other marks one `-` (`Sergeant Ada` → `sergeant-ada`); keys match `/^[a-z0-9][a-z0-9-]{0,99}$/`.
  A message is one file, `<yyyyMMdd-HHmmss-fff UTC>-<sender's key>-<6 hex>.md` (a copy moved to
  `read/` under a taken name gets `-<4 hex>` more), holding `From:`, `To:` and `Sent:` lines, a
  blank line, then the text. The relay's `agent-mail.ps1` also writes a `Box: <id>` line when a message
  comes from another mailbox of an HQ (the sender's box: `hq` or a project's id), and a `Hop: <n>`
  line in a turn the relay started for mail; both are head lines, never text. A message never changes once it is there; reading it only moves it
  from `new/` to `read/`. So each message file is read once (its first 80 KB). Each agent's `new/`
  is listed on every poll; `read/` and `mail/` again when their own times move, when a message left
  `new/`, and at least every 10 s (a folder's times can stay the same for a while after a change). `agents` are the mail folders
  plus the agents in `.relay/agents.json`: `name` from `name.txt` (≤1 KB), else from
  `agents.json`; `unread` counts every file in `new/`, `since` is the oldest one's time; `wakes` is
  true when the relay wakes it. `tool` is the AI tool of the session it wakes, from the entry's
  `tool` (trimmed, small letters; none or empty means `codex`, so a mailbox from before tools came
  reads as it always did; a made-up one is clipped to 20 characters), and `sessionKey` is that
  session's tile key, `<tool>:<id>`, for `claude`, `codex` and `gemini`, else `null` (a tool Pleni
  does not know is never a session). A Claude Code or Gemini CLI agent's id is its `session_id`; a
  Codex agent's is `thread_id` (kept current when the relay follows a newer thread with the same
  name), else `session_id`. `threadId` is the Codex thread (`null` for any other tool, and for a
  Codex agent without one). `.relay/codex.json`'s `mail_name` adds the planner as an agent under
  its mail name's key (`Orchestrator` → `orchestrator`, made as `agent-mail.ps1` makes a key) with
  `wakes: true`, `tool: 'codex'` and its `thread_id`, unless an agent in `agents.json` already has
  that key. `messages` are the newest 100
  unread and the newest 30 read for each agent, unread ones first when there are more than 300:
  `to` is the folder's key, `from` the sender's key (from the file name), `fromName` the `From:`
  line (≤80 chars), `at` the time in the file name, `text` the message after the head (≤1000
  chars, line breaks kept, only with snippets, else `null`), and `fromBox` the `Box:` line when it
  is a box id (1 to 40 small letters, digits or hyphens, starting with a letter or digit; any other value is
  ignored), else the key is not there. A file without a head is all text.

### HQ: one folder that lists project mailboxes

The relay can run several projects with one planner, the **orchestrator** (`relay/README.md`, "Run
several projects (HQ)"). **HQ** is a mailbox whose `bin/relay-settings.json` has `"role": "hq"` and
`"projects": [{ "id", "name", "mailbox" }]`. Each **project mailbox** is a normal mailbox with its own
relay and coordinator (its settings may hold `hq_dir`, which Pleni does not need). HQ's relay alone
wakes the orchestrator, HQ's enrolled Codex thread (`.relay/codex.json`), for new items in HQ or any
project. `sources.mailbox.root` stays one folder: a lone mailbox, as always, or an HQ.

```js
export function createMailboxesSource({ root, settings, now = Date.now, platform = process.platform })
// -> { poll(): MailboxState & { hq }, mail({ keys, all }) }
hq = null | {                                 // null for a lone mailbox
  projects: [{ id, name, mailbox: MailboxState }],   // in HQ's order; each mailbox read on its own
  skipped: [{ entry, id, why }],              // entries Pleni does not read, with a plain reason
}
export function readHqProjects(root, { platform = process.platform, relaySettings } = {})
// -> null | { projects: [{ id, name, root }], skipped: [{ entry, id, why }] }
```

- The store's `mailbox` source is `createMailboxesSource`. It reads the folder with one
  `createMailboxSource` (with `hq: true` when the folder is an HQ), and, in an HQ, each project
  mailbox with one more, kept while the project stays listed. A project mailbox that is missing or
  cannot be read gives that project's `ok: false` and `error` ("Pleni could not find the mailbox
  folder."); HQ and the other projects go on. `relay-settings.json` is read again only when its size
  or times move, so a changed list shows on the next poll.
- `readHqProjects` gives `null` unless `role` is `hq` (any case, as the relay reads it). It checks
  each entry the way the relay does, in order: an object; an `id` of 1–40 small letters, digits or
  `-`, starting with a letter or digit, not `hq` and not taken; a `mailbox` that is a full path (on
  Windows `C:\...` or `\\server\share\...`, elsewhere one that starts with `/`), at most 4096
  characters, with no control character, quote, backtick or one of `% ! ^ & | < > * ?`, that is not
  HQ itself, does not hold HQ, is not inside HQ's own `tasks`, `mail`, `bin`, `tests`, `templates`
  or `.relay` folders, and is not taken. Paths are compared without case on Windows and macOS. HQ's
  `projects` folder is fine: the relay's `-NewProject` makes projects there. A folder that is not
  there is kept (it is that project's error). Pleni reads at most 20 projects. `name` has control
  characters turned into spaces, is trimmed and clipped to 80 characters, and is the id when empty.
  A skipped entry gets a plain `why` and no folder path.
- `mail()` gives the Mail page HQ's mail and every project's, newest first, at most 100, each message
  with `box` (`'hq'` or the project's id) and `boxName`; a project's message ids start with
  `<id>:`. A message that came from another mailbox also has `fromBox` (the `Box:` line). A lone mailbox's messages keep their shape.

## Snapshot (`src/model.js`)

```js
export function buildSnapshot({ now, settings, claude, codex, grok, kimi, gemini, antigravity, mailbox, dismissed, actions, asks, demo })  // any source may be null
Snapshot = {
  version: 1, now,
  demo: boolean,   // true only in the demo, where the Projects page offers no New, Edit or Delete
  sources: { claude: SourceInfo, codex: SourceInfo, grok: SourceInfo, kimi: SourceInfo, gemini: SourceInfo, antigravity: SourceInfo, mailbox: SourceInfo | null },
  nodes: Node[], edges: Edge[], events: Event[], counts: { working, ready, idle, done, error, total },
  attention: [{ id: '<key>|<kind>', key, kind, text, at }],  // at is 0 when unknown
  tasks: null | [MailboxState['tasks'][number] & { box, boxName }],  // every mailbox's; box and boxName: 'hq' and 'HQ' or a project's id and name in an HQ, else null
  boxes?: [{ id, name, root: null, error, project }],  // only for an HQ: HQ first ({ id: 'hq', name: 'HQ' }), then each project mailbox; error: why Pleni cannot read it, else null; project: the name of its tile (null for HQ); never a folder path
  mail: null | { name, unread, lastAt },  // agent mail: the person's mail name, their new mail, the newest message's time
  hiddenSessions: [{ key, title, platform, kind }],  // recent sessions with Role "Hide it": off the map, named in Settings
  projects: [{ id, name, folders: [{ label }], repos: [{ repo, label }] }],  // the Projects page, in projectList order; each folder's short name only, never a folder path (the paths stay in settings)
  actions: { openTerminal: boolean, rollover: boolean, newAgent: boolean, teleport: boolean, send: boolean, answers: boolean, dispatchTask: boolean },  // the page may show each button (window buttons and Send: setting on, Pleni on Windows; answers: on any system; dispatchTask: setting on, false in demo)
  asks: Ask[],  // the questions Pleni holds for the person (src/answers.js), oldest first
  codexCloud: { live: boolean },  // settings.codexCloud.live: the Cloud page lists Codex cloud tasks only while it is true
  toolTiles: boolean,  // settings.toolTiles: the Map's AI tools button is pressed, and the tree has tool tiles
}
SourceInfo = { enabled, ok, error, count }
Node = {
  key, parent, platform: 'human' | 'group' | 'claude' | 'codex' | 'grok' | 'kimi' | 'gemini' | 'antigravity' | 'relay',
  kind: 'person' | 'project' | 'tool' | 'relay' | 'session' | 'agent' | 'reviewer',
  title, subtitle, rank, role, tier: 'senior' | 'junior' | null,
  model, modelLabel, effort, status, startedAt, lastAt, activity, lastText,
  workerType, chosen, // a Claude Code sub-agent's type, and whether its model and effort were chosen for it (Session); else null
  project, entrypoint, hidden, archived,
  projectIds, // ids of the Projects page projects whose folder holds the session's folder, in projectList order; [] for every node that is not a session (you, project tiles, the relay) and for a mailbox worker run (`mailbox:` key)
  memory,   // main Claude Code session or Codex thread: { used, size, percent, squeezes, squeezesAtLeast, squeezedAt }, else null
  rollSoon, // plain reasons it is due for a roll over ('Memory 87% full', 'Squeezed 3 times', '9 days old'), else null
  github,   // 'owner/name' of the GitHub repository the session works in (src/repos.js), else null
  mail,     // agent mail: { name, unread, since, wakes, toYou } for a tile with a mail name, else null
  watched,  // true for a session or a relay whose people[key].watch is true
  answering, // true for a main Claude Code session whose people[key].answer is true
}
Ask = { id, key, on /* the tile it shows on: key, or 'you' when the session is not on the map */, at, until,
        kind: 'question' | 'plan' | 'permission',
        questions?: [{ index, question, header, multiSelect, options: [{ label, description }] }],  // question
        plan?: string,                                                                                // plan
        tool?: string, detail?: string }                                                              // permission
      // the words are there only when content is 'snippets'
Edge = { from, to, kind: 'spawn' | 'mailbox' | 'message' | 'contains', lastDown, lastUp, downLabel, upLabel, active: 'down' | 'up' | 'both' | null }
Event = { at, kind: 'spawn' | 'report' | 'message' | 'mailbox' | 'mail' | 'wake' | 'error', from, to, text }
        // a 'mail' event also has fromName and toName, the mail names, for a side that is not on the map;
        // a 'wake' event (from 'relay') has toName
```

- Tree: `you` (the person, `displayName`) → projects (when `groupBy` is `project`) → top-level
  sessions → sub-agents, recursively. A sub-agent whose parent is not listed hangs under its project.
- AI tool tiles: while `toolTiles` is true, each top-level session hangs under its AI tool's tile,
  `tool:<platform>` (kind `tool`, platform the tool, parent `you`, title "Claude Code", "Codex",
  "Grok", "Kimi Code", "Gemini CLI" or "Antigravity CLI", rank "AI tool", subtitle "N sessions" or "No sessions now"), instead of
  under `you` or its project, so grouping by project waits. A tool has a tile when its source is on
  and found its folder (`SourceInfo.ok`) or has sessions, even when none is listed, and also when
  anything on the map hangs under it. Who reports to whom (below) still wins, so the mailbox chain
  stays planner → relay → coordinator → workers. A `tool:` key is not a node key (`isNodeKey`): a
  tool tile cannot be moved, watched, hidden, named in People, or opened for events.
- Relay and its workers: when the mailbox has relay files, a `relay` node (kind and platform
  `relay`, title "Relay" or the person's label, subtitle the mailbox folder's name, status
  working/idle/error from running, paused and halted) sits between the planner and the coordinator. The relay's worker runs
  (`tasks/<id>/workers/W<n>.run.json`) go under the coordinator; each line lights down when the run
  starts and up when it finishes. A worker's `tool` names the AI tool the run used; with none, it
  counts as `claude`, as older relays started only Claude Code workers. A run whose `session_id`
  names a top-level session of that tool that is not archived is shown as that session
  (`<tool>:<id>`, titled `W<n> · <task>`, role `worker`), so it can be watched and opened like any
  session; an id is never matched in another tool, and a session the person hid stays hidden.
  Other runs (older ones kept no session file) become a session-like node
  `mailbox:<task id>/W<n>` (platform: the run's tool, or `relay`, the mailbox's mark, for a tool
  Pleni does not read; kind `agent`, status from the run, project from its worktree).
- HQ and its project mailboxes ("boxes"): when the mailbox is an HQ, the tree is you → the
  **orchestrator** → HQ's relay (`relay`, titled "HQ relay") and one tile per project → that project's
  relay (`relay:<box>`, titled "<name> relay") → its coordinator → that coordinator's worker runs.
  The orchestrator is the session `relay.plannerKey` names (HQ's `.relay/codex.json`) when it is
  listed, else the planner in Settings, as for a lone mailbox; it is the planner of every project
  mailbox, and is placed the normal way (under you, its AI tool's tile or its project's tile). HQ's
  own coordinator, if any, keeps its place under HQ's relay; HQ keeps the old keys (`relay`,
  `task:<id>`, `mailbox:<task>/W<n>`), and a project's hold its id (`relay:<box>`,
  `task:<box>:<id>`, `mailbox:<box>:<task>/W<n>`). A project's coordinator is the one its relay names
  (`coordinatorKey`), whatever Settings say; Settings' coordinator is HQ's own; a session coordinates
  one mailbox at most. A project's worker runs hang under its coordinator, else its relay, else its
  tile. Each project tile is a kind `project` tile, made whatever `groupBy` says and also with
  `toolTiles`; it hangs under the orchestrator (under you when the orchestrator is not listed), and
  its relay under it, and the person cannot move it. Its name, the first match winning: the
  `projectList` entry whose `name` equals the project's name (ignoring case), then the one whose name
  as a slug (small letters and digits, every other character `-`) equals the project's id, else the
  project's own name; the tile is `project:<that name>`, titled with `projects[name].label` or the
  name. With `groupBy` `project` it is the same tile a folder of that name would get, and a session
  in a linked `projectList` project (its `projectIds`) hangs under it too. A project mailbox that
  cannot be read keeps its tile, with its `boxes[].error`. A loop the person makes (the orchestrator
  under its own project, say) is broken as usual: the first tile of the loop goes to its home, and
  under you when its home is in the loop too.
- Roll over soon: `memory.percent` is `round(used / size × 100)` (at most 100), null while `size` is
  unknown. `rollSoon` lists, in this order, `Memory N% full` when `percent ≥ rollSoon.memoryPercent`,
  `Squeezed once`, `twice` or `N times` (`… or more` when `squeezesAtLeast`) when
  `squeezes ≥ rollSoon.squeezes`, and `N days old` when whole days since `startedAt` reach
  `rollSoon.days`; a limit of 0 is off. Only main sessions (kind `session`) with a `context` get
  `memory` and `rollSoon`; other nodes get null.
- Hidden sessions: a session whose `people[key].role` is `hidden` is left off the map. The ones that
  would otherwise be listed (recent, not archived) are in `hiddenSessions`, by title, so the page
  can count them and Settings can name them.
- Who reports to whom, strongest first: the person's choice (`people[key].reportsTo`, set by the
  Reports to menu or by dragging a tile), the mailbox (planner → relay → coordinator → its workers:
  fixed links, like a helper under the session that started it), a chain rule, and last the parent
  the session files give. The relay carries the coordinator's work to and from the boss the relay
  reports to, so a coordinator put right under that same boss (a person's choice made before the
  relay had a tile, say) goes under the relay instead. Names are looked up whole first: "Sergeant
  Claude" finds "**Sergeant Claude" (marks around a name ignored) before "Sergeant Claude Code";
  then the newest wins. The mailbox planner is never the coordinator itself. Every node gets
  `placement`: `'manual'`, `'rule'` or `'auto'`, and `named` (it has a real name). Hand-off
  directions follow the map as drawn, so a report to a boss a session was moved under lights that
  line upward. A message between tiles not joined by a tree line gets a `message` edge of its own
  while it is active.
- Chain of command: a `chain` rule whose `match` is in a session's name (its title or the
  person's label for it, ignoring case) puts it under the newest listed session (by `lastAt`) whose
  title contains `reportsTo`, or under the person for `'you'`; its `role` sets the rank. Matching
  by name means a rule follows a role when a new thread takes it over. Without a rule, the mailbox
  coordinator hangs under the mailbox planner (both may be given by key or by name), and otherwise
  the parent the session files give is kept. A rule whose boss is not listed changes nothing, and
  loops are broken. When the coordinator hangs under its planner, the tree line and the mailbox
  line are one `mailbox` edge.
- Project name: the last segment of `cwd`, except inside a worktrees folder (`/_worktrees/`,
  `/.codex/worktrees/<id>/`, `/.claude/worktrees/`) where it is the repository folder name. For
  `/_worktrees/<name>`, Pleni reads that worktree's `.git` pointer file (only on a local drive, only
  when it is a file of at most 4 KB; cached) and takes the repository name from its `gitdir:` line.
  Settings `projects[name].label` renames, `hidden` hides.
- Project membership (`projectIds`): `inFolder(cwd, folder, platform = process.platform)` is true
  when `cwd` is the folder or inside it. Both paths are tidied first: trimmed, a `\\?\` or
  `\\?\UNC\` prefix dropped like `projectName` does, backslashes turned into `/`, repeated `/`
  collapsed, a trailing `/` dropped (a bare root such as `/` or `C:/` stays). Case is ignored on
  Windows and macOS and for any path that starts with a drive letter, and kept otherwise. `/a/app`
  does not hold `/a/apple`. A session's `projectIds` are the ids of all projects with a folder
  that holds its `cwd`, in `projectList` order, each id once however many of its folders match. A
  `<repo>/.claude/worktrees/<name>` folder is inside its repository, so it matches as it is. A
  `<home>/.codex/worktrees/<id>/<repo>` or `<anywhere>/_worktrees/<name>` folder is not: Pleni
  reads its `.git` file (`gitdir: <repo>/.git/worktrees/<name>`, with the same care as the
  `_worktrees` name above: local drives only, `stat` first, at most 4 KB, cached, never throws)
  and the project matches when that repository folder is inside one of the project's folders. When
  the file cannot be read, the worktree matches a project with a folder whose last part equals the
  worktree's repository name (`projectName(cwd)`), compared with the same case rule. A session
  with no `cwd` takes the `projectIds` of its parent session once the tree is built. Every other
  node has `projectIds: []`, so all nodes have the same shape.
- GitHub repository (`github`): `githubRepo(cwd)` in `src/repos.js` climbs from the session's
  folder (at most 16 folders, local drives only) to the first `.git`. A folder's git settings are
  `.git/config`; a worktree's `.git` file (at most 4 KB) points to its git folder, whose
  `commondir` file (at most 4 KB) points to the shared one. From the config file (at most 64 KB)
  Pleni takes only the `url` of `[remote "origin"]`, else of the first remote. `parseRemote` reads
  `https://`, `http://`, `ssh://`, `git://` and `user@host:owner/name` forms and keeps only the host,
  owner and name, never a login or token. Only github.com (also `www.` and `ssh.`) counts. Answers
  are kept for a minute (at most 500). The demo names its repositories itself (`raw.github`, only
  `owner/name`). These and the `_worktrees` pointer above are the only files Pleni reads inside a
  project folder, and `docs/privacy.md` lists them.
- Listed sessions: active within `recentHours`, not archived, role not `hidden`, reviewers only with
  `showReviewers`. A quiet coordinator or superintendent (a Codex registry role) stays listed while a
  chain rule names it or a listed session hangs under it in the session files; the Codex source keeps
  following registered coordinators however old their files are. Chain rules never move a helper a
  session started itself (`spawned`).
- Edges: `contains` (person → project → session), `spawn` (parent → sub-agent, from links),
  `mailbox` (planner → coordinator, from mailbox events, when both nodes are listed; the coordinator
  defaults to `relay.coordinatorKey`), and `message` (between tiles that no tree line joins, only
  while active). `active` is set when `lastDown`/`lastUp` is within `PULSE_MS = 120000`. Each
  mailbox lights its own `mailbox` lines with its own events: planner → relay → coordinator, where
  the planner → relay part follows the tree lines when the planner is above the relay (a project
  mailbox's runs orchestrator → project tile → `relay:<box>`), else is one line of its own.
- Agent mail: each mail name (an agent's key) is matched to a tile: the person (`you`) for the
  key of `mail.owner`, `owner`, or the key of `displayName`; else the session the relay wakes for
  it, when listed: the agent's `sessionKey` (a Claude Code, Codex or Gemini CLI session; any other
  key is ignored), else `codex:<threadId>` for an agent with no `sessionKey` field, no tool or Codex
  (an older snapshot); else the newest listed session (by `lastAt`) whose
  title, or the name the person gave it, has that same key. A tile with a mail name gets
  `mail = { name, unread, since, wakes, toYou }`: `toYou` counts the unread messages it sent the
  person; a tile with two names adds them up. Mail the person marked as read on the Mail page
  (`you|mailread` in the dismissed notices) no longer counts in `unread`, `toYou`, Needs you or
  `snapshot.mail.unread`, though its file stays in `new/`. Every message whose sender and receiver are both
  session tiles lights the line between them like a hand-off: along the tree lines, down when the
  receiver is below the sender and up when it is above; otherwise one `message` line for the two
  tiles (from the one whose key sorts first, `down` when that one sent it). Mail between the
  person and a session tile lights a line from `you` to that tile, `down` when the person sent it
  (the tree line itself, a `contains` edge, when the session hangs right under the person). A
  message never dims a line something newer lit. In an HQ, each mailbox's mail names are its own
  (the same name in two mailboxes can be two tiles), and the person's mail from all of them adds up
  in `you.mail`, `snapshot.mail` and the `mail` notices. A message with a `fromBox` that names
  another mailbox of the snapshot finds its sender among that mailbox's agents first (so mail a
  project's agent sends HQ's orchestrator lights the line from that agent's tile), else among the
  agents of the mailbox it is in.
- Relay wakes: `relay.wakes` comes from the relay's `state.json` (`mail_dispatches`: `agent`,
  `name`, `state`, `items`, `started_utc` and `finished_utc` in seconds). Each wake of an agent on
  the map lights the line from the relay to it, labelled "Woke it to read N new messages": along
  the tree when one is above the other, else a `message` line from the relay. Each wake is a
  `wake` event ("To read N new messages."); an agent not on the map has `to: null` and its
  `toName`. In an HQ, each relay lights its own wakes, and HQ's relay also its wakes of the
  orchestrator (`planner: true`): the line between HQ's relay and the Codex thread it woke
  (`codex:<threadId>`, else the orchestrator), labelled "Woke it to check N new items", and a `wake`
  event ("To check N new items.", `toName` "the orchestrator"), even without agent mail. The label is
  the message as a snippet (≤120 chars, only with snippets). Each message with a side on the map is a `mail` event (`text` ≤280 chars, only with
  snippets); a side not on the map is `null`, and `fromName` and `toName` still name it.
- Ranks: `plain` — the person shows only `displayName`, session "Lead", sub-agent "Agent",
  reviewer "Reviewer", and a session with the role superintendent or coordinator "Superintendent"
  or "Coordinator"; `military` — person "General", superintendent "Colonel", coordinator and lead
  "Sergeant", senior-tier agent "Specialist", other agent "Private"; `company` — person "Owner",
  superintendent "Vice President", coordinator "Manager", lead "Supervisor", agent "Worker". Roles come
  from `people[key].role`, else top-level sessions are `lead` and sub-agents `worker`; a relay
  worker shown as its own session is `worker`. Tier comes from
  `modelTiers`: an exact model name in either list wins (so `gpt-6.1-sol` can be senior while the word
  `sol` is junior), then whole-word matches, senior words first. The Settings page lists the models
  in use with a rank menu that writes exact names.
- `modelLabel`: a short readable name (`claude-opus-5-5` → "Opus 5.5", `gpt-6.1-sol` → "GPT-6.1 Sol").
- Sorting: children by title (locale compare), then key. Never by activity.
- Held questions (`asks`, from `src/answers.js`): each becomes an `Ask`, and the oldest of each
  session an attention item of kind `ask` on its tile (on `you` when the session is not on the
  map): "<name> asks you: <first question>", "<name> wants you to approve a plan." or "<name> asks
  to use <tool>.". It cannot be dismissed; it goes away when the person answers or gives it back,
  or when the time runs out.
- Attention ("Needs you"), by `kind`: `needs` (a session asks something), `error` (a session
  stopped with an error), `question` and `review` (mailbox tasks, keyed `task:<id>`, or
  `task:<box>:<id>` in a project mailbox); from each mailbox, `note` (the newest `NEEDS-<NAME>.md`
  note, on the coordinator's tile, else, in an HQ, on its relay's, else the person's), and on its
  relay tile `alert` (the newest relay alert), `halted` (instead of `alert`, with the reason and what
  to run) and `paused` (`at` is when it paused). In an HQ each of these names its mailbox: "The Notes
  relay is paused…", "…run bridge-relay.ps1 -ClearHalt in its mailbox folder.", "New note for you
  in NEEDS-ADA.md (Notes): …", "Split the service (Notes) has a question…"; a lone mailbox's say
  what they always said. Two notices with one id (two mailboxes' notes on `you`, say) show once, the
  newest. `note` and `alert` count only within `recentHours`. `mail` is unread agent mail for the
  person, one notice for each sender tile ("Sergeant Ada sent you 2 messages. The newest: …", the
  newest message only with snippets); senders not on the map share one notice on `you`. It stays,
  however old, until the person reads the mail (it moves to `read/`) or dismisses it. `stopped` is for a watched tile: a
  session that is not working, not asking and not in error, whose own `lastAt` is at least
  `alerts.stoppedMinutes` old, or a relay whose `state.json` is that old ("…so nothing wakes the
  coordinator", in an HQ "the orchestrator" for HQ's relay and "its coordinator" for a project's;
  any relay tile can be watched). A tile's `lastAt` also
  counts the work of the tiles below it, so the session's own time is used. Mailbox worker runs
  (`mailbox:` keys) cannot be watched. The snapshot is rebuilt on each poll with the current time,
  so a `stopped` notice appears without any file changing.

## Store (`src/store.js`)

```js
export function createStore({ settings, roots, demo = false, now = Date.now, stateDir = null, platform = process.platform })
// -> { snapshot(): Snapshot, detail(key, since), reload(settings, roots), close(), dismiss(id, at),
//      session(key): { id, cwd, status, entrypoint, kind, title, titleSource, model, effort, mode } | null, setAsks(list), demo: boolean }
```

Creates the enabled sources (or the demo source), polls at most every 2 s on demand, caches the
snapshot with its JSON and its ETag, and rebuilds when settings change. Its `mailbox` source is
`createMailboxesSource` (a lone mailbox or an HQ). `detail` answers `{ events: [], next: null }` for
a relay (`relay`, `relay:<box>`) and a worker run (`mailbox:` keys): they keep no session file. `snapshot().actions.openTerminal` is `settings.actions.openTerminal` and `platform === 'win32'`, and `actions.rollover`,
`actions.newAgent`, `actions.teleport` and `actions.send` the same for their settings,
`actions.answers` is `settings.actions.answers` on any system, and `actions.dispatchTask` is
`settings.actions.dispatchTask && !demo` on any system. `setAsks(list)` takes the questions the
server holds (`createAsks().list()`) and drops the cached snapshot, so the next one shows them. `session(key)` gives what the newest poll knows
about a top-level Claude Code session or a Codex thread (`{ id, cwd, status, entrypoint, kind,
title, titleSource, model, effort, mode }`) for Open in PowerShell, Roll over, New agent and Send, and
`null` for anything else and in the demo. The ETag is
`snapshotTag(snapshot)` from `src/model.js`: `W/"<sha1 of the JSON with now set to 0>"`. `now`
changes on every build, and the page needs it only to allow for a clock difference, so a snapshot
that changed only its time keeps its ETag and the page's poll gets `304`.

## Open in PowerShell (`src/open.js`)

The one action Pleni takes. It is off until the person turns it on (`actions.openTerminal`), works
only on Windows for now, and the server allows it for any authenticated `controlSession`. Pleni
starts the window on this computer and nothing else: whatever is typed there comes from the person.

```js
export async function openSession({ key, settings, roots, store, limits, platform, env, home, spawn, now, isAlive, isLocked, processStarts })
// -> { ok: true } | { ok: false, status, error }   (error is a plain sentence from OPEN_MESSAGES)
export function openProblem(session, processes)          // Claude Code: plain reason it is unsafe, or null
export function codexProblem(session, locked)            // Codex: plain reason it is unsafe, or null
export function claudeProcesses(root, sessionId, isAlive) // -> [{ pid, kind, status, entrypoint, writtenAt }]
export async function confirmProcesses(found, processStarts) // -> the ones whose process really wrote the file
export function windowsProcessStarts(pids, { systemRoot, execFile }) // -> Promise<Map<pid, ms | null>>
export function codexThreadLocked(root, threadId)        // -> true while another program writes the thread
export function powershellCommand(tool, id, systemRoot)  // -> { file, args }
export function toolEnv(tool, env, root, home, platform) // -> env for the window
export function openLimits()                              // -> { take(key, now): reason | null }
```

- What can be opened: `claude:<session id>` or `codex:<thread id>` (a lower-case UUID). A Codex
  helper is a thread of its own that Codex can resume by itself, so it opens itself. A Claude Code
  helper lives inside its session's process: its key gets "open the session that started it". A
  Codex automatic reviewer is refused, and any other key gets "only Claude Code and Codex
  sessions". The demo has nothing to open. The session must be on the map, and
  `store.session(key)` must know its folder.
- The folder must be an existing absolute directory, and not a network path (`\\server\share`):
  cmd.exe cannot start there and would fall back to the Windows folder.
- **One writer per conversation (Claude Code).** Two processes writing one transcript mix it up. A
  session whose newest records come from the Claude desktop app or VS Code (`entrypoint`
  `claude-desktop` or `claude-vscode`) is refused with "open it there": those apps may hold a
  session open without a file Pleni can see. Claude Code keeps a small file per running process in
  `<root>/sessions/<pid>.json` (`pid`, `sessionId`, `kind`: `'interactive'` or `'background'`,
  `status`, `entrypoint`; files at most 64 KB, at most 500 read). Pleni reads them only when asked
  to open, and counts a file only while its process number is in use (signal 0; `EPERM` counts as
  in use). A file can outlive its process: a window closed with its X ends Claude Code before it
  removes the file, and Windows soon gives the number to another program. So `confirmProcesses`
  then asks when each such process started (`windowsProcessStarts`: one hidden
  `powershell.exe -NoProfile -NonInteractive` running `Get-Process -Id <numbers>`, with only whole
  numbers in the command, started in `%SystemRoot%`, 15 s at most), and keeps a file only while
  its process started no later than the file last changed (2 s allowed for clocks). A process
  Windows will not describe, or one that is gone, does not count; if the question cannot be asked
  at all, every file counts. A live process of any kind but `'background'` refuses: "open in
  another window" when its `entrypoint` is `cli` (a terminal), else "busy in another program". A
  session that is `working` with no live process (a `claude -p` script, or another app) refuses
  ("try again when it finishes"). A live background session is allowed: `claude --resume` shows
  that running session live (Claude Code 2.1.285 or newer).
- **One writer per thread (Codex).** Codex itself lets one program write a thread at a time: while
  it writes, it holds an operating-system lock on `<root>/thread-writer-locks/<thread id>.lock`
  (no contents), and a second program gets "thread … already has an active writer". Pleni checks
  first, so the person gets a plain answer instead of an error in a new window: it opens that one
  file read-only and reads one byte. Windows refuses the read while another program holds the
  lock (`EBUSY`, `EACCES` or `EPERM`), which refuses ("another Codex program has this thread open,
  most likely the Codex app"). A missing file counts as free. A thread that is `working` refuses
  ("try again when it finishes").
- **Limits** (`openLimits`): one window per session every 10 seconds, and 10 a minute in all. The
  limit is taken after every other check, and `take` checks and records in one step, so two quick
  clicks cannot both get through, and a refusal does not use up the next try.
- **The command.** `cmd.exe /d /s /c "start "<title>" "<powershell.exe>" -NoExit -NoLogo -Command
  "<resume> '<id>'""`, where `<title>` and `<resume>` are `Claude Code` and `claude --resume`, or
  `Codex` and `codex resume`. It is spawned with `cwd` set to the session's folder, `detached` (so
  cmd.exe gets no console window; `start` opens PowerShell in a new one), `stdio: 'ignore'`,
  `windowsHide: false` (a hidden start could hide the new window too) and
  `windowsVerbatimArguments`. Both programs are named by their full path under `%SystemRoot%`, used
  only when it is a plain folder such as `C:\Windows` (else `C:\Windows` itself). So a program with
  the same name in the session's folder never runs instead, and nothing in the line can be read as
  a second command: every part is fixed except the id, which is checked. The answer comes when
  cmd.exe has started.
- **The tool's folder** (`toolEnv`): `claude` looks in `$CLAUDE_CONFIG_DIR`, else `~/.claude`, and
  `codex` in `$CODEX_HOME`, else `~/.codex`. When Pleni reads a tool from another folder, the window
  gets that variable set to it; otherwise the environment is passed on unchanged, because naming
  Claude Code's usual folder there is not the same as leaving it unset.

## Roll over (`src/rollover.js`)

Starts a fresh session that takes over from a long one, so the work stays quick and costs less. It
is off until the person turns it on (`actions.rollover`), works only on Windows for now, and the
server allows it for any authenticated `controlSession`. It has two steps, each a PowerShell
window the person sees. Unlike Open in PowerShell, each window sends one message, but only a fixed
one that Pleni builds from the session's own name and that the page shows before the click.

```js
export function rolloverPlan(tool, session)   // -> { name, problem, file, ask, start, rename, carry }
export function carryOver(tool, session)       // -> { model, effort, mode }, each null unless plain
export function rolloverInfo({ key, settings, store, platform, stat }) // -> { ok: true, info: { ...plan, handoffAt } } | { ok: false, status, error }
export async function rollover({ key, step, name, settings, roots, store, limits, platform, env, home, spawn, now, isAlive, isLocked, processStarts })
// -> { ok: true } | { ok: false, status, error }   (error is a plain sentence)
export function ownName(tool, session)         // the name the tool keeps for the session, or null
export function nameProblem(name)              // why the name cannot go on a command line, or null
export function handoffFile(name)              // 'HANDOFF-<name in lower case, a-z0-9 and dashes, ≤40>.md'
export function askText(file), startText(name, file)
export function claudeRollProblem(step, session, processes), codexRollProblem(step, session, locked)
export function rollCommand(tool, step, { id, name, text }, systemRoot) // -> { file, args }
```

- **What can be rolled over:** a main session on the map: `claude:<session id>` or
  `codex:<thread id>` with kind `session` (not a helper or a reviewer), and not in the demo. It
  needs a name the person gave it, because the new session takes that name and the relay and
  chain rules find sessions by name: a Claude Code `custom-title` or `agent-name` record (from
  `/rename` or `--name`), or a Codex `session_index.jsonl` thread name. A title the tool made up
  (`ai-title`) does not count. The name must be at most 80 characters of letters, digits, spaces
  and `. _ - # + * ,`, start with a letter, a digit or `*`, and hold a letter or digit: these marks
  are plain text to cmd.exe inside double quotes, to PowerShell inside single quotes, and to the
  `.cmd` files npm makes. Otherwise the page says how to rename it.
- **The handoff note** is `handoffFile(name)` in the session's own folder, for example
  `HANDOFF-sergeant-ada.md`. The old session writes it; Pleni never writes or reads it, and only
  asks for its time (`handoffAt`, from `fs.statSync`, a file only) so the page can say it is there.
- **The messages** (letters, digits, spaces and `. _ - # + * , :` only, checked again in
  `rollCommand`):
  - ask: `Pleni roll over: a new session will take over your work. Write a handoff note for it in
    <file> in this folder. Say what work is open and where it stands, what waits on whom, and what
    else it must know. Copy in every standing instruction you were given and still follow, such as
    how to report, how to pick a model and effort, and what you may and may not do. Do not commit
    the file. Then stop.`
  - start: `Pleni roll over: you take over from the last session named <name>. First read <file>
    in this folder, and follow the standing instructions in it. Then say in one line that you are
    ready.`
- **What carries over** (`carryOver`): the old session's model (letters, digits and `. _ -`, at
  most 80), its effort (Claude Code: low, medium, high, xhigh, max; Codex: minimal, low, medium,
  high, xhigh), and for Claude Code its newest permission mode when it is acceptEdits, auto,
  bypassPermissions, dontAsk or plan (the normal mode needs no flag). Anything else is left out.
  Codex keeps its permissions in its own settings, which the new thread reads anyway.
- **The commands**, in the same `cmd.exe /d /s /c "start "<title>" "<powershell.exe>" -NoExit
  -NoLogo -Command "<run>""` line as Open in PowerShell, spawned the same way in the session's
  folder with `toolEnv`:
  - ask: `claude --resume '<id>' '<ask>'`, or `codex resume '<id>' '<ask>'`;
  - start: `claude --name '<name>' [--model '<model>'] [--effort <effort>] [--permission-mode
    <mode>] '<start>'`, or `codex [-m '<model>'] [-c model_reasoning_effort=<effort>] '<start>'`.
    Codex cannot name a thread when it starts, so the page shows `/rename <name>` for the person to
    type in the new window. The page's note says what the new session starts with.
- **One writer.** Asking resumes the old session, so it follows Open in PowerShell's checks
  (`openProblem`, `codexProblem`), except that a live Claude Code background session is refused too:
  the message must not land in a turn that is already running. A Claude desktop app or VS Code
  session, and a Codex thread another program holds (most likely the Codex app), get "copy the
  message and paste it there". Starting needs the old Claude Code session closed (no live process
  of any kind, and not `working`): Claude Code gives a new session another name while one with the
  same name still runs. A Codex thread only needs to not be `working`, because the Codex app holds
  every thread it has opened.
- **The name the page showed.** The step request carries the name; if the session's name changed
  since, nothing starts ("look at the steps again"), so the message sent is the one the person saw.
- **Limits** are Open in PowerShell's (`openLimits`, shared): asking takes the session's own
  "just opened" slot, starting takes `start:<key>`.

## New agent (`src/newagent.js`)

Starts a new Claude Code session or Codex thread in a PowerShell window, in the folder of a session
on the map, so a team can grow from Pleni. It is off until the person turns it on
(`actions.newAgent`), works only on Windows for now, and the server allows it for any
authenticated `controlSession`. Pleni sends nothing: the person types the first message in the window.

```js
export async function newAgent({ from, tool, name, settings, roots, store, limits, platform, env, home, spawn, now })
// -> { ok: true } | { ok: false, status, error }   (error is a plain sentence)
export function cleanName(name)            // spaces squeezed and trimmed; '' for a non-string
export function newNameProblem(name)       // why the name cannot be used, or null
export function takenMessage(name)         // the refusal for a name a session on the map has
export function newAgentCommand(tool, name, systemRoot) // -> { file, args }
```

- **Where:** `from` is a session on the map, `claude:<session id>` or `codex:<thread id>` (a main
  Claude Code session, or any Codex thread but a reviewer), not in the demo. The new agent works in
  that session's folder (`store.session(from).cwd`, checked with `folderProblem`), so the page never
  sends or needs a path. `tool` is `claude` or `codex`, whatever tool `from` is.
- **The name** is needed: `cleanName(name)` must pass Roll over's name rule (`nameFits`: at most 80
  characters of letters, digits, spaces and `. _ - # + * ,`, starting with a letter, a digit or
  `*`). No Claude Code or Codex tile on the map may have the same name, ignoring case and extra
  spaces, because Pleni and the relay find agents by name; Roll over is the way to replace one.
- **The command**, in Open in PowerShell's `cmd.exe /d /s /c "start "<title>" "<powershell.exe>"
  -NoExit -NoLogo -Command "<run>""` line, spawned the same way in the folder with `toolEnv` for the
  new agent's tool: `claude --name '<name>'`, or `codex`. Codex cannot name a thread when it
  starts, so the page shows `/rename <name>` for the person to type after the first message.
- **Limits** are Open in PowerShell's (`openLimits`, shared), with the slot `new:<from>`: a second
  click from the same side panel within a few seconds starts nothing.
- **Bring a cloud session here** (`teleport({ from, settings, roots, store, limits, platform, env,
  home, spawn, now })`, `teleportCommand(systemRoot)`): off until `actions.teleport`. `from` must be
  a main Claude Code session on the map (`claude:<session id>`, kind `session`), not in the demo,
  with a folder `folderProblem` accepts. The window runs `claude --teleport` in that folder with
  `toolEnv('claude', …)`; Claude Code lists the person's claude.ai cloud sessions there and checks
  its own needs (the same repository, no unsaved changes, the session's branch pushed). Limits:
  `openLimits`, slot `teleport:<from>`.

## Send a message (`src/send.js`)

The person types a message to a Claude Code session or Codex thread in its side panel, and Pleni
sends it as if the person typed it in the session. It is off until the person turns it on
(`actions.send`), works only on Windows for now, and the server allows it for any authenticated
`controlSession`. For each message Pleni starts the session's own program once, hidden, in the
session's folder, and hands it the message on its standard input. The answer is written to the
session's own file, where Pleni reads it like any other turn.

```js
export function createSender({ spawn, now, isAlive, isLocked, processStarts, findProgram })
// -> { info({ key, settings, store, platform }), send({ key, text, id, settings, roots, store, logFile, platform, env, home }),
//      running(key), waiting() }
export function sendHead(key, settings, store, platform)   // the switch, Windows, a main session on the map, not the demo
export function claudeSendProblem(session, processes), codexSendProblem(session, locked)
export function cleanMessage(text), messageProblem(text)
export function sendArgs(tool, id, mode)                   // -> the program's words after its own
export function findTool(tool, { env, platform, home, isFile, node }) // -> { file, args } | null
export function claudeOutcome(text, code, sessionId)       // -> { ok, code, otherSession }
export function sendMode(settings), sendLogFile(settingsPath)
export const SEND_MESSAGES, SEND_MODES /* ['read', 'edit'] */, MAX_TEXT /* 8000 */, MAX_RUNNING /* 3 */
```

- **What can get a message:** a main session on the map, `claude:<session id>` or `codex:<thread
  id>` with kind `session` (not a helper or a reviewer), not in the demo, with a folder
  `folderProblem` accepts.
- **The message** is a string, trimmed, with `\r\n` and `\r` made `\n`: 1 to 8,000 characters,
  well formed, with no control characters but tabs and line breaks. The page makes a one-time `id`
  for each message (`[A-Za-z0-9_-]{16,64}`); an `id` sent in the last 10 minutes is answered
  `{ ok: true, repeat: true }` and nothing is sent again.
- **No two writers.** The same rule as Roll over's ask step: a Claude Code session from the Claude
  desktop app or VS Code is refused ("send it there"), and so is one that any live Claude Code
  process has open (`claudeProcesses` and `confirmProcesses`, background sessions included), or
  that is `working`. A Codex thread another program holds (`codexThreadLocked`, most likely the
  Codex app) or that is `working` is refused. While a sent turn runs, its command line holds the
  session id, so the mailbox relay waits for it too.
- **The command** (`sendArgs`), spawned without a shell, with `cwd` the session's folder, `env` from
  `toolEnv`, `windowsHide: true` and `detached: true` (a sent turn goes on if Pleni stops):
  - Claude Code: `claude -p --resume <id> --output-format json --permission-mode dontAsk`, or
    `acceptEdits` when `send.mode` is `edit`;
  - Codex: `codex exec --skip-git-repo-check --sandbox read-only resume <id> -`, or
    `workspace-write` when `send.mode` is `edit`.
  `dontAsk` and `read-only` let a turn read files and answer; anything that would need the person's
  yes is turned down. `edit` lets it change files in its folder too. What the session's own
  settings forbid stays forbidden; Pleni never offers a mode that skips every check. `--sandbox`
  comes before `resume`, where Codex reads it, and is given on every message, because a resumed
  thread does not keep its sandbox. On Windows, Codex lets a turn change files only when its own
  Windows sandbox is set up; without it, `workspace-write` stays read-only. `codex exec` never asks
  a person for approval, so a Codex turn never waits for one.
- **Finding the program** (`findTool`): `claude.exe` or `codex.exe` in an absolute, local folder on
  `PATH` (never the current folder or a network share; their installers and WinGet put them there);
  else, in a `PATH` folder that holds npm's `claude.cmd` or `codex.cmd`, its package's
  `bin\claude.exe`, or `cli-wrapper.cjs` or `cli.js` (Claude Code), or `bin\codex.js` (Codex, which
  finds and runs the real `codex.exe` with the same standard input), run by Pleni's own Node.js;
  else `%USERPROFILE%\.local\bin\claude.exe` or `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`.
  A program file must be at least 64 KB: npm's Claude Code package holds a stand-in of a few hundred
  bytes until its install step puts the real `claude.exe` there. Where it was found is kept for a
  minute. Pleni never runs npm's `.cmd` files, which would need a shell.
- **The outcome.** Claude Code's standard output is read only for its one `result` line at the end
  (at most 1 MB): `is_error`, `subtype` and `session_id`, never the answer text. Codex's output is
  not read: its exit code says how the turn ended. Standard error is not read.
- **Limits:** one sent turn at a time per session, `MAX_RUNNING` (3) at once in all, a new message
  to the same session at most every 5 seconds, and 6 messages a minute in all. The limit is taken
  after every other check.
- **The record** (`sent.jsonl` next to the settings, `sendLogFile`): one line when a message goes
  out (`at`, `key`, `tool`, `mode`, `chars`) and one when its turn ends (`endedAt`, `ok`, `code`),
  the newest 500 lines kept. Never the message or the answer.
- `info` answers what the page shows before a send, without looking at running programs:
  `{ problem, running, last: { at, endedAt, ok } | null, mode }`, where `problem` is a plain reason
  a message cannot go out now (the desktop app or VS Code, or `working`, or Pleni still waiting for
  the last one).

## Answer questions (`src/answers.js`)

A Claude Code session asks Pleni before it asks the person, so a question (`AskUserQuestion`), a
plan to approve (`ExitPlanMode`) or a permission prompt can be answered on the Pleni page. It works
through Claude Code's hooks, which call a web address on this computer and wait for the answer.
Everything below was checked against Claude Code 2.1.307, in a real window and with `claude -p`.

- **In a session's window**, a question waits in Pleni only: the window shows "running PreToolUse
  hook" until Pleni answers or gives it back, and then shows the question itself. A plan or a "may
  I?" prompt shows in both places at once, and the first answer counts.
- **In a turn without a window** (`claude -p`, as Send runs), Claude Code turns questions and plans
  off, so only "may I?" prompts come, and none in "don't ask" mode (Send's "Read files and answer"),
  where Claude Code refuses at once without calling the hook. In other modes, a prompt nobody
  decides is refused.

```js
export function loadOrCreateHookKey(file), hookKeyFile(settingsPath), hookKeyMatches(sent, key)
export function pleniHook(port, secret), pleniEntries(port, secret), isPleniHook(hook), hookUrl(port)
export function readHookSetup({ root, port, secret })  // -> { ok, error, file, found, connected, stale, lines }
export function withPleniHooks(settings, add)           // -> the settings with Pleni's hooks taken out (and `add` put in), or null
export function createHookSaver({ now })                // -> { connect({ root, backupDir, port, secret }), disconnect({ root, backupDir }) }
export function askView(input), askKey(input)           // -> what the page shows for a hook call, and its session's node key
export function hookAnswer(input, view, answer)         // -> { body } for the hook, or { error }
export function createAsks({ now, onChange, setTimer, clearTimer }) // -> { hold, answer, release, settle, list, close, size }
export const HOOK_PATH /* '/api/hook' */, HOOK_HEADER /* 'X-Pleni-Hook' */, NO_DECISION, MAX_ASKS /* 20 */, ANSWER_MESSAGES
export const QUESTION_TOOL /* 'AskUserQuestion' */, PLAN_TOOL /* 'ExitPlanMode' */
```

- **The secret** (`hook-key` next to the settings file, 32 random bytes, file mode 0600): made once,
  and again when it is missing or damaged (then Settings says to connect again). Only a hook call
  that carries it in `X-Pleni-Hook` (compared in constant time) is answered.
- **Connect** (`createHookSaver().connect`) adds two entries to the `hooks` of Claude Code's
  `settings.json` (the root `resolveRoots` gives): `PreToolUse` with matcher `AskUserQuestion`, and
  `PermissionRequest` with matcher `*` (plans and every other prompt), each with one hook
  `{ type: 'http', url: 'http://127.0.0.1:<port>/api/hook', timeout: 3900, headers: { 'X-Pleni-Hook':
  <secret> } }`. `<port>` is the port the request came in on. Every other hook, and every other key
  in the file, stays as it was (`withPleniHooks` takes out only hooks `isPleniHook` knows: an http
  hook to `127.0.0.1:<port>/api/hook` with Pleni's header, also when it shares an entry with the
  person's own). **Disconnect** takes Pleni's hooks out again. Both work like Save to Claude Code on
  the Models page: a hooks block that is not plain lists of objects refuses (`409`), the old file is
  copied into the `backups` folder first (`claude-settings-<time>.json`), the file is checked once
  more against the bytes Pleni read and written through a temp file, with its old indent, line
  breaks and BOM, and at most 10 changes a minute. A missing file is made with only the hooks.
- **`readHookSetup`**: `connected` when both events have exactly one Pleni hook, to this port, with
  this secret; `stale` when Pleni hooks are there but not those (another port, an old secret):
  Connect again replaces them. `lines` is the hooks block with `<secret>` in place of the secret,
  for the page to show before Connect.
- **Which calls Pleni holds**: a call from a main Claude Code session whose `people[key].answer` is
  true, or whose turn Pleni's Send is running (`sender.running(key)`), while `actions.answers` is on
  and `content` is `snippets`, not in the demo, and only when `askView` can show it. Every other call
  gets no decision at once: the server answers `NO_DECISION` with an empty body, which Claude Code
  reads as a hook that says nothing (`{}` works the same), so it asks in its own window as before.
  At most `MAX_ASKS` (20) are held; more get no decision.
- **`askView`**: an `AskUserQuestion` `PreToolUse` call becomes `{ kind: 'question', questions }`
  (at most 4, with at most 8 options each, words cut to 500, 200 and 400 characters; each keeps its
  `index` in the call), an `ExitPlanMode` `PermissionRequest` call `{ kind: 'plan', plan }` (Claude
  Code puts the plan from its plan file in `tool_input.plan`, with `planFilePath`; at most 20,000
  characters, line breaks kept), and any other `PermissionRequest` call `{ kind: 'permission', tool,
  detail }`, where `detail` is the input's `command`, `file_path`, `notebook_path`, `url`, `path` or
  `pattern` (at most 2,000 characters), else its `description`, else the names of its keys. A
  `PermissionRequest` for `AskUserQuestion` is never held: Claude Code sends one when the person gave
  the question back, and the question then shows in the window.
- **The answers** (`hookAnswer`), in the shape Claude Code reads from a hook:
  - question, `{ answers: [one per question shown] }` (the labels picked joined with `, `, or the
    person's own words; at most 2,000 characters each): `{ hookSpecificOutput: { hookEventName:
    'PreToolUse', permissionDecision: 'allow', updatedInput: { ...tool_input, answers: { '<the
    question's own words>': '<answer>' } } } }`;
  - plan, `{ approve: true }`: `{ hookSpecificOutput: { hookEventName: 'PermissionRequest',
    decision: { behavior: 'allow', updatedInput: { ...tool_input } } } }`. Claude Code approves a
    plan only when the answer hands back the input it was given (without it, it ignores the yes and
    keeps asking in its window); the session then leaves plan mode for the mode it had before
    (manual, asking each time, when it started in plan mode). `{ approve: false, feedback }`:
    `behavior: 'deny'` with `message` the feedback, or "Keep planning. The person did not approve
    this plan yet."; the session stays in plan mode and reads the message;
  - permission, `{ allow: true }`: `{ hookSpecificOutput: { hookEventName: 'PermissionRequest',
    decision: { behavior: 'allow' } } }`; `{ allow: false, reason }`: `behavior: 'deny'` with
    `message` the reason, or "The person said no in Pleni.".
- **Holding** (`createAsks`): `hold({ key, input, view, waitMs })` gives a random 24-hex `id` and a
  promise for the hook's answer, and calls `onChange` (the server then hands `list()` to
  `store.setAsks`). The promise gets the person's answer (`answer(id, given)`), or `NO_DECISION`
  when the person gives it back (`release(id)`), when `waitMs` (`answers.waitMinutes`) passes, when
  Claude Code drops the call (the turn ended, or its own time limit), on Disconnect, and when Pleni
  stops (`close()`).
- **Answered in the window** (`settle(nodes)`, run on each `GET /api/snapshot`): Claude Code does
  not tell the hook when the person answers a plan or prompt in the session's own window, and keeps
  the call open. So Pleni lets a held call go (no decision, which Claude Code no longer waits for)
  once the session's node shows it moved on: its `activity.tool` (the newest tool call still
  waiting for its result) was the held call's tool (a call that started at most 30 seconds before
  the hold) and then is not, or is a newer call; or, before Pleni saw the call waiting, the node's
  `lastAt` is more than a second newer than the hold and the tool is not waiting. Pleni reads a
  session it knows within a few seconds; a brand-new session's file is found within 15 seconds.
- **If Pleni is not running**, Claude Code cannot reach the hook: it shows a short "hook error"
  line (connection refused) and asks in its own window as usual. Disconnect stops that.

## Dispatch Task (`src/dispatch.js`)

Writes a new task assignment directly to a configured HQ or project mailbox when the person
submits the Dispatch Task modal on the Tasks page. Off until `settings.actions.dispatchTask` is
true (always `false` in demo), and allowed for any authenticated `controlSession`.

```js
export function listMailboxes({ settings, roots, platform })
// -> { ok, hq, boxes: [{ id, name, root }], error? } (uses readHqProjects when HQ is active, or the single mailbox)
export function createTaskDispatcher({ now, platform })
// -> { dispatch({ settings, roots, box, tool, workerType, model, effort, priority, title, instructions }) }
export const DISPATCH_TOOLS       // ['claude', 'codex', 'gemini', 'grok', 'kimi']
export const DISPATCH_PRIORITIES  // ['1', '2', '3', '4', '5']
export const DISPATCH_EFFORTS     // ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const DISPATCH_MESSAGES
```

- **Target mailboxes (`listMailboxes`):** when `sources.mailbox.root` is an HQ (`readHqProjects`),
  lists HQ (`hq`) and each valid project mailbox by id and display name; otherwise lists the single
  configured mailbox (`default`). `GET /api/dispatch` strips `root` and never sends raw filesystem
  folder paths to the page.
- **Assignment file only:** validates the target mailbox, AI tool/lab (`DISPATCH_TOOLS`), worker
  type / model & effort (`DISPATCH_EFFORTS`), priority (`DISPATCH_PRIORITIES`, `'1'..'5'`), task
  title, and task instructions & acceptance criteria (rate-limited to 20 dispatches per minute and
  99 tasks per day). Creates task id `T-YYYYMMDD-NN-slug` and writes ONLY
  `tasks/<TASK-ID>/assignment.md` (Markdown headings and bold bullets, no YAML frontmatter)
  atomically via a temporary file (`fs.fsyncSync`) and `rename` inside the chosen mailbox.
- **Golden rule:** leaves `status.md` to the mailbox coordinator per `relay/PROTOCOL.md`.

## Live GitHub status (`src/github.js`)

Off until `settings.github.live`. Pleni never talks to GitHub itself: it runs the GitHub CLI (`gh`)
on the computer that runs Pleni, which uses the person's own gh login.

```js
export function createGithub({ execFile, env, platform, isFile, now })  // -> { status, merge }
export function findGh(env, platform, isFile)            // -> the full path of gh, or null
export function listArgs(repo)                           // -> gh pr list arguments
export function mergeArgs(repo, number, method, head)    // -> gh pr merge arguments
export function parsePulls(text, repo)                   // -> Pull[], or null when it is not a list
export function ghOutcome(err, stdout, stderr)           // -> { ok, stdout, error }
export function isRepoPath(value)                        // plain 'owner/name'
export const GITHUB_MESSAGES, MAX_REPOS /* 30 */, MERGE_METHODS /* ['squash', 'merge', 'rebase'] */

// Pull
{
  number, title,         // title: control and direction marks removed, at most 200 characters
  url,                   // https://github.com/<repo>/pull/<number>, built by Pleni
  state,                 // 'open' | 'draft' | 'merged' | 'closed'
  branch, base, fork,    // head branch, base branch, whether it comes from another repository
  head,                  // the head commit id (40 hex digits), or null
  updatedAt,             // ms, or null
  checks,                // 'passing' | 'failing' | 'running' | 'none'
  failing,               // up to 3 names of failing checks
  review,                // 'approved' | 'changes' | 'needed' | null
  merge,                 // open ones: 'ready' | 'conflict' | 'behind' | 'blocked' | 'unstable' | 'draft' | 'checking'
  why, canMerge,         // why Pleni will not merge it yet, in plain words (null when it will)
}
```

- **Finding gh:** the first `gh.exe` (`gh` elsewhere) in an absolute, local folder on `PATH` (the
  name `PATH` in any case on Windows). The current folder and network shares never count, so a
  program named gh in a project never runs instead. Where gh is found is kept for a minute.
- **Running gh:** `execFile` with that full path and no shell, in `os.tmpdir()` (away from any
  repository), hidden, with a 30-second limit and at most 8 MB of output, and with
  `GH_PROMPT_DISABLED`, `GH_NO_UPDATE_NOTIFIER`, `GH_NO_EXTENSION_UPDATE_NOTIFIER`,
  `GH_SPINNER_DISABLED` and `NO_COLOR` set. The repository goes on the command line as
  `github.com/<owner>/<name>`, so a `GH_HOST` setting cannot send it to another server.
- **Asking:** `gh pr list --repo github.com/<repo> --state all --limit 30 --json
  number,title,url,state,isDraft,headRefName,headRefOid,baseRefName,isCrossRepository,updatedAt,reviewDecision,statusCheckRollup,mergeable,mergeStateStatus`.
  `status({ repos, fresh })` asks about the first `MAX_REPOS` valid repositories it is given (each
  name once, in any case, the first spelling kept), so the map's and then the projects' come first,
  and answers them sorted: `{ error, repos: [{ repo, at, pulls, error }] }`; the outer `error` is
  set (and `repos` empty) when gh cannot be found. Each answer, a failed one too, is kept for a
  minute; `fresh` asks again once it is 10 seconds old. Two pages asking at once share one gh run,
  and at most 6 gh runs go at once; the others wait their turn.
- **Checks:** a check run passes when it completed with `SUCCESS`, `NEUTRAL` or `SKIPPED`, and is
  running until it completes; a commit status passes with `SUCCESS` and is running while `PENDING`
  or `EXPECTED`. Anything else counts as failed, so Merge is never offered by mistake.
- **Why not**, in this order: merged, closed, a draft, a merge conflict, failing checks (or GitHub's
  `UNSTABLE`), running checks, changes asked for, behind its base branch, blocked, and GitHub still
  checking (or no head commit). `canMerge` is true only when none applies, which needs GitHub's
  `MERGEABLE` with `CLEAN` or `HAS_HOOKS`.
- **Errors**, in plain words: gh missing, gh not signed in (exit code 4), too slow, else "GitHub
  said: " with the first line gh wrote, or "GitHub did not answer".
- **Merge:** `merge({ repo, number, head, method, known })`. The repository must be on the map
  (`known`), `number` a whole number, and `head` a commit id. Three merges a minute in all, and one
  at a time per pull request. Pleni asks GitHub again first and refuses unless the pull request is
  still on `head` and `canMerge`. Then it runs `gh pr merge <number> --repo github.com/<repo>
  --<method> --match-head-commit <head>`, so GitHub refuses too if anyone pushed since; never
  `--admin`, `--auto` or `--delete-branch`. After a merge, the next look asks GitHub again. It
  answers `{ ok: true }` or `{ ok: false, status, error }`.

## Codex cloud tasks (`src/cloud.js`)

Off until `settings.codexCloud.live`, which any authenticated `controlSession` can change. Pleni never talks to
OpenAI itself: it runs the Codex program (`codex`) on the computer that runs Pleni, which asks
OpenAI with the person's own Codex login. Pleni never reads `auth.json` or any key. The command is
experimental in Codex; this is the one Pleni runs, and no other (never `cloud diff`, `cloud apply`,
`cloud exec` or `codex apply`).

```js
export function createCodexCloud({ execFile, env, platform, folder, now, find, home })  // -> { status }
export function findCodex(env, platform, { home, size, node, isExecutable })  // -> { file, args } | null
export function parseTasks(text)  // -> Task[] | null (null: not { tasks: [...] })
export function cloudOutcome(err, stdout, stderr)  // -> { ok, stdout, error }
export function cloudFolder(settingsFile)  // -> <settings folder>/codex-cloud | null
export const CLOUD_MESSAGES, CLOUD_ARGS, MAX_TASKS /* 20 */
Task = {
  id,           // /^[A-Za-z0-9_-]{1,100}$/; a task with any other id is dropped
  title,        // plain text, control characters removed, at most 200 characters, else "Untitled task"
  status,       // 'pending' | 'ready' | 'applied' | 'error' | 'unknown'
  updatedAt,    // ms or null (from updated_at, an RFC 3339 time)
  environment,  // plain text, at most 100 characters, or null (environment_label)
  files, added, removed,  // non-negative integers or null (summary.files_changed, lines_added, lines_removed)
  review,       // boolean: the task has pull requests (is_review)
  attempts,     // integer >= 1 or null (attempt_total)
  url,          // https://chatgpt.com/codex/tasks/<id>, built by Pleni from the checked id; the url field is never used
}
```

- **Finding codex:** on Windows, `findTool('codex')` from `src/send.js` (codex.exe on PATH, or npm's
  codex.cmd with its package's `bin/codex.js` run by Pleni's own Node.js). On macOS and Linux, the
  first `codex` in a folder on PATH that is an executable regular file or a link to one (an npm
  install is a small script behind a link, so there is no size rule). Only absolute local folders
  count, never the current folder or a network share. A found path is kept for three minutes.
- **Asking:** `codex cloud list --json --limit 20` by `execFile`, never through a shell, with
  `NO_COLOR=1` added to the person's environment, `windowsHide`, a 30 second timeout and at most
  1 MB of output. Every word is fixed: nothing from a request reaches the command line. Every
  `codex cloud` command appends an `error.log` (with the account id inside) to its current folder,
  so the run's folder is `codex-cloud` inside Pleni's settings folder, made with mode `0700`.
- **The answer** is `{ tasks, cursor }`. Pleni keeps at most 20 tasks and no message text (the
  list has none). Pleni does not page with `cursor`.
- **Errors**, in plain words, and never the words Codex wrote to its error output (they may hold an
  account id): no codex found; not signed in with ChatGPT (an API-key login is refused by Codex with
  exit code 1 and "Not signed in"); too slow; an answer that is not the JSON above (Codex may be too
  old for `cloud list --json`); anything else.
- **Keeping:** `status({ fresh })` -> `{ at, tasks, error }` reuses the last answer for 60 seconds;
  `fresh` (Look again) asks again only when the last answer is more than 15 seconds old. Two pages
  asking at once share one run. Answers are in memory only.

## Models (`src/models.js`, `src/toml.js`, `src/frontmatter.js`)

The Models page shows the model and effort Codex and Claude Code agents start with, and with
`settings.models.edit` on, changes them from any authenticated `controlSession` when the person chooses Save to Codex or
Save to Claude Code. The Codex part: Codex reads its settings
when a thread starts, so new threads and the relay's wake-ups (`codex exec resume`, which runs on
`config.toml`'s model, not the thread's) use a change at once; a running thread keeps what it
started with. Codex reads a worker type file again each time a worker starts.

```js
export function readCodexModels({ root, seen })  // -> CodexModels (reads only)
export function readClaudeModels({ root, seen, env })  // -> ClaudeModels (reads only)
export function createModelSaver({ now })         // -> { save({ app: 'codex' | 'claude', root, backupDir, tag, changes }) }
export function readCatalog(root)                 // -> [{ id, label, efforts, defaultEffort, hidden }]
export function modelChoices(catalog, seen, set)  // -> the models the page offers
export const EFFORTS /* ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] */, MODELS_MESSAGES, PLENI_MARK
export const CLAUDE_EFFORTS /* ['low', 'medium', 'high', 'xhigh'] */, CLAUDE_TYPE_EFFORTS /* + 'max' */, CLAUDE_ALIASES, CLAUDE_MESSAGES

// CodexModels
{
  ok, error,             // error: why Pleni could not read the settings, in plain words
  folder, file, found,   // the Codex folder, <folder>/config.toml, and whether it is there yet
  tag,                   // 24 hex digits of SHA-256 over config.toml and the worker type files
  listed,                // true when Codex keeps a model list here (models_cache.json)
  sergeant: { model: Line, effort: Line },   // model, model_reasoning_effort
  worker: { model: Line, effort: Line },     // [agents] default_subagent_model, default_subagent_reasoning_effort
  types: [{ file, name, description, model: Line, effort: Line, pleni, error }],
  models: [{ id, label, efforts, defaultEffort, unlisted }],
  efforts,               // EFFORTS, then any other level Codex's list names
}
// Line: { value, set, editable }. value is null unless the line holds a one-line string; set is
// whether the line is there; editable is false when Pleni would not change it (see toml.js).
```

- **Files:** `<codex root>/config.toml` (the root `resolveRoots` gives, `$CODEX_HOME` or `~/.codex`),
  and the worker types: every `*.toml` in `<codex root>/agents/` and in folders in it, two levels
  down at most, 50 files at most, as Codex reads them. A type's `file` is its path in that folder
  with `/` between folders. Each file is read whole, at most 256 KB, and must be UTF-8 that writes
  back to the same bytes; otherwise it is shown with an error and never changed.
- **Model list:** `<codex root>/models_cache.json`, which Codex keeps fresh for the account (at most
  4 MB; read again once when it does not parse, because Codex writes it in place). From `models`:
  `slug` → `id`, `display_name` → `label` (else `modelLabel`), `supported_reasoning_levels[].effort`
  → `efforts`, `default_reasoning_level` → `defaultEffort`, `visibility` other than `list` →
  `hidden`, sorted by `priority`. Nothing else in the file is read or shown. With a list, the page
  offers its models that are not hidden, plus any other model a line names (`unlisted` when Codex
  does not list it). Without one, it offers the models of the Codex sessions on the map, most used
  first, plus the ones the lines name, and lets the person type a name.
- **Saving:** `save` refuses with `429` after 10 saves in a minute. It reads everything again and
  refuses (`409`) unless `tag` still matches. Each value is checked: a model name is
  `[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,99}`, and with a model list it must be on it (hidden ones count),
  because Codex will not start a worker with any other; an effort must be in `efforts`; and when
  the model of a pair is on the list, its effort must be one that model takes. null takes the line
  out. All new file texts are worked out first with `setTomlText` and `removeTomlKey`, then read
  back with `scanToml`; a line Pleni does not change (see below) refuses the whole save (`409`).
  Then each old file is copied to `<backupDir>/<app>-<name>-<yyyyMMdd-HHmmss><ext>` (the newest 20
  of each are kept), and each file is checked once more against the bytes Pleni read and written
  through a temp file in the same folder and `renameWithRetry`. It answers `{ ok: true, files,
  backups }` or `{ ok: false, status, error, files }` (`files`: those already written).
- **Adding a worker type** (`changes.add: { name, description, model }`): `name` is
  `[a-z][a-z0-9_-]{0,39}`, not one of Codex's own types (`default`, `explorer`, `worker`), not a
  Windows device name, and not used by another type file (by file name or `name`); `description`
  is 1–300 characters with no control characters; `model` is null or checked as above. Pleni writes
  a new file, never over one, at `<codex root>/agents/<name>.toml`: a first line `PLENI_MARK`, then
  `name`, `description`, `model` (when given) and a short `developer_instructions`, which Codex
  needs. No other keys, because Codex drops a type file with a key it does not know.
- **`src/toml.js`:** `scanToml(text)` finds the statements of a TOML file (table headers, array
  table headers, and `key = value` lines with bare, quoted or dotted keys) and skips over strings
  of all four kinds, arrays and inline tables, which may run over lines, and comments. It answers
  `{ ok: false }` for anything it does not understand. `tomlText(items, path)` reads a one-line
  string. `setTomlText(text, path, value)` changes only the value of an existing line (a comment
  after it stays), or adds a line after the table's header, or after the last top-level value, or
  in a new table at the end (a dotted line when dotted keys made the table). `removeTomlKey` takes
  out the whole line. Neither touches a key that is there twice, holds something other than a
  one-line string, or sits inside an inline table or an array of tables, and both keep CRLF line
  breaks and a BOM. A path is one key, or a table and a key.

The Claude Code part. Claude Code reads its settings when a session starts, so new sessions use a
change; it reads an agent file again within a few seconds.

```js
// ClaudeModels: the CodexModels shape, with listed: false, worker.effort: null, and
{
  efforts,               // CLAUDE_EFFORTS: what settings.json keeps for a model (max lasts one session only)
  typeEfforts,           // CLAUDE_TYPE_EFFORTS: what an agent file may name
  modelEfforts,          // { [model on the list]: the effort Claude Code keeps for it }
  notes,                 // settings that win over the page, in plain words
}
```

- **Files:** `<claude root>/settings.json` (the root `resolveRoots` gives, `$CLAUDE_CONFIG_DIR` or
  `~/.claude`), read whole as JSON (at most 256 KB; `{}` when it is not there yet), and the worker
  types: every `*.md` in `<claude root>/agents/` and in folders in it, like Codex's.
- **What is read:** the sergeant's model is `model`; its effort is the `effortLevel` Claude Code
  keeps for that model under `modelSettings` (where `/effort` keeps it). For a short name such as
  `opus`, an entry under a full name of the same kind (`claude-opus-5-5`; the kind is the first of
  fable, opus, sonnet or haiku in the name) comes first, as Claude Code reads it. The worker model
  is `env.CLAUDE_CODE_SUBAGENT_MODEL`. Claude Code has no setting for a worker's effort, so there is
  none: a worker its sergeant gives no effort gets its type's, else the sergeant's own. A worker type's `name`, `description`, `model` and `effort` come from the settings block at
  the top of its file (`src/frontmatter.js`); a file without one is shown with an error.
- **Notes:** `ANTHROPIC_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL` and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`,
  in the `env` block or in Pleni's own environment, win over what the page sets, so each one that is
  set (and not 0, false, no or off) adds a note. Only these three names are read.
- **Model list:** Claude Code keeps none on this computer. The page offers its short names (fable,
  opus, sonnet, haiku, "…, the newest"), which always point at its newest models, then the models
  of the Claude Code sessions on the map, then any model a value names, and lets the person type a
  name. A model name is `[A-Za-z0-9][A-Za-z0-9._:/@+[\]-]{0,99}`.
- **Saving** (`app: 'claude'`): the same limits, tag check, copies and writing as Codex. The JSON
  is changed as an object and written back with the old file's indent, line breaks, BOM and last
  line break, every other key kept, then read back. A sergeant effort needs a sergeant model
  (`400` otherwise) and is one of `CLAUDE_EFFORTS`; it is set in `modelSettings.<model>`, and for a
  short name also in each entry of the same kind that holds an effort; null takes it out of them.
  Entries, `modelSettings` and `env` left empty are dropped. `worker.effort` is refused (`400`). A
  type's `model` and `effort` lines are changed with `setFrontmatterValue` and
  `removeFrontmatterKey`, `effort` one of `CLAUDE_TYPE_EFFORTS`. A new type is
  `<claude root>/agents/<name>.md` with a settings block (`name`, `description`, `model` when given)
  and a one-line instruction, under the same name rules as Codex, but not one of Claude Code's own
  agents (`general-purpose`, `explore`, `plan`, `statusline-setup`, `claude-code-guide`, `fork`).
- **`src/frontmatter.js`:** `scanFrontmatter(text)` reads the block between a first `---` line and
  the next one: top-level `key: value` lines, with a plain, single- or double-quoted value and an
  optional `#` comment. A key followed by indented lines or list items is not simple. It answers
  `{ ok: false }` for anything else. `frontmatterText`, `setFrontmatterValue` (a new key goes just
  before the closing `---`) and `removeFrontmatterKey` work like their TOML twins, and `yamlValue`
  quotes a value YAML would read another way.

## Usage (`src/usage.js`)

The Usage popup shows how many tokens each AI tool used, and how much of its plan is left. Pleni
reads only files that the tools already keep on this computer. It uses no login key and calls no
server of any AI company. It keeps only numbers and keys for telling copies apart in memory, never
text from a session.

```js
export function createUsage({ getRoots, getSettings, now, claudeLimits, maxBytes, maxFiles })  // -> { read }
// read({ fresh }) -> Promise<{ at, tools: { claude, codex, grok, kimi, gemini, antigravity } }>, never rejects
export function lastDays(now)  // -> { keys: ['YYYY-MM-DD' x 7], starts: [8 local midnights], start, end }
```

Each tool is `{ on, today, week, days, atLeast, limits, error, counted }`:

- `on`: the tool's source is enabled in Settings (`sources.<tool>.enabled`). A tool that is off is
  not read; its numbers are zero.
- `today`, `week` and each of `days`: `T = { input, output, cacheRead, cacheWrite, total }`, and
  `total = input + output + cacheWrite`. Cache reads are shown apart and never added.
- `days`: the last 7 local days of this computer, oldest first, today last,
  `[{ date: 'YYYY-MM-DD', ...T }]`. A day runs from local midnight. Each record goes into the day of
  its own time stamp, not the day of its file or folder. `week` is the sum of the 7 days.
- `atLeast`: true when Pleni had to stop reading early (see Limits on work), so the numbers may be
  too low.
- `limits`: `L = { at, from, plan, windows }` or `null`. `at` is when the numbers were saved (ms),
  `from` is `'files'` (Codex) or `'statusLine'` (Claude Code), `plan` is a string or `null`, and
  `windows` is `[{ minutes, usedPercent, resetsAt }]` (`minutes` and `resetsAt` may be `null`;
  `resetsAt` is in ms; `usedPercent` is 0 to 100). A window the tool did not give is left out, never
  made up. Grok, Kimi Code and Gemini CLI save no limits, and the Antigravity CLI files that Pleni
  reads hold none, so theirs is always `null`.
  **Claude Code's hook:** `createUsage({ claudeLimits })` takes an optional function (it may be
  async) that returns an `L` with `from: 'statusLine'`, or `null`. The server gives it
  `statusLineLimits(dir)` while `actions.limits` is on (see Plan limits for Claude Code below).
  Without it, Claude Code has no limits. A hook that throws counts as `null`. Its answer is used
  even when Claude Code's session folder is missing, and it is read again on every call, also while
  the rest of the answer is reused. Each window of a `statusLine` `L` also has a `name`
  (`'five_hour' | 'seven_day' | 'spend_limit'`); `spend_limit` has `minutes: null`.
- `error`: plain words when the tool's folder is not set or not found, else `null`.
- `counted`: false for a tool whose files that Pleni reads hold no token counts, so its numbers are
  always zero: only Antigravity CLI. Else true.

**Which files and fields are read** (read-only; a file that cannot be read, or a bad line, is skipped):

- **Claude Code:** `<claude root>/projects/**.jsonl`, which includes `<session>/subagents/*.jsonl`
  and below, and the same under the Claude Desktop root when it holds that layout. Lines with
  `type` `assistant` and `message.usage`, except `message.model` `<synthetic>`. One API message is
  written on several lines with the same `message.id`, so calls are keyed by `message.id` (else
  `uuid`), the largest value of each number is kept, and this holds across all files.
  `input` is `input_tokens`, `output` is `output_tokens`, `cacheWrite` is
  `cache_creation_input_tokens`, `cacheRead` is `cache_read_input_tokens`. The time is `timestamp`.
- **Codex:** the `rollout-*.jsonl` files that `src/sources/codex.js` walks (`sessions/YYYY/MM/DD`
  and `archived_sessions`; the same thread in both counts once, by the id in its file name).
  `token_count` events: Pleni takes the growth of `info.total_token_usage` between successive events
  in a file. An event whose total did not change counts for nothing, and a total that goes down is a
  fresh start. A fork (`session_meta.payload.forked_from_id`) copies old events: events older than
  the fork's own `session_meta` time stamp count for nothing and only set the starting total.
  `input` is `input_tokens - cached_input_tokens` (not below 0), `cacheRead` is
  `cached_input_tokens`, `output` is `output_tokens`, `cacheWrite` is 0. **Limits:** the newest
  `token_count` event with a non-null `rate_limits` over all files, by the event's time stamp. A
  snapshot whose `limit_id` is a non-empty string other than `codex` is ignored. `windows` come from
  `primary` then `secondary`, each with `used_percent`, `window_minutes` and `resets_at` (seconds,
  turned into ms); a null window is left out. `plan` is `plan_type`.
- **Grok:** `<grok root>/sessions/<folder>/<session>/usage.json`. Each of `turns[]` counts at its
  `endedAt`. A turn is keyed by `(endedAt, inputTokens, outputTokens, cachedReadTokens,
  cacheCreationTokens)`, not by `turnNumber`, so history that a resume or fork copied counts once,
  even when the copy was renumbered. `input` is `inputTokens`, `output` is `outputTokens`,
  `cacheRead` is `cachedReadTokens`, `cacheWrite` is `cacheCreationTokens`. A `usage.json` over
  8 MB is skipped and sets `atLeast`.
- **Kimi Code:** `<kimi root>/sessions/<folder>/<session>/agents/<agent>/wire.jsonl` for the main
  agent and every helper. Only lines with `type` `usage.record` count; `time` is epoch ms. A record
  is keyed by `(time, agentId, model, the four numbers)`. `input` is `usage.inputOther`, `output` is
  `usage.output`, `cacheRead` is `usage.inputCacheRead`, `cacheWrite` is `usage.inputCacheCreation`.
- **Gemini CLI:** the logs `src/sources/gemini.js` reads: `<gemini root>/tmp/<project>/chats/session-*.jsonl`,
  each helper's `chats/<session id>/*.jsonl`, and the older `session-*.json`, read whole when it
  changes (one over 8 MB is skipped and sets `atLeast`). Only `gemini` messages with `tokens` count,
  also those inside an older `$set` with `messages`. A message is keyed by its `id`, so a newer copy
  of it, or a copy of the session in an older hash-named project folder, counts once. The time is its
  `timestamp`. As with Codex, `tokens.input` holds the cached part: `input` is `tokens.input -
  tokens.cached` (not below 0) plus `tokens.tool` (tool-use prompts), `output` is `tokens.output`
  plus `tokens.thoughts` (thinking), `cacheRead` is `tokens.cached`, and `cacheWrite` is 0.
- **Antigravity CLI:** nothing is read. Its transcripts, cache lists and `history.jsonl` hold no
  token counts or limits (Antigravity CLI checks its own quotas, with `/usage`, in files that Pleni
  never opens and on its server), so Pleni only checks that `<antigravity root>` is a folder (`error`
  when it is not), and `counted` is false.

**Limits on work.** Only files changed since the start of the oldest of the 7 days are read. Pleni
remembers each file's size and where it stopped, and reads only the bytes added to a growing `.jsonl`
since then (a last line without its newline waits). A file that got smaller or was replaced is read
again from the start. One `read` takes at most 256 MB and 5000 files from each tool (newest files
first); past that the tool answers with `atLeast: true` and the next read goes on from there. Files
are read one after another with a pause between them, so the server keeps answering. The last answer
is reused for 30 seconds, unless `fresh` is true or the folders or `sources` settings changed. One
read at a time runs; a read asked for meanwhile gets the running one's answer.

## Plan limits for Claude Code (`src/statusline.js`, `src/statusline-script.mjs`)

Claude Code gives its 5-hour and weekly limits to a status line after each reply, and saves them
nowhere. With the opt-in **Connect** (Settings, Buttons, from any authenticated `controlSession`),
Pleni adds a small status line to Claude Code's `settings.json`. Pleni reads no login key and calls
no server.

```js
export const SCRIPT_NAME = 'pleni-statusline.mjs', PREVIOUS_NAME = 'statusline.json', LIMITS_NAME = 'claude-limits.json'
export const STATUS_MESSAGES  // the plain-words answers
export function statusFiles(dir)  // -> { script, previous, limits }, paths in Pleni's settings folder
export function scriptText()      // -> this version's script text (src/statusline-script.mjs)
export function pleniCommand(scriptPath, platform, execPath)  // -> the command string, or null for an unsafe path
export function isPleniCommand(command)  // -> true when it ends with a quoted path to pleni-statusline.mjs
export function readStatusSetup({ root, scriptPath, platform, execPath })
// -> { ok, error, file, found, connected, stale, previous, lines }
export function createStatusSaver({ now })  // -> { connect(where), disconnect(where) }; where = { root, backupDir, dir, platform?, execPath? }
export function upgradeScript({ root, dir, platform, execPath })  // -> true when it wrote the script again
```

- **Files**, all in Pleni's settings folder (next to `settings.json`): `pleni-statusline.mjs` (the
  script), `statusline.json` (the person's own status line from before Connect, saved exactly, mode
  0600; only there if they had one), and `claude-limits.json` (the saved limits, mode 0600).
- **The command** Claude Code runs (`pleniCommand`): on Windows `node "<path with forward slashes>"`
  (a quoted full path to node does not work in PowerShell); elsewhere `"<node's full path>" "<path>"`.
  A path with a double quote, a back quote, a dollar sign or a line break (and, outside Windows, a
  backslash) gets `null`, and Connect refuses. The settings key written is
  `statusLine: { ...old, type: 'command', command }`, so the person's own `padding`,
  `refreshInterval` and `hideVimModeIndicator` stay.
- **`readStatusSetup`:** `connected` is true when `statusLine.command` is exactly Pleni's command;
  `stale` when it is Pleni's script with another command (Pleni's folder or node moved; Connect again
  fixes it); `previous` is true when the person has a status line that is not Pleni's, which keeps
  showing. `lines` is the block Connect writes (`null` for an unsafe path). A `statusLine` that is
  not an object makes `ok` false.
- **Connect** (`connect(where)`): the same care as Answer questions. Not more than 10 changes a
  minute (`429`); a copy of `settings.json` in `backups/` first (`claude-settings-...`); the rest of
  the file kept, with its indent and line breaks; no change if the file changed since Pleni read it
  (`409`). Then it writes the script (always fresh), saves the person's old `statusLine` object
  exactly in `statusline.json` unless it is already Pleni's (and removes an old `statusline.json`
  when there was none), and writes `settings.json`.
- **Disconnect:** only when `statusLine` is still Pleni's, it puts back the saved object exactly, or
  removes the key when there was none. If the person changed it meanwhile (it is not Pleni's), the
  file is left alone and the answer has `note` (`STATUS_MESSAGES.notMine`). If it is Pleni's but
  points at another Pleni folder's script, and this folder has no saved copy, it is also left alone,
  with `STATUS_MESSAGES.otherFolder`. Then it removes
  `statusline.json`, the script and `claude-limits.json`. Files in Pleni's folder are removed only
  after `settings.json` was changed or left alone on purpose.
- **At start** (`upgradeScript`), when `statusLine` is Pleni's current command, the script is written
  again if its text differs from `scriptText()` (a newer Pleni). It writes only in Pleni's folder.
- **The script** reads standard input (at most 1 MB). When `rate_limits` has at least one usable
  window (an empty or unusable one never replaces the file already saved), it writes
  `{ v: 1, at: <ms>, windows: [{ name: 'five_hour' | 'seven_day' | 'spend_limit', minutes: 300 | 10080
  | null, usedPercent, resetsAt }] }` to `claude-limits.json`, through a temporary file in the same
  folder and a rename. Only windows with two finite numbers (`used_percentage` 0 to 100,
  `resets_at` in seconds, saved in ms) are kept. It saves and prints nothing else from the input: no
  folder, session id or text. If `statusline.json` holds a previous command, the script runs it with
  the same input and passes on its output and exit code, and stops it after 10 seconds. The
  shell is the one Claude Code uses: on Windows Git Bash (`CLAUDE_CODE_GIT_BASH_PATH`, else
  `bash.exe` in the Git folder of `git.exe` on `PATH`, else `C:/Program Files/Git/bin/bash.exe`) with
  `-c`, else `powershell.exe -NoProfile -Command`; elsewhere `$SHELL` only when it is bash or zsh
  (an absolute path to a file; Claude Code uses only those two), else the first file found among
  `/bin/bash`, `/usr/bin/bash`, `/bin/zsh`, `/usr/bin/zsh`, `/bin/sh`, with `-c`. With no previous command it prints one short line, like
  `Opus · 5-hour 24% · week 41%`. It never fails: on any error it ends with code 0.
- **Reading** (`statusLineLimits(dir)` in `src/usage.js`): `claude-limits.json` of at most 64 KB,
  `v` 1, only windows with valid numbers (`usedPercent` held to 0 to 100), as `{ at, from:
  'statusLine', plan: null, windows }` or `null`. The server uses it only while `actions.limits` is on.
- Claude Code runs a status line only in a trusted folder, and not when `disableAllHooks` is on. A
  status line in a project's own settings wins over the user's, so no numbers may arrive then. Plans
  other than Pro, Max and Ultra send no `rate_limits`, and a window is missing until the first reply.

## Signing in (`src/signin.js`)

```js
export const PASSWORD_MIN = 8, PASSWORD_MAX = 200, MAX_DEVICES = 50, LOCK_AFTER = 20
export const SIGNIN_MESSAGES  // the plain-words answers
export function passwordFile(settingsPath)  // -> the "password" file next to the settings file
export function devicesFile(settingsPath)   // -> the "devices.json" file next to it
export function passwordProblem(text)       // -> why a new password does not fit, or null
export function deviceName(userAgent)       // -> 'iPhone, Safari', 'Windows computer, Edge', ... or 'A device'
export function waitMessage(ms)             // -> 'Too many wrong tries. Try again in N minutes.'
export function createSignin({ file, now, cost })  // -> { passwordInfo, setPassword, removePassword, unlock, checkPassword, addDevice, findDevice, removeDevice, removeAllDevices, devices, devicesProblem }
```

Another device signs in with Pleni's password (or its key, see Server) and gets a pass of its own.

- **The password** is 8 to 200 characters (counted after NFKC, so the same password typed on
  another device still matches), and not only spaces. Only an scrypt hash is kept: `{ v: 1, N, r,
  p, salt, hash, at, wrong, locked }` in `password` (N 2^15, r 8, p 1, a 16-byte salt and a 32-byte
  hash, both base64url). `cost` sets N, r and p for new hashes (tests make it small); a check uses
  the ones in the file. A file that cannot be read or does not fit means no password, and
  `passwordInfo().problem` says so in plain words.
- **Wrong tries:** `checkPassword(text)` answers `{ ok: true }`, or `{ ok: false, status, error,
  wait? }`. One check runs at a time (another gets `429` and `wait: 1`). Each wrong try counts. The
  first 4 wrong tries in a row get `401`. From the 5th, Pleni waits 1 minute, then 2, 4, 8, 16 and
  at most 30 (`429`), and turns away every try, the right one too, until the wait is over. After 20
  in a row (`LOCK_AFTER`) password sign-in stops (`locked`) until `unlock()` on this computer, or a
  new password. The count and the end of the wait (`wrong`, `waitUntil`) are saved in the file, so a
  restart changes neither; a wait that would end more than 30 minutes from now (the clock went back)
  is cut to 30 minutes. A right password clears both. Text longer than 800 characters counts as
  wrong without hashing.
- **Devices:** `addDevice({ name, via })` makes a pass, `d.` and 32 random bytes in base64url, and
  answers `{ pass, device }`; the pass goes only into that browser's cookie. `devices.json` keeps
  `{ v: 1, devices: [{ id, hash, name, via, at, seen }] }`: a 12-character id, the pass's SHA-256 in
  hex, a name (at most 60 characters, no control characters), `'password'` or `'key'`, and when it
  signed in and was last used. `findDevice(pass)` finds a device by that hash and moves `seen` on;
  `seen` is saved at most every 10 minutes. At most 50 devices: the one not used for the longest
  makes room. A list that cannot be read starts empty, and `devicesProblem()` says so.
- `removeDevice(id)` and `removeAllDevices()` answer `{ removed, saved }`. A sign-out that could not
  be saved works until Pleni stops; the server then answers `500` with
  `SIGNIN_MESSAGES.removeUnsaved`, so the page never says it worked.
- **The files are the truth.** Another Pleni on the same settings folder may change them, so before
  each read or change Pleni compares the file's inode, size and change time with what it last read
  or wrote, and reads it again when they differ. A password changed, a device signed out, or a
  wrong try in one Pleni counts in the other at once.
- Both files are written with mode 0600 through a temp file (`renameWithRetry`). Without `file`
  (tests, the demo) both live in memory only.

## Wi-Fi access (`src/lan.js`)

```js
export function isIPv4(ip)  // -> true for a dotted IPv4 address
export function isHomeAddress(ip)  // -> true for 10.x, 172.16-31.x and 192.168.x (RFC 1918) only
export function homeAddresses(interfaces)  // -> [{ address, name }], likeliest first
export function createLan({ makeServer, isOn, allowed, port, addresses, every })  // -> { start, refresh, close, state, serving, present, urls }
```

- **On** (`isOn`) when `remote.lan` is true, a password is set, and it is not the demo. Removing
  the password or turning it off closes the listeners and their connections.
- **Only the chosen addresses.** Pleni listens on an address only when it is both one of this
  computer's home-network addresses now (`homeAddresses`) and in `remote.lanAddresses` (`allowed`).
  On another network (a café, a hotel, a work VPN) the computer has another address, so Pleni does
  not answer there until the person chooses that address on this computer.
- `homeAddresses()` takes the IPv4 addresses of `os.networkInterfaces()` that are not internal and
  are home-network ones: 192.168.x first, then 10.x, then 172.16-31.x, each with real adapters
  before virtual ones (names such as vEthernet, VirtualBox, VMware, Docker, WSL, Tailscale). It never
  takes a public address, a Tailscale (100.64.x) one, IPv6, or loopback.
- `refresh()` starts one listener (`makeServer()`) per wanted address, on Pleni's own port
  (`port()`), and stops the ones no longer wanted. Calls wait for each other. A listener that
  fails, when it starts or later, keeps its error code for Settings and is started again at the
  next look; an error never stops Pleni. `start()` looks every 30 seconds (an unref'd timer), since
  an address can come and go when the Wi-Fi reconnects.
- `state()` is `{ on, addresses: [{ address, name, url, ok, error }], others: [{ address, name }] }`,
  where `url` is `http://<address>:<port>/` once it listens, and `others` are this computer's
  home-network addresses Pleni does not answer on. `serving(address)` is true while it listens and
  Wi-Fi access is on; `present()` is `homeAddresses()` now; `urls()` lists the working addresses.

## Server (`src/server.js`)

```js
export function newKey()  // -> 43 random base64url characters (32 bytes)
export function createServer({ store, getSettings, saveSettings, publicDir, version, key, platform, spawnProcess, github, modelSaver, sender, asks, hookSaver, hookKey, signin, lanAddresses, lanPort, usage, statusSaver, cloud, dispatcher, now })  // -> http.Server
export function keyFile(settingsPath)  // -> the "key" file next to the settings file
export function readKeyFile(file, { tries, pause, read })  // -> { key } | { missing: true } | { problem: 'damaged' | <error code> }
export function keyFileError(file, problem)  // -> Error with code 'PLENI_KEY_FILE' and a plain message
export function loadOrCreateKey(file, { renew, tries, pause })  // -> { key, saved }; throws keyFileError
export async function start({ port, configFile, demo, open, renewKey })  // -> { server, url, key, keySaved, remote, home, close }
```

- Bind `127.0.0.1`. With Wi-Fi access on (see Wi-Fi access), more listeners answer on this
  computer's home-network addresses with the same handler. Their connections are marked
  (`homeSockets`), so the gates never take them for this computer, whatever they send.
  `createServer({ signin })` takes the sign-in store (`createSignin()`, in memory, when left out;
  `start()` passes one kept next to the settings file, and the demo one in memory), and
  `lanAddresses` and `lanPort` let tests stand in for this computer's addresses and port.
  `start()` waits for the Wi-Fi listeners and returns their addresses as `home` (`http://<address>:<port>/`).
- **Host gate:** allow `localhost`, `127.0.0.1` and `[::1]` with any port. Any other host is allowed
  only when it is listed in `remote.hosts` and the request's `Tailscale-User-Login` header is listed
  in `remote.tailscaleUsers` (both compared lower-case). Otherwise `403`: JSON `{ error }` for
  `/api/` paths, and for a page a plain-text answer that says to choose Allow in Settings → Devices
  on the computer that runs Pleni. This also blocks DNS rebinding. A connection on a Wi-Fi address
  is allowed only when its Host is that very address (`req.socket.localAddress`, without a
  `::ffff:` start) and Pleni serves it now (`lan.serving`): the loopback names, Tailscale names and
  every other name are refused there, and a page gets plain words that point to Settings → Devices.
  A refused visit on a Wi-Fi address is never kept as a turned-away device: anyone there can send
  Tailscale's headers. A refused request whose host is
  a Tailscale name (`<machine>.<tailnet>.ts.net`, which no web site can point at this computer) and
  that carries a `Tailscale-User-Login` of the form `name@domain` is kept as a turned-away device
  `{ host, login, at }`: in memory only, the newest 5, one per host and login.
- **Key gate:** the host gate stops web sites, but every account and program on the computer can
  reach `127.0.0.1` and send any header, Tailscale's included. So every API request also needs the
  key, or the pass of a device that signed in (`signin.findDevice`, see Signing in).
  Demo mode always uses a throw-away key. `url` is `http://localhost:<port>/?t=<key>`, which the CLI
  prints and `--open` opens. `createServer` takes the key (letters, digits, `-`, `_`; at least 16;
  a new one when left out) and keeps only its SHA-256.
  - `GET`/`HEAD /?t=<key>` answers `303` to `/`. When the key is right it also sets
    `pleni-<local port>=<key>; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict` (one name per port, so two Plenis
    do not overwrite each other). A wrong key gets the redirect without a cookie.
  - Every `/api/` route except `/api/health` and `/api/signin` needs that cookie, after the method
    check: the key, compared in constant time (SHA-256 of both, then `timingSafeEqual`), or a
    device's pass (`d.` and 43 base64url characters), found by its SHA-256. Without it: `401` with
    a plain message. Remote requests need it too: the Tailscale headers prove nothing on their own.
  - **The key never works on a Wi-Fi address**, which has no padlock: there only a device's pass
    counts, `/?t=<key>` sets no cookie, and the sign-in box refuses the key (`401`, without counting
    a wrong try). A pass can be signed out; the key cannot.
  - The page files and `/brand/` need no key; they hold no session data.
- **Key file:** `start()` reads the key from the `key` file next to the settings file (`keyFile`)
  before it starts anything else. The key never changes on its own, because a new key would break
  every bookmark and every signed-in browser:
  - `readKeyFile` tries a read that fails with `EPERM`, `EACCES` or `EBUSY` (a Windows virus
    scanner or backup tool holding the file) again every 500 ms, 20 times in all.
  - `loadOrCreateKey` makes a key with `newKey()` only when there is no key file yet (`ENOENT`, or
    `ENOTDIR` when a file stands where its folder should be) or `renewKey` is set (`--new-key`). The
    file is written with mode 0600 through a temp file (`renameWithRetry`). If it cannot be written,
    the key lasts only this run (`saved: false`).
  - A key file that still cannot be read, or that does not hold a key, is never replaced:
    `loadOrCreateKey` throws `keyFileError`, and the CLI prints its message and stops with exit 1.
- **`--url`** (CLI): prints the plain address `http://localhost:<port>/`, one `https://<host>/` line
  per `remote.hosts` entry, with `remote.lan` on and a `password` file one `On this Wi-Fi:
  http://<address>:<port>/` line per `homeAddresses()` entry that is in `remote.lanAddresses`, the
  key, and the sign-in link
  `http://localhost:<port>/?t=<key>`. The
  port is `--port`, else `PLENI_PORT`, else the settings. It reads the settings and the key file
  (`readKeyFile`), starts nothing and writes nothing. No key file yet, or one that cannot be used,
  prints a plain message and exits 1; so does `--demo`, whose key does not last.
- **Headers on every response:** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`. HTML also gets
  `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
- **Routes:** `GET /` (index.html; `/?t=<key>` redirects, see above), `GET /app.js`, `GET /qr.js`, `GET /styles.css`, `GET /brand/<file>` (names
  `[a-z0-9._-]+`, extensions png, svg, ico, webp; resolved inside `public/brand` only),
  `GET /favicon.ico`, `GET /api/health`, `GET /api/snapshot` (weak ETag, `304` on match),
  `GET /api/session?key=<nodeKey>&since=<offset>`, `GET /api/settings`, `POST /api/settings`,
  `POST /api/placement`, `POST /api/dismiss`, `POST /api/watch`, `POST /api/hide`, `POST /api/open`,
  `GET /api/rollover?key=<nodeKey>`, `POST /api/rollover`, `POST /api/new`, `POST /api/teleport`,
  `GET /api/send?key=<nodeKey>`, `POST /api/send`, `POST /api/hook`, `POST /api/answer`,
  `POST /api/answering`, `GET /api/hooks`, `POST /api/hooks`, `GET /api/dispatch`,
  `POST /api/dispatch`, `POST /api/signin`, `POST /api/signout`, `POST /api/password`,
  `POST /api/lan`, `GET /api/devices`, `POST /api/devices`, `GET /api/github`,
  `POST /api/github/merge`, `GET /api/cloud`, `GET /api/mail`, `GET /api/models`,
  `POST /api/models`, `GET /api/usage`, `GET /api/statusline`, `POST /api/statusline`.
  `HEAD` mirrors `GET`. Other methods get `405`; unknown paths `404`.
- **Control gate (`controlSession` helper):** all mutating UI buttons and API endpoints (Settings,
  placement, dismiss, watch, hide, Send message, Answer questions, New agent, Roll over, Bring a
  cloud session here, Open in PowerShell, Merge, Save models, Plan limits, New/Edit/Delete projects,
  Codex cloud toggle, Device/Password/Wi-Fi management, and Dispatch Task) work from any properly
  authenticated `controlSession`:
  1. `localhost` (`127.0.0.1` / `::1`) via a loopback socket (`isLocalRequest`) with a valid key
     or device cookie, and no `homeSockets`, `Tailscale-User-Login`, or `X-Forwarded-For` headers
     (spoofed `x-forwarded-for` or `tailscale-user-login` headers on `Host: localhost` are rejected
     with `403`).
  2. A verified Tailscale request (matching `remote.hosts` and `remote.tailscaleUsers`, and signed
     in with the key or a device cookie).
  3. A private LAN/Wi-Fi request (`10.x`, `172.16–31.x`, `192.168.x` on a served `homeSockets`
     socket) with a valid password-authenticated device session (master key cookies/logins are never
     accepted on Wi-Fi).
  Unauthenticated requests or invalid/expired cookies/keys are blocked (`401`/`403`).
  `POST /api/hook` remains strictly localhost-only (`isLocalRequest`).
- `GET /api/snapshot` first lets go of held calls answered in a session's own window
  (`asks.settle(snap.nodes)`, see Answer questions), then sends the JSON and ETag the store made
  (`snap.json`, `snap.etag`), or makes
  them the same way (`snapshotTag`) for a store that did not. Its answers, `304` included, carry
  `X-Pleni-Version` (from package.json) and, when Pleni runs from a git copy, `X-Pleni-Build`: the
  short commit id from `readBuild()`, which reads only `.git/HEAD` and the branch it names (its file
  under `refs/`, else its line in `packed-refs`) in Pleni's own folder. A branch name with a part
  that starts with a dot is not read. `createServer({ version, build })` can set both for tests.
- **POST /api/settings** requires an authenticated `controlSession` (with key or device cookie),
  `X-Pleni: settings`, `Content-Type: application/json`, a body of at most 256 KB (room for the
  longest project list; every other `POST` below takes at most 64 KB), and an `Origin` (when
  present) whose host equals the request host. The body is cleaned with `cleanSettings`, saved,
  and the store reloaded. `remote.lan` and `remote.lanAddresses` always keep their saved values
  (only `POST /api/lan` changes them), `actions.limits` always keeps its saved value (only
  `POST /api/statusline` changes it), and in the demo `projectList` and `codexCloud` keep their
  saved values. Otherwise `remote`, `projectList` and `codexCloud` can be saved from any
  authenticated `controlSession`.
- **POST /api/signin** `{ secret }` needs no cookie, but the host gate and the same checks as
  `POST /api/settings`. When `secret` is the key, or a sign-in link that holds it (`?t=<key>` or
  `&t=<key>`), or else the password (`signin.checkPassword`), Pleni adds a device
  (`signin.addDevice`, named from the User-Agent by `deviceName`, `via` `'key'` or `'password'`)
  and answers `{ ok: true }` with `Set-Cookie: pleni-<local port>=d.<pass>; Path=/;
  Max-Age=31536000; HttpOnly; SameSite=Strict`. Otherwise it answers `401` (a wrong password, or no
  password set), or `429` while Pleni waits after wrong tries (with `Retry-After` in seconds), while
  another check runs, or when password sign-in has stopped. The key is checked first and always works.
- **POST /api/signout** `{}` needs the cookie and passes the same checks. A device's pass is
  removed at once (`signin.removeDevice`); either way the answer clears the cookie (`Max-Age=0`).
- **POST /api/dismiss** `{ id: '<key>|<kind>', at: number | null }` passes the same checks; `kind`
  is one of `needs`, `error`, `question`, `review`, `alert`, `paused`, `halted`, `note`, `stopped`,
  `mail`, `mailread`. It hides that notice while its `at` is not newer than the given time (a
  session's `needs` becomes null too), and `at: null` brings it back. `you|mailread` is the Mail
  page's "Mark all as read": the time of the newest mail the person has read. Dismissals are kept in `dismissed.json` next to the settings (at most
  1000), so every device sees the same; the demo keeps them in memory.
- **POST /api/placement** `{ key, reportsTo: nodeKey | 'you' | null }` passes the same checks and
  saves `people[key].reportsTo` (null removes it). It refuses the person, projects, sessions that
  are not on the map, and a boss below the session itself (a loop), and answers `{ ok: true }`.
- **POST /api/watch** `{ key, watch: boolean }` passes the same checks and saves
  `people[key].watch` (`false` removes it). Only a session on the map or a relay (`relay`, or a
  project mailbox's `relay:<box>`, on a tile of kind `relay`) can be watched: other keys get `400`, a
  tile that is not on the map `404`. It answers `{ ok: true }`. `POST /api/placement` moves a
  project's relay like any relay; it refuses project tiles, so an HQ project tile stays where its
  mailbox puts it.
- **POST /api/hide** `{ key, hide: true }` passes the same checks and saves `people[key].role =
  'hidden'` for a Claude Code, Codex, Grok, Kimi Code, Gemini CLI or Antigravity CLI session or helper on the map (kind session,
  agent or reviewer; other keys `400`, a tile not on the map `404`). It answers
  `{ ok: true, role }` with the role it had before (null for none). `{ key, hide: false, role }` puts
  that role back (one of `superintendent`, `coordinator`, `lead`, `worker`, or null to remove it),
  only when the session is hidden now; the session need not be on the map.
- **POST /api/open** `{ key }` passes the `controlSession` and `readJsonPost` checks. `openSession`
  in `src/open.js` makes the rest of the checks and opens the window on this computer; it answers
  `{ ok: true }` or `{ error }` with the status it gives. `platform` and `spawnProcess` (a stand-in
  for `child_process.spawn`) let tests run this without opening anything.
- **GET /api/rollover?key=<nodeKey>** needs an authenticated `controlSession`. It answers
  `rolloverInfo`'s `{ name, problem, file, ask, start, rename, handoffAt }`, or `{ error }` with
  its status. It starts nothing.
- **POST /api/rollover** `{ key, step: 'ask' | 'start', name }` passes the same checks as
  `/api/open`, then `rollover` in `src/rollover.js` makes the rest and opens the window. It answers
  `{ ok: true }` or `{ error }` with the status it gives. Both share the server's `openLimits`.
- **POST /api/new** `{ from: nodeKey, tool: 'claude' | 'codex', name }` passes the same checks as
  `/api/open`, then `newAgent` in `src/newagent.js` makes the rest and opens the window. It answers
  `{ ok: true }` or `{ error }` with the status it gives, and shares the server's `openLimits`.
- **POST /api/teleport** `{ from: nodeKey }` passes the same checks as `/api/open`, then `teleport`
  in `src/newagent.js` makes the rest and opens the window.
- **GET /api/send?key=<nodeKey>** needs an authenticated `controlSession`. It answers
  `sender.info`'s `{ problem, running, last, mode }`, or `{ error }` with its status. It starts
  nothing.
- **POST /api/send** `{ key, text, id }` passes the same checks as `/api/open`, then `sender.send`
  in `src/send.js` makes the rest and starts the hidden turn, with `logFile` the `sent.jsonl` next to
  the settings file. It answers `{ ok: true }` (or `{ ok: true, repeat: true }` for an `id` it has
  sent already) once the program has started, or `{ error }` with the status it gives.
  `createServer({ sender })` lets tests replace `createSender()`.
- **POST /api/hook** is the one API route that needs no key cookie: Claude Code's hooks cannot send
  it. Instead it strictly requires a local request (`isLocalRequest`: loopback socket, no
  `homeSockets`, `localhost`/`127.0.0.1`/`[::1]` host, and no `Tailscale-User-Login` or
  `X-Forwarded-For` headers), the secret in
  `X-Pleni-Hook`, `Content-Type: application/json` and a body of at most 4 MB; otherwise `403`, `415`
  or `413`. A browser cannot send that header to another site without asking first, and the host
  gate stops DNS rebinding. Its answer is the hook's: an empty body at once for a call Pleni does not
  hold (or cannot read), else the person's answer as JSON when it comes, or an empty body when the
  call is given back (see Answer questions). `start()`
  reads or makes the secret (`loadOrCreateHookKey`); the demo has none, so no call is answered.
- **POST /api/answer** `{ id, answer }` or `{ id, release: true }` passes the same checks as
  `/api/open` and answers or gives back a held question: `{ ok: true }`, or `{ error }` (`400` for an
  answer that does not fit, `404` for a question that is not waiting any more).
- **POST /api/answering** `{ key, on }` passes the same checks as `/api/open` and saves
  `people[key].answer` for a main Claude Code session on the map (other keys `400`, a session not
  on the map `404`).
- **GET /api/hooks** needs an authenticated `controlSession`. It answers `{ on, demo,
  port, ok, error, file, found, connected, stale, lines }`: `on` is `actions.answers`, the rest is
  `readHookSetup` for this port. It never holds the secret.
- **POST /api/hooks** `{ connect: boolean }` passes the same checks as `/api/open`, is refused in
  the demo (`409`), connects or disconnects with `backupDir` the `backups` folder next to the
  settings, gives back every held question on Disconnect, and saves `actions.answers`. It answers
  `{ ok: true, backup }`, or `{ error }` with the status it gives.
- **GET /api/dispatch** needs an authenticated `controlSession`. It answers
  `{ on, demo, hq, boxes: [{ id, name }], error }` from `listMailboxes` (`actions.dispatchTask`),
  never exposing raw folder paths.
- **POST /api/dispatch** passes the same checks as `/api/open`, is refused when
  `actions.dispatchTask` is off (`403`) or in the demo (`409`), and calls `app.dispatcher.dispatch`
  in `src/dispatch.js` to write `tasks/<TASK-ID>/assignment.md` atomically in the chosen HQ or
  project mailbox, reloading the store and returning `{ ok: true, id, box, boxName, file }`.
- **GET /api/github** (`?fresh=1` for Look again) needs the key or device cookie. It answers `{ on, merge,
  method, error, repos }`. `on` is `settings.github.live`; `merge` is true when `live` and `merge`
  are both on and the request is an authenticated `controlSession`; `method` is
  `settings.github.mergeMethod`. When `on` is false, `repos` is empty and nothing runs. Otherwise
  `error` and `repos` come from `github.status` for the repositories on the map (`node.github`,
  reviewers left out), then every repository of each of the person's projects
  (`settings.projectList[].repos[].repo`, in list order, each once), or from `demoGithub` in the
  demo. The same list is the `known` set a merge must be in. `createServer({ github })` lets tests replace `createGithub()`.
- **GET /api/cloud** (`?fresh=1` for Look again) needs the key or device cookie and answers any signed-in
  device `{ on, demo, at, tasks, error }`. `on` is `settings.codexCloud.live` (always true in the
  demo). When it is false, the answer is `{ on: false, demo, at: null, tasks: [], error: null }`
  and codex is never run. Otherwise `at`, `tasks` and `error` come from `cloud.status({ fresh })`
  (see `src/cloud.js`), or from `demoCloud(now)` in the demo, which runs nothing. `POST
  /api/settings` keeps the saved `codexCloud` only in the demo. `createServer({ cloud })` lets tests replace
  `createCodexCloud()`, which runs codex from `codex-cloud` next to the settings file.
- **GET /api/mail** (`?all=1` for every message) needs the key cookie. It answers `{ on: false, name:
  null, readAt: null, messages: [] }` without agent mail, else `{ on: true, name, readAt, messages }`
  from `store.mail({ all })`: the person's mail name, the `you|mailread` time (or null), and up to
  100 messages, newest first: `{ id, to, toName, from, fromName, at, unread, text, toYou, fromYou }`
  (and `fromBox`, `box` and `boxName` where they apply, above).
  Without `all`, only messages to or from one of the person's mail names (`personMailKeys`: the
  relay's `owner_name`, `owner`, the name in Settings). `text` is the whole message (at most 64 KB),
  null when `content` is `none`. The mailbox source reads these files only for this request
  (`source.mail({ keys, all })`), never on a poll; the demo makes them from its own mail.
- **GET /api/models** needs the key or device cookie. It answers `{ edit, here, demo, codex, claude }`:
  `edit` is `settings.models.edit`, `here` whether the request is an authenticated `controlSession`,
  `codex` is `readCodexModels` for `roots.codex` and `claude` is `readClaudeModels`
  for `roots.claude`, each with the models of that tool's sessions on the map (reviewers left out),
  or `demoModels()` and `demoClaudeModels()` in the demo. It only reads.
- **GET /api/usage** needs the key or device cookie, and any signed-in device may read it (it only reads,
  like the snapshot). It answers `{ demo, limitsOn, at, tools }`, the shape `createUsage().read()` gives (see
  Usage) plus `limitsOn` (`settings.actions.limits`, false in the demo), with `?fresh=1` to skip the 30-second reuse. In the demo it answers `demoUsage(now)`:
  made-up numbers, limits for Claude Code (`from: 'statusLine'`) and Codex (`from: 'files'`) and
  none for Grok, Kimi Code, Gemini CLI and Antigravity CLI (which also has `counted: false`); it reads no folder. `createServer({ usage })` lets tests replace it.
- **GET /api/statusline** needs an authenticated `controlSession`. It answers `{ on,
  demo, ok, error, file, found, connected, stale, previous, lines }`: `on` is `settings.actions.limits`
  and the rest is `readStatusSetup`. In the demo it answers a fixed made-up state (`on: false`,
  not connected, made-up `lines`) and reads no file.
- **POST /api/statusline** `{ connect: boolean }` passes the same checks as `/api/hooks` (authenticated
  `controlSession`, `400` for a body that is not a boolean `connect`, refused in the demo) and calls
  `statusSaver.connect` or `.disconnect` with the root of Claude Code and Pleni's own folder, then
  sets `actions.limits` to `connect`. It answers `{ ok, backup, note }`. `createServer({ statusSaver })`
  lets tests replace it.
- **POST /api/models** `{ app: 'codex' | 'claude', tag, sergeant?, worker?, types?, add? }` (`app`
  is `codex` unless it is `claude`; the root is that tool's) passes the same checks as
  `/api/open`, needs `settings.models.edit` (`403` otherwise), and is refused in
  the demo (`409`). `createModelSaver().save` makes the rest, with `backupDir` the `backups` folder
  next to the settings file, and its answer is sent with the status it gives.
  `createServer({ modelSaver })` lets tests replace it.
- **POST /api/github/merge** `{ repo, number, head }` passes the same checks as `/api/open`, needs
  `github.live` and `github.merge` (`403` otherwise), and is refused in the
  demo (`409`). `github.merge` makes the rest, with `settings.github.mergeMethod` and the
  repositories on the map, and its answer is sent with the status it gives.
- **GET /api/devices** needs an authenticated `controlSession`. It answers `{ addresses: ['https://<host>/' for each remote.hosts], key,
  knocks: [{ host, login, at, allowed }], password: { set, at, locked, problem }, lan: { on,
  addresses: [{ address, name, url, ok, error }] }, devices: [{ id, name, via, at, seen }],
  devicesProblem, demo }`: the turned-away devices newest first, where `allowed` is whether both
  are on the lists now; `signin.passwordInfo()`; `lan.state()`; and the signed-in devices, last
  used first (`signin.devices()`), with `signin.devicesProblem()`. Over plain HTTP Wi-Fi
  (`homeSockets`), `key` is `null` so the non-revocable master key never travels over unencrypted
  Wi-Fi.
- **POST /api/devices** `{ remove: '<device id>' | 'all' }` passes the same checks as `/api/open`
  and signs out one device (`400` for an id that is not 12 base64url
  characters, `404` when it is gone) or every one. It answers `{ ok: true, removed }`, or `500` when
  the sign-out could not be saved.
- **POST /api/password** passes the same checks as `/api/open`:
  `{ password: '<new>' }` sets or changes it (`signin.setPassword`; `400` when it does not fit),
  `{ password: null }` removes it, and `{ unlock: true }` turns password sign-in back on. Signed-in
  devices stay signed in. Wi-Fi access starts or stops with the password; the answer is
  `{ ok: true, password, lan }` once it has.
- **POST /api/lan** `{ on: true, address? }` or `{ on: false }` passes the same checks as
  `/api/open`, and is refused in the demo (`409`) and, to turn on, without a
  password (`409`). On adds `address` (or, when left out, the likeliest of `lan.present()`) to the
  end of `remote.lanAddresses`; it must be one of this computer's home-network addresses now
  (`409` otherwise, or when there is none). Off empties the list. It saves `remote.lan` and answers
  `{ ok: true, lan }` once the listeners have started or stopped.
- `GET /api/settings` returns `{ settings, file, roots, nodes: [{ key, title, platform, kind }], platform }`,
  where the last `platform` is the server's `process.platform`. `nodes` holds the snapshot's nodes
  and its `hiddenSessions`, so Settings can name hidden sessions.
- JSON responses use `Content-Type: application/json; charset=utf-8`. Errors are `{ error }` with a
  plain-words message and never include stack traces or file contents.

## Page (`public/`)

- Hash routes: `#/` map (default), `#/list`, `#/projects` and `#/projects/<id>`, `#/activity`, `#/tasks` (only with a mailbox),
  `#/pulls` (shown in the menu only when a session on the map is in a GitHub repository),
  `#/cloud` (shown only while `snapshot.codexCloud.live` is true),
  `#/settings`, and `#/settings/<group>` for one group of settings (`basics`, `team`, `models`,
  `sources`, `alerts`, `buttons` or `devices`).
- **Pop-out windows:** **Pop out** in the Map and List headers, and the pop-out button in a side
  panel's header, open that view or that panel in a window of its own (`window.open`, named
  `pleni-map`, `pleni-list` or `pleni-session-<key letters>`, so popping out the same one again
  brings that window forward; a blocked window says so in the notice at the bottom). The window is
  this same page with `#/map?popout`, `#/list?popout` or `#/session/<encoded key>?popout`
  (`popoutFromHash`, read once at start into `S.popout`). It polls Pleni by itself, so it stays
  live. It hides the app bar, the Needs you blocks and the Pop out buttons, but keeps the notices
  (such as "Cannot reach Pleni"), the sign-in box and the Usage button. It ignores address changes, and leaves alerts
  to the main window (no `checkAlerts`). A link to another page of Pleni (`#/...`) opens in the
  window that opened the pop-out, or in a new tab when that window is gone. A session's window
  shows that panel as the whole page, not as a dialog: Esc does not close it, its close button
  ("Close this window") closes the window, and the window's title is the session's name. Hiding
  that session closes its window. When the browser will not close the window (a pasted or restored
  pop-out address opens a plain tab), the tab turns into Pleni's normal page at `#/map`.
- **Usage popup:** a **Usage** button (`data-usage`, before Pop out) in the Map and List headers'
  `.view-tools`. A pop-out window keeps it (only `[data-popout]` buttons are hidden there). It opens
  `<dialog id="usage" aria-labelledby="usage-title">` with `showModal()`, so Esc closes it natively,
  keyboard focus stays inside, and the close button (`data-usage-close`), a click on the dim area (only
  when the press began there too, so a text selection that ends there does not close it), a
  change of address, and the Settings link close it. On close, focus goes back to the button that
  opened it (not when the person left for Settings). It shows "Reading your usage…" until
  `GET /api/usage` answers, and a plain error when that fails or the answer is not a JSON object (with
  the last good numbers kept, and a note, when it fails later). It asks when it opens and every 60 seconds while it is open (not
  while the page is hidden), and stops when it closes; an answer that arrives after it closed is
  ignored. A new answer goes through `setHtml`, so nothing is repainted when the words did not
  change, and the scroll place and a focused link are kept. Times in it are clock times, never "5 min ago", so
  a quiet minute changes nothing. One card for each tool whose `on` is true (a plain line when all
  six are off), with the tool's mark and name (and a Codex plan name when it has one):
  - **Plan limits.** One bar for each window: `role="meter"` (0 to 100, `aria-label` and
    `aria-valuetext`) with the words in front, such as "5-hour limit: 63% used, resets at 4:30 PM"
    or "Weekly limit: 22% used, resets Mon 9:00 AM" (a name from `window.name`, else 300 minutes is
    the 5-hour limit and 10080 the weekly one, else "N-hour limit"; "resets at" a clock time for
    later today, a weekday and time within 6 days, a date after that). The bar turns amber from 80%
    and red from 95%, with the number always in words too. Under the bars: "As of 3:04 PM, from
    Codex's own files" or "from Claude Code's status line". A window whose `resetsAt` is past shows
    no bar, only "Reset at 4:30 PM. The new number comes with the next reply."
  - **No limits.** Claude Code, when `limitsOn` is true: "Connected. Your limits show here after
    Claude Code's next reply in a trusted folder (Pro, Max and Ultra plans only)." and the claude.ai
    link. Otherwise: "Connect Claude Code to see your plan limits here." with a link to
    `#/settings/buttons`, and "See them on claude.ai" (`https://claude.ai/settings/usage`,
    `target="_blank" rel="noopener noreferrer"`). Codex: "Codex saves its limits after each reply. None
    in the last 7 days." and a link to `https://chatgpt.com/codex/settings/usage`. Grok, Kimi Code and
    Gemini CLI: "<Tool> does not save plan limits on this computer. In <Tool>, type /usage." (`/stats`
    for Gemini CLI). A tool with `counted: false` (Antigravity CLI): "The <Tool> files that Pleni
    reads hold no token counts or limits, so Pleni cannot show them here. In <Tool>, type /usage to
    see how much of each model's limit is left.", and no tokens part (its `error` still shows). Pleni
    says only what it found: Antigravity CLI's own `/usage` checks its quotas in files that Pleni
    never opens and on its server.
  - **Tokens.** "Today: 1.2 million tokens" and "Last 7 days: 8.4 million tokens" (`total`; "at
    least" in front when `atLeast`, with a note that Pleni stopped reading early), each with a line
    "Sent 900k · written back 250k · saved to memory 40k · read again from memory 40 million (not
    counted)" (`input`, `output`, `cacheWrite`, `cacheRead`). Numbers are in plain words: whole
    numbers under 1000, then `k`, `million` and `billion`. A tool with an `error` shows that
    sentence in place of its tokens.
  - A footer: "Pleni counts tokens from the session files on this computer. It never asks the AI
    companies. Each tool counts tokens its own way, so compare a tool with itself."
- **Full screen:** the fourth map button (`data-zoom="full"`, `aria-pressed`), or `F` when the map
  has focus, adds `body.map-full`, which hides everything but the map, its legend and its buttons,
  and asks the browser for full screen (`document.documentElement.requestFullscreen`, so a tile's
  side panel still shows). Where the browser has no full screen (`document.fullscreenEnabled`
  false, as on an iPhone), the map fills the window instead; the button is then named "Fill the
  window". The button, `F` or Esc leaves it. When the map only fills the window, Esc closes an open
  side panel first, and Esc while carrying a tile only puts the tile back. In the browser's own full
  screen, the browser takes Esc: it leaves full screen (`fullscreenchange`), and an open side panel
  stays open until the next Esc. Changing the view leaves full screen too, the browser's included.
  The map refits on its own when the person has not moved it.
- **Map:** a left-to-right tidy tree of tiles (`W 268 × H 128`, gaps 96 × 22, padding 48) joined by
  rounded orthogonal lines. A line glows while its edge is `active`; three small packets travel down
  (planner/parent → child, teal) or up (child → parent, purple). Pan with drag, zoom with Ctrl+wheel,
  pinch, the `+`/`−`/fit buttons, and the keyboard (`+`, `-`, `0`, arrow keys, `F` for full screen)
  when the map has focus.
  The view refits only when the content no longer fits and the person has not moved it. A
  Working/Everyone switch (remembered in `localStorage` as `pleni.mapMode`) hides quiet sessions.
  Working mode always keeps the person and the AI tool tiles. Next to it, the **AI tools** button
  (`data-tool-tiles`, `aria-pressed` from `snapshot.toolTiles`) gets the saved settings, flips
  `toolTiles`, and saves them all, the same as the **AI tool tiles** box under Settings → You and the
  map. Any signed-in device may change it, since it only changes the map. While it is pressed,
  Working mode also keeps the relay, and the map shows the tool tiles (not the welcome page) even
  with no sessions. A tool tile's side panel lists what hangs under it, with **See token use**
  (`data-usage`) and a link to Settings → Sources. For a tool whose tokens Pleni does not count
  (`USAGE_UNCOUNTED` in the page, the tools with `counted: false`: Antigravity CLI), it has no See
  token use button but "Pleni cannot count the tokens of <Tool>. In <Tool>, type /usage to see how
  much of each model's limit is left." (the command from `USAGE_COMMANDS`).
  Dragging a session or relay tile more than 6 px onto another tile (or onto the person) posts
  `/api/placement`; valid bosses light up, Esc or a drop elsewhere cancels, and a short notice offers
  Undo. The drawer's **Reports to** menu does the same from the keyboard, with **Automatic** to undo.
- **Tile:** platform mark (Claude Code, Codex, Grok, Kimi Code, Gemini CLI or Antigravity CLI; Grok, Kimi Code and Antigravity CLI are plain letters, G, K and A, and Gemini CLI a plain diamond, not their makers' logos), title, rank, model label, status dot and words
  ("Needs you", "Working", "Finished", "Idle", "Done", "Error"), the current activity or last text, and how
  long ago.
- **List:** a table of sessions grouped by project with status filters; it is also the accessible
  alternative to the map.
- **Projects:** `#/projects` lists the projects of `snapshot.projects`, one card each: the name
  (a link to `#/projects/<id>`), each repository as a link to `https://github.com/<repo>` (new tab,
  `rel="noopener noreferrer"`), what its sessions are doing in the List's words (working, need you,
  idle, errors) and when the newest was last active; a project with no sessions says "No sessions in
  this folder right now." ("in these folders" when it has more than one). With no projects, it says
  "No projects yet. A project groups the sessions that work in its folders, such as the apps of one
  product, and can list its GitHub repositories." `#/projects/<id>` has an **All projects** link,
  the name, how many folders it has on this computer with their short names ("2 folders on this
  computer: Portal, API", never a path), every repository as a link, after its short name when it
  has one, **Edit** and **Delete**, then the sessions whose `projectIds` hold the id, in the List's
  table and order (a row is indented only when the session it reports to is also shown); a click
  opens the side panel as on the List. An id that is not in the snapshot says "This project is gone.
  It may have been deleted." **New project** and **Edit** open a form on the page (not a pop-up):
  Name (required, up to 80); **Folders on this computer**, one row each, at least one: Folder <n> (a
  full path, up to 500 characters; "Pleni shows the sessions working in any of these folders, or in
  a folder inside one.") and Short name (optional, up to 40); and **GitHub repositories**
  (optional), one row each: Repository <n> (`owner/name`, and a pasted
  `https://github.com/owner/name` address is cut down to that) and Short name. **Add a folder** and
  **Add a repository** add a row (up to 20 of each, then a note says so) and move focus to it;
  **Remove** takes a row out (a project keeps at least one folder row). A row left empty is not
  saved. A wrong field gets a plain message under it (`aria-invalid`, `aria-describedby`), and so
  does a folder or repository that is in the list twice. Saving reads `GET /api/settings` (the
  snapshot never has folders), changes only `projectList` (a new entry gets 12 random lower-case
  letters and digits as its id), refuses in plain words when all projects together would pass 100
  folders or 100 repositories, and posts the whole settings object like the Settings page does, then
  asks for a new snapshot. It says "Saved.", or "Not saved. <reason>", and names anything Pleni
  changed in what was sent (folders or repositories it left out, a name it clipped). The form's text
  lives in page state, not in the markup that the 4-second poll repaints, so a poll never resets
  what the person is typing; adding or removing a row draws the form again from that state.
  **Delete** asks first, in place ("Delete this project? Pleni only forgets it. No files or sessions
  change.", **Delete**, **Keep it**). New, Edit and Delete are offered on any signed-in device (not
  in the demo). The Settings page's **Restore defaults** keeps the project list.
- **Activity:** the event feed, newest first.
- **Mail:** shown when the mailbox has agent mail (`snapshot.mail`), with the number of new
  messages beside its name. It asks `GET /api/mail` when it shows and again when `snapshot.mail`
  changes. **With you** lists the messages to and from the person; **All mail** lists every
  message. Each shows who wrote to whom, when, and the whole text (line breaks kept). A message to
  the person is **New** while it waits in `new/` and is newer than `readAt`; a message to an agent
  still in `new/` says **Not read yet**. Each message to the person has the command that answers
  it, with a Copy button: `& '<mailbox>\bin\agent-mail.ps1' -Send -From '<name>' -To '<sender>'
  -Text 'your answer'` (`.\bin\agent-mail.ps1` when Pleni does not know the mailbox folder). A
  message that came from another mailbox (`fromBox` is not the box it is in) adds `-Box '<fromBox>'`
  before `-Text`, so the answer goes back to the sender's mailbox; a lone mailbox's message from HQ
  gets `-Box 'hq'`.
  **Mark all as read** posts `you|mailread` with the newest new message's time; the files stay
  where they are. A "Mail for you" notice opens this page, and so does its pop-up.
- **Tasks:** mailbox tasks with state and attention. In an HQ (`snapshot.boxes`), one group for each
  mailbox: HQ first, as "HQ", then each project by name, each with its open tasks, its closed ones
  folded, and the error when Pleni cannot read that mailbox. The Mail page then says which mailbox
  each message is in ("in Notes"); a project's answer command is `.\bin\agent-mail.ps1`, to run in
  that project's mailbox folder, which the page is never told. A relay's side panel names its
  project (HQ's says it wakes the orchestrator), an HQ project's tile and side panel show when its
  mailbox cannot be read, the notices at the top say so too, and Settings, under Sources, lists the
  HQ's projects. A session's rank line names its folder unless a project tile is above it. When
  `snapshot.actions.dispatchTask` is true (and a mailbox is configured, not in demo, signed in),
  the Tasks page shows **Dispatch task**, which opens a modal asking `GET /api/dispatch` (and
  `GET /api/models` for worker types and models) for mailboxes and options: target mailbox (HQ or
  project when HQ is active, default when single mailbox), AI Tool/Lab (`claude`, `codex`,
  `gemini`, `grok`, `kimi`), Worker type / Model & Effort, Priority (`1..5`), Task title, and Task
  instructions & acceptance criteria, posting to `/api/dispatch`.
- **Pull requests:** one card per GitHub repository (`node.github`) of the sessions on the map, with
  links to its Pull requests, Branches and Checks (Actions) pages on github.com. Under it, each
  branch (the session's `subtitle`), main branches (`main`, `master`, `trunk`, `develop`) first,
  with the main sessions on it; a helper shows only on a branch no main session of its repository
  works on. A branch that is not a main branch and whose name is only letters, digits and
  `. _ / -` links to **Its pull request** (`/pulls?q=is:pr head:<branch>`) and **Open a pull
  request** (`/compare/<branch>?expand=1`). Links open in a new tab with `rel="noopener
  noreferrer"`. A session's Details tab has a GitHub row with the same links. With live GitHub
  status on, the page asks `GET /api/github` when the view shows and then once a minute while it
  stays open and visible; **Look again** asks with `?fresh=1`. A bar says "Live from GitHub, checked
  <time>". Each branch shows its pull request (an open one first, else the newest; none for a main
  branch or one from a fork): `#<number> <title>` linking to it, when it last changed, pills for its
  state, checks, review and merge state, and up to three failing checks. An open one takes the place
  of the branch's two links. Open pull requests on other branches show under **Other open pull
  requests**. An error shows once at the top when every repository has the same one, else on each
  card. When `merge` is true, an open pull request that `canMerge` has **Merge**,
  which asks first ("Merge #17 into main with “Squash and merge”? This changes main on GitHub.",
  **Merge now**, **Cancel**) and posts `/api/github/merge` with the commit id the page showed. The
  answer shows in the row, takes the focus, and is read out. One that cannot be merged yet says why.
  Saving Settings drops the last answer, so the view asks again.
- **Cloud:** always in the nav, in two parts. **Claude Code cloud sessions:** Claude Code gives
  other programs no list of them, and Pleni never reads the person's claude.ai login, so this part
  has an **Open your Claude cloud sessions** link to `https://claude.ai/code` (a new tab,
  `rel="noopener noreferrer"`) and, with Live GitHub status on, the pull requests in the `GET
  /api/github` answer whose branch starts with `claude/` (the branches cloud sessions push), open
  and draft ones first, then the newest, at most 20: each with its title and number linking to
  GitHub, its state and checks pills, the repository, the branch and "Updated". The page asks
  `GET /api/github` as the Pull requests page does, only while it is open. With Live GitHub status
  off it says to turn it on in Settings, under Sources; a note says a session that has opened no
  pull request shows only on claude.ai/code. **Codex cloud tasks:** the person's Codex cloud tasks, newest first, from `GET /api/cloud`. The page asks when
  it opens and then once a minute while it stays open and visible, never on another page; **Look
  again** asks with `?fresh=1`. Each task shows its title, a status chip in plain words (`pending`
  "Working", `ready` "Ready", `applied` "Applied", `error` "Error", else "Unknown"), the environment
  name, "Updated" with the List's ago words, "3 files · +120 −14", "Has a pull request" when
  `review` is true, "N tries" when `attempts` is more than 1, and **Open on chatgpt.com** (a new tab,
  `rel="noopener noreferrer"`, only for an address of the form
  `https://chatgpt.com/codex/tasks/<id>`). A note says that Pleni shows titles and status, never
  messages. Empty: "No Codex cloud tasks." An error shows its plain message and **Look again**.
  While the setting is off, this part says so (the Cloud link stays, for the Claude part). Saving
  Settings drops the last answer.
- **Drawer:** clicking a tile opens the session's details and live recent events from
  `/api/session`. Esc closes it; focus is trapped while open and returned afterwards. Control
  buttons are shown only when signed in. When `snapshot.actions.openTerminal` is true, the Now tab
  of a Claude Code session, a Codex thread or a Codex helper has an **Open in PowerShell** button
  that posts `/api/open`; a Claude Code helper's has **Open its session in PowerShell**, which opens
  the session it works inside. The answer shows in the status line under the tabs; a refusal fades
  after 20 seconds, so the button does not look stuck once its reason has passed. When
  `snapshot.actions.rollover` is true, the Now tab of a main Claude Code session or Codex thread has
  **Roll over…**. It opens a section that asks `GET /api/rollover` (again every 5 seconds while
  open) and shows the four steps: the exact ask message with **Ask in PowerShell** and **Copy the
  message**, closing the old session (`/exit`, or `/quit` for Codex), the exact start message with
  **Start in PowerShell** and **Copy the message** (plus `/rename <name>` and its copy button for
  Codex), and a check. Each button posts `/api/rollover`; its answer shows under that step and is
  read out through the page's live region. The check finds the newest other session of the same tool
  whose title is the name and that started later, links to it, and says when the relay now wakes it
  (its parent is the relay tile). It says whether the handoff note is there, and when it was
  written. A session without a usable name shows the reason instead of the steps. When
  `snapshot.actions.newAgent` is true, the Now tab of a main Claude Code session or a Codex thread
  (not a reviewer) has **New agent here…**. It opens a section with Tool (Claude Code or Codex, the
  session's own tool first), Name, and **Start in PowerShell**, which posts `/api/new` (Enter in the
  name box does the same). The page checks the name with the server's rule first and marks the box
  when it is bad. For Codex it shows `/rename <name>` with a copy button. The answer shows under the
  button and is read out through the page's live region. A repaint keeps a text box's caret where it
  was, so typing goes on while the panel updates. When `snapshot.actions.teleport` is true, a main
  Claude Code session's Now tab has **Bring a cloud session here**, which posts `/api/teleport`; its
  answer shows in the status line under the tabs, like Open in PowerShell. When
  `snapshot.actions.send` is true, the side panel of a main Claude Code session or Codex thread has
  a **Chat** tab after Now: the messages to the session and its answers from the recent events
  (`user`, `assistant` and `error` events with text, the newest 60, newest at the bottom, kept
  scrolled to the bottom while the person is there), a **Message** box (at most 8,000 characters;
  the count shows from 7,000) and **Send** (Ctrl+Enter does the same). The tab is built once and
  only its parts change, so a repaint never touches what the person types; a message not sent yet is
  kept while the page is open, also when the panel closes. While the tab shows, the page asks
  `GET /api/send` every 4 seconds, and the line under the box says why a message cannot go out now
  (the button then has `aria-disabled="true"` and says why when pressed). Send posts `/api/send`
  with a new one-time `id` for each message (the same `id` again when the person retries the same
  text), and the line says "Sent. Pleni is waiting for the answer…", then "Answered" or that the
  turn ended with an error, read out through the page's live region. The help under the box says what
  a sent message may do (`mode`) and that it uses the person's plan. When `snapshot.actions.answers`
  is true, a main Claude Code session has **Answer its questions in Pleni** under Tell me if this
  stops working, a box that posts `/api/answering` (Settings' own copy is updated too) and says how
  long Pleni holds a question. Each held question of the session (`snapshot.asks` whose `on` is its
  key; the person's own side panel shows those on `you`) is a section at the top of the Now tab: for
  a question, each question as a group of radio buttons (check boxes when `multiSelect`) with
  **Other** and a box for the person's own words (typing there picks Other), then **Send answer**; for
  a plan, the plan (line breaks kept, scrolls by itself), a box for what should change, **Approve the
  plan** and **Keep planning**; for a permission prompt, the tool and its detail, a box for why not,
  **Allow once** and **Deny**. Every kind has **Answer in the session instead** (`release`) and says
  until when Pleni holds it. Picks and typed words are kept per question while it waits, so a
  repaint never loses them. The answer posts `/api/answer`; its result shows under the tabs and is
  read out. Sessions and the relay have a **Tell me if this stops working** box that posts
  `/api/watch`; Settings' own copy of the settings is updated too, so saving Settings later keeps it.
- **Settings:** every field in `DEFAULTS`, saved with `POST /api/settings`. Under the Settings
  title, the page says which version runs ("This is Pleni 0.2.0 (commit 0c5808a)."). The form is
  split into seven groups, shown as tabs (`role="tablist"`; arrow keys, Home and End move between
  them): **Basics** (You and the map; What the page shows, with Finished for, Call a turn stuck
  after and Reviewers folded under **More choices**), **Team** (Names and roles, Chain of command,
  Projects, Ranks by model with its words folded), **Models** (Codex models, see below), **Sources** (Where Pleni looks, Mailbox,
  GitHub: Live GitHub status, Merge button, How to merge; Codex cloud tasks: **Show my Codex cloud
  tasks**, `codexCloud.live`),
  **Alerts** (Needs you, with `alerts.stoppedMinutes` and the Pop-ups box; Roll over soon, with
  the three `rollSoon` limits), **Buttons** (Open sessions: Open in PowerShell, New agent, Bring a
  cloud session here and Roll over, and a line when the computer does not run Windows; Dispatch
  task: **Show the Dispatch Task button**, `actions.dispatchTask`; Send
  messages: the `actions.send` box and **A sent message may**, `send.mode`: "Read files and answer"
  or "Also change files in its folder"; Answer questions: what `GET /api/hooks` says, asked when the
  group opens, with **Connect Pleni to Claude Code**, **Connect again** or **Disconnect** posting
  `/api/hooks` (Settings' own copy of `actions.answers` follows), Claude Code's settings file, the
  lines Connect adds in a fold, and **Hold a question for**, `answers.waitMinutes`; Plan limits from
  Claude Code: what Connect does in plain words, then what `GET /api/statusline` says, asked at the
  same times as `/api/hooks`: **On** (Pleni's status line is in Claude Code's settings), **Needs
  Connect again** (it is from another place, or `actions.limits` is on and Pleni's status line is
  gone, with a note when the person's own is there instead) or **Off**, with
  **Connect plan limits**, **Connect again** or **Disconnect** posting `/api/statusline` (Settings' own
  copy of `actions.limits` follows; a Disconnect that left the file alone shows the reason, not
  "Pleni took its status line out"; keyboard focus moves to the box's first button when the one
  pressed is gone), a line that says the person's own status line keeps showing
  when there is one, Claude Code's settings file, and the lines Connect adds in a fold; in the demo
  "The demo has no Claude Code to connect.") and **Devices**
  (Password; On this Wi-Fi; Signed-in devices; Through Tailscale; Allowed through Tailscale, with
  the port; and where the settings file is). When signed in, the group asks `GET /api/devices`
  when it opens and every 5 seconds while it shows (and hides the master key on plain HTTP Wi-Fi,
  where `key` is `null`).
  - **Password:** with none, two `new-password` fields and **Set the password**; with one, when it
    was set, **Change the password** (the same fields, **Save the new password**, **Cancel**) and
    **Remove the password** (which asks first). After too many wrong tries it says password
    sign-in is off, with **Turn password sign-in back on** and **Set a new password**. Each posts
    `/api/password`. The page checks the length and that both fields match first. Enter in a field
    sets the password and never saves the form, and the message line sits outside the repainted
    box, so it never clears the fields.
  - **On this Wi-Fi:** **Open Pleni on this Wi-Fi** (only with a password; it chooses the likeliest
    of `lan.others` and names it), **Open Pleni here** next to each other address, and **Turn Wi-Fi
    access off** post `/api/lan` (Settings' own copy of `remote.lan` and `remote.lanAddresses`
    follows). While on, it shows the first working address as a QR code (`qrSvg` from
    `public/qr.js`) and text with its adapter's name and **Copy the address**, more working
    addresses in a fold, the addresses that failed, and the other addresses of this computer (in a
    fold when one works). With none working, it says Pleni does not answer on this network. It also
    says what to do when Windows asks about Node.js, and that the address has no padlock. The demo
    says it does not open.
  - **Signed-in devices:** each device's name, how and when it signed in, and when it was last
    used, with **Sign out**, and **Sign out every device**; each posts `/api/devices`.
  - **Through Tailscale:** this computer's address, the address for other devices with **Copy the
    address** (or the three setup steps, `tailscale serve --bg <port>`, open it on the other
    device, Allow, when none is set), the devices turned away lately with **Allow**, and (when
    `key` is present, not `null` over plain Wi-Fi) **Copy the key** and **Copy a sign-in link**
    (`https://<host>/?t=<key>`). Allow adds the host and the login to the lists and saves when no
    other change waits to be saved; otherwise it fills them in and asks to save.
  - On another device, **This device** also shows which address the page is using, to bookmark it,
    and **Sign out of this device** (`POST /api/signout`, then the page starts again), alongside the
    Password, Wi-Fi, Signed-in devices, and Tailscale controls.

  `#/settings/<group>` opens a group, and choosing a tab puts its group in the address. **Find a setting** shows, from every group, the sections whose group
  name, heading, notes, rows, or a few extra words (`data-find`) have each typed word at the start
  of a word. It marks the matching rows, opens a fold that holds a match, hides the tabs, and says
  how many sections match; Esc clears it. All groups are one form, so Save sends every field.
  Before saving, the page checks the form: whole numbers within the server's limits, full folder
  paths, host names, and Tailscale logins (`name@domain`), at most 20 of each. A bad field gets
  `aria-invalid="true"` and a plain message tied to it with `aria-describedby`, and its tab gets a
  red dot. The message under the form names the groups that hold bad fields. Focus moves to the
  first bad field in the open group, or else the first one, after opening its group and fold.
  Nothing is sent. After a save, the page compares what the server saved with what it sent and
  names any value the server had to change; the port message uses the saved port.
- **Settings → Models:** the **Change models** box is `models.edit`, saved with the other
  settings. Under it are a **Codex** section and a **Claude Code** section. The page asks
  `GET /api/models` when the group opens (and **Look again**). Each section shows where its tool
  keeps its settings and any `notes`, then menus for **Sergeants and new threads** (Model,
  with "Codex default"; Effort, with "Codex default"), **Workers** (Model, with "Same as its
  sergeant"; Effort, with "The sergeant chooses"), and a table of **Worker types** (type and file,
  when a sergeant uses it, Model with "Same as other workers", Effort with "The sergeant chooses";
  at phone width each type is a card with its cells named). An effort menu offers the levels its
  model takes, from Codex's list, else every level. A model menu offers `codex.models`; without
  Codex's list it adds **Another model…**, which opens a box for a model name. The menus are off
  unless `edit` and `here` are both true, and a note says why. The section keeps its own copy of
  the values, apart from the other settings, and **Save to Codex** posts only what changed, with
  `tag` (null for "Codex default" and the like). **Add a worker type** (a fold, which stays open
  through a repaint) posts `add` with a name, when a sergeant uses it, and a model. Each answer
  shows next to the buttons and is read out, and the section asks again after it; a line Pleni
  will not change says so under its menu. Enter in the section never saves the whole form, and the
  main Save settings button saves the box but no model line. The Claude Code section is the same,
  with **Save to Claude Code**, `app: 'claude'`, "Claude Code default", **Another model…** always
  offered, and these changes: its sergeant Effort is off until a model is picked, and picking a
  model shows the effort `modelEfforts` holds for it (which counts as a change only when it
  differs); a worker's Effort row only says that Claude Code has no such setting; and a worker
  type's Effort offers `typeEfforts`.
- **Version:** the app bar shows the version beside the name (hidden at phone width, like the name;
  its tooltip adds the commit). The page keeps the first `X-Pleni-Version` and `X-Pleni-Build` it
  gets; when a later snapshot answer carries others, Pleni was updated and started again, and a
  notice says "Pleni was updated. It now runs version …. Reload this page to use it."
- **Agent mail:** a tile whose `mail.unread` is above 0, the person's included, gets "N new
  messages" on its bottom edge (and in its label for screen readers). The Now tab of a tile with
  `mail` says what waits for it and since when, and whether the relay wakes it for mail ("Nothing
  wakes it for mail. It sees mail only when it checks." otherwise). The person's tab says how to
  read their mail in PowerShell, in the mailbox's `bin` folder: `.\agent-mail.ps1 -Read -Me
  '<name>'`. A tile with `mail.toYou` also gives that command and the one to answer it:
  `.\agent-mail.ps1 -Send -From '<your name>' -To '<its name>' -Text 'your answer'`. Pleni sends
  no mail. Feed lines read "<sender> sent mail to <receiver>", up when the receiver is above the
  sender on the map, else down; a side that is not on the map shows its mail name. A relay wake
  reads "Relay woke <agent>". Working mode shows the relay while one of its lines is lit, and always
  while the AI tools button is pressed.
- **Chosen or default:** where a tile, a List row or the side panel shows a sub-agent's model and
  effort, a part its sergeant did not choose (`chosen.model` or `chosen.effort` false) ends with
  "(default)", and both with "(defaults)": "Sonnet 5.5 · max effort (defaults)". The Details tab
  has Worker type (`workerType`) and Who chose them ("The session that started it", "Nobody: both
  are defaults", or which one it chose), and under the table, where defaults come from: the worker
  type's model, else the worker model in Settings > Models, else the model of the session that
  started it; the worker type's effort, else that session's. Nothing is marked when `chosen` is null.
- **Roll over soon:** a session whose node has `rollSoon` gets a "Roll over soon" badge on the top
  edge of its tile (the reasons are in the tile's label for screen readers), a "Roll over soon" pill
  in its List row, and a line at the top of its side panel's Now tab: "Roll over soon: Memory 87%
  full, squeezed 3 times." Its Details tab shows Memory ("680k of 780k tokens (87% full)", or
  "40k tokens in use" while the size is unknown) and Squeezed ("3 times, last 2 hours ago").
- **Hide from the map:** the Now tab of a Claude Code, Codex, Grok, Kimi Code, Gemini CLI or Antigravity CLI session or helper
  has **Hide from the map**, which posts `/api/hide`. The side panel closes, since the tile is
  gone, and the notice at the bottom of the page offers Undo, which puts back the role it had.
  Settings' own copy gets the role too. Roll over's Check step offers **Hide the old session** once
  the new one is found. The counts line under the Map and List titles adds "N hidden (Settings,
  Team)".
- **Signing in:** a `401` from the API shows the sign-in box (`#signin`, "Sign in to Pleni")
  instead of "Cannot reach Pleni", and the page keeps polling; the status line says "Sign in
  needed". The box is a form with a hidden `username` field ("Pleni") and a `current-password`
  field, so browsers can save the password. Sign in posts what was typed (the password, the key, or
  a pasted sign-in link) to `/api/signin`, then opens `/` again; a refusal shows the server's
  plain message under the field. On a plain `http:` page of another device (the Wi-Fi address) the
  box does not say the key works. The box takes the focus only when nothing else has it.
- **QR codes** (`public/qr.js`): `qrCode(text, { mask })` makes a byte-mode code with error
  correction level M, versions 1 to 10 (at most `QR_MAX_BYTES`, 213 bytes, of UTF-8; longer throws a
  `RangeError`), picking the mask with the standard's penalty rules, as in Project Nayuki's
  generator. `qrSvg(text, { label })` draws it black on white, with a four-module quiet zone and
  `role="img"`.
- **Focus:** keyboard focus is never left under the sticky app bar or the Settings button row: the
  page scrolls the focused control clear of both (WCAG 2.4.11), and `scroll-padding-top` follows
  the app bar's height.
- **Theme:** Plenipo tokens, dark by default, light with `prefers-color-scheme` or the toggle
  (`localStorage` `pleni.theme`). Logos switch between the on-dark and on-light versions.
- **Pop-ups:** off until the person ticks the box in Settings, which is kept in this browser only
  (`localStorage` `pleni.alerts`) and asks the browser for permission. Browsers allow them only on
  a secure page, such as `localhost` or `https`; most phone browsers do not show them from a page.
  When on, each new "Needs you" notice, or one with a newer `at`, becomes a browser notification
  with the notice's text, at most 3 at once and then one "And N more". The first snapshot after the
  page opens only notes what is already there. Clicking one opens the tile, or Tasks. A test button
  sends one.
- **Waiting for you:** an attention item of kind `ask` reads "Waiting for you" and opens the
  session's side panel; it has no ×, because it goes away once answered or given back.
- Polling: `/api/snapshot` every 2.5 s with `If-None-Match`, paused while the tab is hidden. With
  pop-ups on, a hidden tab still asks every 15 s (browsers may slow that to once a minute).
- Reduced motion: no packets, no dash animation, solid glowing lines instead.
- No inline scripts. Every text value is inserted with `textContent` or escaped.

## Demo (`src/demo.js`)

```js
export function createDemoSource({ now = Date.now })
// -> { poll(): { claude, codex, grok, kimi, gemini, antigravity, mailbox }, mail({ keys, all }), detail(key, since) }
```

A deterministic, time-driven cast: a person, two projects, a Codex planner (the HQ orchestrator,
"Orchestrator") with two sub-agents, a Claude coordinator with three sub-agents (one working, one
waiting, one done; the coordinator has a long session's numbers, so it shows "Roll over soon"), and
an HQ mailbox (`~/hq`) with two project mailboxes, Billing service (`billing`, run by that
coordinator, with its tasks and a note for the person) and Field app (`field-app`, run by "Field app
coordinator", whose task has two worker runs, W2 a Claude Code session of its own), each with its
relay, with hand-offs that light up every few seconds. HQ's relay wakes the orchestrator for new
items, and HQ has one finished task of its own. The project mailboxes link to the two made-up
projects by name. A Grok session and a Kimi
Code session work in the same projects, and a Gemini CLI session updates the field app's help pages,
with a helper that is done. An Antigravity CLI session speeds up the billing service's checkout
page, with a helper (a conversation of its own) that found the slow queries; like Antigravity CLI's
own files, it names no model. In its agent mail, the
planner (which the relay wakes) and "Sales tax research" write to each other every loop, the
person writes to "Sales tax research", and "Sales tax research" has sent the person ("Ada") a
question that waits. It is used by `node bin/pleni.js --demo`, the screenshots and the
tests, so that no real session data is ever needed to show Pleni. With live GitHub status on, the
demo shows made-up pull requests for its two repositories (`demoGithub(repos, now)`, in the shape
`src/github.js` gives, run through `parsePulls`); merging them is refused. Settings → Models shows
made-up Codex settings (`demoModels()`, in the shape `readCodexModels` gives): sergeants on GPT-6.1 Sol
at high effort, workers on GPT-6 Astra, and two worker types, and made-up Claude Code settings
(`demoClaudeModels()`): sergeants on Opus at high effort, workers on Sonnet, and two worker types;
saving them is refused. The Usage popup shows made-up token counts for the last 7 days and
made-up limits for Claude Code and Codex (`demoUsage(now)`, in the shape `createUsage().read()` gives).
saving them is refused. `demoSettings` turns Codex cloud tasks on, so the demo always has a Cloud
page with five made-up tasks about the billing service and the field app, one of each status
(`demoCloud(now)`, in the shape `src/cloud.js` gives, run through `parseTasks`); nothing is run,
and a settings save in the demo keeps the saved `codexCloud` as it is. Each scripted
letter is kept once, at the last time the loop sent it, so the Mail page shows no copies.
`demoSettings` also puts in two made-up projects, always, in place of any saved ones: Billing
service (`demobilling01`) and Field app (`demofieldapp1`), with their made-up repositories, so the
demo (and its pictures) never shows the person's own projects. The Codex worktree session joins
Field app by its repository name, because its folder is not on the disk. The snapshot says
`demo: true`, so the Projects page offers no New, Edit or Delete there, and a settings save in the
demo keeps the saved `projectList` as it is.
