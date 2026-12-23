# Changelog

All notable changes to Pleni are listed here, newest first. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and version numbers follow
[Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- **Start relay on a slow computer.** Pleni waited 8 seconds, then said the relay had stopped, even when it
  was still starting. Now it waits up to 30 seconds, says when a relay is still starting, and answers
  sooner when one really stopped.

## 0.5.0 (2026-12-23)

A new look for every page, built for watching: the map fills your screen, says who needs you, and
stays easy to read with hundreds of sessions.

### Added

- **Updates beside the map (`U`).** Who **Needs you**, then the newest hand-offs between your
  sessions, on the map, in a pop-out and in full screen. It takes the place of **Stream** and of the
  Needs you list above the map.
- **Find (`Ctrl+K`, or `⌘K` on a Mac).** Type a few letters of a session, a project, a page or an
  action, and press Enter to go there. It finds quiet sessions too.
- **Keys.** `N` goes to the next one that needs you, `/` goes to the filter of the page you are on,
  and `?` lists every key. You can turn the single-key ones off in that list.
- **Tree or Columns, and Reset the map.** Two layouts in the map's **View** menu: a tree that runs from
  left to right, or columns with everyone under the one they report to, which show larger in a small
  window. When a tree gets too small to read well, a button offers columns. **Reset the map** brings
  the regular map back.
- **A look without a click.** Rest the mouse on a small tile, and a preview shows what it says in
  full. The lines from that tile up to you light up at the same time.
- **Filter boxes** on the List and on Activity, and Activity has buttons for work handed out, reports
  back and errors.
- **Grok Bot.** Pleni now shows Grok Bot's sessions too, read-only, from the files its desktop app
  keeps. It never opens the app's cookies, secrets or login files.
- **More kinds of hidden workers.** Pleni finds AI workers that a session starts through helper
  scripts, wrapper scripts or several commands at once, and links them to the session that started
  them.

### Changed

- **The map fills the window.** Names keep a size you can read when you zoom out, and a tile slides to
  its new place when the team changes. On a very big screen everything is drawn larger, so you can read
  it from further back.
- **Easier tiles.** Wider and shorter, with a solid edge in the AI lab's color, the time in the
  corner, and the state as a colored dot and a word. Every tile still says who started it.
- **The side panel stands beside the page** on a wide window, so you can click from tile to tile. News
  comes first, and the buttons that change something are together under **Manage**.
- **Full screen** hides the row of buttons until the mouse goes to the top edge.
- **List:** a heading for each project with its counts, helpers indented under the session that
  started them, and a click anywhere on a row opens it.
- **Projects, Tasks, Pull requests and Settings** use the same calm style. In Settings, the groups and
  the find box stay in sight, and the Save row shows only when something changed.
- **On a phone,** the map is one column of full-size tiles, List rows are cards, and the page links
  scroll sideways. Small links and buttons are easier to press with a finger.
- **The setup guide** goes away by itself once there is a project and a first task. You can hide it,
  or bring it back from the map's **View** menu.
- **First run, sign-in and a lost connection** say what to do next. When Pleni cannot be reached, the
  map dims, so an old picture is not taken for a live one.
- **The relay's Claude workers** use Opus 5.6 unless a task says otherwise.
- **The relay checks for more stray orders files.** An AI tool reads some files as standing orders. The
  relay will not wake an agent when such a file, one that is not the agent's own, is in its folder or a
  folder above it. It now also looks for `.claude\CLAUDE.md` and `.claude\rules` (Claude Code), and for a
  `GEMINI.md` in your home folder (Gemini CLI). The alert names the file to move.

### Fixed

- **Codex sessions that went missing.** Pleni's reader could hang on a bracket inside a saved helper
  call, then drop the rest of that session.
- **Sessions that looked quiet while they worked.** On Windows, a file that a tool keeps open can show
  an old time. Pleni now sees that it is still being written.
- **No warning for an AI tool you do not have.** Every page said "could not be read" for each tool that
  was not on your computer. Now Pleni warns only about a folder you typed in Settings, or one that was
  there before.
- **Arrows in mailbox hand-offs** point the right way: down for work handed out, up for a report.
- **Short Windows folder names in relay messages.** A mailbox in a folder with a short name, such as
  `ADA~1`, lost its `~` in the relay's messages to Codex, so the path did not work.
- **No lost tasks with `npx pleni`.** The relay comes only with a clone, but a copy from npm still made
  mailboxes inside its own folder, where the next update deletes them, and it forgot a mailbox folder
  you had chosen. Now it makes none and keeps your choice. The page says how to get the relay.

## 0.4.0 (2026-12-14)

Pleni 0.4.0 turns Pleni into a full live radar for every visible session and every hidden sub-agent
or background CLI worker it spawns across OpenAI Codex, Claude Code, Antigravity Gemini and Grok
Build — with optional Watch-only mode, full-screen monitoring, live hand-off inspection, collision
warnings, and a built-in four-lab subscription workspace and relay.

### Added

- **True full-screen map and full-bleed pop-out.** Pop-out map windows (`#/map?popout`) now fill
  the whole window, and **Full screen** (the header button, the map button, `F`, or `F11`) expands
  the map canvas across the entire monitor (`100vw × 100dvh`) with a small top-right note (`Press
  Esc to exit full screen`).
- **`Started by …` lineage and stronger chain-of-command linking.** Every session and helper tile
  now shows which session spawned it (`Started by …` in Detailed, `From …` in Compact), highlighted
  in amber when a tile sits outside its starter's chain or when a headless worker's starter is
  unknown. The drawer's **Details** tab adds a clickable **Started by** link, and drag/Reports-to
  puts the spawner first as `Started it`. Shell spawn parsing now strips Bash heredocs, unwraps
  subshells, prefers live listed leads over archived leads, matches worktree subdirectories, keeps
  up to 120 spawns per lead, and scans up to 32 MiB before the 4 MiB tail on long Claude Code and
  Codex transcripts so earlier worker launches stay linked.
- **Background and `--ephemeral` CLI worker nodes.** Cross-tool CLI launches (`codex exec`,
  `claude -p`, `agy -p`, `grok -p`, `runcodex*.sh`, Codex code-mode helpers, and Antigravity
  `run_command` background tasks) stay open across background task IDs/PTYs until completion, and
  `--ephemeral` or not-yet-indexed runs show as read-only live helper tiles under their lead.
- **Same-folder collision warnings.** When two active working non-read-only sessions from different
  chains share the exact same tidied folder, Pleni flags both with a **Same folder** (`Conflict` in
  Compact) tile badge and a warning banner with clickable session links in the drawer, keeping all
  raw folder paths strictly server-side.
- **Watch-only mode.** Turn on **Watch-only mode** (`settings.watchOnly`) in **Settings → Basics**
  to hide Tasks, the setup guide, Dispatch, Chat, Open in PowerShell, New agent, Answer questions,
  and PR Merge buttons when you only want to watch your sessions and spawned helpers.
- **Clickable `+N quiet` expansion, Focus this chain, and Map search (`/`).** Click any `+N quiet`
  tag to expand just that parent's quiet helpers in Working mode (`Hide N quiet` folds them back).
  Click the crosshair **Focus this chain** button in any tile's drawer to spotlight its ancestors
  and spawned helpers, or press `/` to filter the map live (matching quiet helpers pop into view
  automatically).
- **Clickable Hand-off Inspector.** Click any connecting line between two tiles (or any live flow
  chip above the map) to open a popover showing clickable From → To links, latest work handed down,
  latest report coming up, and recent messages between those two tiles.
- **Elapsed runtime pill, retry counter, and Unplaced workers tray.** Working sub-agents show a
  live runtime badge (turning amber past `alerts.stoppedMinutes`), repeated sibling runs on the same
  branch/slice show a round counter (`2/3 runs` / `×3`), and unlinked headless/off-chain workers
  collect in an **N unplaced** tray with one-click **Move under `<lead>`** (with Undo).
- **Drawer chain breadcrumb and parent helper rollups.** Every drawer shows a clickable
  chain-of-command breadcrumb (`You › Project › Coordinator › Lead › Helper`). Parent sessions show
  a helper rollup chip on their tile and a **Spawned helpers** rollup and list in the Now tab.
- **Live Spawned-Agent Ticker (`Stream`).** A collapsible right-side **Stream** panel docked inside
  the map canvas (toggleable from both the Map toolbar and the full-screen controls) shows live
  **Needs you** notices and the newest spawn, report, message, and error events with model pills.
- **Extra read-only Claude Code folders (such as `~/.claude-api`).** Pleni automatically reads
  `~/.claude-api` (or custom folders configured in Settings → Sources / `PLENI_CLAUDE_ROOTS`) as
  strictly read-only accounts (`Console (API credits)`), keeping token and API USD cost totals
  separate from your Ultra plan and never opening or messaging sessions in those folders.

- **A four-lab subscription workspace.** Pleni now covers OpenAI Codex, Claude Code, Antigravity
  Gemini and Grok Build. When you run Pleni from a clone, it keeps a `./mailboxes/` folder ready
  with five mailboxes: `hq` (the planner) and one for each lab (`codex`, `claude`, `antigravity`
  and `grok`). It copies the relay's files into each one and writes each relay's settings for you.
  **Settings → Orchestrator** shows each relay's state (running, stopped, or halted) and has
  **Start relay**, **Stop relay** and **Clear halt**. You pick the model and effort of HQ's
  planner and coordinator there too. Workers use your own plans: Pleni takes the API key settings
  out of their environment first, so they never run on a pay-per-use key.
- **Enroll HQ workflow.** One click in **Settings → Orchestrator** (Windows only) makes HQ's
  Codex planner thread and coordinator thread if they are missing, each in a folder of its own, so
  the coordinator reads only its own orders. Then it signs both threads up with the relay, clears
  any halt, and starts HQ's relay.
- **Check AI tool CLIs.** A new button in **Settings → Orchestrator** checks `codex`, `claude`,
  `agy` and `grok`. For each one it shows whether it is installed, its version, and whether you are
  signed in on your plan, with the API key settings taken out first. It also shows the commands to
  sign in and to update, each with a **Copy** button. Pleni does not run those commands.
- **Antigravity: the desktop app and the CLI.** Pleni now reads both of Antigravity's folders:
  `~/.gemini/antigravity-cli` for the command-line tool (CLI) and `~/.gemini/antigravity` for the
  Antigravity desktop app. If you move one in Settings, Pleni looks for the other beside it. Both
  follow the same safe rules: read-only, and never your login, settings or databases. If no file
  names a session's folder, Pleni uses the folder in that session's tool calls.
- **Lab colors.** Each lab has its own color on the map: Claude Code is orange, OpenAI Codex is
  emerald green, Antigravity Gemini is blue and Grok Build is violet-magenta. The color shows on
  AI tool tiles, lab relay tiles, sessions and helpers. HQ's relay, the Pleni relay, has a purple
  dashed edge.
- **Detailed and Compact map cards.** A **Detailed / Compact** switch picks the card size, and
  Pleni remembers your choice. Compact cards fit many more agents on the screen. Each card shows a
  repo badge: the repository or project folder that session works in, and its branch in Detailed.
- **Working view hides quiet sessions after 5 minutes.** In **Working**, a session that has done
  nothing for 5 minutes hides on its own, and its parent shows a small **+N quiet** tag. **Everyone**
  shows them all.
- **Task worktree links.** A task tile with a worktree (a second working folder of a Git
  repository) shows a **Worktree** line. Click the path to open the Task Inspector on the worker's
  report, `W1-report.md`. **Copy path** copies the folder's path.
- **A fuller Task Inspector.** It now shows the task's **Folder**, **Worktree** and **Branch**, and
  tabs for the worker's report (`W1-report.md`) and log (`W1.log`). If the worker also wrote an
  error log, `W1.log.err`, Pleni adds it to the end of the `W1.log` tab under an "Errors" line, so
  you see it in one place.
- **Bulk delete for tasks.** Tick the tasks you want gone (or choose **Select all** or **Select
  open**), then **Delete selected**, and confirm. Pleni removes each chosen task's folder.
- **Dispatch task and the Task Inspector.** **Dispatch task** writes a new task, with the lab, the
  worker type, model, effort, priority and project folder you pick, into the mailbox you choose.
  The Task Inspector edits a task, marks it Done, cancels it, reopens it, or deletes it. Every
  change stays inside that task's own `tasks/<TASK-ID>/` folder.
- **A project can hold several folders and GitHub repositories.** On the Projects page, a project
  has a list of folders on your computer and a list of GitHub repositories, up to 20 of each, so a
  product made of several apps can be one project. Each can have a short name. A session belongs to
  the project when it works in any of its folders. Pick a folder with the built-in **Browse…**
  window (or **Explorer…** on Windows), and a repository with **Pick repo…**, which lists your
  GitHub repositories. Old projects with one folder and one repository keep working.
- **Better Pull requests.** The **Pull requests** page now lists the repositories of your sessions
  and of your projects, with **Project**, **Repository** and **Show** filters, a **GitHub** menu
  (open the repository, its branches, its checks, or a new pull request), and chips for the agents
  working on each pull request or branch. Closed and merged pull requests sit in a **Recent
  merged & closed** list. When Live GitHub status is off, a signed-in device can turn it on from
  the page.
- **Antigravity CLI sessions.** Pleni shows your Antigravity CLI (`agy`) sessions and the helpers
  they start, on the map, in the List and in each session's side panel. It reads only each
  conversation's log and two small lists that say which folder it works in, and it never shows what
  the model was thinking. When Antigravity has waited more than 15 seconds for you to allow a tool
  or answer a question, the session shows under **Needs you**. Its files hold no token counts, so
  its Usage card says so. Like Grok, it is watch-only in Pleni: no button sends it anything.
- **A coordinator in Codex or Gemini CLI.** The mailbox relay can wake a Codex thread or a Gemini
  CLI session as a project's coordinator, not only a Claude Code session. You pick the tool when
  you sign the coordinator up (`-Enroll -Tool codex` or `-Enroll -Tool gemini`), and Pleni shows it
  under that tool. It works in a folder of its own, with strict limits on what it may write and
  run. Gemini CLI costs money for every turn, so also set `model.maxSessionTurns` in your own
  Gemini settings. See "A coordinator in Codex or Gemini CLI" in the relay's README.
- **Start requests.** A Codex or Gemini CLI coordinator cannot run the worker launcher itself. It
  writes a small file, `W<n>-start.md`, beside the worker's brief, and the relay checks it and
  starts the worker. Each version of a request runs once, at most 12 workers start a day, and a
  refusal comes back to the coordinator as a note.
- **A guard on the relay's own files.** While a Codex or Gemini CLI coordinator is signed up, or
  start requests are on, the relay halts and tells you in plain words when its scripts, settings or
  records change and it did not make the change. Stop the relay before you change a setting.
- **Relay workers in Codex, Gemini CLI or Antigravity CLI.** The coordinator can start a worker in
  one of those tools, not only in Claude Code. Each stays off until you add it to `worker_tools` in
  the mailbox's `bin\relay-settings.json`, and each has a daily limit. Read the relay README's part
  on Antigravity workers first: Google's consumer terms may not allow running Antigravity CLI from
  other programs. A worker's run note names its tool, and Pleni shows the worker under that tool.
- **HQ and project mailboxes.** When a mailbox is an HQ (one planner for several projects), Pleni
  also reads the project mailboxes it lists, at most 20. The map shows you, then the orchestrator,
  then HQ's relay and a tile for each project with its relay, coordinator and workers under it. The
  Tasks page groups tasks by project, HQ first.

### Changed

- **Pleni now watches four AI tools.** OpenAI Codex, Claude Code, Antigravity and Grok Build. The
  README, the docs and the page's description now say so.
- **Relay workers in Codex skip your own Codex settings and rules, and have no web search.** A
  Codex worker, and a Codex coordinator, now start Codex without your `config.toml` and your
  command rules. So your extra folders, MCP servers (add-on tools), hooks (commands Codex runs by
  itself at set moments) and command rules do not apply. The relay still passes on your model, your
  sign-in store and your Windows sandbox (a locked box that limits what a program may touch). A
  Codex worker's effort is `-Effort`, or `xhigh` when none is given. Codex's own web search is off.
  This needs a Codex command line from April 2026 or newer. Set up Codex's Windows sandbox first.
- **The relay keeps running on Windows.** Pleni starts each relay in a hidden Windows PowerShell
  window that stays open, waits up to 8 seconds for the relay's files, and says so in Settings if a
  relay does not stay running. Worker folders with spaces or commas in their paths now work.

### Removed

- **Kimi Code and Gemini CLI sessions, and the Cloud page.** Pleni no longer reads Kimi Code or
  Gemini CLI sessions, and no longer has the Cloud page for Codex cloud tasks. Pleni now follows
  the four labs above. The relay can still use Gemini CLI as a coordinator, agent or worker.

## 0.3.0 (2026-11-02)

Your phone can now open Pleni on your home Wi-Fi, without Tailscale, and every device signs in
with a password you set, instead of a long key. Away from home, the password works through
Tailscale.

### Added

- **A password for Pleni.** Set it in **Settings → Devices** on your computer. Another device
  signs in by typing it, and the browser can remember it. Pleni keeps only a scrambled form of the
  password (an scrypt hash), never the password itself. The key still works too.
- **Each device gets a pass of its own.** **Settings → Devices** lists the devices that signed in,
  when, and when each was last used. **Sign out** ends one device's pass at once; **Sign out every
  device** ends them all. Another device can also sign itself out.
- **Open Pleni on this Wi-Fi.** Off until you turn it on, and only while a password is set. Pleni
  then also answers on your computer's address on that network (a home-network address that starts
  with `10.`, `172.16.` to `172.31.`, or `192.168.`), never on one the internet can reach. On
  another network, such as a café's, your computer has another address, and Pleni does not answer
  there until you choose **Open Pleni here**. Settings shows the address and a QR code to scan with
  your phone's camera. Pleni prints the address when it starts (`On this Wi-Fi:`), and `--url`
  shows it. Pleni's key does not work on the Wi-Fi address, which has no padlock; the password does.
