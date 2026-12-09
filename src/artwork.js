'use strict';
// Artwork lookups.
//  1. Steam games: finds the real art URLs through Steam's store API. Newer games keep
//     their art in hashed CDN folders, so the classic /steam/apps/<id>/... path 404s.
//  2. Everything else (games you add, Epic games): searches Steam's store by name and
//     borrows that game's art. Optional SteamGridDB key covers games not on Steam.
const { net } = require('electron');
const { readJSON, writeJSON } = require('./store');

const CDN = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const CDN_A = (id) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}`;
const CDN_B = (id) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}`;
const WEEK = 7 * 24 * 3600 * 1000;
const KEYS = {
  capsule: ['library_capsule_2x', 'library_capsule'],
  hero: ['library_hero_2x', 'library_hero'],
  header: ['header'],
  logo: ['library_logo_2x', 'library_logo', 'logo'],
};

let cache = null;
const load = () => (cache || (cache = readJSON('art-cache.json', {})));

async function getJSON(url, headers = {}) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Lumen', ...headers } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function urlsFromAssets(assets) {
  if (!assets || !assets.asset_url_format) return null;
  const fmt = assets.asset_url_format;
  const build = (file) => CDN + fmt.replace('${FILENAME}', file);
  const out = {};
  for (const [kind, keys] of Object.entries(KEYS)) {
    const k = keys.find((key) => typeof assets[key] === 'string' && assets[key]);
    if (k) out[kind] = build(assets[k]);
  }
  if (!out.logo) out.logo = build('logo.png');
  return out;
}

async function fetchBatch(ids) {
  const input = {
    ids: ids.map((appid) => ({ appid: Number(appid) })),
    context: { language: 'english', country_code: 'GB', steam_realm: 1 },
    data_request: { include_assets: true },
  };
  const json = await getJSON(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify(input))}`);
  return (json.response && json.response.store_items) || [];
}

// { appid: {capsule, hero, header, logo} } for Steam app ids
async function resolve(appids) {
  const c = load();
  const now = Date.now();
  const stale = appids.filter((id) => !c[id] || now - c[id].t > WEEK);
  for (let i = 0; i < stale.length; i += 40) {
    const batch = stale.slice(i, i + 40);
    try {
      const items = await fetchBatch(batch);
      for (const it of items) {
        const id = String(it.appid || it.id || '');
        if (id) c[id] = { t: now, urls: urlsFromAssets(it.assets) || {} };
      }
      for (const id of batch) if (!c[id]) c[id] = { t: now, urls: {} };
    } catch {
      break; // offline or blocked; try again next launch
    }
  }
  writeJSON('art-cache.json', c);
  const out = {};
  for (const id of appids) if (c[id] && c[id].urls) out[id] = c[id].urls;
  return out;
}

const cached = () => {
  const c = load();
  const out = {};
  for (const [id, v] of Object.entries(c)) out[id] = v.urls || {};
  return out;
};

/* ---------- name matching ---------- */
const JUNK = /\b(launcher|launch|setup|installer|install|x64|x86|win64|win32|64-?bit|32-?bit|shipping|client|exe|app|beta|demo|portable|release|final|official|pc|windows|linux|game)\b/gi;
function cleanName(name) {
  return String(name)
    .replace(/\.(exe|lnk|url|bat|sh|appimage|desktop)$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2') // MinecraftLauncher -> Minecraft Launcher
    .replace(/([a-zA-Z]{2,})(\d)/g, '$1 $2') // Cyberpunk2077 -> Cyberpunk 2077
    .replace(/[_.]+/g, ' ')
    .replace(JUNK, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const norm = (s) => String(s).toLowerCase().replace(/[™®©]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
function bigrams(s) {
  const t = ` ${s} `;
  const out = new Map();
  for (let i = 0; i < t.length - 1; i++) { const b = t.slice(i, i + 2); out.set(b, (out.get(b) || 0) + 1); }
  return out;
}
function similarity(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.replace(/ /g, '') === b.replace(/ /g, '')) return 0.97; // eldenring vs ELDEN RING
  const A = bigrams(a), B = bigrams(b);
  let inter = 0, total = 0;
  for (const [k, v] of A) { inter += Math.min(v, B.get(k) || 0); total += v; }
  for (const v of B.values()) total += v;
  let score = (2 * inter) / total;
  // "Terraria" vs "Terraria: Journey's End" style: one is the start of the other
  if (b.startsWith(`${a} `) || a.startsWith(`${b} `)) score = Math.max(score, 0.86);
  return score;
}

/* ---------- search providers ---------- */
async function searchSteam(term) {
  const json = await getJSON(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=GB`);
  return (json.items || []).filter((x) => x.type === 'app' || !x.type).map((x) => ({ id: String(x.id), name: x.name }));
}

