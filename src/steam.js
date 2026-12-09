'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { parseVDF, get } = require('./vdf');

const STEAMID64_BASE = 76561197960265728n;
// Things that live in steamapps but aren't games
const SKIP_IDS = new Set(['228980', '1070560', '1391110', '1628350', '1493710', '250820', '1826330', '1161040', '2180100']);
const SKIP_NAME = /redistributable|steam linux runtime|proton|steamvr|steamworks common|dedicated server|soundtrack|\bsdk\b/i;

// Steam AppState flags
const F = {
  UpdateRequired: 2, FullyInstalled: 4, UpdateRunning: 256, UpdatePaused: 512, UpdateStarted: 1024,
  Validating: 131072, Preallocating: 524288, Downloading: 1048576, Staging: 2097152, Committing: 4194304,
};

const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const fileUrl = (p) => pathToFileURL(p).href;
// Steam clears the "fully installed" flag while an update is queued or paused,
// even though the game is still on disk and playable. Check the folder too.
const hasFiles = (dir) => { try { return fs.readdirSync(dir).length > 0; } catch { return false; } };
const isInstalled = (m, dir) => (m.flags & F.FullyInstalled) === F.FullyInstalled || (m.sizeBytes > 0 && !!m.installdir && hasFiles(path.join(dir, 'common', m.installdir)));

function findSteamPath(override) {
  if (override && exists(override)) return override;
  if (process.platform === 'win32') {
    const keys = [['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath']];
    for (const [key, val] of keys) {
      try {
        const out = execFileSync('reg', ['query', key, '/v', val], { encoding: 'utf8', windowsHide: true });
        const m = out.match(/REG_SZ\s+(.+)/);
        if (m) {
          const p = path.normalize(m[1].trim());
          if (exists(p)) return p;
        }
      } catch { /* not found */ }
    }
    for (const p of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam', 'D:\\Steam', 'D:\\Program Files (x86)\\Steam']) {
      if (exists(path.join(p, 'steamapps'))) return p;
    }
    return null;
  }
  const home = os.homedir();
  const cands = process.platform === 'darwin'
    ? [path.join(home, 'Library/Application Support/Steam')]
    : [path.join(home, '.steam/steam'), path.join(home, '.local/share/Steam'), path.join(home, '.var/app/com.valvesoftware.Steam/.local/share/Steam')];
  return cands.find((p) => exists(path.join(p, 'steamapps'))) || null;
}

