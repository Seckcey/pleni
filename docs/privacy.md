# Privacy in Pleni

Pleni runs on your own computer. It reads files that **Claude Code**, **Codex**, **Grok**, and
**Antigravity CLI** already write, plus session titles from the **Claude desktop app** and your
workspace mailboxes in `./mailboxes/`. This page says what Pleni reads, what it shows, what it
writes, and what it never does.

Made by 8 West Ventures, LLC.

## The short version

- Pleni **reads** session files and mailboxes. In its own settings folder, it **writes** only its
  settings, its keys, its list of notices you dismissed, its short send log, backups of files before
  it edits them, and (if you set a password) its scrambled password (`password`) and signed-in devices.
- When you run Pleni from a repository clone (not `--demo`), Pleni also keeps its own
  `./mailboxes/` folder ready (`hq`, `codex`, `claude`, `antigravity`, and `grok`).
- The opt-in exceptions outside Pleni's own folders are **Models** (which updates model and effort
  lines in Codex's and Claude Code's settings after saving a backup copy first, see
  [below](#models)), **Answer questions** (where **Connect** and **Disconnect** add or remove
  Pleni's two hooks in Claude Code's settings after saving a backup copy first), and **Dispatch task**
  and the **Task Inspector** (which work strictly inside `tasks/<TASK-ID>/` of a mailbox Pleni
  reads).
- Pleni **starts** nothing unless you click a button from a signed-in browser: **Start relay**,
  **Stop relay**, and **Clear halt** in **Settings → Orchestrator** (Windows only, with API billing
  keys stripped from the environment), **Enroll HQ workflow** (Windows only) and **Check AI tool
  CLIs** in the same place, **Open in PowerShell** and **New agent** (Windows only),
  **Send** in a session's **Chat** tab (Windows only), and **Explorer…** on the **Projects** page
  (Windows only, on the computer running Pleni).
