// Minimal, forgiving parser for Valve's KeyValues text format (.vdf / .acf)
'use strict';

function parseVDF(text) {
  let i = 0;
  const n = text.length;

  function skip() {
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '﻿') { i++; continue; }
      if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; continue; }
      break;
    }
  }

  function readString() {
    if (text[i] === '"') {
      i++;
      let s = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else {
          s += text[i++];
        }
      }
      i++; // closing quote
      return s;
    }
    let s = '';
    while (i < n && !/[\s{}"]/.test(text[i])) s += text[i++];
    return s;
  }

  function readObject() {
    const obj = {};
    for (;;) {
      skip();
      if (i >= n) return obj;
      if (text[i] === '}') { i++; return obj; }
      const key = readString();
      if (key === '' && text[i] !== '"') { i++; continue; } // junk guard
      skip();
      if (text[i] === '{') { i++; obj[key] = readObject(); }
      else obj[key] = readString();
      skip();
      if (text[i] === '[') { while (i < n && text[i] !== ']') i++; i++; } // [$WIN32] conditionals
    }
  }

  return readObject();
}

// Case-insensitive nested lookup: get(obj, 'Software', 'Valve', 'Steam')
function get(obj, ...keys) {
  let cur = obj;
  for (const k of keys) {
    if (!cur || typeof cur !== 'object') return undefined;
    const lk = String(k).toLowerCase();
    const found = Object.keys(cur).find((x) => x.toLowerCase() === lk);
    cur = found === undefined ? undefined : cur[found];
  }
  return cur;
}

module.exports = { parseVDF, get };
