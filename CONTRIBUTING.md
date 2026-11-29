# Contributing to Pleni

Thanks for taking an interest. Pleni is a small local web app: a Node.js server that reads
**Claude Code**, **Codex**, **Grok**, and **Antigravity CLI** session files (plus Claude desktop
app session titles and `./mailboxes/`), and a plain HTML, CSS, and JavaScript page that draws them.
This page covers how to get it running, the checks your change has to pass, and the house rules
that keep the code simple and safe.

## Before you start

- **Small fix or an obvious bug?** Open a pull request.
- **New feature, new view, or anything that changes how Pleni behaves?** Open an issue or a
  [discussion](https://github.com/Seckcey/pleni/discussions) first, so we can agree on where it
  fits before you write it.
- **Security problem?** Do not open an issue. See [SECURITY.md](SECURITY.md).

## Your first contribution

You do not need to write code to help:

- Try the steps in the README on your own computer and tell us about any step that was unclear.
- Report a bug that someone else can repeat; see [SUPPORT.md](SUPPORT.md).
- Suggest a plainer word for anything on screen that confused you.
- Browse [open issues](https://github.com/Seckcey/pleni/issues), and comment before you start a
  larger change.

## Getting set up

You need [Node.js](https://nodejs.org/) 22.12 or newer and git. There is nothing to install from
npm and nothing to build.

```sh
git clone https://github.com/Seckcey/pleni.git
cd pleni
node bin/pleni.js --demo
```

Then open the whole address it prints (it ends with `?t=` and a key). Demo mode needs no real
sessions and touches no `./mailboxes/` folder, so use it while you work.

How Pleni works inside, file by file, is in [docs/architecture.md](docs/architecture.md). Read it
before you change code. It is the spec.

## The checks your change must pass

Run both before you push. GitHub runs them too, on Windows, macOS, and Linux, with Node.js 22 and
24.

```sh
npm test                 # every test, with node:test
node scripts/check.js    # the repository's own checks
```

A change to the website in `website/` has its own checks. Run them there, and GitHub runs them too
(the Website check):

```sh
cd website
npm ci
npm test
npm run typecheck
```

If you change anything in `relay/`, also run the relay's own test on Windows. It costs nothing.
GitHub runs it too, on Windows.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File relay\bin\bridge-relay-check.ps1
```

If you could not run a check, say so in the pull request. Never describe a check you did not run
as passing.

## House rules

1. **Plain words.** Everything a person can read in Pleni, and in these docs, uses short sentences
   and everyday words. Aim for a 5th-grade reading level. If you must use a technical word, say
   what it means right after it.
2. **Zero dependencies.** Use only Node.js and its built-in `node:` modules. Do not add npm
   packages, not even for development or tests. There is no build step: the files in `public/`
   are served as they are. The one exception is the website for getplenipo.com in `website/`,
   which is separate from Pleni: it has its own packages, build, and checks
   ([website/README.md](website/README.md)).
3. **Read-only by design.** Pleni never writes anywhere on your computer except its own settings
   folder and its own `./mailboxes/` folder, and it never stops a session.
   - **Workspace (`src/workspace.js`):** keeps `./mailboxes/` ready (`hq`, `codex`, `claude`,
     `antigravity`, and `grok`), writes `bin/relay-settings.json` only while that mailbox's relay
     is not running, and updates only `model` and `effort` in existing `.relay/coordinator.json`
     and `.relay/codex.json` when saving **Settings → Orchestrator**. Every write uses a temporary
     file and rename.
   - **Opt-in writes outside Pleni's folders:**
     - **Models (`src/models.js`):** changes model and effort lines in Codex's `config.toml` and
       Claude Code's `settings.json`, and worker type files in their `agents/` folders, after saving
       a backup copy first.
     - **Answer questions (`src/answers.js`):** **Connect** adds Pleni's two hooks to Claude
       Code's `settings.json` after saving a backup copy first, and **Disconnect** takes only those
       hooks out.
     - **Dispatch task and Task Inspector (`src/dispatch.js`):** work strictly inside
       `tasks/<TASK-ID>/` of a mailbox Pleni reads (`hq` or a project mailbox): creating or editing
       `assignment.md`, updating the `**Current state:**` line and log in `status.md`, or deleting
       that one task folder after confirmation.
   - **Programs Pleni may start (only by full path, with checked values, never through a shell, and
     only after a click):**
     - **Open in PowerShell** and **New agent** (Windows only): a window running `claude --resume`,
       `codex resume`, `claude --name`, or `codex` for the person to type into (plus a hidden
       PowerShell check for when Claude Code processes started).
     - **Send messages** (Windows only): one hidden `claude -p --resume` or `codex exec resume`
       turn per message typed in a session's **Chat** tab, with the message on standard input and
       only for an idle main session not open elsewhere.
     - **Subscription Relay** (`Settings → Orchestrator`, Windows only): runs each mailbox's
       `bin/bridge-relay.ps1` (`-Start`, `-Stop`, `-StopAll`, or `-ClearHalt`) with API billing
       keys stripped (`stripApiKeys`) so workers use the person's own subscriptions.
     - **Explorer…** (`src/folders.js`, Windows only, host computer only): hidden PowerShell
       opening Windows' `FolderBrowserDialog`, passing any starting path only in `PLENI_INITIAL_DIR`.
     - **GitHub CLI (`gh`, `src/github.js`):** `gh pr list` (opt-in Live GitHub status),
       `gh pr merge` (after confirm), and `gh repo list` (the Projects repository picker).
4. **Private by default and `controlSession` access.** No telemetry, nothing loaded from the
   internet, and no network calls of Pleni's own (only `gh` reaches GitHub when used). Pleni
   listens on `127.0.0.1`, plus chosen private Wi-Fi addresses only while Wi-Fi access is on with
   a password, or through verified Tailscale (`remote.hosts` and `remote.tailscaleUsers`).
   - All buttons and API routes that change state or read local control lists require a signed-in
     `controlSession`: `localhost` with Pleni's key or a device pass, verified Tailscale, or
     password-signed-in home Wi-Fi.
   - Pleni's master key cannot sign in over plain HTTP Wi-Fi and is hidden (`null`) in
     `GET /api/devices` over Wi-Fi.
   - `POST /api/hook` (Answer questions hook) and `POST /api/folders/pick` (native Windows folder
     window) stay strictly localhost-only (`isLocalRequest`), and fake `X-Forwarded-For` or
     `Tailscale-User-Login` headers on `Host: localhost` are rejected.
   - Session text is shown only when `content` is `snippets`, and thinking text is never shown.
5. **This repository is public.** Never commit personal names, e-mail addresses, user names,
   computer names, session ids, absolute paths from your computer, or real session content. Use
   made-up examples such as `/home/ada/project` or `C:\Users\ada\project`.
6. **Tests come with the change.** Tests use `node:test` and `node:assert/strict`. They make their
   own made-up files in a fresh temporary folder (`fs.mkdtempSync` under `os.tmpdir()`) and delete
   it afterwards. They never read your real session folders and never use the network.
7. **Screenshots come from demo mode** (`node bin/pleni.js --demo`), never from real sessions.
8. **Keep the spec true.** If you change a file layout, a setting, a route, or a data shape, update
   [docs/architecture.md](docs/architecture.md) in the same pull request.
9. **Relay rules.** Never add a file named `CLAUDE.md`, `AGENTS.md`, or `GEMINI.md` inside
   `relay/`. Keep `relay/` PowerShell scripts ASCII-only and compatible with Windows PowerShell 5.1.
10. **Match the style.** ES modules, 2 spaces, single quotes, semicolons, LF line endings, small
    focused functions, and short comments only where the reason is not obvious.

## Commit messages and pull requests

Commits follow [Conventional Commits](https://www.conventionalcommits.org/): `feat(map): …`,
`fix(codex): …`, `docs(readme): …`, `test(jsonl): …`, `ci: …`.

Keep a pull request to one subject. Say what changed, why, and how you checked it. If the change
shows on screen, add a screenshot taken in demo mode.

## How contributions are licensed

Pleni is licensed under the [Elastic License 2.0](LICENSE).

By opening a pull request, you confirm that the work is yours to give, and you license it to
8 West Ventures, LLC under the Elastic License 2.0 together with a perpetual, worldwide,
royalty-free, irrevocable right to use, change, and distribute it, including in Plenipo and its
other editions, and under any license 8 West Ventures, LLC later applies to Pleni. You keep the
copyright in your own contribution.

If your employer owns your work, get their sign-off before you contribute.
