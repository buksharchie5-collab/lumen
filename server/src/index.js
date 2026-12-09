// Lumen friends server: Cloudflare Worker + D1.
// No passwords: each Lumen install gets a secret token when it creates a profile.
// Friends are added by code (LUMEN-XXXX) and must accept each other.

const ONLINE_MS = 3 * 60 * 1000; // no heartbeat for 3 min = offline
const NUDGES = new Set(['fire', 'wave', 'geton', 'gg']);
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L mix-ups
const MAX_FRIENDS = 200;

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors() });
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const cors = () => ({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE' });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors() } });
const now = () => Date.now();

async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const randCode = () => 'LUMEN-' + [...crypto.getRandomValues(new Uint8Array(4))].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
const pair = (x, y) => (x < y ? [x, y] : [y, x]);

function cleanName(raw) {
  const name = String(raw || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (name.length < 2) throw new HttpError(400, 'Name must be at least 2 characters');
  return name;
}
const cleanText = (v, max) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max));

async function body(req) {
  try { return await req.json(); } catch { return {}; }
}

async function limit(env, key, max, windowMs) {
  const t = now();
  const row = await env.DB.prepare('SELECT count, reset FROM limits WHERE key = ?').bind(key).first();
  if (!row || row.reset < t) {
    await env.DB.prepare('INSERT OR REPLACE INTO limits (key, count, reset) VALUES (?, 1, ?)').bind(key, t + windowMs).run();
    return;
  }
  if (row.count >= max) throw new HttpError(429, 'Slow down a bit and try again later');
  await env.DB.prepare('UPDATE limits SET count = count + 1 WHERE key = ?').bind(key).run();
}

async function auth(req, env) {
  const h = req.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) throw new HttpError(401, 'Not signed in');
  const me = await env.DB.prepare('SELECT * FROM users WHERE token_hash = ?').bind(await sha256(token)).first();
  if (!me) throw new HttpError(401, 'Profile not found');
  return me;
}

function publicUser(u, viewerTime = now()) {
  const online = u.status !== 'offline' && viewerTime - u.last_seen < ONLINE_MS;
  const showGame = online && u.share && u.game;
  return {
    id: u.id,
    name: u.name,
    code: u.code,
    online,
    status: online ? u.status : 'offline',
    lastSeen: u.last_seen,
    game: showGame ? { name: u.game, appid: u.game_appid, source: u.game_source, since: u.game_since } : null,
    weekId: u.week_id,
    weekMinutes: u.week_minutes,
    streak: u.streak,
  };
}