- **Wrong passwords slow Pleni down.** After 5 wrong tries in a row it waits a minute, then 2, 4,
  8, 16 and at most 30 minutes. After 20 it stops taking the password until you turn it back on at
  your computer. A restart resets neither the count nor the wait.

### Changed

- The sign-in box asks for the password ("Sign in to Pleni"). It still takes the key, or a pasted
  sign-in link.
- Only the computer that runs Pleni can change who may open it: the Tailscale lists, Wi-Fi access,
  the password, and the signed-in devices. Before, a device that came in through Tailscale could
  change the Tailscale lists in Settings.
- Pleni checks where a request really comes from, not only the address it asks for, before it
  treats it as "this computer". A request from another device can never act for this computer.

## 0.2.0 (2026-10-22)

Pleni can now act when you ask, not only watch. Each action happens only when you click, and only
on the computer that runs Pleni: send a session a message, answer a Claude Code session's
questions, plans and permission prompts, roll a long session over, start a new agent, open a
session in PowerShell, bring a cloud session here, change your agents' models, and merge a pull
request. The buttons are off until you turn them on in Settings. Without them, Pleni only reads,
as before.

### Fixed

- The × on a "Mail for you" notice now hides it. Before, Pleni refused it.
- Agent mail now lights lines on the map that it did not before: mail between you and an agent
  lights the line between your tile and theirs, and when the relay wakes an agent for its mail, the
  line from the relay to that agent lights up and the Activity view says "Relay woke <agent>". The
  Working view shows the relay while one of its lines is lit.
