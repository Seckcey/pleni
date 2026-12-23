# Pleni — notes for AI coding agents

Pleni (Plenipo Browser) shows Claude Code, Codex, Grok, Grok Bot and Antigravity CLI sessions live in a
browser, and runs a built-in mailbox relay for them from its own `mailboxes/` folder. It is a public
repository. [`docs/architecture.md`](docs/architecture.md) is the spec: read it before you change
code, and follow its names, shapes, and file paths.

- **Plain words.** Everything a person reads (the page, error messages, docs, pull request
  summaries) uses short sentences and everyday words, at a 5th-grade reading level. If you must
  use a technical word, say what it means right after it.
- **Zero dependencies.** Node.js 22.12 or newer, ES modules, `node:` built-ins only. Never add an
  npm package, not even a dev one. No build step. (Only the separate `website/` folder, below, has
  packages and a build of its own.)
- **Read-only by design.** Pleni writes nowhere on this computer except its own settings folder and
  its own `mailboxes/` folder. It never stops a session, and never writes into Claude Code's or
  Codex's folders, or into a mailbox, with these opt-in exceptions:
  - **The workspace** (`src/workspace.js`) keeps `mailboxes/` inside Pleni's own folder ready, only
    in a clone (the npm package has no relay): `hq` plus the four lab mailboxes `codex`, `claude`,
    `antigravity` and `grok`. It copies the relay's files into each one, writes `bin/relay-settings.json` only while that mailbox's relay is not
    running, and changes only the `model` and `effort` values in an existing
    `.relay/coordinator.json` and `.relay/codex.json` when the person saves Settings, then
    Orchestrator. It also keeps one copy of the coordinator's orders at
    `<projectsDir>/_coordinators/hq/AGENTS.md` (`projectsDir` is the projects folder, the one just
    above Pleni), only if that folder exists. That is the one file it writes outside Pleni's own
    folders. Every write goes through a temp file and `rename`.
  - **The Models page** (`src/models.js`) changes the model and effort values in Codex's
    `config.toml` and Claude Code's `settings.json`, and the worker type files in their `agents`
    folders, only after the person chooses Save.
  - **Answer questions** (`src/answers.js`): Connect adds Pleni's own two hooks to Claude Code's
    `settings.json`, and Disconnect takes exactly those out.
  - **Dispatch Task and the Task Inspector** (`src/dispatch.js`) work only inside
    `tasks/<TASK-ID>/` of a mailbox Pleni reads (HQ or a project mailbox, `readHqProjects`): Dispatch
    writes a new `assignment.md`, Edit rewrites it, Done / Cancel / Reopen change only the
    `**Current state:**` line of `status.md`, and Delete removes that one task folder after the
    person confirms. Each file is written through a temp file and `rename`.

  For Models and Answer questions, Pleni copies each edited file into a `backups` folder next to its
  settings first, changes nothing else in the file, and stops if the file changed since the page
  looked. It sends nothing to a session except, with Send messages (`src/send.js`, Windows only), a
  message the person typed in a session's Chat tab: one hidden `claude -p --resume` or
  `codex exec resume` turn per message, started by full path without a shell, with the message on
  the program's standard input and never on a command line, and only to an idle main session that no
  window, app or other program has open. Its record, `sent.jsonl` in Pleni's own folder, never holds
  the message.
