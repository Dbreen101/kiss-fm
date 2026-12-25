// The boombox.
//
// The dial is a map of the recordings we have: the years 1980 to 1989 run
// along it and every show is a mark, Internet Archive tapes on the top row
// and Mixcloud shows on the bottom row. Point at a mark to see what it is;
// choose it and the needle goes there and the show plays from the start.
// The two station buttons choose whose shows the dial is showing, and the
// same shows are listed underneath the set.

import { createStatic } from './static.js?v=1222j';

const $ = (id) => document.getElementById(id);
const HOME = 987;            // 98.7, in tenths of a MHz
const ON_THE_SET = [987, 1075];   // Kiss FM and WBLS; other stations in sets.json are left off
const FIRST = 1980, LAST = 1989;
const HISS = 0.12;           // how loud the hiss between shows is, against the music
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const data = await (await fetch('sets.json', { cache: 'no-cache' })).json();

// ---------- tapes -> shows (a show can be several sides of one tape) ----------

const stations = new Map();   // frequency -> { name, shows }
const byId = new Map();
for (const t of data.sets) {
  if (t.source !== 'archive' && t.source !== 'mixcloud') continue;
  if (t.year < FIRST || t.year > LAST) continue;
  if (!ON_THE_SET.includes(Math.round(t.frequency * 10))) continue;
  const key = t.source + t.embedId;
  let show = byId.get(key);
  if (!show) {
    show = {
      key, id: t.embedId, source: t.source, f: Math.round(t.frequency * 10), station: t.station,
      dj: t.dj, title: t.title.replace(/ \(\d+ of \d+\)$/, ''), url: t.url,
      year: t.year, month: t.month, day: t.day, airtime: t.airtime, parts: [], length: 0, x: 0,
    };
    byId.set(key, show);
    if (!stations.has(show.f)) stations.set(show.f, { name: t.station.replace(/^W[A-Z]{3}(-FM)?\s+(?=\S)/, ''), shows: [] });
    stations.get(show.f).shows.push(show);
  }
  const n = Number((t.title.match(/ \((\d+) of \d+\)$/) || [0, 1])[1]);
  show.parts.push({ n, file: t.file, length: t.length || 1800 });
}
for (const show of byId.values()) {
  show.parts.sort((a, b) => a.n - b.n);
  show.length = show.parts.reduce((sum, p) => sum + p.length, 0);
}

// Where each show sits along the dial, from 0 to 1. A year with more shows
// gets somewhat more room, so the marks don't pile up; within a year each row's
// shows are spread evenly in date order.
for (const station of stations.values()) {
  const order = (s) => s.year * 10000 + (s.month || 13) * 100 + (s.day || 32);
  station.shows.sort((a, b) => order(a) - order(b) || (a.source < b.source ? -1 : 1));
  const room = [];
  let total = 0;
  for (let y = FIRST; y <= LAST; y++) total += room[y] = 12 + 0.5 * station.shows.filter((s) => s.year === y).length;
  station.edges = [];
  let from = 0;
  for (let y = FIRST; y <= LAST; y++) {
    const to = from + room[y] / total;
    station.edges.push({ year: y, from, to });
    for (const source of ['archive', 'mixcloud']) {
      const row = station.shows.filter((s) => s.year === y && s.source === source);
      row.forEach((s, i) => { s.x = from + ((i + 0.5) / row.length) * (to - from); });
    }
    from = to;
  }
}

function longDate(s) {
  if (!s.month) return String(s.year);
  if (!s.day) return `${MONTHS[s.month - 1]} ${s.year}`;
  return `${DAYS[new Date(Date.UTC(s.year, s.month - 1, s.day)).getUTCDay()]} ${s.day} ${MONTHS[s.month - 1]} ${s.year}`;
}
const who = (s) => s.dj || s.title;
const runs = (s) => (s.length >= 3600 ? `${Math.floor(s.length / 3600)}h ${String(Math.round((s.length % 3600) / 60)).padStart(2, '0')}m` : `${Math.max(1, Math.round(s.length / 60))} min`);
const when = (s) => longDate(s) + (s.source === 'mixcloud' ? ' · Mixcloud' : '');