- The mailbox relay now waits while any Claude Code window has the coordinator open, also a window
  whose command line does not name the session, such as one started with `claude --name` or by
  Roll over. It finds those in Claude Code's own list of running sessions. Before, it could wake
  the coordinator while such a window was open, and two programs writing one session mix up its
  messages. `-Status` now says when a window has the coordinator open. Update the relay copy in
  your mailbox to get this. Roll over's last step now says you may keep the new window open.

- Pleni's address no longer changes on its own. Pleni used to make a new key whenever it could not
  read its key file, even for a moment, and that broke every bookmark. Now it makes a key only the
  first time it starts, or when you ask with `--new-key`. It tries a busy key file again for about
  ten seconds, and if the file still cannot be read, or is damaged, it stops with a message instead.
- A coordinator that was moved under its planner (by dragging it, or with Reports to) now stays
  below the relay, so the map shows planner → relay → coordinator → its workers.
- A relay that halted itself (it writes the reason into `state.json`) now shows as halted. Before,
  Pleni saw a halt only from a `STOP` file.

### Added

- **Answer questions** (off until you choose Connect in Settings → Buttons, this computer only): a
  Claude Code session's question, plan to approve, or permission prompt can wait in Pleni, under
  Needs you and on top of its side panel, where you pick an answer, approve the plan or ask it to
  keep planning, or allow or deny the tool. Connect adds Pleni's own two hooks to Claude Code's
  `settings.json` (after a copy, nothing else changed); Disconnect takes them out. Pleni holds a
  question only for a session you switch on ("Answer its questions in Pleni" in its side panel) and
  for messages Pleni sends, and only for the time you set (10 minutes at first); every other
  question goes to the session's own window as before. A plan or a permission prompt also shows in
  the session's window; answer it in either place, and Pleni takes its card away within a few
  seconds when you answer it there. A message sent with Pleni runs with no window, where Claude Code
  asks no questions and shows no plans, so only its permission prompts come, with **Also change
  files in its folder**. If Pleni is closed, Claude Code shows a short "hook error" line and asks in
  its own window. The hooks reach Pleni only on this computer, with a secret Pleni keeps in
  `hook-key`. Checked with Claude Code 2.1.307 in a real window.
