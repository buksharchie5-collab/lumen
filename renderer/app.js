'use strict';
const api = window.lumen;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const S = {
  lib: null,
  settings: {},
  view: 'home',
  gameId: null,
  hist: [],
  libFilter: 'all',
  libSort: 'recent',
  libQuery: '',
  featureId: null,
  activity: null,
  captures: null,
  downloads: [],
  dlMap: {},
  doneFlash: null,
  running: null,
  runningSince: null,
  launching: {},
  setTab: 'performance',
  update: { state: 'idle' },
  info: { platform: 'win32', flatpak: false },
  social: null,
  boost: { enabled: false, active: null },
  fps: { status: 'idle' },
  updating: new Set(),
};

/* =============== helpers =============== */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function fmtDur(min) {
  min = Math.round(min);
  if (min < 1) return '0 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}
const fmtHours = (min) => (min < 120 ? fmtDur(min) : `${Math.round(min / 60).toLocaleString()} h`);
function fmtBytes(b, dp) {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(dp !== undefined ? dp : b >= 100 || i < 2 ? 0 : 1)} ${u[i]}`;
}
function fmtAgo(ms) {
  if (!ms) return 'Never played';
  const d = Date.now() - ms;
  const min = d / 60000, h = min / 60, days = h / 24;
  if (min < 2) return 'Just now';
  if (h < 1) return `${Math.floor(min)} min ago`;
  if (days < 1) return `${Math.floor(h)}h ago`;
  if (days < 2) return 'Yesterday';
  if (days < 30) return `${Math.floor(days)} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtEta(s) {
  if (!s || !isFinite(s)) return '';
  if (s < 60) return `${s}s left`;
  if (s < 3600) return `${Math.round(s / 60)} min left`;
  return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m left`;
}
const fmtClock = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
};
const lowEnd = () => !!S.settings.lowEnd;
const noAnim = () => lowEnd() || !!S.settings.noAnimations;
const lowRes = () => lowEnd() || !!S.settings.lowResArt;
const sourceLabel = (g) => ({ steam: 'Steam', epic: 'Epic', custom: 'Other' }[g.source] || g.source);
const stateLabel = (s) => ({ downloading: 'Downloading', installing: 'Installing', verifying: 'Verifying', paused: 'Paused', queued: 'Queued' }[s] || s);

let toastTimer;
function toast(msg, err) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', !!err);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

/* =============== artwork =============== */
// <img> that walks a list of URLs until one loads
function artImg(list, { cls = '', onFail, onLoad, lazy = true } = {}) {
  const img = new Image();
  img.className = cls;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  if (lazy) img.loading = 'lazy';
  const urls = (list || []).filter(Boolean);
  let i = 0;
  img.onerror = () => {
    i++;
    if (i < urls.length) img.src = urls[i];
    else { img.remove(); if (onFail) onFail(); }
  };
  img.onload = () => {
    // Steam sometimes serves a tiny placeholder instead of a 404
    if (img.naturalWidth < 32 && i < urls.length - 1) { i++; img.src = urls[i]; return; }
    if (onLoad) onLoad(img);
  };
  if (urls.length) img.src = urls[0];
  else setTimeout(() => { img.remove(); if (onFail) onFail(); }, 0);
  return img;
}

function placeholder(g, { small = false } = {}) {
  const d = document.createElement('div');
  d.className = 'ph';
  d.style.setProperty('--h', hue(g.name));
  d.dataset.initial = (g.name.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
  d.innerHTML = `<b>${esc(g.name)}</b>${small ? '' : `<small>${sourceLabel(g)}</small>`}`;
  return d;
}

// Tall cover: capsule → header composite → generated placeholder
function coverArt(el, g) {
  el.appendChild(placeholder(g));
  el.appendChild(artImg(g.art.capsule, {
    cls: 'cap',
    onFail: () => {
      if (!g.art.header.length && !g.art.hero.length) return;
      const alt = document.createElement('div');
      alt.className = 'art-alt';
      const src = g.art.header.length ? g.art.header : g.art.hero;
      const bg = artImg(src, { cls: 'alt-bg', onFail: () => alt.remove() });
      const fg = artImg(src, { cls: 'alt-fg' });
      alt.append(bg, fg);
      alt.insertAdjacentHTML('beforeend', `<div class="alt-name">${esc(g.name)}</div>`);
      el.insertBefore(alt, el.querySelector('.badges'));
    },
  }));
}

// Small landscape thumbnail
function thumb(g) {
  const t = document.createElement('div');
  t.className = 'thumb';
  if (!g) return t;
  t.appendChild(placeholder(g, { small: true }));
  t.appendChild(artImg(g.art.header.length ? g.art.header : g.art.hero));
  return t;
}

// Crossfading background (feature + game page)
const bgTokens = new WeakMap();
function setBg(container, g) {
  const imgs = $$('.bg-img', container);
  const token = (bgTokens.get(container) || 0) + 1;
  bgTokens.set(container, token);
  const live = () => bgTokens.get(container) === token;
  const show = (src, blurred) => {
    if (!live()) return;
    const on = imgs.find((x) => x.classList.contains('on'));
    const next = imgs.find((x) => x !== on) || imgs[0];
    next.classList.toggle('blurred', !!blurred);
    next.onload = () => { if (!live()) return; next.classList.add('on'); if (on) on.classList.remove('on'); };
    next.src = src;
  };
  container.style.background = `radial-gradient(80% 90% at 70% 20%, hsl(${hue(g.name)} 45% 26%), transparent 70%), linear-gradient(160deg, hsl(${hue(g.name)} 30% 12%), #09090b)`;
  const hero = lowRes() ? g.art.header : g.art.hero;
  artImg(hero, {
    lazy: false,
    onLoad: (img) => show(img.src, false),
    onFail: () => {
      const alt = lowRes() ? g.art.hero : g.art.header;
      artImg(alt.length ? alt : g.art.capsule, { lazy: false, onLoad: (img) => show(img.src, true), onFail: () => { if (live()) imgs.forEach((x) => x.classList.remove('on')); } });
    },
  });
}

let ambFlip = false, ambToken = 0;
function setAmbient(g) {
  if (!g || lowEnd() || S.settings.noAmbient) return;
  const t = ++ambToken;
  const a = ambFlip ? $('#ambientA') : $('#ambientB');
  const b = ambFlip ? $('#ambientB') : $('#ambientA');
  const src = g.art.capsule.length ? g.art.capsule : g.art.header;
  artImg(src, {
    lazy: false,
    onLoad: (img) => {
      if (t !== ambToken) return;
      a.onload = () => { a.classList.add('on'); b.classList.remove('on'); ambFlip = !ambFlip; };
      a.src = img.src;
    },
  });
}

function setLogo(slot, g) {
  slot.innerHTML = '';
  const fallback = () => { slot.innerHTML = `<h2>${esc(g.name)}</h2>`; };
  if (g.art.logo.length) slot.appendChild(artImg(g.art.logo, { lazy: false, onFail: fallback }));
  else fallback();
}

/* =============== library data =============== */
function visibleGames() {
  const st = S.settings;
  return (S.lib ? S.lib.games : []).filter((g) => !(st.hidden || []).includes(g.id) && (!st.hideUninstalled || g.installed || S.dlMap[g.appid]));
}
const isFav = (g) => (S.settings.favorites || []).includes(g.id);
const gameById = (id) => (S.lib ? S.lib.games.find((g) => g.id === id) : null);
const gameByAppid = (appid) => (S.lib ? S.lib.games.find((g) => g.appid === String(appid)) : null);
const isRunning = (g) => !!(S.running && g && g.appid === S.running);
const isBackground = (g) => !!g && (S.settings.backgroundApps || []).map(String).includes(String(g.appid));
const byRecent = (a, b) => b.lastPlayed - a.lastPlayed || a.name.localeCompare(b.name);

/* =============== cards =============== */
function card(g) {
  const el = document.createElement('div');
  el.className = `card reveal${g.installed ? '' : ' not-installed'}`;
  el.tabIndex = 0;
  el.dataset.id = g.id;
  coverArt(el, g);
  const badges = document.createElement('div');
  badges.className = 'badges';
  if (isRunning(g)) badges.insertAdjacentHTML('beforeend', '<span class="b live">Playing</span>');
  const d = S.dlMap[g.appid];
  if (d) badges.insertAdjacentHTML('beforeend', `<span class="b dl">${stateLabel(d.state)}</span>`);
  else if (isBackground(g)) badges.insertAdjacentHTML('beforeend', '<span class="b">Background</span>');
  else if (g.source !== 'steam') badges.insertAdjacentHTML('beforeend', `<span class="b">${sourceLabel(g)}</span>`);
  if (isFav(g)) badges.insertAdjacentHTML('beforeend', `<span class="fav">${icon('star')}</span>`);
  el.appendChild(badges);
  el.insertAdjacentHTML('beforeend', `<div class="c-name">${esc(g.name)}</div>`);
  if (d) el.insertAdjacentHTML('beforeend', `<div class="c-progress"><i style="width:${Math.round(d.progress * 100)}%"></i></div>`);
  else if (g.installed) el.insertAdjacentHTML('beforeend', `<button class="quick-play" data-play="${esc(g.id)}" title="Play" tabindex="-1">${icon('play')}</button>`);
  return el;
}

function wideCard(g) {
  const el = document.createElement('div');
  el.className = 'wide reveal';
  el.tabIndex = 0;
  el.dataset.id = g.id;
  el.appendChild(placeholder(g));
  const src = lowRes() ? g.art.header : [...g.art.hero, ...g.art.header];
  el.appendChild(artImg(src, { cls: 'w-img' }));
  el.insertAdjacentHTML('beforeend', '<div class="w-shade"></div>');
  const body = document.createElement('div');
  body.className = 'w-body';
  const left = document.createElement('div');
  left.style.minWidth = '0';
  const nameEl = document.createElement('div');
  if (g.art.logo.length) {
    nameEl.appendChild(artImg(g.art.logo, { cls: 'w-logo', onFail: () => { nameEl.innerHTML = `<div class="w-name">${esc(g.name)}</div>`; } }));
  } else nameEl.innerHTML = `<div class="w-name">${esc(g.name)}</div>`;
  left.appendChild(nameEl);
  left.insertAdjacentHTML('beforeend', `<div class="w-sub">${isRunning(g) ? '<span class="up">● Playing now</span>' : `<span>${fmtAgo(g.lastPlayed)}</span>`}${g.playtimeMin ? `<span>${fmtHours(g.playtimeMin)}</span>` : ''}</div>`);
  body.appendChild(left);
  if (g.installed && !S.dlMap[g.appid]) body.insertAdjacentHTML('beforeend', `<button class="quick-play" data-play="${esc(g.id)}" title="Play" tabindex="-1">${icon('play')}</button>`);
  el.appendChild(body);
  return el;
}

function addTile() {
  const b = document.createElement('button');
  b.className = 'add-tile reveal';
  b.dataset.act = 'add-game';
  b.innerHTML = `${icon('plus', 28)}Add a game<small class="muted" style="font-weight:500;font-size:11.5px">${S.info.platform === 'win32' ? 'any .exe' : S.info.platform === 'darwin' ? 'any Mac app' : 'any program'}</small>`;
  return b;
}

/* =============== reveal animation =============== */
const revealIO = new IntersectionObserver((entries) => {
  let n = 0;
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    e.target.style.setProperty('--d', `${Math.min(n++ * 35, 320)}ms`);
    e.target.classList.add('in');
    revealIO.unobserve(e.target);
  }
}, { rootMargin: '0px 0px -30px 0px' });
function observeReveals(root) {
  $$('.reveal:not(.in)', root).forEach((el) => {
    if (noAnim()) el.classList.add('in'); else revealIO.observe(el);
  });
}

/* =============== chips with sliding indicator =============== */
function renderChips(container, items, active, onPick) {
  container.innerHTML = '<span class="pill-ind"></span>' + items.map(([k, label, n]) => `<button data-k="${k}" class="${k === active ? 'active' : ''}">${label}${n !== undefined ? `<small>${n}</small>` : ''}</button>`).join('');
  container.onclick = (e) => { const b = e.target.closest('button'); if (b && b.dataset.k !== active) onPick(b.dataset.k); };
  requestAnimationFrame(() => moveInd(container, true));
}
function moveInd(container, instant) {
  const ind = $('.pill-ind', container);
  const act = $('button.active', container);
  if (!ind || !act) return;
  if (instant) ind.style.transition = 'none';
  ind.style.left = `${act.offsetLeft}px`;
  ind.style.width = `${act.offsetWidth}px`;
  if (instant) requestAnimationFrame(() => { ind.style.transition = ''; });
}
function setChipActive(container, key) {
  $$('button', container).forEach((b) => b.classList.toggle('active', (b.dataset.k || b.dataset.tab) === key));
  moveInd(container);
}

/* =============== play buttons =============== */
function paintPlay(btn, g) {
  if (!btn || !g) return;
  btn.dataset.id = g.id;
  const d = S.dlMap[g.appid];
  const launching = S.launching[g.id] && S.launching[g.id] > Date.now();
  btn.classList.remove('running', 'launching', 'busy');
  const fill = $('.fill', btn);
  const lbl = $('.lbl', btn);
  fill.style.width = '0';
  if (isRunning(g)) { btn.classList.add('running'); lbl.textContent = 'Running'; }
  else if (launching) { btn.classList.add('launching'); lbl.textContent = 'Starting…'; }
  else if (d && (d.state === 'queued' || d.state === 'paused')) { lbl.textContent = 'Update & play'; }
  else if (d) {
    btn.classList.add('busy');
    const pct = Math.round(d.progress * 100);
    lbl.textContent = `${stateLabel(d.state)} ${pct}%`;
    fill.style.width = `${pct}%`;
  } else if (!g.installed) { btn.classList.add('busy'); lbl.textContent = 'Not installed'; }
  else lbl.textContent = 'Play';
}
function repaintPlays() {
  const f = gameById(S.featureId);
  if (f) paintPlay($('#featurePlay'), f);
  $('#featureStop').hidden = !isRunning(f);
  const g = gameById(S.gameId);
  if (g) paintPlay($('#gamePlay'), g);
  $('#gameStop').hidden = !isRunning(g);
}

function confirmModal(title, text, okLabel = 'OK', danger = false) {
  return new Promise((resolve) => {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<div class="modal"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}<div class="m-actions"><button class="btn ghost" data-m="no">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-m="yes">${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(bd);
    const yes = $('[data-m="yes"]', bd);
    yes.focus();
    const done = (v) => { bd.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); done(true); } };
    document.addEventListener('keydown', key, true);
    bd.onclick = (e) => { if (e.target === bd || e.target.dataset.m === 'no') done(false); if (e.target.dataset.m === 'yes') done(true); };
  });
}

async function endGame(g) {
  if (!g || !isRunning(g)) return;
  const ok = await confirmModal(`End ${g.name}?`, 'Anything you haven\'t saved in the game will be lost. Lumen asks the game to close first, then forces it if it doesn\'t respond.', 'End game', true);
  if (!ok) return;
  $$('.btn-stop').forEach((b) => { b.classList.add('busy'); $('.ico', b) && (b.lastChild.textContent = 'Ending…'); });
  toast(`Closing ${g.name}…`);
  const r = await api.stopGame(g.id);
  $$('.btn-stop').forEach((b) => { b.classList.remove('busy'); b.lastChild.textContent = 'End game'; });
  if (!r || !r.ok) return toast((r && r.error) || 'Couldn\'t end the game', true);
  toast(r.forced ? `${g.name} wasn't responding, so it was force-closed` : `${g.name} closed`);
}

async function play(g) {
  if (!g) return;
  if (isRunning(g)) { endGame(g); return; }
  const d = S.dlMap[g.appid];
  const pending = d && (d.state === 'queued' || d.state === 'paused');
  if (d && !pending) { setView('downloads'); return; }
  if (!g.installed && g.source !== 'custom') { toast(`${g.name} isn't installed`, true); return; }
  S.launching[g.id] = Date.now() + 40000;
  repaintPlays();
  const res = await api.launch(g.id);
  if (!res || !res.ok) {
    delete S.launching[g.id];
    repaintPlays();
    toast(`Couldn't start ${g.name}${res && res.error ? `: ${res.error}` : ''}`, true);
    return;
  }
  toast(pending ? `Steam is updating ${g.name}. It'll start when the update's done.` : `Starting ${g.name}…`);
  if (g.source === 'epic' || (res && res.via === 'shell')) {
    setTimeout(() => { delete S.launching[g.id]; repaintPlays(); }, 6000);
  } else {
    setTimeout(() => {
      if (S.launching[g.id] && !isRunning(g)) {
        delete S.launching[g.id];
        repaintPlays();
        toast('Steam is taking a while. Check Steam for a popup (update, EULA or launch options).');
      }
    }, 40000);
  }
}

async function toggleFav(g) {
  if (!g) return;
  const favs = new Set(S.settings.favorites || []);
  const adding = !favs.has(g.id);
  adding ? favs.add(g.id) : favs.delete(g.id);
  await saveSetting({ favorites: [...favs] });
  toast(adding ? `Added ${g.name} to Favourites` : `Removed from Favourites`);
  renderHome();
  if (S.view === 'game' && S.gameId === g.id) $('#gameFav').classList.toggle('on', adding);
}