function getLibraries(steamPath) {
  const libs = new Set([path.normalize(steamPath)]);
  const txt = readText(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  if (txt) {
    const root = get(parseVDF(txt), 'libraryfolders') || {};
    for (const v of Object.values(root)) {
      const p = typeof v === 'object' ? v.path : null;
      if (p && exists(path.join(p, 'steamapps'))) libs.add(path.normalize(p));
    }
  }
  return [...libs];
}

function getActiveUser(steamPath) {
  const txt = readText(path.join(steamPath, 'config', 'loginusers.vdf'));
  if (!txt) return null;
  const users = get(parseVDF(txt), 'users') || {};
  let best = null;
  for (const [id, u] of Object.entries(users)) {
    const score = (get(u, 'MostRecent') === '1' ? 1e12 : 0) + Number(get(u, 'Timestamp') || 0);
    if (!best || score > best.score) best = { id, u, score };
  }
  if (!best) return null;
  let accountId = null;
  try { accountId = String(BigInt(best.id) - STEAMID64_BASE); } catch { /* bad id */ }
  const avatar = path.join(steamPath, 'config', 'avatarcache', `${best.id}.png`);
  return {
    steamId: best.id,
    accountId,
    name: get(best.u, 'PersonaName') || get(best.u, 'AccountName') || 'Steam user',
    avatar: exists(avatar) ? fileUrl(avatar) : null,
  };
}

function getPlaytimes(steamPath, accountId) {
  const map = {};
  if (!accountId) return map;
  const txt = readText(path.join(steamPath, 'userdata', accountId, 'config', 'localconfig.vdf'));
  if (!txt) return map;
  const apps = get(parseVDF(txt), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps') || {};
  for (const [id, a] of Object.entries(apps)) {
    map[id] = { playtime: Number(get(a, 'Playtime') || 0), lastPlayed: Number(get(a, 'LastPlayed') || 0) };
  }
  return map;
}

// Steam's local art cache. Old: librarycache/<id>_library_hero.jpg  New (2024+): librarycache/<id>/<hash>/library_hero.jpg
const ART_NAMES = { hero: 'library_hero', logo: 'logo', capsule: 'library_600x900', header: 'header' };
function findLocalArt(steamPath, appid) {
  const base = path.join(steamPath, 'appcache', 'librarycache');
  const found = {};
  for (const [k, n] of Object.entries(ART_NAMES)) {
    for (const ext of ['.jpg', '.png']) {
      const p = path.join(base, `${appid}_${n}${ext}`);
      if (exists(p)) { found[k] = fileUrl(p); break; }
    }
  }
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory() && depth < 2) walk(full, depth + 1);
      else if (e.isFile()) {
        const stem = e.name.replace(/\.(jpg|png|jpeg)$/i, '');
        for (const [k, n] of Object.entries(ART_NAMES)) {
          if ((stem === n || stem === `${n}_2x`) && !found[k]) found[k] = fileUrl(full);
        }
      }
    }
  };
  walk(path.join(base, String(appid)), 0);
  return found;
}