// The show the set opens on: an Archive tape that suits the hour, the day of
// the week and the time of year, and a different one each day.
function opener() {
  const now = new Date();
  const part = (h) => (h >= 5 && h < 10 ? 0 : h >= 10 && h < 18 ? 1 : 2);
  const dayOfYear = (m, d) => Math.round((Date.UTC(2001, m - 1, d) - Date.UTC(2001, 0, 1)) / 864e5);
  const chance = (text) => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return ((h >>> 0) % 10000) / 10000;
  };
  let best = null, bestScore = -1;
  for (const s of stations.get(HOME).shows) {
    if (s.source !== 'archive') continue;
    const text = `${s.dj} ${s.title}`.toLowerCase();
    const hour = s.airtime ? parseInt(s.airtime, 10) : /morning/.test(text) ? 7 : /mid-?day/.test(text) ? 12 : 21;
    let score = 30 * chance(s.id + now.toDateString());
    if (part(hour) === part(now.getHours())) score += 40;
    if (s.month && s.day && new Date(Date.UTC(s.year, s.month - 1, s.day)).getUTCDay() === now.getDay()) score += 25;
    if (s.month) {
      const apart = Math.abs(dayOfYear(s.month, s.day || 15) - dayOfYear(now.getMonth() + 1, now.getDate()));
      score += 20 * (1 - Math.min(Math.min(apart, 365 - apart), 90) / 90);
    }
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best || stations.get(HOME).shows[0];
}

// ---------- the set's state ----------

// Two players. Most tapes go through "wired", which the tone, balance and
// VU meters can reach. Eight Kiss FM tapes are video-type files that
// the Internet Archive does not let a page's sound controls read; those go
// through "plain", where only the volume works.
const wired = $('audio');
const plain = new Audio();
// On an iPhone the sound is sent straight out, with nothing in between: it is
// the only way it stays steady over AirPlay, Bluetooth and in a car, and keeps
// playing with the screen locked. The knobs are given up for that.
const direct = /iPhone|iPod/.test(navigator.userAgent) || new URLSearchParams(location.search).has('direct');   // ?direct asks for it on any device
document.body.classList.toggle('direct', direct);
plain.preload = 'none';
let audio = wired;   // whichever is in use
const hiss = createStatic();
const box = document.querySelector('.box');
const number = (key, fallback) => { const v = Number(localStorage.getItem(key) ?? fallback); return isFinite(v) ? v : fallback; };

const set = {
  on: false,       // Play pressed, not stopped
  paused: false,
  volume: number('boombox-volume', 0.8),
  tone: number('boombox-filter', 0.5),               // 0.5 = untouched; left takes off the top, right the bottom
  balance: 0.5,
};
let sel = byId.get(localStorage.getItem('boombox-show')) || opener();   // the show the needle is on
let current = null;  // { show, part }: what is loaded in the player
let cloud = null;    // Mixcloud's player, while one of its shows is on
let cloudAt = 0, cloudLength = 0;
let loading = false;
let failed = false;
let stuck = false;   // Mixcloud would not start by itself

const shows = () => stations.get(sel.f).shows;

// ---------- the sound ----------

// Tone, balance, volume and the VU meters work by passing the sound
// through the browser's audio engine. The cost is that on an iPad or iPhone
// the music stops when the screen locks (his choice, 2026-12-21).
let engine = null;
wired.crossOrigin = 'anonymous';

function startEngine() {
  if (engine) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    const ctx = new AC();
    const source = ctx.createMediaElementSource(wired);
    const ceiling = ctx.createBiquadFilter();
    ceiling.type = 'lowpass';
    ceiling.Q.value = 0;
    const floor = ctx.createBiquadFilter();
    floor.type = 'highpass';
    floor.Q.value = 0;
    const pan = ctx.createStereoPanner();
    const meter = ctx.createAnalyser();
    meter.fftSize = 2048;
    meter.smoothingTimeConstant = 0.72;
    // Loudness comes after the meter, so the display still moves with the volume down.
    const out = ctx.createGain();
    // One listener on each side for the two VU meters.
    const split = ctx.createChannelSplitter(2);
    const sides = [ctx.createAnalyser(), ctx.createAnalyser()];
    sides.forEach((side, i) => { side.fftSize = 1024; split.connect(side, i); });
    pan.connect(split);
    source.connect(ceiling).connect(floor).connect(pan).connect(meter).connect(out).connect(ctx.destination);
    engine = { ctx, ceiling, floor, pan, meter, out, sides, bins: new Uint8Array(meter.frequencyBinCount), wave: new Float32Array(1024) };
    document.body.classList.add('metered');
    applySound();
  } catch { engine = null; }
}

function applySound() {
  wired.volume = engine ? 1 : set.volume;
  plain.volume = set.volume;
  hiss.setVolume(set.volume * HISS);
  if (!engine) return;
  engine.out.gain.value = set.volume;
  // TONE: untouched in the middle. To the left the top is taken off, down to
  // 700 Hz; to the right the bottom is taken off, up to 1.5 kHz.
  const turn = (set.tone - 0.5) * 2;
  engine.ceiling.frequency.value = turn < 0 ? 20000 * (700 / 20000) ** -turn : 20000;
  engine.floor.frequency.value = turn > 0 ? 20 * (1500 / 20) ** turn : 20;
  engine.pan.pan.value = (set.balance - 0.5) * 2;
}