- **Send messages** (Windows, off until you turn it on in Settings → Buttons): a main Claude Code
  session or Codex thread gets a **Chat** tab in its side panel, with the conversation and a message
  box. Pleni sends what you type as one turn of that session, run in the background
  (`claude -p --resume` or `codex exec resume`), and the answer shows there. The message goes to the
  program on its standard input, never on a command line. Pleni never sends to a session that is
  working, or open in a window, an app or another program, and only on the computer that runs it.
  A sent message may read files and answer; **A sent message may** can also let it change files in
  its folder. Pleni keeps no copy of the message: `sent.jsonl` in its own folder says only when, to
  which session, and how the turn ended. A few messages a minute, three turns at once at most.
- **Who chose a worker's model and effort:** when the sergeant that started a Claude Code worker did
  not choose its model or its effort, the map, the List and its side panel now show "(default)"
  after it, such as "Sonnet 5.5 · max effort (defaults)". Its Details tab shows its worker type and
  who chose them. A worker with no effort chosen runs at its sergeant's own effort, which is why a
  sergeant at max effort gave every worker max.
- **Coordinator order 13:** the coordinator's standing orders (`relay/COORDINATOR.md`) now ask
  Sergeant Claude Code to choose a model and an effort for every worker, from a table by kind of
  work, and the worker brief has a line for them. Claude Code tells a sergeant to set a worker's
  effort only when its orders ask, so without this it never does. Add the new order to the end of
  your mailbox's own `CLAUDE.md`, and the new line to your own worker brief (relay README, "Update
  the relay in a mailbox"). Do not copy `COORDINATOR.md` or the templates over your mailbox's
  files: an earlier version of that README said to, and that loses what your mailbox added over
  time.