- **Programs Pleni may start.** Each one is started by full path with fixed words and checked values,
  never through a shell, and only after a click:
  - Open in PowerShell and New agent (`src/open.js`, `src/newagent.js`, Windows only): a window that
    runs `claude --resume`, `codex resume`, `claude --name` or `codex` for the person to type into,
    and a hidden PowerShell that only asks when a process started.
  - Send's hidden turns (above).
  - The relay (`src/workspace.js`, Windows only): Windows PowerShell runs a mailbox's
    `bin/bridge-relay.ps1` with `-Start`, `-Stop`, `-StopAll` or `-ClearHalt`, from Settings, then
    Orchestrator. Pleni first removes API billing keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
    `XAI_API_KEY`, `GEMINI_API_KEY` and the others in `stripApiKeys`) from what the relay gets, so its
    workers use the person's own subscriptions, never pay-per-use API keys.
  - Two more Settings, then Orchestrator, buttons use the same stripped environment, and both are
    opt-in clicks (`src/workspace.js`). **Enroll HQ workflow** (Windows only) makes HQ's Codex
    planner and coordinator threads if they are missing, in isolated folders: `codex exec` runs in
    `mailboxes/hq` for the planner and in `<projectsDir>/_coordinators/hq` (which holds that
    `AGENTS.md`) for the coordinator. Then it runs `bridge-relay.ps1` with `-EnrollCodex` and
    `-Enroll`, then `-ClearHalt`, then starts HQ's relay. **Check AI tool CLIs** runs `codex`,
    `claude`, `agy` and `grok` once each for their version (`--version`) and once for their login
    state (`codex login status`, `claude auth status`, `agy models`, `grok models`). It never reads
    a login file, and it runs none of the sign-in or update commands it shows for the person to
    copy.
  - The folder picker (`src/folders.js`, Windows only, this computer only): a hidden Windows
    PowerShell with a fixed script that opens the Windows folder window
    (`FolderBrowserDialog`). The starting folder goes only in the `PLENI_INITIAL_DIR` environment
    value, never in the command.
  - The GitHub CLI (`src/github.js`): `gh pr list` for opt-in Live GitHub status, `gh pr merge` after
    the person confirms, and `gh repo list` for the Projects page's repository picker.

  Hooks from Answer questions call Pleni strictly on `localhost` (`127.0.0.1`, `isLocalRequest`) with
  a secret in `hook-key`; Pleni holds a call only for a session the person switched on or a turn
  Pleni sent, and answers every other call at once with no decision.
- **The relay is its own program.** The `relay/` folder holds the mailbox relay: a Windows PowerShell
  program that writes into a mailbox and starts worker sessions in Codex, Claude Code, Antigravity
  CLI (`agy`) and Grok. It is not in the npm package. Pleni copies its files into `mailboxes/` and
  starts or stops it only when the person clicks in Settings, then Orchestrator. Read
  `relay/README.md` before you change it. Keep its scripts ASCII-only and working in Windows
  PowerShell 5.1, and run `relay/bin/bridge-relay-check.ps1` on Windows after a change. Never add a
  file named `CLAUDE.md`, `AGENTS.md` or `GEMINI.md` inside `relay/`: agents working on Pleni would
  read it as their own orders. The coordinator's orders live in `relay/COORDINATOR.md` instead. Never
  commit a real mailbox, the `mailboxes/` folder, a `.relay` folder, or a `relay-settings.json` or
  `cost-limits.json`.
- **The website is separate.** The `website/` folder holds getplenipo.com, made by 8 West Ventures,
  LLC. It has its own `package.json` with its own add-on packages (React, React Flow, esbuild,
  TypeScript), its own tests (`cd website && npm ci && npm test`) and its own GitHub check
  (`.github/workflows/website.yml`). The zero-dependency rule covers everything outside it. Pleni
  never imports from it, and it is not in the npm package. Read `website/README.md` before you
  change it. Its pictures of Pleni come from demo mode. A server updater publishes `main`'s site
  after its checks pass, so a merge there goes live within about 15 minutes. Each Pleni release
  adds its notes as `docs/releases/vX.Y.Z.md`, which the site shows under What's new.
