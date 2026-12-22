// The boombox.
//
// The dial is a map of the recordings we have: the years 1980 to 1989 run
// along it and every show is a mark, Internet Archive tapes on the top row
// and Mixcloud shows on the bottom row. Point at a mark to see what it is;
// choose it and the needle goes there and the show plays from the start.
// The two station buttons choose whose shows the dial is showing, and the
// same shows are listed underneath the set.

import { createStatic } from './static.js?v=1222e';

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
// spectrum display can reach. Eight Kiss FM tapes are video-type files that
// the Internet Archive does not let a page's sound controls read; those go
// through "plain", where only the volume works.
const wired = $('audio');
const plain = new Audio();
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

// Tone, balance, volume and the spectrum display work by passing the sound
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
    source.connect(ceiling).connect(floor).connect(pan).connect(meter).connect(out).connect(ctx.destination);
    engine = { ctx, ceiling, floor, pan, meter, out, bins: new Uint8Array(meter.frequencyBinCount) };
    document.body.classList.add('metered');
    applySound();
    requestAnimationFrame(drawMeter);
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

// The spectrum display: 30 bands from 40 Hz to 16 kHz, spaced the way the
// ear hears them, drawn as stacked blocks with a cap that hangs at each
// band's peak and then falls.
const BANDS = 30, ROWS = 16;
// The page cannot hear a Mixcloud show, or the few Archive tapes that go
// through the plain player. While one of those is playing the display is an
// imitation: bars that move in a steady dance tempo, not the music itself.
let cloudHeard = 0;   // when Mixcloud's player last reported it was moving
function imitation(b, now) {
  const t = now / 1000;
  const kick = Math.exp(-((t * 118 / 60) % 1) * 6);
  const drift = 0.5 + 0.5 * Math.sin(t * (2.1 + b * 0.37) + b * 1.7) * Math.sin(t * (0.9 + b * 0.13) + b);
  const shape = 0.95 - 0.45 * (b / BANDS);
  return Math.min(1, shape * (0.55 + 0.45 * drift) * (b < 6 ? 0.55 + 0.6 * kick : 0.8 + 0.2 * kick));
}
const spectrum = { height: new Float32Array(BANDS), cap: new Float32Array(BANDS), wait: new Float32Array(BANDS), edges: null };
function drawMeter() {
  const rolling = set.on && !set.paused;
  const playing = rolling && !cloud && audio === wired && !wired.paused;
  const now = performance.now();
  const imitating = rolling && (cloud ? now - cloudHeard < 1500 : audio === plain && !plain.paused && current);
  const canvas = $('spectrum');
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
  if (w && h) {
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    if (!spectrum.edges) {
      const hz = engine.ctx.sampleRate / engine.meter.fftSize;
      spectrum.edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((40 * (16000 / 40) ** (i / BANDS)) / hz));
    }
    if (playing) engine.meter.getByteFrequencyData(engine.bins);
    const gap = Math.max(1, Math.round(ratio)), bw = (w + gap) / BANDS, rh = (h + gap) / ROWS;
    for (let b = 0; b < BANDS; b++) {
      let peak = imitating ? imitation(b, now) : 0;
      if (playing) {
        const from = spectrum.edges[b], to = Math.max(from + 1, spectrum.edges[b + 1]);
        for (let i = from; i < to; i++) peak = Math.max(peak, engine.bins[i]);
        // Recordings carry less energy up high; lift the top so it shows.
        peak = Math.min(1, (peak / 255) ** 2.6 * (0.8 + 1.1 * (b / BANDS)));
      }
      spectrum.height[b] = peak > spectrum.height[b] ? peak : Math.max(0, spectrum.height[b] - 0.035);
      if (spectrum.height[b] >= spectrum.cap[b]) { spectrum.cap[b] = spectrum.height[b]; spectrum.wait[b] = 28; }
      else if (spectrum.wait[b] > 0) spectrum.wait[b]--;
      else spectrum.cap[b] = Math.max(0, spectrum.cap[b] - 0.012);
      const lit = Math.round(spectrum.height[b] * ROWS), cap = Math.round(spectrum.cap[b] * ROWS);
      const x = Math.round(b * bw), bwPx = Math.round(bw - gap);
      for (let r = 0; r < ROWS; r++) {
        const y = Math.round(h - (r + 1) * rh + gap), rhPx = Math.round(rh - gap);
        if (r < lit) g.fillStyle = r >= ROWS - 3 ? '#f4ead9' : '#f0481e';
        else if (r === cap - 1 && cap > 0) g.fillStyle = '#f4ead9';
        else g.fillStyle = 'rgba(244, 234, 217, 0.07)';
        g.fillRect(x, y, bwPx, rhPx);
      }
    }
  }
  // The speaker cones move with the display itself: the same low bars you
  // see drive them. Barely at all at ordinary levels, properly only when
  // those bars are near the top.
  let low = 0;
  for (let b = 0; b < 6; b++) low += spectrum.height[b];
  box.style.setProperty('--beat', ((low / 6) ** 4).toFixed(3));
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
  const sealed = !/\.mp3$/i.test(show.parts[part].file);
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
  hiss.start();
  startEngine();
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
  const logo = make('div', 'logo');
  logo.append(make('b', null, station.name.replace(/ FM$/, '')), make('span', null, `${freq} fm`));
  head.append(make('span', 'dated', `${FIRST} \u2013 ${LAST}`), logo);

  const cols = make('div', 'cols');
  cols.append(make('span', null, 'No.'), make('span', null, 'Date'), make('span', null, 'On the air'), make('span', null, 'Runs'), make('span', null, 'From'));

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
      row.append(pick, from);
      rows.append(row);
      listed.set(s, row);
    }
    out.push(rows);
  }
  const foot = make('footer');
  foot.append(make('span', null, 'New York'), make('b', null, `${call}-FM`));
  out.push(foot);
  $('sheet').replaceChildren(...out);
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
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#band, .knob, #tune')) preview(null); });
  band.addEventListener('keydown', (e) => {
    const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!way) return;
    e.preventDefault();
    e.stopPropagation();
    step(way);
  });

  // The knob on the side of the set: roll it to run along the shows.
  let grip = null;
  const tune = $('tune');
  tune.addEventListener('pointerdown', (e) => { grip = { y: e.clientY, from: shows().indexOf(sel) }; tune.setPointerCapture(e.pointerId); });
  tune.addEventListener('pointermove', (e) => {
    if (!grip) return;
    const all = shows();
    preview(all[Math.min(all.length - 1, Math.max(0, grip.from + Math.round((grip.y - e.clientY) / 7)))]);
  });
  const drop = () => { if (grip) { grip = null; const show = shown; preview(null); choose(show); } };
  tune.addEventListener('pointerup', drop);
  tune.addEventListener('pointercancel', drop);
}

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
  }
}

applySound();
drawPresets();
drawDial();
draw();
document.fonts?.ready.then(drawDial);
