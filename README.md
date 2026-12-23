<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Seckcey/pleni/main/assets/plenipo-horizontal-on-dark.png">
    <img src="https://raw.githubusercontent.com/Seckcey/pleni/main/assets/plenipo-horizontal-on-light.png" alt="Plenipo logo with Pip, the robot" width="420">
  </picture>
</p>

<h1 align="center">Pleni — Plenipo Browser</h1>

<p align="center">
  One live map and command center for your OpenAI Codex, Claude Code, Antigravity Gemini and Grok Build agents.
  See every hidden sub-agent, background CLI worker, chain of command, and live hand-off in your browser — watch-only or with full steering — on the plans you already pay for.
</p>

<p align="center">
  <a href="#start-here"><strong>Start here</strong></a> ·
  <a href="https://getplenipo.com">Website</a> ·
  <a href="docs/privacy.md">Privacy</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="https://github.com/Seckcey/pleni/discussions">Community</a>
</p>

<p align="center">
  <a href="https://github.com/Seckcey/pleni/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Seckcey/pleni/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Source-available: Elastic License 2.0" src="https://img.shields.io/badge/license-Elastic--2.0-2F7BF6"></a>
  <a href="https://www.npmjs.com/package/pleni"><img alt="pleni on npm" src="https://img.shields.io/npm/v/pleni?color=2F7BF6"></a>
  <a href="https://nodejs.org/"><img alt="Node.js 22.12 or newer" src="https://img.shields.io/badge/node-%3E%3D22.12-2F7BF6"></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/Seckcey/pleni/main/docs/assets/pleni-demo.gif" alt="A 20-second tour of Pleni in demo mode: the live map with moving hand-off lines between made-up AI coding sessions such as Claude Code, OpenAI Codex and Grok, a session's side panel, the Find box, the list of sessions, the activity page, and the same map in columns." width="900">
</p>

<p align="center"><sub>A 20-second tour of the demo (<code>npx pleni --demo</code>). All the names and work in it are made up. <a href="https://raw.githubusercontent.com/Seckcey/pleni/main/docs/assets/pleni-map.png">See a still picture of the map.</a></sub></p>

## What Pleni is

Modern AI coding agents rarely work alone. One session you can see in your terminal or desktop app
often starts half a dozen hidden helpers behind the scenes — sub-agents, background `codex exec` or
`claude -p` runs, and cross-tool workers in separate Git worktrees. Normally those hidden sessions
are invisible until something breaks, stalls, or finishes.

Pleni makes the whole team visible. It is a **local-first live org map and command center** for your
**OpenAI Codex**, **Claude Code**, **Antigravity Gemini** and **Grok Build** sessions. "Local-first"
means it runs on your own computer, not on someone's server.

## What Pleni is good for

- **Seeing the hidden agents your sessions spawn.** Every visible session and every sub-agent or
  background CLI worker it launches shows up on one live tree — even short-lived `--ephemeral` runs
  that write no saved session file. Each tile shows **who started it** (`Started by …`), which repo
  and branch it works in, its model, how long it has been running, and its last message or tool call.
- **Spotting problems early.** Catch a sub-agent stuck in a loop (`2/3 runs`), a worker running
  longer than usual (live amber runtime badge), a question waiting on you (**Needs you**), or two
  active sessions from different chains editing the **Same folder** at the same time before they
  overwrite each other's files.
- **Watching hand-offs live on a second screen.** Pop out the map or hit **Full screen** (`F` or
  `F11`) to fill an entire monitor with the org chart, with the newest **Updates** beside it if you
  like. Click any line between two tiles to see the work handed down and the report coming back.
- **Pure watch-only observability (zero clutter).** Don't want Pleni to start tasks or message
  agents? Turn on **Watch-only mode** in **Settings → Basics**. Pleni hides Tasks, Dispatch, Chat,
  Open in PowerShell, New agent, Answer questions, and Merge buttons so it works purely as a
  read-only radar over your agents.
- **Optional full workspace and relay steering.** When you do want Pleni to help steer, run it from
  a clone to get five ready-made mailboxes (`hq`, `codex`, `claude`, `antigravity`, `grok`), a
  Windows PowerShell **Relay** manager, task dispatch, Claude Code question hooks, and in-browser
  chat — all on the plans you already pay for, with API billing keys stripped out automatically.
- **Zero dependencies and private by default.** You need only Node.js 22.12 or newer. Pleni
  installs nothing from npm, has nothing to build, makes no network calls of its own, and listens
  only on `127.0.0.1` until you choose otherwise. It can also read extra Claude Code folders such as
  `~/.claude-api` (strictly read-only, keeping Console API token and cost totals separate from your
  plan).