- **Private by default.** No telemetry, and nothing loaded from the internet. Pleni makes no
  network calls of its own: only the GitHub CLI reaches GitHub, through `gh` and the person's own gh
  login. Pleni reads no login key. Show session text only when `content` is `snippets`, and never
  show thinking text. Antigravity has two folders, and Pleni only reads both
  (`src/sources/antigravity.js`): the CLI's `~/.gemini/antigravity-cli` and the Antigravity desktop
  app's `~/.gemini/antigravity`. They follow the same rules: only the
  `brain/<conversation>/.system_generated/logs/` transcripts, `cache/conversation_metadata.json`,
  `cache/last_conversations.json` and `history.jsonl`; never a login, `settings.json`, or a `.db`
  or `-wal` file. If none of those files names a session's folder, the folder in that session's
  tool-call paths is used instead. If one folder is moved, Pleni looks for the other beside it.
  Grok Bot (`src/sources/grokbot.js`) is read-only too: Pleni opens only the active account marker,
  roster, and chat replica `.blob` files inside `sand-client-persistence/`, never
  `sand-secrets.json`, cookies, or login files.
- **Who may open it.** Pleni listens on `127.0.0.1`. Only when Wi-Fi access is turned on
  (`remote.lan`), and only while a password is set, does it also listen on the home-network
  addresses of this computer that the person chose (`src/lan.js`: 10.x, 172.16-31.x and
  192.168.x), never on any other address. Another device signs in with the password (or, except on
  a Wi-Fi address, the key) and gets a pass of its own (`src/signin.js`). Pleni keeps only hashes of
  the password and the passes, and slows down and then stops wrong tries. All buttons and API routes
  that change something (Send, Answer questions, New agent, Open in PowerShell, Merge, Save models,
  Reports to and drag on the map, New/Edit/Delete projects, Dispatch Task, the Task Inspector's
  Edit, state and Delete, bulk task delete, the relay's Start, Stop, Clear halt, Enroll HQ workflow
  and Check AI tool CLIs, the Orchestrator models, and
  Device/Password/Wi-Fi management) work from any properly signed-in `controlSession`, and so do
  the lists they read (task details, folders, GitHub repositories, relay status):
  `localhost` (`127.0.0.1` / `::1`) with a valid key or device cookie, a verified Tailscale request
  (matching `remote.hosts` and `remote.tailscaleUsers` and signed in), or a private LAN/Wi-Fi
  request with a valid password session. Requests that are not signed in, or that carry a bad or
  old cookie or key, are blocked (`401`/`403`), and the buttons are hidden. The desktop folder
  window (`POST /api/folders/pick`) opens only for a signed-in request from this computer
  (`isLocalRequest`). On plain HTTP Wi-Fi, Pleni's master key cannot be used to sign in, and
  `GET /api/devices` hides `key` (`null`) over Wi-Fi so the master key, which cannot be taken back,
  stays off unencrypted Wi-Fi. `POST /api/hook` stays strictly localhost-only (`isLocalRequest`),
  and fake `x-forwarded-for` or `tailscale-user-login` headers on `Host: localhost` are rejected.
- **Public repo privacy.** Never put personal names, e-mail addresses, user names, computer names,
  session ids, absolute paths from your computer, or real session content in any file, test,
  commit message, or screenshot. Use made-up examples such as `/home/ada/project` or
  `C:\Users\ada\project`. You may look at real `~/.claude`, `~/.codex` or `~/.gemini` folders only
  to learn field names and value types; never copy what is in them.
- **Tests make their own data.** Use `node:test` and `node:assert/strict`. Build fixtures in a fresh
  folder from `fs.mkdtempSync(path.join(os.tmpdir(), ...))` and remove it afterwards. No network.
  Screenshots come from demo mode (`node bin/pleni.js --demo`).
- **Match the style.** 2 spaces, single quotes, semicolons, LF line endings, small focused
  functions, short comments only where the reason is not obvious.
- **Keep the spec true.** If you change an interface, update `docs/architecture.md` in the same
  change.
- **Credit 8 West Ventures, LLC.** Pleni is made by 8 West Ventures, LLC. Never remove or rename
  that credit; a change that must move one keeps it in the new place.
- **Before you finish,** run `npm test` and `node scripts/check.js`. Both must pass. If you could
  not run one, say so; never report an unrun check as passing.
- **Do not commit, push, or publish** unless the person you are working for asks you to.
