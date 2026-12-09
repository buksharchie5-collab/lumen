'use strict';
// Finds the real artwork URLs for Steam games through Steam's public store API.
// Newer games keep their art in hashed CDN folders, so the classic
// /steam/apps/<id>/library_600x900.jpg path 404s for them. This fixes that.
const { net } = require('electron');
const { readJSON, writeJSON } = require('./store');

const CDN = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const WEEK = 7 * 24 * 3600 * 1000;
const KEYS = {
  capsule: ['library_capsule_2x', 'library_capsule'],
  hero: ['library_hero_2x', 'library_hero'],
  header: ['header'],
  logo: ['library_logo_2x', 'library_logo', 'logo'],
};

let cache = null;
const load = () => (cache || (cache = readJSON('art-cache.json', {})));

function urlsFromAssets(assets) {
  if (!assets || !assets.asset_url_format) return null;
  const fmt = assets.asset_url_format;
  const build = (file) => CDN + fmt.replace('${FILENAME}', file);
  const out = {};
  for (const [kind, keys] of Object.entries(KEYS)) {
    const k = keys.find((key) => typeof assets[key] === 'string' && assets[key]);
    if (k) out[kind] = build(assets[k]);
  }
  // logo isn't always listed; it usually sits next to the other library art
  if (!out.logo) out.logo = build('logo.png');
  return out;
}

async function fetchBatch(ids) {
  const input = {
    ids: ids.map((appid) => ({ appid: Number(appid) })),
    context: { language: 'english', country_code: 'GB', steam_realm: 1 },
    data_request: { include_assets: true },
  };
  const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Lumen' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  return (json.response && json.response.store_items) || [];
}

// Returns { appid: {capsule, hero, header, logo} } for every id we know about.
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
        if (!id) continue;
        c[id] = { t: now, urls: urlsFromAssets(it.assets) || {} };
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

module.exports = { resolve, cached, urlsFromAssets };