/* =============== HOME =============== */
function pickFeature(all) {
  const running = all.find(isRunning);
  if (running) return running;
  const games = all.filter((g) => !isBackground(g));
  const played = games.filter((g) => g.installed && g.lastPlayed).sort(byRecent);
  return played[0] || games.find((g) => g.installed) || games[0] || all[0];
}

function renderHome() {
  const all = visibleGames();
  const empty = !all.length;
  $('#homeEmpty').hidden = !empty;
  $('#feature').hidden = empty;
  $('#homeBody').hidden = empty;
  if (empty) return;

  // Feature
  const f = pickFeature(all);
  const changed = f.id !== S.featureId;
  S.featureId = f.id;
  if (changed) {
    setBg($('#featureBg'), f);
    setLogo($('#featureLogo'), f);
    if (S.view === 'home') setAmbient(f);
  }
  $('#featureEyebrow').textContent = isRunning(f) ? 'Playing now' : f.lastPlayed ? 'Continue playing' : 'Featured';
  $('#featureMeta').innerHTML = metaHTML(f);
  $('#featureFav').classList.toggle('on', isFav(f));
  paintPlay($('#featurePlay'), f);

  // Jump back in
  const recent = all.filter((g) => g.id !== f.id && g.lastPlayed && !isBackground(g)).sort(byRecent).slice(0, 4);
  $('#secRecent').hidden = !recent.length;
  const rr = $('#recentRow');
  rr.innerHTML = '';
  recent.forEach((g) => rr.appendChild(wideCard(g)));

  // Favourites
  const favs = all.filter(isFav).sort(byRecent);
  $('#secFav').hidden = !favs.length;
  $('#favCount').textContent = favs.length;
  const fg = $('#favGrid');
  fg.innerHTML = '';
  favs.forEach((g) => fg.appendChild(card(g)));

  renderLibGrid();
  observeReveals($('#homeBody'));
}

function renderLibGrid() {
  const all = visibleGames();
  const counts = { steam: 0, epic: 0, custom: 0 };
  all.forEach((g) => { counts[g.source] = (counts[g.source] || 0) + 1; });
  const chips = [['all', 'All', all.length], ['steam', 'Steam', counts.steam]];
  if (counts.epic) chips.push(['epic', 'Epic', counts.epic]);
  if (counts.custom) chips.push(['custom', 'Other', counts.custom]);
  if (!chips.find((c) => c[0] === S.libFilter)) S.libFilter = 'all';
  renderChips($('#libChips'), chips, S.libFilter, (k) => { S.libFilter = k; renderLibGrid(); });

  let list = S.libFilter === 'all' ? all : all.filter((g) => g.source === S.libFilter);
  const q = S.libQuery.trim().toLowerCase();
  if (q) list = list.filter((g) => g.name.toLowerCase().includes(q));
  const sorters = {
    recent: byRecent,
    name: (a, b) => a.name.localeCompare(b.name),
    playtime: (a, b) => b.playtimeMin - a.playtimeMin || a.name.localeCompare(b.name),
    size: (a, b) => b.sizeBytes - a.sizeBytes,
    updated: (a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0),
  };
  list = [...list].sort(sorters[S.libSort] || byRecent);
  $('#libCount').textContent = list.length === all.length ? all.length : `${list.length} of ${all.length}`;
  const grid = $('#libGrid');
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();
  list.forEach((g) => frag.appendChild(card(g)));
  if (!q) frag.appendChild(addTile());
  grid.appendChild(frag);
  if (!list.length && q) grid.innerHTML = '<div class="empty-note">No games match that.</div>';
  observeReveals(grid);
}

function metaHTML(g) {
  const parts = [];
  if (isRunning(g)) parts.push('<span class="tag live">Playing now</span>');
  const d = S.dlMap[g.appid];
  if (d) parts.push(`<span class="tag dl">${stateLabel(d.state)}${d.state === 'downloading' || d.state === 'installing' ? ` ${Math.round(d.progress * 100)}%` : ''}</span>`);
  parts.push(`<span class="tag">${sourceLabel(g)}</span>`);
  if (g.playtimeMin) parts.push(`<span>${icon('clock')}${fmtDur(g.playtimeMin)} played</span>`);
  parts.push(`<span>${icon('calendar')}${fmtAgo(g.lastPlayed)}</span>`);
  if (g.sizeBytes) parts.push(`<span>${icon('disk')}${fmtBytes(g.sizeBytes)}</span>`);
  return parts.join('');
}

/* =============== GAME PAGE =============== */
function openGame(id) {
  const g = gameById(id);
  if (!g) return;
  const sameView = S.view === 'game';
  if (sameView && S.gameId !== id) S.hist.push({ view: 'game', gameId: S.gameId });
  S.gameId = id;
  if (!sameView) setView('game');
  else renderGame();
  $('#gameScroll').scrollTop = 0;
}

async function renderGame() {
  const g = gameById(S.gameId);
  if (!g) { back(); return; }
  setBg($('#gameBg'), g);
  setAmbient(g);
  setLogo($('#gameLogo'), g);
  $('#gameMeta').innerHTML = metaHTML(g);
  $('#gameFav').classList.toggle('on', isFav(g));
  paintPlay($('#gamePlay'), g);

  if (!S.activity) S.activity = await api.getActivity();
  const sessions = S.activity.sessions.filter((s) => s.appid === g.appid);
  const per = minutesPerDay(sessions, 30);
  const monthMin = per.reduce((a, b) => a + b, 0);
  const d = S.dlMap[g.appid];

  const body = $('#gameBody');
  body.innerHTML = `
    <div class="g-stats">
      <div class="mini reveal"><small>Total playtime</small><b>${g.playtimeMin ? fmtDur(g.playtimeMin) : '—'}</b><div class="sub">${g.source === 'steam' ? 'from your Steam account' : g.source === 'custom' ? 'tracked by Lumen' : 'not tracked by Epic'}</div></div>
      <div class="mini reveal"><small>Last played</small><b>${fmtAgo(g.lastPlayed)}</b><div class="sub">${g.lastPlayed ? new Date(g.lastPlayed).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Give it a go'}</div></div>
      <div class="mini reveal"><small>Last 30 days</small><b>${fmtDur(monthMin)}</b><div class="sub">${sessions.filter((s) => s.start > Date.now() - 30 * DAY).length} sessions</div></div>
      <div class="mini reveal"><small>Size on disk</small><b>${g.sizeBytes ? fmtBytes(g.sizeBytes) : '—'}</b><div class="sub">${esc(g.library ? g.library.slice(0, 3) : g.installDir ? g.installDir.slice(0, 3) : '')}</div></div>
    </div>
    ${d ? `<div class="dl-item reveal" style="grid-template-columns:1fr auto" data-goto="downloads"><div><div class="state ${d.state}">${stateLabel(d.state)}</div><div class="pbar"><i style="width:${Math.round(d.progress * 100)}%"></i></div><div class="nums"><span>${Math.round(d.progress * 100)}%</span>${d.total ? `<span>${fmtBytes(d.done)} of ${fmtBytes(d.total)} · ${fmtBytes(Math.max(0, d.total - d.done))} left</span>` : ''}${d.speed ? `<span>${fmtBytes(d.speed, 1)}/s</span>` : ''}<span>${fmtEta(d.eta)}</span></div></div><button class="btn ghost">View downloads</button></div>` : ''}
    <div class="panel reveal"><div class="panel-head"><h3>Your last 30 days</h3><small class="muted">hours per day</small></div><div class="chart" id="gameChart"></div></div>
    <div class="two-col">
      <div class="panel reveal"><div class="panel-head"><h3>Recent sessions</h3><small class="muted">tracked by Lumen</small></div><div id="gameSessions"></div></div>
      <div class="panel reveal"><div class="panel-head"><h3>Details</h3></div><dl class="info-grid">
        <dt>Platform</dt><dd>${sourceLabel(g)}</dd>
        ${g.source === 'steam' ? `<dt>App ID</dt><dd>${esc(g.appid)}</dd>` : ''}
        <dt>Location</dt><dd>${esc(g.exe || g.installDir || '—')}</dd>
        ${g.lastUpdated ? `<dt>Last updated</dt><dd>${new Date(g.lastUpdated).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}</dd>` : ''}
        <dt>Status</dt><dd>${isRunning(g) ? 'Running' : d ? stateLabel(d.state) : g.installed ? 'Installed' : 'Not installed'}</dd>
      </dl>
      <div class="actions" style="margin-top:16px">
        <button class="btn ghost" data-gact="folder">${icon('folder')}Files</button>
        ${g.source === 'steam' ? `<button class="btn ghost" data-gact="store">${icon('bag')}Store page</button><button class="btn ghost" data-gact="validate">${icon('wrench')}Verify files</button>` : ''}
      </div></div>
    </div>
    <div class="section" id="gameShotsSec" hidden><div class="section-head"><h3>Screenshots <small id="gameShotCount"></small></h3></div><div class="shots" id="gameShots"></div></div>`;
  $('#gameChart').innerHTML = barChart(per);
  const gs = $('#gameSessions');
  const rec = [...sessions].sort((a, b) => b.start - a.start).slice(0, 6);
  gs.innerHTML = rec.length ? '' : `<div class="empty-note">${g.source === 'epic' ? 'Lumen can\'t track Epic sessions.' : 'No sessions yet. Lumen tracks every launch from now on.'}</div>`;
  rec.forEach((s) => gs.appendChild(sessionRow(s, g, false)));
  observeReveals(body);

  if (g.source === 'steam') {
    if (!S.captures) S.captures = await api.getCaptures();
    const shots = S.captures.filter((c) => c.appid === g.appid);
    if (shots.length && S.gameId === g.id) {
      $('#gameShotsSec').hidden = false;
      $('#gameShotCount').textContent = shots.length;
      const wrap = $('#gameShots');
      shots.slice(0, 12).forEach((c) => wrap.appendChild(capTile(c, g)));
    }
  }
}