// remote = URLs discovered through Steam's store API (handles new hashed CDN paths)
function artFor(steamPath, appid, remote = {}) {
  const local = findLocalArt(steamPath, appid);
  const cdnA = `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}`;
  const cdnB = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}`;
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const chain = (key, file) => uniq([local[key], remote[key], `${cdnA}/${file}`, `${cdnB}/${file}`]);
  return {
    hero: chain('hero', 'library_hero.jpg'),
    logo: chain('logo', 'logo.png'),
    capsule: chain('capsule', 'library_600x900.jpg'),
    header: chain('header', 'header.jpg'),
  };
}

function readManifest(file) {
  const txt = readText(file);
  if (!txt) return null;
  const st = get(parseVDF(txt), 'AppState');
  if (!st) return null;
  const appid = String(get(st, 'appid') || (path.basename(file).match(/\d+/) || [''])[0]);
  const flags = Number(get(st, 'StateFlags') || 0);
  const n = (k) => Number(get(st, k) || 0);
  return {
    appid,
    name: get(st, 'name') || `App ${appid}`,
    flags,
    installdir: get(st, 'installdir') || '',
    sizeBytes: n('SizeOnDisk'),
    lastPlayed: n('LastPlayed'),
    lastUpdated: n('LastUpdated'),
    buildid: get(st, 'buildid') || '',
    targetBuild: get(st, 'TargetBuildID') || '',
    toDownload: n('BytesToDownload'),
    downloaded: n('BytesDownloaded'),
    toStage: n('BytesToStage'),
    staged: n('BytesStaged'),
  };
}

function* manifests(libraries) {
  for (const lib of libraries) {
    const dir = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      const m = readManifest(path.join(dir, f));
      if (m) yield { lib, dir, m };
    }
  }
}

const skip = (m) => SKIP_IDS.has(m.appid) || SKIP_NAME.test(m.name);

function downloadState(m) {
  const f = m.flags;
  const pendingBytes = m.toDownload > m.downloaded || m.toStage > m.staged;
  if (f & F.UpdatePaused) return 'paused';
  if (f & (F.Downloading | F.Preallocating)) return 'downloading';
  if (f & (F.Staging | F.Committing)) return 'installing';
  if (f & F.Validating) return 'verifying';
  if (f & (F.UpdateRunning | F.UpdateStarted)) return pendingBytes ? 'downloading' : 'installing';
  if (f & F.UpdateRequired) return 'queued';
  return null;
}

function scan(settings = {}, remoteArt = {}) {
  const steamPath = findSteamPath(settings.steamPath);
  if (!steamPath) return { found: false, path: null, user: null, games: [], libraries: [] };
  const libraries = getLibraries(steamPath);
  const user = getActiveUser(steamPath);
  const times = getPlaytimes(steamPath, user && user.accountId);
  const games = [];
  const seen = new Set();
  for (const { lib, dir, m } of manifests(libraries)) {
    if (seen.has(m.appid) || skip(m)) continue;
    seen.add(m.appid);
    const t = times[m.appid] || {};
    games.push({
      id: `steam:${m.appid}`,
      source: 'steam',
      appid: m.appid,
      name: m.name,
      // no folder name = unknown location; never fall back to the shared "common" folder
      installDir: m.installdir ? path.join(dir, 'common', m.installdir) : null,
      library: lib,
      sizeBytes: m.sizeBytes,
      lastPlayed: Math.max(m.lastPlayed, t.lastPlayed || 0) * 1000,
      lastUpdated: m.lastUpdated * 1000,
      playtimeMin: t.playtime || 0,
      installed: isInstalled(m, dir),
      download: downloadState(m),
      art: artFor(steamPath, m.appid, remoteArt[m.appid]),
    });
  }
  return { found: true, path: steamPath, user, games, libraries };
}

// Lightweight read of just the download-related fields, used by the download watcher
function downloads(libraries) {
  const out = [];
  for (const { dir, m } of manifests(libraries)) {
    if (skip(m)) continue;
    const state = downloadState(m);
    if (!state) continue;
    out.push({
      appid: m.appid,
      name: m.name,
      state,
      toDownload: m.toDownload,
      downloaded: m.downloaded,
      toStage: m.toStage,
      staged: m.staged,
      installed: isInstalled(m, dir),
    });
  }
  return out;
}

function screenshots(steamPath, accountId, limit = 800) {
  if (!steamPath || !accountId) return [];
  const remote = path.join(steamPath, 'userdata', accountId, '760', 'remote');
  const out = [];
  let apps = [];
  try { apps = fs.readdirSync(remote); } catch { return out; }
  for (const appid of apps) {
    const dir = path.join(remote, appid, 'screenshots');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f)); } catch { continue; }
    for (const f of files) {
      const full = path.join(dir, f);
      let mtime = 0;
      try { mtime = fs.statSync(full).mtimeMs; } catch { /* ignore */ }
      const thumb = path.join(dir, 'thumbnails', f);
      out.push({ appid, path: full, url: fileUrl(full), thumb: exists(thumb) ? fileUrl(thumb) : fileUrl(full), mtime });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}

// Launch through steam.exe directly. More reliable than the steam:// protocol, which can
// silently do nothing if the protocol handler is broken or blocked.
function launch(steamPath, appid, openExternal) {
  // Linux / Flatpak: the steam:// link goes through xdg-open (or the portal) and reaches
  // whichever Steam is installed, native or Flatpak.
  const exe = process.platform === 'win32' && steamPath ? path.join(steamPath, 'steam.exe') : null;
  if (exe && exists(exe)) {
    try {
      const child = spawn(exe, ['-applaunch', String(appid)], { detached: true, stdio: 'ignore', windowsHide: false });
      child.on('error', () => openExternal(`steam://rungameid/${appid}`));
      child.unref();
      return 'steam.exe';
    } catch { /* fall through */ }
  }
  openExternal(`steam://rungameid/${appid}`);
  return 'protocol';
}

// Open Steam's download queue
function openDownloads(openExternal) { openExternal('steam://open/downloads'); }

module.exports = { openDownloads, scan, downloads, screenshots, findSteamPath, launch, getLibraries };