- **Claude Code on the Models page:** see and change the model and effort Sergeant Claude Code
  starts with (Claude Code keeps an effort for each model, where `/effort` keeps it), the model a
  worker gets when its sergeant does not pick, and Claude Code worker types (agent files). The
  menus offer Claude Code's short names (Fable, Opus, Sonnet, Haiku), which always point at its
  newest models. **Save to Claude Code** keeps every other setting in `settings.json`, after Pleni
  keeps a copy of the old file. The page also warns when a setting such as `ANTHROPIC_MODEL` wins
  over what it sets.
- A **Models** page (Settings → Models): see and change the model and effort your Codex agents
  start with. Sergeants and new threads get one model and effort; workers get theirs when their
  sergeant does not pick; and **worker types** let a sergeant pick a model by the kind of work.
  The menus list the models Codex offers you, so new models show up on their own, and each effort
  menu lists only what its model takes. Changing them is off until you turn it on. **Save to
  Codex** changes only those lines in Codex's settings file, on this computer, after Pleni keeps a
  copy of the old file in its own `backups` folder.
- A **Mail** page: read every message between you and your agents in full, newest first, with the
  new ones marked and the PowerShell command that answers each one. **All mail** shows the mail
  between your agents too. **Mark all as read** changes only what Pleni shows; the mail files stay
  where they are. A "Mail for you" notice opens it.