/* =============== ACTIVITY =============== */
const DAY = 86400000;
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function minutesPerDay(sessions, days) {
  const today = dayStart(Date.now());
  const out = new Array(days).fill(0);
  for (const s of sessions) {
    let a = s.start;
    while (a < s.end) {
      const ds = dayStart(a);
      const b = Math.min(s.end, ds + DAY);
      const idx = days - 1 - Math.round((today - ds) / DAY);
      if (idx >= 0 && idx < days) out[idx] += (b - a) / 60000;
      a = b;
    }
  }
  return out;
}
function sparkline(vals, w = 86, h = 34) {
  const max = Math.max(...vals, 1);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1)) * w},${h - 3 - (v / max) * (h - 8)}`).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="0,${h} ${pts} ${w},${h}" fill="rgba(255,255,255,.06)" stroke="none"/><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" opacity=".8"/></svg>`;
}
function miniBars(vals, w = 62, h = 34) {
  const max = Math.max(...vals, 1), bw = w / Math.max(vals.length, 1);
  return `<svg width="${w}" height="${h}">${vals.map((v, i) => { const bh = Math.max(3, (v / max) * h); return `<rect class="bar" style="animation-delay:${i * 40}ms" x="${i * bw + 2}" y="${h - bh}" width="${bw - 4}" height="${bh}" rx="2" fill="${i === vals.length - 1 ? 'var(--accent)' : 'rgba(255,255,255,.2)'}"/>`; }).join('')}</svg>`;
}
function ring(frac, size = 40) {
  const r = size / 2 - 4, c = 2 * Math.PI * r;
  return `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="rgba(255,255,255,.1)" stroke-width="4" fill="none"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--accent)" stroke-width="4" fill="none" stroke-linecap="round" stroke-dasharray="${c * frac} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>`;
}
function barChart(vals) {
  const n = vals.length, W = 1000, H = 210, pad = 30, bw = (W - pad) / n;
  const top = Math.max(1, Math.ceil(Math.max(...vals) / 60));
  let svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
  for (let k = 0; k <= 2; k++) {
    const y = 12 + ((H - 38) * k) / 2;
    svg += `<line class="grid-line" x1="${pad}" x2="${W}" y1="${y}" y2="${y}"/><text x="0" y="${y + 4}">${Math.round(top * (1 - k / 2) * 10) / 10}h</text>`;
  }
  vals.forEach((m, i) => {
    const h = (m / 60 / top) * (H - 38);
    const x = pad + i * bw + 3, y = H - 26 - h, w = bw - 6;
    const date = new Date(dayStart(Date.now()) - (n - 1 - i) * DAY);
    svg += `<g><rect x="${x - 3}" y="0" width="${bw}" height="${H}" fill="transparent"/><rect class="bar ${i === n - 1 ? 'today' : ''}" style="animation-delay:${i * 18}ms" x="${x}" y="${m ? y : H - 28}" width="${w}" height="${m ? Math.max(2, h) : 2}" rx="3"/>`;
    if (i % 5 === 4 || i === n - 1) svg += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${i === n - 1 ? 'Today' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>`;
    const tx = clamp(x + w / 2, 40, W - 40), ty = Math.max(16, (m ? y : H - 28) - 12);
    svg += `<g class="tip"><rect x="${tx - 38}" y="${ty - 13}" width="76" height="20" rx="10"/><text x="${tx}" y="${ty + 1}" text-anchor="middle">${m ? fmtDur(m) : 'Nothing'}</text></g></g>`;
  });
  return svg + '</svg>';
}
function sessionRow(s, g, withName = true) {
  const r = document.createElement('div');
  r.className = 'row';
  if (g && withName) r.dataset.open = g.id;
  r.appendChild(thumb(g));
  r.insertAdjacentHTML('beforeend', `<div class="grow"><div class="title">${withName ? esc(g ? g.name : `App ${s.appid}`) : new Date(s.start).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</div><small class="muted">${withName ? new Date(s.start).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : new Date(s.start).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</small></div><div class="val">${s.live ? '<span class="up">● live</span> ' : ''}${fmtDur((s.end - s.start) / 60000)}</div>`);
  return r;
}

async function renderActivity() {
  S.activity = await api.getActivity();
  const sessions = S.activity.sessions;
  const per = minutesPerDay(sessions, 60);
  const last30 = per.slice(-30);
  const today = per[per.length - 1];
  const week = per.slice(-7).reduce((a, b) => a + b, 0);
  const prevWeek = per.slice(-14, -7).reduce((a, b) => a + b, 0);
  const month = last30.reduce((a, b) => a + b, 0);
  const activeDays = last30.filter((m) => m > 0).length;
  const games = visibleGames();
  const total = games.reduce((a, g) => a + (g.playtimeMin || 0), 0);
  const delta = prevWeek ? Math.round(((week - prevWeek) / prevWeek) * 100) : null;

  $('#actSince').textContent = `Sessions tracked since ${new Date(S.activity.since).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  $('#statRow').innerHTML = `
    <div class="stat reveal"><div><small>Today</small><b>${fmtDur(today)}</b><div class="sub">${S.running ? '<span class="up">● in game now</span>' : `${fmtDur(per[per.length - 2])} yesterday`}</div></div>${miniBars(per.slice(-7))}</div>
    <div class="stat reveal"><div><small>Last 7 days</small><b>${fmtDur(week)}</b><div class="sub">${delta === null ? 'no data for the week before' : `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span> vs week before`}</div></div>${sparkline(per.slice(-7))}</div>
    <div class="stat reveal"><div><small>Last 30 days</small><b>${fmtDur(month)}</b><div class="sub">played on ${activeDays} of 30 days</div></div>${ring(activeDays / 30)}</div>
    <div class="stat reveal"><div><small>Total playtime</small><b>${fmtHours(total)}</b><div class="sub">across ${games.filter((g) => g.playtimeMin).length} games</div></div>${miniBars(games.map((g) => g.playtimeMin).sort((a, b) => a - b).slice(-8))}</div>`;
  $('#chart').innerHTML = barChart(last30);

  const top8 = [...games].filter((g) => g.playtimeMin).sort((a, b) => b.playtimeMin - a.playtimeMin).slice(0, 8);
  const max = top8[0] ? top8[0].playtimeMin : 1;
  const tg = $('#topGames');
  tg.innerHTML = top8.length ? '' : '<div class="empty-note">No playtime found yet.</div>';
  top8.forEach((g, i) => {
    const r = document.createElement('div');
    r.className = 'row';
    r.dataset.open = g.id;
    r.appendChild(thumb(g));
    r.insertAdjacentHTML('beforeend', `<div class="grow"><div class="title">${esc(g.name)}</div><div class="meter"><i style="width:${(g.playtimeMin / max) * 100}%;animation-delay:${i * 60}ms"></i></div></div><div class="val">${fmtHours(g.playtimeMin)}</div>`);
    tg.appendChild(r);
  });

  const ss = $('#sessions');
  const recent = [...sessions].sort((a, b) => b.start - a.start).slice(0, 8);
  ss.innerHTML = recent.length ? '' : '<div class="empty-note">Play something and it\'ll show up here.<br/>Lumen tracks every Steam game, even ones you start from Steam.</div>';
  recent.forEach((s) => ss.appendChild(sessionRow(s, gameByAppid(s.appid))));
  observeReveals($('#view-activity'));
}

/* =============== CAPTURES =============== */
function capTile(c, g) {
  const d = document.createElement('div');
  d.className = 'cap-tile reveal';
  d.appendChild(artImg([c.thumb, c.url]));
  d.insertAdjacentHTML('beforeend', `<span>${esc(g ? g.name : `App ${c.appid}`)} · ${new Date(c.mtime).toLocaleDateString()}</span>`);
  d.onclick = () => openLightbox(c, g);
  return d;
}
async function renderCaptures(force) {
  if (!S.captures || force) S.captures = await api.getCaptures();
  const filter = $('#capFilter');
  const apps = [...new Set(S.captures.map((c) => c.appid))];
  const cur = filter.value;
  filter.innerHTML = '<option value="">All games</option>' + apps.map((a) => { const g = gameByAppid(a); return `<option value="${a}">${esc(g ? g.name : `App ${a}`)}</option>`; }).join('');
  filter.value = apps.includes(cur) ? cur : '';
  const list = S.captures.filter((c) => !filter.value || c.appid === filter.value);
  $('#capCount').textContent = list.length ? ` ${list.length}` : '';
  const wrap = $('#captures');
  wrap.innerHTML = '';
  if (!list.length) { wrap.innerHTML = '<div class="empty-note">No Steam screenshots yet. Press F12 in any Steam game to take one.</div>'; return; }
  const frag = document.createDocumentFragment();
  list.forEach((c) => frag.appendChild(capTile(c, gameByAppid(c.appid))));
  wrap.appendChild(frag);
  observeReveals(wrap);
}
let lightCap = null;
function openLightbox(c, g) {
  lightCap = c;
  $('#lightImg').src = c.url;
  $('#lightCap').textContent = `${g ? g.name : `App ${c.appid}`} · ${new Date(c.mtime).toLocaleString()}`;
  $('#lightbox').hidden = false;
}

/* =============== DOWNLOADS =============== */
function setDownloads(list) {
  S.downloads = list || [];
  S.dlMap = {};
  S.downloads.forEach((d) => { S.dlMap[d.appid] = d; });
  [...S.updating].forEach((a) => { if (!S.dlMap[a]) S.updating.delete(a); });
  const active = S.downloads.filter((d) => d.state !== 'queued').length;
  const badge = $('#dlBadge');
  badge.hidden = !S.downloads.length;
  badge.textContent = S.downloads.length;
  badge.style.background = active ? '' : 'var(--fg-3)';
  paintDlBar();
  repaintPlays();
  // live-update progress on visible cards without re-rendering
  $$('.card').forEach((c) => {
    const g = gameById(c.dataset.id);
    const d = g && S.dlMap[g.appid];
    const bar = $('.c-progress i', c);
    if (d && bar) bar.style.width = `${Math.round(d.progress * 100)}%`;
  });
  if (S.view === 'downloads') renderDownloads();
}

function paintDlBar() {
  const bar = $('#dlbar');
  const list = S.downloads.filter((d) => d.state === 'downloading' || d.state === 'installing' || d.state === 'verifying');
  const flash = S.doneFlash && S.doneFlash.until > Date.now() ? S.doneFlash : null;
  bar.classList.remove('done', 'paused');
  $('#dlbarPlay').hidden = true;
  if (!list.length && !flash) { bar.classList.remove('show'); return; }
  bar.classList.add('show');
  const th = $('#dlbarThumb');
  if (!list.length && flash) {
    const g = gameById(flash.id);
    bar.classList.add('done');
    $('#dlbarTitle').textContent = `${flash.name} is ready to play`;
    $('#dlbarNums').textContent = flash.newInstall ? 'Installed' : 'Updated';
    $('#dlbarFill').style.width = '100%';
    $('#dlbarMore').textContent = '';
    $('#dlbarPlay').hidden = !g;
    if (th.dataset.id !== flash.id) { th.dataset.id = flash.id; th.innerHTML = ''; if (g) { const t = thumb(g); th.append(...t.childNodes); } }
    return;
  }
  const first = list[0];
  const g = gameByAppid(first.appid);
  if (first.state === 'paused' || first.state === 'queued') bar.classList.add('paused');
  $('#dlbarTitle').textContent = `${stateLabel(first.state)} ${first.name}`;
  const pct = Math.round(first.progress * 100);
  const nums = [];
  if (first.state === 'downloading' || first.state === 'installing' || first.state === 'verifying') nums.push(`${pct}%`);
  if (first.speed) nums.push(`${fmtBytes(first.speed, 1)}/s`);
  if (first.eta) nums.push(fmtEta(first.eta));
  if (first.state === 'downloading' && first.total) nums.push(`${fmtBytes(dlLeft(first))} left`);
  $('#dlbarNums').textContent = nums.join(' · ');
  $('#dlbarFill').style.width = `${pct}%`;
  const waiting = S.downloads.length - list.length;
  $('#dlbarMore').textContent = [list.length > 1 ? `+${list.length - 1} more` : '', waiting ? `${waiting} waiting` : ''].filter(Boolean).join(' · ');
  if (th.dataset.id !== first.appid) {
    th.dataset.id = first.appid;
    th.innerHTML = '';
    if (g) { const t = thumb(g); th.append(...t.childNodes); }
  }
}

const dlLeft = (d) => Math.max(0, (d.total || 0) - (d.done || 0));
const isActive = (d) => d.state === 'downloading' || d.state === 'installing' || d.state === 'verifying';
function dlSizeLine(d) {
  if (!d.total) return d.state === 'installing' ? 'Installing files…' : '';
  if (!d.done) return `${fmtBytes(d.total)} ${d.newInstall ? 'download' : 'update'}`;
  return `${fmtBytes(d.done)} of ${fmtBytes(d.total)} · ${fmtBytes(dlLeft(d))} left`;
}
function waitLabel(d) {
  if (S.updating.has(d.appid)) return 'Updating…';
  return d.state === 'paused' ? 'Paused' : 'Queued';
}

function steamctlBanner() {
  const st = (S.steamctl || {}).state;
  if (st === 'ready' || st === 'nosteam' || !S.downloads.length) return '';
  if (st === 'restart') return `<div class="ctl-banner">${icon('refresh')}<div class="grow"><b>Restart Steam once to finish switching on download controls</b><small>Steam only reads the setting when it starts.</small></div><button class="btn" data-ctl="restart">Restart Steam</button></div>`;
  return `<div class="ctl-banner">${icon('sliders')}<div class="grow"><b>Want pause, resume, queue and stop buttons?</b><small>Switch on Steam control and Lumen can manage downloads like Steam does, and update games without opening them.</small></div><button class="btn" data-ctl="enable">Switch on</button></div>`;
}

function renderDisks() {
  const el = $('#dlDisks');
  if (!el) return;
  el.innerHTML = (S.disks || []).map((d) => {
    const used = d.total ? 1 - d.free / d.total : 0;
    return `<div class="disk ${used > 0.9 ? 'low' : ''}"><div class="disk-top"><b>${esc(d.label)}</b><span>${fmtBytes(d.free)} free of ${fmtBytes(d.total)}</span></div><div class="pbar sm"><i style="width:${Math.round(used * 100)}%"></i></div></div>`;
  }).join('');
}

function renderDownloads() {
  const wrap = $('#dlList');
  const sum = $('#dlSummary');
  const list = S.downloads;
  const ctl = (S.steamctl || {}).state === 'ready';
  $('#dlCtl').innerHTML = steamctlBanner();
  $('#dlPauseAll').hidden = !ctl || !list.length;
  if (!list.length) {
    sum.innerHTML = '';
    wrap.dataset.key = '';
    wrap.innerHTML = `<div class="dl-empty"><div class="ok">${icon('check', 28)}</div><h3>Everything's up to date</h3><p>Steam downloads and updates show up here while they run.</p></div>`;
    return;
  }
  const active = list.filter(isActive);
  const waiting = list.filter((d) => !isActive(d));
  const totalLeft = list.reduce((a, d) => a + dlLeft(d), 0);
  sum.innerHTML = [
    active.length ? `<span class="pill-s blue">${active.length} downloading</span>` : '',
    waiting.length ? `<span class="pill-s">${waiting.length} waiting</span>` : '',
    totalLeft ? `<span class="muted">${fmtBytes(totalLeft)} left in total</span>` : '',
  ].join('');

  // Rebuild only when the set of items or their state changes; otherwise update numbers in place
  const key = (ctl ? 'c|' : '') + list.map((d) => `${d.appid}:${isActive(d) ? 'a' : d.state}:${S.updating.has(d.appid) ? 'u' : ''}`).join(',');
  if (wrap.dataset.key !== key) {
    wrap.dataset.key = key;
    let html = '';
    active.forEach((d) => {
      const g = gameByAppid(d.appid);
      html += `<div class="dl-hero" data-appid="${d.appid}">
        <div class="dl-hero-art" data-art="${esc(g ? g.id : '')}"></div>
        <div class="dl-hero-body">
          <div class="dl-hero-top">
            <div style="min-width:0"><div class="state ${d.state}" data-f="state"></div><h2>${esc(d.name)}</h2></div>
            <div class="dl-pct" data-f="pct"></div>
          </div>
          <div class="pbar big"><i data-f="bar" style="width:0"></i></div>
          <div class="dl-stats">
            <div><small>Downloaded</small><b data-f="done"></b></div>
            <div><small>Left</small><b data-f="left"></b></div>
            <div><small>Speed</small><b data-f="speed"></b></div>
            <div><small>Time left</small><b data-f="eta"></b></div>
          </div>
          <div class="actions">${ctl ? `<button class="btn" data-dl="pause" data-appid-btn="${d.appid}">${icon('pause')}Pause</button><button class="btn ghost danger-t" data-dl="remove" data-appid-btn="${d.appid}">${icon('stop')}Stop</button>` : ''}${g ? `<button class="btn ghost" data-open="${esc(g.id)}">View game</button>` : ''}<button class="btn ghost" data-dlsteam>${icon('external')}Open in Steam</button></div>
        </div></div>`;
    });
    if (waiting.length) {
      html += `<div class="dl-sec"><h4>Up next · ${waiting.length}</h4>${ctl ? '' : '<p class="muted">Steam only installs these when the game starts. <b>Update</b> starts it, lets Steam install the update, then closes the game straight away.</p>'}</div>`;
      waiting.forEach((d, i) => {
        const g = gameByAppid(d.appid);
        const upd = S.updating.has(d.appid);
        html += `<div class="dl-row" data-appid="${d.appid}" style="animation-delay:${i * 40}ms">
          <div class="dl-thumb" data-art="${esc(g ? g.id : '')}"></div>
          <div class="grow"><div class="name">${esc(d.name)}</div>
            <div class="sub"><span class="state ${upd ? 'downloading' : d.state}" data-f="state"></span><span data-f="size"></span></div>
            <div class="pbar sm"><i data-f="bar" style="width:0"></i></div></div>
          <div class="actions">${ctl
            ? `<button class="btn" data-dl="resume" data-appid-btn="${d.appid}">${icon('download')}${d.state === 'paused' ? 'Resume' : 'Update now'}</button>${d.state === 'paused' ? `<button class="btn ghost" data-dl="queue" data-appid-btn="${d.appid}">Add to queue</button>` : `<button class="btn ghost" data-dl="pause" data-appid-btn="${d.appid}">${icon('pause')}Pause</button>`}<button class="btn ghost icon-only danger-t" data-dl="remove" data-appid-btn="${d.appid}" title="Stop and remove from queue">${icon('stop')}</button>`
            : `${g && g.installed && !upd ? `<button class="btn" data-dlupdate="${esc(g.id)}">${icon('download')}Update</button><button class="btn ghost" data-play="${esc(g.id)}">Update &amp; play</button>` : ''}${upd ? '<span class="spin-s"></span>' : ''}`}${g ? `<button class="btn ghost icon-only" data-open="${esc(g.id)}" title="View game">${icon('chev')}</button>` : ''}</div>
        </div>`;
      });
    }
    wrap.innerHTML = html;
    $$('[data-art]', wrap).forEach((el) => {
      const g = gameById(el.dataset.art);
      if (!g) return;
      el.appendChild(placeholder(g, { small: true }));
      const big = el.classList.contains('dl-hero-art');
      el.appendChild(artImg(big && !lowRes() ? [...g.art.hero, ...g.art.header] : [...g.art.header, ...g.art.hero]));
    });
  }
  list.forEach((d) => {
    const el = wrap.querySelector(`[data-appid="${d.appid}"]`);
    if (!el) return;
    const f = (n) => el.querySelector(`[data-f="${n}"]`);
    const pct = Math.round(d.progress * 100);
    if (isActive(d)) {
      f('state').className = `state ${d.state}`;
      f('state').textContent = `${stateLabel(d.state)} · ${d.newInstall ? 'new install' : 'update'}`;
      f('pct').textContent = `${pct}%`;
      f('bar').style.width = `${pct}%`;
      f('done').textContent = d.total ? `${fmtBytes(d.done)} of ${fmtBytes(d.total)}` : '—';
      f('left').textContent = d.total ? fmtBytes(dlLeft(d)) : '—';
      f('speed').textContent = d.speed ? `${fmtBytes(d.speed, 1)}/s` : d.state === 'downloading' ? 'Starting…' : '—';
      f('eta').textContent = d.eta ? fmtEta(d.eta).replace(' left', '') : '—';
    } else {
      f('state').textContent = waitLabel(d);
      f('size').textContent = dlSizeLine(d);
      f('bar').style.width = `${pct}%`;
      f('bar').parentElement.hidden = !pct;
    }
  });
}

/* =============== SETTINGS =============== */
async function saveSetting(patch) {
  const res = await api.setSettings(patch);
  S.settings = res.settings;
  applySettings();
  if (res.needsRestart) toast('Restart Lumen to apply that (Settings → Performance → Restart)');
  if (res.needsRescan) { S.lib = await api.rescan(); S.captures = null; refreshAll(); }
  return res;
}

function applySettings() {
  const s = S.settings, le = !!s.lowEnd, b = document.body;
  b.classList.toggle('low-end', le);
  b.classList.toggle('no-blur', le || !!s.noBlur);
  b.classList.toggle('no-anim', le || !!s.noAnimations);
  b.classList.toggle('no-ambient', le || !!s.noAmbient);
  [...b.classList].filter((c) => /^(accent|glass|card)-/.test(c)).forEach((c) => b.classList.remove(c));
  if (s.accent && s.accent !== 'mono') b.classList.add(`accent-${s.accent}`);
  if (s.glass && s.glass !== 'normal') b.classList.add(`glass-${s.glass}`);
  if (s.cardSize && s.cardSize !== 'm') b.classList.add(`card-${s.cardSize}`);
  $('#clock').parentElement.hidden = !s.showClock;
  startStats();
}

const sw = (on) => `<button class="switch ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}"></button>`;
const seg = (key, opts, val) => `<div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(val) === String(v) ? 'active' : ''}">${l}</button>`).join('')}</div>`;
const row = (title, desc, control, { key, locked } = {}) => `<div class="set-row ${locked ? 'locked' : ''}" ${key ? `data-key="${key}"` : ''}><div class="txt"><b>${title}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="ctl">${control}</div></div>`;
const group = (title, rows) => `<div class="set-group">${title ? `<h4>${title}</h4>` : ''}<div class="set-card">${rows.join('')}</div></div>`;

async function renderSettings() {
  const s = S.settings, le = !!s.lowEnd, body = $('#setBody');
  if (S.setTab === 'performance' && S.info.platform === 'darwin' && S.metalHud === undefined) { S.metalHud = false; api.metalHud().then((r) => { S.metalHud = !!(r && r.on); if (S.view === 'settings' && S.setTab === 'performance') renderSettings(); }); }
  if (S.setTab === 'library' && !S.steamctl) { S.steamctl = { state: '…' }; api.steamctlStatus().then((st) => { S.steamctl = st; if (S.view === 'settings' && S.setTab === 'library') renderSettings(); }); }
  const tabs = $('#setTabs');
  if (!$('.pill-ind', tabs)) tabs.insertAdjacentHTML('afterbegin', '<span class="pill-ind"></span>');
  setChipActive(tabs, S.setTab);
  let html = '';
  if (S.setTab === 'performance') {
    html += group('', [`<div class="hero-toggle ${le ? 'on' : ''}" data-key="lowEnd"><div class="bolt">${icon('bolt', 22)}</div><div class="txt" style="flex:1"><b>Low-end mode</b><small>One switch for potato PCs. Turns off blur, animations, the background glow and full-size artwork, and slows background checks. Only affects Lumen, not your games.</small></div>${sw(le)}</div>`]);
    html += group('Fine-tune', [
      row('Disable blur effects', 'Glass panels become solid. Biggest win on weak integrated graphics.', sw(le || s.noBlur), { key: 'noBlur', locked: le }),
      row('Disable animations', 'No transitions, hover motion, reveals or crossfades.', sw(le || s.noAnimations), { key: 'noAnimations', locked: le }),
      row('Smooth scrolling', 'Glides when you scroll with a mouse wheel.', sw(!le && !s.noAnimations && s.smoothScroll), { key: 'smoothScroll', locked: le || s.noAnimations }),
      row('Disable background glow', 'Removes the blurred cover art behind everything.', sw(le || s.noAmbient), { key: 'noAmbient', locked: le }),
      row('Low-resolution artwork', 'Uses small header images instead of full 1920px backgrounds.', sw(le || s.lowResArt), { key: 'lowResArt', locked: le }),
      row('Frame rate', 'V-Sync matches your monitor\'s refresh rate (smooth, no tearing, least power). Unlimited renders as fast as possible. Needs a restart.', seg('frameRate', [['vsync', 'V-Sync'], ['unlimited', 'Unlimited']], S.settings.frameRate || 'vsync')),
      row('System stats refresh', 'How often CPU and RAM update in the top bar.', seg('statsInterval', [[1000, '1s'], [2000, '2s'], [5000, '5s'], [0, 'Off']], le ? 5000 : s.statsInterval), { locked: le }),
    ]);
    const bst = S.boost || {};
    html += group('Game boost', [
      row('Boost games', 'Gets things out of your game\'s way while it runs, then puts them back when you stop. It won\'t add FPS on its own on a fast PC, but it cuts stutter and helps laptops and weaker PCs most.', sw(s.boost), { key: 'boost' }),
      ...(S.info.platform === 'darwin' ? [row('On Mac', 'macOS doesn\'t let apps change power settings or game priority, so Boost moves Lumen out of the way and pauses Steam downloads.', '')]
        : [row('High performance power plan', S.info.platform === 'win32' ? 'Stops Windows lowering your CPU speed to save power while you play.' : 'Switches to the performance power profile while you play.', sw(s.boostPower !== false), { key: 'boostPower', locked: !s.boost })]),
      ...(S.info.platform === 'win32' ? [row('High priority for the game', 'Windows gives the game CPU time before background apps. Some anti-cheat games don\'t allow this.', sw(s.boostPriority !== false), { key: 'boostPriority', locked: !s.boost })] : []),
      row('Pause Steam downloads while playing', 'Frees your internet and disk. Needs Steam control (Settings → Library).', sw(s.boostDownloads !== false), { key: 'boostDownloads', locked: !s.boost }),
      ...(bst.active ? [row(`Boosting ${esc(bst.active.name)} now`, bst.active.steps.map((x) => `${x.ok ? '✓' : '✗'} ${esc(x.text)}`).join('<br/>'), '')] : []),
    ]);
    const fst = S.fps || {};
    const fpsOk = fst.platform === 'win32' || S.info.platform === 'win32';
    const fpsNote = !fpsOk && S.info.platform === 'darwin' ? 'Lumen\'s counter is Windows only. On Mac, use Apple\'s own performance overlay below.'
      : !fpsOk ? 'Not available on Linux yet. MangoHud does this well on Linux.'
      : fst.status === 'missing' ? 'The FPS reader isn\'t in this build. It comes with the next update.'
      : fst.status === 'needs-permission' ? '<span style="color:var(--warn)">Windows needs to give Lumen permission once.</span>'
      : 'A small counter in the corner of your screen while you play. Toggle it any time with Ctrl+Shift+F. It reads frame timings from Windows, so nothing touches the game (safe with anti-cheat).';
    if (S.info.platform === 'darwin') {
      html += group('FPS on Mac', [
        row('Apple\'s Metal performance overlay', 'Shows FPS and frame time in the top corner of Metal games (most Mac games). It\'s Apple\'s own overlay, so it looks like Apple\'s, not Lumen\'s. Restart the game after switching it on.', sw(!!S.metalHud), { key: '__metalhud' }),
      ]);
    }
    if (S.info.platform !== 'darwin') html += group('FPS counter', [
      row('Show FPS counter', fpsNote, `${fst.status === 'needs-permission' ? '<button class="btn" id="btnFpsPerm">Give permission</button>' : ''}${sw(s.fpsCounter && fpsOk)}`, { key: 'fpsCounter', locked: !fpsOk }),
      row('Position', 'Which corner of your screen.', seg('fpsCorner', [['top-left', 'Top left'], ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right']], s.fpsCorner || 'top-left'), { locked: !s.fpsCounter || !fpsOk }),
      row('Size', '', seg('fpsSize', [['s', 'Small'], ['m', 'Normal']], s.fpsSize || 'm'), { locked: !s.fpsCounter || !fpsOk }),
      row('Show 1% lows and GPU', '1% lows show stutter. GPU usage and temperature need an NVIDIA card.', sw(s.fpsDetail !== false), { key: 'fpsDetail', locked: !s.fpsCounter || !fpsOk }),
      row('Dark backdrop', 'Easier to read over bright games.', sw(s.fpsBackdrop), { key: 'fpsBackdrop', locked: !s.fpsCounter || !fpsOk }),
      row('Preview', 'Shows the counter for 5 seconds so you can check where it sits.', '<button class="btn ghost" id="btnFpsPreview">Show preview</button>', { locked: !s.fpsCounter || !fpsOk }),
    ]);
    html += group('Advanced', [
      row('Disable GPU acceleration', 'Draws Lumen on the CPU. Only helps with very old or broken graphics drivers. Needs a restart.', sw(s.disableGpu), { key: 'disableGpu' }),
      row('Restart Lumen', 'Applies changes that need a restart.', '<button class="btn ghost" id="btnRestart">Restart</button>'),
    ]);
  } else if (S.setTab === 'appearance') {
    const accents = [['mono', 'Mono', '#f5f5f6'], ['ice', 'Ice', '#9bd2ff'], ['sage', 'Sage', '#a7e0a1'], ['amber', 'Amber', '#ffc56b'], ['rose', 'Rose', '#ff9fb4'], ['violet', 'Violet', '#c4b5fd']];
    html += group('Look', [
      row('Accent colour', 'Play button, charts and highlights.', `<div class="swatches">${accents.map(([k, l, c]) => `<button class="swatch ${s.accent === k ? 'active' : ''}" data-accent="${k}"><i style="background:${c}"></i>${l}</button>`).join('')}</div>`),
      row('Glass', 'How see-through panels are.', seg('glass', [['subtle', 'Subtle'], ['normal', 'Normal'], ['strong', 'Strong']], s.glass), { locked: le || s.noBlur }),
      row('Cover size', 'Size of game covers.', seg('cardSize', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], s.cardSize)),
      row('Show clock', 'Clock in the top bar.', sw(s.showClock), { key: 'showClock' }),
    ]);
  } else if (S.setTab === 'library') {
    const L = S.lib || {};
    const st = L.steam || {}, ep = L.epic || {};
    html += group('Platforms', [
      row(st.found ? 'Steam' : 'Steam not found', st.found ? `<code>${esc(st.path)}</code><br/>${st.count} games across ${st.libraries.length} drive${st.libraries.length === 1 ? '' : 's'}${L.user ? ` · signed in as ${esc(L.user.name)}` : ''}` : 'Set the folder manually below.', `<button class="btn ghost" id="btnRescan">${icon('refresh')}Rescan</button>`),
      ...(S.info.platform === 'linux' ? [] : [row(ep.found ? 'Epic Games' : 'Epic Games not found', ep.found ? `${ep.count} game${ep.count === 1 ? '' : 's'} installed` : 'Install the Epic launcher to see those games here.', sw(s.includeEpic), { key: 'includeEpic' })]),
      row('Custom Steam folder', 'Leave blank to find it automatically.', `<div class="field wide-f" style="width:300px"><input id="steamPathInput" placeholder="C:\\Program Files (x86)\\Steam" value="${esc(s.steamPath || '')}" spellcheck="false"/></div><button class="btn ghost" id="btnSavePath">Save</button>`),
    ]);
    const customs = (s.customGames || []);
    html += group('Other games', [
      ...customs.map((c) => row(esc(c.name), `<code>${esc(c.exe)}</code>`, `<button class="btn ghost" data-crename="${esc(c.id)}">${icon('edit')}Rename</button><button class="btn danger" data-cremove="${esc(c.id)}">Remove</button>`)),
      row('Add a game', S.info.platform === 'win32' ? 'Any .exe or shortcut: Minecraft, Battle.net, emulators, anything. Lumen finds a cover automatically.' : S.info.platform === 'darwin' ? 'Any Mac app: Minecraft, emulators, anything in Applications. Lumen finds a cover automatically.' : 'Any program, AppImage, script or .desktop shortcut. Lumen finds a cover automatically.', `<button class="btn" data-act="add-game">${icon('plus')}Add game</button>`),
    ]);
    const ctlState = (S.steamctl || {}).state;
    const ctlText = { ready: '<span class="up">● On and connected</span>', restart: '<span style="color:var(--warn)">● On. Restart Steam once to finish.</span>', off: 'Off', unsupported: 'Your Steam version doesn\'t support this', nosteam: 'Steam not found' }[ctlState] || '…';
    html += group('Steam control', [
      row('Control Steam downloads', `Lets Lumen pause, resume, queue and stop downloads, and update games without opening them. It switches on Steam's local developer port (the same one Decky Loader and Millennium use). Only programs on this PC can reach it, but any of them could control Steam while it's on. Status: ${ctlText}`,
        `${ctlState === 'restart' ? '<button class="btn ghost" id="btnRestartSteam">Restart Steam</button>' : ''}${sw(ctlState === 'ready' || ctlState === 'restart')}`, { key: '__steamctl', locked: ctlState === 'nosteam' }),
    ]);
    const bgApps = (s.backgroundApps || []).map((a) => gameByAppid(a)).filter(Boolean);
    html += group('Background apps', [
      row('Not counted as playing', bgApps.length ? `${bgApps.map((g) => esc(g.name)).join(', ')}. These run in the background, so they never show as Playing now or count towards playtime. Right-click any game to change.` : 'Nothing set. Right-click a game → Background app to stop it counting as playing.', ''),
    ]);
    const hidden = (s.hidden || []).map(gameById).filter(Boolean);
    html += group('Display', [
      row('Find missing artwork online', 'Looks up covers for games Steam hasn\'t cached, and searches Steam\'s store for games you add, so most get a cover automatically.', sw(s.onlineArt), { key: 'onlineArt' }),
      row('Steam Web API key (optional)', 'Shows which Steam friends are online and what they\'re playing. Free at steamcommunity.com/dev/apikey; any domain name works. Keep it private.', `<div class="field wide-f" style="width:260px"><input id="steamKeyInput" type="password" placeholder="Paste API key" value="${esc(s.steamApiKey || '')}" spellcheck="false"/></div><button class="btn ghost" id="btnSaveSteamKey">Save</button>`),
      row('SteamGridDB key (optional)', 'For games that aren\'t on Steam (Minecraft, Valorant…). Free key: steamgriddb.com → Preferences → API.', `<div class="field wide-f" style="width:260px"><input id="sgdbInput" type="password" placeholder="Paste API key" value="${esc(s.sgdbKey || '')}" spellcheck="false"/></div><button class="btn ghost" id="btnSaveSgdb">Save</button>`, { locked: !s.onlineArt }),
      row('Hide uninstalled games', 'Only show games that are installed (downloads still show).', sw(s.hideUninstalled), { key: 'hideUninstalled' }),
      row('Hidden games', hidden.length ? hidden.map((g) => esc(g.name)).join(', ') : 'Nothing hidden. Right-click any game → Hide.', hidden.length ? '<button class="btn ghost" id="btnUnhide">Unhide all</button>' : ''),
    ]);
  } else {
    const u = S.update || {};
    const [ucls, utxt] = updateText(u);
    html += group('Updates', [
      row(`Lumen ${esc(u.version || '')}`, `<span class="upd-status" id="updStatus"><span class="dotc ${ucls}"></span>${esc(utxt)}</span>`, `<span id="updBtns" data-state="${esc(u.state || '')}" style="display:flex;gap:8px">${updateButtons(u)}</span>`),
      u.manual
        ? row('Updates on Mac', 'Apple only lets signed apps update themselves, and signing needs a paid Apple Developer account. Lumen still checks for you and opens the download page when there\'s a new version.', '')
        : row('Update automatically', 'Downloads new versions in the background. They install when you restart Lumen or press Restart & update.', sw(S.settings.autoUpdate), { key: 'autoUpdate', locked: u.state === 'dev' }),
    ]);
    if (S.social && S.social.available) {
      html += group('Friends', [
        row('Show what I\'m playing', 'Friends see the game you\'re in. Off: they just see you\'re online.', sw(S.settings.sharePlaying !== false), { key: 'sharePlaying' }),
        row('Appear offline', 'Hide from friends completely while still using Lumen.', sw(S.settings.appearOffline), { key: 'appearOffline' }),
        row('Notify me when friends start playing', 'A desktop notification with the game they launched.', sw(S.settings.notifyFriends !== false), { key: 'notifyFriends' }),
        row('Nudge notifications', 'Pop-ups when a friend sends 🔥 👋 🎮 or 🏆.', sw(S.settings.notifyNudges !== false), { key: 'notifyNudges' }),
        ...(S.social.signedIn ? [row('Delete my friends profile', 'Removes your profile, friends and nudges from the server.', '<button class="btn danger" id="btnDelSocial">Delete</button>')] : []),
      ]);
    }
    html += group('Startup & window', [
      row(S.info.platform === 'win32' ? 'Launch on Windows startup' : S.info.platform === 'darwin' ? 'Open at login' : 'Launch when you log in', S.info.flatpak ? 'Not available in the Flatpak version. Add Lumen in your desktop\'s Startup Applications instead.' : 'Opens Lumen when you log in.', sw(s.launchOnStartup && !S.info.flatpak), { key: 'launchOnStartup', locked: S.info.flatpak }),
      row('Start minimised to tray', 'When it opens on startup, stay in the tray.', sw(s.startMinimized), { key: 'startMinimized', locked: !s.launchOnStartup }),
      row(S.info.platform === 'darwin' ? 'Keep running in the menu bar' : 'Close to tray', S.info.platform === 'darwin' ? 'Closing the window keeps Lumen in the menu bar, so playtime and downloads keep tracking. Quit with ⌘Q.' : 'The X hides Lumen instead of quitting, so playtime and downloads keep tracking.', sw(s.closeToTray), { key: 'closeToTray' }),
      row('Minimise when a game starts', 'Gets out of the way after you hit Play.', sw(s.minimizeOnLaunch), { key: 'minimizeOnLaunch' }),
      row('Break reminder', 'A gentle notification when you\'ve been playing a while.', seg('playReminder', [[0, 'Off'], [60, '1h'], [120, '2h'], [180, '3h']], S.settings.playReminder || 0)),
      row('Download notifications', 'A desktop notification when a download or update finishes.', sw(s.notifyDownloads), { key: 'notifyDownloads' }),
      row('Show / hide hotkey', 'Works anywhere, even in game. Click the box and press a combo. Backspace clears it.', `<input class="hotkey-input" id="hotkeyInput" value="${esc(s.hotkey || '')}" placeholder="None" readonly/>`),
    ]);
    html += group('Data', [
      row('Activity data', 'Session history is stored on this PC only.', '<button class="btn ghost" id="btnData">Open folder</button><button class="btn danger" id="btnResetAct">Reset</button>'),
    ]);
  }
  body.innerHTML = html;
}

function bindSettings() {
  $('#setTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.setTab = b.dataset.tab; renderSettings(); $('#view-settings .scroller').scrollTop = 0; } };
  $('#setBody').addEventListener('click', async (e) => {
    const t = e.target;
    const keyEl = t.closest('[data-key]');
    if (keyEl && keyEl.dataset.key === '__metalhud' && t.closest('.switch')) {
      const r = await api.metalHud(!S.metalHud);
      if (!r.ok) return toast('macOS didn\'t accept that setting', true);
      S.metalHud = r.on;
      toast(r.on ? 'Metal overlay on. Restart your game to see it.' : 'Metal overlay off');
      return renderSettings();
    }
    if (keyEl && keyEl.dataset.key === '__steamctl' && t.closest('.switch')) {
      const on = !['ready', 'restart'].includes((S.steamctl || {}).state);
      const r = await api.steamctlEnable(on);
      if (!r.ok) return toast(r.error, true);
      S.steamctl = r.status;
      toast(on ? (r.status.state === 'ready' ? 'Steam control is on' : 'Restart Steam once to finish') : 'Steam control is off (applies next time Steam starts)');
      return renderSettings();
    }
    if (keyEl && (t.closest('.switch') || keyEl.classList.contains('hero-toggle'))) {
      const k = keyEl.dataset.key;
      await saveSetting({ [k]: !S.settings[k] });
      if (k === 'lowEnd') toast(S.settings.lowEnd ? 'Low-end mode on' : 'Low-end mode off');
      if (k === 'boost') { S.boost = await api.boostGet(); paintBoost(); }
      if (k === 'fpsCounter' && S.settings.fpsCounter) toast('FPS counter on. Ctrl+Shift+F hides it while you play.');
      if (['hideUninstalled', 'lowEnd', 'lowResArt'].includes(k)) { S.featureId = null; renderHome(); }
      return renderSettings();
    }
    const segBtn = t.closest('.seg button');
    if (segBtn) {
      const key = segBtn.parentElement.dataset.seg;
      let v = segBtn.dataset.v;
      if (key === 'statsInterval' || key === 'playReminder') v = Number(v);
      await saveSetting({ [key]: v });
      if (key === 'cardSize') renderHome();
      return renderSettings();
    }
    const swatch = t.closest('[data-accent]');
    if (swatch) { await saveSetting({ accent: swatch.dataset.accent }); return renderSettings(); }
    const ren = t.closest('[data-crename]');
    if (ren) {
      const g = gameById(ren.dataset.crename);
      const name = await promptModal('Rename game', g ? g.name : '');
      if (name) { S.lib = await api.renameCustom(ren.dataset.crename, name); S.settings = await api.getSettings(); refreshAll(); renderSettings(); }
      return;
    }
    const rem = t.closest('[data-cremove]');
    if (rem) { S.lib = await api.removeCustom(rem.dataset.cremove); S.settings = await api.getSettings(); refreshAll(); renderSettings(); toast('Removed from Lumen'); return; }
    const id = t.closest('button') && t.closest('button').id;
    if (id === 'btnRestart') api.restart();
    if (id === 'btnFpsPreview') { api.fpsPreview(); toast('Look at the corner of your screen'); }
    if (id === 'btnFpsPerm') {
      const r = await api.fpsPermission();
      toast(r.ok ? 'Done. Sign out of Windows and back in once, then the counter works.' : (r.error || 'Cancelled'), !r.ok);
    }
    if (id === 'btnRestartSteam') { toast('Restarting Steam…'); await api.restartSteam(); setTimeout(async () => { S.steamctl = await api.steamctlStatus(); renderSettings(); }, 12000); }
    if (id === 'btnUpdCheck') { S.update = { ...S.update, state: 'checking' }; paintUpdate(); renderSettings(); S.update = (await api.checkUpdate()) || S.update; paintUpdate(); renderSettings(); }
    if (id === 'btnUpdDownload') api.downloadUpdate();
    if (id === 'btnUpdInstall') installUpdate();
    if (id === 'btnRescan') { S.lib = await api.rescan(); S.captures = null; refreshAll(); toast(`Found ${S.lib.games.length} games`); renderSettings(); }
    if (id === 'btnSavePath') { await saveSetting({ steamPath: $('#steamPathInput').value.trim() }); toast('Steam folder saved'); renderSettings(); }
    if (id === 'btnDelSocial') {
      const b = t.closest('button');
      if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = 'Click again to delete'; return; }
      const r = await api.social.remove_profile();
      S.social = r.view || (await api.social.get()); paintFriendsBadge(); toast('Friends profile deleted'); return renderSettings();
    }
    if (id === 'btnSaveSteamKey') { await saveSetting({ steamApiKey: $('#steamKeyInput').value.trim() }); toast($('#steamKeyInput').value.trim() ? 'Saved. Steam friends now show who\'s online.' : 'Key removed'); return renderSettings(); }
    if (id === 'btnSaveSgdb') { await saveSetting({ sgdbKey: $('#sgdbInput').value.trim() }); toast($('#sgdbInput').value.trim() ? 'Key saved. Looking for missing covers…' : 'Key removed'); renderSettings(); }
    if (id === 'btnUnhide') { await saveSetting({ hidden: [] }); renderHome(); renderSettings(); }
    if (id === 'btnData') api.openDataFolder();
    if (id === 'btnResetAct') {
      const b = t.closest('button');
      if (b.dataset.confirm) { await api.resetActivity(); S.activity = null; toast('Activity reset'); renderSettings(); }
      else { b.dataset.confirm = '1'; b.textContent = 'Click again to confirm'; setTimeout(() => { if (b.isConnected) { delete b.dataset.confirm; b.textContent = 'Reset'; } }, 3000); }
    }
  });
  $('#setBody').addEventListener('keydown', async (e) => {
    if (e.target.id !== 'hotkeyInput') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') { e.target.blur(); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.target.value = ''; await saveSetting({ hotkey: '' }); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    if (!mods.length) { toast('Use at least one of Ctrl, Alt or Shift'); return; }
    let k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    if (k === ' ') k = 'Space';
    const acc = [...mods, k].join('+');
    e.target.value = acc;
    await saveSetting({ hotkey: acc });
    toast(`Hotkey set to ${acc.replace(/Control/g, 'Ctrl')}`);
  });
}

/* =============== FRIENDS =============== */
const NUDGE_EMOJI = { fire: '🔥', wave: '👋', geton: '🎮', gg: '🏆' };
const NUDGE_TIP = { fire: 'Send a fire', wave: 'Wave', geton: 'Tell them to get on', gg: 'Say GG' };
function avatar(name, cls = '', status) {
  return `<div class="av ${cls}" style="--h:${hue(name || '?')}">${esc((name || '?').slice(0, 1).toUpperCase())}${status ? `<span class="st ${status}"></span>` : ''}</div>`;
}
function friendStatusLine(f) {
  if (f.game) return [`Playing ${f.game.name}${f.game.since ? ` · ${fmtDur((Date.now() - f.game.since) / 60000)}` : ''}`, 'playing'];
  if (f.online) return [f.status === 'away' ? 'Away' : 'Online in Lumen', 'online'];
  return [f.lastSeen ? `Last seen ${fmtAgo(f.lastSeen).toLowerCase()}` : 'Offline', ''];
}
const weekMins = (u, wk) => (u && u.weekId === wk ? u.weekMinutes || 0 : 0);

function paintFriendsBadge() {
  const v = S.social || {};
  const b = $('#frBadge');
  const n = (v.incoming || []).length;
  b.hidden = !n; b.textContent = n;
  $('#frDot').hidden = !!n || !(v.friends || []).some((f) => f.online);
}

function playerCard({ name, avatar, status, playing, foot, caption, artGame, nameId = 'pcName', avId = 'pcAv', artId = 'pcArt' }) {
  return `<figure class="pcard" aria-label="Your player card">
    <div class="pcard-art" id="${artId}" data-game="${esc(artGame ? artGame.id : '')}"></div>
    <div class="pcard-body">
      <div class="pcard-who">
        <div class="pcard-av" id="${avId}" style="--h:${hue(name || '?')}">${avatar ? '' : esc((name || '?').slice(0, 1).toUpperCase())}</div>
        <div style="min-width:0"><div class="pcard-name ${name ? '' : 'empty'}" id="${nameId}">${esc(name || 'Your name')}</div><div class="pcard-status ${playing ? 'playing' : ''}"><span class="dot"></span>${status}</div></div>
      </div>
      ${foot.length ? `<div class="pcard-foot"><span>${foot.join('</span><span>')}</span></div>` : ''}
    </div>
    ${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}
  </figure>`;
}
function fillPlayerCard(avatar, artId = 'pcArt', avId = 'pcAv') {
  const art = document.getElementById(artId);
  const g = art && gameById(art.dataset.game);
  if (g) {
    art.appendChild(placeholder(g, { small: true }));
    art.appendChild(artImg(lowRes() ? g.art.header : [...g.art.hero, ...g.art.header], { lazy: false }));
  }
  const av = document.getElementById(avId);
  if (av && avatar) { const im = new Image(); im.src = avatar; im.alt = ''; im.onerror = () => im.remove(); av.appendChild(im); av.classList.add('photo'); }
}
function myStatus() {
  const playing = S.running && gameByAppid(S.running);
  if (S.settings.appearOffline) return { playing: null, text: 'Appearing offline' };
  return { playing, text: playing ? `Playing ${esc(playing.name)}${S.runningSince ? ` for ${fmtDur((Date.now() - S.runningSince) / 60000)}` : ''}` : 'Online' };
}

async function renderFriends() {
  const v = S.social || (S.social = await api.social.get());
  const root = $('#friendsPage');
  const tab = S.frTab || 'lumen';
  root.innerHTML = `<div class="fr-switch" role="tablist"><button data-frtab="lumen" class="${tab === 'lumen' ? 'active' : ''}">Lumen friends</button><button data-frtab="steam" class="${tab === 'steam' ? 'active' : ''}">Steam friends</button></div><div id="frBody"></div>`;
  const page = $('#frBody');
  if (tab === 'steam') return renderSteamFriends(page);
  paintFriendsBadge();
  if (!v.available) {
    page.innerHTML = `<div class="fr-hero"><h2>Friends</h2><p>Friends aren't switched on yet. As soon as the friends server is set up, this tab turns on by itself. No update needed.</p></div>`;
    return;
  }
  if (!v.signedIn) {
    const st0 = v.stats || {};
    const user = S.lib && S.lib.user;
    const ms = myStatus();
    const recent = ms.playing || pickFeature(visibleGames());
    const foot = [st0.weekMinutes ? `${fmtDur(st0.weekMinutes)} played this week` : 'Nothing played this week yet', st0.streak ? `${st0.streak} day${st0.streak === 1 ? '' : 's'} in a row` : ''].filter(Boolean);
    page.innerHTML = `<div class="fr-onboard">
      <div class="fr-ob-text">
        <h2>Friends</h2>
        <p>See what your friends are playing, tell them to get on, and compare hours each week. Pick the name they'll see.</p>
        <label class="fr-ob-label" for="frName">Display name</label>
        <div class="fr-join"><input id="frName" maxlength="24" value="${esc((user && user.name) || '')}" spellcheck="false" autocomplete="off"/><button class="btn" id="frCreate">Create profile</button></div>
        <p class="fine">Only people you accept can see your card. You can hide the game you're playing, or appear offline, in Settings.</p>
      </div>
      ${playerCard({ name: (user && user.name) || '', avatar: user && user.avatar, status: ms.text, playing: ms.playing, foot, caption: 'What your friends will see', artGame: recent })}
    </div>`;
    fillPlayerCard(user && user.avatar);
    $('#frName').addEventListener('input', () => {
      const n = $('#frName').value.trim();
      $('#pcName').textContent = n || 'Your name';
      $('#pcName').classList.toggle('empty', !n);
      const av = $('#pcAv');
      if (!av.classList.contains('photo')) { av.textContent = (n || '?').slice(0, 1).toUpperCase(); av.style.setProperty('--h', hue(n || '?')); }
    });
    return;
  }
  const st = v.stats || {};
  const wk = st.weekId;
  const me = v.profile;
  const friends = [...(v.friends || [])];
  const myWeek = st.weekMinutes || 0;
  const board = [{ id: me.id, name: me.name, mins: myWeek, me: true }, ...friends.map((f) => ({ id: f.id, name: f.name, mins: weekMins(f, wk) }))].sort((a, b) => b.mins - a.mins);
  const myRank = board.findIndex((x) => x.me) + 1;
  const delta = st.lastWeekMinutes ? Math.round(((myWeek - st.lastWeekMinutes) / st.lastWeekMinutes) * 100) : null;
  const streakMsg = st.streak
    ? (st.playedToday ? 'Played today. Come back tomorrow to keep it going.' : '<span class="warn">Play 10 minutes today to keep it going!</span>')
    : 'Play 10 minutes today to start a streak.';
  const leader = board[0];
  const behind = !board[0].me && leader.mins > myWeek ? leader.mins - myWeek : 0;
  const status = S.settings.appearOffline ? '' : S.running ? 'playing' : 'online';

  const ms = myStatus();
  const user = S.lib && S.lib.user;
  const ahead = myRank > 1 ? board[myRank - 2] : null;
  const ord = (n) => ['1st', '2nd', '3rd'][n - 1] || `${n}th`;
  const rankLine = !friends.length ? 'Add a friend to start a leaderboard.'
    : myRank === 1 ? `You're top of ${board.length} this week.`
    : `You're ${ord(myRank)} of ${board.length}, ${fmtDur(ahead.mins - myWeek)} behind ${esc(ahead.name)}.`;
  const vsLine = delta === null ? '' : delta >= 0 ? `${delta}% more than last week.` : `${Math.abs(delta)}% less than last week.`;
  const streakText = st.streak ? `${st.streak} day${st.streak === 1 ? '' : 's'} in a row. ${st.playedToday ? "You've played today." : 'Play 10 minutes today to keep it going.'}` : 'Play 10 minutes a day to start a streak.';
  let html = `<div class="fr-top2">
    ${playerCard({ name: me.name, avatar: user && user.avatar, status: ms.text, playing: ms.playing, foot: [], artGame: ms.playing || pickFeature(visibleGames()) })}
    <div class="fr-week">
      <div class="fr-week-h">This week</div>
      <div class="fr-week-n">${fmtDur(myWeek)}</div>
      <p>${rankLine} ${vsLine}</p>
      <p class="${st.streak && !st.playedToday ? 'warn' : ''}">${streakText}</p>
      <div class="fr-me-actions">
        <button class="code-btn" id="frCopy" title="Copy your code">${esc(me.code)} ${icon('copy')}</button>
        <button class="btn ghost sm" id="frRename">${icon('edit')}Change name</button>
        <button class="btn ghost sm" id="frRefresh">${icon('refresh')}Refresh</button>
      </div>
    </div>
  </div>
`;
  html += `<div class="add-bar"><div class="field">${icon('userplus')}<input id="frAddCode" placeholder="Friend's code, e.g. LUMEN-7K2Q" maxlength="12" spellcheck="false"/></div><button class="btn" id="frAdd">Add friend</button>${v.error ? `<span class="muted" style="font-size:12px">⚠ ${esc(v.error)}</span>` : ''}</div>`;

  if ((v.incoming || []).length || (v.outgoing || []).length) {
    html += '<div class="fr-group"><h4>Requests</h4>';
    (v.incoming || []).forEach((r, i) => { html += `<div class="req" style="animation-delay:${i * 40}ms">${avatar(r.name)}<div class="grow"><b>${esc(r.name)}</b> wants to be friends</div><button class="btn sm" data-fr-accept="${r.id}">Accept</button><button class="btn sm ghost" data-fr-decline="${r.id}">Decline</button></div>`; });
    (v.outgoing || []).forEach((r) => { html += `<div class="req out">${avatar(r.name)}<div class="grow muted">Waiting for <b style="color:var(--fg-2)">${esc(r.name)}</b> to accept</div></div>`; });
    html += '</div>';
  }

  const groups = [
    ['Playing now', friends.filter((f) => f.game)],
    ['Online', friends.filter((f) => f.online && !f.game)],
    ['Offline', friends.filter((f) => !f.online).sort((a, b) => b.lastSeen - a.lastSeen)],
  ];
  let list = '';
  let k = 0;
  for (const [title, arr] of groups) {
    if (!arr.length) continue;
    list += `<div class="fr-group"><h4>${title} <span>${arr.length}</span></h4>`;
    for (const f of arr) {
      const [line, cls] = friendStatusLine(f);
      const owned = f.game && gameByAppid(f.game.appid);
      const canPlay = owned && owned.installed && !isRunning(owned);
      list += `<div class="friend ${f.online ? '' : 'offline'}" data-fid="${f.id}" style="animation-delay:${Math.min(k++ * 35, 300)}ms">${avatar(f.name, '', f.game ? 'playing' : f.online ? 'online' : '')}
        <div class="grow"><div class="fn">${esc(f.name)}${weekMins(f, wk) || f.streak ? `<span class="stk">${f.streak ? `${f.streak}-day streak` : ''}</span>` : ''}</div><div class="fs ${cls}">${esc(line)}</div></div>
        <div class="acts">${canPlay ? `<button class="btn sm" data-play="${esc(owned.id)}">${icon('play')}Play too</button>` : ''}
          ${['geton', 'fire', 'wave', 'gg'].map((n) => `<button class="nudge-btn" data-nudge="${n}" data-to="${f.id}" title="${NUDGE_TIP[n]}">${NUDGE_EMOJI[n]}</button>`).join('')}
          <button class="more" data-fr-more="${f.id}" title="More">${icon('more')}</button></div></div>`;
    }
    list += '</div>';
  }
  if (!friends.length) list = `<div class="panel" style="text-align:center;padding:40px 20px"><div style="font-size:40px;margin-bottom:10px">👋</div><h3 style="margin:0 0 6px">No friends yet</h3><p class="muted" style="margin:0 0 16px;font-size:13px">Send your code <b style="color:var(--fg)">${esc(me.code)}</b> to a friend who has Lumen, or type theirs above.</p><button class="btn" id="frCopy2">${icon('copy')}Copy my code</button></div>`;

  const maxM = Math.max(1, ...board.map((b) => b.mins));
  const lb = board.slice(0, 10).map((b, i) => `<div class="lb-row ${b.me ? 'me' : ''}"><span class="rk ${i === 0 && b.mins ? 'first' : ''}">${i + 1}</span>${avatar(b.name)}<div class="grow"><div class="t">${esc(b.name)}${b.me ? ' (you)' : ''}</div><div class="meter"><i style="width:${(b.mins / maxM) * 100}%;animation-delay:${i * 60}ms;${b.me ? 'background:var(--accent)' : ''}"></i></div></div><span class="val">${fmtDur(b.mins)}</span></div>`).join('');

  html += `<div class="fr-cols"><div>${list}</div><div class="panel"><div class="panel-head"><h3>This week's leaderboard</h3><small class="muted">resets Monday</small></div>${lb}</div></div>`;
  page.innerHTML = html;
  fillPlayerCard(user && user.avatar);
}

const SF_STATE = { 0: 'Offline', 1: 'Online', 2: 'Busy', 3: 'Away', 4: 'Snooze', 5: 'Online', 6: 'Looking to play' };
async function renderSteamFriends(page, force) {
  page.innerHTML = '<div class="empty-note">Loading your Steam friends…</div>';
  const d = await api.steamFriends(!!force);
  if (S.frTab !== 'steam' || !page.isConnected) return;
  if (!d.ok) { page.innerHTML = `<div class="empty-note">${esc(d.error)}</div>`; return; }
  const sorted = [...d.friends];
  const playing = sorted.filter((f) => f.game);
  const online = sorted.filter((f) => !f.game && f.state > 0);
  const offline = sorted.filter((f) => !f.game && !(f.state > 0));
  const row = (f) => {
    const owned = f.game && f.game.appid && gameByAppid(f.game.appid);
    const status = !d.live ? `Friend code ${f.code}` : f.game ? `Playing ${f.game.name}` : f.state > 0 ? SF_STATE[f.state] || 'Online' : f.lastSeen ? `Last online ${fmtAgo(f.lastSeen).toLowerCase()}` : 'Offline';
    const cls = f.game ? 'playing' : f.state > 0 ? 'online' : '';
    return `<div class="friend ${d.live && !f.game && !(f.state > 0) ? 'offline' : ''}">
      <div class="sf-av">${f.avatar ? `<img src="${esc(f.avatar)}" alt="" loading="lazy" onerror="this.remove()"/>` : ''}<span>${esc(f.name.slice(0, 1).toUpperCase())}</span>${d.live ? `<i class="st ${cls}"></i>` : ''}</div>
      <div class="grow"><div class="fn">${esc(f.name)}</div><div class="fs ${d.live ? cls : ''}">${esc(status)}</div></div>
      <div class="acts">${owned && owned.installed && !isRunning(owned) ? `<button class="btn sm" data-play="${esc(owned.id)}">${icon('play')}Play too</button>` : ''}
        <button class="btn ghost sm" data-sf="message" data-id="${f.id64}">Message</button>
        <button class="btn ghost sm icon-only" data-sf="profile" data-id="${f.id64}" title="Steam profile">${icon('external')}</button></div>
    </div>`;
  };
  const groupHTML = (title, arr) => (arr.length ? `<div class="fr-group"><h4>${title} <span>${arr.length}</span></h4>${arr.map(row).join('')}</div>` : '');
  page.innerHTML = `<div class="sf-head">
      <div>
        <h2>Steam friends</h2>
        <p>Add someone with their Steam friend code, the number under Friends → Add a friend in Steam. Steam sends the request, the same as doing it in Steam.</p>
      </div>
      <div class="sf-mine"><span>Your friend code</span><button class="code-btn" id="sfCopy" title="Copy">${esc(d.myCode)} ${icon('copy')}</button></div>
    </div>
    <div class="add-bar"><div class="field">${icon('userplus')}<input id="sfAdd" placeholder="Steam friend code or profile link" spellcheck="false"/></div><button class="btn" id="sfAddBtn">Add on Steam</button><button class="btn ghost" id="sfRefresh">${icon('refresh')}Refresh</button></div>
    ${!d.hasKey ? `<div class="ctl-banner">${icon('info')}<div class="grow"><b>See who's online and what they're playing</b><small>Steam only shares that through its official API. Get a free key at steamcommunity.com/dev/apikey (any domain name works), then paste it in Settings → Library.</small></div><button class="btn ghost" data-goto="settings" data-settab="library">Add key</button></div>` : ''}
    ${d.error ? `<div class="empty-note" style="text-align:left;padding:0 0 12px">⚠ ${esc(d.error)}</div>` : ''}
    ${sorted.length ? (d.live ? groupHTML('Playing now', playing) + groupHTML('Online', online) + groupHTML('Offline', offline) : groupHTML('Friends', sorted)) : '<div class="empty-note">No Steam friends found on this PC yet. Add one above.</div>'}`;
}

async function socialDo(promise, okMsg) {
  const r = await promise;
  if (!r || !r.ok) { toast((r && r.error) || 'Something went wrong', true); if (r && r.view) S.social = r.view; return null; }
  if (r.view) S.social = r.view;
  if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
  if (S.view === 'friends') renderFriends();
  paintFriendsBadge();
  return r;
}

function bindFriends() {
  const page = $('#friendsPage');
  page.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.frtab) { S.frTab = t.dataset.frtab; return renderFriends(); }
    if (t.dataset.settab) S.setTab = t.dataset.settab;
    if (t.id === 'sfCopy') { const c = t.textContent.trim(); await api.copy(c); return toast(`Copied your Steam friend code ${c}`); }
    if (t.id === 'sfRefresh') return renderSteamFriends($('#frBody'), true);
    if (t.id === 'sfAddBtn') return addSteamFriend();
    if (t.dataset.sf) return api.steamFriendOpen(t.dataset.sf, t.dataset.id);
    if (t.id === 'frCreate') {
      const name = $('#frName').value.trim();
      if (name.length < 2) return toast('Pick a name with at least 2 characters', true);
      t.disabled = true;
      await socialDo(api.social.register(name), (r) => `Welcome, ${r.view.profile.name}! Your code is ${r.view.profile.code}`);
      t.disabled = false;
      return;
    }
    if (t.id === 'frCopy' || t.id === 'frCopy2') { await api.copy(S.social.profile.code); return toast(`Copied ${S.social.profile.code}`); }
    if (t.id === 'frRename') { const n = await promptModal('Change your name', S.social.profile.name); if (n) socialDo(api.social.rename(n), 'Name updated'); return; }
    if (t.id === 'frRefresh') { S.social = await api.social.refresh(); return renderFriends(); }
    if (t.id === 'frAdd') return addFriendFromInput();
    if (t.dataset.frAccept) return socialDo(api.social.respond(t.dataset.frAccept, true), 'Friend added 🎉');
    if (t.dataset.frDecline) return socialDo(api.social.respond(t.dataset.frDecline, false));
    if (t.dataset.nudge) {
      const r = await api.social.nudge(t.dataset.to, t.dataset.nudge);
      if (!r.ok) return toast(r.error, true);
      t.classList.remove('sent'); void t.offsetWidth; t.classList.add('sent');
      const f = (S.social.friends || []).find((x) => x.id === t.dataset.to);
      return toast(`${NUDGE_EMOJI[t.dataset.nudge]} Sent to ${f ? f.name : 'your friend'}`);
    }
    if (t.dataset.frMore) {
      const f = (S.social.friends || []).find((x) => x.id === t.dataset.frMore);
      const r = t.getBoundingClientRect();
      closeCtx();
      const el = document.createElement('div');
      el.className = 'ctx';
      el.innerHTML = `<div class="ctx-title">${esc(f ? f.name : '')}</div><button data-c="remove">${icon('trash')}Remove friend</button><button data-c="block" class="danger">${icon('eyeoff')}Block</button>`;
      document.body.appendChild(el);
      el.style.left = `${Math.min(r.left - 180, innerWidth - 250)}px`;
      el.style.top = `${Math.min(r.bottom + 6, innerHeight - 120)}px`;
      el.onclick = (ev) => {
        const b = ev.target.closest('button');
        if (!b) return;
        closeCtx();
        if (b.dataset.c === 'remove') socialDo(api.social.remove(f.id), `Removed ${f.name}`);
        if (b.dataset.c === 'block') socialDo(api.social.block(f.id), `Blocked ${f.name}. They can't add you again.`);
      };
      ctxEl = el;
    }
  });
  page.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.id === 'sfAdd') { e.preventDefault(); return addSteamFriend(); }
    if (e.target.id === 'frAddCode') { e.preventDefault(); addFriendFromInput(); }
    if (e.target.id === 'frName') { e.preventDefault(); $('#frCreate').click(); }
  });
  page.addEventListener('input', (e) => {
    if (e.target.id !== 'frAddCode') return;
    let v = e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '');
    e.target.value = v;
  });
}
async function addSteamFriend() {
  const inp = $('#sfAdd');
  const v = inp.value.trim();
  if (!v) return;
  const r = await api.steamFriendAdd(v);
  if (!r.ok) return toast(r.error, true);
  inp.value = '';
  toast('Steam is sending the friend request. Check Steam if it asks you to confirm.');
}

