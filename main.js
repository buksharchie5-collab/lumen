'use strict';
const { app, BrowserWindow, ipcMain, shell, Tray, Menu, globalShortcut, nativeImage, dialog, Notification, clipboard, net, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const store = require('./src/store');
const steam = require('./src/steam');
const epic = require('./src/epic');
const artwork = require('./src/artwork');
const Tracker = require('./src/tracker');
const Downloads = require('./src/downloads');
const Updater = require('./src/updater');
const Social = require('./src/social');
const killer = require('./src/killer');
const SteamControl = require('./src/steamctl');
const Boost = require('./src/boost');
const steamFriends = require('./src/steamfriends');
const { FpsMonitor, requestPermission: requestFpsPermission, presentMonPath } = require('./src/fps');

let settings = store.loadSettings();
if (settings.lowEnd && settings.disableGpu) app.disableHardwareAcceleration();
// Frame rate: V-Sync (default, matches your monitor) or unlimited
if (settings.frameRate === 'unlimited') {
  app.commandLine.appendSwitch('disable-gpu-vsync');
  app.commandLine.appendSwitch('disable-frame-rate-limit');
}

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null;
let tray = null;
let tracker = null;
let dl = null;
let updater = null;
let social = null;
let steamctl = null;
let reminderTimer = null;
let boost = null;
let fps = null;
let overlay = null;
let overlayHidden = false; // toggled with the hotkey while playing
let playingGame = null;
let quitting = false;
let library = null;
let steamInfo = { found: false, path: null, libraries: [] };
let lastScan = 0;
let scanning = null;

const iconPath = path.join(__dirname, 'build', 'icon.png');
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_MAC = process.platform === 'darwin';
const IS_FLATPAK = !!process.env.FLATPAK_ID || fs.existsSync('/.flatpak-info');
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
const fileUrl = (p) => pathToFileURL(p).href;

/* ---------------- window ---------------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1480,
    height: 900,
    minWidth: 1040,
    minHeight: 660,
    // macOS keeps its own traffic-light buttons; Windows/Linux use Lumen's
    ...(IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 19 } } : { frame: false }),
    show: false,
    backgroundColor: '#09090b',
    icon: iconPath,
    title: 'Lumen',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    const atLogin = process.argv.includes('--autostart') || (IS_MAC && app.getLoginItemSettings().wasOpenedAtLogin);
    const hiddenStart = settings.startMinimized && atLogin;
    if (!hiddenStart) win.show();
  });
  win.on('close', (e) => {
    if (!quitting && settings.closeToTray) { e.preventDefault(); win.hide(); }
  });
  win.on('maximize', () => send('win:state', { maximized: true }));
  win.on('unmaximize', () => send('win:state', { maximized: false }));
  win.on('focus', () => {
    if (Date.now() - lastScan > 45000) rescanAndSend();
  });
  // Mouse back button
  win.on('app-command', (_e, cmd) => { if (cmd === 'browser-backward') send('nav:back'); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleWindow() {
  if (!win) return;
  if (win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

function createTray() {
  let img;
  if (IS_MAC) {
    img = nativeImage.createFromPath(path.join(__dirname, 'build', 'trayTemplate.png'));
    img.setTemplateImage(true); // follows light/dark menu bar
  } else img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Lumen');
  tray.on('click', toggleWindow);
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;
  const recent = (library ? library.games : [])
    .filter((g) => g.lastPlayed && g.installed)
    .sort((a, b) => b.lastPlayed - a.lastPlayed)
    .slice(0, 6)
    .map((g) => ({ label: g.name, click: () => launch(g) }));
  const playing = runningGame();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Lumen', click: showWindow },
    { type: 'separator' },
    ...(playing ? [{ label: `End ${playing.name}`, click: () => stopGame(playing).then((r) => { if (!r.ok) notify('Couldn\'t end the game', r.error); }) }, { type: 'separator' }] : []),
    ...(recent.length ? [{ label: 'Play recent', enabled: false }, ...recent, { type: 'separator' }] : []),
    { label: updater && updater.status.state === 'ready' ? `Restart to update to ${updater.status.next}` : 'Check for updates', click: trayUpdate },
    { type: 'separator' },
    { label: 'Quit Lumen', click: () => { quitting = true; app.quit(); } },
  ]));
}

async function trayUpdate() {
  if (!updater || updater.status.state === 'dev') return notify('Lumen', 'Updates only work in the installed version.');
  if (updater.status.state === 'ready') { quitting = true; if (tracker) tracker.stop(); updater.install(); return; }
  const st = await updater.check();
  if (st.state === 'latest') notify('Lumen is up to date', `You're on the latest version (${app.getVersion()}).`);
  else if (st.state === 'downloading' || st.state === 'available') notify('Update found', `Lumen ${st.next} is downloading. You'll get a Restart button when it's ready.`);
  else if (st.state === 'error') notify('Couldn\'t check for updates', st.message || 'Check your internet connection.');
}

function registerHotkey() {
  globalShortcut.unregisterAll();
  if (settings.hotkey) {
    try { globalShortcut.register(settings.hotkey, toggleWindow); } catch { /* invalid accelerator */ }
  }
  if (settings.fpsHotkey) {
    try {
      globalShortcut.register(settings.fpsHotkey, () => {
        if (!playingGame) return;
        if (overlay && overlay.isVisible()) { overlayHidden = true; hideOverlay(); }
        else {
          overlayHidden = false;
          if (!settings.fpsCounter) { settings.fpsCounter = true; store.saveSettings(settings); }
          if (fps && fps.status !== 'running') fps.start({ dir: playingGame.dir });
          showOverlay({ hint: fpsHint(fps && fps.status) });
        }
      });
    } catch { /* invalid accelerator */ }
  }
}

