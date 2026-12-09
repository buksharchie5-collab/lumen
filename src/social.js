'use strict';
// Friends: talks to the Lumen friends server (Cloudflare Worker).
// Keeps a heartbeat going so friends see you online / what you're playing,
// and pulls back friends, requests and nudges in the same call.
const { net } = require('electron');
const { EventEmitter } = require('events');
const { readJSON, writeJSON } = require('./store');

let baked = {};
try { baked = require('./config.json'); } catch { /* not built with a server */ }

const BEAT_MS = 45000;
// Published by the server deploy workflow, so installed copies find the server without an update
const REMOTE_CONFIG = 'https://raw.githubusercontent.com/buksharchie5-collab/lumen/main/friends.json';
const DAY = 86400000;

// ISO week id like 2026-W50 (weeks start Monday)
function weekId(t = Date.now()) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  const n = 1 + Math.round(((d - w1) / DAY - 3 + ((w1.getDay() + 6) % 7)) / 7);
  return `${d.getFullYear()}-W${String(n).padStart(2, '0')}`;
}
function weekStart(t = Date.now()) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

// Minutes played this week + current daily streak (days with 10+ minutes in a row)
function stats(sessions) {
  const ws = weekStart();
  let weekMin = 0;
  const perDay = new Map();
  for (const s of sessions) {
    if (s.end > ws) weekMin += (s.end - Math.max(s.start, ws)) / 60000;
    let a = s.start;
    while (a < s.end) {
      const ds = dayStart(a);
      const b = Math.min(s.end, ds + DAY);
      perDay.set(ds, (perDay.get(ds) || 0) + (b - a) / 60000);
      a = b;
    }
  }
  const played = (ds) => (perDay.get(ds) || 0) >= 10;
  let day = dayStart(Date.now());
  if (!played(day)) day -= DAY; // today not played yet doesn't break the streak
  let streak = 0;
  while (played(day)) { streak++; day -= DAY; }
  // previous week, for the recap
  let lastWeekMin = 0;
  const lws = ws - 7 * DAY;
  for (const s of sessions) {
    const a = Math.max(s.start, lws), b = Math.min(s.end, ws);
    if (b > a) lastWeekMin += (b - a) / 60000;
  }
  const playedToday = played(dayStart(Date.now()));
  return { weekId: weekId(), weekMinutes: Math.round(weekMin), lastWeekMinutes: Math.round(lastWeekMin), streak, playedToday };
}

