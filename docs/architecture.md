# Pleni architecture

Pleni ("Plenipo Browser", made by 8 West Ventures, LLC) is a small local web app. It reads the
session files that Claude Code, Codex, Grok, Grok Bot and Antigravity CLI already write on your computer,
works out who is working on what, and shows it live in your browser as an organization map with
the hand-offs between agents drawn as moving lines. It also runs a built-in mailbox workspace and
relay from its own `mailboxes/` folder.

Pleni mostly **watches**. It never stops or changes a session, and it never writes into Claude
Code's or Codex's folders, except for opt-in tools and clicks:

- **The workspace** (`src/workspace.js`) keeps `mailboxes/` inside Pleni's own folder ready, only in
  a clone (the npm package has no relay): `hq` plus the four lab mailboxes `codex`, `claude`,
  `antigravity` and `grok`. When you open
  **Settings -> Orchestrator** and save, or start the relay (Windows only), it copies the relay's
  files into each mailbox, writes `bin/relay-settings.json` while that relay is not running, and
  updates only `model` and `effort` in `.relay/coordinator.json` and `.relay/codex.json`.
- **Change models** (`src/models.js`, turned on by default): the **Models** page changes the
  `model` and `effort` values in Codex's `config.toml`, Claude Code's `settings.json`, and worker
  type files in their `agents` folders only after the person chooses Save.
- **Open in PowerShell** (`src/open.js`, Windows only) and **New agent** (`src/newagent.js`,
  Windows only): buttons on the page open a PowerShell window that runs `claude --resume`,
  `codex resume`, `claude --name` or `codex`, and the person types there.
- **Send messages** (`src/send.js`, Windows only): the person types a message to an idle Claude
  Code session or Codex thread in its **Chat** tab, and Pleni sends it as one hidden turn with
  the message on standard input.
- **Answer questions** (`src/answers.js`): Connect adds Pleni's two hooks to Claude Code's
  `settings.json` (after a copy) and Disconnect takes them back out. A session the person switched
  on, or a turn Pleni sent, asks Pleni first so its question or tool prompt waits on the page.
- **Dispatch Task and the Task Inspector** (`src/dispatch.js`): inside `tasks/<TASK-ID>/` of HQ
  or a project mailbox, Dispatch writes a new `assignment.md`, Edit rewrites it, Done / Cancel /
  Reopen change only the `**Current state:**` line of `status.md`, and Delete removes that task
  folder after the person confirms.
- **Folder picker and GitHub status** (`src/folders.js`, `src/github.js`): the Projects and
  Dispatch views can browse local folders (`listFolders` or the local Windows folder dialog
  `pickFolderDialog`), and opt-in **Live GitHub status** runs `gh` to list repositories, check pull
  requests, and merge one after the person confirms.

## Ground rules

- **Zero runtime dependencies.** Node.js 22.12 or newer, ES modules, `node:` built-ins only. No
  build step: the files in `public/` are served as they are.
- **Local by default.** The server binds `127.0.0.1`. Other devices can reach it only through a
  reverse proxy you configure (for example `tailscale serve`), for the host names and Tailscale
  logins you list in settings, or, when the person turns on Wi-Fi access and a password is set,
  on the home-network addresses of this computer that the person chose (see Wi-Fi access). All
  mutating UI buttons and API endpoints (including Task Inspector edits, relay Start/Stop/Clear
  halt, Orchestrator settings, Dispatch, Placement, Projects, Models, Open, New agent, Send, Merge,
  Answer questions, and Devices/Password/Wi-Fi) plus the lists they read work from any properly
  signed-in `controlSession` (`localhost` with key or device cookie, verified Tailscale request, or
  private LAN/Wi-Fi with a password-authenticated session). Unauthenticated requests are blocked
  (`401`/`403`), buttons are hidden when not signed in, `POST /api/folders/pick` opens only for a
  signed-in request from this computer (`isLocalRequest`), `POST /api/hook` stays strictly
  localhost-only (`isLocalRequest`), and spoofed `x-forwarded-for` or `tailscale-user-login`
  headers on `Host: localhost` are rejected.
- **Only the person who started it.** Every account on the computer can reach `127.0.0.1`, so the
  API also needs Pleni's key, kept in its settings folder and printed in its address, or the pass a
  device got by signing in with Pleni's password (see Signing in and Server).
- **Safe writes and spawned programs.** Pleni writes nowhere on this computer except its own
  settings folder, its own `mailboxes/` folder, and the opt-in edits above (Models, Answer
  questions hooks, and `tasks/<TASK-ID>/` inside HQ or a project mailbox). File edits in Models
  and Answer questions back up the original file first and stop if the file changed while the page
  looked; workspace and task writes go through a temp file and `rename`. Spawned commands use full
  paths and checked values without a shell, and relay and terminal spawns strip API billing keys
  (`stripApiKeys`) so workers use local subscriptions instead of pay-per-use API keys.