async function addFriendFromInput() {
  const inp = $('#frAddCode');
  const code = inp.value.trim();
  if (!code) return;
  const r = await socialDo(api.social.add(code), (x) => (x.state === 'accepted' ? `You and ${x.name} are now friends 🎉` : `Request sent to ${x.name}`));
  if (r) { const i = $('#frAddCode'); if (i) i.value = ''; }
}

/* =============== boost / fps =============== */
function paintBoost() {
  const b = S.boost || {};
  const chip = $('#boostChip');
  chip.classList.toggle('on', !!b.enabled);
  chip.classList.toggle('active', !!b.active);
  $('#boostText').textContent = b.active ? 'Boosted' : 'Boost';
  chip.title = b.active
    ? `Boosting ${b.active.name}:\n${b.active.steps.map((x) => `${x.ok ? '✓' : '✗'} ${x.text}`).join('\n')}`
    : b.enabled ? 'Boost is on. It kicks in when a game starts. Click to turn off.' : 'Game boost: High performance power plan, high priority for the game, Lumen and downloads out of the way. Click to turn on.';
}
async function toggleBoost() {
  const on = !S.settings.boost;
  await saveSetting({ boost: on });
  S.boost = await api.boostGet();
  paintBoost();
  toast(on ? (S.running ? 'Boost on for this game' : 'Boost on. It kicks in when you start a game.') : 'Boost off');
  if (S.view === 'settings') renderSettings();
}