class Social extends EventEmitter {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings;
    this.auth = readJSON('social.json', null); // { id, code, name, token }
    this.state = { me: null, friends: [], incoming: [], outgoing: [], nudges: [] };
    this.timer = null;
    this.error = null;
    this.ctx = () => ({ running: null, sessions: [] }); // set by main
  }

  server() {
    const s = this.getSettings();
    const remote = (readJSON('friends-server.json', {}) || {}).friendsServer;
    return String(s.friendsServer || baked.friendsServer || remote || '').replace(/\/+$/, '');
  }

  // Look up the server address published on GitHub (cached between launches)
  async discover() {
    try {
      const res = await net.fetch(`${REMOTE_CONFIG}?t=${Date.now()}`);
      if (!res.ok) return;
      const cfg = await res.json();
      if (cfg && typeof cfg.friendsServer === 'string' && /^https:\/\//.test(cfg.friendsServer)) {
        const before = this.server();
        writeJSON('friends-server.json', { friendsServer: cfg.friendsServer });
        if (!before && this.server()) { this.start(); this.push(); }
      }
    } catch { /* offline */ }
  }
  available() { return !!this.server(); }
  signedIn() { return !!(this.auth && this.auth.token); }

  async api(method, path, body) {
    const base = this.server();
    if (!base) throw new Error('Friends aren\'t set up on this copy of Lumen yet');
    const res = await net.fetch(`${base}/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(this.auth ? { Authorization: `Bearer ${this.auth.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && this.auth) { this.signOutLocal(); throw new Error('Your friends profile was removed. Make a new one.'); }
    if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
    return data;
  }

  view() {
    const { sessions } = this.ctx();
    return {
      available: this.available(),
      signedIn: this.signedIn(),
      profile: this.auth ? { id: this.auth.id, code: this.auth.code, name: this.auth.name } : null,
      error: this.error,
      stats: stats(sessions || []),
      ...this.state,
    };
  }

  push() { this.emit('change', this.view()); }

  async register(name) {
    const r = await this.api('POST', '/register', { name });
    this.auth = { id: r.id, code: r.code, name: r.name, token: r.token };
    writeJSON('social.json', this.auth);
    this.start();
    await this.beat();
    return this.view();
  }

  async rename(name) {
    const r = await this.api('PATCH', '/me', { name });
    this.auth.name = r.name;
    writeJSON('social.json', this.auth);
    await this.beat();
    return this.view();
  }

  signOutLocal() {
    this.auth = null;
    writeJSON('social.json', null);
    this.state = { me: null, friends: [], incoming: [], outgoing: [], nudges: [] };
    clearTimeout(this.timer);
    this.push();
  }

  async deleteProfile() {
    try { await this.api('DELETE', '/me'); } catch { /* still forget locally */ }
    this.signOutLocal();
    return this.view();
  }

  async addFriend(code) {
    const r = await this.api('POST', '/friends/request', { code });
    await this.beat();
    return r;
  }
  async respond(id, accept) { await this.api('POST', '/friends/respond', { id, accept }); return this.beat(); }
  async remove(id) { await this.api('DELETE', `/friends/${id}`); return this.beat(); }
  async block(id) { await this.api('POST', `/friends/${id}/block`); return this.beat(); }
  async nudge(to, kind) { return this.api('POST', '/nudge', { to, kind }); }

  start() {
    clearTimeout(this.timer);
    if (!this.signedIn() || !this.available()) return;
    const loop = async () => {
      await this.beat();
      this.timer = setTimeout(loop, BEAT_MS);
    };
    this.timer = setTimeout(loop, 1500);
  }

  // Called when a game starts/stops so friends see it straight away
  poke() { if (this.signedIn()) { clearTimeout(this.timer); this.timer = setTimeout(() => this.start(), 800); } }

  async beat(status) {
    if (!this.signedIn() || !this.available()) return this.view();
    const s = this.getSettings();
    const { running, sessions } = this.ctx();
    const st = stats(sessions || []);
    const payload = {
      status: status || (s.appearOffline ? 'offline' : running ? 'playing' : 'online'),
      game: running && s.sharePlaying !== false ? { name: running.name, appid: running.appid, source: running.source, since: running.since } : null,
      weekId: st.weekId,
      weekMinutes: st.weekMinutes,
      streak: st.streak,
      share: s.sharePlaying !== false,
    };
    try {
      const prev = this.state;
      const r = await this.api('POST', '/heartbeat', payload);
      this.state = { me: r.me, friends: r.friends || [], incoming: r.incoming || [], outgoing: r.outgoing || [], nudges: [] };
      this.error = null;
      this.diff(prev, r);
    } catch (e) {
      this.error = e.message;
    }
    this.push();
    return this.view();
  }

  // Work out what's new since last time, for notifications
  diff(prev, next) {
    for (const n of next.nudges || []) this.emit('nudge', n);
    const before = new Map((prev.friends || []).map((f) => [f.id, f]));
    for (const f of next.friends || []) {
      const old = before.get(f.id);
      if (!old) continue;
      if (f.game && (!old.game || old.game.appid !== f.game.appid)) this.emit('friendPlaying', f);
      else if (f.online && !old.online) this.emit('friendOnline', f);
    }
    const oldReq = new Set((prev.incoming || []).map((x) => x.id));
    for (const r of next.incoming || []) if (!oldReq.has(r.id) && prev.me) this.emit('request', r);
  }

  async goOffline() {
    if (!this.signedIn() || !this.available()) return;
    try { await this.beat('offline'); } catch { /* quitting anyway */ }
  }
}

module.exports = Social;
module.exports.stats = stats;
module.exports.weekId = weekId;
