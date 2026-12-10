'use strict';
// Ends a running game: finds every process running from the game's folder,
// asks them to close nicely, then force-closes anything still running.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_FLATPAK = !!process.env.FLATPAK_ID || fs.existsSync('/.flatpak-info');
const run = (cmd, args, opts = {}) => new Promise((res) => {
  execFile(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...opts }, (err, out, errOut) => res({ err, out: String(out || ''), errOut: String(errOut || '') }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [{ pid, exe, cmd }]
async function listProcesses() {
  if (IS_WIN) {
    const { out } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress']);
    try {
      let a = JSON.parse(out);
      if (!Array.isArray(a)) a = [a];
      return a.map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, exe: p.ExecutablePath || '', cmd: p.CommandLine || '' }));
    } catch { return []; }
  }
  if (IS_MAC) {
    // macOS has no /proc. Two ps calls: one gives the executable path, one the full command line
    const a = await run('ps', ['-axww', '-o', 'pid=,ppid=,stat=,comm=']);
    const b = await run('ps', ['-axww', '-o', 'pid=,args=']);
    const args = new Map();
    for (const l of b.out.split('\n')) { const m = l.match(/^\s*(\d+)\s+(.*)$/); if (m) args.set(Number(m[1]), m[2]); }
    const out = [];
    for (const l of a.out.split('\n')) {
      const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
      if (!m || m[3].startsWith('Z')) continue;
      out.push({ pid: Number(m[1]), ppid: Number(m[2]), exe: m[4], cmd: args.get(Number(m[1])) || '' });
    }
    return out;
  }
  if (IS_FLATPAK) {
    // Inside the Flatpak sandbox we can only see our own processes; ask the host
    const script = 'for p in /proc/[0-9]*; do pid=${p#/proc/}; st=$(cut -d")" -f2 "$p/stat" 2>/dev/null); exe=$(readlink "$p/exe" 2>/dev/null); cmd=$(tr "\\0" " " < "$p/cmdline" 2>/dev/null); printf "%s\\t%s\\t%s\\t%s\\n" "$pid" "$st" "$exe" "$cmd"; done';
    const { out } = await run('flatpak-spawn', ['--host', 'sh', '-c', script]);
    return out.split('\n').filter(Boolean).map((l) => {
      const [pid, st, exe, cmd] = l.split('\t');
      const f = String(st || '').trim().split(/\s+/);
      return { pid: Number(pid), state: f[0], ppid: Number(f[1]) || 0, exe: exe || '', cmd: cmd || '' };
    }).filter((p) => p.state !== 'Z');
  }
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    let exe = '', cmd = '', state = '', ppid = 0;
    try {
      const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8');
      const f = st.slice(st.lastIndexOf(')') + 2).split(' ');
      state = f[0]; ppid = Number(f[1]) || 0;
    } catch { continue; }
    if (state === 'Z') continue; // already dead, waiting to be cleaned up
    try { exe = fs.readlinkSync(`/proc/${d}/exe`); } catch { /* not ours */ }
    try { cmd = fs.readFileSync(`/proc/${d}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch { /* gone */ }
    out.push({ pid: Number(d), ppid, exe, cmd });
  }
  return out;
}

// Lighter scan used for "what's running" checks every few seconds
async function listExes() {
  if (IS_WIN) {
    const { out } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-Process | Where-Object { $_.Path } | Select-Object Id,Path | ConvertTo-Json -Compress']);
    try { let a = JSON.parse(out); if (!Array.isArray(a)) a = [a]; return a.map((p) => ({ pid: p.Id, exe: p.Path || '', cmd: '' })); } catch { return []; }
  }
  return listProcesses();
}

// Which of these game folders has something running in it? -> [{ appid, dir }]
async function runningIn(games) {
  const procs = await listExes();
  const self = new Set([process.pid, process.ppid]);
  const out = [];
  for (const g of games) {
    if (!g.dir || g.dir.length < 4) continue;
    const want = norm(g.dir);
    const hit = procs.some((p) => {
      if (self.has(p.pid) || PROTECTED.test(p.exe)) return false;
      const exe = IS_WIN ? p.exe.toLowerCase() : p.exe;
      return (exe && norm(exe).startsWith(want)) || (!IS_WIN && cmdHasDir(p, want));
    });
    if (hit) out.push(g);
  }
  return out;
}

// Linux: Proton/Wine games show up as wine or Steam's "reaper", with the game's path
// as an argument. Match whole arguments (not text inside a shell command).
const SHELL = /(^|\/)(bash|sh|dash|zsh|fish|python3?|node)$/;
function cmdHasDir(p, want) {
  if (!p.cmd) return false;
  if (SHELL.test(p.exe || '') && / -c /.test(p.cmd)) return false;
  const dir = want.slice(0, -1);
  const winDir = ('Z:' + dir).replace(/\//g, '\\').toLowerCase();
  return p.cmd.split(/\s+/).some((tok) => tok === dir || tok.startsWith(want) || tok.toLowerCase().startsWith(winDir));
}

const norm = (p) => {
  let s = path.resolve(String(p || ''));
  if (IS_WIN) s = s.toLowerCase();
  return s.endsWith(path.sep) ? s : s + path.sep;
};
// Processes that must never be touched even if they live nearby
const PROTECTED = /(^|[\\/])(steam|steamwebhelper|steamservice|steam_osx|epicgameslauncher|explorer|lumen|electron|finder|dock)(\.exe)?$/i;

async function findGameProcesses({ dir, exe: exactExe, extraPids = [] }) {
  const procs = await listProcesses();
  const want = dir ? norm(dir) : null;
  const exact = exactExe ? norm(exactExe) : null;
  const self = new Set([process.pid, process.ppid]);
  const hits = procs.filter((p) => {
    if (!p.pid || self.has(p.pid)) return false;
    if (extraPids.includes(p.pid)) return true;
    if (exact && p.exe && norm(p.exe) === exact) return true;
    if (!want) return false;
    if (PROTECTED.test(p.exe)) return false;
    const exe = IS_WIN ? p.exe.toLowerCase() : p.exe;
    const cmd = IS_WIN ? p.cmd.toLowerCase() : p.cmd;
    // Native games: the .exe lives in the game folder. Proton/Wine games on Linux:
    // the binary is wine, but the command line points into the game folder.
    return (exe && norm(exe).startsWith(want)) || (!IS_WIN && cmdHasDir(p, want));
  });
  // Anything the game started (helpers, Proton/Wine children) goes too
  const byParent = new Map();
  for (const p of procs) { if (!byParent.has(p.ppid)) byParent.set(p.ppid, []); byParent.get(p.ppid).push(p); }
  const seen = new Set(hits.map((h) => h.pid));
  const queue = [...hits];
  while (queue.length) {
    const p = queue.shift();
    for (const c of byParent.get(p.pid) || []) {
      if (seen.has(c.pid) || self.has(c.pid) || PROTECTED.test(c.exe)) continue;
      seen.add(c.pid); hits.push(c); queue.push(c);
    }
  }
  return hits;
}

async function alive(pids) {
  const now = new Set((await listProcesses()).map((p) => p.pid));
  return pids.filter((p) => now.has(p));
}

async function signal(pids, force) {
  if (!pids.length) return;
  if (IS_WIN) {
    const args = [];
    for (const pid of pids) args.push('/PID', String(pid));
    args.push('/T');
    if (force) args.push('/F');
    await run('taskkill', args);
    return;
  }
  const sig = force ? 'KILL' : 'TERM';
  if (IS_FLATPAK) { await run('flatpak-spawn', ['--host', 'kill', `-${sig}`, ...pids.map(String)]); return; }
  for (const pid of pids) { try { process.kill(pid, `SIG${sig}`); } catch { /* already gone */ } }
}

// Returns { ok, closed, forced, error }
async function endGame({ dir, exe, extraPids = [], graceMs = 6000 }) {
  if (!dir && !exe && !extraPids.length) return { ok: false, error: "Lumen doesn't know where this game is installed, so it can't close it safely." };
  const procs = await findGameProcesses({ dir, exe, extraPids });
  if (!procs.length) return { ok: false, error: "Couldn't find the game's process. Close it from inside the game, or with Task Manager." };
  const pids = procs.map((p) => p.pid);
  await signal(pids, false);
  const until = Date.now() + graceMs;
  let left = pids;
  while (Date.now() < until) {
    await sleep(700);
    left = await alive(left);
    if (!left.length) return { ok: true, closed: pids.length, forced: false };
  }
  await signal(left, true);
  await sleep(800);
  left = await alive(left);
  if (left.length) return { ok: false, error: IS_WIN ? 'Windows wouldn\'t let Lumen close it (anti-cheat games sometimes block this). Use Task Manager.' : 'Couldn\'t close every part of the game.' };
  return { ok: true, closed: pids.length, forced: true };
}

module.exports = { endGame, findGameProcesses, listProcesses, runningIn };