- **Private by default.** Nothing leaves the computer, except what opt-in **Live GitHub status**
  (or the Projects repository picker) asks GitHub through `gh` with the person's own `gh` login,
  and the page itself for your own signed-in devices (through Tailscale, or over your Wi-Fi with
  Wi-Fi access). No telemetry, and no network calls of Pleni's own. The page shows short snippets
  of session text only when `content` is `"snippets"` (the default); `"none"` shows only tool
  names and states.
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
src/sources/grok.js     Grok sessions and sub-agents
src/sources/grokbot.js  Grok Bot desktop cache sessions
src/sources/antigravity.js  Antigravity CLI sessions and sub-agents
src/sources/mailbox.js  coordination mailbox (task folders of Markdown files), or HQ and its project mailboxes
src/spawn.js            parses CLI worker launches (`codex exec`, `claude -p`) from shell tool commands
src/model.js            builds the snapshot the page draws (Strict Pleni Projects, nodes, edges, events)
src/repos.js            the GitHub repository of a session's folder, from its git settings (remote address only)
src/store.js            owns the sources, polls them, caches the snapshot
src/workspace.js        manages ./mailboxes/ (hq + 4 fixed lab boxes) and runs the relay on Windows
src/folders.js          safe local folder listing and Windows native folder picker dialog
src/open.js             Open in PowerShell: a Claude Code session or Codex thread in a new window (Windows)
src/newagent.js         New agent: a new named session in the folder of one on the map (Windows)
src/send.js             Send: one message to an idle session, as a hidden turn of it (Windows)
src/answers.js          Answer questions: Claude Code's hooks ask Pleni first; Connect and Disconnect (opt-in)
src/dispatch.js         Dispatch Task and Task Inspector CRUD inside tasks/<TASK-ID>/
src/github.js           Live GitHub status, repo picker (gh repo list), and Merge through gh (opt-in)
src/models.js           the Models page: Codex's and Claude Code's models and effort, read always, changed on Save
src/toml.js             a small TOML reader and one-line editor for src/models.js
src/usage.js            Usage: tokens used in the last 7 days per tool, and Codex's plan limits (read-only)
src/frontmatter.js      a small reader and line editor for the settings block of a Claude Code agent file
src/demo.js             synthetic, moving demo data (no files needed)
src/signin.js           signing in from other devices: the password (an scrypt hash), a pass per device, the waits after wrong tries
src/lan.js              Wi-Fi access: listeners on this computer's home-network addresses (opt-in, needs a password)
src/server.js           HTTP server, security gate, routes
public/index.html       the page (no inline script or style)
public/app.js           the page logic (ES module, vanilla JS)
public/map-layout.js    where each tile goes on the map, and the lines between them (pure, no page needed)
public/find.js          how well a session, page or action matches what was typed in Find (pure)
public/qr.js            a small QR code maker for the Wi-Fi address (ES module)
public/styles.css       Plenipo design tokens and page styles
public/brand/           logos, favicons, mascot
test/                   node:test suites; fixtures are generated into temp folders
mailboxes/              runtime workspace created on startup in a clone (gitignored; hq, codex, claude, antigravity, grok)
relay/                  the mailbox relay: a separate Windows PowerShell program (relay/README.md)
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
  groupBy: 'project',                 // 'project' | 'none' (Pleni Project tiles from projectList)
  mapDensity: 'detailed',             // 'detailed' | 'compact' (Map card size)
  toolTiles: false,                   // the Map's AI tools button: a tile for each AI tool, its sessions under it
  watchOnly: false,                   // watch-only mode: hides Tasks, Dispatch, Chat, Open in PowerShell, New agent, Answer questions, and Merge controls
  window: { activeMinutes: 10, recentHours: 24, staleMinutes: 30 },
  showReviewers: false,               // Codex automatic-review sub-agents
  modelTiers: { senior: ['opus', 'fable', 'astra'], junior: ['sonnet', 'haiku', 'sol', 'luna', 'mini'] },
  sources: {
    claude: { enabled: true, root: null, roots: null }, // root: null = $CLAUDE_CONFIG_DIR or ~/.claude ("Ultra plan"); roots: null = automatic [~/.claude-api] ("Console (API credits)", billing 'api'), or custom [{ path, label, billing }]
    claudeDesktop: { enabled: true, root: null },     // null = platform default (see below)
    codex: { enabled: true, root: null },             // null = $CODEX_HOME or ~/.codex
    grok: { enabled: true, root: null },              // null = $GROK_HOME or ~/.grok
    grokbot: { enabled: true, root: null },           // null = Grok Bot desktop app folder (no environment variable moves it)
    antigravity: { enabled: true, root: null },       // null = ~/.gemini/antigravity-cli (no environment variable moves it)
    mailbox: { enabled: true, root: null },           // null = built-in ./mailboxes/hq (or custom mailbox / HQ root)
  },
  people: {},      // { [nodeKey]: { label?: string (≤80), role?: Role, reportsTo?: nodeKey | 'project:<name>' | 'you', watch?: true, answer?: true } }  max 500
  projects: {},    // { [projectName]: { label?: string (≤80), hidden?: boolean } }  max 200 (renames or hides a map tile; not the Projects page)
  projectList: [], // the Projects page: [{ id, name, folders: [{ path, label }], repos: [{ repo, label }] }]  max 50
  remote: { hosts: [], tailscaleUsers: [], lan: false, lanAddresses: [] }, // hosts and logins: each max 20 entries, lower-cased; lan: Wi-Fi access, true only when set to true; lanAddresses: the chosen Wi-Fi addresses, IPv4 only, the newest 10
  actions: { answers: false },        // Answer questions hooks enabled (set by Connect and Disconnect)
  send: { mode: 'read' },             // what a sent message may do: 'read' | 'edit'
  answers: { waitMinutes: 10 },       // how long Pleni holds a question (1-60) before the session asks in its own window
  github: { live: false, merge: false, mergeMethod: 'squash' }, // Live GitHub status, the Merge button, 'squash' | 'merge' | 'rebase'
  models: { edit: true },             // the Models page may change Codex's and Claude Code's model settings
  alerts: { stoppedMinutes: 15 },     // a watched tile counts as stopped after this long without work
  orchestrator: {                     // OpenAI Planner & Coordinator defaults synced to HQ and lab relays
    plannerModel: 'gpt-5.4',
    plannerEffort: 'high',            // 'low' | 'medium' | 'high' | 'xhigh'
    coordinatorModel: 'gpt-5.4',
    coordinatorEffort: 'high',        // 'low' | 'medium' | 'high' | 'xhigh'
  },
};
// Role = 'superintendent' | 'coordinator' | 'lead' | 'worker' | 'hidden'
```

Exports:

- `configDir(env, platform, home)` and `settingsFile(env, platform, home)`.
- `ORCHESTRATOR_EFFORTS` (`['low', 'medium', 'high', 'xhigh']`) and `PROJECT_LIMITS` (`{ projects: 50, foldersPerProject: 20, reposPerProject: 20, totalFolders: 100, totalRepos: 100 }`).
- `cleanSettings(raw)` returns a complete, valid settings object: unknown keys dropped, wrong types
  replaced by defaults, strings trimmed and clipped, numbers clamped (`port` 1024–65535,
  `activeMinutes` 1–240, `recentHours` 1–720, `staleMinutes` 5–1440, `stoppedMinutes` 1–1440), arrays
  de-duplicated, node keys validated with `isNodeKey`, roots must be absolute paths or `null`.
  `groupBy` keeps `'project'` or `'none'`; `mapDensity` keeps `'detailed'` or `'compact'`;
  `watchOnly` is kept only when boolean (`false` by default).
  `people[key].watch` and `people[key].answer` are kept only when exactly `true`, and so are
  `actions.answers`, `github.live`, `github.merge`, and `models.edit`. `send.mode` is `'edit'` only
  when it is exactly that, else `'read'`. `answers.waitMinutes` is clamped to 1–60.
  `orchestrator` (`cleanOrchestrator(raw)`) validates `plannerModel` and `coordinatorModel` against
  `/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$/` and `plannerEffort` / `coordinatorEffort` against
  `ORCHESTRATOR_EFFORTS`.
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
  folders and 20 repositories, and all projects together at most 100 of each (`PROJECT_LIMITS`),
  counted in list order; a project with no folder left is dropped. An older entry with one `folder`
  and one `repo` (`null` or a string) is read as lists of one, with no labels, when it has no
  `folders` or `repos` list; every save writes the new shape. At these limits the biggest list is
  about 140 KB, which fits the 256 KB limit of a settings save. This is not the older `projects` map
  above, which renames or hides a map tile.
- `loadSettings(file)` returns `{ settings, file, error }` and never throws (a missing file gives
  defaults and no error; a broken file gives defaults and an `error` string).
- `saveSettings(settings, file)` writes `cleanSettings(settings)` atomically (temp file, then rename),
  creating the folder.
- `renameWithRetry(from, to)` renames, trying again up to 5 times when Windows answers `EPERM`,
  `EACCES` or `EBUSY` (a virus scanner or sync tool holding the file). The key file and workspace
  writes use it too.
- `resolveRoots(settings, env, home, platform, defaultMailbox)` returns `{ claude, claudeExtra,
  claudeDesktop, codex, grok, grokbot, antigravity, mailbox }` (`claudeExtra` is `[{ path, label, billing }]`,
  the others absolute paths or `null`). Defaults: `claude` = `$CLAUDE_CONFIG_DIR` or `~/.claude`;
  `claudeExtra` = `sources.claude.roots` when set as an array (up to 10 unique absolute paths via
  `cleanClaudeRoots`), else `PLENI_CLAUDE_ROOTS` (path-delimiter separated), else
  `[{ path: '<home>/.claude-api', label: 'Console (API credits)', billing: 'api' }]` (omitting any
  entry matching `claude`); `codex` = `$CODEX_HOME` or `~/.codex`; `grok` =
  `$GROK_HOME` or `~/.grok`; `grokbot` = `%APPDATA%\Grok Bot` on Windows,
  `~/Library/Application Support/Grok Bot` on macOS, `$XDG_CONFIG_HOME/Grok Bot` (default
  `~/.config/Grok Bot`) elsewhere; `antigravity` = `~/.gemini/antigravity-cli` (no environment variable
  moves it); `claudeDesktop` = `%APPDATA%\Claude` on Windows,
  `~/Library/Application Support/Claude` on macOS, `~/.config/Claude` elsewhere; `mailbox` =
  explicit `sources.mailbox.root` if set, else `defaultMailbox` (the built-in `./mailboxes/hq`
  workspace root, or null in a copy without the relay's files) when `sources.mailbox.enabled` is true.
- `isNodeKey(s)`: `/^(claude|codex|grok|grokbot|antigravity):[0-9a-f-]{8,64}(\/[0-9a-z_-]{1,64})?$/`, `you`,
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
  platform: 'claude' | 'codex' | 'grok' | 'grokbot' | 'antigravity',
  key: string,              // 'claude:<sessionId>' | 'claude:<sessionId>/<agentId>' | 'codex:<threadId>' | …
                            // | 'grok:<sessionId>' | 'grokbot:<botId>'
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
  accountLabel?: string | null, // claude: 'Ultra plan' for primary root, 'Console (API credits)' (or custom label) for extra roots
  billing?: 'plan' | 'api' | null, // claude: 'plan' for Ultra subscription, 'api' for pay-per-token Console roots
  readOnly?: boolean,       // true for extra Claude roots (such as .claude-api); blocks Open, Send, and Answer questions
  tokens?: { input: number, output: number, cacheRead: number, cacheWrite: number, total: number } | null,
  costUsd?: number | null,  // claude 'api' sessions: cumulative USD cost from cost-state; else null
  mode: string | null,      // claude main sessions: the newest turn's permissionMode
                            // (default, acceptEdits, plan, auto, bypassPermissions, dontAsk); else null
  startedAt: number | null,
  lastAt: number | null,    // newest timestamp seen in a conversation record
  status: 'working' | 'ready' | 'idle' | 'done' | 'error',
  needs: null | { kind: 'question' | 'plan' | 'blocked' | 'input' | 'permission', text: string | null, at: number },
  activity: { tool: string | null, detail: string | null, at: number } | null,
  lastText: string | null,  // last assistant text, whitespace collapsed, ≤280 chars; null when content = 'none'
  links: Link[],            // hand-offs this session took part in, newest last, max 50
  shellSpawns?: ShellSpawn[], // CLI workers (`codex exec`/`review`, `claude -p`, `agy -p`, `grok -p`, `runcodex*.sh <slice>`) launched or resumed via shell tools (`{ tool, targetId, cwd, slice?, model?, effort?, ephemeral?, label?, at, endAt, exitCode?, failed? }`); used by buildSnapshot and never copied onto Node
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
page shows them in place of what it had (the Antigravity CLI reader does this, because Antigravity CLI
writes a step again when it changes and the whole transcript again when it squeezes old history).

### Claude Code (`src/sources/claude.js`)

```js
export function createClaudeSource({ root, extraRoots = [], desktopRoot, localAppData = null, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

- Transcripts: `<root>/projects/<encoded cwd>/<sessionId>.jsonl` across the primary `<root>`
  (`accountLabel: 'Ultra plan'`, `billing: 'plan'`, `readOnly: false`) and each configured entry in
  `extraRoots` (by default `~/.claude-api`, `accountLabel: 'Console (API credits)'`,
  `billing: 'api'`, `readOnly: true`). Extra roots are strictly read-only: Pleni reads only
  `<extraRoot>/projects/**.jsonl` and never opens `.credentials.json`, `settings.json`,
  `history.jsonl`, or `sessions/*.json` there. The folder name is a lossy
  encoding of `cwd`; always read `cwd` from the records. Refresh the folder listing every 15 s on
  all roots and track files modified within `recentHours`.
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
  session title, else (sub-agents) the meta `description` or workflow label, else (with snippets, for
  headless `sdk-cli` runs and extra roots such as `.claude-api`) a readable title derived from the
  first user prompt and project/worktree folder (`titleSource: 'first-prompt'`). `ai-title` and the
  first prompt can appear only near the start of a long file: if the tail lacks them, `scanHead` the
  first 2 MB once. `api-request` records (`params.model`, `params.output_config.effort`) and
  `perTurnEffort` provide model and effort fallbacks on headless runs, and `assistant.message.usage`
  plus `cost-state` (`totalCostUSD`, `modelUsage`) populate `tokens` and `costUsd`.
- The Claude desktop app keeps per-session metadata in
  `<desktopRoot>/claude-code-sessions/<uuid>/<uuid>/local_<uuid>.json`, and on Windows also under
  `%LOCALAPPDATA%\Claude-Data\claude_*\claude-code-sessions` and Microsoft Store `Packages\Claude_*`.
  Read only `sessionId`, `spawnedFrom.sessionId` (ignored when `lineageDetached` is true),
  `cliSessionId`, `title`, `titleSource`, `model`, `effort`, `cwd`, `isArchived`, `lastActivityAt`,
  and `postTurnSummary` when `status_category === 'blocked'`; cache by mtime; refresh the listing
  every 30 s; ignore every error. Archived sessions get `archived: true`. Non-detached desktop
  side-sessions (`spawnedFrom`) get `parentKey: 'claude:<parentCliSessionId>'` and `spawned: true`
  while keeping `kind: 'session'` (so spawned slice leads keep Lead rank and memory, and lift an
  idle/ready parent coordinator while working). `mcp__ccd_session_mgmt__send_message` tool calls add
  **down** links to the target side-session.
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
  **up** link. `SendMessage` tool uses to a known sub-agent are **down** links too. `Bash` tool
  calls launching `codex exec`/`review`, `claude -p`, `agy -p`, `grok -p`, or `runcodex*.sh <slice>`
  (including `resume <id>`, resolved `cd`/`-C` folders, PowerShell variable commands and piped
  prompts, Git-Bash `/d/...` drive paths, and the call's `description` as a label hint) are recorded
  in `shellSpawns` (up to 120 kept per session). `endAt` is set when the `tool_result` arrives,
  except when the command runs in the background (`toolUseResult.backgroundTaskId`), where it stays
  open until the matching `<task-notification>` record arrives. In long files (`> 4 MiB`),
  `scanSpawnsBeforeTail` also scans up to 32 MiB before the tail with `scanLines` (in `src/jsonl.js`)
  and a raw-byte prefilter so earlier `Bash` worker launches stay linked even after a long session.

### Codex (`src/sources/codex.js`)

```js
export function createCodexSource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

- Rollouts: `<root>/sessions/YYYY/MM/DD/rollout-<local time>-<threadId>.jsonl`. A file stays in the
  folder of the day it was created, so discovery walks all day folders but keeps only files touched
  within `recentHours` (newest 300 at most). File recency uses `fileActivityMs` from `src/jsonl.js`,
  which on Windows also checks the change time (`ctime`) when an open file's modified time (`mtime`) stays
  stuck at when the file opened (without counting copied or backdated files whose `mtime` is older
  than creation). Refresh every 30 s. `archived_sessions/` holds archived threads (`archived: true`).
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
  Sub-agents are not in the index: use `agent_nickname`. When neither is set and `content` is
  `"snippets"`, fall back (`titleSource: 'first-prompt'`) to the first non-injected user message
  (skipping `<environment_context>`, `# AGENTS.md instructions`, and `Reply with READY only`
  enrollment probes; `Read and follow <path>/<slice>-brief[-N].md` prompts are shortened to
  `<Astra|Worker> · <slice> [#N]`, and worker-brief / `CHANGES NEEDED` prompts to `<Astra|Worker> ·
  <heading or branch/worktree slice>`). In partial files (`> 4 MiB`), `scanHeadFacts` recovers the
  first prompt from the head once.
- Context: an `event_msg` of type `token_count` holds `info.last_token_usage.total_tokens` (`used`)
  and `info.model_context_window` (`size`); a `compacted` record is a squeeze. A file read from its
  middle may hold squeezes before that part, so `squeezesAtLeast` is true for it.
- Links: `function_call` `spawn_agent` is a **down** link (label: `task_name` when snippets);
  `send_message`/`followup_task` are **down** links to the named agent; an `item_completed` item of
  type `SubAgentActivity` with `kind: 'completed'` (`agent_thread_id`) is an **up** link from that
  child; `exec` / `exec_command` / `shell` calls (including code-mode `exec_command({cmd})`,
  `store`/`load` helper scripts with `load(...)` argument, `+`-concatenated expressions, or
  `Promise.all` fan-out over stored helpers, PowerShell `ProcessStartInfo`, `Start-Process`,
  `& (Join-Path ...)` / `& (Get-Command ...)` call expressions, `@array` splatting, and here-strings,
  while ignoring 0-turn `/model`, `--help`, and `--version` probes) running CLI workers (`codex exec`/`review`,
  `claude -p`, `ccrun -p`, `agy -p` or `agy` stream-JSON headless runs, `grok -p`, `runcodex*.sh`,
  or wrapper scripts passing clear AI CLI flags or model names) are recorded in `shellSpawns`
  (up to 120 kept per thread; long rollouts over 4 MiB scan up to 32 MiB before the tail once via
  `scanLines` with a raw-byte prefilter). Background PTY sessions (`Process running with session ID <sid>`
  or code-mode `"session_id": <sid>` / `"session": <sid>`, including yielded `exec` cells resolved
  via `wait`) stay open until `write_stdin`, `CommandExecution` `item_completed`, or `world_state`
  `command_sessions` reports exit; when an opaque script's PTY output shows a clear AI CLI startup
  banner (such as `[ccrun] mode=` or Claude/Antigravity/Codex/Grok init JSON) or when a
  `CommandExecution` `item_completed` finishes with an expanded command that was not matched earlier,
  Pleni records or backfills that spawn automatically. Use `other: 'codex:<threadId>'` when the
  thread id is known, else `path:<agent_path>`.
- Paths: strip a leading `\\?\`; compare paths case-insensitively on Windows.

### Grok (`src/sources/grok.js`)

```js
export function createGrokSource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

Read-only, with keys `grok:<session id>`. Grok keeps one folder per session in
`<root>/sessions/<url-encoded working folder>/<id>/`:

- `summary.json`: working folder (`info.cwd`), generated title (or manual `agent_name`), model,
  reasoning effort, timestamps, `session_kind`, `parent_session_id`, and `head_branch`.
- `events.jsonl` and `updates.jsonl`: turns, phases, streamed chunks, tool calls started and
  completed, permission requests, and `ask_user_question` / `exit_plan_mode` waits (`needs`).
- Sub-agents: `<session>/subagents/<id>/meta.json` (`child_session_id`, `parent_session_id`,
  `description`, `started_at`, `completed_at`, `status`). Each child is a session of its own under
  `sessions/`, shown with `kind: 'agent'` and `spawned: true` under its parent (`down` link on
  start, `up` link when done or in error; a working child keeps a ready or idle parent `working`).

### Grok Bot (`src/sources/grokbot.js`)

```js
export function createGrokBotSource({ root, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

Read-only, with keys `grokbot:<bot id>`. Grok Bot runs on cloud boxes; the Grok Bot desktop app
caches the bot roster and recent chat messages locally as plain JSON `.blob` files (named with
lower-case unpadded RFC 4648 base32 slice keys) in `<root>/sand-client-persistence/` (or directly in
`<root>` if `<root>` points straight at `sand-client-persistence`).

- **Privacy:** Pleni opens only three slice types: `sand.client.slice.client-meta.account-slot` (to
  pick the active account when more than one is cached), `…roster.last-roster`, and
  `…transcript.replicas.<bot id>`. It never opens `sand-secrets.json`, `Cookies`, `Local Storage`,
  `send-journal`, or login files.
- **Fields:** `title` comes from `row.name` (else `row.title`), `entrypoint` is `'grok-bot-group'`
  for group chats else `'grok-bot-desktop'`, `archived` is `row.isHiddenFromSidebar === true`, and
  `cwd`, `model`, `effort`, `branch` are `null` (Grok Bot runs on cloud paths `/home/box/...` and
  does not store model names or tool calls in this cache).
- **Status, waiting prompts and peer links:** a bot whose latest chat entry is streaming or from the
  user within `staleMinutes` is `working`, one active within `activeMinutes` is `ready`, else
  `idle`. Unresolved `auto-review-approval`, `widget`, `user-form`, or `secret-request` messages
  (or `row.awaitingUserResponse`) surface as `needs`. Assistant messages carrying `toAgent.id`
  become `down` links to `grokbot:<target id>`.
- **Detail:** `detail(key, since)` returns up to 200 recent chat events from the bot's replica,
  using entry `seq` as the cursor (returning `reset: true` if `seq` drops below `since`), with text
  stripped when `content` is `'none'`.

### Antigravity CLI (`src/sources/antigravity.js`)

```js
export function createAntigravitySource({ root, desktopRoot = null, settings, now = Date.now })
// -> { poll(): { ok, error, root, sessions: Session[] }, detail(key, since) }
```

Read-only, like Grok: no button in Pleni opens, sends to, answers or changes an Antigravity CLI
or Antigravity desktop session. Antigravity CLI (`agy`, version 1.4.12) is not open source. Its
documentation gives where its files are, the transcript's path, and its tools and their arguments;
the fields of a transcript's lines and of the cache and history files come from notes by others who
read the files, so every field is read as optional.

- **Where:** `<root>` is `~/.gemini/antigravity-cli` (on Windows, `%USERPROFILE%\.gemini\antigravity-cli`).
  No environment variable moves it, so only Settings can. When `desktopRoot` is passed — or when
  `<root>` ends with `antigravity-cli` or `antigravity` and a sibling folder named the other exists
  beside it (such as `~/.gemini/antigravity` from the Antigravity desktop app) — Pleni scans both
  folders together so desktop app and CLI sessions show under the same Antigravity source. Each conversation has a folder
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
- **Reading a transcript:** Pleni reads only the tail: about the last 4 MB at first, and near the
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
  wins), from `<root>/cache/last_conversations.json` (`{ "<folder>": "<newest conversation id>" }`,
  read the other way round), and finally from tool-call file or folder paths (`DirectoryPath`,
  `SearchDirectory`, `SearchPath`, `Path`, `AbsolutePath`, `TargetFile`, ignoring `.gemini`,
  `.agents`, `AppData`, and stripping common code subfolders such as `/src` or `/test` from file
  paths) when the desktop app wrote no cache entry. The two cache files are read whole (at most
  16 MB and 1 MB) when they changed, and `history.jsonl` is tailed (its last 4 MB at first), each
  when the listing is refreshed. A helper with none takes the folder of the conversation above it;
  with none at all, `cwd` is null.
- **Keys:** `antigravity:<conversation id>` (a lower-case UUID), for a conversation and a helper
  alike: a helper is a conversation of its own.
- **Helpers:** the result of an `INVOKE_SUBAGENT` step (or a newer `GENERIC` step answering
  `invoke_subagent` whose output starts with `Created the following subagent:`) names the
  conversations it started: each
  conversation id where the result labels it (a `conversationId`, `conversation_id` or
  `ConversationId` field of JSON, or the text right after a `conversationId` or `conversation_id`
  label), or, only when it labels none, each conversation id in it. So an id that the helper's task
  only mentions makes no helper. Each takes its role when the result is JSON that gives one, else
  the role that the call the step answers gave the helper in the same place (`Subagents[].Role`, or
  top-level `Role` / `TypeName`):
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
  on after its turn ended (a backgrounded `run_command` step whose output reports `Tool is running
  as a background task with task id: <id>` counts as finished once a `SYSTEM_MESSAGE` reports `Task
  id "<id>" finished with result:` or a `manage_task` step reports a finished status for `<id>`); a
  turn that went quiet for longer is **idle**. **error** when the turn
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
  `run_command` calls launching CLI workers (`codex exec`/`review`, `claude -p`, `agy -p`,
  `grok -p`, `runcodex*.sh`, including PowerShell variable commands and piped prompts, with
  `toolSummary` as the label hint) are recorded in `shellSpawns`, staying open across background
  task launches until the background task finishes.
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

A coordination folder that agents use through Markdown files: a **planner** assigns work and a
**coordinator** reports back.

```
<root>/QUEUE.md (or CODEX-QUEUE.md)   planner-owned queue and log
<root>/STATUS.md                      coordinator-owned board
<root>/tasks/<taskId>/assignment.md   planner
<root>/tasks/<taskId>/answers.md      planner
<root>/tasks/<taskId>/review.md       planner
<root>/tasks/<taskId>/status.md       coordinator; holds "**Current state:** <STATE>"
<root>/tasks/<taskId>/questions.md    coordinator; "## Q<n> — <time> — BLOCKING|NON-BLOCKING"
<root>/tasks/<taskId>/handoff.md      coordinator
<root>/tasks/<taskId>/workers/W<n>.run.json, W<n>-report.md   optional worker runs; tool names the AI tool (claude, codex, grok, antigravity; none means claude), and session_id its session
<root>/NEEDS-<NAME>.md                optional notes for the person, such as NEEDS-ADA.md
<root>/.relay/coordinator.json        optional: { tool?, session_id, follow_name?, ... } of the coordinator's session; tool is claude (also when missing) or codex
<root>/.relay/codex.json              optional: { thread_id, follow_name?, ... } of the planner's Codex thread (Pleni reads thread_id for the orchestrator in an HQ)
<root>/.relay/state.json, relay.lock, PAUSE, STOP   optional relay state
<root>/.relay/alerts.md               optional: the relay's alerts for the person
<root>/bin/relay-settings.json        the relay's settings; Pleni reads role and projects for an HQ
```

The relay that writes `.relay/` and starts the worker runs is the separate Windows PowerShell
program in `relay/` (`relay/README.md`; the mailbox rules are in `relay/PROTOCOL.md`). Pleni
copies its files into `./mailboxes/` through `src/workspace.js`, and reads what it writes through
`src/sources/mailbox.js`.

```js
export function createMailboxSource({ root, settings, now = Date.now, hq = false })
// -> { poll(): MailboxState }
MailboxState = {
  ok, error, root, name,
  tasks: [{ id, title, state, startError?, updatedAt, attention: ('question' | 'review')[], workers: [{ id, state, model, startedAt, finishedAt, worktree, tool, sessionId }] }],
                                                                 // tool: the run note's tool in small letters (a letter, then up to 19 letters,
                                                                 // digits or '-'), null when it names none or a blank one, else 'unknown'
  events: [{ at, dir: 'down' | 'up', taskId, file, title }],   // newest first, max 300
  notes: [{ file, count, at, text }],                            // one entry per NEEDS-<NAME>.md
  relay: null | {
    running, paused, halted, coordinatorKey,                     // coordinatorKey = '<tool>:<session_id>' (claude or codex), else null
    lastAt, pausedAt, haltReason,                                // times are null when unknown
    alerts: null | { count, at, text },                          // from .relay/alerts.md
    wakes: [{ key, name, at, endAt, running, count, planner, threadId }], // with hq: orchestrator wakes from codex_dispatches, newest first, max 30
    plannerKey?,                                                 // only with hq: 'codex:<thread_id>' from .relay/codex.json, or null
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
  becomes `_`; at most 40 characters. When `state` is `QUEUED`, `deriveQueuedState` also checks
  `.relay/state.json` `starts["<TASK-ID>/W1"]` and `workers/*.run.json`: `launching` or a
  `running`/`launching` worker run shows `IN_PROGRESS`, `refused` or a `failed`/`error` worker run
  shows `BLOCKED` (with `startError` set from `start.message` when `content` is `'snippets'`), and
  all worker runs `completed`/`done`/`finished` shows `IN_REVIEW`. `title` is the first heading of
  `assignment.md` (only with snippets; otherwise the task id).
- Finished states: `DONE`, `CANCELLED`, `CANCELED`, `COMPLETE`, `COMPLETED` and
  `NO_CLAUDE_DISPATCH`, alone or followed by `_` and more words (`DONE_PR`). Finished tasks are read
  again only when the task listing refreshes.
- Attention: a BLOCKING question without a matching answer, or a task in `IN_REVIEW` whose newest
  handoff is newer than its newest review. Finished tasks get none.
- Task ids must match `/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/`. Files may start with a UTF-8 BOM.
- `relay.running` is true when `.relay/relay.lock` names a process that is alive. `paused` is true
  with a `PAUSE` file or `state.paused === true`, `halted` with a `STOP` file, `state.halted === true`,
  or a non-empty `halt` text in `state.json` (the relay sets it when it stops sending, such as
  after repeated failures; `haltReason` is that text, ≤300 chars, only with snippets). `lastAt` is
  when `state.json` was last written: the relay rewrites it on every pass, even while paused, so it
  shows the relay is still going. `pausedAt` is when the `PAUSE` file was made.
- Notes for the person: `NEEDS-<NAME>.md` files at the root (the name is 1–61 letters, digits, `_`
  or `-`). The relay's `.relay/alerts.md` is read the same way. Each heading (`#` to `###`) or
  top-level list item (`-`, `*` or `+`, at most one space in) whose text starts with a time stamp
  (`**` marks before it are fine) is one note; nested items and code blocks are skipped. `count` is
  the number of notes, `at` the newest note's time, and `text` that note without the stamp and `**`
  marks (≤300 chars, only with snippets, else `null`).
- With `hq` (an HQ, below), the relay also names the orchestrator: `plannerKey` is `codex:<thread_id>`
  from `.relay/codex.json` (the relay keeps `thread_id` current when it follows a newer thread with
  the same name), and `wakes` holds the turns that woke the orchestrator for new items in HQ or
  a child mailbox, from `state.json` `codex_dispatches` (`state`, `items`, `started_utc`,
  `finished_utc`, `thread_id`): `{ key: null, name: null, at, endAt, running, count, planner: true,
  threadId }`. A turn that never reached the thread (`failed` or `abandoned`) is left out. A lone
  mailbox has neither.

### HQ: one folder that lists project and lab mailboxes

The relay can run several mailboxes with one planner, the **orchestrator** (`relay/README.md`, "Run
several projects (HQ)"). **HQ** is a mailbox whose `bin/relay-settings.json` has `"role": "hq"` and
`"projects": [{ "id", "name", "mailbox" }]`. Each listed **child mailbox** is a normal mailbox with
its own relay and coordinator (its settings may hold `hq_dir`, which Pleni does not need). HQ's relay
alone wakes the orchestrator, HQ's enrolled Codex thread (`.relay/codex.json`), for new items in HQ
or any child mailbox. `sources.mailbox.root` stays one folder: a lone mailbox, a custom HQ, or the
built-in `./mailboxes/hq` workspace (`FIXED_LAB_BOXES` in `src/workspace.js`).

```js
export function createMailboxesSource({ root = null, settings = null, now = Date.now, platform = process.platform } = {})
// -> { poll(): MailboxState & { hq } }
hq = null | {                                 // null for a lone mailbox
  projects: [{ id, name, mailbox: MailboxState }],   // in HQ's order; each mailbox read on its own
  skipped: [{ entry, id, why }],              // entries Pleni does not read, with a plain reason
}
export function readHqProjects(root, { platform = process.platform, relaySettings } = {})
// -> null | { projects: [{ id, name, root }], skipped: [{ entry, id, why }] }
```

- The store's `mailbox` source is `createMailboxesSource`. It reads the folder with one
  `createMailboxSource` (with `hq: true` when the folder is an HQ), and, in an HQ, each listed
  mailbox with one more, kept while the entry stays listed. A mailbox that is missing or cannot be
  read gives its `ok: false` and `error` ("Pleni could not find the mailbox folder."); HQ and the
  other mailboxes go on. `relay-settings.json` is read again only when its size or times move, so a
  changed list shows on the next poll.
- `readHqProjects` gives `null` unless `role` is `hq` (any case, as the relay reads it). It checks
  each entry the way the relay does, in order: an object; an `id` of 1–40 small letters, digits or
  `-`, starting with a letter or digit, not `hq` and not taken; a `mailbox` that is a full path (on
  Windows `C:\...` or `\\server\share\...`, elsewhere one that starts with `/`), at most 4096
  characters, with no control character, quote, backtick or one of `% ! ^ & | < > * ?`, that is not
  HQ itself, does not hold HQ, is not inside HQ's own `tasks`, `mail`, `bin`, `tests`, `templates`
  or `.relay` folders, and is not taken. Paths are compared without case on Windows and macOS. HQ's
  `projects` folder is fine: the relay's `-NewProject` makes projects there, and `src/workspace.js`
  registers the four fixed lab mailboxes (`codex`, `claude`, `antigravity`, `grok`). A folder that
  is not there is kept (it is that mailbox's error). Pleni reads at most 20 listed mailboxes. `name`
  has control characters turned into spaces, is trimmed and clipped to 80 characters, and is the id
  when empty. A skipped entry gets a plain `why` and no folder path.

## Snapshot (`src/model.js`)

```js
export function buildSnapshot({ now, settings, claude = null, codex = null, grok = null, antigravity = null, mailbox = null, dismissed = null, actions = null, asks = null, demo = false } = {})
Snapshot = {
  version: 1, now,
  demo: boolean,   // true only in the demo, where the Projects page offers no New, Edit or Delete
  sources: { claude: SourceInfo, codex: SourceInfo, grok: SourceInfo, antigravity: SourceInfo, mailbox: SourceInfo | null },
  nodes: Node[], edges: Edge[], events: Event[], counts: { working, ready, idle, done, error, needs, total },
  attention: [{ id: '<key>|<kind>', key, kind, text, at }],  // at is 0 when unknown
  tasks: null | [MailboxState['tasks'][number] & { box, boxName }],  // every mailbox's; box and boxName: 'hq' and 'HQ' or a mailbox's id and name in an HQ, else null
  boxes?: [{ id, name, root: null, error, project }],  // only for an HQ: HQ first ({ id: 'hq', name: 'HQ' }), then each listed mailbox; error: why Pleni cannot read it, else null; project: linked project tile name or null; never a folder path
  hiddenSessions: [{ key, title, platform, kind }],  // recent sessions with Role "Hide it": off the map, named in Settings
  projects: [{ id, name, folders: [{ label }], repos: [{ repo, label }] }],  // the Projects page, in projectList order; each folder's short name only, never a folder path (the paths stay in settings); outside the demo, repos also include any github.com origin remotes detected from local project folders' .git/config
  actions: { openTerminal: boolean, newAgent: boolean, send: boolean, answers: boolean, dispatchTask: boolean, relay: boolean },  // the page may show each button (window buttons and Send: Pleni on Windows and not demo; answers: setting on any system; dispatchTask: a mailbox is read, and not demo; relay: false only in a copy without the relay's files, such as npx pleni)
  asks: Ask[],  // the questions Pleni holds for the person (src/answers.js), oldest first
  toolTiles: boolean,  // settings.toolTiles: the Map's AI tools button is pressed, and the tree has tool tiles
  mapDensity: 'detailed' | 'compact',  // settings.mapDensity: detailed or compact Map tiles
  watchOnly: boolean,  // settings.watchOnly: hides write/task/messaging/merge actions so Pleni stays watch-only
}
SourceInfo = { enabled, ok, missing?, error, count }  // missing: true (with ok: false): the tool's usual folder was never there since Pleni started, so this computer does not have it; never for a folder the person typed in Settings
Node = {
  key, parent, spawnedBy, spawnedByTitle, // spawnedBy: session/coordinator key that started it, else null; spawnedByTitle: its readable name even when archived or unlisted
  platform: 'human' | 'group' | 'claude' | 'codex' | 'grok' | 'antigravity' | 'relay',
  kind: 'person' | 'project' | 'tool' | 'relay' | 'session' | 'agent' | 'reviewer',
  title, subtitle, rank, role, tier: 'senior' | 'junior' | null,
  model, modelLabel, effort, status, startedAt, lastAt, activity, lastText,
  needs,    // session needs ({ kind, text, at } with text gated by snippets), else null
  workerType, chosen, // a Claude Code sub-agent's type, and whether its model and effort were chosen for it (Session); else null
  accountLabel, billing, readOnly, tokens, costUsd, // Claude account label ('Ultra plan' | 'Console (API credits)' | custom), billing ('plan' | 'api' | null), read-only guard, session token counts, and API USD cost
  project, projectLabel, entrypoint, hidden, archived, named, placement, // placement: 'manual' | 'auto' | null
  projectIds, // ids of the Projects page projects whose folder holds the session's folder, in projectList order; [] for non-sessions and mailbox worker runs (`mailbox:` keys)
  memory,   // main Claude Code session or Codex thread: { used, size, percent, squeezes, squeezesAtLeast, squeezedAt }, else null
  github,   // 'owner/name' of the GitHub repository the session works in (src/repos.js), else null
  conflicts, // sorted keys of other active working non-read-only sessions from different chains sharing the exact same tidied folder (never exposes folder paths); [] otherwise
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
Event = { at, kind: 'spawn' | 'report' | 'message' | 'mailbox' | 'wake' | 'error', from, to, text }
        // a 'wake' event (from a relay) also has toName; a 'mailbox' event also has dir: 'down' (work handed
        // out) or 'up' (a report back)
```

- **Strict Pleni Projects and Tree:** `you` (the person, `displayName`) → configured projects →
  top-level sessions → sub-agents, recursively. A sub-agent whose parent is not listed hangs under
  its home. When `groupBy` is `'project'` and `toolTiles` is false, `project:<name>` tiles are
  created **only** from `settings.projectList` (unless hidden via `settings.projects[name].hidden`);
  Pleni never invents `project:` tiles from session `cwd` folder names. A session whose `projectIds`
  matches an entry in `projectList` hangs under that project's tile (or its linked project mailbox
  tile); unmatched sessions report straight to `you`.
- **AI tool tiles:** while `toolTiles` is true, each top-level session hangs under its AI tool's
  tile, `tool:<platform>` (kind `tool`, platform the tool, parent `you`, title "Claude Code", "Codex",
  "Grok" or "Antigravity CLI", rank "AI tool", subtitle "N sessions" or "No sessions now"), instead of
  under `you` or a project tile. A tool has a tile when its source is on and found its folder
  (`SourceInfo.ok`) or has sessions, even when none is listed, and also when anything on the map
  hangs under it. Who reports to whom (below) still wins, so the mailbox chain stays orchestrator →
  relay → coordinator → workers. A `tool:` key is not a node key (`isNodeKey`): a tool tile cannot
  be moved, watched, hidden, named in People, or opened for events.
- **Relay and its workers:** when the mailbox has relay files, a `relay` node (kind and platform
  `relay`, title "Relay" or the person's label, subtitle the mailbox folder's name, status
  `working`/`idle`/`error` from running, paused and halted) sits between the planner and the
  coordinator. The relay's worker runs (`tasks/<id>/workers/W<n>.run.json`) go under the
  coordinator; each line lights down when the run starts and up when it finishes. A worker's `tool`
  names the AI tool the run used; with none, it counts as `claude`, as older relays started only
  Claude Code workers. A run whose `session_id` names a top-level session of that tool that is not
  archived is shown as that session (`<tool>:<id>`, titled `W<n> · <task>`, role `worker`), so it
  can be watched and opened like any session; an id is never matched in another tool, and a session
  the person hid stays hidden. Other runs (older ones kept no session file, or tools Pleni does not
  read) become a session-like node `mailbox:<task id>/W<n>` (platform: the run's tool, or `relay`
  for an unknown tool; kind `agent`, status from the run).
- **HQ and its mailboxes ("boxes"):** when the mailbox is an HQ, HQ's own tile keys stay `relay`,
  `task:<id>` and `mailbox:<task>/W<n>`, and each listed mailbox's keys hold its id (`relay:<box>`,
  `task:<box>:<id>`, `mailbox:<box>:<task>/W<n>`). The **orchestrator** is the Codex thread HQ's
  `relay.plannerKey` names (`.relay/codex.json`) when it is listed; it is the planner for HQ and all
  listed mailboxes, and sits under its own normal home (`you`, its AI tool's tile, or its project).
  A listed mailbox gets a `project:<name>` tile **only** if `boxTile(id, name, projectList)` links it
  to a configured entry in `settings.projectList` (first matching `name` ignoring case, else `slug(name)`
  matching `id`, else `null`). Linked project mailboxes create their `project:<name>` tile whatever
  `groupBy` or `toolTiles` says, hung under the orchestrator (or `you` when unlisted), with their
  relay below them. Fixed lab mailboxes (`codex`, `claude`, `antigravity`, `grok`) or unlinked
  project mailboxes get `tile: null` and **never invent project tiles**: their `relay:<box>` tile
  hangs directly under the orchestrator (or `you`). Each mailbox's coordinator is the one its own
  relay names (`coordinatorKey`); a project mailbox's coordinator cannot be claimed by HQ, and a
  session coordinates one mailbox at most. A project mailbox's worker runs hang under its
  coordinator, else its relay, else its tile. A loop (such as the orchestrator dragged under its own
  project) breaks cleanly back to the node's home or `you`.
- **Memory:** `memory.percent` is `round(used / size × 100)` (at most 100), null while `size` is
  unknown. Only main sessions (kind `session`) with a `context` get `memory`; other nodes get `null`.
- **Hidden sessions:** a session whose `people[key].role` is `hidden` is left off the map. The ones
  that would otherwise be listed (recent, not archived) are in `hiddenSessions`, by title, so the
  page can count them and Settings can name them.
- **Who reports to whom (`applyPlacement`), strongest first:**
  1. The person's own choice (`people[key].reportsTo`, set by the **Reports to** menu or by dragging
     a tile onto another tile, a `project:<name>` tile on the map, or `you`). While dragging a
     session on the map or opening **Reports to**, Pleni highlights and suggests the session that
     started it (`Started it`), then targets sharing the same non-default Git branch/worktree slice
     (`Same branch`) or the same repository/project (`Same project`).
  2. The mailbox (orchestrator/planner → linked project tile → relay → coordinator → its workers:
     fixed links). The relay carries the coordinator's work to and from the boss the relay reports
     to, so a coordinator put right under that same boss goes under the relay instead. When the HQ
     planner or a mailbox coordinator has no saved title, `applyMailboxRoles` names it
     `HQ orchestrator` or `<Mailbox name> coordinator` (else `Coordinator`) and gives it the
     `superintendent` or `coordinator` rank unless explicitly overridden.
  3. The parent session recorded in the session files (`parentKey`), or a lead session that launched
     or resumed the worker as a CLI command via `shellSpawns` (including Bash heredocs and subshell
     wrappers, preferring live listed leads over archived leads, matching exact resumed
     thread/session id, or for non-ephemeral runs a matching `runcodex*.sh` slice, tidied working
     folder, same worktree slice, or parent/child folder started within `[-15s, +120s]` of the
     shell command; `--ephemeral` and `--no-session-persistence` spawns never claim a saved session
     file, and any `shellSpawns` entry without a matching saved session becomes a read-only
     synthetic worker node `<tool>:<leadId>/spawn-<slug>` with `kind: 'agent'`,
     `entrypoint: 'ephemeral cli'` or `'background cli'`, model, effort, title, down/up hand-offs,
     and live `working` → `done` / `error` status that lifts an idle or ready lead while running),
     or else `homeOf`. Every session/agent/reviewer node also keeps `spawnedBy` and
     `spawnedByTitle` (falling back to `parentTitle` from Claude Desktop metadata or Codex
     `session_index.jsonl`) even if it was manually moved or its spawner is archived or unlisted.
  `Node.subtitle` holds the Git branch when known, falling back to the worktree slice
  (`/.claude/worktrees/<slug>`, `/_worktrees/<tool>/<taskId>/<repo>`, `/_worktrees/<tool>/<slug>`,
  `/_worktrees/<slug>`).
  Every non-project node gets `placement`: `'manual'` or `'auto'`, and `named` (it has a real name).
  `project:` tiles cannot be manually reparented. Hand-off directions follow the map as drawn, so a
  report to a boss a session was moved under lights that line upward. A message between tiles not
  joined by a tree line gets a `message` edge of its own while it is active.
- **Project name:** the last segment of `cwd`, except inside a worktrees folder (`/_worktrees/`,
  `/.codex/worktrees/<id>/`, `/.claude/worktrees/`) where it is the repository folder name. For
  `/_worktrees/<name>`, `/_worktrees/<tool>/<slice>`, or `/_worktrees/<tool>/<taskId>/<repo>`, Pleni
  reads that worktree's `.git` pointer file (only on a local drive, only when it is a file of at
  most 4 KB; cached) and takes the repository name from its `gitdir:` line (falling back to `<repo>`
  or `<slice>`, never the `<tool>` folder name). `projects[name].label` renames and
  `projects[name].hidden` hides a matching configured project tile or session.
- **Project membership (`projectIds`):** `inFolder(cwd, folder, platform = process.platform)` is true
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
- **GitHub repository (`github`):** `githubRepo(cwd)` in `src/repos.js` climbs from the session's
  folder (at most 16 folders, local drives only) to the first `.git`. A folder's git settings are
  `.git/config`; a worktree's `.git` file (at most 4 KB) points to its git folder, whose
  `commondir` file (at most 4 KB) points to the shared one. From the config file (at most 64 KB)
  Pleni takes only the `url` of `[remote "origin"]`, else of the first remote. `parseRemote` reads
  `https://`, `http://`, `ssh://`, `git://` and `user@host:owner/name` forms and keeps only the host,
  owner and name, never a login or token. Only github.com (also `www.` and `ssh.`) counts. Answers
  are kept for a minute (at most 500). The demo names its repositories itself (`raw.github`, only
  `owner/name`). These and the `_worktrees` pointer above are the only files Pleni reads inside a
  project folder, and `docs/privacy.md` lists them.
- **Listed sessions:** active within `recentHours`, not archived, role not `hidden`, reviewers only with
  `showReviewers`. A quiet coordinator or superintendent (a Codex registry role) stays listed while a
  listed session hangs under it (`parentKey`) in the session files; the Codex source keeps following
  registered coordinators however old their files are.
- **Edges:** `contains` (person → project → session), `spawn` (parent → sub-agent, from links),
  `mailbox` (planner → relay → coordinator, from mailbox events, when nodes are listed; the
  coordinator defaults to `relay.coordinatorKey`), and `message` (between tiles that no tree line
  joins, only while active). `active` is set when `lastDown`/`lastUp` is within `PULSE_MS = 120000`.
  Each mailbox lights its own `mailbox` lines with its own events: orchestrator/planner → relay →
  coordinator, where the planner → relay part follows the tree lines when the planner is above the
  relay (a linked project mailbox's runs orchestrator → project tile → `relay:<box>`), else is one
  line of its own.
- **Relay wakes:** in an HQ, `relay.wakes` comes from HQ's `.relay/state.json` `codex_dispatches`.
  Each wake of the orchestrator (`planner: true`) lights the line between HQ's relay and the Codex
  thread it woke (`codex:<threadId>`, else the orchestrator), labelled "Woke it to check N new
  items" (or "to check what waits for it"), and adds a `wake` event (`toName: 'the orchestrator'`).
- **Ranks:** `plain` — the person shows only `displayName`, session "Lead", sub-agent "Agent",
  reviewer "Reviewer", and a session with the role superintendent or coordinator "Superintendent"
  or "Coordinator"; `military` — person "General", superintendent "Colonel", coordinator and lead
  "Sergeant", senior-tier agent "Specialist", other agent "Private"; `company` — person "Owner",
  superintendent "Vice President", coordinator "Manager", lead "Supervisor", agent "Worker". Roles come
  from `people[key].role`, else session registry role, else top-level sessions are `lead` and
  sub-agents `worker`; a relay worker shown as its own session is `worker`. Tier comes from
  `modelTiers`: an exact model name in either list wins (so `gpt-6.1-sol` can be senior while the word
  `sol` is junior), then whole-word matches, senior words first. The Settings page lists the models
  in use with a rank menu that writes exact names.
- `modelLabel`: a short readable name (`claude-opus-5-5` → "Opus 5.5", `gpt-6.1-sol` → "GPT-6.1 Sol").
- Sorting: children by title (locale compare), then key. Never by activity.
- **Held questions (`asks`, from `src/answers.js`):** each becomes an `Ask`, and the oldest of each
  session an attention item of kind `ask` on its tile (on `you` when the session is not on the
  map): "<name> asks you: <first question>", "<name> wants you to approve a plan." or "<name> asks
  to use <tool>.". It cannot be dismissed; it goes away when the person answers or gives it back,
  or when the time runs out.
- **Attention ("Needs you"), by `kind`:** `needs` (a session asks something), `error` (a session
  stopped with an error), `question` and `review` (mailbox tasks, keyed `task:<id>`, or
  `task:<box>:<id>` in a child mailbox); from each mailbox, `note` (the newest `NEEDS-<NAME>.md`
  note, on the coordinator's tile, else, in an HQ, on its relay's, else the person's), and on its
  relay tile `alert` (the newest relay alert), `halted` (instead of `alert`, with the reason and what
  to run) and `paused` (`at` is when it paused). In an HQ each of these names its mailbox: "The Notes
  relay is paused…", "…run bridge-relay.ps1 -ClearHalt in its mailbox folder.", "New note for you
  in NEEDS-ADA.md (Notes): …", "Split the service (Notes) has a question…"; a lone mailbox's say
  what they always said. Two notices with one id (two mailboxes' notes on `you`, say) show once, the
  newest. `note` and `alert` count only within `recentHours`. `stopped` is for a watched tile: a
  session that is not working, not asking and not in error, whose own `lastAt` is at least
  `alerts.stoppedMinutes` old, or a relay whose `state.json` is that old ("…so nothing wakes the
  coordinator", in an HQ "the orchestrator" for HQ's relay and "its coordinator" for a child
  mailbox; any relay tile can be watched). A tile's `lastAt` also counts the work of the tiles below
  it, so the session's own time is used. Mailbox worker runs (`mailbox:` keys) cannot be watched. The
  snapshot is rebuilt on each poll with the current time, so a `stopped` notice appears without any
  file changing.

## Store (`src/store.js`)

```js
export const POLL_MS = 2000;
export function createStore({ settings, roots, demo = false, relay = true, now = Date.now, factories = {}, stateDir = null, platform = process.platform } = {})
// -> { snapshot(): Snapshot, detail(key, since), reload(settings, roots), close(), dismiss(id, at),
//      session(key): { id, cwd, status, entrypoint, kind, title, titleSource, model, effort, mode } | null, setAsks(list), demo: boolean }
```

Creates the enabled sources for `TOOLS` (`['claude', 'codex', 'grok', 'antigravity']` plus
`mailbox`, or the demo source), polls at most every `POLL_MS` (2 s) on demand, caches the snapshot
with its JSON and its ETag, and rebuilds when settings change (`VIEW_ONLY` settings — `displayName`,
`titles`, `groupBy`, `mapDensity`, `toolTiles`, `watchOnly`, `modelTiers`, `people`, `projects`, `remote`,
`port`, `actions`, `send`, `answers`, `alerts`, `models`, `orchestrator` — skip re-opening sources).
A source whose folder is not there answers `missing: true`; the store takes that back for a folder typed
in Settings, and for a tool it has read since it started, so the page warns only about those.
Its `mailbox` source is `createMailboxesSource` (a lone mailbox or an HQ). With `relay: false` (a copy
without the relay's files, which has no mailboxes of its own) it opens only for a folder the person
chose, `roots.mailbox`, and is otherwise off rather than an error. `detail` answers
`{ events: [], next: null }` for a relay (`relay`, `relay:<box>`) and a worker run (`mailbox:` keys),
and returns synthetic start/status events for background CLI worker nodes (`<tool>:<leadId>/spawn-<slug>`,
honoring `content: 'none'`). In `snapshot().actions`, `openTerminal`, `newAgent` and `send` are
`platform === 'win32' && !demo`, `answers` is `current.actions.answers === true`, `dispatchTask`
is `!demo` with a mailbox source open, and `relay` is the option above. `setAsks(list)` takes the questions the server holds (`createAsks().list()`) and drops
the cached snapshot, so the next one shows them. `session(key)` gives what the newest poll knows
about a top-level Claude Code session or a Codex thread (`{ id, cwd, status, entrypoint, kind,
title, titleSource, model, effort, mode }`) for Open in PowerShell, New agent and Send, and `null`
for anything else and in the demo. The ETag is `snapshotTag(snapshot)` from `src/model.js`:
`W/"<sha1 of the JSON with now set to 0>"`. `now` changes on every build, and the page needs it only
to allow for a clock difference, so a snapshot that changed only its time keeps its ETag and the
page's poll gets `304`.

## Open in PowerShell (`src/open.js`)

Opens one Claude Code session or Codex thread in a new PowerShell window, so the person can watch
it and type to it. Works on Windows only when not in the demo, and the server allows it for any
authenticated `controlSession`. Pleni starts the window on this computer and nothing else: whatever
is typed there comes from the person.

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
export function toolEnv(tool, env, root, home, platform) // -> env for the window (strips API keys first)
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
- **The tool's folder and subscription mode** (`toolEnv`): `toolEnv` calls `stripApiKeys(env)` from
  `src/workspace.js` so spawned sessions use local subscriptions rather than API billing keys.
  `claude` looks in `$CLAUDE_CONFIG_DIR`, else `~/.claude`, and `codex` in `$CODEX_HOME`, else
  `~/.codex`. When Pleni reads a tool from another folder, the window gets that variable set to it;
  otherwise it stays unset, because naming Claude Code's usual folder there changes where it looks
  for its main settings file.

## New agent (`src/newagent.js`)

Starts a new Claude Code session or Codex thread in a PowerShell window, in the folder of a session
on the map, so a team can grow from Pleni. Works on Windows only when not in the demo, and the
server allows it for any authenticated `controlSession`. Pleni sends nothing: the person types the
first message in the window.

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
- **The name** is needed: `cleanName(name)` must be 1–80 characters of letters, digits, spaces and
  `. _ - # + * ,`, starting with a letter, a digit or `*` and holding at least one letter or digit
  (safe text for `cmd.exe` inside double quotes, PowerShell inside single quotes, and npm `.cmd`
  files). No Claude Code or Codex tile on the map may have the same name, ignoring case and extra
  spaces.
- **The command**, in Open in PowerShell's `cmd.exe /d /s /c "start "<title>" "<powershell.exe>"
  -NoExit -NoLogo -Command "<run>""` line, spawned the same way in the folder with `toolEnv` for the
  new agent's tool: `claude --name '<name>'`, or `codex`. Codex cannot name a thread when it
  starts, so the page shows `/rename <name>` for the person to type after the first message.
- **Limits** are Open in PowerShell's (`openLimits`, shared), with the slot `new:<from>`: a second
  click from the same side panel within a few seconds starts nothing.

## Send a message (`src/send.js`)

The person types a message to a Claude Code session or Codex thread in its **Chat** tab, and Pleni
sends it as if the person typed it in the session. Works on Windows only when not in the demo, and
the server allows it for any authenticated `controlSession`. For each message Pleni starts the
session's own program once, hidden, in the session's folder, and hands it the message on its
standard input. The answer is written to the session's own file, where Pleni reads it like any
other turn.

```js
export function createSender({ spawn, now, isAlive, isLocked, processStarts, findProgram })
// -> { info({ key, settings, store, platform }), send({ key, text, id, settings, roots, store, logFile, platform, env, home }),
//      running(key), waiting() }
export function sendHead(key, settings, store, platform)   // Windows, a main session on the map, not the demo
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
- **No two writers.** A Claude Code session from the Claude desktop app or VS Code is refused ("send
  it there"), and so is one that any live Claude Code process has open (`claudeProcesses` and
  `confirmProcesses`, background sessions included), or that is `working`. A Codex thread another
  program holds (`codexThreadLocked`, most likely the Codex app) or that is `working` is refused.
  While a sent turn runs, its command line holds the session id, so the mailbox relay waits for it
  too.
- **The command** (`sendArgs`), spawned without a shell, with `cwd` the session's folder, `env` from
  `toolEnv` (with API keys stripped), `windowsHide: true` and `detached: true` (a sent turn goes on
  if Pleni stops):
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

## Dispatch Task and Task Inspector (`src/dispatch.js`)

Creates, reads, edits, changes state, and deletes tasks directly inside `tasks/<TASK-ID>/` of HQ
or any listed project or lab mailbox. Always active when not in demo mode, and allowed for any
authenticated `controlSession`.

```js
export function listMailboxes({ settings, roots, platform })
// -> { ok, hq, boxes: [{ id, name, root }], error? } (uses readHqProjects when HQ is active, or the single mailbox)
export function createTaskDispatcher({ now, platform, readHeadSha })
// -> { dispatch, readTask, updateTask, setTaskState, deleteTask, deleteTasks }
export const DISPATCH_TOOLS       // ['codex', 'claude', 'antigravity', 'grok']
export const DISPATCH_PRIORITIES  // ['1', '2', '3', '4', '5']
export const DISPATCH_EFFORTS     // ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']
export const DISPATCH_STATES      // ['QUEUED', 'NEW', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'DONE', 'CANCELLED']
export const DISPATCH_MESSAGES
```

- **Target mailboxes (`listMailboxes`):** when `sources.mailbox.root` is an HQ (`readHqProjects`),
  lists HQ (`hq`) and each valid child mailbox by id and display name; otherwise lists the single
  configured mailbox (`default`). `GET /api/dispatch` strips `root` and never sends raw filesystem
  folder paths to the page.
- **Create (`dispatch`):** accepts `{ settings, roots, box, tool, workerType, model, effort,
  priority, title, instructions, repoFolder, spawnWorker }`. Validates title (≤120 chars),
  instructions (≤32,768 chars), workerType (≤80 chars), model, priority (`1..5`), tool
  (`DISPATCH_TOOLS`), effort (`DISPATCH_EFFORTS`), and optional `repoFolder` (≤500 chars; writes
  `- **Repo folder:** <path>` when set). Rate-limited to 20 dispatches per minute and 99 tasks per
  day (`T-YYYYMMDD-NN-slug`). Creates `tasks/<TASK-ID>/assignment.md` atomically (`openSync('wx',
  0o600)`, `fsyncSync`, temp file + `rename` with retry). When the target mailbox has
  `start_requests: true` in `bin/relay-settings.json`, no coordinator is enrolled (`.relay/coordinator.json`
  is missing or has no `session_id`), `repoFolder` is set, and `spawnWorker !== false`, dispatch requires `repoFolder` to
  be a Git repository with a committed `HEAD` (`400`/`409` otherwise) and auto-stages `status.md` (`QUEUED`),
  `workers/W1-brief.md` (with `Repo folder` and `Base commit`), and `workers/W1-start.md` so the
  relay spawns the worker directly.
- **Read (`readTask`):** validates non-symlink directory inside `tasks/`, reads up to 512 KB per doc
  (`assignment.md`, `status.md`, `questions.md`, `handoff.md`), up to 64 KB per `workers/*.run.json`,
  `workers/W1-brief.md` (`worktree`, `branch`), `workers/W1-report.md`, `workers/W1.log` +
  `workers/W1.log.err` (last 8,000 chars), and `.relay/state.json` start status, returning
  `{ ok: true, task: { id, box, boxName, title, state, startState, startError, priority,
  tool, workerType, model, effort, repoFolder, worktree, branch, instructions, assignmentRaw,
  statusRaw, questionsRaw, handoffRaw, workerReport, workerLog, workerLogErr, workers } }`.
- **Update (`updateTask`):** rewrites `assignment.md` atomically (`openSync('wx', 0o600)`, `fsyncSync`,
  `rename`) keeping the original `Assigned:` line when present and adding `- **Updated:** <stamp> via
  Pleni` and `## <stamp> — Updated` -> `{ ok: true, id, box, boxName }`.
- **State change (`setTaskState`):** requires `state` in `DISPATCH_STATES`; updates only the
  `**Current state:**` line in `status.md` (creating `status.md` if missing/empty, skipping fenced
  code blocks) and appends `### <stamp> — <STATE>\n- Updated in Pleni.` atomically ->
  `{ ok: true, id, box, state }`.
- **Delete (`deleteTask`, `deleteTasks`):** verifies `path.relative(tasksDir, taskDir) === id` and
  non-symlink directory, then removes only that one `tasks/<TASK-ID>/` folder via `fs.rmSync(...,
  { recursive: true, force: false })` -> `{ ok: true, id, box }`. `deleteTasks` deletes `1..200`
  tasks in one batch -> `{ ok: true, deletedCount, deleted, failed }`.

## Workspace and relay (`src/workspace.js`)

Manages Pleni's built-in `./mailboxes/` folder (`hq` plus the four fixed subscription lab mailboxes)
and lets **Settings → Orchestrator** configure, inspect, start, stop, or clear halts on the
Windows PowerShell relay (`relay/bin/bridge-relay.ps1`).

```js
export const FIXED_LAB_BOXES = [
  { id: 'codex', name: 'OpenAI Codex', tool: 'codex' },
  { id: 'claude', name: 'Claude Code', tool: 'claude' },
  { id: 'antigravity', name: 'Antigravity Gemini', tool: 'antigravity' },
  { id: 'grok', name: 'Grok Build', tool: 'grok' },
];
export const ORCHESTRATOR_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
export function stripApiKeys(env = process.env)  // shallow copy without API billing keys
export function createWorkspace({ dir, relaySrcDir, projectsDir, platform, spawn, execFile, env, now } = {})
// -> { dir, hqRoot, installed, ensure(settings), status(settings), start(settings), stop(settings), clearHalt(boxId, settings), checkTools(settings), enroll(settings), close() }
```

- **Only in a clone (`installed`):** true when `relaySrcDir` holds `bin/bridge-relay.ps1`. The npm
  package has no `relay/`, and an update replaces its whole folder, so mailboxes made there would be
  lost. Without the relay's files `hqRoot` is null, `ensure` writes nothing, `status` answers
  `clone: false`, `supported: false` and `boxes: []`, and `start`, `stop`, `clearHalt` and `enroll`
  are refused (`409`). `checkTools` still works.

- **API key stripping (`stripApiKeys`):** removes `OPENAI_API_KEY`, `OPENAI_BASE_URL`,
  `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `XAI_API_KEY`, `GROK_API_KEY`, `GEMINI_API_KEY`,
  and `GOOGLE_API_KEY` (case-insensitive) from environment copies passed to relay processes and
  opened CLI sessions (`src/open.js`), so workers always run on local subscriptions.
- **Workspace setup (`ensure(settings)`):** creates `hq`, `codex`, `claude`, `antigravity` and
  `grok` under `./mailboxes/` (`hqRoot = path.join(dir, 'hq')`). Copies `relay/bin/*.ps1` → `bin/`,
  `relay/templates/*.md` → `templates/`, `relay/PROTOCOL.md` → `README.md`, `relay/COORDINATOR.md` →
  `CLAUDE.md` and `coordinator/AGENTS.md`, and `relay/ORCHESTRATOR.md` → `AGENTS.md` (in `hq`),
  ensures `tasks/`, and creates missing `CODEX-QUEUE.md` and `STATUS.md`. Writes
  `bin/relay-settings.json` atomically (`writeAtomicBuffer`) only when that mailbox's relay is not
  running (`hq`: `role: 'hq'`, `worker_tools: ['codex', 'claude', 'antigravity', 'grok']`,
  `agent_tools: []`, `start_requests: true`, `projects: FIXED_LAB_BOXES`; each lab box: `hq_dir`,
  `projects_dir`, `worker_tools: [box.tool]`, `agent_tools: []`, `start_requests: true`). Also
  updates only `model` and `effort` in existing `.relay/coordinator.json` and `.relay/codex.json`
  (`MAX_JSON_BYTES = 1 MB`) from `settings.orchestrator`.
- **Status (`status(settings)`):** reads `.relay/relay.lock` (`MAX_LOCK_BYTES = 64 KB`),
  `.relay/state.json`, `.relay/coordinator.json`, `.relay/codex.json`, and the last non-empty line
  of `.relay/alerts.md` (`MAX_ALERT_BYTES = 64 KB`, `MAX_ALERT_CHARS = 300`). Returns
  `{ ok: true, demo: false, clone: installed, supported: installed && platform === 'win32', running, halted, orchestrator, boxes }`
  where each entry in `boxes` has `{ id, name, tool, running, pid, halted, haltReason, pending,
  coordinator, planner }`. `halted` is true when `state.halted === true`, `haltText !== null`, or
  consecutive failures ≥ 3; `pending` counts items with `state === 'pending'` in `state.notes`
  when a coordinator is enrolled (`coordinator === true`), plus waiting `state.starts` (`new` or
  `launching`) and unstarted open-task `workers/W*-start.md` files (including those marked `known`
  at baseline).
- **Relay lifecycle (`start`, `stop`, `clearHalt`, `close`):**
  - `start(settings)`: Windows-only (`409` otherwise). Calls `ensure(settings)` then spawns
    `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <box>/bin/bridge-relay.ps1 -Start -DebounceSeconds 3 -PollSeconds 4`
    hidden (`detached: false`, `windowsHide: true`, `stdio: 'ignore'`, `unref()`) with
    `stripApiKeys(env)` for each non-running box, waits up to `30,000` ms (`startWaitMs`) until each
    one has its lock and state files or has ended, and bumps unstarted open-task `W*-start.md` files
    marked `known` at baseline before returning `status(settings)`. When none runs by then, it adds
    `message` and `starting`: true while a program it started is still alive, false when all ended.
  - `stop(settings)`: Windows-only (`409` otherwise). Runs `-StopAll` in `hqRoot` and `-Stop` in
    each still-running box (`45,000` ms command timeout) and kills tracked children.
  - `clearHalt(boxId = 'all', settings)`: validates `boxId` (`'all'` or known box id, else `400`),
    Windows-only (`409`), runs `-ClearHalt` in each target box, and returns `status(settings)`.
  - `checkTools(settings)`: checks `codex`, `claude`, `agy`, and `grok` CLIs (stripping API keys)
    for install status, version, subscription login state, and sign-in/update commands, then returns
    `status(settings)` with `tools`.
  - `enroll(settings)`: Windows-only (`409` otherwise). Ensures `<projectsDir>/_coordinators/hq/AGENTS.md`
    exists for HQ's Codex coordinator, creates missing Codex planner/coordinator threads in
    isolated folders, runs `-EnrollCodex`, `-Enroll`, and `-ClearHalt`, then calls `start(settings)`.
  - `close()`: terminates tracked child processes on shutdown.

## Folder picker (`src/folders.js`)

Provides safe folder browsing (`listFolders`) from any signed-in `controlSession` and a local
Windows native folder dialog (`pickFolderDialog`) strictly from `isLocalRequest`.

```js
export const FOLDER_MESSAGES
export function listFolders({ dir = '', platform = process.platform, home = os.homedir() } = {})
// -> { ok: true, current, parent, home, entries: [{ name, path }] } | { ok: false, status, error }
export async function pickFolderDialog({ initialDir = '', platform = process.platform, execFile = nodeExecFile, env = process.env } = {})
// -> { ok: true, canceled: boolean, path: string | null } | { ok: false, status, error }
```

- **`listFolders`:** rejects non-strings, control characters, paths over `500` chars (`MAX_PATH`),
  and relative paths (`400`). A blank `dir` returns drives `A:\`..`Z:\` on Windows (`current: ''`,
  `parent: null`) or `/` on POSIX. Otherwise resolves the folder and lists up to `300`
  subdirectories (`MAX_ENTRIES`) sorted naturally with `Intl.Collator('en', { numeric: true,
  sensitivity: 'base' })`. Permission errors return `403`, missing paths `404`.
- **`pickFolderDialog`:** Windows-only (`409`). Runs
  `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe` with `['-NoProfile', '-STA',
  '-ExecutionPolicy', 'Bypass', '-Command', PICK_SCRIPT]` (`System.Windows.Forms.FolderBrowserDialog`)
  in `os.tmpdir()` (`windowsHide: true`, timeout `120,000` ms, `maxBuffer` `64 KB`). Any starting
  folder (`initialDir`, sanitized to `≤500` chars without control chars) goes **only** in
  `env.PLENI_INITIAL_DIR` and never on the command line. Reads `SELECTED:<path>` or `CANCELED` from
  stdout.

## Live GitHub status (`src/github.js`)

Off until `settings.github.live` for pull requests, while `repos()` serves the repository picker
on demand from any signed-in `controlSession`. Pleni never talks to GitHub itself: it runs the
GitHub CLI (`gh`) on the computer that runs Pleni, which uses the person's own `gh` login.

```js
export function createGithub({ execFile, env, platform, isFile, now })  // -> { status, merge, repos }
export function findGh(env, platform, isFile)            // -> the full path of gh, or null
export function listArgs(repo)                           // -> gh pr list arguments
export function mergeArgs(repo, number, method, head)    // -> gh pr merge arguments
export function parsePulls(text, repo)                   // -> Pull[], or null when it is not a list
export function repoListArgs(limit = 200)                // -> gh repo list arguments (limit 1..1000)
export function parseRepoList(text)                      // -> [{ repo, description, private }], or null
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
  `GH_SPINNER_DISABLED` and `NO_COLOR` set. Pull request commands pass the repository on the command
  line as `github.com/<owner>/<name>`, so a `GH_HOST` setting cannot send it to another server.
- **Listing repositories (`repos({ fresh })`):** runs `gh repo list --limit 200 --json
  nameWithOwner,description,isPrivate,updatedAt` through the same shared queue (`MAX_RUNS = 6`)
  and in-flight deduplication (`askingRepos`), caching for 60 s (`fresh` refreshes once 10 s old).
  `parseRepoList` validates `owner/name` via `isRepoPath`, strips control/direction marks from
  descriptions (`MAX_REPO_DESC = 160`), and sorts newest `updatedAt` first then alphabetically.
  Returns `{ ok: true, at, repos, error }`.
- **Asking pull requests:** `gh pr list --repo github.com/<repo> --state all --limit 30 --json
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
export const TOOLS = ['claude', 'codex', 'grok', 'grokbot', 'antigravity'];
export function zeroTokens()
export function createUsage({ getRoots, getSettings, now, claudeLimits, maxBytes, maxFiles })  // -> { read }
// read({ fresh }) -> Promise<{ at, tools: { claude, codex, grok, grokbot, antigravity } }>, never rejects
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
  `from` is `'files'` (Codex), `plan` is a string or `null`, and `windows` is
  `[{ minutes, usedPercent, resetsAt }]` (`minutes` and `resetsAt` may be `null`; `resetsAt` is in
  ms; `usedPercent` is 0 to 100). A window the tool did not give is left out, never made up. Grok
  saves no limits, Grok Bot and Antigravity CLI files that Pleni reads hold none, and Claude Code's defaults to
  `null` (unless an optional `claudeLimits` callback is passed to `createUsage` in tests).
- `error`: plain words when the tool's folder is not set or not found, else `null`.
- `counted`: false for a tool whose files that Pleni reads hold no token counts, so its numbers are
  always zero: Grok Bot and Antigravity CLI. Else true.

**Which files and fields are read** (read-only; a file that cannot be read, or a bad line, is skipped):

- **Claude Code:** `<claude root>/projects/**.jsonl`, which includes `<session>/subagents/*.jsonl`
  and below, and the same under the Claude Desktop root when it holds that layout (plus any extra
  Claude roots configured with `billing: 'plan'`). Lines with
  `type` `assistant` and `message.usage`, except `message.model` `<synthetic>`. One API message is
  written on several lines with the same `message.id`, so calls are keyed by `message.id` (else
  `uuid`), the largest value of each number is kept, and this holds across all files.
  `input` is `input_tokens`, `output` is `output_tokens`, `cacheWrite` is
  `cache_creation_input_tokens`, `cacheRead` is `cache_read_input_tokens`. The time is `timestamp`.
  Extra Claude roots with `billing: 'api'` (such as `~/.claude-api`, `"Console (API credits)"`) are
  tracked on their own ledgers and **excluded** from `tools.claude.today` and `tools.claude.week` so
  pay-per-token Console runs never count against Ultra plan totals; `tools.claude.accounts` lists
  `[{ label, billing, today, week, days, atLeast, costToday, costWeek }]` for `Ultra plan` plus each
  present or configured `api` group (reading cumulative `totalCostUSD` growth from `cost-state`).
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
- **Grok Bot:** nothing is read. Its local desktop cache holds no token counts or limits, so Pleni
  only checks that `<grokbot root>` is a folder (`error` when it is not), and `counted` is false.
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
export function createServer({ store, getSettings, saveSettings, publicDir, version, build, key, platform, spawnProcess, github, modelSaver, sender, asks, hookSaver, hookKey, signin, lanAddresses, lanPort, usage, dispatcher, workspace, folderLister, folderPicker, now })  // -> http.Server
export function readBuild(dir)  // -> 7-char git HEAD sha or null
export function keyFile(settingsPath)  // -> the "key" file next to the settings file
export function readKeyFile(file, { tries, pause, read })  // -> { key } | { missing: true } | { problem: 'damaged' | <error code> }
export function keyFileError(file, problem)  // -> Error with code 'PLENI_KEY_FILE' and a plain message
export function loadOrCreateKey(file, { renew, tries, pause })  // -> { key, saved }; throws keyFileError
export async function start({ port, configFile, demo, open, renewKey })  // -> { server, url, key, keySaved, remote, home, close }
export function browserCommand(url, platform)  // -> [command, args]
```

- Bind `127.0.0.1`. `start()` creates the `./mailboxes/` workspace (`createWorkspace()`), passes its
  `hqRoot` as the `defaultMailbox` fallback to `resolveRoots` (clearing any legacy
  `sources.mailbox.root` override when `defaultMailbox` is active and keeping `sources.mailbox.enabled: true`;
  without the relay's files there is no default, and the person's own `sources.mailbox` stays as it is),
  ensures workspace files exist via `workspace.ensure(first.settings)`, and closes the workspace
  alongside the server and LAN listeners on shutdown. With Wi-Fi access on (see Wi-Fi access),
  more listeners answer on this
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
- **Routes:** `GET /` (index.html; `/?t=<key>` redirects, see above), `GET /app.js`, `GET /map-layout.js`,
  `GET /find.js`, `GET /qr.js`, `GET /styles.css`, `GET /brand/<file>` (names
  `[a-z0-9._-]+`, extensions png, svg, ico, webp; resolved inside `public/brand` only),
  `GET /favicon.ico`, `GET /api/health`, `GET /api/snapshot` (weak ETag, `304` on match),
  `GET /api/session?key=<nodeKey>&since=<offset>`, `GET /api/settings`, `POST /api/settings`,
  `POST /api/placement`, `POST /api/dismiss`, `POST /api/watch`, `POST /api/hide`, `POST /api/open`,
  `POST /api/new`, `GET /api/send?key=<nodeKey>`, `POST /api/send`, `POST /api/hook`,
  `POST /api/answer`, `POST /api/answering`, `GET /api/hooks`, `POST /api/hooks`,
  `GET /api/dispatch`, `POST /api/dispatch`, `GET /api/relay`, `POST /api/relay`,
  `GET /api/tasks`, `POST /api/tasks/update`, `POST /api/tasks/state`, `POST /api/tasks/delete`,
  `GET /api/folders`, `POST /api/folders/pick`, `POST /api/signin`, `POST /api/signout`,
  `POST /api/password`, `POST /api/lan`, `GET /api/devices`, `POST /api/devices`,
  `GET /api/github`, `GET /api/github/repos`, `POST /api/github/merge`, `GET /api/models`,
  `POST /api/models`, `GET /api/usage`.
  `HEAD` mirrors `GET`. Other methods get `405`; unknown paths `404`.
- **Control gate (`controlSession` helper):** all mutating UI buttons and API endpoints (Settings
  remote/projects saving, placement, Send message, Answer questions, New agent, Open in PowerShell,
  Merge, Save models, New/Edit/Delete projects, Device/Password/Wi-Fi management, Dispatch Task,
  Task Inspector Update/State/Delete, and Orchestrator/Relay control) and the sensitive lists they
  read (`GET /api/send`, `GET /api/hooks`, `GET /api/dispatch`, `GET /api/tasks`, `GET /api/relay`,
  `GET /api/folders`, `GET /api/github/repos`, `GET /api/devices`) work from any properly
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
  `POST /api/folders/pick` and `POST /api/hook` remain strictly localhost-only (`isLocalRequest`).
- `GET /api/snapshot` first lets go of held calls answered in a session's own window
  (`asks.settle(snap.nodes)`, see Answer questions), then sends the JSON and ETag the store made
  (`snap.json`, `snap.etag`), or makes
  them the same way (`snapshotTag`) for a store that did not. Its answers, `304` included, carry
  `X-Pleni-Version` (from package.json) and, when Pleni runs from a git copy, `X-Pleni-Build`: the
  short commit id from `readBuild()`, which reads only `.git/HEAD` and the branch it names (its file
  under `refs/`, else its line in `packed-refs`) in Pleni's own folder. A branch name with a part
  that starts with a dot is not read. `createServer({ version, build })` can set both for tests.
- **POST /api/settings** requires a signed-in cookie, `X-Pleni: settings`,
  `Content-Type: application/json`, a body of at most 256 KB (room for the longest project list;
  every other `POST` below takes at most 64 KB), and an `Origin` (when present) whose host equals
  the request host. The body is cleaned with `cleanSettings`, saved, and the store reloaded.
  `remote.lan` and `remote.lanAddresses` always keep their saved values (only `POST /api/lan`
  changes them), and in the demo `projectList` keeps its saved values. Otherwise `remote` and
  `projectList` change only from an authenticated `controlSession`.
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
  is one of `needs`, `error`, `question`, `review`, `alert`, `paused`, `halted`, `note`, `stopped`.
  It hides that notice while its `at` is not newer than the given time (a session's `needs` becomes
  null too), and `at: null` brings it back. Dismissals are kept in `dismissed.json` next to the
  settings (at most 1000), so every device sees the same; the demo keeps them in memory.
- **POST /api/placement** `{ key, reportsTo: nodeKey | 'project:<name>' | 'you' | null }` requires
  `controlSession` and saves `people[key].reportsTo` (null removes it). `key` cannot be `'you'`,
  `project:*`, or `tool:*`; `reportsTo` accepts `'you'` or any `isNodeKey` not starting with
  `'tool:'` (including `project:<name>` tiles currently on the map). Refuses tiles not on the map
  (`404`) and loops (`400`), returning `{ ok: true }`.
- **POST /api/watch** `{ key, watch: boolean }` passes the same checks and saves
  `people[key].watch` (`false` removes it). Only a session on the map or a relay (`relay`, or a
  child mailbox's `relay:<box>`, on a tile of kind `relay`) can be watched: other keys get `400`, a
  tile that is not on the map `404`. It answers `{ ok: true }`.
- **POST /api/hide** `{ key, hide: true }` passes the same checks and saves `people[key].role =
  'hidden'` for a Claude Code, Codex, Grok, Grok Bot or Antigravity CLI session or helper on the map (kind
  `session`, `agent` or `reviewer`; other keys `400`, a tile not on the map `404`). It answers
  `{ ok: true, role }` with the role it had before (null for none). `{ key, hide: false, role }` puts
  that role back (one of `superintendent`, `coordinator`, `lead`, `worker`, or null to remove it),
  only when the session is hidden now; the session need not be on the map.
- **POST /api/open** `{ key }` passes the `controlSession` and `readJsonPost` checks. `openSession`
  in `src/open.js` makes the rest of the checks and opens the window on this computer; it answers
  `{ ok: true }` or `{ error }` with the status it gives. `platform` and `spawnProcess` (a stand-in
  for `child_process.spawn`) let tests run this without opening anything.
- **POST /api/new** `{ from: nodeKey, tool: 'claude' | 'codex', name }` passes the same checks as
  `/api/open`, then `newAgent` in `src/newagent.js` makes the rest and opens the window. It answers
  `{ ok: true }` or `{ error }` with the status it gives, and shares the server's `openLimits`.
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
- **GET /api/relay** needs an authenticated `controlSession`. In the demo, returns a fixed running
  demo status (`demoRelayStatus`: HQ plus `FIXED_LAB_BOXES`, `clone: true`, `supported: true`); otherwise returns
  `workspace.status(state.settings)`.
- **POST /api/relay** `{ action?: 'start' | 'stop' | 'clearHalt' | 'checkTools' | 'enroll', box?, orchestrator? }` requires
  `controlSession` and `readJsonPost`. Any `action` is refused in the demo (`409`). When
  `orchestrator` is given, cleans it with `cleanOrchestrator`, saves `settings.orchestrator`,
  reloads the store, and syncs live workspace config files (`workspace.ensure(settings)`). Then runs
  `action` was given, reloads the store when `action` ran, and returns the updated relay status.
- **GET /api/dispatch** needs an authenticated `controlSession`. It answers
  `{ on: !demo, demo, hq, boxes: [{ id, name }], error }` from `listMailboxes`, never exposing raw
  folder paths.
- **POST /api/dispatch** requires `controlSession`, is refused in the demo (`409`), passes
  `{ box, tool, workerType, model, effort, priority, title, instructions, repoFolder }` to
  `dispatcher.dispatch`, reloads the store, and returns `{ ok: true, id, box, boxName, file }`.
- **GET /api/tasks?id=<id>&box=<box>** needs an authenticated `controlSession`. In the demo, builds
  task detail from the matching snapshot task; otherwise delegates to `dispatcher.readTask`.
- **POST /api/tasks/update**, **POST /api/tasks/state**, and **POST /api/tasks/delete** require
  `controlSession`, are refused in the demo (`409`), delegate to `dispatcher.updateTask`,
  `dispatcher.setTaskState`, and `dispatcher.deleteTask` / `dispatcher.deleteTasks` (when `{ tasks }`
  list is sent), and reload the store on success.
- **GET /api/folders?path=<dir>** requires `controlSession` and is refused in the demo (`409`).
  Calls `listFolders({ dir, platform })` in `src/folders.js` and returns `{ ok: true, current,
  parent, home, entries }` (or `400`/`403`/`404`).
- **POST /api/folders/pick** `{ path? }` strictly requires `who && isLocalRequest(host, req)`
  (`403` over Tailscale or Wi-Fi) and is refused in the demo (`409`). Opens the Windows native
  folder dialog (`pickFolderDialog` in `src/folders.js`, passing `path` only in `PLENI_INITIAL_DIR`)
  and returns `{ ok: true, canceled, path }`.
- **GET /api/github** (`?fresh=1` for Look again) needs the key or device cookie. It answers `{ on, merge,
  method, error, repos }`. `on` is `settings.github.live`; `merge` is true when `live` and `merge`
  are both on and the request is an authenticated `controlSession`; `method` is
  `github.live` is true. When `on` is false, `repos` is empty and nothing runs. Otherwise
  `error` and `repos` come from `github.status` for the repositories on the map (`node.github`,
  reviewers left out), then every repository of each of the person's projects
  (`settings.projectList[].repos[].repo` plus any `github.com` remote detected in
  `settings.projectList[].folders[].path`, in list order, each once ignoring case), or from
  `demoGithub` in the demo. The same list is the `known` set a merge must be in.
  `createServer({ github })` lets tests replace `createGithub()`.
- **GET /api/github/repos** (`?fresh=1` for Look again) needs an authenticated `controlSession`.
  In the demo returns sample entries (`8west/billing-api`, `8west/web-app`); otherwise calls
  `github.repos({ fresh })` (`gh repo list`) and returns `{ ok: true, at, repos, error }`.
- **GET /api/models** needs the key or device cookie. It answers `{ edit, here, demo, codex, claude }`:
  `edit` is `settings.models.edit`, `here` whether the request is an authenticated `controlSession`,
  `codex` is `readCodexModels` for `roots.codex` and `claude` is `readClaudeModels`
  for `roots.claude`, each with the models of that tool's sessions on the map (reviewers left out),
  or `demoModels()` and `demoClaudeModels()` in the demo. It only reads.
- **GET /api/usage** needs the key or device cookie, and any signed-in device may read it (it only reads,
  like the snapshot). It answers `{ demo, at, tools }`, the shape `createUsage().read()` gives (see
  Usage), with `?fresh=1` to skip the 30-second reuse. In the demo it answers `demoUsage(now)`:
  made-up numbers, limits for Codex (`from: 'files'`) and none for Claude Code, Grok, Grok Bot and
  Antigravity CLI (which also have `counted: false`); it reads no folder. `createServer({ usage })`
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

- Hash routes: `#/` map (default), `#/list`, `#/projects` and `#/projects/<id>`, `#/activity`,
  `#/tasks` (only with a mailbox), `#/pulls` (shown in the menu only when there is a project, or a
  session on the map is in a GitHub repository), `#/settings`, and `#/settings/<group>` for one group of settings
  (`orchestrator`, `basics`, `team`, `models`, `sources`, `alerts` or `devices`).
- **Pop-out windows:** **Pop out** in the Map toolbar and the List header, and the pop-out button in
  a side panel's header, open that view or that panel in a window of its own (`window.open`, named
  `pleni-map`, `pleni-list` or `pleni-session-<key letters>`, so popping out the same one again
  brings that window forward; a blocked window says so in the notice at the bottom). The window is
  this same page with `#/map?popout`, `#/list?popout` or `#/session/<encoded key>?popout`
  (`popoutFromHash`, read once at start into `S.popout`). It polls Pleni by itself, so it stays
  live. It hides the app bar, the Needs you blocks and the Pop out buttons, but keeps the notices
  (such as "Cannot reach Pleni"), the sign-in box and the Usage button. It ignores address changes,
  and leaves alerts to the main window (no `checkAlerts`). A link to another page of Pleni (`#/...`)
  opens in the window that opened the pop-out, or in a new tab when that window is gone. A
  session's window shows that panel as the whole page, not as a dialog: Esc does not close it, its
  close button ("Close this window") closes the window, and the window's title is the session's
  name. Hiding that session closes its window. When the browser will not close the window (a pasted
  or restored pop-out address opens a plain tab), the tab turns into Pleni's normal page at
  `#/map`.
- **Usage popup:** a **Usage** button (`data-usage`, before Pop out) in the Map toolbar and the List
  header. A pop-out window keeps it (only `[data-popout]` buttons are hidden there). It opens
  `<dialog id="usage" aria-labelledby="usage-title">` with `showModal()`, so Esc closes it natively,
  keyboard focus stays inside, and the close button (`data-usage-close`), a click on the dim area (only
  when the press began there too, so a text selection that ends there does not close it), a
  change of address, and the Settings link close it. On close, focus goes back to the button that
  opened it (not when the person left for Settings). It shows "Reading your usage…" until
  `GET /api/usage` answers, and a plain error when that fails or the answer is not a JSON object (with
  the last good numbers kept, and a note, when it fails later). It asks when it opens and every 60
  seconds while it is open (not while the page is hidden), and stops when it closes; an answer that
  arrives after it closed is ignored. A new answer goes through `setHtml`, so nothing is repainted
  when the words did not change, and the scroll place and a focused link are kept. Times in it are
  clock times, never "5 min ago", so a quiet minute changes nothing. One card for each tool whose
  `on` is true (a plain line when all four are off), with the tool's mark and name (and a Codex plan
  name when it has one):
  - **Plan limits.** One bar for each window: `role="meter"` (0 to 100, `aria-label` and
    `aria-valuetext`) with the words in front, such as "5-hour limit: 63% used, resets at 4:30 PM"
    or "Weekly limit: 22% used, resets Mon 9:00 AM" (a name from `window.name`, else 300 minutes is
    the 5-hour limit and 10080 the weekly one, else "N-hour limit"; "resets at" a clock time for
    later today, a weekday and time within 6 days, a date after that). The bar turns amber from 80%
    and red from 95%, with the number always in words too. Under the bars: "As of 3:04 PM, from
    Codex's own files". A window whose `resetsAt` is past shows no bar, only "Reset at 4:30 PM. The
    new number comes with the next reply."
  - **No limits.** Codex: "Codex saves its limits after each reply. None in the last 7 days." and a
    link to `https://chatgpt.com/codex/settings/usage`. Claude Code and Grok: "<Tool> does not save
    plan limits on this computer. In <Tool>, type /usage." (`https://claude.ai/settings/usage` link
    shown for Claude Code). A tool with `counted: false` (Grok Bot, Antigravity CLI): "The <Tool>
    files that Pleni reads hold no token counts or limits, so Pleni cannot show them here." (adding
    "In <Tool>, type /usage to see how much of each model's limit is left." for tools with a `/usage`
    command in `USAGE_COMMANDS`), and no tokens part (its `error` still shows). Pleni says only what
    it found: Antigravity CLI's own `/usage` checks its quotas in files that Pleni never opens and on
    its server.
  - **Tokens.** "Today: 1.2 million tokens" and "Last 7 days: 8.4 million tokens" (`total`; "at
    least" in front when `atLeast`, with a note that Pleni stopped reading early), each with a line
    "Sent 900k, written back 250k, saved to memory 40k, read again from memory 40 million (not
    counted)" (`input`, `output`, `cacheWrite`, `cacheRead`). Numbers are in plain words: whole
    numbers under 1000, then `k`, `million` and `billion`. A tool with an `error` shows that
    sentence in place of its tokens.
  - A footer: "Pleni counts tokens from the session files on this computer. It never asks the AI
    companies. Each tool counts tokens its own way, so compare a tool with itself."
- **Full screen:** the **Full screen** button in the Map toolbar (`data-map-full`), the one with the
  map's own buttons (`data-zoom="full"`, `aria-pressed`, shown only in full screen), `F`, or browser
  full screen (`F11` / `(display-mode: fullscreen)`) while viewing the map adds `body.map-full`. The
  map then fills the entire monitor screen (`100vw × 100dvh`), pop-out windows too, with no margins or
  headers, and the updates panel stays beside it when it is open. The Map toolbar waits above the top
  edge: it shows for a moment on the way in, and comes down when the mouse goes near that edge or a
  control in it has the focus (`body.bar-on`). A small note at the bottom right (`#map-full-hint`) says
  "Press Esc to exit full screen", or "Press Esc or F11 to exit full screen" when entered with F11
  alone. Pleni asks the browser for full screen (`document.documentElement.requestFullscreen`, so a
  tile's side panel still shows). Where the browser has none (`document.fullscreenEnabled` false, as on
  an iPhone), the map fills the window instead; the button is then named "Fill the window". The button,
  `F`, `F11` or Esc leaves it. When the map only fills the window, Esc closes an open side panel or
  dialog first, and Esc while carrying a tile only puts the tile back. In the browser's own full screen,
  the browser takes Esc: it leaves full screen (`fullscreenchange`), and an open side panel stays open
  until the next Esc. Changing the view leaves full screen too, the browser's included. The map refits
  on its own when the person has not moved it.
- **Map:** the map fills the window under one row of controls (`.map-bar`): how many sessions show
  ("9 of 200 sessions"; a pop-out, which has no app bar, adds how many are working and need you),
  **Working / Everyone**, **Filter the map**, **N unplaced** (only when there are some), **Updates**, a
  **View** menu (**Layout**, **Tile size**, **Group by AI tool**, **Reset the map**, **Keyboard
  shortcuts**, and **Show the setup guide** once it is hidden), **Usage**, **Full screen** and **Pop
  out**.
  - **Where tiles go (`public/map-layout.js`):** a pure module, tested on its own, that gets the top
    tiles, a function for the children of a tile, a tile size and the size of the free space. It has two
    layouts, and the person picks one (**Tree / Columns**, `data-map-layout="tree" | "columns"`, kept in
    `localStorage` as `pleni.mapLayout`, default `tree`). Pleni never changes the layout by itself. When
    nobody has picked one yet, the tree is drawn below half size (`OFFER_ZOOM`), and columns would show
    the map at least 1.25 times as large (`OFFER_WORTH`), the row at the bottom of the map offers **Show
    it larger, as columns** (`#map-offer`), with a cross that keeps the tree. Either answer is a pick.
    - **Tree** (`bestTree`) runs left to right, one column for each level. When it does not fit at full
      size, a group of five or more childless helpers (`GROUP_MIN`) goes in several columns inside one
      frame. A **+N quiet** button stands beside its tile, in the gap before the next level.
    - **Columns** (`bestColumns`) are an outline, with each tile under the one it reports to, in as many
      columns side by side as show the map largest. A **+N quiet** button has a short row under the
      helpers that show.
  - A tile keeps its element from one drawing to the next and slides to a new place, so focus and the
    mouse stay on it. Tiles are always in map order in the page, a parent before everyone under it,
    which is also the order of the Tab key.
  - **Two tile sizes** (**Detailed / Compact**, `data-map-density="detailed" | "compact"`, persisted in
    `localStorage` as `pleni-density` and synced with `settings.mapDensity`): `FL_DETAILED` is
    300 × 114, `FL_COMPACT` 252 × 54, and a tile that holds no session (a project, a tool, you) is
    lower. The map always uses the size that was picked, however small the window is.
  - **Reset the map** (`data-map-reset`) brings the regular map back: the whole tree with detailed
    tiles, no picked layout, Group by AI tool off, and no filter, focused chain or unfolded quiet
    helpers. Working / Everyone stays as it was.
  - **On a very big screen** a small team is drawn larger, since people sit further back from it: up to
    1.3 times (`FIT_MAX`) on most screens, growing with the free space to 1.8 times (`fitMax`,
    `FIT_BIG`). From 2200 × 1100 pixels, the preview, and in full screen the updates and the side panel
    too, have larger letters.
  - **Readable at every zoom:** a map that is zoomed out keeps the names on its tiles at 12 pixels or
    more on the screen (`--grow`, set by `applyView`), for as long as that fits the tile: down to about
    0.33 for the lowest tiles. Below 0.7 (`FAR_ZOOM`) a tile shows only its name, its status and its
    helper count, below 0.42 (`TINY_ZOOM`) not even the status word, and below 0.25 (`LINE_ZOOM`) a name
    has one line. No line of a name is ever cut in half. On a
    map drawn below 0.85, or with compact tiles, resting the mouse or the focus on a tile shows a
    preview beside it with all that a detailed tile says. It opens on the right when there is room, over
    the updates if need be, since who started the tile is on its left. Only a mouse that moves, or the Tab key,
    brings it: a tile that slides under a still mouse does not. Esc hides it. It is a picture only: it
    takes no clicks, and screen readers skip it, since the tile's own name says the same. The counts on
    a small tile give way from the left: first how many are working, so an error or a session that
    needs you stays in sight.
  - **On a phone** (720 pixels wide or less), the map is one column of tiles at full size, each stepped
    in under the one it reports to, that scrolls with the page. The View menu has no **Layout** there.
    "Needs you" stands above the tiles and the newest hand-offs below them. On any touch screen
    (`pointer: coarse`), everything to press in a side panel is at least 24 pixels wide and high. So is
    everything on the map, except the tiles of a map that is zoomed far out.
  - **Colors:** each AI lab has its own (`--pl-claude` orange, `--pl-codex` emerald, `--pl-antigravity`
    blue, `--pl-grok` magenta, `--pl-grokbot` cyan), on the edge of its tool tile, its relay tile, its
    sessions and their helpers (`pf-<lab>` / `mk-<lab>`).
  - **Moving around:** drag, or the mouse wheel when the map is bigger than its space, moves the map
    (Shift + wheel goes sideways). A wheel turn that has nothing left to move scrolls the page. Ctrl +
    wheel, a pinch, the `+`/`−`/fit buttons, a double-click on empty space (fit), and the keyboard when
    the map has focus (`+`, `-`, `0`, arrow keys) zoom and fit. The view refits when the content no
    longer fits, or could show at least 1.25 times as large, and the person has not moved it. When
    tiles are out of sight, a button (`#map-off`) says how many, and how many of them need you, and fits
    the whole map again.
  - **Working / Everyone** (`S.mapMode`, default `'working'`, remembered in `localStorage` as
    `pleni.mapMode`): Working leaves out sessions that have been quiet for more than 5 minutes, but
    always keeps the person and the AI tool tiles, and the bosses of every tile that shows. A tile with
    helpers left out gets a **+N quiet** button (**Hide N quiet** once they show), so one parent's quiet
    helpers can be seen without leaving Working mode.
  - **Group by AI tool** (`data-tool-tiles`, `aria-pressed` from `snapshot.toolTiles`): gets the saved
    settings, flips `toolTiles`, and saves them all, the same as the **AI tool tiles** box under
    Settings → Basics. Any signed-in device may change it, since it only changes the map. While it is
    on, Working mode also keeps the relay, and the map shows the tool tiles (not the first-run page)
    even with no sessions. A tool tile's side panel lists what hangs under it, with **See token use**
    (`data-usage`) and a link to Settings → Sources. For a tool whose tokens Pleni does not count
    (`USAGE_UNCOUNTED`: Grok Bot, Antigravity CLI), it has no See token use button but "Pleni cannot
    count the tokens of <Tool>." (adding "In <Tool>, type /usage to see how much of each model's limit
    is left." when `USAGE_COMMANDS` lists a command).
  - **Lines:** rounded lines with square corners join a tile to the one it reports to. A line glows
    while its edge is `active`; three small packets travel down (planner/parent → child, teal) or up
    (child → parent, purple). Resting the mouse or the focus on a tile, or opening its side panel,
    lights the lines from it up to you, and the tiles on the way.
  - **Hand-off details (`#handoff-pop`):** clicking a line opens a popover with the clickable pair, the
    latest work handed down, the latest report coming up, and the newest messages between the two.
  - **Filter the map (`#map-search`, `/`):** filters live by title, rank, tool, project, repo, branch,
    model, status, starter, or last text. Matching tiles stay bright (and matching quiet tiles pop into
    view by themselves) while the others dim.
  - **Focus this chain (`data-focus-node`):** a button in the header of a tile's side panel shows only
    that tile, its bosses and its helpers, with a bar at the top that says so and **Show full map**.
  - **Unplaced workers (`#map-unplaced-btn` / `#unplaced-tray`):** gathers workers whose starter is
    unknown or off-chain (not manually placed) with one-click **Move under <lead>** buttons, using the
    same placement and Undo as a dragged tile.
  - **Moving a tile:** dragging a session or relay tile more than 6 px onto another tile (a configured
    `project:<name>` tile or `you` too) posts `/api/placement`; valid bosses light up, Esc or a drop
    elsewhere cancels, and a short notice offers Undo. **Reports to** in the side panel's Manage tab
    does the same from the keyboard, with **Automatic** to undo.
- **Updates (`#map-stream`, `data-stream-toggle`, key `U`, remembered in `pleni.mapStream`):** the panel
  beside the map, open by default on a window 1180 pixels wide or wider (`LIVE_WIDE`). It lists who
  **Needs you**, with a × for the notices that can be dismissed, then the setup steps while the guide
  wants to show, then the newest **Hand-offs** (40; 8 on a phone), each with who passed work to whom,
  the text, and how long ago, and a link to Activity for older ones. A session's side panel takes its
  place while one is open.
- **Setup guide:** three steps (add a project folder, start the relay, give out a task), each with a
  tick once it is done, in Tasks, in Settings → Orchestrator, and small in the updates panel. It shows
  by itself until there is a project and a first task. **Hide this guide** and **Show the setup guide**
  are remembered in `localStorage` as `pleni.guide.dismissed` (`'1'` hidden, `'show'` asked for).
- **Without the relay (`snapshot.actions.relay === false`, a copy from npm):** no setup guide, no
  Orchestrator models, and no Tasks page or Dispatch unless the person chose a mailbox folder of
  their own. Subscription Relay says that the relay comes with a clone, with a link to the README, and
  keeps **Check AI tool CLIs**.
- **First run:** with no sessions to show, the Map and the List say what to do first (start a session
  in a tool, as usual), with **Where Pleni looks** in a fold (each tool's folder, and whether it is
  there) and a tip about the demo.
- **Find (`#find`, the Find button in the app bar, `Ctrl+K` or `⌘K`):** a box over any page that jumps
  to a session, a page, a group of settings or an action. Before anything is typed, it lists who needs
  you, who is working, the pages and the actions. After that, one list with the best match first
  (`public/find.js`: every typed word must be in the title, or in the tool, model, project, branch,
  starter or status; a word at the start of the title counts most). Up, Down and Enter choose; it is a
  `combobox` with a `listbox`. A session opens its side panel on the map, quiet ones too.
- **Keys:** `Ctrl+K` / `⌘K` Find; `N` the next one that needs you, starting over at the end; `U` the
  updates; `F` full screen; `/` the filter of the open page (Map, List, Activity, or Find a setting);
  `?` the list of keys (`#keys-dialog`), which can turn the single-key ones off (`localStorage`
  `pleni.keys` = `'off'`, WCAG 2.1.4). The single-key ones do nothing while the person types in a
  field.
- **Watch-only mode (`settings.watchOnly`):** hides the Tasks page, the setup guide, Dispatch, the Chat
  tab, Open in PowerShell, New agent, Answer questions, and the Merge buttons, while keeping the Map,
  List, Projects, Activity, Pull requests (read-only), Usage, Reports to, dragging, and Settings.
- **Pull requests:** shows every GitHub repository from non-reviewer sessions on the map
  (`node.github`), configured Pleni projects (`snapshot.projects[].repos`, including repos detected
  from project folders), and live GitHub results, with **Project**, **Repository**, and **Show**
  filters (`Everything`, `With open pull requests`, `With sessions on a branch`, `Merged and closed
  too`), and a line that counts the repositories, the open pull requests and the sessions on a branch.
  One box for each repository holds a row for each open pull request (its state and checks in words,
  failing checks named, the sessions working on it), then a row for each branch that has sessions but
  no open pull request, then **Merged and closed lately** in a fold. A **GitHub** menu in each box has
  **Open repository**, **Branches**, **Actions & checks** and **New pull request**; a row has **View on
  GitHub**, or **New pull request** and **Find its pull request**. All of them open GitHub in a new tab
  with `rel="noopener noreferrer"`. With live GitHub status on, the page asks `GET /api/github` when the
  view shows and then once a minute while visible (**Refresh** asks with `?fresh=1`); when off,
  signed-in control sessions see **Turn on live status** to set `github.live` directly. When `merge` is
  true, ready open pull requests offer **Merge** (`POST /api/github/merge` with confirmation). A
  session's Details tab retains a GitHub row with direct repository and branch links.
- **Tile:** one button. Its left edge has the lab's color, the platform mark (Claude Code, Codex, Grok,
  Grok Bot or Antigravity CLI; Grok and Antigravity CLI are plain letters, G and A, and Grok Bot is a
  plain bot head, not their makers' logos) and, on a parent, how many helpers it started. Then come the
  title and how long ago it was last active; the status dot and words ("Needs you", "Working",
  "Finished", "Idle", "Done", "Error"), a live runtime on working sub-agents (turning amber past
  `alerts.stoppedMinutes`), the model, a **Same folder** warning when `conflicts` is non-empty, and
  `N/M runs` when sibling workers ran multiple rounds on the same branch/slice under one lead; what it
  is doing or said last; and a last line with the repository or project folder it works in, its branch,
  and **Started by …** (from `spawnedBy`/`spawnedByTitle`, highlighted when the tile sits outside its
  spawner's chain or when a headless worker's starter is unknown). A compact tile keeps the title, the
  time, the status, and as much of the folder and "From …" as fits: a helper in its starter's own
  folder shows only who started it when both do not fit whole, and a folder that would be cut to a
  letter or two is left out. The tile's `aria-label` always says all of it. A tile that needs you
  stands a little out of its column, so it is seen without color too. Clicking a tile opens its side
  panel.
- **List:** a table of sessions under a heading for each project, or folder when a session belongs to
  no project (a worker with no folder of its own goes with the session it reports to), each with its
  counts; also the accessible alternative to the map. Rows are in map order, indented under the session
  they report to when that one shows in the same group. A row has the name, rank, starter (when that is
  not the row above it), folder and branch; the status; what it is doing or said last; the model and
  effort; and how long ago. Buttons filter by status, and **Filter the list** (`/`) by the same words as
  the map's. A click anywhere on a row opens the side panel. On a phone each row is a card.
- **Projects:** `#/projects` lists the projects of `snapshot.projects`, one card each: the name
  (a link to `#/projects/<id>`), what its sessions are doing in the List's words (working, need you,
  idle, errors) and when the newest was last active, up to four that need you or are working, as buttons that
  open the side panel, and each repository as a link to `https://github.com/<repo>` (new tab,
  `rel="noopener noreferrer"`); a project with no sessions says "No sessions in this folder right now."
  ("in these folders" when it has more than one). With no projects, it says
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
  a folder inside one.") with **Browse…** (`<dialog id="folder-dialog">` powered by `GET
  /api/folders` with Up, Home, Drives, subfolder list, and fallback to Home if missing) and, on a
  local Windows browser, **Explorer…** (`POST /api/folders/pick` native Windows dialog), plus Short
  name (optional, up to 40); and **GitHub repositories** (optional), one row each: Repository <n>
  (`owner/name`, and a pasted `https://github.com/owner/name` address is cut down to that) with
  **Pick repo…** (searchable popover filled from `GET /api/github/repos`, showing `Public`/`Private`
  badges and descriptions) and Short name. **Add a folder** and **Add a repository** add a row (up
  to 20 of each, then a note says so) and move focus to it; **Remove** takes a row out (a project
  keeps at least one folder row). A row left empty is not saved. A wrong field gets a plain message
  under it (`aria-invalid`, `aria-describedby`), and so does a folder or repository that is in the
  list twice. Saving reads `GET /api/settings` (the snapshot never has folders), changes only
  `projectList` (a new entry gets 12 random lower-case letters and digits as its id), refuses in
  plain words when all projects together would pass 100 folders or 100 repositories, and posts the
  whole settings object like the Settings page does, then asks for a new snapshot. It says "Saved.",
  or "Not saved. <reason>", and names anything Pleni changed in what was sent (folders or
  repositories it left out, a name it clipped). The form's text lives in page state, not in the
  markup that the 4-second poll repaints, so a poll never resets what the person is typing; adding
  or removing a row draws the form again from that state. **Delete** asks first, in place ("Delete
  this project? Pleni only forgets it. No files or sessions change.", **Delete**, **Keep it**). New,
  Edit and Delete are offered on any signed-in `controlSession` (not in the demo). The Settings
  page's **Restore defaults** keeps the project list.
- **Activity:** the hand-offs between sessions, newest first, under a heading for each day: who passed
  work to whom, the text, and the time. Filters: **Everything**, **Work handed out**, **Reports back**
  and **Errors**, and a box (`/`) that filters by name or words. A name opens that session's side panel.
- **Tasks:** mailbox tasks grouped by mailbox (`HQ` first, then each listed child mailbox — fixed
  lab mailboxes and any project mailboxes — with open tasks shown, closed ones folded, and any
  mailbox read error shown). Task rows with an agent worktree show a worktree link (opens the
  inspector to `W1-report.md`) and a **Copy path** button. Clicking a task opens the **Task Inspector**
  (`<dialog id="task-dialog">`, `GET /api/tasks`): shows task id badge, mailbox badge, state pill,
  worker run badges, optional `Folder`, `Worktree` (with **Copy path**), and `Branch`, quick state
  actions (**Mark Done**, **Cancel task**, **Reopen** via `POST /api/tasks/state`), **Edit task** inline
  form (`POST /api/tasks/update`), **Delete task** with two-step confirm (`POST /api/tasks/delete`),
  and tabbed files (`status.md`, `questions.md`, `handoff.md`, `assignment.md`, `W1-report.md`, and
  `W1.log` with `W1.log.err` fallback). When signed in and not in demo, the Tasks header
  shows **Dispatch task** (`<dialog id="dispatch-dialog">`), asking `GET /api/dispatch`, `GET
  /api/models` and `GET /api/settings` for mailboxes (`hq` / `codex` / `claude` / `antigravity` /
  `grok`), AI tool (`codex`, `claude`, `antigravity`, `grok`), Worker type / Model & Effort,
  Priority (`1..5`), Repo folder (project folder list or custom path), Title, and Instructions,
  posting to `/api/dispatch`.
- **Pull requests (session Details):** every branch (`subtitle`) links to pull requests; see **Pull requests** above for the full view.
- **Side panel (`#drawer`):** clicking a tile, a row or a name opens it, with live recent events from
  `/api/session`. On a window 1180 pixels wide or wider (`DOCK_MIN`) it stands beside the page, in the
  place of the updates on the map, and nothing behind it is blocked (`role="region"`): another tile can
  be clicked, and the map makes room and lights the tile's chain. On a smaller window it covers the page
  like a dialog, with focus trapped inside. Esc closes it, and focus goes back to what opened it. Its
  header has the name, rank, tool, model and status, **Focus this chain**, **Pop out**, a clickable
  chain-of-command breadcrumb (`#drawer-crumb`), and a banner with links when `conflicts` is non-empty.
  Its tabs:
  - **Now:** what waits for an answer, what it is doing or said last, the helpers it started (a count
    by status, then a list), and the recent steps.
  - **Chat** (only where Send works, see below), **Hand-offs** (the messages between it and the
    sessions around it) and **Details** (a table, with a **Started by** row that jumps to the session
    that started it when it is on the map).
  - **Manage:** **Reports to**, **Tell me if this stops working** (sessions and the relay, posting
    `/api/watch`), **Answer its questions in Pleni**, **Open in PowerShell**, **New agent here…** and
    **Hide from the map**. The tab is left out when it would hold nothing, as it can in Watch only.

  Control buttons are shown only when signed in. On Windows (when not in demo), a Claude Code session, a
  Codex thread or a Codex helper has **Open in PowerShell** (`/api/open`), a Claude Code helper has
  **Open its session in PowerShell**, a main Claude Code session or non-reviewer Codex thread has **New
  agent here…** (Tool, Name, **Start in PowerShell** posting `/api/new`), and the side panel of a main
  Claude Code session or Codex thread has the **Chat** tab: the messages to the session and its answers
  from the recent events (`user`, `assistant` and `error` events with text, the newest 60, newest at the
  bottom, kept scrolled to the bottom while the person is there), a **Message** box (at most 8,000
  characters; the count shows from 7,000) and **Send** (Ctrl+Enter does the same). The tab is built once
  and only its parts change, so a repaint never touches what the person types; a message not sent yet is
  kept while the page is open, also when the panel closes. While Chat shows, the page asks `GET
  /api/send` every 4 seconds, and the line under the box says why a message cannot go out now
  (`aria-disabled="true"`). Send posts `/api/send` with a new one-time `id` per message and updates
  status ("Sent. Pleni is waiting for the answer…", then "Answered" or error). When
  `snapshot.actions.answers` is true, a main Claude Code session has **Answer its questions in Pleni**
  posting `/api/answering`. Each held question of the session (`snapshot.asks` whose `on` is its key;
  `you`'s side panel holds unmapped ones) renders at the top of the Now tab with **Send answer**,
  **Approve the plan** / **Keep planning**, or **Allow once** / **Deny**, plus **Answer in the session
  instead** (`release`), and Open in PowerShell stands with it for that time.
- **Settings:** saved with `POST /api/settings` (except **Orchestrator** save/relay controls and
  **Models** save buttons). Under the Settings title, the page says which version runs ("This is
  Pleni 0.3.0 (commit …)."). The form has seven groups as tabs (`role="tablist"`):
  1. **Orchestrator** (`#/settings/orchestrator`):
     - **OpenAI Planner & Coordinator:** `orchestrator.plannerModel`, `orchestrator.plannerEffort`,
       `orchestrator.coordinatorModel`, `orchestrator.coordinatorEffort` (`gpt-5.4`, `gpt-5.4-mini`,
       `o3`, plus discovered Codex models) with **Save orchestrator** (`POST /api/relay`).
     - **Subscription Relay:** live status polled every 2.2 s (`GET /api/relay`) for `HQ`, `OpenAI
       Codex`, `Claude Code`, `Antigravity Gemini` and `Grok Build` with pending counts,
       HQ coordinator/planner readiness pills, `Running`/`Stopped`/`Halted` pills, halt reasons,
       **Start relay**, **Stop relay**, **Clear halt**, **Enroll HQ workflow**, and **Check AI
       tool CLIs** buttons (`POST /api/relay`), plus the local subscription CLI status and
       sign-in/update command list.
     - **Answer questions:** what `GET /api/hooks` says, with **Connect Pleni to Claude Code**,
       **Connect again** or **Disconnect** posting `/api/hooks` (updates `actions.answers`), Claude
       Code's settings path, hook JSON preview in a fold, and **Hold a question for**
       (`answers.waitMinutes`).
  2. **Basics** (`#/settings/basics`): **You and the map** (`displayName`, `Theme`, `titles`,
     `groupBy`, `toolTiles`, `watchOnly`) and **What the page shows** (`content`,
     `window.recentHours`, and under **More choices** `window.activeMinutes`, `window.staleMinutes`,
     `showReviewers`).
  3. **Team** (`#/settings/team`): **Names and roles** (search and edit `people` / unhide),
     **Projects** (`projects` label/hide), and **Ranks by model** (`modelTiers`).
  4. **Models** (`#/settings/models`): **Change models** (`models.edit`), **Codex**, and
     **Claude Code** (`GET/POST /api/models`, **Save to Codex** / **Save to Claude Code**, **Add a
     worker type**).
  5. **Sources** (`#/settings/sources`): **Where Pleni looks** (`claude`, `claudeDesktop`, `codex`,
     `grok`, `grokbot`, `antigravity`) and **GitHub** (`github.live`, `github.merge`, `github.mergeMethod`).
  6. **Alerts** (`#/settings/alerts`): **Needs you** (`alerts.stoppedMinutes` and browser **Pop-ups**).
  7. **Devices** (`#/settings/devices`): Password, On this Wi-Fi (QR code + addresses), Signed-in
     devices, Through Tailscale / This device, Allowed through Tailscale (including `port`), and
     Settings file path. Polls `GET /api/devices` every 5 s while open (`key` is `null` over Wi-Fi).
  **Find a setting** (`/`) filters sections live across all tabs; validation marks bad fields with
  `aria-invalid` and tab red dots before saving. The tabs and the find box stay in sight while the page
  scrolls, and a row with **Save settings** and **Undo changes** floats at the bottom once something
  changed.
- **Version:** the app bar shows the version beside the name (hidden at phone width, like the name;
  its tooltip adds the commit). The page keeps the first `X-Pleni-Version` and `X-Pleni-Build` it
  gets; when a later snapshot answer carries others, Pleni was updated and started again, and a
  notice says "Pleni was updated. It now runs version …. Reload this page to use it."
- **Chosen or default:** where a tile, a List row or the side panel shows a sub-agent's model and
  effort, a part its sergeant did not choose (`chosen.model` or `chosen.effort` false) ends with
  "(default)", and both with "(defaults)": "Sonnet 5.5, max effort (defaults)". The Details tab
  has Worker type (`workerType`) and Who chose them ("The session that started it", "Nobody: both
  are defaults", or which one it chose), and under the table, where defaults come from: the worker
  type's model, else the worker model in Settings > Models, else the model of the session that
  started it; the worker type's effort, else that session's. Nothing is marked when `chosen` is null.
- **Hide from the map:** the Manage tab of a Claude Code, Codex, Grok, Grok Bot or Antigravity CLI
  session or helper has **Hide from the map**, which posts `/api/hide`. The side panel closes, since the
  tile is gone, and the notice at the bottom of the page offers Undo, which puts back the role it had.
  Settings' own copy gets the role too. The line under the List's title adds "N more are hidden
  (Settings, then Team)."
- **Signing in:** a `401` from the API shows the sign-in box (`#signin`, "Sign in to Pleni")
  instead of "Cannot reach Pleni", and the page keeps polling; the status line says "Sign in
  needed". Until the first answer, the box stands alone in the middle of the page: the page links, Find
  and the views are hidden (`body.signed-out`), since they have nothing to show. The box is a form with a hidden `username` field ("Pleni") and a `current-password`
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
- **When Pleni cannot be reached,** a notice says so, and why, and the page keeps trying. The map dims to
  half and stops pulsing (`body.stale`), so an old picture is not taken for a live one. In full screen
  the notice shows at the bottom.
- Polling: `/api/snapshot` every 2.5 s with `If-None-Match`, paused while the tab is hidden. With
  pop-ups on, a hidden tab still asks every 15 s (browsers may slow that to once a minute).
- Reduced motion: no packets, no dash animation, solid glowing lines instead, and tiles that go to a new
  place without sliding.
- No inline scripts. Every text value is inserted with `textContent` or escaped.

## Demo (`src/demo.js`)

```js
export function createDemoSource({ now = Date.now })
// -> { poll(): { claude, codex, grok, grokbot, antigravity, mailbox }, detail(key, since) }
```

A deterministic, time-driven cast: a person, two projects, a Codex planner (the HQ orchestrator,
"Orchestrator") with two sub-agents (`Schema review`, `Release notes draft`) plus an automatic
reviewer (`Automatic review`), a Claude coordinator (`Billing API refactor`) with three sub-agents
(`Refund endpoint tests` working, `Invoice PDF layout` ready, `Ledger migration check` done), and
an HQ mailbox (`/home/ada/hq`) with two project mailboxes: `Billing service` (`billing`, run by
that coordinator, with tasks and a note in `NEEDS-ADA.md`) and `Field app` (`field-app`, run by
`Field app coordinator`, whose task has two worker runs, W2 a Claude Code session of its own), each
with its relay, with hand-offs that light up every few seconds. HQ's relay wakes the orchestrator
for new items, and HQ has one finished task of its own. The project mailboxes link to the two
made-up projects by name. A Grok session (`Sales tax research`) works in Billing service, a Grok Bot
session (`Release helper bot`, with no local folder or model name) hangs under You, a Claude
session (`Login screen polish`) asks a question, a Codex worktree session (`Offline sync spike`)
shows an error, and an Antigravity CLI session (`Faster checkout page`) speeds up Billing service's
checkout page with a helper (`Slow queries`, a conversation of its own; like Antigravity CLI's own
files, it names no model). It is used by `node bin/pleni.js --demo`, the screenshots and the tests,
so that no real session data is ever needed to show Pleni.

With live GitHub status on, the demo shows made-up pull requests for its two repositories
(`demoGithub(repos, now)`, in the shape `src/github.js` gives, run through `parsePulls`); merging
them is refused. Settings → Models shows made-up Codex settings (`demoModels()`, in the shape
`readCodexModels` gives): sergeants on GPT-6.1 Sol at high effort, workers on GPT-6 Astra, and two
worker types, and made-up Claude Code settings (`demoClaudeModels()`): sergeants on Opus at high
effort, workers on Sonnet, and two worker types; saving them is refused. The Usage popup shows
made-up token counts for the last 7 days across the tools (`claude`, `codex`, `grok`, `grokbot`,
`antigravity`) and made-up plan limits for Codex (`demoUsage(now)`, in the shape
`createUsage().read()` gives, with `null` limits on Claude Code and Grok, and `counted: false` on
Grok Bot and Antigravity CLI). Settings → Orchestrator shows made-up running status for HQ and the 4 fixed lab
mailboxes (`demoRelayStatus(settings)` in `src/server.js`) and refuses relay actions. `demoSettings`
always puts in two made-up projects in place of any saved ones: Billing service (`demobilling01`)
and Field app (`demofieldapp1`), with their made-up repositories, so the demo (and its pictures)
never shows the person's own projects. The Codex worktree session joins Field app by its repository
name, because its folder is not on the disk. The snapshot says `demo: true`, so the Projects page
offers no New, Edit or Delete there, and a settings save in the demo keeps the saved `projectList`
as it is.

Pleni is made by 8 West Ventures, LLC.