// The two VU meters, left and right: lit cream faces, a scale from -20 to
// +3 with the red zone above 0, and needles that swing with the weight of
// real ones. The speaker cones are pushed by the bass.
//
// The page cannot hear a Mixcloud show, or the few Archive tapes that go
// through the plain player. While one of those is playing the needles and
// cones are an imitation: a steady dance tempo, not the music itself.
let cloudHeard = 0;   // when Mixcloud's player last reported it was moving
const needles = [{ at: 0, speed: 0, over: 0 }, { at: 0, speed: 0, over: 0 }];
const SCALE = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const along = (db) => 10 ** (db / 20) / 10 ** (3 / 20);   // where a level sits on the scale, 0 to 1
let lows = 0, lowBins = null, lastFrame = 0;

function drawVU(g, x, y, w, h, needle, side, lit, k) {
  const px = x + w / 2, py = y + h * 1.3, R = h * 1.02;
  const A = Math.min(0.78, Math.asin(Math.min(1, (w / 2 - 12 * k) / R)));
  const point = (frac, r) => { const a = -A + frac * 2 * A; return [px + r * Math.sin(a), py - r * Math.cos(a)]; };
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, 3 * k);
  g.clip();
  const face = g.createLinearGradient(0, y, 0, y + h);
  face.addColorStop(0, lit ? '#fff3c9' : '#b3ab92');
  face.addColorStop(1, lit ? '#e6cd88' : '#8f8771');
  g.fillStyle = face;
  g.fillRect(x, y, w, h);
  // the scale
  const ink = '#1b1a17', red = '#c8361a';
  g.lineCap = 'butt';
  g.lineWidth = 1.2 * k;
  g.strokeStyle = ink;
  g.beginPath();
  g.arc(px, py, R, -Math.PI / 2 - A, -Math.PI / 2 - A + along(0) * 2 * A);
  g.stroke();
  g.lineWidth = 4 * k;
  g.strokeStyle = red;
  g.beginPath();
  g.arc(px, py, R + 1.4 * k, -Math.PI / 2 - A + along(0) * 2 * A, -Math.PI / 2 + A);
  g.stroke();
  g.font = `700 ${7 * k}px 'Helvetica Neue', Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  for (const db of SCALE) {
    const [x1, y1] = point(along(db), R), [x2, y2] = point(along(db), R + (db % 5 === 0 || db === 3 || db === -7 ? 6 : 4) * k);
    g.strokeStyle = db > 0 ? red : ink;
    g.lineWidth = 1.1 * k;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    if ([-20, -10, -5, -3, 0, 3].includes(db)) {
      const [tx, ty] = point(along(db), R + 13 * k);
      g.fillStyle = db > 0 ? red : ink;
      g.fillText(db > 0 ? `+${db}` : String(Math.abs(db)), tx, ty + 2 * k);
    }
  }
  g.fillStyle = ink;
  g.font = `700 ${10 * k}px 'Helvetica Neue', Arial, sans-serif`;
  g.fillText('VU', px, y + h - 9 * k);
  g.font = `700 ${7 * k}px 'Helvetica Neue', Arial, sans-serif`;
  g.textAlign = 'left';
  g.fillText(side, x + 7 * k, y + h - 7 * k);
  // the lamp that lights when it goes over
  g.beginPath();
  g.arc(x + w - 10 * k, y + h - 10 * k, 3 * k, 0, Math.PI * 2);
  g.fillStyle = needle.over > 0 ? '#ff3b1f' : '#5a231a';
  g.fill();
  // the needle and its shadow
  const frac = Math.max(-0.03, Math.min(1.05, needle.at));
  for (const [dx, colour, width] of [[2 * k, 'rgba(0, 0, 0, 0.18)', 1.6 * k], [0, '#151412', 1.3 * k]]) {
    const [nx, ny] = point(frac, R + 9 * k);
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath(); g.moveTo(px + dx, py); g.lineTo(nx + dx, ny + dx); g.stroke();
  }
  // the glass
  const glass = g.createLinearGradient(0, y, 0, y + h);
  glass.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
  glass.addColorStop(0.35, 'rgba(255, 255, 255, 0)');
  glass.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
  g.fillStyle = glass;
  g.fillRect(x, y, w, h);
  g.restore();
  g.strokeStyle = '#000';
  g.lineWidth = 2 * k;
  g.beginPath();
  g.roundRect(x, y, w, h, 3 * k);
  g.stroke();
}

function drawMeter(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrame) / 1000));
  lastFrame = nowMs;
  const rolling = set.on && !set.paused;
  const playing = engine && rolling && !cloud && audio === wired && !wired.paused;
  const imitating = rolling && (cloud ? nowMs - cloudHeard < 1500 : audio === plain && !plain.paused && current);
  const beat = Math.exp(-(((nowMs / 1000) * 118 / 60) % 1) * 6);

  // how hard each side is playing, on the meter's own scale
  const want = [0, 0];
  if (playing) {
    engine.sides.forEach((side, i) => {
      side.getFloatTimeDomainData(engine.wave);
      let sum = 0;
      for (let n = 0; n < engine.wave.length; n++) sum += engine.wave[n] * engine.wave[n];
      want[i] = Math.sqrt(sum / engine.wave.length) / 0.2 * along(0);   // 0 VU at a healthy tape level
    });
  } else if (imitating) {
    const t = nowMs / 1000;
    want[0] = 0.46 + 0.2 * beat + 0.09 * Math.sin(t * 2.3) * Math.sin(t * 0.7);
    want[1] = 0.46 + 0.2 * beat + 0.09 * Math.sin(t * 1.9 + 1) * Math.sin(t * 0.9 + 2);
  }
  needles.forEach((needle, i) => {
    needle.speed += ((want[i] - needle.at) * 260 - needle.speed * 24) * dt;
    needle.at += needle.speed * dt;
    needle.over = want[i] > along(0) ? 0.25 : Math.max(0, needle.over - dt);
  });

  const canvas = $('meters');
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
  if (w && h) {
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    const gap = 8 * ratio, each = Math.min((w - gap) / 2, h * 2.5), left = w - each * 2 - gap;
    drawVU(g, left + ratio, ratio, each - 2 * ratio, h - 2 * ratio, needles[0], 'L', set.on, ratio);
    drawVU(g, left + each + gap + ratio, ratio, each - 2 * ratio, h - 2 * ratio, needles[1], 'R', set.on, ratio);
  }

  // The speaker cones: pushed by the bass (40 to 200 Hz). Barely at all at
  // ordinary levels, properly only when the bass is strong.
  let low = 0;
  if (playing) {
    if (!lowBins) {
      const hz = engine.ctx.sampleRate / engine.meter.fftSize;
      lowBins = [Math.round(40 / hz), Math.round(200 / hz)];
    }
    engine.meter.getByteFrequencyData(engine.bins);
    for (let i = lowBins[0]; i <= lowBins[1]; i++) low = Math.max(low, engine.bins[i]);
    low = (low / 255) ** 2.6 * 0.85;
  } else if (imitating) low = 0.4 + 0.45 * beat;
  lows = low > lows ? low : Math.max(0, lows - 0.035);
  box.style.setProperty('--beat', (lows ** 4).toFixed(3));
  requestAnimationFrame(drawMeter);
}

function setLoading(on) {
  loading = on;
  $('load').hidden = !on;
  box.classList.toggle('loading', on);
}

function quiet() {
  wired.pause();
  plain.pause();
  cloud?.pause();
}

const scripts = {};
function loadScript(src) {
  scripts[src] ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = reject;
    document.head.append(s);
  });
  return scripts[src];
}

function ejectCloud() {
  cloud = null;
  cloudAt = cloudLength = 0;
  stuck = false;
  $('mixcloud').replaceChildren();
  document.body.classList.remove('cloud');
}

// A Mixcloud show: their player sits under the set and we drive it.
async function playCloud(show) {
  const frame = document.createElement('iframe');
  frame.allow = 'autoplay';
  frame.title = 'Mixcloud player';
  frame.src = 'https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&mini=1&autoplay=1&feed=' + encodeURIComponent(show.id);
  $('mixcloud').replaceChildren(frame);
  document.body.classList.add('cloud');
  cloudLength = show.length;
  try {
    await loadScript('https://widget.mixcloud.com/media/js/widgetApi.js');
    const widget = window.Mixcloud.PlayerWidget(frame);
    await widget.ready;
    if (current?.show !== show) return;
    cloud = widget;
    widget.events.play.on(() => { stuck = false; setLoading(false); hiss.set(0); draw(); });
    widget.events.progress.on((at, total) => { if (at !== cloudAt) cloudHeard = performance.now(); cloudAt = at; if (total) cloudLength = total; drawPosition(); });
    widget.events.ended.on(() => { if (set.on && current?.show === show) step(1); });
    widget.play();
    // Some browsers (iPad) won't let a page start Mixcloud's player by itself.
    setTimeout(() => { if (current?.show === show && loading) { stuck = true; setLoading(false); draw(); } }, 7000);
  } catch { if (current?.show === show) { failed = true; setLoading(false); draw(); } }
}

function load(show, part = 0) {
  current = { show, part };
  setLoading(true);
  failed = false;
  hiss.set(0);
  wired.pause();
  plain.pause();
  document.body.classList.remove('sealed');
  if (show.source === 'mixcloud') { playCloud(show); draw(); return; }
  ejectCloud();
  const sealed = direct || !/\.mp3$/i.test(show.parts[part].file);
  audio = sealed ? plain : wired;
  document.body.classList.toggle('sealed', sealed);
  audio.src = `https://archive.org/download/${show.id}/${encodeURIComponent(show.parts[part].file)}`;
  audio.load();
  audio.play().catch((e) => { if (e.name === 'NotAllowedError') stop(); });   // the browser wants a press first
  draw();
}