- Agent mail, in the mailbox relay: agents send each other messages by name with
  `bin\agent-mail.ps1` (`-Send`, `-Read`, `-Wait`, `-List`), and `bridge-relay.ps1 -EnrollAgent`
  wakes an agent's Codex thread when mail waits for it. This does the job of the Codex app's
  messages between threads (`send_message_to_thread` and `wait_threads`), so a Colonel and its
  Sergeants can work with the app closed. Off until you enroll an agent. Update the relay copy in
  your mailbox to get it.
- Pleni shows agent mail: a line lights up between two tiles when mail goes from one to the other,
  a tile says "N new messages" when mail waits for it, the Activity view lists each message, and
  mail for you shows under Needs you. A tile's side panel says whether the relay wakes it for mail,
  and gives the PowerShell commands to read your mail and answer it. Pleni sends no mail.
- Live GitHub status (off until you turn it on in Settings → Sources): the Pull requests page shows
  each pull request's checks, reviews, and whether it can be merged, and lists other open pull
  requests. Pleni asks through the GitHub CLI (`gh`) on your computer, with your own gh sign-in,
  about once a minute while that page is open. With **Show the Merge button** on as well, an open
  pull request whose checks all pass and that GitHub calls ready gets a **Merge** button, on the
  computer that runs Pleni only. It asks you first, and GitHub refuses the merge if anyone pushed
  since you looked. This is the first time Pleni can reach the internet, so the rules in
  `CLAUDE.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md` and the privacy page now say so.
- Bring a cloud session here (Windows, off until you turn it on in Settings → Buttons): a Claude
  Code session's side panel opens a PowerShell window in its folder that runs `claude --teleport`.
  Pick one of your claude.ai cloud sessions there, and it goes on on this computer, where Pleni
  shows it. Pleni itself still sends nothing.
- New agent (Windows, off until you turn it on in Settings → Buttons): a session's side panel has
  **New agent here…**. Pick Claude Code or Codex, type a name, and Pleni opens a PowerShell window
  in that session's folder that runs `claude --name <name>`, or `codex`. You type the first
  message there; Pleni sends nothing. It refuses a name that a session on the map already has, and
  works only on the computer that runs Pleni.
