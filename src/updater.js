'use strict';
// Auto-update from GitHub Releases (buksharchie5-collab/lumen).
// Only works in the installed app; does nothing when running from source.
const { app } = require('electron');
const { EventEmitter } = require('events');

const FOUR_HOURS = 4 * 3600 * 1000;
// Apple only lets signed apps install their own updates. Lumen for Mac isn't signed
// (that needs a paid Apple Developer account), so on Mac we only check and point to the download.
const MANUAL = process.platform === 'darwin';

class Updater extends EventEmitter {
  constructor() {
    super();
    this.status = { state: app.isPackaged ? 'idle' : 'dev', version: app.getVersion() };
    this.au = null;
    this.timer = null;
    if (!app.isPackaged) return;
    try {
      this.au = require('electron-updater').autoUpdater;
    } catch {
      this.status = { state: 'error', version: app.getVersion(), message: 'Updater missing' };
      return;
    }
    const au = this.au;
    au.autoInstallOnAppQuit = true;
    au.allowPrerelease = false;
    au.logger = null;
    au.on('checking-for-update', () => this.set({ state: 'checking' }));
    au.on('update-not-available', () => this.set({ state: 'latest', checkedAt: Date.now() }));
    au.on('update-available', (info) => this.set({ state: au.autoDownload ? 'downloading' : 'available', next: info.version, notes: notesText(info), percent: 0 }));
    au.on('download-progress', (p) => this.set({ state: 'downloading', percent: Math.round(p.percent || 0), speed: p.bytesPerSecond || 0 }));
    au.on('update-downloaded', (info) => this.set({ state: 'ready', next: info.version, notes: notesText(info) }));
    au.on('error', (err) => {
      const msg = String((err && err.message) || err || '');
      // No releases yet / offline aren't worth shouting about
      const quiet = /404|net::|ENOTFOUND|ETIMEDOUT|ECONNRESET|No published versions|latest\.yml/i.test(msg);
      this.set({ state: quiet ? 'latest' : 'error', message: quiet ? undefined : msg.split('\n')[0].slice(0, 160), checkedAt: Date.now() });
    });
  }

  set(patch) {
    this.status = { ...this.status, ...patch, version: app.getVersion(), manual: MANUAL };
    this.emit('status', this.status);
  }

  start(autoDownload) {
    if (!this.au) return;
    this.au.autoDownload = !!autoDownload && !MANUAL;
    clearInterval(this.timer);
    setTimeout(() => this.check(), 8000);
    this.timer = setInterval(() => this.check(), FOUR_HOURS);
  }

  setAuto(autoDownload) {
    if (!this.au) return;
    this.au.autoDownload = !!autoDownload && !MANUAL;
  }

  async check() {
    if (!this.au || this.status.state === 'downloading' || this.status.state === 'ready') return this.status;
    try { await this.au.checkForUpdates(); } catch { /* reported via 'error' event */ }
    return this.status;
  }

  async download() {
    if (!this.au) return;
    this.set({ state: 'downloading', percent: 0 });
    try { await this.au.downloadUpdate(); } catch { /* reported via 'error' event */ }
  }

  install() {
    if (!this.au || this.status.state !== 'ready') return false;
    // isSilent = true (no installer wizard), isForceRunAfter = true (reopen Lumen)
    setImmediate(() => this.au.quitAndInstall(true, true));
    return true;
  }
}

function notesText(info) {
  const n = info && info.releaseNotes;
  if (!n) return '';
  const raw = Array.isArray(n) ? n.map((x) => x.note || '').join('\n') : String(n);
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
}

module.exports = Updater;