// ---------- choosing a show ----------

// Put the needle on a show. If the set is playing there is a moment of hiss
// while the needle travels, then the show starts.
let settle = null;
function choose(show) {
  if (!show) return;
  const moved = show !== sel;
  sel = show;
  localStorage.setItem('boombox-show', show.key);
  failed = false;
  drawDial();
  draw();
  if (!set.on || set.paused || (!moved && current?.show === show)) return;
  quiet();
  setLoading(false);
  hiss.set(1);
  clearTimeout(settle);
  settle = setTimeout(() => { if (set.on && !set.paused && sel === show) load(show); }, 450);
}

// The next show along the dial, or the one before. Goes round at the ends.
function step(direction) {
  const all = shows();
  choose(all[(all.indexOf(sel) + direction + all.length) % all.length]);
}

// Another station: the needle stays as near as it can to where it was.
function station(f) {
  if (f === sel.f) return;
  choose(stations.get(f).shows.reduce((best, s) => (Math.abs(s.x - sel.x) < Math.abs(best.x - sel.x) ? s : best)));
}

// ---------- the keys ----------

function play() {
  if (!direct) { hiss.start(); startEngine(); }
  engine?.ctx.resume();
  const resume = set.on && set.paused && current?.show === sel;
  set.on = true;
  set.paused = false;
  if (resume && cloud) cloud.play();
  else if (resume) audio.play().catch(() => stop());
  else load(sel);
  draw();
}

