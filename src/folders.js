// Folder browser and desktop folder window: lists local directories and opens Windows' folder picker.
// Zero external dependencies; never interpolates paths into shell or PowerShell commands.
import { execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FOLDER_MESSAGES = Object.freeze({
  badPath: 'That does not look like a full folder path.',
  notFound: 'Pleni could not find that folder.',
  unreadable: 'Pleni could not open that folder.',
  windowsOnly: 'The desktop folder window works on Windows. Pick from the folder list instead.',
  pickFailed: 'Pleni could not open the desktop folder window.',
});

const MAX_PATH = 500;
const MAX_ENTRIES = 300;
const PICK_TIMEOUT_MS = 120_000;
const MAX_PICK_OUTPUT = 64 * 1024;
const PLAIN_WINDOWS_DIR = /^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$/;
const WINDOWS_ABS = /^[A-Za-z]:[\\/]|^\\\\/;
const COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const PICK_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Windows.Forms',
  '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
  '$dlg.ShowNewFolderButton = $true',
  'if ($env:PLENI_INITIAL_DIR -and (Test-Path -LiteralPath $env:PLENI_INITIAL_DIR -PathType Container -ErrorAction SilentlyContinue)) { $dlg.SelectedPath = $env:PLENI_INITIAL_DIR }',
  'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output "SELECTED:$($dlg.SelectedPath)" } else { Write-Output "CANCELED" }',
].join('; ');

// Lists subfolders inside `dir`, or drives / `/` when `dir` is blank.
export function listFolders({ dir = '', platform = process.platform, home = os.homedir() } = {}) {
  if (typeof dir !== 'string') return fail(400, FOLDER_MESSAGES.badPath);
  const raw = dir.trim();
  if (!raw) {
    if (platform === 'win32') return listWindowsDrives(home);
    return listDirectory('/', path.posix, platform, home);
  }
  if (/\p{Cc}/u.test(raw) || raw.length > MAX_PATH) {
    return fail(400, FOLDER_MESSAGES.badPath);
  }
  const win = platform === 'win32';
  if (!(win ? WINDOWS_ABS.test(raw) : path.posix.isAbsolute(raw))) {
    return fail(400, FOLDER_MESSAGES.badPath);
  }
  const p = win ? path.win32 : path.posix;
  return listDirectory(p.resolve(raw), p, platform, home);
}

// Opens Windows' native folder picker dialog using a static PowerShell script.
export function pickFolderDialog({
  initialDir = '',
  platform = process.platform,
  execFile = nodeExecFile,
  env = process.env,
} = {}) {
  if (platform !== 'win32') return Promise.resolve(fail(409, FOLDER_MESSAGES.windowsOnly));

  const file = powershellExe(env);
  const trimmed = typeof initialDir === 'string' ? initialDir.trim() : '';
  const cleanInitial = trimmed && !/\p{Cc}/u.test(trimmed) ? trimmed : '';
  const childEnv = { ...(env && typeof env === 'object' ? env : {}), PLENI_INITIAL_DIR: cleanInitial };
  const args = ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', PICK_SCRIPT];
  const options = {
    cwd: os.tmpdir(),
    env: childEnv,
    timeout: PICK_TIMEOUT_MS,
    maxBuffer: MAX_PICK_OUTPUT,
    windowsHide: true,
    encoding: 'utf8',
  };

  return new Promise((resolve) => {
    try {
      execFile(file, args, options, (err, stdout) => {
        if (err) {
          resolve(fail(500, FOLDER_MESSAGES.pickFailed));
          return;
        }
        resolve(parsePickOutput(stdout));
      });
    } catch {
      resolve(fail(500, FOLDER_MESSAGES.pickFailed));
    }
  });
}

function listWindowsDrives(home) {
  const entries = [];
  for (let code = 65; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(drive)) entries.push({ name: drive, path: drive });
    } catch {
      // Skip unreadable or unready drives.
    }
  }
  return { ok: true, current: '', parent: null, home, entries };
}

function listDirectory(resolved, p, platform, home) {
  let st;
  try {
    st = fs.statSync(resolved, { throwIfNoEntry: false });
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') return fail(403, FOLDER_MESSAGES.unreadable);
    return fail(404, FOLDER_MESSAGES.notFound);
  }
  if (!st || !st.isDirectory()) return fail(404, FOLDER_MESSAGES.notFound);

  let rawEntries;
  try {
    rawEntries = fs.readdirSync(resolved, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') return fail(403, FOLDER_MESSAGES.unreadable);
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return fail(404, FOLDER_MESSAGES.notFound);
    return fail(403, FOLDER_MESSAGES.unreadable);
  }

  const dirs = rawEntries
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => COLLATOR.compare(a.name, b.name))
    .slice(0, MAX_ENTRIES);

  const up = p.dirname(resolved);
  const parent = platform === 'win32'
    ? (up === resolved ? '' : up)
    : (up === resolved ? null : up);

  return {
    ok: true,
    current: resolved,
    parent,
    home,
    entries: dirs.map((d) => ({ name: d.name, path: p.join(resolved, d.name) })),
  };
}

function parsePickOutput(stdout) {
  const lines = String(stdout ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const selected = lines.find((l) => l.startsWith('SELECTED:'));
  if (selected) {
    const picked = selected.slice('SELECTED:'.length).trim();
    return picked ? { ok: true, canceled: false, path: picked } : fail(500, FOLDER_MESSAGES.pickFailed);
  }
  if (lines.includes('CANCELED')) return { ok: true, canceled: true, path: null };
  return fail(500, FOLDER_MESSAGES.pickFailed);
}

// %SystemRoot% when it is a plain folder such as C:\Windows, else C:\Windows itself.
function powershellExe(env) {
  const sys = env?.SystemRoot ?? env?.SYSTEMROOT;
  const winDir = typeof sys === 'string' && PLAIN_WINDOWS_DIR.test(sys) ? sys.replace(/\\+$/, '') : 'C:\\Windows';
  return `${winDir}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

function fail(status, error) {
  return { ok: false, status, error };
}
