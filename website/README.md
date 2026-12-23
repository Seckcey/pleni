# getplenipo.com

The website for Pleni, and for Plenipo for Windows, which is no longer updated. Made by
8 West Ventures, LLC.

The site lives here since 2026-10-22. Before that it was `apps/website` in the
[Plenipo repository](https://github.com/Seckcey/plenipo) (last there at commit `b0285dbe`). It
moved so a change to the site is checked in a few minutes instead of waiting for Plenipo's long
desktop-app checks, and because new work goes into Pleni.

**It is separate from Pleni.** It has its own `package.json` with its own add-on packages (React,
React Flow, esbuild and TypeScript), its own tests, and its own GitHub check. Pleni never imports
anything from this folder, and it is not in Pleni's npm package. Pleni's zero-dependency rule
covers everything outside this folder.

## What is where

| Path                                    | What it is                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------ |
| `index.html`, `styles.css`, `main.js`   | The page: Pleni first, then Plenipo for Windows, What's new, download, FAQ     |
| `src/`                                  | The interactive Plenipo sample team (React Flow), built into `/demo/`          |
| `public/`                               | Pictures, the tour video, fonts, brand files, the brand kit, the share page    |
| `legal/`                                | Terms of service and privacy statement, shown at `/terms/` and `/privacy/`     |
| `scripts/`                              | The build, the release-notes and legal-page renderers, and the tests           |
| `deploy/`                               | The updater that runs on the server, and a systemd service and timer for it    |
| `Dockerfile`, `nginx.conf`, `compose*`  | The production container                                                       |
| `../docs/releases/vX.Y.Z.md`            | Pleni's release notes; What's new shows the ones for the version on the page   |

## Check it on your computer

You need Node.js 22.12 or newer.

```sh
cd website
npm ci
npm test
npm run typecheck
SOURCE_REVISION="$(git rev-parse HEAD)" npm run build   # makes website/dist
```

`npm test` runs `scripts/*.test.mjs`. The updater's tests run on Linux only (the server is Linux).
The GitHub check (`.github/workflows/website.yml`) runs the same, then builds the production
container, starts it, and checks its pages, `release.json`, a real 404, and the old addresses'
redirects. It runs when something in `website/`, `docs/releases/`, the root `package.json` or
the workflow changes.

## Versions and What's new

The page never types a version by hand. The build fills in two marks:

- `__PLENI_VERSION__`: Pleni's version, from the root `package.json`, or `PLENI_VERSION` when it
  is given (a container build has no repository around it, so the updater passes the release it
  checked). It goes into Pleni's structured data, its npm link, and What's new.
- `__PLENIPO_VERSION__`: Plenipo for Windows' last version, `PLENIPO_LAST_VERSION` in
  `scripts/build.mjs` (1.28.0). Its download buttons and version labels keep pointing there.

What's new shows Pleni's notes for that version. The build looks for them in
`PLENI_RELEASE_NOTES` (a file it must be able to read), then `website/release-notes/vX.Y.Z.md`
(where the updater puts them, because a container build sees only this folder), then
`docs/releases/vX.Y.Z.md`. With no notes, the section links to the release on GitHub. The notes
start with `# vX.Y.Z — Title`, then a short intro; the rest opens under **Read the full release
notes**. Every character is escaped; only headings, paragraphs, lists, code, bold and http(s)
links are shown.

`release.json` names the source commit, Pleni's version, its npm link, and whether the page has
notes (`releaseNotes`).

**For each Pleni release,** add `docs/releases/vX.Y.Z.md` in the release pull request. After the
merge, publish to npm first, then the GitHub release. The site shows the new version within about
15 minutes of both.

## On the server

The site moved to another 8 West server on 2026-11-28. The folder, the port and the public address
stayed the same.

| Setting                  | Value                                                         |
| ------------------------ | ------------------------------------------------------------- |
| App folder               | `/srv/8west/apps/plenipo-website`                             |
| Compose project          | `plenipo-website`                                             |
| Container port           | `8080`, bound to `127.0.0.1:14380` only                       |
| Docker network           | `10.204.229.0/28` (`compose.coastline.yaml`, an older name)   |
| Cloudflare Tunnel origin | `http://127.0.0.1:14380`                                      |
| Public address           | `https://getplenipo.com/`                                     |

`www.getplenipo.com` and the old `plenipo.8westit.com` answer with a permanent 308 redirect that
keeps the path and query string. Cloudflare gives the public HTTPS; the Tunnel's hostname is set
in Cloudflare, outside this repository.

### How it updates itself

A cron line on the server runs `bin/auto-release.sh`, a copy of `deploy/auto-release.sh`, every 15
minutes, as the account that owns the app folder (never as root). A server that uses systemd timers
can run it from the service and timer in `deploy/` instead. Each run:

1. finds Pleni's latest published GitHub release (not a draft or pre-release) and checks npm has
   that version, since the page tells people to run `npx pleni`. Until npm has it, the running
   site stays;
2. reads the release's notes, `docs/releases/vX.Y.Z.md`, from `main` (so a correction shows), or
   from the release's tag if `main` has none;
3. does nothing more when the site already shows that version, those notes, and the same website
   files. Otherwise it waits for a passing CI run at that commit of `main`, and a passing Website
   run at the last commit that changed `website/` or its workflow. `--force` never skips these;
4. exports the website and the notes into a new folder that is never edited,
   `releases/<commit>-v<version>`, and builds `plenipo-website:<commit>-v<version>`;
5. swaps the container while holding the port lock (`ALLOCATION_LOCK`), then checks health, the
   home page and its What's new for this version, `release.json`, the terms and privacy pages, a
   real 404, the image, its restart count, and the loopback-only port;
6. if a check fails, puts the previous image back, with the Compose files it was started from.

It keeps `auto-release/current.env` (what runs now), `auto-release/release.json`,
`auto-release/history.jsonl` (one line per update or roll-back), and its own copy of this
repository in `auto-release/source-pleni.git`. It reads GitHub and npm without a login. It never
prunes images, and never touches other services, the firewall, DNS or the Tunnel. It needs `curl`,
`jq`, `git`, `docker` with Compose, `flock` and `sha256sum`, and says which is missing.

Options: `--check` (say what would happen, change nothing), `--force` (rebuild even if up to
date), `--version X.Y.Z` (show an older Pleni release), and `--source-ref REF` (website code from
another branch, tag or commit). `PORT`, `SUBNET` and `ALLOCATION_LOCK` can be changed in
`/srv/8west/apps/plenipo-website/auto-release.env`. The lock is a file that must already be there;
without that setting it is `/srv/8west/port-allocations/allocations.lock`.

### Switch the updater from Plenipo to Pleni (once, after the move)

Until this is done, the server keeps showing the site from the Plenipo repository, as before. Sign
in to the server as the account that owns the app folder. Replace `REVIEWED_PLENI_COMMIT` with the
commit on Pleni's `main` to start from (the full 40-character id).

```sh
cd /srv/8west/apps/plenipo-website
revision="REVIEWED_PLENI_COMMIT"
stamp="$(date +%Y%m%d-%H%M)"

# 1. Pause the updates: keep a copy of the crontab, put a # in front of the updater's line, and
#    wait until no update is running.
crontab -l > "auto-release/crontab.before-pleni-$stamp"
sed -E '/auto-release\.sh/ s/^[^#]/#&/' "auto-release/crontab.before-pleni-$stamp" | crontab -
crontab -l | grep auto-release.sh        # the line must now start with #
flock auto-release/run.lock true

# 2. Keep a copy of the current updater and its settings, to go back if needed.
cp -p bin/auto-release.sh "bin/auto-release.sh.before-pleni-$stamp"
[ -f auto-release.env ] && cp -p auto-release.env "auto-release.env.before-pleni-$stamp"

# 3. The settings must not point at the Plenipo repository. This shows any line that does:
grep -nE '^(REPO_URL|REPO_API|SOURCE_REF)=' auto-release.env 2> /dev/null || echo "none: good"
#    If it showed lines, take them out (the new updater knows Pleni's addresses):
#    sed -i -E '/^(REPO_URL|REPO_API|SOURCE_REF)=/d' auto-release.env
#    The port lock must be there. On a server without the shared one, use a file of the site's own:
if [ ! -f /srv/8west/port-allocations/allocations.lock ] && ! grep -qs '^ALLOCATION_LOCK=' auto-release.env; then
  touch auto-release/port.lock
  echo "ALLOCATION_LOCK=$PWD/auto-release/port.lock" >> auto-release.env
fi

# 4. Install the reviewed updater from Pleni.
updater_tmp="$(mktemp bin/.auto-release.XXXXXX)"
curl -fsSL \
  "https://raw.githubusercontent.com/Seckcey/pleni/$revision/website/deploy/auto-release.sh" \
  -o "$updater_tmp"
bash -n "$updater_tmp"
chmod 755 "$updater_tmp"
mv "$updater_tmp" bin/auto-release.sh

# 5. See what it would do, then do it.
bin/auto-release.sh --source-ref "$revision" --check
bin/auto-release.sh --source-ref "$revision"

# 6. Turn the updates back on.
crontab "auto-release/crontab.before-pleni-$stamp"
crontab -l | grep auto-release.sh
```

Step 5's check should end with a plan for the newest Pleni release, such as `version 0.5.0`, and the
real run with `Done: the site shows v0.5.0 with its notes`. Then open
<https://getplenipo.com/release.json>: it should show Pleni's version and a `sourceRevision` from
Pleni's repository.

- If a download or syntax check fails, stop before `mv`; the installed updater stays as it was.
- If a run says **Waiting for passing ... checks** or **Waiting for npm**, the current site keeps
  running. Turn the updates back on; it tries again every 15 minutes.
- If the new site fails a check, the updater puts the old one back by itself and says so.
- To go back to the Plenipo-based updater: pause the updates, copy the `before-pleni` files back
  over `bin/auto-release.sh` and `auto-release.env`, and turn the updates back on.

### Check on it, pause it, go back

```sh
cd /srv/8west/apps/plenipo-website
crontab -l | grep auto-release.sh        # the updater's line, with the log file it writes to
tail -n 5 auto-release/history.jsonl     # one line per update or roll-back
bin/auto-release.sh --version 0.4.0      # show an older release
```

To pause automatic updates, run `crontab -e` and put a `#` in front of the updater's line. Take it
out again to turn them back on.

Going back to an older release while the updates are on lasts only until the next run; pause them
first to stay on it. Release folders are read-only; to delete an old one, run `chmod -R u+w` on it
first, and keep the current and previous ones (`auto-release/current.env`).

## Rules

- Container builds, tests and previews run on a server or in the GitHub check, never on Docker
  Desktop.
- Hold the port lock (`ALLOCATION_LOCK`) while checking, reserving and starting a port. Never remove
  that lock file or the updater's `run.lock`.
- Never prune images, stop another project's containers, or change the firewall, DNS, the Tunnel
  or Docker's address pools for a website release.
- Pictures of Pleni come from its demo (`npx pleni --demo`), never from real sessions.
- The legal pages are 8 West Ventures, LLC's; change them only with the owner.

## History

The decisions behind this setup were made while the site was in the Plenipo repository:
[ADR-069 (the website follows new releases)](https://github.com/Seckcey/plenipo/blob/main/docs/adr/ADR-069-website-follows-releases.md),
[publishing checked website changes](https://github.com/Seckcey/plenipo/blob/main/docs/adr/website-changes-follow-checks.md),
[ADR-130 (the move to getplenipo.com)](https://github.com/Seckcey/plenipo/blob/main/docs/adr/ADR-130-website-domain-migration.md),
and [the legal statements](https://github.com/Seckcey/plenipo/blob/main/docs/adr/website-legal-statements.md).
The full old guide, with the interactive sample's design and the brand files' history, is
[Plenipo's `docs/development/website.md`](https://github.com/Seckcey/plenipo/blob/b0285dbec4438e5186db0a139041bb2fc7f751e5/docs/development/website.md).
