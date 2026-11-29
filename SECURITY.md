# Security policy

Pleni reads your AI sessions' files and shows them in a web page. Those files can hold your work,
so security reports are taken seriously.

## Supported versions

Pleni is new. Only the latest version on the `main` branch is supported. Please check that the
problem still happens there before you report it.

| Version             | Supported |
| ------------------- | --------- |
| Latest `main`       | Yes       |
| Anything older      | No        |

## Reporting a vulnerability

**Do not open a public issue for a security problem.**

Open the [Security tab](https://github.com/Seckcey/pleni/security), choose
**Report a vulnerability**, and describe what you found. Only the maintainers can see your report.
We will reply as soon as we can; no response time is promised yet.

If the button is missing, do not put details, exploits, logs, or secrets in a public issue or
discussion. Ask in [Discussions](https://github.com/Seckcey/pleni/discussions) for another private
way to reach us, without sharing any details.

Please use made-up data in your report. Do not send real session files.

## What counts as a vulnerability here

These are Pleni's promises, in plain words. A way around any of them is a vulnerability:

- **Only your computer can reach it.** Pleni listens on `127.0.0.1`. It answers only when the
  host name is `localhost`, `127.0.0.1`, or `[::1]`, or when the host name is on `remote.hosts`
  **and** the `Tailscale-User-Login` header is on `remote.tailscaleUsers`. Anything else gets
  `403`. With Wi-Fi access turned on and a password set, it also listens on the home-network
  addresses of this computer (`10.x`, `172.16.x` to `172.31.x`, `192.168.x`) that you chose in
  Settings, and on nothing else, and answers there only when the host name is that same
  address. Pleni's key never works on those addresses; only a device's pass does. A way past these
  checks, including DNS rebinding, or a way to make Pleni listen on another address, is a
  vulnerability.
- **Only the person who started it can use it.** Other accounts on the same computer can reach
  `127.0.0.1` too, and can send any header they like. So every `/api/` request except
  `/api/health` also needs the secret key that Pleni keeps in its settings folder (file `key`, made once,
  replaced with `--new-key`) and prints in its
  address (`/?t=<key>`), or a pass that a device gets by signing in with the key or the password
  you set. The browser keeps either as an `HttpOnly`, `SameSite=Strict` cookie for a year. Pleni
  compares the key in constant time, and keeps only a SHA-256 of each pass (`devices.json`) and
  only an scrypt hash of the password (`password`). Without one the answer is `401`. A way to read
  session data or change settings without the key, the password or a pass, from another account,
  another program or another device, is a vulnerability.
- **Guessing the password is slow.** Every wrong password counts, one check at a time: after 5 in
  a row Pleni waits from 1 to 30 minutes, and after 20 it stops taking the password until it is
  turned back on at the computer. The count and the wait are saved, so a restart resets neither,
  and two Plenis on one settings folder share them. A way to make more guesses than that, or to
  keep using a pass after its device was signed out and Pleni said so, is a vulnerability.
- **It only reads, unless you click.** Pleni writes nowhere on your computer except its own
  settings folder and its own `mailboxes/` folder, and it never stops a session. It sends a session
  nothing but, with **Send messages**, a message you type in a session's Chat tab: one hidden
  `claude -p --resume` or `codex exec resume` turn, with your message on the program's standard
  input, never on its command line, and only to an idle session that nothing else has open. It
  starts programs only when you click: **Open in PowerShell** or **New agent** opens a PowerShell
  window that runs `claude` or `codex` (before that, it may run a hidden PowerShell that only asks
  Windows when a program started). **Start**, **Stop** and **Clear halt** in Settings, then
  Orchestrator, run the relay's own `bridge-relay.ps1` in Windows PowerShell, with API billing keys
  such as `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` taken out of what the relay gets. **Explorer…** on
  the Projects page opens the Windows folder window, from this computer only. With **Live GitHub
  status** turned on, it runs the GitHub CLI (`gh`) to read pull requests, and with **Merge** on too,
  to merge one after you confirm; the Projects page runs `gh repo list` to list your repositories.
  **Dispatch Task** and the task window write, edit or delete files only inside one
  `tasks/<TASK-ID>/` folder of a mailbox Pleni reads. With **Answer questions** connected, Claude
  Code's hooks ask Pleni first, at `127.0.0.1` with a secret only Pleni and Claude Code's settings
  file hold; Pleni answers a question, a plan or a permission prompt only with what you chose, and
  every other call with no decision. Pleni never reads a login key. A way to make it write, delete,
  merge, or run anything else, to start a window, a hidden turn, the relay, gh or the folder window
  without a click from a signed-in device, to write outside a task folder, to send to a session that
  is busy or open elsewhere, to answer a hook call for you, or to run a command line of your
  choosing, is a vulnerability.
- **It never phones home.** Pleni makes no network calls of its own and has no telemetry. Only the
  GitHub CLI (`gh`, with your own gh login) reaches the internet, and only for Live GitHub status,
  Merge and the repository list.
- **Session text stays text.** Text from session files is shown as plain text and never run as
  code in the page. The page allows only its own scripts and styles. A way to run a script
  through session content, a file name, or a setting is a vulnerability.
- **Settings change only on purpose.** Saving settings needs the key or a pass, the `X-Pleni:
  settings` header, a JSON body of at most 256 KB, and, when the browser sends one, an `Origin` that
  matches the host. Who may open Pleni (the Tailscale lists, Wi-Fi access, the password, and the
  signed-in devices) changes only from a signed-in device: this computer with the key or a pass, a
  signed-in Tailscale device, or a device signed in with the password on your Wi-Fi. A way for
  another web site, another account, or a device that is not signed in to change Pleni's settings
  or who may open Pleni is a vulnerability.
- **It serves only its own files.** Pictures under `/brand/` come only from Pleni's own `brand`
  folder. A way to read any other file through the server is a vulnerability.
- **"None" means none.** With `content` set to `none`, no session text, tool details, or mailbox
  headings reach the page. Model "thinking" text never reaches the page in any setting.
- **Errors give nothing away.** Error replies never hold stack traces or file contents.

### The relay

The mailbox relay in `relay/` is a separate Windows PowerShell program. Pleni copies its files into
its own `mailboxes/` folder and starts or stops it only when you click Start or Stop in Settings,
then Orchestrator; you can also start it yourself. Its safety rules are in
[relay/README.md](relay/README.md#safety). A way to make it wake
a session other than the one you enrolled, or to start a worker outside its worktrees folder, is a
vulnerability. Its lists of allowed and refused commands match the text of a command, so they are
a guard, not a sealed box. A way around them is still worth reporting.

## Out of scope

- What the AI tools write in their own files. Pleni only shows it.
- Problems in Claude Code, Codex, the Claude desktop app, or Tailscale themselves. Report those to
  their makers.
- People you added to `remote.hosts` and `remote.tailscaleUsers`. They are trusted by design: they
  can see what you see and change settings.
- A proxy other than `tailscale serve` that passes a visitor's own `Tailscale-User-Login` header
  on to Pleni. That is a setup Pleni does not support.
- Anything that needs an attacker to already be signed in as you on your computer. They could read
  the session files directly. A different account on the same computer is not "you", so it is in
  scope.
- Someone who reads the key from your screen, your terminal, or a copy of the address you shared.
  Treat the address Pleni prints like a password while Pleni runs.
- The address passing through the list of running programs for a moment when you use `--open` on
  a shared Linux computer. [docs/privacy.md](docs/privacy.md#who-can-open-the-page) says to copy
  the address yourself there.