/* =============== app updates =============== */
function updateText(u) {
  switch (u.state) {
    case 'dev': return ['', 'Running from source, updates are off'];
    case 'checking': return ['busy', 'Checking for updates…'];
    case 'latest': return ['ok', `You're on the latest version${u.checkedAt ? ` · checked ${fmtAgo(u.checkedAt).toLowerCase()}` : ''}`];
    case 'available': return ['busy', u.manual ? `Version ${u.next} is out. Mac updates are installed from the download page.` : `Version ${u.next} is available`];
    case 'downloading': return ['busy', `Downloading ${u.next || 'update'}… ${u.percent || 0}%`];
    case 'ready': return ['ready', `Version ${u.next} is ready. Restart Lumen to install it.`];
    case 'error': return ['err', `Couldn't check for updates${u.message ? `: ${u.message}` : ''}`];
    default: return ['', 'Not checked yet'];
  }
}
function paintUpdate() {
  const u = S.update || {};
  $('#verText').textContent = u.version && u.state !== 'dev' ? `v${u.version}` : 'dev';
  $('#verDot').hidden = u.state !== 'ready' && u.state !== 'available';
  $('#verTip').textContent = u.state === 'ready' ? `Restart to update to ${u.next}` : u.state === 'downloading' ? `Downloading ${u.next} · ${u.percent || 0}%` : 'Check for updates';
  $('#verBtn').classList.toggle('busy', u.state === 'checking' || u.state === 'downloading');
  const chip = $('#updateChip');
  chip.hidden = !(u.state === 'ready' || u.state === 'available');
  chip.classList.toggle('soft', u.state === 'available');
  $('#updateChipText').textContent = u.state === 'ready' ? 'Restart to update' : u.manual ? `Get Lumen ${u.next || ''}` : `Update ${u.next || ''} available`;
  chip.title = u.notes || '';
  if (S.view === 'settings' && S.setTab === 'system') {
    const st = $('#updStatus');
    if (st) {
      const [cls, txt] = updateText(u);
      st.innerHTML = `<span class="dotc ${cls}"></span>${esc(txt)}`;
      const btns = $('#updBtns');
      if (btns && btns.dataset.state !== u.state) renderSettings();
    }
  }
}
function updateButtons(u) {
  if (u.state === 'dev') return '';
  if (u.state === 'ready') return '<button class="btn" id="btnUpdInstall">Restart & update</button>';
  if (u.state === 'available') return `<button class="btn" id="btnUpdDownload">${u.manual ? 'Open download page' : 'Download'}</button>`;
  if (u.state === 'checking' || u.state === 'downloading') return '';
  return `<button class="btn ghost" id="btnUpdCheck">${icon('refresh')}Check now</button>`;
}
async function manualUpdateCheck() {
  const u = S.update || {};
  if (u.state === 'dev') return toast('Updates only work in the installed version of Lumen');
  if (u.state === 'ready') return installUpdate();
  if (u.state === 'downloading') return toast(`Downloading Lumen ${u.next}… ${u.percent || 0}%`);
  if (u.state === 'available') { api.downloadUpdate(); return toast(u.manual ? 'Opening the download page' : `Downloading Lumen ${u.next}…`); }
  S.update = { ...u, state: 'checking' };
  paintUpdate();
  toast('Checking for updates…');
  const r = (await api.checkUpdate()) || S.update;
  S.update = r;
  paintUpdate();
  if (r.state === 'latest') toast(`You're on the latest version (${r.version}) ✓`);
  else if (r.state === 'downloading') toast(`Found Lumen ${r.next}. Downloading it now…`);
  else if (r.state === 'available') toast(r.manual ? `Lumen ${r.next} is out. Click the version again to open the download page.` : `Lumen ${r.next} is available. Click the version again to download it.`);
  else if (r.state === 'ready') toast(`Lumen ${r.next} is ready. Click the version to restart.`);
  else if (r.state === 'error') toast(`Couldn't check for updates${r.message ? `: ${r.message}` : ''}`, true);
}