- Hide a session with one click: **Hide from the map** in a session's side panel, with Undo. Roll
  over's last step offers **Hide the old session**. The counts under the Map and List titles say
  how many are hidden, and Settings → Team → Names and roles now names them, so one can be shown again.
  (#13)
- Roll over soon: a main Claude Code session or Codex thread whose memory is nearly full, whose
  history was squeezed into a summary often, or that is old gets a **Roll over soon** mark on its
  tile and in the List, with the reasons in its side panel and the numbers in its Details tab. The
  limits are in Settings → Alerts → Roll over soon. Pleni reads only token numbers and squeeze records for
  this, never message text. (#14)
- The version shows beside Pleni's name at the top of the page, and Settings says which version
  and git commit run. When Pleni was updated and started again, an open page says to reload. (#17)
- Roll over (Windows, off until you turn it on in Settings → Buttons): a session's side panel
  gets **Roll over…**, which starts a fresh session with the same name that picks up from a handoff
  note. **Ask in PowerShell** opens the old session and asks it to write `HANDOFF-<name>.md` in its
  folder; **Start in PowerShell** opens a new session there that reads the note first (Claude Code
  with `--name`; for Codex, type `/rename`). Pleni shows both messages before you click, sends
  nothing else, and works only on this computer. Each message also has a Copy button, for a
  session that is open in the Codex app or the Claude desktop app.
- Rollovers without new ids: the mailbox relay can follow a session by name. Enroll with
  `bridge-relay.ps1 -Enroll -SessionName <name>` or `-EnrollCodex -ThreadName <name>`, and when a newer
  session takes over that name, the relay wakes it instead, on its own. It only moves on to a
  session that started later, and only between turns. A Claude Code session's name is set with
  `/rename` or in the Claude desktop app; a Codex thread's name is set in Codex.
- The relay README says how to let a planner turn write to a mailbox in another folder
  (`--add-dir` in `codex_exec_args`).
- A sign-in box: a browser that does not have Pleni's key (a new device, or one that forgot it) now
  asks for the key on the page. Bookmark the plain address, `http://localhost:8790/`, and paste
  the key once. Browsers can save the key like a password.
- `--url` shows Pleni's address, your Tailscale addresses and the key, without starting Pleni.
- The mailbox relay can wake the planner's Codex thread, so the planner and the coordinator keep
  each other going without the Codex app. It is off until you turn it on with
  `bridge-relay.ps1 -EnrollCodex -ThreadId <id>`. Then each new item for the planner (a question
  that blocks the coordinator, or a handoff ready for review) wakes that thread once, with
  `codex exec resume`. It waits while the Codex app or a window has the thread open, and while a
  coordinator turn runs. It uses your ChatGPT sign-in, never an API key, and has its own daily limit
  and its own stop after repeated errors.
- More under Needs you from the mailbox: a new note for you in a `NEEDS-<NAME>.md` file, the
  relay's alerts from `.relay/alerts.md`, and a relay that is paused or halted, with what to do
  about it.
- Tell me if this stops working: tick it in a session's or the relay's side panel. A watched
  session that does no work for 15 minutes, or a relay that does not run for 15 minutes, shows
  under Needs you. Settings → Alerts changes the time.
- Pop-ups: turn them on in Settings → Alerts, and each new Needs you notice also pops up in that
  browser, even while the tab is in the background. Off until you turn it on; desktop browsers
  only.

- Relay workers you can see and open: the relay's worker launcher now saves each run as a Claude
  Code session and writes its id (`session_id`) into the run file. Pleni shows that session as the
  worker's tile under the coordinator, with its live activity, and once the run has ended, Open in
  PowerShell opens it. Runs from before this change keep their old tile.
- The mailbox relay now lives in this repository, in `relay/`. It is a separate Windows
  PowerShell program, not part of Pleni or its npm package. It wakes a coordinator's Claude Code
  session when the Codex planner writes to the mailbox, and starts worker sessions. Its folders
  and the owner's name now come from a settings file on your computer
  (`bin\relay-settings.json`), and a worker no longer starts in a folder that steps outside the
  worktrees folder. GitHub runs the relay's own test on Windows for each pull request.
- Open in PowerShell (Windows): a button in a Claude Code or Codex session's side panel opens that
  session in a new PowerShell window with `claude --resume` or `codex resume`, so you can watch it
  and type to it. Neither tool needs to be open first. A Claude Code background session opens
  live. It is off until you turn it on in Settings → Buttons, works only on the computer
  that runs Pleni, and never opens a session that another window already has open. A Claude Code
  helper's button opens the session it works inside; a Codex helper opens its own thread. A
  window closed with its X does not block the button afterwards, and a thread the Codex app
  holds says so.

- Pull requests view: for each GitHub repository your sessions work in, the branches your agents
  are on, who is on each, and links to the branch's pull request on GitHub, or to open one, plus
  the repository's pull requests, branches and checks. A session's Details tab has the same links.
  Pleni learns the repository from the `origin` address in the folder's git settings, keeps only
  the owner and name, and sends nothing to GitHub.

- Settings → Devices shows how to open Pleni on another device. It has the address to use, with
  a Copy button, and buttons to copy the key or a sign-in link, on the computer that runs Pleni.
  When Pleni turns away a phone or laptop that Tailscale brings, the device shows up there with
  **Allow**, which adds its address and login to the lists in one click. The turned-away page now
  says what to do in plain words, and Pleni prints the address for other devices when it starts.

### Changed

- Roll over keeps more: the new session starts with the old one's model and effort, and for Claude
  Code its permission mode too. The handoff request now asks the old session to copy in every
  standing instruction it follows (how to report, how to pick a model and effort, what it may and
  may not do), and the new session is told to follow them. Pleni now reads each Claude Code turn's
  permission mode for this.
- Settings is no longer one long page. It has six short groups, each behind a tab: Basics, Team,
  Sources, Alerts, Buttons and Devices. Settings most people never change are folded under **More
  choices**. **Find a setting** finds a setting by name in every group, for example "port" or
  "folder". If a field needs fixing when you save, Pleni opens its group, marks its tab with a red
  dot, and says which group it is in. An address such as `#/settings/alerts` opens one group.

## 0.1.0 (2026-10-13)

The first version, on npm as `pleni` (`npx pleni`). Pleni only watches: it never starts, stops, or
sends anything to a session.

### Added

- Grok and Kimi Code sessions show on the map, read from their own session logs, alongside Claude
  Code and Codex. A permission request still waiting after two seconds shows as "Needs you", so
  requests that a rule answers at once never do. The demo has a Grok and a Kimi Code session too.

- Dismiss a "Needs you" notice from its banner or the side panel; it comes back when something new
  happens, and the choice is shared by every device.
- Settings → Ranks by model: pick Specialist or Private for each model in use.

- Say who each session reports to: drag a tile onto another, or use the Reports to menu.
- The mailbox relay is a tile between the planner and the coordinator, and the relay's worker
  runs show under the coordinator with live lines.
- Codex workers hang under the current coordinator of their project; Codex's imported copies of
  other tools' sessions are left out.

- A chain of command in Settings: rules such as "a session whose name contains Sergeant reports to
  the newest session whose name contains Colonel", with an optional rank. The mailbox coordinator
  hangs under its planner, which can be named instead of picked by key.
- Live lines for messages Codex threads send each other (send_message_to_thread).

- Codex workers started by a coordinator now hang under that coordinator, read from Codex's
  coordinator registry, with lines when work goes down and when the worker reports back.

- "Needs you" now means a real ask: a Claude question or plan waiting for your answer, a Claude
  desktop session that its own summary marks as blocked, or a Codex request for your input. A
  session that simply finished a reply shows "Finished". Background (headless) sessions never ask.
- The map draws lines straight from you to your sessions; each tile names its folder. Folder
  tiles are still available in Settings ("Group sessions: By project folder").

- Pleni keeps its key, so its address stays the same after a restart and each phone or laptop
  signs in once. `--new-key` makes a new one.

- A live map in your browser: you, your projects, each Claude Code and Codex session, and the
  helpers (sub-agents) each one started. Lines light up when work is handed down or a report
  comes back up.
- List, Activity, Tasks, and Settings views, and a side panel with each session's recent steps.
- Reading Claude Code sessions, their sub-agents and workflow agents, and session names from the
  Claude desktop app.
- Reading Codex threads and their sub-agents, with automatic reviewers hidden unless you turn
  them on.
- An optional coordination mailbox: a shared folder of Markdown files where one session hands out
  tasks and another reports back.
- Demo mode (`node bin/pleni.js --demo`) with a made-up team, so you can try Pleni without any
  real sessions.
- Command line options `--port`, `--demo`, `--open`, `--config`, `--version`, and `--help`, and
  the `PLENI_PORT` and `PLENI_HOME` terminal settings.
- Plain, military, or company titles, a setting to hide session text, and light and dark themes.
- Opening Pleni from your phone through `tailscale serve`, only for the host names and Tailscale
  logins you list.
- Safety: Pleni listens only on `127.0.0.1`, checks every request's host name, sends strict
  security headers, makes no network calls, and writes only its own settings file.
- A new secret key each time Pleni starts, printed as part of its address (`/?t=<key>`). Session
  data and settings answer only a browser that has it, so other accounts on a shared computer
  cannot read your sessions or change your settings.
- Zero dependencies: Node.js 22.12 or newer and its built-in modules only.
- Tests with `node:test` that make their own made-up files, and checks on Windows, macOS, and
  Linux with Node.js 22 and 24.
