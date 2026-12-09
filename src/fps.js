'use strict';
// FPS counter data. Uses Intel's PresentMon (bundled, MIT licence), which reads frame
// timings from Windows' own event tracing. Nothing is injected into the game, so it's
// safe with anti-cheat. Also polls nvidia-smi for GPU usage / temperature if present.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const { app } = require('electron');
const killer = require('./killer');

const IS_WIN = process.platform === 'win32';

function presentMonPath() {
  const base = app.isPackaged ? path.join(process.resourcesPath, 'vendor') : path.join(__dirname, '..', 'vendor');
  const p = path.join(base, 'PresentMon.exe');
  return fs.existsSync(p) ? p : null;
}

function nvidiaSmi() {
  if (IS_WIN) {
    const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe');
    return fs.existsSync(p) ? p : null;
  }
  for (const d of (process.env.PATH || '').split(':')) { const p = path.join(d, 'nvidia-smi'); if (fs.existsSync(p)) return p; }
  return null;
}

class FpsMonitor extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.status = IS_WIN ? (presentMonPath() ? 'idle' : 'missing') : 'unsupported';
    this.frames = []; // [time, ms]
    this.pids = new Set();
    this.timers = [];
    this.gpu = null;
  }

  setStatus(s, detail) { this.status = s; this.emit('status', { status: s, detail }); }

  start(game) {
    this.stop();
    this.game = game;
    this.frames = [];
    this.startGpu();
    if (!IS_WIN) return;
    const exe = presentMonPath();
    if (!exe) { this.setStatus('missing'); return; }
    this.refreshPids();
    this.timers.push(setInterval(() => this.refreshPids(), 5000));
    this.timers.push(setInterval(() => this.tick(), 500));
    this.launch(exe, true);
  }

  // try with --v1_metrics first (stable column names); fall back for builds that don't know it
  launch(exe, v1) {
    const args = ['--output_stdout', '--no_console_stats', '--stop_existing_session', '--session_name', 'LumenFPS'];
    if (v1) args.push('--v1_metrics');
    const started = Date.now();
    let errText = '';
    const p = spawn(exe, args, { windowsHide: true });
    this.proc = p;
    this.header = null;
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { this.line(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
    });
    p.stderr.on('data', (d) => { errText += d.toString(); });
    p.on('error', () => this.setStatus('error', 'Couldn\'t start the FPS reader'));
    p.on('exit', (code) => {
      if (this.proc !== p) return; // we stopped it
      this.proc = null;
      const quick = Date.now() - started < 4000;
      if (quick && v1 && /unrecogni|unknown|invalid|usage/i.test(errText)) return this.launch(exe, false);
      if (/access|denied|privilege|administrator|elevat|Performance Log Users/i.test(errText) || (quick && code !== 0 && !errText)) {
        return this.setStatus('needs-permission');
      }
      if (this.game) this.setStatus('error', errText.split('\n')[0].slice(0, 140) || `Stopped (code ${code})`);
    });
    this.setStatus('running');
  }

  line(l) {
    if (!l) return;
    if (!this.header) {
      if (!/ProcessID/i.test(l)) return;
      const cols = l.split(',').map((c) => c.trim());
      this.cPid = cols.findIndex((c) => /^ProcessID$/i.test(c));
      this.cMs = cols.findIndex((c) => /^MsBetweenPresents$/i.test(c));
      if (this.cMs < 0) this.cMs = cols.findIndex((c) => /^(FrameTime|MsBetweenDisplayChange)$/i.test(c));
      this.header = cols;
      return;
    }
    const f = l.split(',');
    const pid = Number(f[this.cPid]);
    if (this.pids.size && !this.pids.has(pid)) return;
    const ms = parseFloat(f[this.cMs]);
    if (ms > 0 && ms < 1000) this.frames.push([Date.now(), ms]);
  }

  async refreshPids() {
    if (!this.game || !this.game.dir) return;
    const procs = await killer.findGameProcesses({ dir: this.game.dir }).catch(() => []);
    if (procs.length) this.pids = new Set(procs.map((p) => p.pid));
  }

  tick() {
    const now = Date.now();
    this.frames = this.frames.filter((f) => now - f[0] < 10000);
    const last = this.frames.filter((f) => now - f[0] < 1000).map((f) => f[1]);
    if (!last.length) { this.emit('sample', { fps: null, low1: null, gpu: this.gpu }); return; }
    const avg = last.reduce((a, b) => a + b, 0) / last.length;
    // 1% low = average of the slowest 1% of frames in the last 10 seconds
    const all = this.frames.map((f) => f[1]).sort((a, b) => b - a);
    const worst = all.slice(0, Math.max(1, Math.ceil(all.length * 0.01)));
    const worstAvg = worst.reduce((a, b) => a + b, 0) / worst.length;
    this.emit('sample', { fps: Math.round(1000 / avg), low1: Math.round(1000 / worstAvg), frametime: Math.round(avg * 10) / 10, gpu: this.gpu });
  }

  startGpu() {
    const smi = nvidiaSmi();
    if (!smi) return;
    const poll = () => execFile(smi, ['--query-gpu=utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'], { windowsHide: true }, (err, out) => {
      if (err) return;
      const [u, t] = String(out).split('\n')[0].split(',').map((x) => parseInt(x, 10));
      if (!isNaN(u)) this.gpu = { usage: u, temp: isNaN(t) ? null : t };
      if (!IS_WIN) this.emit('sample', { fps: null, low1: null, gpu: this.gpu });
    });
    poll();
    this.timers.push(setInterval(poll, 2000));
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.game = null;
    this.gpu = null;
    if (this.proc) { const p = this.proc; this.proc = null; try { p.kill(); } catch { /* gone */ } }
    if (IS_WIN && presentMonPath() && this.status === 'running') this.setStatus('idle');
  }
}

// One-time permission: PresentMon needs membership of "Performance Log Users" (SID S-1-5-32-559).
// Asks Windows for admin once (UAC prompt), then the user signs out and back in.
function requestPermission() {
  return new Promise((resolve) => {
    if (!IS_WIN) return resolve({ ok: false, error: 'Windows only' });
    execFile('whoami', [], { windowsHide: true }, (err, out) => {
      const who = String(out || '').trim();
      if (!who) return resolve({ ok: false, error: 'Couldn\'t read your Windows user name' });
      const inner = `Add-LocalGroupMember -SID 'S-1-5-32-559' -Member '${who.replace(/'/g, "''")}' -ErrorAction SilentlyContinue`;
      const outer = `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-Command',"${inner.replace(/"/g, '`"')}"`;
      execFile('powershell.exe', ['-NoProfile', '-Command', outer], { windowsHide: true }, (e) => {
        resolve(e ? { ok: false, error: 'Permission was cancelled' } : { ok: true });
      });
    });
  });
}

module.exports = { FpsMonitor, requestPermission, presentMonPath };