function showWhatsNew(version) {
  const items = (typeof CHANGELOG !== 'undefined' && CHANGELOG[version]) || null;
  if (!items) return;
  const bd = document.createElement('div');
  bd.className = 'modal-backdrop';
  bd.innerHTML = `<div class="modal whatsnew"><div class="eyebrow">Updated</div><h3>What's new in Lumen ${esc(version)}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><div class="m-actions"><button class="btn">Nice</button></div></div>`;
  document.body.appendChild(bd);
  bd.onclick = (e) => { if (e.target === bd || e.target.closest('button')) bd.remove(); };
}

async function installUpdate() {
  toast('Restarting to update…');
  await api.installUpdate();
}

/* =============== stats & clock =============== */
let statsTimer;
function startStats() {
  clearInterval(statsTimer);
  const iv = lowEnd() ? 5000 : S.settings.statsInterval;
  $$('#sys [data-stat]').forEach((x) => { x.hidden = !iv; });
  const tick = async () => {
    if (S.settings.showClock) $('#clock').textContent = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    if (!iv || document.hidden) return;
    const st = await api.getStats();
    $('#sysCpu').textContent = `${st.cpu}%`;
    $('#sysRam').textContent = `${(st.memUsed / 1073741824).toFixed(1)} / ${Math.round(st.memTotal / 1073741824)} GB`;
  };
  tick();
  statsTimer = setInterval(tick, iv || 30000);
}

/* =============== running game =============== */
let runTimer;
function setRunning(appid, since) {
  S.running = appid;
  S.runningSince = since;
  const g = appid && gameByAppid(appid);
  if (g) delete S.launching[g.id];
  const pill = $('#runningPill');
  clearInterval(runTimer);
  if (!appid) pill.hidden = true;
  else {
    pill.hidden = false;
    pill.onclick = () => g && openGame(g.id);
    const upd = () => { $('#runningText').textContent = `${g ? g.name : 'Game'} · ${fmtClock(Date.now() - S.runningSince)}`; };
    upd();
    runTimer = setInterval(upd, lowEnd() ? 15000 : 1000);
  }
  $('#profileStatus').textContent = appid ? `Playing ${g ? g.name : ''}` : S.lib && S.lib.user ? 'Online' : 'No Steam account';
  $('#profileStatus').classList.toggle('on', !!appid);
  repaintPlays();
  // refresh badges on cards
  $$('.card').forEach((c) => {
    const gg = gameById(c.dataset.id);
    const live = $('.b.live', c);
    const should = isRunning(gg);
    if (should && !live) $('.badges', c).insertAdjacentHTML('afterbegin', '<span class="b live">Playing</span>');
    if (!should && live) live.remove();
  });
  // the game you're playing becomes the home feature
  if (g && S.featureId !== g.id) renderHome();
  const f = gameById(S.featureId);
  if (f) { $('#featureMeta').innerHTML = metaHTML(f); $('#featureEyebrow').textContent = isRunning(f) ? 'Playing now' : f.lastPlayed ? 'Continue playing' : 'Featured'; }
  const gp = gameById(S.gameId);
  if (gp && S.view === 'game') $('#gameMeta').innerHTML = metaHTML(gp);
}