<p align="center"><img src="https://raw.githubusercontent.com/Seckcey/pleni/main/docs/assets/pleni-map.png" alt="Pleni's map in the demo: you on the left, then projects, relays, sessions and their helpers, each in its AI lab's color, with teal and purple lines for work going down and reports coming up. Beside the map, Updates says who needs you." width="900"></p>

## Start here

You need [Node.js](https://nodejs.org/) 22.12 or newer.

**The full workspace, with the relay** (you need git too):

```sh
git clone https://github.com/Seckcey/pleni.git && cd pleni && node bin/pleni.js
```

Tip: clone Pleni into the folder that holds your code projects, such as `C:\Users\ada\code`. The
relay treats the folder just above Pleni as your projects folder.

**Just the map and controls, with no clone:**

```sh
npx pleni
```

The relay's files come only with the clone. They are not in the npm package.

**Look around first with the demo.** It shows a made-up team that moves on its own, with no real
data:

```sh
npx pleni --demo
```

### Open it in your browser

Pleni prints its address, such as `http://localhost:8790/?t=...`. Open that whole address in your
browser. The part after `?t=` is a secret key. It keeps out other people who use this computer.
Each browser needs the key only once. After that, bookmark `http://localhost:8790/`.

- **The address and the key stay the same.** To see them again, run `npx pleni --url` (or
  `node bin/pleni.js --url` in the clone).
- **If a browser forgets the key,** Pleni shows a sign-in box. Paste the key there.
- **To change the key,** for example if someone saw it, start Pleni once with `--new-key`.
- **On your phone or another computer,** sign in with a password over your home Wi-Fi (scan a QR
  code) or over Tailscale. See [Open it from your phone](#open-it-from-your-phone).

Press Ctrl+C in the terminal to stop Pleni.

| Option          | What it does                                        |
| --------------- | --------------------------------------------------- |
| `--port N`      | Use port `N` instead of 8790                        |
| `--demo`        | Show the made-up demo team instead of your sessions |
| `--open`        | Open Pleni in your browser when it starts           |
| `--config FILE` | Use this settings file instead of the usual one     |
| `--url`         | Show Pleni's address and key, without starting it   |
| `--new-key`     | Make a new key, so the old one stops working        |
| `--version`     | Show the version number (also `-v`)                 |
| `--help`        | Show all the options (also `-h`)                    |

In the clone, `npm start` and `npm run demo` do the same as `node bin/pleni.js` and
`node bin/pleni.js --demo`.

## Your workspace and the relay

When you run Pleni from the clone, it makes and keeps up to date one folder of mailboxes:

| Mailbox                   | AI tool            | What it does                                             |
| ------------------------- | ------------------ | -------------------------------------------------------- |
| `./mailboxes/hq`          | OpenAI Codex       | HQ. The planner here plans work for the four lab boxes.  |
| `./mailboxes/codex`       | OpenAI Codex       | Tasks for Codex workers                                  |
| `./mailboxes/claude`      | Claude Code        | Tasks for Claude Code workers                            |
| `./mailboxes/antigravity` | Antigravity Gemini | Tasks for Antigravity CLI workers                        |
| `./mailboxes/grok`        | Grok Build         | Tasks for Grok workers                                   |

Pleni copies the relay's scripts and standing orders into each mailbox, and writes each one's
relay settings for you. You never type a folder path or an API key. Git ignores `./mailboxes/`, so
your tasks never get committed by accident.

**The relay** is a small Windows PowerShell program in the [`relay`](relay/README.md) folder. A
mailbox does nothing on its own. The relay watches it: when the planner writes a task, the relay
wakes the coordinator, and the coordinator starts worker sessions to do the work and reports back.

Control it in **Settings → Orchestrator**:

- **OpenAI Planner & Coordinator:** pick the model (such as `gpt-5.4`, `gpt-5.4-mini` or `o3`) and
  the effort (Low, Medium, High or Extra high) for your HQ planner and coordinator. Effort means
  how hard the model thinks before it answers.
- **Subscription Relay:** see whether each mailbox's relay is running, stopped, or halted (paused
  because something went wrong), and why. Use **Start relay**, **Stop relay** and **Clear halt**.
- **Enroll HQ workflow:** sets up HQ's two Codex threads, the planner and the coordinator. To
  "enroll" means to sign a thread up with the relay so the relay knows to wake it. Pleni makes each
  thread in a folder of its own, so one does not read the other's standing orders. The coordinator's
  folder is `_coordinators/hq` inside your projects folder. Pleni then clears any halt and starts
  HQ's relay. It needs Windows and a signed-in `codex`.
- **Check AI tool CLIs:** a CLI is a tool you run by typing a command. This button tests whether
  `codex`, `claude`, `agy` (Antigravity) and `grok` are installed and signed in on your plan. It
  runs each tool's version command and its login check, with the API key settings taken out. Each
  tool shows its version, so you can tell if it is old. Next to it are the commands to sign in and
  to update, each with a **Copy** button. Pleni does not run those commands. You paste them in your
  own terminal.

Pleni starts the relay only when you click **Start relay** (or **Enroll HQ workflow**), and only on
Windows. It runs Windows PowerShell by its full path, hidden, with the API key settings taken out.
If you close Pleni, it also ends the relay programs it started.

> [!IMPORTANT]
> Before you let workers run, read [relay/README.md](relay/README.md). It says what each AI tool
> needs, how to sign up a planner and a coordinator, and what each lab's terms allow. Workers use
> your plans, so they use up your plan limits.

## What you see

- **Map** — you on the left, then your projects, then each session and the helpers it started. The map
  fills the window, as a tree or as columns: you pick in the **View** menu. A line glows while
  work moves along it: teal dots travel down when work is handed out, and purple dots travel up when a
  report comes back. Drag to move around. Use Ctrl + scroll, a pinch, or the `+` and `−` buttons to
  zoom. Names stay readable when you zoom out, and resting the mouse on a small tile shows the rest.
  On a phone, the map is one column of tiles that you scroll.
  - **Tiles.** A tile says what the session is doing or said last, how long ago, its model, the
    repository or project folder it works in, its branch, and **Started by …**, so you see which session
    started it (in amber if it sits outside its starter's chain, or its starter is unknown). The number
    on the colored edge is how many helpers it started. Tiles that need you stand out a little.
  - **Lab colors.** Each AI lab has its own color, on its tool tile, its lab relay tile, its
    sessions and their helpers: Claude Code is orange, OpenAI Codex is emerald green, Antigravity
    Gemini is blue, and Grok Build is violet-magenta. So you can tell the labs apart at a glance.
  - **Runtime, retry, and same-folder warnings.** Working helpers show how long they have been
    running (turning amber past your alert threshold). Several runs on the same branch or worktree
    slice show a round counter (`2/3 runs`). If two working sessions from different chains touch the
    exact same folder, both tiles show a **Same folder** warning (without showing the folder's path).
  - **Working / Everyone.** **Working** leaves out sessions that have been quiet for 5 minutes. Their
    parent tile gets a **+N quiet** button: click it to see just that parent's quiet helpers, and **Hide
    N quiet** to fold them back. **Everyone** shows them all.
  - **Updates (`U`)**, beside the map: who **Needs you**, then the newest hand-offs between your
    sessions. On a wide window it is open until you close it.
  - **Filter the map (`/`), Focus this chain, and unplaced workers.** Press `/` to filter tiles live by
    name, tool, repo, branch, model, starter, or last text; matching quiet helpers pop into view. Open a
    tile's side panel and click the crosshair **Focus this chain** button to see only its bosses and its
    helpers. When Pleni cannot tell who started a worker, an **N unplaced** button offers one-click
    **Move under `<lead>`**, with Undo.
  - **Hand-off details.** Click any line to see the work handed down, the report coming back, and the
    newest messages between those two tiles.
  - **View** holds the layout, the tile size and more. The **Tree** runs from you on the left to the
    newest helpers on the right. **Columns** put everyone under the one they report to, which shows
    larger in a small window. When a tree gets too small to read well, a button at the bottom of the map
    offers columns. **Detailed** tiles show the last text, the branch and the starter in full.
    **Compact** tiles fit many more agents on the screen. **Group by AI tool** gives each AI tool a tile
    of its own, with its sessions under it. **Reset the map** brings the regular map back.
  - **Full screen** (the button, `F`, or `F11`) fills the entire monitor with the map and shows a small
    `Press Esc to exit full screen` note. Move the mouse to the top edge to get the buttons back. Esc
    leaves it.
  - **Watch-only mode** (**Settings → Basics**) hides Tasks, Dispatch, Chat, Open in PowerShell, New
    agent, Answer questions, and Merge buttons when you only want to observe your sessions.
- **Find** (`Ctrl+K`, or `⌘K` on a Mac) — type a few letters of a session, a project, a page or an action,
  and press Enter to go there. It finds quiet sessions too.
- **List** — the same sessions as a table, grouped by project, with filters. It works well with a
  screen reader.
- **Projects** — your projects, each with its folders and GitHub repositories. See
  [Projects](#projects).
- **Activity** — every hand-off, newest first.
- **Tasks** — shown when a mailbox is on. It lists each task, its state, and which ones need you.
  See [Tasks and the Task Inspector](#tasks-and-the-task-inspector).
- **Pull requests** — shown when you have a project, or a session works in a GitHub repository. With
  [Live GitHub status](#live-github-status) on, it also shows each one's checks and reviews.
- **Usage** — the **Usage** button on the Map and the List opens a window with a card for each AI
  tool. Each card shows the tokens used today and in the last 7 days, counted from the session
  files on this computer. Codex also shows its 5-hour and weekly plan limits, which it saves in its
  own files. Claude Code, Grok and Antigravity CLI do not save their limits where Pleni reads, so
  their cards tell you to type `/usage` in the tool. The Antigravity CLI files that Pleni reads hold
  no token counts, so its card shows none.
- **Pop out** — the Map, the List, or one session's side panel can open in a window of its own,
  for a second screen. Your browser may ask you to allow pop-ups the first time.
- **Settings** — seven groups: **Orchestrator** (planner, coordinator, relay and
  [Answer questions](#answer-questions-from-pleni)), **Basics** (your name, the look, rank words,
  which sessions show), **Team** (names, roles, project labels, ranks by model),
  [**Models**](#models), **Sources** (which AI tools to read, and GitHub), **Alerts**, and
  **Devices** (passwords, phones, Wi-Fi and Tailscale). Type in **Find a setting** to find one by
  name.

Click any tile to open its side panel. It shows who the session reports to (`You › Project ›
Coordinator › Lead › Helper`), any same-folder warning, the helpers it started, its hand-offs, and its
live recent steps. **Manage** has the buttons that change something. On a wide window the panel stands
beside the map, so you can click the next tile right away. Press Esc to close it.

A few keys help you get around. Press `?` to see them all, or to turn the single-key ones off.

| Key              | What it does                                              |
| ---------------- | --------------------------------------------------------- |
| `Ctrl+K` or `⌘K` | Find a session, a page or an action                       |
| `N`              | Go to the next one that needs you                         |
| `U`              | Open or close the updates beside the map                  |
| `F`              | Show the map full screen                                  |
| `/`              | Filter the page you are on                                |
| `?`              | Show the list of keys                                     |

Each tile says what the session is doing:

| Words     | What it means                                                         |
| --------- | --------------------------------------------------------------------- |
| Needs you | It asked you a question, wants a plan approved, or says it is blocked |
| Working   | It is in the middle of a turn right now                               |
| Finished  | It finished a turn a little while ago and is not asking for anything  |
| Idle      | Nothing has happened for a while                                      |
| Done      | A helper that finished its job                                        |
| Error     | Its last turn ended with an error                                     |

**Rank words.** Pick how tiles name ranks in **Settings → Basics**: **Plain** (Lead and Agent,
plus Superintendent and Coordinator for those roles), **Military** (General, Colonel, Sergeant,
Specialist, Private) or **Company** (Owner, Vice President, Manager, Supervisor, Worker). Pleni
never re-orders tiles because of activity, so things stay where you left them.

**Only your projects become project tiles.** A project tile shows up on the map only for a
project you add on the **Projects** page. A session that works in none of your projects' folders
sits right under **You** instead. So the map never fills up with tiles for random folders.

**Move anything.** Drag a tile onto another session, or onto a project tile, to say who it
reports to. Or use the **Reports to** menu under **Manage** in its side panel, which also has **You /
General**.
Pick **Automatic** to undo.

**Hide a session.** Click it, then choose **Hide from the map** under **Manage** in its side panel.
Nothing is deleted, and **Undo** brings it back. To show it again later, go to **Settings → Team → Names and
roles** and set its Role back to **Automatic**.

**Which Pleni is this?** The version shows beside the name at the top of the page, and Settings
says which version and git commit you run. After you update Pleni and start it again, an open page
says so; reload it to use the new version.

## Tasks and the Task Inspector

The **Tasks** page shows the tasks in your mailboxes, grouped by mailbox, HQ first.

**Dispatch a task.** Choose **Dispatch task**, then pick:

- the mailbox: `hq`, or one of the four lab boxes (`codex`, `claude`, `antigravity`, `grok`);
- the AI tool: OpenAI Codex, Claude Code, Antigravity Gemini or Grok Build;
- the worker type, model and effort, and a priority from `1` to `5`;
- the project or repo folder to work in (you can leave it out);
- a short title, and the instructions and how to tell when it is done.

Pleni writes one new file, `tasks/<TASK-ID>/assignment.md`, in the mailbox you picked. The task id
looks like `T-YYYYMMDD-NN-slug`. Pleni writes the file safely (first to a temporary file, then it
renames it), and leaves `status.md` for the coordinator to write.

**Find a task's worktree.** A worktree is a second working folder of a Git repository, so a worker
can change files without touching yours. When a worker has one, its task tile shows a **Worktree**
line. Click the path to open the Task Inspector on the worker's report, `W1-report.md`. Choose
**Copy path** to copy the folder's path, so you can open it in your editor or terminal.

**Inspect a task.** Click any task to open the Task Inspector. It shows the task's **Folder**,
**Worktree** (with a **Copy path** button) and **Branch** when they are known. It has a tab for each
of the task's files (`assignment.md`, `status.md`, `questions.md`, `handoff.md`), and for a worker's
report, `W1-report.md`, and its log, `W1.log`. Those two tabs show once the worker has written
them. If the worker also wrote an error log, `W1.log.err`, Pleni adds it to the end of the `W1.log`
tab under an "Errors" line, so you see what went wrong in one place. You can:

- change the task's fields, then choose **Save changes**;
- choose **Mark Done**, **Cancel task** or **Reopen**;
- choose **Delete task**, which removes the task's whole folder after you confirm.

**Delete many tasks at once.** On the Tasks page, tick the box on each task you want gone. You can
also choose **Select all** or **Select open**. Then choose **Delete selected**, and confirm with
**Yes, delete**. Pleni removes each chosen task's whole folder.

Every change stays inside that task's own folder, `tasks/<TASK-ID>/`. Tasks work from any
signed-in device, but not in the demo.

## Projects

A project is a name, one or more folders on your computer, and (if you like) one or more GitHub
repositories, up to 20 of each. A product made of several apps can be one project: add a folder
and a repository for each app. Choose **New project** to make one.

- **Pick a folder** with **Browse…**, a folder browser built into Pleni. On the computer that runs
  Pleni, on Windows, **Explorer…** opens the usual Windows folder window instead. You can also type
  the folder.
- **Pick a repository** with **Pick repo…**: a list of your GitHub repositories you can search,
  from `gh repo list`. This needs the GitHub CLI (see [Live GitHub status](#live-github-status)).
  Or type it as `owner/name`, such as `example/app`.

Pleni then shows, on one card, the sessions working in any of those folders, and how many are
working, need you, or are idle. Click a project to see its sessions in a table. Pleni only
remembers the project. It never changes your files or your sessions.

## Needs you and alerts

The **Needs you** strip at the top of the Map and the List shows what waits on you:

- a session that asks you a question, wants a plan approved, or says it is blocked;
- a session that stopped with an error;
- with a mailbox: a task with a blocking question, a task ready for review, a new note for you in
  a `NEEDS-<NAME>.md` file, and the relay's alerts, such as when it is halted;
- a tile you watch that stopped working (see below).

Click a notice to open its tile. Click its **×** to hide it until something newer happens.

**Tell me if this stops working.** Click a session or a relay, and tick this box under **Manage** in
its side panel. If it does no work for 15 minutes, it shows under Needs you. Change the time in
**Settings → Alerts**.

**Pop-ups.** In **Settings → Alerts**, tick **Pop up an alert in this browser when something new
needs you**, and say yes when the browser asks. Each new notice then pops up, even while the Pleni
tab is in the background. Use **Send a test alert** to try it. Pop-ups work in desktop browsers
such as Edge, Chrome and Firefox, only at a `localhost` or `https` address. The choice is kept in
that browser only.

## Work with a session

These buttons work on the Windows computer that runs Pleni. You can click them there, or from any
signed-in phone or laptop. They are off in the demo.

### Send a message to a session

Click a main Claude Code session or Codex thread, open the **Chat** tab in its side panel, type a
message, and choose **Send** (or press Ctrl+Enter). Pleni runs the session's own program once, in
the background, and hands it your message. The answer shows in the Chat tab like any other turn.

<p align="center"><img src="https://raw.githubusercontent.com/Seckcey/pleni/main/docs/assets/pleni-chat.png" alt="A Claude Code session's side panel in the demo, on its Chat tab: the last message to it and its answer, then a Message box with a message typed in and a Send button." width="760"></p>

- **It waits its turn.** Pleni never sends to a session that is working, or that is open in a
  window, the Claude desktop app, VS Code, the Codex app, or another program. The Chat tab says why
  when it cannot send yet.
- **It reads and answers.** A sent message may read files and answer, but not change files. To let
  it change files in its folder too, set `"send": { "mode": "edit" }` in Pleni's `settings.json`.
  What the session's own settings forbid stays forbidden either way.
- **Your message stays private.** It goes to the program on its standard input (a private pipe),
  never on a command line. Pleni's record, `sent.jsonl`, says only when, to which session, and how
  the turn ended, never what you wrote.
- **It uses your plan,** like typing the message yourself.

### Answer questions from Pleni

A Claude Code session sometimes stops to ask you something: a question with choices, a plan to
approve, or "may I run this command?". Pleni can show those to you, so you answer in your browser.

1. Open **Settings → Orchestrator**. Under **Answer questions**, choose **Connect Pleni to Claude
   Code**. Pleni adds two hooks to Claude Code's settings file. A hook is a small command that
   Claude Code runs at certain moments. Pleni keeps a copy of the file first and changes nothing
   else in it.
2. Click a Claude Code session on the map. In its side panel, under **Manage**, tick **Answer its
   questions in Pleni**.
3. When it asks, the question shows under **Needs you**. Pick the answer, approve the plan, or
   allow or deny the tool. **Answer in the session instead** gives it back.

<p align="center"><img src="https://raw.githubusercontent.com/Seckcey/pleni/main/docs/assets/pleni-answer.png" alt="A Claude Code session's side panel in the demo, with two questions waiting: one with choices and an Other box, and a plan with Approve the plan, Keep planning, and Answer in the session instead buttons." width="760"></p>

- **Nothing waits forever.** After the time you set under **Hold a question for** (10 minutes at
  first), the session asks in its own window again.
- **Other sessions are not held up.** For every session you did not switch on, Pleni answers "no
  decision" at once, and Claude Code asks there as before.
- **The hooks talk only to this computer.** They call Pleni on `127.0.0.1` with a secret. If Pleni
  is closed, Claude Code shows a short "hook error" line, then asks in its own window. **Disconnect**
  takes Pleni's hooks out again.
- Codex threads cannot ask Pleni yet.

### Open a session in PowerShell

Click a Claude Code session or a Codex thread, and choose **Open in PowerShell** under **Manage** in
its side panel. A new PowerShell window opens in that session's folder and runs `claude --resume <session id>`, or
`codex resume <thread id>` for Codex. You see the whole conversation, and what you type goes to
that session.

- **One window per session.** If the session is busy in another window or program, Pleni says so
  and opens nothing. Two windows would mix up its messages.
- **Helpers.** A Claude Code helper works inside the session that started it, so its button opens
  that session. Each Codex helper has a thread of its own, so you can open it directly.
- **Relay workers.** A Claude Code or Codex worker that the relay started opens once it has
  finished, so you can ask what it did. Grok and Antigravity CLI sessions have no button: Pleni
  only watches them.
- **Desktop and VS Code sessions stay there.** Pleni asks you to open them in that app.
- You need the `claude` or `codex` command to work in PowerShell.

### Start a new agent

Click a Claude Code session or Codex thread, and choose **New agent here…** under **Manage** in its
side panel. Pick **Claude Code** or **Codex**, type a name such as `Sergeant 3`, and choose **Start in PowerShell**. A new window
opens in the same folder and runs `claude --name <name>`, or `codex`. Type the first message
there. Pleni sends it nothing.

## Live GitHub status

Pleni can show each pull request's checks and reviews on the **Pull requests** page, and merge one
for you. It is off until you turn it on, because it reaches the internet. Pleni does not talk to
GitHub itself: it asks the GitHub CLI (`gh`) on your computer, with your own gh sign-in.

1. Install gh from [cli.github.com](https://cli.github.com/), then run `gh auth login`. If Pleni is
   running, start it again from a new terminal so it can find gh.
2. In Pleni, open **Settings → Sources**. Under **GitHub**, tick **Ask GitHub about pull
   requests**. To merge from Pleni too, tick **Show the Merge button** and pick **How to merge**.
   Then choose **Save settings**.
3. Open **Pull requests**. Each one says how it stands, such as **Checks pass**, **Needs a review** and
   **Ready to merge**. **Refresh** asks GitHub right away.

Pleni asks about once a minute, and only while the page is open. **Merge** works only when every
check passes and GitHub says the pull request is ready. Pleni asks you first, then checks once more
that nobody pushed since you looked.

## Models

**Settings → Models** shows which model and effort your Codex and Claude Code agents start with,
and lets you change them:

- **Sergeants and new threads:** what a new session starts with. The relay wakes Codex agents with
  them too.
- **Workers:** what a worker gets when the session that starts it does not pick.
- **Worker types:** kinds of workers a session can pick by the job, each with its own model.
  **Add a worker type** makes one.

Pick what you want, then choose **Save to Codex** or **Save to Claude Code**. Pleni changes only
the model and effort lines, and saves a copy of the old file first, in the `backups` folder next to
its settings. If the file changed since you looked, Pleni changes nothing and shows you what it
says now. To stop Pleni from changing them, untick **Let Pleni change the models Codex and Claude
Code use**.

## Where it looks

Pleni finds the usual folders on its own. You can change them in **Settings → Sources**.

| What it reads                        | Usual folder                                                                                            | Change it with      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------- |
| Claude Code sessions and helpers     | `~/.claude` (on Windows, `C:\Users\<you>\.claude`)                                                      | `CLAUDE_CONFIG_DIR` |
| Session names from the Claude app    | Windows: `%APPDATA%\Claude` · macOS: `~/Library/Application Support/Claude` · Linux: `~/.config/Claude` | Settings            |
| Codex sessions and helpers           | `~/.codex` (on Windows, `C:\Users\<you>\.codex`)                                                        | `CODEX_HOME`        |
| Grok sessions                        | `~/.grok` (on Windows, `C:\Users\<you>\.grok`)                                                          | `GROK_HOME`         |
| Antigravity CLI sessions and helpers | `~/.gemini/antigravity-cli` (on Windows, `C:\Users\<you>\.gemini\antigravity-cli`)                      | Settings            |
| Antigravity desktop app sessions     | `~/.gemini/antigravity` (on Windows, `C:\Users\<you>\.gemini\antigravity`)                              | Found with the CLI  |
| Your mailboxes                       | In a clone: `./mailboxes/hq` and the four lab boxes it lists. With `npx pleni`: none until you name one | `settings.json`, with `npx pleni` only |

Antigravity keeps its files in two folders: `~/.gemini/antigravity-cli` for the command-line tool
(CLI), and `~/.gemini/antigravity` for the Antigravity desktop app. Pleni reads both. If you move
one folder in Settings, Pleni looks for the other one right beside it. It reads them the same safe
way, read-only, and never opens your login.

Pleni shows sessions that were active in the last 24 hours. You can change that in
**Settings → Basics**.

Pleni keeps its own settings in one file, `settings.json`:

| System  | Folder                                                           |
| ------- | ---------------------------------------------------------------- |
| Windows | `%APPDATA%\pleni`                                                |
| macOS   | `~/Library/Application Support/pleni`                            |
| Linux   | `$XDG_CONFIG_HOME/pleni` (if that is not set, `~/.config/pleni`) |

| Setting it from the terminal | What it does                             |
| ---------------------------- | ---------------------------------------- |
| `PLENI_PORT`                 | The port to use (the usual one is 8790)  |
| `PLENI_HOME`                 | The folder for Pleni's own settings file |
| `CLAUDE_CONFIG_DIR`          | Where Claude Code keeps its files        |
| `CODEX_HOME`                 | Where Codex keeps its files              |
| `GROK_HOME`                  | Where Grok keeps its files               |

## Privacy and safety

- **It reads, and writes very little.** Pleni writes its own settings folder and its own
  `./mailboxes/` folder. It writes anywhere else only when you click:
  - **Dispatch task** and the Task Inspector change files only inside `tasks/<TASK-ID>/` of a
    mailbox.
  - **Save to Codex** or **Save to Claude Code** on the [Models](#models) page, after a copy.
  - **Connect** for [Answer questions](#answer-questions-from-pleni) adds Pleni's two hooks to
    Claude Code's settings, after a copy. **Disconnect** takes exactly those out.
- **It starts programs only when you click.** **Start relay** runs the relay. **Enroll HQ
  workflow** runs `codex` to make HQ's two threads, then the relay. **Check AI tool CLIs** runs each
  tool's version and login check. **Open in
  PowerShell** and **New agent** open a window that runs `claude` or `codex`. **Send** runs the
  session's program once, hidden, with your message. **Explorer…** opens a Windows folder window.
  It never stops one of your sessions.
- **No API keys.** Relay workers start with the API key settings taken out of their environment,
  so they use your plans. Pleni reads no login keys.
- **No telemetry.** It makes no network calls of its own and sends no data about you or your work.
  The only ways out are the GitHub CLI, for [Live GitHub status](#live-github-status) and the
  repository list on the Projects page, and the AI tools themselves, which the relay starts with
  your own sign-ins.
- **You choose what shows.** The page shows short bits of session text. To see only names, tools
  and states, choose **Only tool names and states** in **Settings → Basics**. Pleni never shows what
  a model was "thinking", only that it was thinking.
- **It opens only on your computer,** unless you turn on Wi-Fi access or set up Tailscale. Any
  other device must sign in. Once signed in, it can use all of Pleni's buttons and settings. Pleni's
  key never works or shows over plain Wi-Fi.

Read [docs/privacy.md](docs/privacy.md) for exactly what Pleni reads, what it shows, and what it
never does. To report a security problem, read [SECURITY.md](SECURITY.md) first.

## Open it from your phone

Pleni opens only on your own computer until you choose otherwise. There are two ways to see it on
your phone, a tablet, or another computer. Both need you to sign in once on each device.

### On your home Wi-Fi

No extra app needed. Your phone must be on the same Wi-Fi as your computer.

1. On your computer, open Pleni's **Settings → Devices**.
2. Under **Password**, type a password twice (at least 8 characters; a few words together are easy
   to remember and hard to guess), and choose **Set the password**.
3. Under **On this Wi-Fi**, choose **Open Pleni on this Wi-Fi**. The first time, Windows may ask
   whether Node.js may use the network: choose **Allow**.
4. On your phone, point the camera at the QR code Pleni shows. (Or type the address under it, such
   as `http://192.168.1.23:8790/`.)
5. Type the password and choose **Sign in**. Bookmark the page. The phone stays signed in.

If the phone cannot open the address, check that it is on the same Wi-Fi, and that Windows calls
this Wi-Fi a private network (Windows **Settings → Network and internet → Wi-Fi**, then your
network). Please keep these points in mind:

- The Wi-Fi address has no padlock (it is not HTTPS). Use it on a network you trust, like your home
  Wi-Fi, and not on public Wi-Fi.
- Pleni answers only on the home-network address you chose (it starts with `10.`, `172.16.` to
  `172.31.`, or `192.168.`), never on one the internet can reach, and only while a password is set.
  On another network, Pleni does not answer until you choose **Open Pleni here** in
  **Settings → Devices**.
- Sign in with the password there. Pleni's key does not work on the Wi-Fi address, and the Devices
  page hides it.
- Wrong passwords slow Pleni down: after 5 wrong tries it waits a minute, then longer each time.
  After 20 wrong tries in a row it stops taking the password until you turn it back on in
  **Settings → Devices**.
- **Settings → Devices** lists every device that signed in. Choose **Sign out** next to one you
  lost or no longer use.
- A signed-in device can do everything you can do in Pleni: change settings, send messages, answer
  questions, dispatch and edit tasks, start and stop the relay, merge pull requests, change models,
  and open windows on your computer.

### Anywhere, with Tailscale

[Tailscale](https://tailscale.com/) links your own devices together privately, so this works away
from home too.

1. Install Tailscale on your computer and your phone (or laptop), and sign in to the same account
   on both.
2. Start Pleni on your computer.
3. On your computer, run:

   ```sh
   tailscale serve --bg 8790
   ```

   Tailscale prints a web address for your computer, such as `https://my-pc.tail1234.ts.net`.
4. Open that address on your phone. The first time, Pleni says it does not answer for it yet.
5. On your computer, open Pleni's **Settings → Devices**. Under **Turned away lately**, choose
   **Allow** next to your phone's visit. Pleni adds the address and your Tailscale login to its
   lists and saves.
6. Reload the page on your phone, and sign in with Pleni's password. (No password yet? Set one in
   Settings → Devices, or choose **Copy the key** there and paste the key instead.) Then bookmark
   the page.

In `settings.json`, the same thing looks like this:

```json
{
  "remote": {
    "hosts": ["my-pc.tail1234.ts.net"],
    "tailscaleUsers": ["<your Tailscale login>"]
  }
}
```

Pleni lets a request in only when both the host name and the Tailscale login are on these lists,
and the browser has signed in.

- **Never use `tailscale funnel` for Pleni.** Funnel puts a page on the open internet.
- Anyone you add can do everything you can do in Pleni. Add only yourself, or people you trust with
  full control of your computer's Pleni.
- To stop sharing, run `tailscale serve --https=443 off`.

## Pleni and Plenipo

[Plenipo](https://getplenipo.com) is a Windows desktop app that runs its own team of AI workers.
You hire roles, give the team a goal, and Plenipo starts the workers, checks their permissions,
and keeps a record of what they did.

Pleni is a separate, simpler edition. It works with the AI tools you already use and the plans you
already pay for: it shows your OpenAI Codex, Claude Code, Antigravity Gemini and Grok Build
sessions on Windows, macOS or Linux, and on Windows its relay manager can run a mailbox team for
you. You can use either one, or both. Both are made by 8 West Ventures, LLC.

## What comes next

Today Pleni maps four AI tools, sets up a mailbox workspace and runs its relay, sends and inspects
tasks, groups sessions by project, counts tokens, shows your pull requests, sends a session a
message, answers a Claude Code session's questions, changes the models your agents use, and lets
you do all of it from your phone once signed in. Next: answering Codex threads from Pleni, and
checking the Claude desktop app with Answer questions. The design is in
[docs/proposals/reply-and-send.md](docs/proposals/reply-and-send.md).

These are plans, not promises. Ideas are welcome in
[Discussions](https://github.com/Seckcey/pleni/discussions).

## Help make Pleni better

Good first steps are a bug report that someone else can repeat, a clearer sentence in these
docs, or a fix to a confusing screen.

- Read [CONTRIBUTING.md](CONTRIBUTING.md). Before you send a change, run `npm test` and
  `node scripts/check.js`.
- [Get help](SUPPORT.md) or [ask the community](https://github.com/Seckcey/pleni/discussions).
- [Report a bug](https://github.com/Seckcey/pleni/issues/new?template=bug_report.yml).
- Read [the architecture](docs/architecture.md) to see how Pleni works inside.
- **Security problem?** Read [SECURITY.md](SECURITY.md). Do not post the details in public.

## License

Pleni is **source-available** under the [Elastic License 2.0](LICENSE). In short: you may read,
run, change, and share it. You may not offer it to others as a hosted or managed service, or
remove its notices. The [LICENSE](LICENSE) file is what counts; see also [NOTICE](NOTICE).

© 2026 8 West Ventures, LLC.
