'use strict';
// Steam friends: the list comes from Steam's own files on this PC (names + avatars).
// Live status ("Playing Rust") needs a free Steam Web API key, because Steam only
// shares that through its official API. Adding a friend goes through Steam itself.
const fs = require('fs');
const path = require('path');
const { net } = require('electron');
const { pathToFileURL } = require('url');
const { parseVDF, get } = require('./vdf');

const BASE = 76561197960265728n;
const toId64 = (accountId) => String(BigInt(accountId) + BASE);
const toCode = (id64) => String(BigInt(id64) - BASE);

function localFriends(steamPath, accountId) {
  if (!steamPath || !accountId) return [];
  let txt;
  try { txt = fs.readFileSync(path.join(steamPath, 'userdata', accountId, 'config', 'localconfig.vdf'), 'utf8'); } catch { return []; }
  const fr = get(parseVDF(txt), 'UserLocalConfigStore', 'friends') || {};
  const out = [];
  for (const [k, v] of Object.entries(fr)) {
    if (!/^\d+$/.test(k) || k === accountId || typeof v !== 'object') continue;
    const name = get(v, 'name');
    if (!name) continue;
    const id64 = toId64(k);
    const cached = path.join(steamPath, 'config', 'avatarcache', `${id64}.png`);
    const hash = get(v, 'avatar');
    const avatar = fs.existsSync(cached) ? pathToFileURL(cached).href
      : hash && /^[0-9a-f]{40}$/i.test(hash) && !/^0+$/.test(hash) ? `https://avatars.steamstatic.com/${hash}_medium.jpg` : null;
    out.push({ id64, code: k, name, avatar });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function getJSON(url) {
  const res = await net.fetch(url);
  if (res.status === 403) throw new Error('Steam rejected the API key. Check it in Settings → Library.');
  if (!res.ok) throw new Error(`Steam API error (${res.status})`);
  return res.json();
}

// personastate: 0 offline, 1 online, 2 busy, 3 away, 4 snooze, 5 trading, 6 looking to play
async function summaries(key, ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 100) {
    const j = await getJSON(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key)}&steamids=${ids.slice(i, i + 100).join(',')}`);
    for (const p of (j.response && j.response.players) || []) {
      out[p.steamid] = {
        name: p.personaname,
        avatar: p.avatarmedium || p.avatarfull,
        state: Number(p.personastate) || 0,
        game: p.gameextrainfo ? { name: p.gameextrainfo, appid: p.gameid ? String(p.gameid) : null } : null,
        lastSeen: p.lastlogoff ? p.lastlogoff * 1000 : null,
      };
    }
  }
  return out;
}

async function friendIdsFromApi(key, myId64) {
  const j = await getJSON(`https://api.steampowered.com/ISteamUser/GetFriendList/v1/?key=${encodeURIComponent(key)}&steamid=${myId64}&relationship=friend`);
  return ((j.friendslist && j.friendslist.friends) || []).map((f) => f.steamid);
}

// What did the person paste? A friend code, a SteamID64, a profile link or an invite link.
async function resolveInput(text, key) {
  const t = String(text || '').trim();
  if (!t) throw new Error('Type a friend code or paste their profile link');
  if (/^\d{1,10}$/.test(t)) {
    if (BigInt(t) >= 4294967296n) throw new Error('That number is too long to be a friend code');
    return { id64: toId64(t) };
  }
  if (/^7656119\d{10}$/.test(t)) return { id64: t };
  const prof = t.match(/steamcommunity\.com\/profiles\/(7656119\d{10})/i);
  if (prof) return { id64: prof[1] };
  if (/^https?:\/\/(s\.team\/p\/|steamcommunity\.com\/user\/)/i.test(t)) return { url: t }; // quick-invite links
  const vanity = t.match(/steamcommunity\.com\/id\/([^/?#]+)/i);
  if (vanity) {
    if (!key) throw new Error('That kind of link needs a Steam Web API key. Ask them for their friend code instead (Steam → Friends → Add a friend).');
    const j = await getJSON(`https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(key)}&vanityurl=${encodeURIComponent(vanity[1])}`);
    if (j.response && j.response.success === 1) return { id64: j.response.steamid };
    throw new Error('Steam couldn\'t find that profile');
  }
  throw new Error('That doesn\'t look like a Steam friend code or profile link');
}

module.exports = { localFriends, summaries, friendIdsFromApi, resolveInput, toId64, toCode };