/* =============== context menu =============== */
let ctxEl = null;
function closeCtx() { if (ctxEl) { ctxEl.remove(); ctxEl = null; } }
function showCtx(x, y, g) {
  closeCtx();
  const steam = g.source === 'steam', custom = g.source === 'custom';
  const hasArt = !!(S.settings.customArt || {})[g.id];
  const items = [
    isRunning(g) ? ['stop', 'End game', 'stop', 'danger'] : null,
    ['play', S.dlMap[g.appid] && ['queued', 'paused'].includes(S.dlMap[g.appid].state) ? 'Update & play' : 'Play', 'play', 'primary', !g.installed && !custom],
    S.dlMap[g.appid] && ['queued', 'paused'].includes(S.dlMap[g.appid].state) && g.installed ? ['update', 'Update (don\'t play)', 'download'] : null,
    S.dlMap[g.appid] && (S.steamctl || {}).state === 'ready' && isActive(S.dlMap[g.appid]) ? ['dl-pause', 'Pause download', 'pause'] : null,
    S.dlMap[g.appid] ? ['downloads', 'Open Steam downloads', 'download'] : null,
    ['open', 'View game', 'info'],
    ['fav', isFav(g) ? 'Remove from Favourites' : 'Add to Favourites', 'star'],
    ['bg', isBackground(g) ? 'Count as a game again' : 'Background app (don\'t count as playing)', 'eyeoff'],
    '-',
    ['art-google', 'Search Google Images for a cover', 'external'],
    ['paste-capsule', 'Paste cover from clipboard', 'image'],
    ['paste-hero', 'Paste background from clipboard', 'image'],
    ['art-capsule', 'Choose cover file…', 'folder'],
    ['art-hero', 'Choose background file…', 'folder'],
    ['art-logo', 'Choose logo file…', 'folder'],
    hasArt ? ['art-reset', 'Reset artwork', 'refresh'] : null,
    !steam ? ['art-find', 'Find cover online', 'search'] : null,
    !steam ? ['art-search', 'Search for a different cover…', 'search'] : null,
    '-',
    ['folder', 'Browse local files', 'folder'],
    steam ? ['store', 'Store page', 'bag'] : null,
    steam ? ['props', 'Properties in Steam', 'sliders'] : null,
    steam ? ['validate', 'Verify game files', 'wrench'] : null,
    custom ? ['rename', 'Rename…', 'edit'] : null,
    '-',
    ['hide', 'Hide from Lumen', 'eyeoff'],
    custom ? ['remove', 'Remove from Lumen', 'trash', 'danger'] : null,
    steam ? ['uninstall', 'Uninstall…', 'trash', 'danger'] : null,
  ].filter(Boolean);
  const el = document.createElement('div');
  el.className = 'ctx';
  el.innerHTML = `<div class="ctx-title">${esc(g.name)}</div>` + items.map((it) => it === '-' ? '<hr/>' : (it[4] ? '' : `<button data-c="${it[0]}" class="${it[3] || ''}">${icon(it[2])}${it[1]}</button>`)).join('');
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.min(x, innerWidth - r.width - 10)}px`;
  el.style.top = `${Math.min(y, innerHeight - r.height - 10)}px`;
  el.onclick = (e) => { const b = e.target.closest('button'); if (b) { closeCtx(); gameAction(b.dataset.c, g); } };
  ctxEl = el;
}

async function gameAction(act, g) {
  if (!g) return;
  switch (act) {
    case 'play': return play(g);
    case 'stop': return endGame(g);
    case 'update': {
      const r = await api.updateGame(g.id);
      if (!r || !r.ok) return toast((r && r.error) || 'Couldn\'t start the update', true);
      if (r.via !== 'steam') S.updating.add(g.appid);
      if (S.view === 'downloads') renderDownloads();
      return toast(r.via === 'steam' ? `Updating ${g.name}` : `Updating ${g.name}. It'll close by itself when it's done.`);
    }
    case 'open': return openGame(g.id);
    case 'fav': return toggleFav(g);
    case 'bg': {
      const set = new Set((S.settings.backgroundApps || []).map(String));
      const on = !set.has(String(g.appid));
      on ? set.add(String(g.appid)) : set.delete(String(g.appid));
      await saveSetting({ backgroundApps: [...set] });
      S.featureId = null; renderHome();
      return toast(on ? `${g.name} won't show as playing or count towards playtime` : `${g.name} counts as a game again`);
    }
    case 'folder': return api.openFolder(g.id);
    case 'store': return api.openStore(g.id);
    case 'props': return api.openProperties(g.id);
    case 'validate': toast('Steam will check the files'); return api.validate(g.id);
    case 'uninstall': return api.uninstall(g.id);
    case 'downloads': return api.openSteamDownloads();
    case 'dl-pause': { const r = await api.dlAction('pause', g.appid); return toast(r.ok ? `Paused ${g.name}` : r.error, !r.ok); }
    case 'hide':
      await saveSetting({ hidden: [...(S.settings.hidden || []), g.id] });
      toast(`${g.name} hidden. Unhide it in Settings → Library.`);
      if (S.view === 'game' && S.gameId === g.id) back();
      return renderHome();
    case 'rename': {
      const name = await promptModal('Rename game', g.name);
      if (name) { S.lib = await api.renameCustom(g.id, name); S.settings = await api.getSettings(); refreshAll(); }
      return;
    }
    case 'remove':
      S.lib = await api.removeCustom(g.id); S.settings = await api.getSettings();
      if (S.view === 'game' && S.gameId === g.id) back();
      refreshAll(); return toast('Removed from Lumen');
    case 'art-capsule': case 'art-hero': case 'art-logo': {
      const lib = await api.setArt(g.id, act.slice(4));
      if (lib) { S.lib = lib; S.settings = await api.getSettings(); S.featureId = null; refreshAll(); toast('Artwork updated'); }
      return;
    }
    case 'art-find': case 'art-search': {
      let q = null;
      if (act === 'art-search') { q = await promptModal('Search Steam for which game?', g.artMatch || g.name); if (!q) return; }
      toast('Searching for a cover…');
      const r = await api.findArt(g.id, q);
      if (!r) return;
      S.lib = r.library; S.featureId = null; refreshAll();
      return toast(r.match ? `Found art from ${r.match}` : 'No match found. Try a different name, or right-click → Set cover image.', !r.match);
    }
    case 'art-google':
      api.webArt(g.id, 'capsule');
      return toast('Right-click a picture you like → Copy image, then come back and right-click the game → Paste cover.');
    case 'paste-capsule': case 'paste-hero': return pasteArt(g, act.slice(6));
    case 'art-reset':
      S.lib = await api.resetArt(g.id); S.settings = await api.getSettings(); S.featureId = null; refreshAll(); return toast('Artwork reset');
    default:
  }
}

async function pasteArt(g, kind) {
  const r = await api.pasteArt(g.id, kind);
  if (!r || !r.ok) return toast((r && r.error) || 'Nothing to paste', true);
  S.lib = r.library; S.settings = await api.getSettings(); S.featureId = null;
  refreshAll();
  toast(kind === 'hero' ? 'Background updated' : 'Cover updated');
}

async function addGame() {
  const r = await api.addCustom();
  if (!r) return;
  S.lib = r.library;
  S.settings = await api.getSettings();
  refreshAll();
  toast(r.found ? `Added, with art from ${r.found}` : 'Added. No cover found online: right-click it → Search for a different cover.');
  openGame(r.id);
}

/* =============== modal prompt =============== */
function promptModal(title, value = '') {
  return new Promise((resolve) => {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<div class="modal"><h3>${esc(title)}</h3><input value="${esc(value)}" spellcheck="false" maxlength="80"/><div class="m-actions"><button class="btn ghost" data-m="cancel">Cancel</button><button class="btn" data-m="ok">Save</button></div></div>`;
    document.body.appendChild(bd);
    const inp = $('input', bd);
    inp.focus(); inp.select();
    const done = (v) => { bd.remove(); resolve(v); };
    bd.onclick = (e) => { if (e.target === bd || e.target.dataset.m === 'cancel') done(null); if (e.target.dataset.m === 'ok') done(inp.value.trim() || null); };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') done(inp.value.trim() || null); if (e.key === 'Escape') done(null); };
  });
}

/* =============== palette =============== */
const pal = { list: [], sel: 0 };
function openPalette() {
  closeCtx();
  $('#palette').hidden = false;
  const inp = $('#paletteInput');
  inp.value = '';
  renderPalette('');
  inp.focus();
}
const closePalette = () => { $('#palette').hidden = true; };
function score(name, q) {
  const n = name.toLowerCase();
  if (!q) return 1;
  if (n.startsWith(q)) return 100 - n.length / 100;
  const words = n.split(/[\s:\-–'’]+/);
  if (words.some((w) => w.startsWith(q))) return 80;
  if (n.includes(q)) return 60;
  if (words.map((w) => w[0]).join('').startsWith(q)) return 50;
  let i = 0;
  for (const ch of n) if (ch === q[i]) i++;
  return i === q.length ? 20 : 0;
}
function renderPalette(q) {
  q = q.trim().toLowerCase();
  pal.list = visibleGames()
    .map((g) => ({ g, s: score(g.name, q) + (q ? 0 : g.lastPlayed / 1e13) }))
    .filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 30).map((x) => x.g);
  pal.sel = 0;
  const list = $('#paletteList');
  list.innerHTML = '';
  pal.list.forEach((g, i) => {
    const d = document.createElement('div');
    d.className = `p-item ${i === 0 ? 'sel' : ''}`;
    d.dataset.i = i;
    const idx = q ? g.name.toLowerCase().indexOf(q) : -1;
    const nm = idx >= 0 ? `${esc(g.name.slice(0, idx))}<mark>${esc(g.name.slice(idx, idx + q.length))}</mark>${esc(g.name.slice(idx + q.length))}` : esc(g.name);
    d.appendChild(thumb(g));
    d.insertAdjacentHTML('beforeend', `<div class="grow"><b>${nm}</b><small>${sourceLabel(g)} · ${g.playtimeMin ? fmtDur(g.playtimeMin) + ' · ' : ''}${isRunning(g) ? 'Playing now' : fmtAgo(g.lastPlayed)}</small></div><span class="p-hint">Enter ↵</span>`);
    list.appendChild(d);
  });
  if (!pal.list.length) list.innerHTML = '<div class="empty-note">No games found</div>';
}
function palMove(d) {
  if (!pal.list.length) return;
  pal.sel = (pal.sel + d + pal.list.length) % pal.list.length;
  $$('.p-item').forEach((x) => x.classList.toggle('sel', Number(x.dataset.i) === pal.sel));
  const el = $(`.p-item[data-i="${pal.sel}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
}
function palPick(launch) {
  const g = pal.list[pal.sel];
  if (!g) return;
  closePalette();
  if (launch) play(g); else openGame(g.id);
}

/* =============== navigation =============== */
const scrollerOf = (v) => $(`#view-${v} .scroller`);
function setView(v, { push = true, backward = false } = {}) {
  closeCtx();
  if (v === S.view && v !== 'game') { const sc = scrollerOf(v); if (sc) smoothTo(sc, 0); return; }
  if (push && S.view !== v) S.hist.push({ view: S.view, gameId: S.gameId });
  if (S.hist.length > 30) S.hist.shift();
  const prev = $(`#view-${S.view}`);
  S.view = v;
  const next = $(`#view-${v}`);
  $$('.view').forEach((x) => x.classList.remove('back-in'));
  if (backward) next.classList.add('back-in');
  if (prev) prev.classList.remove('active');
  void next.offsetWidth;
  next.classList.remove('back-in');
  next.classList.add('active');
  $$('#rail button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#navBack').disabled = !S.hist.length;
  onScroll(scrollerOf(v));
  if (v === 'home') { const f = gameById(S.featureId); if (f) setAmbient(f); }
  if (v === 'game') renderGame();
  if (v === 'friends') { renderFriends(); api.social.refresh().then((x) => { S.social = x; if (S.view === 'friends') renderFriends(); }); }
  if (v === 'activity') renderActivity();
  if (v === 'captures') renderCaptures();
  if (v === 'downloads') {
    $('#dlList').dataset.key = '';
    renderDownloads();
    Promise.all([api.steamctlStatus(), api.diskSpace()]).then(([st, disks]) => {
      const changed = (S.steamctl || {}).state !== st.state;
      S.steamctl = st; S.disks = disks; renderDisks();
      if (changed) { $('#dlList').dataset.key = ''; renderDownloads(); }
    });
  }
  if (v === 'settings') renderSettings();
}
function back() {
  const h = S.hist.pop();
  if (!h) { if (S.view !== 'home') setView('home', { push: false, backward: true }); return; }
  if (h.view === 'game' && h.gameId) S.gameId = h.gameId;
  if (h.view === S.view && h.view === 'game') { renderGame(); $('#gameScroll').scrollTop = 0; $('#navBack').disabled = !S.hist.length; return; }
  setView(h.view, { push: false, backward: true });
}

function refreshAll() {
  renderHome();
  if (S.view === 'game') renderGame();
  if (S.view === 'activity') renderActivity();
  if (S.view === 'captures') renderCaptures();
  const u = S.lib && S.lib.user;
  $('#profileName').textContent = u ? u.name : 'Offline';
  const av = $('#avatar');
  av.textContent = u ? u.name.slice(0, 1).toUpperCase() : '?';
  if (u && u.avatar) { const im = new Image(); im.src = u.avatar; im.onerror = () => im.remove(); av.appendChild(im); }
  if (!S.running) $('#profileStatus').textContent = u ? 'Online' : 'No Steam account';
}

/* =============== scrolling: smooth wheel, parallax, titlebar =============== */
const smoothState = new WeakMap();
function smoothOn() { return !noAnim() && S.settings.smoothScroll !== false; }
function smoothTo(el, y) {
  const st = smoothState.get(el);
  if (!st || !smoothOn()) { el.scrollTop = y; return; }
  st.target = clamp(y, 0, el.scrollHeight - el.clientHeight);
  if (!st.raf) { st.pos = el.scrollTop; st.raf = requestAnimationFrame(st.step); }
}
function smoothify(el) {
  const st = { target: 0, pos: 0, raf: null };
  st.step = () => {
    const d = st.target - st.pos;
    if (Math.abs(d) < 0.6) { el.scrollTop = st.target; st.raf = null; return; }
    st.pos += d * 0.16;
    el.scrollTop = st.pos;
    st.raf = requestAnimationFrame(st.step);
  };
  smoothState.set(el, st);
  el.addEventListener('wheel', (e) => {
    if (!smoothOn() || e.ctrlKey || e.shiftKey) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
    // Touchpads send lots of tiny deltas: leave those native
    if (Math.abs(dy) < 50 && !st.raf) return;
    e.preventDefault();
    if (!st.raf) { st.pos = el.scrollTop; st.target = el.scrollTop; }
    st.target = clamp(st.target + dy * 1.1, 0, el.scrollHeight - el.clientHeight);
    if (!st.raf) st.raf = requestAnimationFrame(st.step);
  }, { passive: false });
  // user grabbed the scrollbar or used keys: stop fighting them
  el.addEventListener('mousedown', () => { if (st.raf) { cancelAnimationFrame(st.raf); st.raf = null; } });
  let ticking = false;
  el.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; onScroll(el); });
  }, { passive: true });
}
function onScroll(el) {
  if (!el) return;
  const y = el.scrollTop;
  let heroH = 0;
  if (el.id === 'homeScroll' || el.id === 'gameScroll') {
    const isHome = el.id === 'homeScroll';
    const bg = isHome ? $('#featureBg') : $('#gameBg');
    const content = isHome ? $('#featureContent') : $('#gameHead');
    heroH = (isHome ? $('#feature') : $('.g-hero')).offsetHeight;
    if (!noAnim() && y < heroH + 50) {
      bg.style.transform = `translate3d(0, ${y * 0.42}px, 0)`;
      content.style.transform = `translate3d(0, ${y * 0.18}px, 0)`;
      content.style.opacity = String(clamp(1 - y / (heroH * 0.75), 0, 1));
    } else if (noAnim()) { bg.style.transform = ''; content.style.transform = ''; content.style.opacity = ''; }
  }
  $('#titlebar').classList.toggle('solid', heroH ? y > heroH - 120 : y > 10);
}

