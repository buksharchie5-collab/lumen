'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const dir = () => app.getPath('userData');
const file = (name) => path.join(dir(), name);

const DEFAULTS = {
  // performance
  lowEnd: false,
  noBlur: false,
  noAnimations: false,
  noAmbient: false,
  lowResArt: false,
  smoothScroll: true,
  frameRate: 'vsync',
  playReminder: 0,
  // game boost
  boost: false,
  boostPower: true,
  boostPriority: true,
  boostDownloads: true,
  // fps counter
  fpsCounter: false,
  fpsCorner: 'top-left',
  fpsSize: 'm',
  fpsDetail: true,
  fpsBackdrop: false,
  fpsHotkey: 'Control+Shift+F',
  disableGpu: false,
  statsInterval: 2000,
  // appearance
  accent: 'mono',
  glass: 'normal',
  cardSize: 'm',
  showClock: true,
  // library
  steamPath: '',
  includeEpic: true,
  hideUninstalled: true,
  onlineArt: true,
  sgdbKey: '',
  steamApiKey: '',
  favorites: [],
  hidden: [],
  customGames: [],
  customArt: {},
  // things that run all the time and shouldn't count as playing
  backgroundApps: ['431960', '993090'], // Wallpaper Engine, Lossless Scaling
  // system
  launchOnStartup: false,
  startMinimized: false,
  closeToTray: true,
  minimizeOnLaunch: true,
  notifyDownloads: true,
  autoUpdate: true,
  // friends
  sharePlaying: true,
  appearOffline: false,
  notifyFriends: true,
  notifyNudges: true,
  friendsServer: '',
  hotkey: 'Control+Shift+L',
};

function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return fallback; }
}

function writeJSON(name, data) {
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = file(name) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file(name));
  } catch (e) { console.error('save failed', name, e); }
}

const loadSettings = () => ({ ...DEFAULTS, ...readJSON('settings.json', {}) });
const saveSettings = (s) => writeJSON('settings.json', s);

module.exports = { DEFAULTS, loadSettings, saveSettings, readJSON, writeJSON, dir, file };
