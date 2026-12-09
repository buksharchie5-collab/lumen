'use strict';
// Steam download control.
// Steam's own UI runs in an embedded browser. When the file ".cef-enable-remote-debugging"
// exists in the Steam folder, Steam opens a local-only debugging port (8080) on start.
// Through it we can call the same functions Steam's Downloads page uses
// (this is how Decky Loader and Millennium work). Opt-in only.
const fs = require('fs');
const path = require('path');
const { net } = require('electron');
const WebSocket = require('ws');

const PORT = 8080;
const FLAG = '.cef-enable-remote-debugging';

class SteamControl {
  constructor(getSteamPath) {
    this.getSteamPath = getSteamPath;
    this.ws = null;
    this.wsUrl = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  flagPath() { const p = this.getSteamPath(); return p ? path.join(p, FLAG) : null; }
  enabled() { const f = this.flagPath(); return !!f && fs.existsSync(f); }

  setEnabled(on) {
    const f = this.flagPath();
    if (!f) throw new Error('Steam folder not found');
    if (on) fs.writeFileSync(f, '');
    else if (fs.existsSync(f)) fs.unlinkSync(f);
    this.close();
  }

  close() {
    if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } }
    this.ws = null;
    for (const p of this.pending.values()) p.reject(new Error('Disconnected'));
    this.pending.clear();
  }

  async findTarget() {
    const res = await net.fetch(`http://127.0.0.1:${PORT}/json`);
    if (!res.ok) throw new Error('Steam debug port not answering');
    const list = await res.json();
    const t = list.find((x) => /SharedJSContext|Steam Shared Context/i.test(x.title || ''))
      || list.find((x) => /steamloopback\.host\/index\.html/.test(x.url || ''));
    if (!t || !t.webSocketDebuggerUrl) throw new Error('Steam is open but its control page wasn\'t found');
    return t.webSocketDebuggerUrl;
  }

  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    const url = await this.findTarget();
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false });
      const timer = setTimeout(() => { ws.terminate(); reject(new Error('Timed out connecting to Steam')); }, 5000);
      ws.on('open', () => { clearTimeout(timer); this.ws = ws; resolve(); });
      ws.on('error', (e) => { clearTimeout(timer); reject(e); });
      ws.on('close', () => { if (this.ws === ws) this.ws = null; });
      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(String(raw)); } catch { return; }
        const p = msg.id && this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else if (msg.result && msg.result.exceptionDetails) p.reject(new Error(msg.result.exceptionDetails.text || 'Steam script error'));
        else p.resolve(msg.result && msg.result.result ? msg.result.result.value : undefined);
      });
    });
  }

  async evaluate(expression) {
    await this.connect();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('Steam didn\'t respond')); }, 8000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  }

  // Call SteamClient.Downloads.<fn>(...args) trying each name in order (Valve renames things)
  async call(names, args = []) {
    const expr = `(async () => {
      const D = (window.SteamClient || {}).Downloads;
      if (!D) return 'no-downloads-api';
      for (const n of ${JSON.stringify(names)}) {
        if (typeof D[n] === 'function') { await D[n](...${JSON.stringify(args)}); return 'ok:' + n; }
      }
      return 'missing';
    })()`;
    const r = await this.evaluate(expr);
    if (r === 'missing' || r === 'no-downloads-api') throw new Error('This version of Steam doesn\'t support that');
    return r;
  }

  async status() {
    if (!this.getSteamPath()) return { state: 'nosteam' };
    if (!this.enabled()) return { state: 'off' };
    try {
      const ok = await this.evaluate('typeof SteamClient !== "undefined" && !!SteamClient.Downloads');
      return { state: ok ? 'ready' : 'unsupported' };
    } catch {
      return { state: 'restart' }; // flag set but Steam hasn't been restarted (or isn't open)
    }
  }

  // Actions
  resume(appid) { return this.call(['ResumeAppUpdate', 'QueueAppUpdate'], [Number(appid)]).then(() => this.call(['MoveAppUpdateToTop'], [Number(appid)]).catch(() => {})).then(() => this.call(['EnableAllDownloads'], [true]).catch(() => {})); }
  queue(appid) { return this.call(['QueueAppUpdate'], [Number(appid)]); }
  pause(appid) { return this.call(['PauseAppUpdate', 'SuspendAppUpdate'], [Number(appid)]); }
  top(appid) { return this.call(['MoveAppUpdateToTop'], [Number(appid)]); }
  remove(appid) { return this.call(['RemoveFromDownloadList', 'RemoveAppUpdate'], [Number(appid)]); }
  pauseAll() { return this.call(['EnableAllDownloads'], [false]); }
  resumeAll() { return this.call(['EnableAllDownloads'], [true]); }
}

module.exports = SteamControl;