async function steamArtFor(appid) {
  const remote = (await resolve([appid]))[appid] || {};
  const pick = (k, file) => [remote[k], `${CDN_A(appid)}/${file}`, `${CDN_B(appid)}/${file}`].filter(Boolean);
  return {
    capsule: pick('capsule', 'library_600x900.jpg'),
    hero: pick('hero', 'library_hero.jpg'),
    logo: pick('logo', 'logo.png'),
    header: pick('header', 'header.jpg'),
  };
}

async function sgdb(term, key) {
  const H = { Authorization: `Bearer ${key}` };
  const base = 'https://www.steamgriddb.com/api/v2';
  const found = await getJSON(`${base}/search/autocomplete/${encodeURIComponent(term)}`, H);
  const games = (found.data || []).map((g) => ({ id: String(g.id), name: g.name }));
  const best = bestMatch(term, games);
  if (!best) return null;
  const first = async (url) => { try { const j = await getJSON(url, H); return ((j.data || [])[0] || {}).url || null; } catch { return null; } };
  const [capsule, hero, logo] = await Promise.all([
    first(`${base}/grids/game/${best.id}?dimensions=600x900,342x482,660x930`),
    first(`${base}/heroes/game/${best.id}`),
    first(`${base}/logos/game/${best.id}`),
  ]);
  if (!capsule && !hero) return null;
  return { match: best.name, source: 'steamgriddb', art: { capsule: [capsule].filter(Boolean), hero: [hero].filter(Boolean), logo: [logo].filter(Boolean), header: [hero].filter(Boolean) } };
}

function bestMatch(term, list, threshold = 0.72) {
  let best = null, bestScore = 0;
  for (const it of list) {
    const sc = similarity(term, it.name);
    if (sc > bestScore) { bestScore = sc; best = it; }
  }
  return bestScore >= threshold ? { ...best, score: bestScore } : null;
}

// Look up art for any game by name. Returns { match, source, appid?, art } or null.
async function findByName(name, { sgdbKey } = {}) {
  const tries = [...new Set([cleanName(name), name].filter((t) => t && t.length >= 2))];
  for (const term of tries) {
    try {
      const hit = bestMatch(term, await searchSteam(term));
      if (hit) return { match: hit.name, source: 'steam', appid: hit.id, art: await steamArtFor(hit.id) };
    } catch { /* offline */ }
  }
  if (sgdbKey) {
    for (const term of tries) {
      try { const r = await sgdb(term, sgdbKey); if (r) return r; } catch { /* bad key or offline */ }
    }
  }
  return null;
}

/* ---------- found-art store for non-Steam games ---------- */
let found = null;
const loadFound = () => (found || (found = readJSON('found-art.json', {})));
function getFound(id) { const f = loadFound()[id]; return f && f.result ? f.result : null; }
function needsLookup(id) { const f = loadFound()[id]; return !f || (!f.result && Date.now() - f.t > WEEK); }
function setFound(id, result, query) {
  const f = loadFound();
  f[id] = { t: Date.now(), query, result: result || null };
  writeJSON('found-art.json', f);
}

function forgetMisses() {
  const f = loadFound();
  for (const [k, v] of Object.entries(f)) if (!v.result) delete f[k];
  writeJSON('found-art.json', f);
}

module.exports = { forgetMisses, resolve, cached, urlsFromAssets, findByName, getFound, needsLookup, setFound, cleanName, similarity };
