'use strict';
const fs = require('fs');
const path = require('path');

function manifestDir() {
  const pd = process.env.ProgramData || 'C:\\ProgramData';
  return path.join(pd, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
}

function scan() {
  const dir = manifestDir();
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.item')); } catch { return { found: false, path: null, games: [] }; }
  const games = [];
  for (const f of files) {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    if (!m || !m.AppName || m.bIsIncompleteInstall) continue;
    const cats = m.AppCategories || [];
    if (cats.length && !cats.includes('games')) continue; // skip plugins/engines
    let lastPlayed = 0;
    try {
      const exe = path.join(m.InstallLocation, m.LaunchExecutable || '');
      lastPlayed = fs.statSync(exe).atimeMs || 0;
    } catch { /* ignore */ }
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
      art: { hero: [], logo: [], capsule: [], header: [] },
    });
  }
  return { found: true, path: dir, games };
}

module.exports = { scan };