function stop() {
  set.on = false;
  set.paused = false;
  clearTimeout(settle);
  quiet();
  setLoading(false);
  hiss.set(0);
  draw();
}

function pause() {
  if (!set.on) return;
  if (set.paused) { play(); return; }
  set.paused = true;
  clearTimeout(settle);
  quiet();
  setLoading(false);
  hiss.set(0);
  draw();
}

$('kPlay').onclick = play;
$('kStop').onclick = stop;
$('kPause').onclick = pause;
$('seekDown').onclick = () => step(-1);
$('seekUp').onclick = () => step(1);

for (const player of [wired, plain]) {
  const mine = (run) => () => { if (player === audio) run(); };
  player.addEventListener('playing', mine(() => { setLoading(false); hiss.set(0); draw(); }));
  player.addEventListener('waiting', mine(() => { if (set.on && !set.paused) setLoading(true); }));
  player.addEventListener('ended', mine(() => {
    if (!set.on || !current) return;
    if (current.part < current.show.parts.length - 1) load(current.show, current.part + 1);
    else step(1);
  }));
  player.addEventListener('error', mine(() => { if (set.on && !cloud && current) { failed = true; setLoading(false); draw(); } }));
  player.addEventListener('timeupdate', mine(() => drawPosition()));
  player.addEventListener('seeking', mine(() => { if (set.on && !set.paused) setLoading(true); }));
  player.addEventListener('seeked', mine(() => { if (!player.paused && player.readyState > 2) setLoading(false); }));
}

// ---------- knobs ----------

const clamp = (v) => Math.min(1, Math.max(0, v));
// detent: a value the knob clicks into when it comes near (the middle, say).
function knob(el, start, onTurn, { centre = start, steps = 0, detent = null, onRelease } = {}) {
  let value = start;
  let drag = null;
  const show = () => {
    el.style.transform = `rotate(${(value - 0.5) * 270}deg)`;
    el.classList.toggle('home', detent !== null && value === detent);
  };
  const turn = (v) => {
    v = clamp(v);
    if (steps) v = Math.round(v * steps) / steps;
    if (detent !== null && Math.abs(v - detent) < 0.045) v = detent;
    if (v === value) return;
    value = v;
    show();
    onTurn(value);
  };
  el.addEventListener('pointerdown', (e) => { drag = { y: e.clientY, x: e.clientX, from: value }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => {
    if (drag) turn(drag.from + ((drag.y - e.clientY) + (e.clientX - drag.x)) / 160);
  });
  const release = () => { if (drag) { drag = null; onRelease?.(value); } };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('dblclick', () => { turn(centre); onRelease?.(value); });
  el.addEventListener('keydown', (e) => {
    const way = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    turn(value + way * (steps ? 1 / steps : 0.05));
    onRelease?.(value);
  });
  let wheeled = 0;
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (steps) {
      if (Date.now() - wheeled < 140) return;
      wheeled = Date.now();
      turn(value - Math.sign(e.deltaY) / steps);
    } else turn(value - e.deltaY / 600);
    onRelease?.(value);
  }, { passive: false });
  show();
  return { set(v) { if (!drag) { value = clamp(v); show(); } }, get held() { return !!drag; } };
}

