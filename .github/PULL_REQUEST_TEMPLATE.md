## What this changes

<!-- One or two sentences. What does this do, and why? -->

## How it was checked

<!-- Tick what you ran. Delete any line that does not apply. Never tick a check you did not run. -->

- [ ] `npm test`
- [ ] `node scripts/check.js`
- [ ] `powershell -NoProfile -ExecutionPolicy Bypass -File relay\bin\bridge-relay-check.ps1` (if I changed `relay/`)
- [ ] Tried it in demo mode (`node bin/pleni.js --demo`)
- [ ] Tried it with my own sessions (Claude Code, Codex, Grok, Antigravity CLI, or `./mailboxes/`)
- [ ] Tried it in light and dark themes, and at phone width (for page changes)

## Screenshots

<!-- Needed if anything changed on screen. Take them in demo mode, never from real sessions. -->

## Checklist

- [ ] **Plain words:** any new text a person can read uses short sentences and everyday words.
- [ ] **Privacy:** no personal names, e-mail addresses, user names, computer names, session ids,
      paths from my computer, or real session content in code, tests, docs, or screenshots.
- [ ] **Zero dependencies:** no npm packages added; only `node:` built-ins (outside `website/`).
- [ ] **Read-only & safe writes:** Pleni writes nowhere except its own settings folder and
      `./mailboxes/` (plus opt-in Models and Connect with backup copies first, and Dispatch task /
      Task Inspector strictly inside `tasks/<TASK-ID>/`), strips API billing keys when starting the
      relay, and makes no network calls of its own (only `gh` talks to GitHub when turned on or
      picking a repo).
- [ ] **Access (`controlSession`):** state-changing buttons/routes check `controlSession`, master
      key stays off plain Wi-Fi, and `POST /api/hook` and `POST /api/folders/pick` stay strictly
      localhost-only.
- [ ] **Spec:** if I changed a file layout, setting, route, or data shape, I updated
      [`docs/architecture.md`](https://github.com/Seckcey/pleni/blob/main/docs/architecture.md).
- [ ] **Tests:** new behavior has tests that make their own data in a temporary folder.

<!-- Closes #000 -->