/* =============== focus navigation (keyboard + controller) =============== */
const FOCUSABLE = '.card, .wide, .add-tile, .btn-play, .btn-icon, .btn-ghost, .row[data-open], .dl-item, .cap-tile';
function focusables() {
  const view = $(`#view-${S.view}`);
  return $$(FOCUSABLE, view).filter((el) => {
    if (el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}
function moveFocus(dir) {
  const list = focusables();
  if (!list.length) return;
  const cur = document.activeElement && list.includes(document.activeElement) ? document.activeElement : null;
  if (!cur) { focusEl(list[0]); return; }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best = null, bestScore = Infinity;
  for (const el of list) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    let primary, secondary;
    if (dir === 'right') { if (b.left < a.right - 4 && dx <= 4) continue; primary = dx; secondary = Math.abs(dy); }
    else if (dir === 'left') { if (b.right > a.left + 4 && dx >= -4) continue; primary = -dx; secondary = Math.abs(dy); }
    else if (dir === 'down') { if (b.top < a.bottom - 4) continue; primary = dy; secondary = Math.abs(dx); }
    else { if (b.bottom > a.top + 4) continue; primary = -dy; secondary = Math.abs(dx); }
    if (primary <= 0) continue;
    const sc = primary + secondary * (dir === 'left' || dir === 'right' ? 3 : 0.6);
    if (sc < bestScore) { bestScore = sc; best = el; }
  }
  if (best) focusEl(best);
}
function focusEl(el) {
  el.focus({ preventScroll: true });
  const sc = el.closest('.scroller');
  if (!sc) return;
  const r = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
  const top = r.top - sr.top + sc.scrollTop;
  if (el.closest('.feature, .g-hero')) smoothTo(sc, 0);
  else if (r.top < sr.top + 80 || r.bottom > sr.bottom - 90) smoothTo(sc, top - sr.height / 2 + r.height / 2);
}
function activateFocused(playIt) {
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  const id = el.dataset && el.dataset.id;
  if (id && (el.classList.contains('card') || el.classList.contains('wide'))) {
    if (playIt) play(gameById(id)); else openGame(id);
    return true;
  }
  if (el.dataset && el.dataset.open) { openGame(el.dataset.open); return true; }
  if (el.tagName === 'BUTTON' || el.classList.contains('dl-item') || el.classList.contains('cap-tile')) { el.click(); return true; }
  return false;
}

/* =============== input binding =============== */
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA'); };

function bindInput() {
  $('#winMin').onclick = () => api.minimize();
  $('#winMax').onclick = () => api.maximize();
  $('#winClose').onclick = () => api.close();
  $('#navBack').onclick = back;
  $('#searchBtn').onclick = openPalette;
  $('#rail').onclick = (e) => { const b = e.target.closest('button[data-view]'); if (b) setView(b.dataset.view); };
  $('#dlbar').onclick = (e) => {
    if (e.target.closest('#dlbarPlay')) { const f = S.doneFlash; if (f) play(gameById(f.id)); S.doneFlash = null; paintDlBar(); return; }
    setView('downloads');
  };
  $('#openSteamDl').onclick = () => api.openSteamDownloads();
  const dlClick = async (e) => {
    const c = e.target.closest('[data-ctl]');
    if (c) {
      if (c.dataset.ctl === 'enable') {
        const r = await api.steamctlEnable(true);
        if (!r.ok) return toast(r.error, true);
        S.steamctl = r.status;
        renderDownloads();
        return toast(r.status.state === 'ready' ? 'Download controls are on' : 'Almost done: restart Steam once');
      }
      if (c.dataset.ctl === 'restart') {
        c.disabled = true; c.textContent = 'Restarting Steam…';
        await api.restartSteam();
        for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 2000)); S.steamctl = await api.steamctlStatus(); if (S.steamctl.state === 'ready') break; }
        $('#dlList').dataset.key = ''; renderDownloads();
        return toast(S.steamctl.state === 'ready' ? 'Download controls are on ✓' : 'Steam is starting. Controls will appear when it\'s ready.');
      }
    }
    const a = e.target.closest('[data-dl]');
    if (a) {
      const act = a.dataset.dl;
      const appid = a.dataset.appidBtn;
      const d = S.dlMap[appid];
      if (act === 'remove' && !(await confirmModal(`Stop ${d ? d.name : 'this download'}?`, d && d.newInstall ? 'It\'ll be removed from Steam\'s download queue. Already-downloaded data is kept, so you can carry on later.' : 'The update is removed from the queue. Steam will ask for it again before you can play.', 'Stop', true))) return;
      a.disabled = true;
      const r = await api.dlAction(act, appid);
      a.disabled = false;
      if (!r.ok) return toast(r.error, true);
      const verb = { pause: 'Paused', resume: 'Starting', queue: 'Added to the queue:', top: 'Moved to the top:', remove: 'Stopped', pauseAll: 'Paused all downloads', resumeAll: 'Resumed all downloads' }[act];
      return toast(d ? `${verb} ${d.name}` : verb);
    }
  };
  $('#view-downloads').addEventListener('click', dlClick);
  $('#dlPauseAll').onclick = async () => {
    const paused = $('#dlPauseAll').dataset.paused === '1';
    const r = await api.dlAction(paused ? 'resumeAll' : 'pauseAll');
    if (!r.ok) return toast(r.error, true);
    $('#dlPauseAll').dataset.paused = paused ? '0' : '1';
    $('#dlPauseAll').lastChild.textContent = paused ? 'Pause all' : 'Resume all';
    toast(paused ? 'Resumed all downloads' : 'Paused all downloads');
  };
  $('#dlList').addEventListener('click', async (e) => {
    if (e.target.closest('[data-dlsteam]')) return api.openSteamDownloads();
    const u = e.target.closest('[data-dlupdate]');
    if (u) {
      const g = gameById(u.dataset.dlupdate);
      const r = await api.updateGame(g.id);
      if (!r || !r.ok) return toast((r && r.error) || 'Couldn\'t start the update', true);
      if (r.via !== 'steam') S.updating.add(g.appid);
      renderDownloads();
      toast(r.via === 'steam' ? `Updating ${g.name}` : `Updating ${g.name}. It'll close by itself when it's done.`);
    }
  });
  $('#boostChip').onclick = toggleBoost;
  $('#verBtn').onclick = (e) => { e.stopPropagation(); manualUpdateCheck(); };
  $('#updateChip').onclick = () => { if (S.update.state === 'ready') installUpdate(); else if (S.update.state === 'available') { api.downloadUpdate(); toast(S.update.manual ? 'Opening the download page' : 'Downloading update…'); } };

  // feature + game page buttons
  $('#featurePlay').onclick = () => play(gameById(S.featureId));
  $('#featureOpen').onclick = () => openGame(S.featureId);
  $('#featureFav').onclick = () => toggleFav(gameById(S.featureId));
  $('#gamePlay').onclick = () => play(gameById(S.gameId));
  $('#gameStop').onclick = () => endGame(gameById(S.gameId));
  $('#featureStop').onclick = () => endGame(gameById(S.featureId));
  $('#pillStop').onclick = (e) => { e.stopPropagation(); endGame(gameByAppid(S.running)); };
  $('#gameFav').onclick = () => toggleFav(gameById(S.gameId));
  $('#gameMore').onclick = (e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); showCtx(r.left, r.bottom + 8, gameById(S.gameId)); };
  $('#gameBody').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gact]');
    if (b) gameAction(b.dataset.gact, gameById(S.gameId));
  });

  // generic delegated clicks
  document.addEventListener('click', (e) => {
    if (ctxEl && !e.target.closest('.ctx')) closeCtx();
    const qp = e.target.closest('[data-play]');
    if (qp) { e.stopPropagation(); play(gameById(qp.dataset.play)); return; }
    const go = e.target.closest('[data-goto]');
    if (go) { setView(go.dataset.goto); return; }
    if (e.target.closest('[data-act="add-game"]')) { addGame(); return; }
    const op = e.target.closest('[data-open]');
    if (op) { openGame(op.dataset.open); return; }
    const c = e.target.closest('.card, .wide');
    if (c && c.dataset.id) openGame(c.dataset.id);
  });
  document.addEventListener('dblclick', (e) => {
    const c = e.target.closest('.card, .wide');
    if (c && c.dataset.id && !e.target.closest('[data-play]')) play(gameById(c.dataset.id));
  });
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea')) return;
    const c = e.target.closest('.card, .wide, .row[data-open]');
    e.preventDefault();
    if (c) showCtx(e.clientX, e.clientY, gameById(c.dataset.id || c.dataset.open));
    else closeCtx();
  });
  document.addEventListener('mouseup', (e) => { if (e.button === 3) back(); });

  let qT;
  $('#libSearch').oninput = (e) => { clearTimeout(qT); qT = setTimeout(() => { S.libQuery = e.target.value; renderLibGrid(); }, 90); };
  $('#libSort').onchange = (e) => { S.libSort = e.target.value; renderLibGrid(); };
  $('#capFilter').onchange = () => renderCaptures();

  $('#paletteInput').oninput = (e) => renderPalette(e.target.value);
  $('#palette').addEventListener('click', (e) => {
    if (e.target.id === 'palette') return closePalette();
    const it = e.target.closest('.p-item');
    if (it) { pal.sel = Number(it.dataset.i); palPick(e.shiftKey); }
  });
  $('#lightbox').onclick = (e) => { if (!e.target.closest('.light-bar')) $('#lightbox').hidden = true; };
  $('#lightShow').onclick = () => lightCap && api.showCapture(lightCap.path);

  $$('.scroller').forEach(smoothify);
  window.addEventListener('resize', () => { $$('.chips, .tabs').forEach((c) => moveInd(c, true)); });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && !typing()) {
      const el = document.activeElement;
      const id = (el && el.dataset && el.dataset.id) || (S.view === 'game' ? S.gameId : null);
      if (id) { e.preventDefault(); return pasteArt(gameById(id), e.shiftKey ? 'hero' : 'capsule'); }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return $('#palette').hidden ? openPalette() : closePalette(); }
    if ($('.modal-backdrop')) return;
    if (!$('#palette').hidden) {
      if (e.key === 'Escape') closePalette();
      else if (e.key === 'ArrowDown') { e.preventDefault(); palMove(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); palMove(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); palPick(e.shiftKey); }
      return;
    }
    if (e.key === 'Escape') {
      if (ctxEl) return closeCtx();
      if (!$('#lightbox').hidden) { $('#lightbox').hidden = true; return; }
      if (typing()) return document.activeElement.blur();
      if (S.view !== 'home') return back();
      return;
    }
    if (typing()) return;
    if ((e.altKey && e.key === 'ArrowLeft') || e.key === 'Backspace') { e.preventDefault(); return back(); }
    if (e.key === '/') { e.preventDefault(); return openPalette(); }
    if (e.key === '?') return showShortcuts();
    if (/^[1-6]$/.test(e.key) && !e.ctrlKey && !e.altKey) return setView(['home', 'friends', 'activity', 'captures', 'downloads', 'settings'][Number(e.key) - 1]);
    const dirs = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (dirs[e.key] && !e.altKey) { e.preventDefault(); return moveFocus(dirs[e.key]); }
    if (e.key === 'Enter') { if (activateFocused(e.shiftKey)) e.preventDefault(); return; }
    if (e.key.toLowerCase() === 'p') {
      const el = document.activeElement;
      const id = el && el.dataset && el.dataset.id;
      if (id) return play(gameById(id));
      if (S.view === 'game') return play(gameById(S.gameId));
      if (S.view === 'home') return play(gameById(S.featureId));
    }
    if (e.key.toLowerCase() === 'f') {
      const el = document.activeElement;
      const id = (el && el.dataset && el.dataset.id) || (S.view === 'game' ? S.gameId : null);
      if (id) toggleFav(gameById(id));
    }
  });

  // Controller: D-pad/stick move, A select, X play, Y favourite, B back, LB/RB switch tabs, Start search
  let padRaf = null, lastMove = 0, held = 0, prevBtns = [];
  const views = ['home', 'friends', 'activity', 'captures', 'downloads', 'settings'];
  const pollPad = () => {
    const pad = [...(navigator.getGamepads ? navigator.getGamepads() : [])].find(Boolean);
    if (!pad) { padRaf = null; return; }
    if (!document.hasFocus()) { padRaf = requestAnimationFrame(pollPad); return; }
    const now = performance.now();
    const p = pad.buttons.map((b) => b.pressed);
    const edge = (i) => p[i] && !prevBtns[i];
    const ax = pad.axes[0] || 0, ay = pad.axes[1] || 0;
    const dir = p[15] || ax > 0.55 ? 'right' : p[14] || ax < -0.55 ? 'left' : p[13] || ay > 0.55 ? 'down' : p[12] || ay < -0.55 ? 'up' : null;
    const palOpen = !$('#palette').hidden;
    if (dir) {
      const wait = held ? 110 : 0;
      if (now - lastMove > (held > 1 ? 90 : held ? 320 : wait)) {
        if (palOpen) palMove(dir === 'down' || dir === 'right' ? 1 : -1); else moveFocus(dir);
        lastMove = now; held++;
      }
    } else held = 0;
    if (edge(0)) { if (palOpen) palPick(false); else if (ctxEl) closeCtx(); else activateFocused(false); }
    if (edge(1)) { if (palOpen) closePalette(); else if (ctxEl) closeCtx(); else if (!$('#lightbox').hidden) $('#lightbox').hidden = true; else back(); }
    if (edge(2)) { const el = document.activeElement; const id = el && el.dataset && el.dataset.id; play(gameById(id || (S.view === 'game' ? S.gameId : S.featureId))); }
    if (edge(3)) { const el = document.activeElement; const id = (el && el.dataset && el.dataset.id) || (S.view === 'game' ? S.gameId : null); if (id) toggleFav(gameById(id)); }
    if (edge(4) || edge(5)) {
      const i = Math.max(0, views.indexOf(S.view === 'game' ? 'home' : S.view));
      setView(views[(i + (edge(5) ? 1 : views.length - 1)) % views.length]);
    }
    if (edge(9)) palOpen ? closePalette() : openPalette();
    prevBtns = p;
    padRaf = requestAnimationFrame(pollPad);
  };
  window.addEventListener('gamepadconnected', () => {
    if (!padRaf) padRaf = requestAnimationFrame(pollPad);
    toast('Controller connected: A select · X play · B back');
    if (!focusables().includes(document.activeElement)) { const l = focusables(); if (l[0]) focusEl(l[0]); }
  });
}

function showShortcuts() {
  const rows = [['Ctrl K or /', 'Search games'], ['Arrow keys', 'Move between games'], ['Enter', 'Open game'], ['Shift Enter or P', 'Play'], ['F', 'Favourite'], ['Ctrl V', 'Paste a cover on a game'], ['Ctrl Shift V', 'Paste a background'], ['Esc / Backspace', 'Back'], ['1 – 6', 'Home, Friends, Activity, Captures, Downloads, Settings'], ['?', 'This list']];
  const bd = document.createElement('div');
  bd.className = 'modal-backdrop';
  bd.innerHTML = `<div class="modal" style="width:min(480px,90vw)"><h3>Keyboard shortcuts</h3><div class="keys">${rows.map(([k, d]) => `<div><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join('')}</div><p class="muted" style="margin-top:14px;font-size:12px">Controller: stick moves · A select · X play · Y favourite · B back · LB/RB switch pages · Start search</p><div class="m-actions"><button class="btn">Got it</button></div></div>`;
  document.body.appendChild(bd);
  const close = () => { bd.remove(); document.removeEventListener('keydown', k, true); };
  const k = (e) => { if (e.key === 'Escape' || e.key === 'Enter' || e.key === '?') { e.stopPropagation(); e.preventDefault(); close(); } };
  document.addEventListener('keydown', k, true);
  bd.onclick = (e) => { if (e.target === bd || e.target.closest('button')) close(); };
}

// Pause looping animations while Lumen isn't in focus (saves GPU while you play)
window.addEventListener('blur', () => document.body.classList.add('idle'));
window.addEventListener('focus', () => document.body.classList.remove('idle'));

/* =============== boot =============== */
(async function boot() {
  const t0 = performance.now();
  hydrateIcons();
  S.settings = await api.getSettings();
  S.info = await api.info();
  document.body.classList.add(`os-${S.info.platform}`);
  if (S.info.platform === 'darwin') $$('kbd').forEach((k) => { k.textContent = k.textContent.replace(/^Ctrl K$/, '⌘K'); });
  applySettings();
  bindInput();
  bindSettings();
  bindFriends();
  $('#splashStatus').textContent = 'Reading your Steam library…';
  S.lib = await api.getLibrary();
  setDownloads(await api.getDownloads());
  $('#splashStatus').textContent = `Found ${S.lib.games.length} games`;
  refreshAll();
  const act = await api.getActivity();
  S.activity = act;
  if (act.running) setRunning(act.running, act.runningSince || Date.now());

  api.onLibrary((lib) => { S.lib = lib; S.captures = null; refreshAll(); });
  api.onRunning(({ appid, since }) => { setRunning(appid, since); const g = gameByAppid(appid); toast(`${g ? g.name : 'Game'} is running`); });
  api.onStopped(({ duration }) => {
    setRunning(null, null);
    S.activity = null;
    if (duration >= 60000) toast(`Session saved · ${fmtDur(duration / 60000)}`);
    if (S.view === 'activity') renderActivity();
  });
  api.onDownloads(setDownloads);
  api.onDownloadDone((d) => {
    S.doneFlash = { ...d, until: Date.now() + 9000 };
    paintDlBar();
    toast(`${d.name} is ready to play`);
    setTimeout(paintDlBar, 9100);
  });
  api.onBack(back);
  S.boost = await api.boostGet(); paintBoost();
  api.onBoost((v) => {
    const was = S.boost && S.boost.active;
    S.boost = v; paintBoost();
    if (v.active && !was) toast(`Boosting ${v.active.name}`);
  });
  S.fps = await api.fpsStatus();
  api.onFps((f) => { S.fps = { ...S.fps, ...f }; if (S.view === 'settings' && S.setTab === 'performance') renderSettings(); });
  (await api.updatingList()).forEach((a) => S.updating.add(a));
  api.onUpdated((u) => {
    const g = gameById(u.id);
    if (g) S.updating.delete(g.appid);
    toast(u.ok ? `${u.name} is up to date ✓` : `${u.name} updated, but Lumen couldn't close it`);
    if (S.view === 'downloads') { $('#dlList').dataset.key = ''; renderDownloads(); }
  });
  S.social = await api.social.get();
  paintFriendsBadge();
  api.social.onChange((v) => {
    S.social = v;
    paintFriendsBadge();
    // don't re-render while typing in the friends tab
    if (S.view === 'friends' && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#friendsPage input'))) renderFriends();
  });
  api.social.onNudge((n) => {
    toast(n.text);
    const row = $(`.friend[data-fid="${n.from.id}"]`);
    if (row) { row.classList.remove('bump'); void row.offsetWidth; row.classList.add('bump'); }
  });
  api.social.onEvent((ev) => { if (ev.type === 'playing' && S.view !== 'friends') toast(`${ev.friend.name} started playing ${ev.friend.game.name}`); });
  api.onNavView((v) => setView(v));
  S.update = await api.updateStatus();
  paintUpdate();
  api.onUpdate((u) => {
    const was = S.update.state;
    S.update = u;
    paintUpdate();
    if (u.state === 'ready' && was !== 'ready') toast(`Lumen ${u.next} is ready. Click "Update ready" up top to restart.`);
  });
  api.onToast((m) => toast(m, true));

  // Hold the splash until the feature art has had a moment to load, so the first frame looks right
  const minShow = noAnim() ? 0 : 1100;
  const waitArt = new Promise((res) => {
    const imgs = $$('#featureBg .bg-img');
    const check = setInterval(() => { if (imgs.some((i) => i.classList.contains('on'))) { clearInterval(check); res(); } }, 60);
    setTimeout(() => { clearInterval(check); res(); }, 2200);
  });
  await Promise.all([waitArt, new Promise((r) => setTimeout(r, Math.max(0, minShow - (performance.now() - t0))))]);
  $('#splash').classList.add('out');
  try {
    const v = S.update && S.update.version;
    const seen = localStorage.getItem('lumen.seenVersion');
    if (v && S.update.state !== 'dev') {
      if (seen && seen !== v) setTimeout(() => showWhatsNew(v), 900);
      localStorage.setItem('lumen.seenVersion', v);
    }
  } catch { /* storage unavailable */ }
  setTimeout(() => $('#splash').remove(), 700);
})();