knob($('knobVolume'), set.volume, (v) => { set.volume = v; localStorage.setItem('boombox-volume', v); applySound(); }, { centre: 0.8 });
knob($('knobTone'), set.tone, (v) => { set.tone = v; localStorage.setItem('boombox-filter', v); applySound(); }, { centre: 0.5, detent: 0.5 });
knob($('knobBalance'), set.balance, (v) => { set.balance = v; applySound(); }, { centre: 0.5, detent: 0.5 });

// YEAR: ten clicks, 1980 to 1989. It carries the needle to the first show
// of that year on this station.
const SPAN = LAST - FIRST;
let turnedTo = null;
const year = knob($('knobYear'), (sel.year - FIRST) / SPAN, (v) => {
  const y = FIRST + Math.round(v * SPAN);
  turnedTo = shows().find((s) => s.year === y) || null;
  $('yearText').textContent = y;
  preview(turnedTo);
}, {
  steps: SPAN,
  onRelease: () => {
    const to = turnedTo;
    turnedTo = null;
    preview(null);
    if (to && to.year !== sel.year) choose(to);
    else draw();
  },
});

// POSITION: one sweep of the knob is the whole recording.
const clock = (s) => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const length = () => (cloud ? cloudLength : isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0);
const place = () => (cloud ? cloudAt : audio.currentTime);
const position = knob($('knobPos'), 0, (v) => { if (length()) $('posText').textContent = clock(v * length()); }, {
  centre: 0,
  onRelease: (v) => {
    if (!current || !length()) return;
    const to = Math.min(length() - 2, v * length());
    if (cloud) { cloudAt = to; cloud.seek(to); } else audio.currentTime = to;
  },
});
function drawPosition() {
  if (position.held) return;
  const known = current?.show === sel && length();
  position.set(known ? place() / length() : 0);
  $('posText').textContent = known ? clock(place()) : '';
}

// ---------- the dial ----------

const band = $('band');
const tip = $('tip');
const rows = { archive: $('ticksArchive'), mixcloud: $('ticksCloud') };
const marks = new Map();   // show -> its mark
let drawn = null;          // the station the dial is showing
let shown = null;          // the show the preview is on

function drawDial() {
  if (drawn !== sel.f) {
    drawn = sel.f;
    const station = stations.get(sel.f);
    marks.clear();
    for (const row of Object.values(rows)) row.replaceChildren();
    for (const s of station.shows) {
      const mark = document.createElement('i');
      mark.style.left = s.x * 100 + '%';
      rows[s.source].append(mark);
      marks.set(s, mark);
    }
    $('yearNums').replaceChildren(...station.edges.map((e) => {
      const n = document.createElement('span');
      n.textContent = String(e.year).slice(2);
      n.style.left = ((e.from + e.to) / 2) * 100 + '%';
      return n;
    }));
    drawList(station);
    $('yearEdges').replaceChildren(...station.edges.slice(1).map((e) => {
      const line = document.createElement('i');
      line.style.left = e.from * 100 + '%';
      return line;
    }));
  }
  for (const [s, mark] of marks) mark.classList.toggle('at', s === sel);
  for (const [s, row] of listed) row.classList.toggle('at', s === sel);
  $('needle').style.left = rows.archive.offsetLeft + sel.x * rows.archive.clientWidth + 'px';
  band.setAttribute('aria-valuetext', `${who(sel)}, ${longDate(sel)}`);
}

