'use strict';
// Tracks real play sessions. Steam games: watches Steam's RunningAppID registry value.
// Custom games: Lumen starts the process itself, so it records when it exits.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseVDF, get } = require('./vdf');
const killer = require('./killer');

// Linux Steam keeps its "registry" in a text file (native and Flatpak locations)
const LINUX_REGISTRY = [
  path.join(os.homedir(), 'Library', 'Application Support', 'Steam', 'registry.vdf'), // macOS
  path.join(os.homedir(), '.steam', 'registry.vdf'),
  path.join(os.homedir(), '.var', 'app', 'com.valvesoftware.Steam', '.steam', 'registry.vdf'),
];
const { EventEmitter } = require('events');
const { readJSON, writeJSON } = require('./store');

const MIN_SESSION = 60000;

class Tracker extends EventEmitter {
  constructor() {
    super();
    this.data = readJSON('activity.json', { since: Date.now(), sessions: [], open: null });
    if (!Array.isArray(this.data.sessions)) this.data.sessions = [];
    if (this.data.open) {
      const o = this.data.open;
      if (o.lastSeen - o.start > MIN_SESSION) this.data.sessions.push({ appid: o.appid, start: o.start, end: o.lastSeen });
      this.data.open = null;
      this.save();
    }
    this.running = null;
    this.timer = null;
    this.fastUntil = 0;
    this.lastPersist = 0;
    // Backup detection: games running from their folder even if Steam doesn't say so
    // (e.g. Wallpaper Engine starting with Windows, or a game opened from its .exe)
    this.games = () => [];
    this.ignore = () => new Set(); // background apps like Wallpaper Engine
    this.scanEvery = 10000;
    this.lastScan = 0;
    this.scanHit = null;
  }

  async processFallback() {
    if (Date.now() - this.lastScan < this.scanEvery) return this.scanHit;
    this.lastScan = Date.now();
    try {
      const found = await killer.runningIn(this.games());
      // stick with the one we already saw if it's still running
      const keep = found.find((g) => g.appid === this.scanHit);
      this.scanHit = keep ? keep.appid : found.length ? found[0].appid : null;
    } catch { this.scanHit = null; }
    return this.scanHit;
  }

  save() { writeJSON('activity.json', this.data); }

  start() {
    if (!['win32', 'linux', 'darwin'].includes(process.platform)) return;
    clearTimeout(this.timer);
    const gen = (this.gen = (this.gen || 0) + 1);
    const tick = () => this.poll().finally(() => {
      if (gen !== this.gen) return; // a newer loop took over
      this.timer = setTimeout(tick, Date.now() < this.fastUntil ? 1000 : 4000);
    });
    tick();
  }

  // Poll every second for a while right after a launch so "Running" shows up fast
  boost(ms = 90000) {
    this.fastUntil = Date.now() + ms;
    this.start();
  }

  poll() {
    if (process.platform !== 'win32') return this.pollLinux(); // Linux + macOS read registry.vdf
    return new Promise((resolve) => {
      execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID'], { windowsHide: true }, async (err, out) => {
        let id = '0';
        if (!err) {
          const m = String(out).match(/RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i);
          if (m) id = String(parseInt(m[1], 16));
        }
        if (this.ignore().has(id)) id = '0'; // e.g. Wallpaper Engine launched through Steam
        if (id === '0') id = (await this.processFallback()) || '0';
        else this.scanHit = null;
        this.update(id === '0' ? null : id);
        resolve();
      });
    });
  }

  async pollLinux() {
    let best = null;
    for (const file of LINUX_REGISTRY) {
      try {
        const st = await fs.promises.stat(file);
        if (best && st.mtimeMs < best.mtime) continue;
        const txt = await fs.promises.readFile(file, 'utf8');
        const id = get(parseVDF(txt), 'Registry', 'HKCU', 'Software', 'Valve', 'Steam', 'RunningAppID');
        best = { mtime: st.mtimeMs, id: String(id || '0') };
      } catch { /* not there */ }
    }
    let id = best ? best.id : '0';
    if (this.ignore().has(id)) id = '0';
    if (id === '0') id = (await this.processFallback()) || '0';
    else this.scanHit = null;
    this.update(id === '0' ? null : id);
  }

  update(appid) {
    const now = Date.now();
    if (appid === this.running) {
      if (appid && this.data.open) {
        this.data.open.lastSeen = now;
        if (now - this.lastPersist > 60000) { this.lastPersist = now; this.save(); }
      }
      return;
    }
    if (this.running && this.data.open) {
      const s = this.data.open;
      const dur = now - s.start;
      if (dur > MIN_SESSION) this.data.sessions.push({ appid: s.appid, start: s.start, end: now });
      this.data.open = null;
      this.emit('stopped', { appid: this.running, duration: dur });
    }
    this.running = appid;
    if (appid) {
      this.data.open = { appid, start: now, lastSeen: now };
      this.emit('started', { appid, since: now });
    }
    this.save();
  }

  // For games Lumen launched itself (non-Steam)
  externalPid(appid) { return (this.ext || {})[appid] || null; }

  external(appid, child) {
    const start = Date.now();
    this.ext = this.ext || {};
    this.ext[appid] = child.pid;
    this.externalRunning = appid;
    this.emit('started', { appid, since: start, external: true });
    child.on('exit', () => {
      const end = Date.now();
      delete this.ext[appid];
      if (this.externalRunning === appid) this.externalRunning = null;
      if (end - start > MIN_SESSION) { this.data.sessions.push({ appid, start, end }); this.save(); }
      this.emit('stopped', { appid, duration: end - start, external: true });
    });
  }

  stop() {
    this.gen = (this.gen || 0) + 1;
    clearTimeout(this.timer);
    this.update(null);
  }

  summary() {
    const sessions = [...this.data.sessions];
    if (this.data.open) sessions.push({ appid: this.data.open.appid, start: this.data.open.start, end: Date.now(), live: true });
    return { since: this.data.since, sessions, running: this.running, runningSince: this.data.open ? this.data.open.start : null };
  }

  reset() {
    this.data = { since: Date.now(), sessions: [], open: this.running ? { appid: this.running, start: Date.now(), lastSeen: Date.now() } : null };
    this.save();
  }
}

module.exports = Tracker;
