'use strict';
// Game Boost: clears things out of the game's way while it runs, then puts everything back.
//  - Windows power plan -> High performance (or Ultimate) ; Linux power profile -> performance
//  - Game processes -> High priority (Windows)
//  - Lumen itself -> below-normal priority
//  - Steam downloads paused (if Steam control is on)
// It never touches system files or "cleans RAM": those don't add FPS.
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { app } = require('electron');
const { readJSON, writeJSON } = require('./store');
const killer = require('./killer');

const IS_WIN = process.platform === 'win32';
const IS_FLATPAK = !!process.env.FLATPAK_ID || fs.existsSync('/.flatpak-info');
const HIGH = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c';
const ULTIMATE = 'e9a42b02-d5df-448d-aa00-03f14749eb61';
const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { windowsHide: true }, (err, out, errOut) => res({ err, out: String(out || ''), errOut: String(errOut || '') })));
const host = (cmd, args) => (IS_FLATPAK ? run('flatpak-spawn', ['--host', cmd, ...args]) : run(cmd, args));

class Boost {
  constructor({ getSettings, steamctl, onChange }) {
    this.getSettings = getSettings;
    this.steamctl = steamctl;
    this.onChange = onChange || (() => {});
    this.active = null; // { appid, name, steps: {...} }
    this.timer = null;
  }

  // If Lumen crashed or the PC shut down mid-game, put the power plan back
  async recover() {
    const st = readJSON('boost-state.json', null);
    if (!st) return;
    await this.restorePower(st.power);
    writeJSON('boost-state.json', null);
  }

  /* ---- power ---- */
  async setPower() {
    if (process.platform === 'darwin') return { ok: false, label: null }; // macOS manages this itself
    if (IS_WIN) {
      const cur = (await run('powercfg', ['/getactivescheme'])).out.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      const list = (await run('powercfg', ['/list'])).out.toLowerCase();
      const target = list.includes(ULTIMATE) ? ULTIMATE : list.includes(HIGH) ? HIGH : null;
      if (!cur || !target) return { ok: false, label: 'No High performance plan on this PC' };
      if (cur[0].toLowerCase() === target) return { ok: true, label: 'Already on High performance', prev: null };
      const r = await run('powercfg', ['/setactive', target]);
      if (r.err) return { ok: false, label: 'Windows blocked the power plan change' };
      return { ok: true, label: target === ULTIMATE ? 'Ultimate Performance power plan' : 'High performance power plan', prev: { win: cur[0] } };
    }
    const cur = (await host('powerprofilesctl', ['get'])).out.trim();
    if (!cur) return { ok: false, label: 'Power profiles not available' };
    if (cur === 'performance') return { ok: true, label: 'Already on performance profile', prev: null };
    const r = await host('powerprofilesctl', ['set', 'performance']);
    if (r.err) return { ok: false, label: 'Performance profile not available on this PC' };
    return { ok: true, label: 'Performance power profile', prev: { linux: cur } };
  }

  async restorePower(prev) {
    if (!prev) return;
    if (prev.win) await run('powercfg', ['/setactive', prev.win]);
    if (prev.linux) await host('powerprofilesctl', ['set', prev.linux]);
  }

  /* ---- priority ---- */
  async raiseGame(dir) {
    if (!IS_WIN || !dir) return { ok: false, label: null };
    const procs = await killer.findGameProcesses({ dir }).catch(() => []);
    if (!procs.length) return { ok: false, label: null };
    const ids = procs.map((p) => p.pid).join(',');
    const ps = `$n=0; foreach($i in @(${ids})){ try { $p = Get-Process -Id $i -ErrorAction Stop; if ($p.PriorityClass -ne 'High') { $p.PriorityClass = 'High' }; $n++ } catch {} }; $n`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    const n = parseInt(r.out.trim(), 10) || 0;
    return n ? { ok: true, label: 'Game set to high priority' } : { ok: false, label: 'The game blocked priority changes (anti-cheat)' };
  }

  setLumenPriority(low) {
    const pr = low ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
    for (const m of app.getAppMetrics()) { try { os.setPriority(m.pid, pr); } catch { /* not allowed */ } }
  }

  /* ---- lifecycle ---- */
  async start(game) {
    const s = this.getSettings();
    if (!s.boost || this.active) return null;
    const steps = [];
    const state = { power: null };
    this.active = { appid: game.appid, name: game.name, steps, pausedDownloads: false };

    if (s.boostPower !== false) {
      const p = await this.setPower();
      if (p.label) steps.push({ ok: p.ok, text: p.label });
      state.power = p.prev || null;
      writeJSON('boost-state.json', state);
      this.active.power = p.prev || null;
    }
    this.setLumenPriority(true);
    steps.push({ ok: true, text: 'Lumen moved out of the way' });

    if (s.boostDownloads !== false && this.steamctl && this.steamctl.enabled()) {
      try { await this.steamctl.pauseAll(); this.active.pausedDownloads = true; steps.push({ ok: true, text: 'Steam downloads paused' }); } catch { /* steam not reachable */ }
    }
    this.onChange(this.view());

    // Games take a moment to spawn their real process; raise priority once they're up
    if (s.boostPriority !== false && IS_WIN) {
      this.timer = setTimeout(async () => {
        if (!this.active || this.active.appid !== game.appid) return;
        const r = await this.raiseGame(game.installDir);
        if (r.label) { steps.push({ ok: r.ok, text: r.label }); this.onChange(this.view()); }
      }, 12000);
    }
    return this.view();
  }

  async stop() {
    clearTimeout(this.timer);
    if (!this.active) return;
    const a = this.active;
    this.active = null;
    await this.restorePower(a.power);
    writeJSON('boost-state.json', null);
    this.setLumenPriority(false);
    if (a.pausedDownloads && this.steamctl) { try { await this.steamctl.resumeAll(); } catch { /* ignore */ } }
    this.onChange(this.view());
  }

  view() {
    return { enabled: !!this.getSettings().boost, active: this.active ? { name: this.active.name, steps: this.active.steps } : null };
  }
}

module.exports = Boost;