// The same shows typed out under the set, on a sheet like the playlists the
// station sent round in the 1980s. Choosing a line moves the needle; the
// page stays where it is.
const listed = new Map();   // show -> its line
function drawList(station) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  listed.clear();
  const freq = (drawn / 10).toFixed(1);
  const call = station.shows[0].station.match(/^W[A-Z]{3}/)[0];

  const head = make('header');
  let logo;
  if (drawn === HOME) {            // the station's own 1981 logo, printed in one ink as on its letterhead
    logo = make('img', 'logo');
    logo.src = 'img/kiss-logo.png';
    logo.alt = 'Kiss 98.7 fm';
  } else {
    logo = make('div', 'logo');
    logo.append(make('b', null, station.name), make('span', null, `${freq} fm`));
  }
  head.append(make('span', 'dated', `${FIRST} \u2013 ${LAST}`), logo);

  const cols = make('div', 'cols');
  cols.append(make('span', null, 'No.'), make('span', null, 'Date'), make('span', null, 'On the air'), make('span', null, 'Runs'), make('span', null, 'More'), make('span', null, 'From'));

  const out = [make('i', 'hole'), make('i', 'hole'), make('i', 'hole'), head, cols];
  let n = 0;
  for (let y = FIRST; y <= LAST; y++) {
    const these = station.shows.filter((s) => s.year === y);
    if (!these.length) continue;
    out.push(make('h3', null, `${y}:`));
    const rows = make('ol');
    for (const s of these) {
      const row = make('li');
      const pick = make('button');
      pick.append(
        make('span', 'no', ++n),
        make('span', 'day', s.day ? `${MONTHS[s.month - 1].slice(0, 3)} ${s.day}` : s.month ? MONTHS[s.month - 1].slice(0, 3) : ''),
        make('b', null, who(s)),
        make('span', 'runs', runs(s)),
      );
      pick.onclick = () => choose(s);
      const from = make('a', null, s.source === 'mixcloud' ? 'Mixcloud' : 'Archive');
      from.href = s.url;
      from.target = '_blank';
      from.rel = 'noopener';
      const more = make('button', 'open', '+');
      more.setAttribute('aria-label', 'More about this show');
      more.setAttribute('aria-expanded', 'false');
      more.onclick = () => unfold(row, s, more);
      row.append(pick, more, from);
      rows.append(row);
      listed.set(s, row);
    }
    out.push(rows);
  }
  const foot = make('footer');
  foot.append(make('span', null, drawn === HOME ? 'RKO Radio' : 'Inner City Broadcasting'), make('b', null, `${call}-FM`));
  out.push(foot);
  $('sheet').replaceChildren(...out);
}

// What is known about a show, typed under its line: the programme, who
// hosted and mixed, a track list, the uploader's note, a word on the DJ, New
// York that year, and the day's headlines. Each part appears only where
// there is a source for it (notes.json, made by scripts/notes.py).
let notes = null;
async function unfold(row, show, button) {
  const open = row.querySelector('.more');
  if (open) { open.remove(); button.textContent = '+'; button.setAttribute('aria-expanded', 'false'); return; }
  button.textContent = '\u2013';
  button.setAttribute('aria-expanded', 'true');
  const more = document.createElement('div');
  more.className = 'more';
  row.append(more);
  notes ??= fetch('notes.json').then((r) => r.json()).catch(() => ({ shows: {}, djs: {}, years: {} }));
  const all = await notes;
  const n = all.shows[show.key] || {};
  const part = (label, fill) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label + ':';
    fill(dd);
    more.append(dt, dd);
  };
  const link = (text, url) => { const a = document.createElement('a'); a.textContent = text; a.href = url; a.target = '_blank'; a.rel = 'noopener'; return a; };
  const lines = (dd, items) => { for (const item of items) { const p = document.createElement('p'); p.append(item); dd.append(p); } };
  if (n.type) part('Programme', (dd) => { dd.textContent = n.type; });
  if (n.host) part('Hosted by', (dd) => { dd.textContent = n.host; });
  if (n.mix) part('In the mix', (dd) => { dd.textContent = n.mix; });
  if (n.tracks) part('Track list', (dd) => lines(dd, n.tracks));
  if (n.note) part(n.by ? `Note from ${n.by}` : "Uploader's note", (dd) => { dd.textContent = n.note; });
  else if (n.by) part('Uploaded by', (dd) => { dd.textContent = n.by; });
  if (n.tape) part('Tape from', (dd) => { dd.textContent = n.tape; });
  for (const name of (show.dj || '').split(/\s*&\s*/)) {
    const dj = all.djs[name];
    if (dj) part(name, (dd) => { dd.append(dj.text + ' ', link('(Wikipedia)', dj.url)); });
  }
  if (all.years[show.year]) part(`New York, ${show.year}`, (dd) => lines(dd, all.years[show.year]));
  if (n.paper) part('The New York Times that day', (dd) => lines(dd, n.paper.map((a) => link(a.t, a.u))));
  if (!more.children.length) more.textContent = 'Nothing more is known about this one.';
}

