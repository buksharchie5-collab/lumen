'use strict';
const fs = require('fs');
const path = require('path');

const os = require('os');
const epicData = () => (process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support', 'Epic', 'EpicGamesLauncher', 'Data')
  : path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data'));

// The Epic launcher keeps a base64-encoded JSON catalog of everything you own,
// including the official artwork URLs (tall box art, wide art, logo).
function readCatalogArt() {
  const out = {};
  let raw;
  try { raw = fs.readFileSync(path.join(epicData(), 'Catalog', 'catcache.bin'), 'utf8'); } catch { return out; }
  let items;
  try { items = JSON.parse(Buffer.from(raw.trim(), 'base64').toString('utf8')); } catch { return out; }
  if (!Array.isArray(items)) return out;
  for (const it of items) {
    if (!it || !Array.isArray(it.keyImages)) continue;
    const img = (...types) => types.map((t) => (it.keyImages.find((k) => k.type === t) || {}).url).filter(Boolean);
    const art = {
      capsule: img('DieselGameBoxTall', 'OfferImageTall', 'DieselStoreFrontTall', 'Thumbnail'),
      hero: img('DieselGameBox', 'OfferImageWide', 'DieselStoreFrontWide', 'Featured'),
      logo: img('DieselGameBoxLogo'),
      header: img('DieselGameBox', 'OfferImageWide', 'DieselStoreFrontWide'),
    };
    if (it.id) out[it.id] = art;
    if (it.namespace && !out[`ns:${it.namespace}`]) out[`ns:${it.namespace}`] = art;
  }
  return out;
}

function scan() {
  const dir = path.join(epicData(), 'Manifests');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.item')); } catch { return { found: false, path: null, games: [] }; }
  const catalog = readCatalogArt();
  const games = [];
  for (const f of files) {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    if (!m || !m.AppName || m.bIsIncompleteInstall) continue;
    const cats = m.AppCategories || [];
    if (cats.length && !cats.includes('games')) continue; // skip plugins/engines
    if (m.MainGameAppName && m.MainGameAppName !== m.AppName) continue; // skip DLC
    let lastPlayed = 0;
    try { lastPlayed = fs.statSync(path.join(m.InstallLocation, m.LaunchExecutable || '')).atimeMs || 0; } catch { /* ignore */ }
    const art = catalog[m.CatalogItemId] || catalog[`ns:${m.CatalogNamespace}`] || { hero: [], logo: [], capsule: [], header: [] };
    games.push({
      id: `epic:${m.AppName}`,
      source: 'epic',
      appid: m.AppName,
      name: m.DisplayName || m.AppName,
      installDir: m.InstallLocation,
      sizeBytes: Number(m.InstallSize || 0),
      lastPlayed,
      playtimeMin: 0,
      installed: true,
      launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(`${m.CatalogNamespace}:${m.CatalogItemId}:${m.AppName}`)}?action=launch&silent=true`,
      art,
    });
  }
  return { found: true, path: dir, games };
}

module.exports = { scan, readCatalogArt };