async function route(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, '');
  const m = req.method;
  const ip = req.headers.get('CF-Connecting-IP') || 'local';

  if (p === '' || p === '/v1') return json({ ok: true, service: 'lumen-friends' });

  // Create a profile
  if (m === 'POST' && p === '/v1/register') {
    await limit(env, `reg:${ip}`, 8, 24 * 3600 * 1000);
    const b = await body(req);
    const name = cleanName(b.name);
    const token = randHex(32);
    const id = randHex(8);
    let code = randCode();
    for (let i = 0; i < 5; i++) {
      const clash = await env.DB.prepare('SELECT 1 FROM users WHERE code = ?').bind(code).first();
      if (!clash) break;
      code = randCode();
    }
    await env.DB.prepare('INSERT INTO users (id, code, token_hash, name, created) VALUES (?, ?, ?, ?, ?)')
      .bind(id, code, await sha256(token), name, now()).run();
    return json({ id, code, name, token });
  }

  const me = await auth(req, env);

  if (m === 'GET' && p === '/v1/me') return json(publicUser(me));

  if (m === 'PATCH' && p === '/v1/me') {
    const b = await body(req);
    const name = cleanName(b.name);
    await env.DB.prepare('UPDATE users SET name = ? WHERE id = ?').bind(name, me.id).run();
    return json({ ok: true, name });
  }

  if (m === 'DELETE' && p === '/v1/me') {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM friendships WHERE a = ? OR b = ?').bind(me.id, me.id),
      env.DB.prepare('DELETE FROM nudges WHERE from_id = ? OR to_id = ?').bind(me.id, me.id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(me.id),
    ]);
    return json({ ok: true });
  }

  // Heartbeat: update my status, get everything back in one go
  if (m === 'POST' && p === '/v1/heartbeat') {
    const b = await body(req);
    const status = ['online', 'playing', 'away', 'offline'].includes(b.status) ? b.status : 'online';
    const game = b.game && status === 'playing' ? b.game : null;
    const sameGame = me.game && game && me.game_appid === String(game.appid || '');
    await env.DB.prepare(`UPDATE users SET last_seen = ?, status = ?, game = ?, game_appid = ?, game_source = ?, game_since = ?,
        week_id = ?, week_minutes = ?, streak = ?, share = ? WHERE id = ?`)
      .bind(now(), status,
        game ? cleanText(game.name, 80) : null,
        game ? cleanText(game.appid, 40) : null,
        game ? cleanText(game.source, 10) : null,
        game ? (sameGame ? me.game_since : Number(game.since) || now()) : null,
        cleanText(b.weekId, 10), Math.max(0, Math.min(10080, Math.round(Number(b.weekMinutes) || 0))),
        Math.max(0, Math.min(3650, Math.round(Number(b.streak) || 0))), b.share === false ? 0 : 1, me.id)
      .run();
    return json(await snapshot(env, me.id));
  }

  if (m === 'GET' && p === '/v1/friends') return json(await snapshot(env, me.id, false));

  // Send a friend request by code
  if (m === 'POST' && p === '/v1/friends/request') {
    await limit(env, `req:${me.id}`, 30, 3600 * 1000);
    const b = await body(req);
    const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^LUMEN/, '');
    if (code.length !== 4) throw new HttpError(400, 'Codes look like LUMEN-7K2Q');
    const them = await env.DB.prepare('SELECT id, name FROM users WHERE code = ?').bind(`LUMEN-${code}`).first();
    if (!them) throw new HttpError(404, 'No one has that code');
    if (them.id === me.id) throw new HttpError(400, "That's your own code");
    const [a, bb] = pair(me.id, them.id);
    const row = await env.DB.prepare('SELECT * FROM friendships WHERE a = ? AND b = ?').bind(a, bb).first();
    if (row) {
      if (row.state === 'accepted') return json({ ok: true, state: 'accepted', name: them.name });
      if (row.state === 'blocked') throw new HttpError(404, 'No one has that code'); // don't reveal blocks
      if (row.requested_by !== me.id) { // they already asked me: accept
        await env.DB.prepare("UPDATE friendships SET state = 'accepted' WHERE a = ? AND b = ?").bind(a, bb).run();
        return json({ ok: true, state: 'accepted', name: them.name });
      }
      return json({ ok: true, state: 'pending', name: them.name });
    }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM friendships WHERE (a = ? OR b = ?) AND state != 'blocked'").bind(me.id, me.id).first();
    if (count.n >= MAX_FRIENDS) throw new HttpError(400, 'Friend list is full');
    await env.DB.prepare("INSERT INTO friendships (a, b, state, requested_by, created) VALUES (?, ?, 'pending', ?, ?)").bind(a, bb, me.id, now()).run();
    return json({ ok: true, state: 'pending', name: them.name });
  }

  // Accept / decline a request
  if (m === 'POST' && p === '/v1/friends/respond') {
    const b = await body(req);
    const [a, bb] = pair(me.id, String(b.id || ''));
    const row = await env.DB.prepare('SELECT * FROM friendships WHERE a = ? AND b = ?').bind(a, bb).first();
    if (!row || row.state !== 'pending' || row.requested_by === me.id) throw new HttpError(404, 'Request not found');
    if (b.accept) await env.DB.prepare("UPDATE friendships SET state = 'accepted' WHERE a = ? AND b = ?").bind(a, bb).run();
    else await env.DB.prepare('DELETE FROM friendships WHERE a = ? AND b = ?').bind(a, bb).run();
    return json({ ok: true });
  }

  // Remove or block
  const rm = p.match(/^\/v1\/friends\/([a-f0-9]{16})(\/block)?$/);
  if (rm && (m === 'DELETE' || m === 'POST')) {
    const [a, bb] = pair(me.id, rm[1]);
    if (rm[2]) {
      await env.DB.prepare("INSERT OR REPLACE INTO friendships (a, b, state, requested_by, created) VALUES (?, ?, 'blocked', ?, ?)").bind(a, bb, me.id, now()).run();
    } else {
      await env.DB.prepare("DELETE FROM friendships WHERE a = ? AND b = ? AND state != 'blocked'").bind(a, bb).run();
    }
    return json({ ok: true });
  }

  // Nudge a friend
  if (m === 'POST' && p === '/v1/nudge') {
    const b = await body(req);
    const kind = String(b.kind || '');
    if (!NUDGES.has(kind)) throw new HttpError(400, 'Unknown nudge');
    const to = String(b.to || '');
    const [a, bb] = pair(me.id, to);
    const row = await env.DB.prepare("SELECT 1 FROM friendships WHERE a = ? AND b = ? AND state = 'accepted'").bind(a, bb).first();
    if (!row) throw new HttpError(404, 'Not friends');
    await limit(env, `nudge:${me.id}:${to}`, 3, 2 * 60 * 1000);
    await env.DB.prepare('INSERT INTO nudges (from_id, to_id, kind, created) VALUES (?, ?, ?, ?)').bind(me.id, to, kind, now()).run();
    return json({ ok: true });
  }

  throw new HttpError(404, 'Not found');
}

async function snapshot(env, myId, takeNudges = true) {
  const t = now();
  const rows = await env.DB.prepare(`
    SELECT f.state, f.requested_by, u.* FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.a = ?1 THEN f.b ELSE f.a END
    WHERE (f.a = ?1 OR f.b = ?1) AND f.state != 'blocked'`).bind(myId).all();
  const friends = [];
  const incoming = [];
  const outgoing = [];
  for (const r of rows.results || []) {
    if (r.state === 'accepted') friends.push(publicUser(r, t));
    else if (r.requested_by === myId) outgoing.push({ id: r.id, name: r.name, code: r.code });
    else incoming.push({ id: r.id, name: r.name, code: r.code });
  }
  let nudges = [];
  if (takeNudges) {
    const n = await env.DB.prepare(`SELECT n.id, n.kind, n.created, u.id AS from_id, u.name AS from_name FROM nudges n
      JOIN users u ON u.id = n.from_id WHERE n.to_id = ? AND n.delivered = 0 ORDER BY n.id LIMIT 20`).bind(myId).all();
    nudges = (n.results || []).map((x) => ({ id: x.id, kind: x.kind, at: x.created, from: { id: x.from_id, name: x.from_name } }));
    if (nudges.length) {
      await env.DB.prepare(`UPDATE nudges SET delivered = 1 WHERE to_id = ? AND id <= ?`).bind(myId, nudges[nudges.length - 1].id).run();
    }
    // keep the table small
    if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM nudges WHERE created < ?').bind(t - 7 * 24 * 3600 * 1000).run();
  }
  const me = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(myId).first();
  return { me: me ? publicUser(me, t) : null, friends, incoming, outgoing, nudges, serverTime: t };
}
