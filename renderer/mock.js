// Browser-only preview data. Ignored inside the real app (window.lumen exists there).
if (!window.lumen) {
  const cdn = (id, f) => [`https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/${f}`];
  const day = 86400000;
  const now = Date.now();
  const raw = [
    [3527290, 'PEAK', 0.2, 4210, 1.1e9], [1172470, 'Apex Legends', 1, 15020, 7.8e10], [730, 'Counter-Strike 2', 3, 39120, 3.4e10],
    [1145360, 'Hades', 9, 2840, 1.6e10], [413150, 'Stardew Valley', 40, 9100, 6.2e8], [1086940, "Baldur's Gate 3", 14, 7720, 1.4e11],
    [892970, 'Valheim', 22, 3300, 1.2e9], [252490, 'Rust', 70, 12800, 3.1e10], [1623730, 'Palworld', 120, 1900, 2.5e10],
    [1966720, 'Lethal Company', 5, 2450, 1.1e9], [945360, 'Among Us', 200, 600, 3e8], [367520, 'Hollow Knight', 300, 3800, 9e9],
    [2358720, 'Black Myth: Wukong', 0, 0, 1.3e11],
  ];
  const games = raw.map(([id, name, ago, mins, size], i) => ({
    id: `steam:${id}`, source: 'steam', appid: String(id), name, installDir: `C:\\Program Files (x86)\\Steam\\steamapps\\common\\${name}`, library: 'C:\\Program Files (x86)\\Steam', sizeBytes: size,
    lastPlayed: ago ? now - ago * day : 0, lastUpdated: now - (i + 1) * 3 * day, playtimeMin: mins, installed: i !== 12, download: i === 2 ? 'downloading' : i === 12 ? 'downloading' : null,
    art: { hero: cdn(id, 'library_hero.jpg'), logo: cdn(id, 'logo.png'), capsule: cdn(id, 'library_600x900.jpg'), header: cdn(id, 'header.jpg') },
  }));
  games.push({ id: 'epic:Fortnite', source: 'epic', appid: 'Fortnite', name: 'Fortnite', sizeBytes: 3.2e10, lastPlayed: now - 8 * day, playtimeMin: 0, installed: true, art: { hero: [], logo: [], capsule: [], header: [] } });
  games.push({ id: 'custom:abc', source: 'custom', appid: 'custom:abc', name: 'Minecraft Launcher', exe: 'C:\\Games\\Minecraft\\MinecraftLauncher.exe', installDir: 'C:\\Games\\Minecraft', sizeBytes: 0, lastPlayed: now - 30 * day, playtimeMin: 310, installed: true, art: { hero: [], logo: [], capsule: [], header: [] } });

  const sessions = [];
  for (let d = 0; d < 40; d++) {
    if (Math.random() < 0.3) continue;
    const start = now - d * day - Math.random() * 6 * 3600000;
    const g = games[Math.floor(Math.random() * 6)];
    sessions.push({ appid: g.appid, start, end: start + (20 + Math.random() * 200) * 60000 });
  }
  let settings = { lowEnd: false, noBlur: false, noAnimations: false, noAmbient: false, lowResArt: false, smoothScroll: true, disableGpu: false, statsInterval: 2000, accent: 'mono', glass: 'normal', cardSize: 'm', showClock: true, steamPath: '', includeEpic: true, hideUninstalled: true, onlineArt: true, backgroundApps: ['431960'], frameRate: 'vsync', playReminder: 0, boost: false, boostPower: true, boostPriority: true, boostDownloads: true, fpsCounter: true, fpsCorner: 'top-left', fpsSize: 'm', fpsDetail: true, fpsBackdrop: false, sgdbKey: '', steamApiKey: 'x', favorites: ['steam:3527290', 'steam:1145360'], hidden: [], customGames: [{ id: 'custom:abc', name: 'Minecraft Launcher', exe: 'C:\\Games\\Minecraft\\MinecraftLauncher.exe' }], customArt: {}, launchOnStartup: false, startMinimized: false, closeToTray: true, minimizeOnLaunch: true, notifyDownloads: true, autoUpdate: true, sharePlaying: true, appearOffline: false, notifyFriends: true, notifyNudges: true, hotkey: 'Control+Shift+L' };
  const lib = { games, steam: { found: true, path: 'C:\\Program Files (x86)\\Steam', libraries: ['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'], count: 13 }, epic: { found: true, path: '', count: 1 }, custom: { count: 1 }, user: { name: 'Archie', avatar: null } };
  let dlp = 0.41;
  const dls = () => [
    { appid: '2358720', name: 'Black Myth: Wukong', state: 'downloading', total: 1.3e11, done: 1.3e11 * dlp, progress: dlp, speed: 3.1e7, eta: Math.round((1.3e11 * (1 - dlp)) / 3.1e7), newInstall: true },
    { appid: '3527290', name: 'PEAK', state: 'paused', total: 4e8, done: 1e8, progress: 0.25, speed: 0, eta: null, newInstall: false },
    { appid: '1145360', name: 'Hades', state: 'paused', total: 2.68e9, done: 6.7e6, progress: 0.0025, speed: 0, eta: null, newInstall: false },
    { appid: '367520', name: 'Hollow Knight', state: 'queued', total: 1.97e8, done: 0, progress: 0, speed: 0, eta: null, newInstall: false },
    { appid: '730', name: 'Counter-Strike 2', state: 'queued', total: 9e8, done: 0, progress: 0, speed: 0, eta: null, newInstall: false },
  ];
  const listeners = {};
  const on = (k) => (cb) => { (listeners[k] = listeners[k] || []).push(cb); return () => {}; };
  setInterval(() => { dlp = Math.min(0.99, dlp + 0.004); (listeners.dl || []).forEach((f) => f(dls())); }, 2000);
  window.lumen = {
    getLibrary: async () => lib, rescan: async () => lib,
    launch: async (id) => { console.log('launch', id); setTimeout(() => (listeners.run || []).forEach((f) => f({ appid: id.split(':')[1], since: Date.now() })), 1500); return { ok: true }; },
    updateGame: async () => ({ ok: true, via: 'steam' }), diskSpace: async () => [{ label: 'C:', free: 2.1e11, total: 1e12 }, { label: 'D:', free: 4e10, total: 5e11 }], steamctlStatus: async () => ({ state: window.__ctl || 'off' }), steamctlEnable: async () => { window.__ctl = 'restart'; return { ok: true, status: { state: 'restart' } }; }, restartSteam: async () => { window.__ctl = 'ready'; return true; }, dlAction: async () => ({ ok: true }), updatingList: async () => [], onUpdated: on('x'),
    stopGame: async () => { setTimeout(() => (listeners.stop || []).forEach((f) => f({ duration: 3600000 })), 400); return { ok: true, forced: false }; },
    openFolder: async () => {}, openStore: async () => {}, openProperties: async () => {}, uninstall: async () => {}, validate: async () => {}, openSteamDownloads: async () => {},
    addCustom: async () => null, renameCustom: async () => lib, removeCustom: async () => lib, setArt: async () => lib, resetArt: async () => lib, findArt: async () => ({ library: lib, match: 'Minecraft' }), pasteArt: async () => ({ ok: false, error: 'Nothing to paste' }), webArt: async () => {},
    getSettings: async () => settings,
    setSettings: async (p) => { settings = { ...settings, ...p }; return { settings, needsRestart: 'disableGpu' in p, needsRescan: false }; },
    getActivity: async () => ({ since: now - 45 * day, sessions, running: null }),
    resetActivity: async () => ({ since: now, sessions: [], running: null }),
    getDownloads: async () => dls(),
    getCaptures: async () => [], showCapture: async () => {},
    getStats: async () => ({ cpu: Math.round(8 + Math.random() * 20), memUsed: 11.2e9, memTotal: 34.3e9 }),
    openDataFolder: async () => {}, restart: async () => {}, info: async () => ({ version: '2.2.0', platform: 'win32', flatpak: false }),
    updateStatus: async () => ({ state: 'latest', version: '2.4.1' }), checkUpdate: async () => ({ state: 'latest', version: '2.4.1', checkedAt: Date.now() }), downloadUpdate: async () => {}, installUpdate: async () => true, onUpdate: on('x'),
    boostGet: async () => ({ enabled: settings.boost, active: settings.boost ? { name: 'PEAK', steps: [{ ok: true, text: 'High performance power plan' }, { ok: true, text: 'Lumen moved out of the way' }, { ok: true, text: 'Game set to high priority' }] } : null }), onBoost: on('x'),
    fpsStatus: async () => ({ status: 'needs-permission', platform: 'win32', bundled: true }), fpsPermission: async () => ({ ok: true }), fpsPreview: async () => true, onFps: on('x'),
    steamFriends: async () => ({ ok: true, myCode: '12345678', myId64: '76561197972611406', live: !!settings.steamApiKey, hasKey: !!settings.steamApiKey, friends: [
      { id64: '76561198059031160', code: '98765432', name: 'Ollie', avatar: null, state: 1, game: { name: 'Rust', appid: '252490' } },
      { id64: '76561197971489072', code: '11223344', name: 'Maya', avatar: null, state: 1, game: null },
      { id64: '76561197971489073', code: '11223345', name: 'Jayden', avatar: null, state: 0, game: null, lastSeen: Date.now() - 7200000 } ] }),
    steamFriendAdd: async (t) => (/^\d+$/.test(t) ? { ok: true } : { ok: false, error: 'That doesn\'t look like a Steam friend code or profile link' }), steamFriendOpen: async () => true,
    metalHud: async (on) => ({ ok: true, on: on === undefined ? false : !!on }),
    minimize() {}, maximize() {}, close() {},
    social: (() => {
      const wk = '2026-W50';
      let v = { available: true, signedIn: true, profile: { id: 'me', code: 'LUMEN-NFV8', name: 'Archie' }, error: null,
        stats: { weekId: wk, weekMinutes: 412, lastWeekMinutes: 380, streak: 4, playedToday: false },
        friends: [
          { id: 'a1', name: 'Ollie', online: true, status: 'playing', game: { name: 'Rust', appid: '252490', source: 'steam', since: Date.now() - 42 * 60000 }, weekId: wk, weekMinutes: 655, streak: 9, lastSeen: Date.now() },
          { id: 'a2', name: 'Maya', online: true, status: 'online', game: null, weekId: wk, weekMinutes: 230, streak: 2, lastSeen: Date.now() },
          { id: 'a3', name: 'Jayden', online: false, status: 'offline', game: null, weekId: wk, weekMinutes: 95, streak: 0, lastSeen: Date.now() - 5 * 3600000 },
          { id: 'a4', name: 'Sam', online: false, status: 'offline', game: null, weekId: '2026-W49', weekMinutes: 900, streak: 0, lastSeen: Date.now() - 4 * 86400000 },
        ],
        incoming: [{ id: 'r1', name: 'Leo', code: 'LUMEN-Q7XP' }], outgoing: [{ id: 'r2', name: 'Ava', code: 'LUMEN-KK3M' }], nudges: [] };
      const ok = (extra) => async () => ({ ok: true, view: v, ...extra });
      return { get: async () => v, refresh: async () => v, register: ok(), rename: ok(), add: ok({ state: 'pending', name: 'Leo' }), respond: ok(), remove: ok(), block: ok(), nudge: async () => ({ ok: true }), remove_profile: ok(), onChange: on('x'), onNudge: on('x'), onEvent: on('x') };
    })(),
    copy: async () => true, onNavView: on('x'),
    onWinState: on('x'), onLibrary: on('x'), onRunning: on('run'), onStopped: on('stop'), onDownloads: on('dl'), onDownloadDone: on('x'), onBack: on('x'), onToast: on('x'),
  };
}