function applyLoginItem() {
  if (!app.isPackaged) return;
  if (IS_MAC) { app.setLoginItemSettings({ openAtLogin: !!settings.launchOnStartup }); return; }
  if (IS_LINUX) {
    if (IS_FLATPAK) return;
    const file = path.join(os.homedir(), '.config', 'autostart', 'lumen.desktop');
    try {
      if (settings.launchOnStartup) {
        const exec = process.env.APPIMAGE || process.execPath;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Lumen\nExec="${exec}" --autostart\nIcon=lumen\nX-GNOME-Autostart-enabled=true\n`);
      } else if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch { /* ignore */ }
    return;
  }
  app.setLoginItemSettings({ openAtLogin: !!settings.launchOnStartup, args: ['--autostart'] });
}

/* ---------------- library ---------------- */
function customGames() {
  const sessions = tracker ? tracker.summary().sessions : [];
  return (settings.customGames || []).map((c) => {
    const mins = sessions.filter((s) => s.appid === c.id).reduce((a, s) => a + (s.end - s.start) / 60000, 0);
    return {
      id: c.id,
      source: 'custom',
      appid: c.id,
      name: c.name,
      exe: c.exe,
      installDir: path.dirname(c.exe),
      sizeBytes: 0,
      lastPlayed: c.lastPlayed || 0,
      playtimeMin: Math.round(mins),
      installed: fs.existsSync(c.exe),
      art: { hero: [], logo: [], capsule: [], header: [] },
    };
  });
}

// Art found by searching the game's name (games you add, Epic games)
function applyFoundArt(g) {
  if (g.source === 'steam') return g;
  const f = artwork.getFound(g.id);
  if (!f || !f.art) return g;
  const art = { ...g.art };
  for (const k of ['capsule', 'hero', 'logo', 'header']) art[k] = [...(art[k] || []), ...(f.art[k] || [])];
  return { ...g, art, artMatch: f.match };
}

function applyCustomArt(g) {
  const c = (settings.customArt || {})[g.id];
  if (!c) return g;
  const art = { ...g.art };
  for (const k of ['capsule', 'hero', 'logo', 'header']) {
    if (c[k]) art[k] = [c[k], ...(art[k] || [])];
  }
  // A custom cover doubles as a background if there's nothing else
  if (c.capsule && !c.hero && !(art.hero || []).length) art.hero = [c.capsule];
  if (c.hero && !c.header) art.header = [c.hero, ...(art.header || [])];
  return { ...g, art, customArt: true };
}

// Cheap fingerprint of what the UI shows, so we only redraw when something changed
function libSig(lib) {
  if (!lib) return '';
  return lib.games.map((g) => [g.id, g.name, g.installed, g.download, g.lastPlayed, g.playtimeMin, g.sizeBytes, g.art.capsule[0], g.art.hero[0], g.art.logo[0]].join('|')).join('\n')
    + (lib.user ? lib.user.name + (lib.user.avatar || '') : '');
}
async function rescanAndSend() {
  const before = libSig(library);
  const lib = await rescan();
  if (libSig(lib) !== before) send('library:updated', lib);
  return lib;
}

async function rescan() {
  if (scanning) return scanning;
  scanning = (async () => {
    lastScan = Date.now();
    const s = steam.scan(settings, settings.onlineArt ? artwork.cached() : {});
    const e = settings.includeEpic && process.platform === 'win32' ? epic.scan() : { found: false, path: null, games: [] };
    steamInfo = { found: s.found, path: s.path, libraries: s.libraries || [] };
    if (dl) dl.setLibraries(steamInfo.libraries);
    const games = [...s.games, ...e.games, ...customGames()].map(applyFoundArt).map(applyCustomArt).sort((a, b) => a.name.localeCompare(b.name));
    library = {
      games,
      steam: { found: s.found, path: s.path, libraries: s.libraries || [], count: s.games.length },
      epic: { found: e.found, path: e.path, count: e.games.length },
      custom: { count: (settings.customGames || []).length },
      user: s.user,
    };
    refreshTrayMenu();
    return library;
  })();
  try { return await scanning; } finally { scanning = null; }
}

// Look up missing art online in the background, then refresh the UI once
let artBusy = false;
async function fetchOnlineArt() {
  if (!settings.onlineArt || !library || artBusy) return;
  artBusy = true;
  try {
    let changed = false;
    const ids = library.games.filter((g) => g.source === 'steam').map((g) => g.appid);
    if (ids.length) {
      const before = JSON.stringify(artwork.cached());
      await artwork.resolve(ids);
      changed = JSON.stringify(artwork.cached()) !== before;
    }
    // Games you added + Epic games: search by name
    const others = library.games.filter((g) => g.source !== 'steam' && artwork.needsLookup(g.id));
    for (const g of others) {
      const r = await artwork.findByName(g.name, { sgdbKey: settings.sgdbKey });
      artwork.setFound(g.id, r, g.name);
      if (r) changed = true;
      await new Promise((res) => setTimeout(res, 400)); // be polite to Steam's store
    }
    if (changed) send('library:updated', await rescan());
  } finally { artBusy = false; }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(() => res(null), ms))]);

// Start a non-Steam game, from inside a Flatpak sandbox if needed
function spawnCustom(exe) {
  const opts = { cwd: path.dirname(exe), detached: true, stdio: 'ignore' };
  if (IS_LINUX && /\.desktop$/i.test(exe)) {
    const txt = fs.readFileSync(exe, 'utf8');
    const m = txt.match(/^Exec=(.+)$/m);
    if (!m) throw new Error('No Exec line in .desktop file');
    const cmd = m[1].replace(/%[a-zA-Z]/g, '').trim();
    return IS_FLATPAK ? spawn('flatpak-spawn', ['--host', 'sh', '-c', cmd], opts) : spawn('sh', ['-c', cmd], opts);
  }
  if (IS_LINUX && /\.sh$/i.test(exe)) return IS_FLATPAK ? spawn('flatpak-spawn', ['--host', 'sh', exe], opts) : spawn('sh', [exe], opts);
  if (IS_MAC && /\.app$/i.test(exe)) return spawn('open', ['-W', exe], { detached: true, stdio: 'ignore' }); // -W waits until the app quits
  if (IS_FLATPAK) return spawn('flatpak-spawn', ['--host', exe], opts);
  return spawn(exe, [], opts);
}

/* ---------------- launching ---------------- */
function launch(game) {
  if (!game) return { ok: false, error: 'Game not found' };
  if (!game.installed && game.source !== 'custom') return { ok: false, error: 'Not installed yet' };
  let via = null;
  try {
    if (game.source === 'steam') {
      via = steam.launch(steamInfo.path, game.appid, (u) => shell.openExternal(u));
      tracker.boost();
    } else if (game.source === 'epic') {
      shell.openExternal(game.launchUri);
      via = 'epic';
    } else if (game.source === 'custom') {
      if (!fs.existsSync(game.exe)) return { ok: false, error: 'The file has moved or been deleted' };
      if (IS_WIN && !/\.exe$/i.test(game.exe)) {
        // shortcuts and .url files can't be spawned directly; hand them to Windows (no playtime tracking)
        shell.openPath(game.exe);
        const c0 = (settings.customGames || []).find((x) => x.id === game.id);
        if (c0) { c0.lastPlayed = Date.now(); store.saveSettings(settings); }
        return { ok: true, via: 'shell' };
      }
      const child = spawnCustom(game.exe);
      child.on('error', (err) => send('toast', `Couldn't start ${game.name}: ${err.message}`));
      tracker.external(game.id, child);
      child.unref();
      const c = (settings.customGames || []).find((x) => x.id === game.id);
      if (c) { c.lastPlayed = Date.now(); store.saveSettings(settings); }
      via = 'exe';
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (settings.minimizeOnLaunch && win) setTimeout(() => { if (win && !win.isDestroyed()) win.minimize(); }, 2500);
  return { ok: true, via };
}

/* ---------------- update without playing ---------------- */
// Steam only installs a paused/queued update when the game is started. So: start it,
// let Steam update first, and close the game the moment it actually opens.
const updateOnly = new Map(); // appid -> expiry
async function updateGame(g) {
  if (!g || g.source !== 'steam') return { ok: false, error: 'Only Steam games can be updated from Lumen' };
  // Best: tell Steam directly to start the update (needs Steam control switched on)
  if (steamctl && steamctl.enabled()) {
    try { await steamctl.resume(g.appid); return { ok: true, via: 'steam' }; } catch { /* fall back */ }
  }
  updateOnly.set(g.appid, Date.now() + 4 * 3600 * 1000);
  steam.launch(steamInfo.path, g.appid, (u) => shell.openExternal(u));
  tracker.boost(10 * 60 * 1000);
  return { ok: true, via: 'launch' };
}

// Free space on each drive that has a Steam library
function diskSpace() {
  const seen = new Set();
  const out = [];
  for (const lib of steamInfo.libraries || []) {
    try {
      const st = fs.statfsSync(lib);
      const key = `${st.blocks}:${st.bsize}:${st.bfree}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const root = IS_WIN ? path.parse(lib).root.replace(/\\$/, '') : lib;
      out.push({ path: lib, label: root, free: st.bavail * st.bsize, total: st.blocks * st.bsize });
    } catch { /* drive gone */ }
  }
  return out;
}

async function restartSteam() {
  shell.openExternal('steam://exit');
  // wait for Steam to close (up to 25s), then open it again
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const procs = await killer.listProcesses().catch(() => []);
    if (!procs.some((p) => /(^|[\\/])steam(\.exe)?$/i.test(p.exe || ''))) break;
  }
  await new Promise((r) => setTimeout(r, 1500));
  shell.openExternal('steam://open/main');
  return true;
}

// Optional "you've been playing a while" reminder
function startReminder(appid) {
  clearInterval(reminderTimer);
  const mins = Number(settings.playReminder) || 0;
  if (!mins) return;
  const started = Date.now();
  reminderTimer = setInterval(() => {
    const g = library && library.games.find((x) => x.appid === appid);
    const h = Math.round((Date.now() - started) / 360000) / 10;
    notify('Time for a break?', `You've been playing ${g ? g.name : 'for'} ${h} hour${h === 1 ? '' : 's'}. Stretch, drink some water 💧`);
  }, mins * 60000);
}
async function onGameStarted(appid) {
  const until = updateOnly.get(appid);
  if (!until) return false;
  updateOnly.delete(appid);
  if (until < Date.now()) return false;
  const g = library && library.games.find((x) => x.appid === appid && x.source === 'steam');
  if (!g) return false;
  const r = await killer.endGame({ dir: g.installDir, graceMs: 800 });
  send('game:updated', { id: g.id, name: g.name, ok: r.ok });
  if (r.ok) notify(`${g.name} is up to date`, 'Lumen closed it as soon as the update finished.');
  return true;
}

/* ---------------- FPS overlay ---------------- */
function overlayConfig(extra = {}) {
  return { corner: settings.fpsCorner || 'top-left', size: settings.fpsSize || 'm', detail: settings.fpsDetail !== false, backdrop: !!settings.fpsBackdrop, ...extra };
}
function placeOverlay() {
  if (!overlay) return;
  const area = screen.getPrimaryDisplay().bounds;
  const w = 230, h = 70, m = 14;
  const c = settings.fpsCorner || 'top-left';
  const x = c.includes('right') ? area.x + area.width - w - m : area.x + m;
  const y = c.includes('bottom') ? area.y + area.height - h - m : area.y + m;
  overlay.setBounds({ x, y, width: w, height: h });
}
function ensureOverlay() {
  if (overlay && !overlay.isDestroyed()) return overlay;
  overlay = new BrowserWindow({
    width: 230, height: 70, frame: false, transparent: true, resizable: false, movable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, title: 'Lumen FPS',
    webPreferences: { preload: path.join(__dirname, 'overlay-preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  overlay.setIgnoreMouseEvents(true);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlay.webContents.once('did-finish-load', () => overlay.webContents.send('overlay:config', overlayConfig()));
  placeOverlay();
  return overlay;
}
function showOverlay(extra) {
  const o = ensureOverlay();
  placeOverlay();
  const send2 = () => o.webContents.send('overlay:config', overlayConfig(extra));
  if (o.webContents.isLoading()) o.webContents.once('did-finish-load', send2); else send2();
  if (!o.isVisible()) o.showInactive(); // never steal focus from the game
}
function hideOverlay() { if (overlay && !overlay.isDestroyed()) overlay.hide(); }
function fpsHint(status) {
  if (status === 'needs-permission') return 'FPS counter needs a one-time permission. Open Lumen → Settings → Performance.';
  if (status === 'missing') return 'FPS reader not installed in this build.';
  return null;
}

async function onPlayStart(appid) {
  const g = library && library.games.find((x) => x.appid === appid);
  if (!g) return;
  const dir = g.source === 'custom' ? (/\.app$/i.test(g.exe) ? g.exe : path.dirname(g.exe)) : g.installDir;
  playingGame = { ...g, dir };
  if (boost) boost.start({ appid, name: g.name, installDir: dir });
  if (settings.fpsCounter && fps && fps.status !== 'unsupported') {
    overlayHidden = false;
    fps.start({ dir });
    setTimeout(() => { if (playingGame && playingGame.appid === appid && !overlayHidden) showOverlay({ hint: fpsHint(fps.status) }); }, 2500);
  }
}
function onPlayStop() {
  playingGame = null;
  if (fps) fps.stop();
  hideOverlay();
  if (boost) boost.stop();
}

/* ---------------- ending a game ---------------- */
const COMMON_DIRS = () => ['/Applications', path.join(os.homedir(), 'Applications'), os.homedir(), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Documents'), 'C:\\', 'C:\\Program Files', 'C:\\Program Files (x86)', '/usr/bin', '/usr/local/bin', '/opt', '/']
  .map((d) => path.resolve(d).toLowerCase());
async function stopGame(g) {
  if (!g) return { ok: false, error: 'Game not found' };
  const extraPids = [];
  const ext = tracker.externalPid(g.id);
  if (ext) extraPids.push(ext);
  let dir = g.source === 'custom' ? (/\.app$/i.test(g.exe) ? g.exe : path.dirname(g.exe)) : g.installDir;
  // A game added from somewhere like Downloads: don't sweep the whole folder, just its own .exe
  if (g.source === 'custom' && COMMON_DIRS().includes(path.resolve(dir).toLowerCase())) dir = null;
  const r = await killer.endGame({ dir, exe: g.source === 'custom' ? g.exe : null, extraPids });
  tracker.boost(30000);
  return r;
}
const runningGame = () => {
  const id = tracker && (tracker.running || tracker.externalRunning);
  return id && library ? library.games.find((x) => x.appid === id) : null;
};

/* ---------------- system stats ---------------- */
let prevCpu = os.cpus();
function cpuPercent() {
  const cur = os.cpus();
  let idle = 0; let total = 0;
  cur.forEach((c, i) => {
    const p = prevCpu[i] ? prevCpu[i].times : { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 };
    const t = c.times;
    total += (t.user - p.user) + (t.nice - p.nice) + (t.sys - p.sys) + (t.idle - p.idle) + (t.irq - p.irq);
    idle += t.idle - p.idle;
  });
  prevCpu = cur;
  return total > 0 ? Math.round(100 * (1 - idle / total)) : 0;
}

/* ---------------- IPC ---------------- */
const findGame = (id) => library && library.games.find((g) => g.id === id);

ipcMain.handle('library:get', async () => library || rescan());
ipcMain.handle('library:rescan', async () => rescan());
ipcMain.handle('game:launch', (_e, id) => launch(findGame(id)));
ipcMain.handle('game:stop', (_e, id) => stopGame(findGame(id)));
ipcMain.handle('game:update', (_e, id) => updateGame(findGame(id)));
ipcMain.handle('game:updating', () => [...updateOnly.keys()]);
ipcMain.handle('disk:get', () => diskSpace());
/* ---------- Steam friends ---------- */
let sfCache = { t: 0, data: null };
ipcMain.handle('steamfriends:get', async (_e, force) => {
  const user = library && library.user;
  if (!steamInfo.path || !user || !user.accountId) return { ok: false, error: 'Sign in to Steam on this PC first' };
  if (!force && sfCache.data && Date.now() - sfCache.t < 30000) return sfCache.data;
  const myId64 = steamFriends.toId64(user.accountId);
  let friends = steamFriends.localFriends(steamInfo.path, user.accountId);
  const key = (settings.steamApiKey || '').trim();
  let live = false;
  let error = null;
  if (key) {
    try {
      // the official list is the most accurate when the key works
      const ids = await steamFriends.friendIdsFromApi(key, myId64).catch(() => null);
      if (ids && ids.length) {
        const known = new Map(friends.map((f) => [f.id64, f]));
        friends = ids.map((id) => known.get(id) || { id64: id, code: steamFriends.toCode(id), name: 'Steam user', avatar: null });
      }
      const sum = await steamFriends.summaries(key, friends.map((f) => f.id64));
      friends = friends.map((f) => (sum[f.id64] ? { ...f, ...sum[f.id64], avatar: f.avatar && f.avatar.startsWith('file:') ? f.avatar : sum[f.id64].avatar || f.avatar } : f));
      live = true;
    } catch (e) { error = e.message; }
  }
  const data = { ok: true, myCode: user.accountId, myId64, myName: user.name, friends, live, hasKey: !!key, error };
  sfCache = { t: Date.now(), data };
  return data;
});
ipcMain.handle('steamfriends:add', async (_e, text) => {
  try {
    const r = await steamFriends.resolveInput(text, (settings.steamApiKey || '').trim());
    if (r.url) shell.openExternal(r.url);
    else shell.openExternal(`steam://friends/add/${r.id64}`);
    sfCache.t = 0;
    return { ok: true, id64: r.id64 || null };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('steamfriends:open', (_e, action, id64) => {
  if (!/^7656119\d{10}$/.test(String(id64))) return false;
  const urls = { message: `steam://friends/message/${id64}`, profile: `steam://url/SteamIDPage/${id64}`, friends: 'steam://open/friends' };
  if (urls[action]) shell.openExternal(urls[action]);
  return true;
});

ipcMain.handle('boost:get', () => (boost ? boost.view() : { enabled: false, active: null }));
ipcMain.handle('fps:status', () => ({ status: fps ? fps.status : 'unsupported', bundled: !!presentMonPath(), platform: process.platform }));
ipcMain.handle('fps:permission', async () => {
  const r = await requestFpsPermission();
  if (r.ok) notify('Almost done', 'Sign out of Windows and back in once. After that the FPS counter works in every game.');
  return r;
});
ipcMain.handle('fps:metalHud', (_e, on) => new Promise((resolve) => {
  if (!IS_MAC) return resolve({ ok: false });
  const args = on === undefined ? ['read', '-g', 'MetalForceHudEnabled'] : ['write', '-g', 'MetalForceHudEnabled', '-bool', on ? 'YES' : 'NO'];
  require('child_process').execFile('defaults', args, (err, out) => resolve({ ok: !err || on === undefined, on: on === undefined ? String(out || '').trim() === '1' : !!on }));
}));
ipcMain.handle('fps:preview', () => {
  const o = ensureOverlay();
  showOverlay();
  const sample = { fps: 144, low1: 118, gpu: { usage: 87, temp: 64 } };
  const tick = setInterval(() => { if (!o.isDestroyed()) o.webContents.send('fps', { ...sample, fps: 138 + Math.round(Math.random() * 10) }); }, 500);
  setTimeout(() => { clearInterval(tick); if (!playingGame) hideOverlay(); }, 5000);
  return true;
});
ipcMain.handle('steamctl:status', async () => (steamctl ? steamctl.status() : { state: 'nosteam' }));
ipcMain.handle('steamctl:enable', async (_e, on) => {
  try { steamctl.setEnabled(!!on); return { ok: true, status: await steamctl.status() }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('steam:restart', () => restartSteam());
ipcMain.handle('dl:action', async (_e, action, appid) => {
  if (!steamctl || !steamctl.enabled()) return { ok: false, error: 'Switch on Steam control in Settings → Library first' };
  try {
    if (action === 'pauseAll') await steamctl.pauseAll();
    else if (action === 'resumeAll') await steamctl.resumeAll();
    else if (['pause', 'resume', 'queue', 'top', 'remove'].includes(action)) await steamctl[action](appid);
    else return { ok: false, error: 'Unknown action' };
    setTimeout(() => dl && dl.poll(), 1500);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: /ECONNREFUSED|not answering|fetch failed/i.test(e.message) ? 'Steam isn\'t open, or needs restarting once after switching Steam control on' : e.message };
  }
});
ipcMain.handle('game:folder', (_e, id) => { const g = findGame(id); if (g && g.installDir) shell.openPath(g.installDir); });
ipcMain.handle('game:store', (_e, id) => {
  const g = findGame(id);
  if (!g) return;
  if (g.source === 'steam') shell.openExternal(`steam://store/${g.appid}`);
  else if (g.source === 'epic') shell.openExternal('com.epicgames.launcher://store');
});
ipcMain.handle('game:properties', (_e, id) => { const g = findGame(id); if (g && g.source === 'steam') shell.openExternal(`steam://gameproperties/${g.appid}`); });
ipcMain.handle('game:uninstall', (_e, id) => { const g = findGame(id); if (g && g.source === 'steam') shell.openExternal(`steam://uninstall/${g.appid}`); });
ipcMain.handle('game:validate', (_e, id) => { const g = findGame(id); if (g && g.source === 'steam') shell.openExternal(`steam://validate/${g.appid}`); });
ipcMain.handle('steam:downloads', () => shell.openExternal('steam://open/downloads'));

ipcMain.handle('custom:add', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Add a game',
    buttonLabel: 'Add game',
    properties: ['openFile'],
    defaultPath: IS_MAC ? '/Applications' : undefined,
    filters: IS_WIN
      ? [{ name: 'Programs', extensions: ['exe', 'lnk', 'bat', 'url'] }, { name: 'All files', extensions: ['*'] }]
      : IS_MAC ? [{ name: 'Apps', extensions: ['app'] }, { name: 'All files', extensions: ['*'] }]
      : [{ name: 'All files', extensions: ['*'] }, { name: 'Shortcuts and scripts', extensions: ['desktop', 'sh', 'AppImage', 'x86_64'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const exe = r.filePaths[0];
  let name = '';
  if (/\.desktop$/i.test(exe)) { try { const m = fs.readFileSync(exe, 'utf8').match(/^Name=(.+)$/m); if (m) name = m[1].trim(); } catch { /* ignore */ } }
  if (!name) {
    name = artwork.cleanName(path.basename(exe)) || path.basename(exe);
    name = name.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const id = `custom:${crypto.randomBytes(5).toString('hex')}`;
  settings.customGames = [...(settings.customGames || []), { id, name, exe, added: Date.now() }];
  store.saveSettings(settings);
  let found = null;
  if (settings.onlineArt) {
    const res = await withTimeout(artwork.findByName(name, { sgdbKey: settings.sgdbKey }), 12000);
    artwork.setFound(id, res, name);
    found = res ? res.match : null;
    // Use the proper title when we're confident it's the same game
    if (res && artwork.similarity(name, res.match) >= 0.85 && res.match.length <= 60) {
      const c = settings.customGames.find((x) => x.id === id);
      if (c) { c.name = res.match.replace(/[™®]/g, '').trim(); store.saveSettings(settings); }
    }
  }
  await rescan();
  return { library, id, found };
});
ipcMain.handle('custom:rename', async (_e, id, name) => {
  const c = (settings.customGames || []).find((x) => x.id === id);
  if (c && name && name.trim()) { c.name = name.trim().slice(0, 80); store.saveSettings(settings); }
  return rescan();
});
ipcMain.handle('custom:remove', async (_e, id) => {
  settings.customGames = (settings.customGames || []).filter((x) => x.id !== id);
  store.saveSettings(settings);
  return rescan();
});

ipcMain.handle('art:set', async (_e, id, kind) => {
  const r = await dialog.showOpenDialog(win, {
    title: kind === 'hero' ? 'Choose a background image' : kind === 'logo' ? 'Choose a logo (transparent PNG works best)' : 'Choose a cover image (tall works best)',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  saveCustomArt(id, kind, { srcPath: r.filePaths[0] });
  return rescan();
});
// Save an image (file path or raw bytes) as a game's custom artwork
function saveCustomArt(id, kind, { srcPath, buffer, ext }) {
  const dir = path.join(store.dir(), 'artwork');
  fs.mkdirSync(dir, { recursive: true });
  const safe = id.replace(/[^a-z0-9]+/gi, '_');
  const dest = path.join(dir, `${safe}-${kind}-${Date.now()}${ext || (srcPath ? path.extname(srcPath).toLowerCase() : '.png')}`);
  if (srcPath) fs.copyFileSync(srcPath, dest); else fs.writeFileSync(dest, buffer);
  const all = { ...(settings.customArt || {}) };
  const prev = all[id] && all[id][kind];
  all[id] = { ...(all[id] || {}), [kind]: fileUrl(dest) };
  settings.customArt = all;
  store.saveSettings(settings);
  if (prev) {
    try {
      const fp = decodeURIComponent(new URL(prev).pathname).replace(/^\/([A-Za-z]:)/, '$1');
      if (path.dirname(path.normalize(fp)) === dir) fs.unlinkSync(fp);
    } catch { /* ignore */ }
  }
}

// Paste: an image copied in the browser, or a copied image link
ipcMain.handle('art:paste', async (_e, id, kind) => {
  const img = clipboard.readImage();
  if (img && !img.isEmpty()) {
    saveCustomArt(id, kind, { buffer: img.toPNG(), ext: '.png' });
    return { ok: true, library: await rescan() };
  }
  const text = (clipboard.readText() || '').trim();
  if (/^https?:\/\/\S+$/i.test(text)) {
    try {
      const res = await net.fetch(text, { headers: { 'User-Agent': 'Mozilla/5.0 Lumen' } });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) return { ok: false, error: 'That link isn\'t an image. In the browser, right-click the picture → Copy image.' };
      const ext = type.includes('png') ? '.png' : type.includes('webp') ? '.webp' : type.includes('gif') ? '.gif' : '.jpg';
      saveCustomArt(id, kind, { buffer: Buffer.from(await res.arrayBuffer()), ext });
      return { ok: true, library: await rescan() };
    } catch {
      return { ok: false, error: 'Couldn\'t download that image.' };
    }
  }
  return { ok: false, error: 'Nothing to paste. In the browser, right-click a picture → Copy image, then try again.' };
});

ipcMain.handle('art:web', (_e, id, kind) => {
  const g = findGame(id);
  if (!g) return;
  const q = kind === 'hero' ? `${g.name} wallpaper 1920x1080` : kind === 'logo' ? `${g.name} logo png transparent` : `${g.name} game cover art`;
  shell.openExternal(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`);
});

ipcMain.handle('art:find', async (_e, id, query) => {
  const g = findGame(id);
  if (!g) return null;
  const term = (query || g.name || '').trim();
  const r = await withTimeout(artwork.findByName(term, { sgdbKey: settings.sgdbKey }), 15000);
  if (r || !query) artwork.setFound(id, r, term);
  return { library: await rescan(), match: r ? r.match : null, source: r ? r.source : null };
});
ipcMain.handle('art:reset', async (_e, id) => {
  const all = { ...(settings.customArt || {}) };
  delete all[id];
  settings.customArt = all;
  store.saveSettings(settings);
  return rescan();
});

ipcMain.handle('settings:get', () => settings);
ipcMain.handle('settings:set', async (_e, patch) => {
  const before = settings;
  settings = { ...settings, ...patch };
  store.saveSettings(settings);
  if (patch.hotkey !== undefined) registerHotkey();
  if (patch.launchOnStartup !== undefined) applyLoginItem();
  if (patch.lowEnd !== undefined && dl) dl.start(settings.lowEnd ? 5000 : 2000);
  const needsRestart = before.disableGpu !== settings.disableGpu || (settings.disableGpu && before.lowEnd !== settings.lowEnd) || (before.frameRate || 'vsync') !== (settings.frameRate || 'vsync');
  if (patch.lowEnd !== undefined && tracker) tracker.scanEvery = settings.lowEnd ? 30000 : 10000;
  if (['fpsCorner', 'fpsSize', 'fpsDetail', 'fpsBackdrop'].some((k) => patch[k] !== undefined) && overlay && !overlay.isDestroyed()) { placeOverlay(); overlay.webContents.send('overlay:config', overlayConfig()); }
  if (patch.fpsCounter === false) { if (fps) fps.stop(); hideOverlay(); }
  if (patch.fpsCounter === true && playingGame && fps) { fps.start({ dir: playingGame.dir }); showOverlay({ hint: fpsHint(fps.status) }); }
  if (patch.fpsHotkey !== undefined) registerHotkey();
  if (patch.boost === false && boost) boost.stop();
  if (patch.boost === true && boost && playingGame) boost.start({ appid: playingGame.appid, name: playingGame.name, installDir: playingGame.dir });
  if (patch.boost !== undefined && boost) send('boost:changed', boost.view());
  const needsRescan = ['steamPath', 'includeEpic', 'onlineArt'].some((k) => patch[k] !== undefined);
  if (patch.onlineArt) fetchOnlineArt();
  if (social && (patch.appearOffline !== undefined || patch.sharePlaying !== undefined || patch.friendsServer !== undefined)) social.start();
  if (patch.sgdbKey !== undefined) { artwork.forgetMisses(); fetchOnlineArt(); }
  if (patch.autoUpdate !== undefined && updater) updater.setAuto(settings.autoUpdate);
  return { settings, needsRestart, needsRescan };
});

/* ---------- friends ---------- */
const NUDGE_TEXT = { fire: (n) => `🔥 ${n} sent you a fire`, wave: (n) => `👋 ${n} waved at you`, geton: (n) => `🎮 ${n} says get on!`, gg: (n) => `🏆 ${n} says GG` };
function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: iconPath, silent: false });
  n.on('click', () => { showWindow(); if (onClick) onClick(); });
  n.show();
}
const socialCall = (fn) => async (...args) => {
  try { return { ok: true, ...(await fn(...args)) }; } catch (e) { return { ok: false, error: e.message, view: social.view() }; }
};
ipcMain.handle('social:get', () => social.view());
ipcMain.handle('social:refresh', () => social.beat());
ipcMain.handle('social:register', socialCall(async (_e, name) => ({ view: await social.register(name) })));
ipcMain.handle('social:rename', socialCall(async (_e, name) => ({ view: await social.rename(name) })));
ipcMain.handle('social:add', socialCall(async (_e, code) => { const r = await social.addFriend(code); return { state: r.state, name: r.name, view: social.view() }; }));
ipcMain.handle('social:respond', socialCall(async (_e, id, accept) => ({ view: await social.respond(id, accept) })));
ipcMain.handle('social:remove', socialCall(async (_e, id) => ({ view: await social.remove(id) })));
ipcMain.handle('social:block', socialCall(async (_e, id) => ({ view: await social.block(id) })));
ipcMain.handle('social:nudge', socialCall(async (_e, to, kind) => social.nudge(to, kind)));
ipcMain.handle('social:delete', socialCall(async () => ({ view: await social.deleteProfile() })));
ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text || '')); return true; });

ipcMain.handle('activity:get', () => tracker.summary());
ipcMain.handle('activity:reset', () => { tracker.reset(); return tracker.summary(); });
ipcMain.handle('downloads:get', () => (dl ? dl.list() : []));

ipcMain.handle('captures:get', () => {
  if (!library || !library.steam.found || !library.user) return [];
  return steam.screenshots(library.steam.path, library.user.accountId);
});
ipcMain.handle('captures:open', (_e, p) => shell.showItemInFolder(p));

ipcMain.handle('stats:get', () => ({ cpu: cpuPercent(), memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem() }));

ipcMain.handle('app:dataFolder', () => shell.openPath(store.dir()));
ipcMain.handle('app:restart', () => { quitting = true; app.relaunch(); app.exit(0); });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), platform: process.platform, packaged: app.isPackaged, flatpak: IS_FLATPAK }));
ipcMain.handle('update:status', () => (updater ? updater.status : { state: 'dev' }));
ipcMain.handle('update:check', () => (updater ? updater.check() : null));
ipcMain.handle('update:download', () => {
  if (IS_MAC) { shell.openExternal('https://github.com/buksharchie5-collab/lumen/releases/latest'); return 'opened'; }
  return updater && updater.download();
});
ipcMain.handle('update:install', () => {
  if (!updater) return false;
  quitting = true; // let the window actually close instead of hiding to tray
  if (tracker) tracker.stop();
  return updater.install();
});

ipcMain.on('win:min', () => win && win.minimize());
ipcMain.on('win:max', () => win && (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.on('win:close', () => win && win.close());

/* ---------------- lifecycle ---------------- */
app.on('second-instance', showWindow);
app.on('activate', showWindow); // clicking the Dock icon

app.whenReady().then(async () => {
  app.setAppUserModelId('uk.archie.lumen');
  tracker = new Tracker();
  dl = new Downloads();
  steamctl = new SteamControl(() => steamInfo.path);
  boost = new Boost({ getSettings: () => settings, steamctl, onChange: (v) => send('boost:changed', v) });
  boost.recover();
  fps = new FpsMonitor();
  fps.on('sample', (d) => { if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.webContents.send('fps', d); });
  fps.on('status', ({ status }) => {
    send('fps:changed', { status });
    if (playingGame && overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.webContents.send('overlay:config', overlayConfig({ hint: fpsHint(status) }));
  });
  tracker.ignore = () => new Set((settings.backgroundApps || []).map(String));
  tracker.games = () => (library ? library.games : [])
    .filter((g) => g.installed && g.installDir && (g.source === 'steam' || g.source === 'epic') && !tracker.ignore().has(g.appid))
    .map((g) => ({ appid: g.appid, dir: g.installDir }));
  tracker.scanEvery = settings.lowEnd ? 30000 : 10000;
  social = new Social(() => settings);
  social.ctx = () => {
    const sum = tracker.summary();
    const r = tracker.running;
    let running = null;
    if (r) {
      const g = library && library.games.find((x) => x.appid === r);
      running = { name: g ? g.name : 'a game', appid: r, source: g ? g.source : 'steam', since: sum.runningSince || Date.now() };
    }
    return { running, sessions: sum.sessions };
  };
  social.on('change', (v) => send('social:changed', v));
  social.on('nudge', (n) => {
    const text = (NUDGE_TEXT[n.kind] || NUDGE_TEXT.wave)(n.from.name);
    send('social:nudge', { ...n, text });
    if (settings.notifyNudges !== false) notify('Lumen', text, () => send('nav:view', 'friends'));
  });
  social.on('friendPlaying', (f) => {
    send('social:event', { type: 'playing', friend: f });
    if (settings.notifyFriends !== false) notify(`${f.name} started playing`, f.game.name, () => send('nav:view', 'friends'));
  });
  social.on('request', (r) => {
    send('social:event', { type: 'request', friend: r });
    notify('Friend request', `${r.name} wants to be friends on Lumen`, () => send('nav:view', 'friends'));
  });
  social.start();
  social.discover();
  setInterval(() => social.discover(), 3 * 3600 * 1000);

  tracker.on('started', (d) => {
    if (updateOnly.has(d.appid)) { onGameStarted(d.appid); return; } // don't announce a game we're about to close
    send('game:running', d); social.poke(); refreshTrayMenu();
    startReminder(d.appid);
    onPlayStart(d.appid);
  });
  tracker.on('stopped', (d) => {
    send('game:stopped', d);
    social.poke();
    refreshTrayMenu();
    clearInterval(reminderTimer);
    onPlayStop();
    // Steam updates playtime after a session; refresh shortly after
    setTimeout(rescanAndSend, 4000);
  });
  dl.on('change', (list) => send('downloads:changed', list));
  dl.on('finished', async (item) => {
    const lib = await rescan();
    send('library:updated', lib);
    const g = lib.games.find((x) => x.appid === item.appid && x.source === 'steam');
    if (g && g.installed && !g.download) {
      send('downloads:finished', { id: g.id, name: g.name, newInstall: item.newInstall });
      if (settings.notifyDownloads && Notification.isSupported() && (!win || !win.isFocused())) {
        const n = new Notification({ title: item.newInstall ? 'Ready to play' : 'Update finished', body: `${g.name} is ready.`, icon: iconPath });
        n.on('click', showWindow);
        n.show();
      }
    }
  });

  await rescan();
  createWindow();
  createTray();
  registerHotkey();
  applyLoginItem();
  tracker.start();
  dl.setLibraries(steamInfo.libraries);
  dl.start(settings.lowEnd ? 5000 : 2000);
  setTimeout(fetchOnlineArt, 1500);
  updater = new Updater();
  updater.on('status', (st) => {
    send('update:status', st);
    if (st.state === 'ready' || st.state === 'latest') refreshTrayMenu();
    if (st.state === 'ready' && tray) tray.setToolTip(`Lumen: update ${st.next} ready, restart to install`);
  });
  updater.start(settings.autoUpdate);
});

app.on('before-quit', () => { quitting = true; if (tracker) tracker.stop(); if (dl) dl.stop(); if (boost) boost.stop(); if (fps) fps.stop(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