- Pleni makes **no network calls** of its own. It has no telemetry (usage tracking), no ads, and no
  cloud account. The only way Pleni itself talks to the internet is through the GitHub CLI (`gh`)
  when you turn on **Live GitHub status** or **Merge**, or when you click **Pick repo…** on the
  **Projects** page (see [below](#live-github-status-and-merge)).
- Pleni listens only on your own computer (`127.0.0.1`), unless you turn on **Wi-Fi access** with a
  password or set up Tailscale yourself, and blocks browsers that are not signed in.
- You can turn session text off (`Only tool names and states`). Then the page shows only names,
  tools, and states.

## What Pleni reads

Pleni reads only the places below, and only the fields it needs. For session transcripts (the logs
of Claude Code, Codex, Grok, and Antigravity CLI sessions and their helpers), Pleni looks only at
files that changed in the last 24 hours (the `recentHours` setting). Small lookup files — the
Claude desktop app's notes files, mailbox task files, Codex's list of session names, and Antigravity
CLI's two cache lists and `history.jsonl` — are read whatever their age, because they say which
session is which and which folder it works in.

For large transcript files, Pleni reads from the end — about the last 4 MB at first — and then
reads only new lines as they are added. It may also scan the start of a file once to find a
session's name, model, or first prompt. For a big Antigravity CLI log, it also scans up to 16 MB
before that tail to find helpers and roles, and may re-read when Antigravity CLI rewrites the file
after squeezing old history into a summary.

| Where | What Pleni reads |
| --- | --- |
| Claude Code folder (usually `~/.claude`) and extra Claude Code folders (by default `~/.claude-api`) | Only session files in `projects/` (`<id>.jsonl`), helper logs in `subagents/`, and workflow journal files next to them. Extra folders such as `~/.claude-api` ("Console (API credits)") are strictly read-only: Pleni never writes there and never reads `.credentials.json`, `settings.json`, `history.jsonl`, or `sessions/*.json` in them |
| Claude desktop app folder (including `%LOCALAPPDATA%\Claude-Data\claude_*` on Windows) | From each `local_*.json` notes file, only: `sessionId`, `spawnedFrom.sessionId` and `lineageDetached` (to connect spawned side-sessions), `cliSessionId`, `title`, `titleSource`, `model`, `effort`, `cwd`, `isArchived`, `lastActivityAt`, and whether `postTurnSummary` marks the turn `blocked` (plus its `needs_action` line when snippets are on) |
| Codex folder (usually `~/.codex`) | Session files in `sessions/` and `archived_sessions/`, session names in `session_index.jsonl`, and `external_agent_session_imports.json` (only `imported_thread_id`, so imported copies of other tools' sessions are skipped) |
| Grok folder (usually `~/.grok`) | In `sessions/<folder>/<session id>/`: `summary.json`, `events.jsonl`, `updates.jsonl`, `subagents/<id>/meta.json` (drops the helper's prompt), and `usage.json` (numbers only, for the Usage window) |
| Antigravity CLI folder (usually `~/.gemini/antigravity-cli`) and Antigravity desktop app folder (usually `~/.gemini/antigravity`) | Only `brain/<conversation>/.system_generated/logs/` (`transcript_full.jsonl`, or `transcript.jsonl`), `cache/conversation_metadata.json` (folder and title), `cache/last_conversations.json`, and `history.jsonl` (folder and first prompt). Both folders follow the same read-only rules. Only when none of those files names a session's folder does Pleni use the folder in that session's tool-call paths instead. Never login tokens, `settings.json`, or `.db` / `-wal` conversation databases. Thinking blocks are only marked, never shown |
| Codex folder, when reading models | From `config.toml`, only `model`, `model_reasoning_effort`, and `default_subagent_model` and `default_subagent_reasoning_effort` under `[agents]`. From `agents/`, each worker type's name, description, model, and effort. From `models_cache.json`, each model's name and supported effort levels |
| Claude Code folder, when reading models | From `settings.json`, only `model`, `modelSettings.<model>.effortLevel`, and from `env` only `CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_MODEL`, `CLAUDE_CODE_EFFORT_LEVEL`, and `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`. From `agents/`, each agent file's name, description, model, and effort. Those environment names are also checked in Pleni's own environment |
| Codex coordinator list, if present | `coordinators/registry.sqlite3` (opened read-only) and `coordinators/superintendent.json`, only to learn which coordinator started which worker |
| Usage window (when opened) | Token counts (numbers and repeat-check keys only so lines never count twice, never text) from recent files (last 7 days) in Claude Code (`projects/`), Codex (`sessions/` and `archived_sessions/`, plus Codex's 5-hour and weekly `rate_limits` numbers), and Grok (`usage.json`). Antigravity CLI files hold no token counts, so Pleni only checks that its folder exists |
| Workspace `./mailboxes/` or configured mailbox folder | `QUEUE.md`, `CODEX-QUEUE.md`, `STATUS.md`, `NEEDS-<NAME>.md` notes for you, each task in `tasks/<TASK-ID>/` (`assignment.md`, `answers.md`, `review.md`, `status.md`, `questions.md`, `handoff.md`, plus `workers/W<n>.run.json` and `W<n>-report.md`), and small files in `.relay/` (`coordinator.json`, `codex.json`, `state.json`, `relay.lock`, `alerts.md`, and `PAUSE`/`STOP` presence). From `bin/relay-settings.json`, only `role` and `projects` |
| Project mailboxes listed by an HQ | The same mailbox files in each project mailbox listed in HQ's `bin/relay-settings.json` (at most 20, each a full path that is not HQ itself or inside HQ's folders). Raw mailbox paths are never sent to the page |
| Local folder browser (`GET /api/folders`) | Only subfolder names inside the requested folder (at most 300 entries per listing), or Windows drive letters / `/` when blank. Never reads file contents |
| A session's project folder (local drives only) | Only the small `.git` pointer file (at most 4 KB) in a worktree (including `_worktrees`), `commondir`, and `.git/config` (at most 64 KB) to read the `github.com` `owner/name` of the `origin` (or first) remote. Any login or token in the URL is dropped. Nothing else in your project is read |
| Claude Code folder, for Open in PowerShell or Send | `sessions/<pid>.json` process files (session id, pid, kind, status, entrypoint, and change time), plus a hidden PowerShell `Get-Process` check for start times so leftover PID files are ignored |
| Codex folder, for Open in PowerShell or Send | Tries to read 1 byte of `thread-writer-locks/<thread id>.lock` to check whether another program has the thread open |
| Pleni's own settings folder | `settings.json` (your choices and `projectList`), `key`, `hook-key`, `dismissed.json`, `sent.jsonl`, `password`, `devices.json`, and `backups/` |
| Pleni's own program folder (if a git clone) | Only `.git/HEAD` and the branch ref or `packed-refs` file it names, to show the short commit id |

From the session transcripts it uses, Pleni keeps: when each step happened, the working folder, the
git branch, the model and effort, the permission mode, which tool ran, short notes from the tool's
input (see below), the assistant's text, which session started which helper, and token/context counts
(tokens used, model memory size, and how many times history was squeezed into a summary).

Pleni also reads a few settings from your environment: `PLENI_PORT`, `PLENI_HOME`,
`CLAUDE_CONFIG_DIR`, `PLENI_CLAUDE_ROOTS`, `CODEX_HOME`, `GROK_HOME`, `SystemRoot` (to find Windows PowerShell by full
path), `APPDATA` and `LOCALAPPDATA` (Windows), `XDG_CONFIG_HOME` (Linux), and `PATH` (to find `gh`, `claude`, or
`codex` when Live GitHub status, the repo picker, or Send is used).

The [README](../README.md#where-it-looks) lists the usual folders for each system.

## What Pleni shows

Always:

- Your display name (what you set in Settings, or "You").
- Session names, project folder names, git branches, models, and effort levels.
- With Projects: each project's name, GitHub repositories (`owner/name`), short labels you gave its
  folders and repositories, and which sessions work in its folders. Raw folder paths stay in
  `settings.json` and are not part of `/api/snapshot`.
- Each session's state (`Needs you`, `Working`, `Finished`, `Idle`, `Done`, `Error`), active tool
  name, and last activity time.
- Who started whom, work handed down, reports coming back up, and in HQ, when the relay woke the
  orchestrator.
- In the **Tasks** view and **Task Inspector**: mailbox task ids, states, priorities, worker run
  status and models, and task files (`assignment.md`, `status.md`, `questions.md`, `handoff.md`).
- In the **Usage** window: token totals (today and the last 7 days, with Claude Code's Ultra plan
  and Console API credit folders counted separately, plus USD cost totals from `cost-state` on API
  credit folders) and Codex's 5-hour and weekly plan limits.

Only when `content` is `snippets` (the default):

- A short note about the current tool step (at most 140 characters): built from the step's
  description, the first line of a command, a file name (not its full folder path), a search
  pattern, a helper's task description, a question the agent asks you, or a web host name.
- The last thing the assistant said (at most 280 characters).
- In a session's side panel: up to 200 recent steps, each with at most 2,000 characters of text.
- Mailbox task titles and headings of mailbox entries.
- Under **Needs you**: the newest note for you in `NEEDS-<NAME>.md`, the relay's newest alert, why
  the relay halted (each at most 280 characters), and a `blocked` reason from a Claude desktop
  app turn summary.

When `content` is `none`, none of the text in that second list is shown. Pleni never shows what a
model was "thinking" in either setting; it shows only that the model was thinking.

### Pop-ups

Browser pop-ups are off until you turn them on in **Settings → Alerts**, and then only in that
browser. Each new **Needs you** notice pops up on your screen using the same text the page shows
(so with `content` set to `none`, no session text). The browser creates the pop-up locally; Pleni
uses no push service.

## What Pleni never does

- **No silent writes outside Pleni's own folders.** Pleni never writes, moves, or deletes files in
  Claude Code, Codex, Grok, Antigravity CLI, Claude desktop app, or your code project folders,
  with these opt-in exceptions:
  - **Models** (**Settings → Models**): **Save to Codex**, **Save to Claude Code**, and **Add a
    worker type** edit only model and effort values (or create one new worker type file) after saving
    a backup copy first (see [below](#models)).
  - **Answer questions** (**Settings → Orchestrator**): **Connect** adds Pleni's two hooks to
    Claude Code's `settings.json` after saving a backup copy first, and **Disconnect** takes only
    those hooks out.
  - **Dispatch task** and the **Task Inspector**: work strictly inside `tasks/<TASK-ID>/` of a
    mailbox Pleni reads (`hq` or a project mailbox). **Dispatch task** creates `assignment.md`,
    **Edit task** rewrites `assignment.md`, **Mark Done** / **Cancel task** / **Reopen** update only
    the `**Current state:**` line and append a timestamp entry in `status.md`, and **Delete task**
    removes that one `tasks/<TASK-ID>/` folder after you confirm. Raw mailbox paths are never sent
    to the page.
- **Pleni's own folders.** In its settings folder, Pleni writes `settings.json`, `key`, `hook-key`,
  `dismissed.json`, `backups/`, `sent.jsonl`, `password`, and `devices.json`. When running from a
  clone (not `--demo`), `src/workspace.js` keeps `./mailboxes/` (`hq`, `codex`, `claude`,
  `antigravity`, and `grok`) ready by copying `relay/` scripts and templates, creating empty
  `CODEX-QUEUE.md` and `STATUS.md` if missing, writing `bin/relay-settings.json` only while that
  mailbox's relay is not running, and updating only `model` and `effort` in existing
  `.relay/coordinator.json` and `.relay/codex.json` when you save **Settings → Orchestrator**. It
  also keeps one copy of the coordinator's orders at `<projectsDir>/_coordinators/hq/AGENTS.md`
  (your projects folder is the one just above Pleni). That is the one file Pleni writes outside its
  own folders when it sets up the workspace, and only if the projects folder exists. Every
  file write goes through a temporary file and rename.
- **Turned-away Tailscale devices.** When Pleni turns away a visit through Tailscale, it keeps that
  device's Tailscale host name and login in memory only (the last 5, never written to a file) so
  **Settings → Devices** can offer **Allow**.
- **Never stops your sessions.** Pleni never stops or kills a Claude Code, Codex, Grok, or
  Antigravity CLI session.
- **Programs Pleni may start (only after a click, never through a shell):**
  - **Subscription Relay** (**Settings → Orchestrator**, Windows only, any signed-in control
    session): **Start relay**, **Stop relay**, and **Clear halt** run Windows PowerShell by full
    path on each mailbox's `bin/bridge-relay.ps1` (`-Start`, `-Stop`, `-StopAll`, or `-ClearHalt`).
    Before starting the relay, Pleni strips API billing keys (`OPENAI_API_KEY`, `OPENAI_BASE_URL`,
    `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `XAI_API_KEY`, `GROK_API_KEY`, `GEMINI_API_KEY`,
    and `GOOGLE_API_KEY`) from the child environment so workers use your own subscriptions and never
    pay-per-use API keys. Stopping Pleni also closes the relay processes it started.
  - **Enroll HQ workflow** (**Settings → Orchestrator**, Windows only, any signed-in control
    session): makes HQ's Codex planner and coordinator threads if they are missing. The
    coordinator's orders live in `<projectsDir>/_coordinators/hq/AGENTS.md`, where `<projectsDir>` is
    your projects folder, the one just above Pleni. The coordinator gets a folder of its own, so it
    reads no other `AGENTS.md`. Pleni runs
    `codex exec` once for each missing thread, in `./mailboxes/hq` for the planner and in
    `_coordinators/hq` for the coordinator, with a fixed one-line prompt (`Reply with READY only`)
    and the model and effort you chose (if Codex turns that model down, Pleni asks again with
    Codex's own default model). Then it runs `bridge-relay.ps1` with `-EnrollCodex` (planner)
    and `-Enroll` (coordinator), then `-ClearHalt`, then starts HQ's relay. API billing keys are
    stripped from the environment, and Codex runs on your own sign-in. It stops HQ's relay first if
    it was running. Codex saves each new thread in its own folder, as it does for any session.
  - **Check AI tool CLIs** (**Settings → Orchestrator**, any signed-in control session): for each of
    `codex`, `claude`, `agy` and `grok`, Pleni looks for the program by its usual places, runs it
    once for its version (`--version`), and once for its sign-in state (`codex login status`,
    `claude auth status`, `agy models` or `grok models`), with API billing keys stripped from the
    environment. It never reads a login file or token. It shows the version, whether you are signed
    in, and the sign-in and update commands to copy. It runs none of those commands itself.
  - **Open in PowerShell** (Windows only, any signed-in control session): opens one PowerShell
    window on the computer running Pleni (`claude --resume` or `codex resume`) for you to type into,
    and refuses if the session is already open in another window, app, or editor.
  - **New agent** (Windows only, any signed-in control session): opens one PowerShell window in the
    picked session's folder (`claude --name <name>` or `codex`), checks the name to plain letters,
    digits, spaces, and a few simple marks, and sends nothing.
  - **Send messages** (Windows only, any signed-in control session): when you type a message in a
    session's **Chat** tab, Pleni runs `claude -p --resume` or `codex exec resume` once, hidden,
    with your message on the program's standard input (never on a command line). Pleni never sends to
    a session that is working or open in another window or app. It keeps no copy of your message or
    the reply: `sent.jsonl` records only when, to which session, and how the turn ended.
  - **Answer questions** (**Settings → Orchestrator**, off until you choose **Connect**): Claude
    Code's hooks call Pleni strictly on `localhost` (`127.0.0.1`, `POST /api/hook`) with a local
    secret (`hook-key`). Pleni holds a call only for a session you switched on in its side panel or
    a turn Pleni itself sent (and only while `content` is `snippets`). Every other call gets "no
    decision" at once so Claude Code asks in its own window as before. Held questions stay in memory
    only until you answer from any signed-in control session, give them back, or the wait limit
    passes.
  - **Folder pickers** (**Projects** and **Dispatch task**): the built-in folder browser
    (`GET /api/folders`) works from any signed-in control session and returns folder names only.
    **Explorer…** (`POST /api/folders/pick`, Windows only) opens Windows' native
    `FolderBrowserDialog` via hidden PowerShell strictly on the computer running Pleni
    (`isLocalRequest`), passing any starting folder only through the `PLENI_INITIAL_DIR`
    environment variable, never in the command.
- **No telemetry, no remote scripts.** Pleni makes no network calls of its own. The page loads all
  scripts, styles, and icons from Pleni itself (`Content-Security-Policy: default-src 'none'`), sets
  `Cache-Control: no-store`, and never puts stack traces or file contents in error messages.

## Live GitHub status and Merge

Live GitHub status and the **Pick repo…** button on the **Projects** page run the GitHub CLI
(`gh`) on the computer that runs Pleni. `gh` signs in with your own `gh` login; Pleni never sees
your GitHub password or token.

- **Pull requests** (off until you turn on **Live GitHub status** in **Settings → Sources**): asks
  only while the **Pull requests** page is open, about once a minute, and only about repositories
  your sessions work in and those of your projects (at most 30, up to 6 at a time). Sends each
  `owner/name` via `gh pr list` and keeps the newest 30 pull requests in memory for a minute.
- **Merge** (off until you also turn on **Merge button** in **Settings → Sources**): works from any
  signed-in control session after you confirm, only when checks pass and GitHub says the pull
  request is ready. Runs `gh pr merge` with `--match-head-commit` so GitHub refuses if someone
  pushed since you looked. Pleni never deletes branches.
- **Project repository picker (`Pick repo…`)**: runs `gh repo list` (`GET /api/github/repos`) for
  any signed-in control session when you click **Pick repo…** on the **Projects** page, and caches
  the list in memory for a minute.
- Pleni finds `gh` by full path on `PATH` (never in the current folder or a network share), runs it
  with fixed words and checked values without a shell, and runs it in your temporary folder away
  from your projects.

## Models

**Settings → Models** shows which model and effort your Codex and Claude Code agents start with
(read from the tools' own files, see [What Pleni reads](#what-pleni-reads)). Changing them works from
any signed-in control session while **Let Pleni change the models Codex and Claude Code use** is on:

- Pleni changes a tool's files only when you choose **Save to Codex**, **Save to Claude Code**, or
  **Add a worker type**.
- It changes only the model and effort values, keeping every other line, comment, space, and setting
  as it was.
- Before changing a file, Pleni saves a copy in `backups/` inside Pleni's own settings folder
  (keeping the newest 20 copies of each file).
- If a file changed on disk since the page looked, Pleni refuses to save over it and shows what the
  file says now.
- **Add a worker type** creates one new file in that tool's `agents/` folder and never overwrites an
  existing file.

## Who can open the page

Pleni listens only on `127.0.0.1`, so only programs on your own computer can reach it unless you turn
on [Wi-Fi access](#wi-fi-access-and-its-risks) or set up Tailscale. Even on your own computer's
local address (`127.0.0.1`), it answers only when the `Host` header is `localhost`, `127.0.0.1`, or
`[::1]` (blocking DNS rebinding, where a web page tries to trick your browser into reading Pleni).

Pleni creates a secret master key (`key`) on first start and prints `http://localhost:8790/?t=<key>`.
When you open that address locally (or over verified Tailscale), Pleni stores it in a cookie that
the page's own scripts cannot read and other sites cannot make your browser send (`HttpOnly`,
`SameSite=Strict`), and redirects to `/` so the key leaves the address bar.

- **Signed-in `controlSession` rules:** Every button and API route that changes state or reads local
  control lists (`Send`, `Answer questions`, `New agent`, `Open in PowerShell`, `Merge`, `Save
  models`, `Reports to` and map drag, `Projects` create/edit/delete, `Dispatch task`, `Task
  Inspector` read/edit/state/delete, `Start`/`Stop`/`Clear halt` relay, Orchestrator models,
  `GET /api/folders`, `GET /api/github/repos`, `GET /api/relay`, and Device/Password/Wi-Fi
  management) requires a signed-in control session (`controlSession`, meaning one of these three):
  1. **Localhost** (`127.0.0.1` or `::1`, with no `X-Forwarded-For` or `Tailscale-User-Login`
     headers) signed in with Pleni's key or a valid device pass cookie.
  2. **Verified Tailscale** (`127.0.0.1` or `::1` via `tailscale serve`, where the host matches
     `remote.hosts` and `Tailscale-User-Login` matches `remote.tailscaleUsers`) signed in with
     Pleni's key or a valid device pass cookie.
  3. **Password-authenticated home Wi-Fi** (a chosen `10.x`, `172.16-31.x`, or `192.168.x` listener
     with `remote.lan` on and a password set) signed in with a valid password device pass cookie.
- **Strictly localhost-only routes (`isLocalRequest`):**
  - `POST /api/hook` (Claude Code Answer questions hook) answers only on this computer's local
    address (`127.0.0.1` / `::1`) without proxy headers, and carrying the matching `hook-key`.
  - `POST /api/folders/pick` (the native Windows `FolderBrowserDialog` window) opens only for a
    signed-in request on the host computer itself.
- **Blocked requests:** Requests that are not signed in (except `/api/health`, `/api/signin`, and
  static page files with no session data) receive `401`. Requests for a disallowed host, or requests
  on `localhost` carrying fake `X-Forwarded-For` or `Tailscale-User-Login` headers, are blocked
  (`403`) and action buttons are hidden.
- `--url` prints the saved address and key again. `--new-key` makes a new key so the old one stops
  working.

## Signing in with a password

You can set a password in **Settings → Devices** so your phone or another device can sign in without
the master key:

- Pleni never stores the password in plain text. `password` holds only a scrambled form of it
  (an scrypt hash, which is slow to guess from), the count of wrong tries in a row, and any wait
  timer.
- Each signed-in device gets its own random pass in a cookie the page's scripts cannot read
  (`HttpOnly`, `SameSite=Strict`). `devices.json` stores only a scrambled form (SHA-256 hash) of
  that pass, a short browser/device label (such as "iPhone, Safari"), when it signed in, and when
  it was last used.
- Wrong passwords slow Pleni down: the first 4 wrong tries in a row have no wait, the 5th waits 1
  minute, then 2, 4, 8, 16, and at most 30 minutes. After 20 wrong tries in a row, password sign-in
  stops until you turn it back on in **Settings → Devices** from a signed-in control session.
  Counts persist across restarts.
- **Master key stays off plain Wi-Fi:** Over plain HTTP Wi-Fi, Pleni's master key cannot be used to
  sign in (`401`), and `GET /api/devices` returns `key: null` so the non-revocable key (which cannot
  be taken back one device at a time) never travels without a padlock.

## Wi-Fi access and its risks

With **Open Pleni on this Wi-Fi** on (**Settings → Devices**, off by default, and active only while
a password is set), Pleni also listens on the home-network IPv4 address you chose (`10.x`,
`172.16.`–`172.31.`, or `192.168.`).

- **No padlock.** The Wi-Fi address is plain `http://`, not HTTPS. Anything Pleni shows and the
  password when signing in travel over your Wi-Fi without encryption. Use it only on a home network
  you trust, never on public Wi-Fi.
- **Only the chosen home address.** Pleni never binds a public address and checks that the `Host`
  header matches the chosen Wi-Fi address.
- **Password only, revocable passes.** Pleni's master key is rejected and hidden over Wi-Fi; devices
  use password passes you can sign out one by one in **Settings → Devices**.
- **Signed-in devices have full control.** A signed-in device on Wi-Fi can view everything and use
  Pleni's controls (except the host computer's native **Explorer…** window). Wi-Fi access stops as
  soon as you turn it off or remove the password.

## Remote access and its risks

You can open Pleni away from home through `tailscale serve` (see the
[README](../README.md#open-it-from-your-phone)). Pleni allows a Tailscale request only when both
conditions hold:

- the host name is on `remote.hosts`, and
- the `Tailscale-User-Login` header matches `remote.tailscaleUsers`.

The remote browser must also sign in with your password or Pleni's key.

- **Everyone you add sees and controls everything** you can in Pleni (other than the host's
  `Explorer…` window). Add only yourself or people you trust with full control.
- **Never use `tailscale funnel`**, which exposes Pleni to the public internet.
- **Use only `tailscale serve` in front of Pleni**, because Pleni trusts `Tailscale-User-Login` from
  that local proxy.

## Questions

Ask in [Discussions](https://github.com/Seckcey/pleni/discussions). To report a security problem,
follow [SECURITY.md](../SECURITY.md) and do not post details in public.
