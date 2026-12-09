'use strict';
// Watches Steam's app manifests to show download / update progress, like Steam's bottom bar.
const { EventEmitter } = require('events');
const steam = require('./steam');

class Downloads extends EventEmitter {
  constructor() {
    super();
    this.libraries = [];
    this.items = new Map(); // appid -> item
    this.timer = null;
    this.interval = 2000;
    this.lastJSON = '';
  }

  setLibraries(libs) { this.libraries = libs || []; }

  start(interval) {
    if (interval) this.interval = interval;
    clearTimeout(this.timer);
    const tick = () => {
      try { this.poll(); } catch { /* manifest mid-write, try next tick */ }
      // Idle: check rarely. Active: check often.
      this.timer = setTimeout(tick, this.items.size ? this.interval : Math.max(this.interval, 8000));
    };
    tick();
  }

  stop() { clearTimeout(this.timer); }

  poll() {
    if (!this.libraries.length) return;
    const now = Date.now();
    const fresh = steam.downloads(this.libraries);
    const next = new Map();
    for (const d of fresh) {
      const prev = this.items.get(d.appid);
      const total = d.toDownload || 0;
      const done = Math.min(d.downloaded || 0, total || Infinity);
      let speed = prev ? prev.speed : 0;
      if (prev && now > prev.t) {
        const delta = done - prev.done;
        const inst = delta > 0 ? (delta / (now - prev.t)) * 1000 : 0;
        // smooth it so the number doesn't jump around
        speed = prev.speed ? prev.speed * 0.6 + inst * 0.4 : inst;
        if (d.state !== 'downloading') speed = 0;
      }
      let progress = total > 0 ? done / total : 0;
      if (d.state === 'installing' && d.toStage > 0) progress = Math.min(1, d.staged / d.toStage);
      next.set(d.appid, {
        appid: d.appid,
        name: d.name,
        state: d.state,
        total,
        done,
        progress,
        speed: Math.max(0, speed),
        eta: speed > 1024 && total > done ? Math.round((total - done) / speed) : null,
        newInstall: !d.installed,
        t: now,
      });
    }
    // Anything that vanished from the list finished (or was cancelled)
    for (const [appid, prev] of this.items) {
      if (!next.has(appid)) this.emit('finished', prev);
    }
    this.items = next;
    const list = this.list();
    const json = JSON.stringify(list.map((x) => [x.appid, x.state, Math.round(x.progress * 1000), Math.round(x.speed / 1e4)]));
    if (json !== this.lastJSON) {
      this.lastJSON = json;
      this.emit('change', list);
    }
  }

  list() {
    const order = { downloading: 0, installing: 1, verifying: 2, paused: 3, queued: 4 };
    return [...this.items.values()].sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name));
  }
}

module.exports = Downloads;