// The show nearest a point on the dial: top half is the Archive row, bottom
// half the Mixcloud row.
function nearest(e) {
  const scale = rows.archive.getBoundingClientRect();
  const x = (e.clientX - scale.left) / scale.width;
  const split = $('stripe').getBoundingClientRect();
  const source = e.clientY < split.top + split.height / 2 ? 'archive' : 'mixcloud';
  let from = shows().filter((s) => s.source === source);
  if (!from.length) from = shows();
  return from.reduce((best, s) => (Math.abs(s.x - x) < Math.abs(best.x - x) ? s : best));
}

// The little card that says what a mark is.
function preview(show) {
  marks.get(shown)?.classList.remove('near');
  shown = show;
  tip.hidden = !show;
  if (!show) return;
  marks.get(show)?.classList.add('near');
  $('tipWho').textContent = who(show);
  $('tipWhen').textContent = `${when(show)} · ${runs(show)}`;
  const left = rows.archive.offsetLeft + show.x * rows.archive.clientWidth;
  const half = tip.offsetWidth / 2;
  tip.style.left = Math.min(band.clientWidth - half, Math.max(half, left)) + 'px';
}

{
  // Mouse: point to see, click to play. Finger: one tap to see, a second tap
  // on the same mark (or on the card) to play.
  let dragging = false;
  let armed = null;
  band.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.tip')) return;
    dragging = true;
    band.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') armed = shown;
    preview(nearest(e));
  });
  band.addEventListener('pointermove', (e) => {
    if (dragging || e.pointerType !== 'touch') preview(nearest(e));
  });
  band.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    const show = nearest(e);
    if (e.pointerType !== 'touch') { choose(show); return; }
    tip.classList.add('touch');
    if (show === armed) { preview(null); choose(show); }
  });
  band.addEventListener('pointercancel', () => { dragging = false; });
  band.addEventListener('pointerleave', (e) => { if (!dragging && e.pointerType !== 'touch') preview(null); });
  tip.addEventListener('click', () => { const show = shown; preview(null); choose(show); });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#band, .knob')) preview(null); });
  band.addEventListener('keydown', (e) => {
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    step(way);
  });
}

requestAnimationFrame(drawMeter);   // the meters are on the set from the start, unlit until it is switched on

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches?.('input, select, textarea, .knob')) return;
  const keys = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    ' ': () => (set.on && !set.paused ? pause() : play()),
  };
  if (!keys[e.key] || (e.key === ' ' && e.target.matches?.('button, a'))) return;
  e.preventDefault();
  keys[e.key]();
});
window.addEventListener('resize', drawDial);

// ---------- drawing ----------

// One button per station.
function drawPresets() {
  $('presets').replaceChildren(...[...stations.keys()].sort((a, b) => a - b).map((f) => {
    const b = document.createElement('button');
    const freq = document.createElement('b');
    const name = document.createElement('span');
    b.dataset.f = f;
    freq.textContent = (f / 10).toFixed(1);
    name.textContent = stations.get(f).name;
    b.append(freq, name);
    b.onclick = () => station(f);
    return b;
  }));
}

function draw() {
  const rolling = set.on && !set.paused;
  $('kPlay').setAttribute('aria-pressed', set.on);
  $('kPause').setAttribute('aria-pressed', set.paused);
  box.classList.toggle('rolling', rolling);
  document.body.classList.toggle('on', rolling);

  // The display on the set: whose station, who is on, when it went out.
  $('roFreq').textContent = (sel.f / 10).toFixed(1);
  $('roName').textContent = stations.get(sel.f).name;
  $('roNow').textContent = who(sel);
  $('roDate').textContent = failed && set.on ? 'This tape is not answering'
    : stuck && set.on ? 'Press play on the Mixcloud bar below'
    : when(sel);
  for (const b of $('presets').children) b.setAttribute('aria-pressed', Number(b.dataset.f) === sel.f);

  if (!turnedTo) {
    $('yearText').textContent = sel.year;
    year.set((sel.year - FIRST) / SPAN);
  }
  // The cassette in the door carries the show the needle is on.
  $('tapeWho').textContent = who(sel);
  $('tapeWhen').textContent = longDate(sel);
  drawPosition();

  // Lock screen and car display.
  if (set.on && 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: who(sel),
      artist: `${sel.station} · ${longDate(sel)}`,
      album: sel.title,
      artwork: [{ src: 'icon.png', sizes: '512x512', type: 'image/png' }],
    });
    navigator.mediaSession.setActionHandler('play', play);
    navigator.mediaSession.setActionHandler('pause', pause);
    navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  }
}

applySound();
drawPresets();
drawDial();
draw();
document.fonts?.ready.then(drawDial);
