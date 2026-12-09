'use strict';
const $ = (s) => document.querySelector(s);
let cfg = { detail: true };
window.overlay.onConfig((c) => {
  cfg = c;
  document.body.className = [c.corner.includes('right') ? 'right' : 'left', c.corner.includes('bottom') ? 'bottom' : 'top', c.size === 's' ? 'small' : '', c.backdrop ? 'backdrop' : ''].join(' ');
  $('#hint').hidden = !c.hint;
  $('#hint').textContent = c.hint || '';
  $('.main').style.display = c.hint ? 'none' : '';
});
window.overlay.onSample((d) => {
  const f = $('#fps');
  f.textContent = d.fps == null ? '--' : d.fps;
  f.className = d.fps == null ? '' : d.fps < 30 ? 'bad' : d.fps < 50 ? 'warn' : '';
  const parts = [];
  if (cfg.detail && d.low1 != null) parts.push(`<span>1% ${d.low1}</span>`);
  if (cfg.detail && d.gpu) parts.push(`<span>GPU ${d.gpu.usage}%${d.gpu.temp != null ? ` ${d.gpu.temp}°` : ''}</span>`);
  $('#sub').innerHTML = parts.join('');
  $('#sub').hidden = !parts.length;
});
