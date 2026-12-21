// The boombox. It is a radio and nothing else.
//
// The tuner plays whatever is "on air" at this moment on the frequency the
// needle is on. The clock decides, so you join part-way through, like a real
// broadcast. Each day's running order is worked out from the tapes we have:
// night shows at night, a Friday show on a Friday, a December tape in
// December, as far as the collection allows. The YEAR knob narrows it to one
// year; the POSITION knob moves about inside the recording that is playing.

import { longDate } from './papers.js?v=1221o';
import { createStatic } from './static.js?v=1221o';

const $ = (id) => document.getElementById(id);
const HOME = 987;            // 98.7, in tenths of a MHz
const MIN = 875, MAX = 1080;
const DAY = 86400;
const DAY_STARTS = 5;        // the broadcast day runs 5am to 5am
const YEARS = [0, 1980, 1981, 1982, 1983, 1984, 1985, 1986, 1987, 1988, 1989]; // 0 = every year
const HISS = 0.12;           // how loud the hiss between stations is, against the music

const data = await (await fetch('sets.json', { cache: 'no-cache' })).json();

// ---------- tapes -> shows (a show can be several sides of one tape) ----------

// Internet Archive tapes are plain sound files and are always on air.
// Mixcloud shows play through Mixcloud's own player; they come on air when a
// single year is chosen, to fill out the years the Archive is thin on.
const stations = new Map();
{
  const byItem = new Map();
  for (const t of data.sets) {
    if (t.source !== 'archive' && t.source !== 'mixcloud') continue;
    let show = byItem.get(t.source + t.embedId);
    if (!show) {
      show = {
        id: t.embedId, source: t.source, f: Math.round(t.frequency * 10), station: t.station,
        dj: t.dj, title: t.title.replace(/ \(\d+ of \d+\)$/, ''),
        year: t.year, month: t.month, day: t.day, airtime: t.airtime, parts: [], length: 0,
      };
      byItem.set(t.source + t.embedId, show);
      if (!stations.has(show.f)) stations.set(show.f, []);
      stations.get(show.f).push(show);
    }
    const n = Number((t.title.match(/ \((\d+) of \d+\)$/) || [0, 1])[1]);
    show.parts.push({ n, file: t.file, length: t.length || 1800 });
  }
  for (const show of byItem.values()) {
    show.parts.sort((a, b) => a.n - b.n);
    show.length = show.parts.reduce((sum, p) => sum + p.length, 0);
    Object.assign(show, slotOf(show));
  }
}

// When did this show go out? From the tape's own notes where they say,
// otherwise from what is known about the show.
function slotOf(show) {
  const text = `${show.dj} ${show.title}`.toLowerCase();
  let hour = null;
  let weekday = null;
  if (show.airtime) hour = parseInt(show.airtime, 10);
  else if (/morning/.test(text)) hour = 7;
  else if (/mid-?day/.test(text)) hour = 12;
  else if (/red alert|chillout|master ?s? ?mix|jazzy jay|pettibone|rascals|humphries|rap attack|zulu/.test(text)) hour = 21;

  if (show.month && show.day) weekday = new Date(Date.UTC(show.year, show.month - 1, show.day)).getUTCDay();
  else if (/chillout/.test(text)) weekday = 5;   // Friday nights
  else if (/red alert/.test(text)) weekday = 6;  // Saturday nights
  return { hour, weekday };
}

const partOfDay = (h) => (h >= 5 && h < 10 ? 'morning' : h >= 10 && h < 18 ? 'day' : 'night');
const nameOf = (station) => station.replace(/^W[A-Z]{3}(-FM)?\s+(?=\S)/, '');

// ---------- the set's state ----------

const audio = $('audio');
const hiss = createStatic();
const box = document.querySelector('.box');

const set = {
  f: HOME,
  on: false,       // Play pressed, not stopped
  paused: false,
  mono: false,
  year: Number(localStorage.getItem('boombox-year')) || 0,
  only: localStorage.getItem('kiss-only') === '1',   // the "Kiss FM only" button
  volume: Number(localStorage.getItem('boombox-volume') ?? 0.8),
  bass: Number(localStorage.getItem('boombox-bass') ?? 0.5),
  treble: Number(localStorage.getItem('boombox-treble') ?? 0.5),
  balance: 0.5,
};
let current = null;  // { show, part } that is playing
let cloud = null;    // Mixcloud's player, while one of its shows is on
let cloudAt = 0, cloudLength = 0;
let loading = false;
let failed = false;

const dial = () => [...stations.keys()].filter((f) => !set.only || f === HOME).sort((a, b) => a - b);
const pool = (f) => (stations.get(f) || []).filter((s) => (set.year ? s.year === set.year : s.source === 'archive'));

// ---------- the day's running order ----------

function dayOfYear(month, day) {
  return Math.round((Date.UTC(2001, month - 1, day) - Date.UTC(2001, 0, 1)) / 864e5);
}

// A steady "random" number from 0 to 1 for a show on a given day, so the
// order differs from day to day but is the same for everyone.
function shuffle(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
}

function fit(show, at, dayKey) {
  let score = 30 * shuffle(show.id + dayKey) + (show.source === 'archive' ? 10 : 0);
  if (show.hour === null) score += 15;
  else if (partOfDay(show.hour) === partOfDay(at.getHours())) score += 40;
  if (show.weekday === at.getDay()) score += 25;
  if (show.month) {
    const apart = Math.abs(dayOfYear(show.month, show.day || 15) - dayOfYear(at.getMonth() + 1, at.getDate()));
    score += 20 * (1 - Math.min(Math.min(apart, 365 - apart), 90) / 90);
  }
  return score;
}

const lineups = {};
function lineup(f, dayStart) {
  const key = `${f} ${set.year} ${dayStart.toDateString()}`;
  if (lineups[key]) return lineups[key];
  const shows = pool(f);
  const used = new Set();
  const out = [];
  let t = 0;
  while (t < DAY && shows.length) {
    const at = new Date(dayStart.getTime() + t * 1000);
    let best = null;
    let bestScore = -1;
    for (const show of shows) {
      if (used.has(show.id)) continue;
      const score = fit(show, at, key);
      if (score > bestScore) { best = show; bestScore = score; }
    }
    if (!best) { used.clear(); continue; } // played everything: go round again
    used.add(best.id);
    out.push({ show: best, start: t, end: Math.min(DAY, t + best.length), at });
    t += Math.max(best.length, 60);
  }
  return (lineups[key] = out);
}

// What is on a frequency at this moment: the show, which side, how far in.
function onAir(f, now = new Date()) {
  if (set.only && f !== HOME) return null;
  const dayStart = new Date(now);
  dayStart.setHours(DAY_STARTS, 0, 0, 0);
  if (now < dayStart) dayStart.setDate(dayStart.getDate() - 1);
  const slots = lineup(f, dayStart);
  const t = (now - dayStart) / 1000;
  const slot = slots.find((s) => t >= s.start && t < s.end);
  if (!slot) return null;
  let into = t - slot.start;
  let part = 0;
  const parts = slot.show.parts;
  while (part < parts.length - 1 && into >= parts[part].length) into -= parts[part++].length;
  return { show: slot.show, part, into };
}

// ---------- the sound ----------

// Tone, balance, mono, volume and the spectrum display work by passing the
// sound through the browser's audio engine. This is on for every device,
// iPad included (his choice, 2026-12-21): the page is used on screen. The
// cost is that on an iPad or iPhone the music stops when the screen locks.
let engine = null;
audio.crossOrigin = 'anonymous';

function startEngine() {
  if (engine) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    const ctx = new AC();
    const source = ctx.createMediaElementSource(audio);
    const mix = ctx.createGain();
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = 200;
    const treble = ctx.createBiquadFilter();
    treble.type = 'highshelf';
    treble.frequency.value = 4500;
    // Two cut-offs: turned below the middle, Bass takes the rumble out from
    // the bottom and Treble takes the hiss out from the top.
    const floor = ctx.createBiquadFilter();
    floor.type = 'highpass';
    const ceiling = ctx.createBiquadFilter();
    ceiling.type = 'lowpass';
    const pan = ctx.createStereoPanner();
    const meter = ctx.createAnalyser();
    meter.fftSize = 2048;
    meter.smoothingTimeConstant = 0.72;
    // Loudness comes after the meter, so the display still moves with the volume down.
    const out = ctx.createGain();
    source.connect(mix).connect(bass).connect(treble).connect(floor).connect(ceiling).connect(pan).connect(meter).connect(out).connect(ctx.destination);
    engine = { ctx, mix, bass, treble, floor, ceiling, pan, meter, out, bins: new Uint8Array(meter.frequencyBinCount) };
    document.body.classList.add('metered');
    applySound();
    requestAnimationFrame(drawMeter);
  } catch { engine = null; }
}

function applySound() {
  audio.volume = engine ? 1 : set.volume;
  hiss.setVolume(set.volume * HISS);
  if (!engine) return;
  engine.out.gain.value = set.volume;
  const b = set.bass - 0.5, tr = set.treble - 0.5;
  engine.bass.gain.value = b * (b < 0 ? 24 : 16);
  engine.treble.gain.value = tr * (tr < 0 ? 24 : 16);
  engine.floor.frequency.value = b < 0 ? 20 * 15 ** (-b * 2) : 20;         // 20 Hz up to 300 Hz
  engine.ceiling.frequency.value = tr < 0 ? 20000 * 0.15 ** (-tr * 2) : 20000; // 20 kHz down to 3 kHz
  engine.pan.pan.value = (set.balance - 0.5) * 2;
  engine.mix.channelCountMode = set.mono ? 'explicit' : 'max';
  engine.mix.channelCount = set.mono ? 1 : 2;
}

// The spectrum display: 30 bands from 40 Hz to 16 kHz, spaced the way the
// ear hears them, drawn as stacked blocks with a cap that hangs at each
// band's peak and then falls.
const BANDS = 30, ROWS = 16;
const spectrum = { height: new Float32Array(BANDS), cap: new Float32Array(BANDS), wait: new Float32Array(BANDS), edges: null };
let cone = 0;
function drawMeter() {
  const playing = set.on && !set.paused && !audio.paused;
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
      let peak = 0;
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
  cone = (low / 6) ** 4;
  box.style.setProperty('--beat', cone.toFixed(3));
  requestAnimationFrame(drawMeter);
}

function setLoading(on) {
  loading = on;
  $('load').hidden = !on;
  box.classList.toggle('loading', on);
}

const address = (show, part) =>
  `https://archive.org/download/${show.id}/${encodeURIComponent(show.parts[part].file)}`;

function quiet() {
  audio.pause();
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
let stuck = false;
async function playCloud(show, into) {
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
    let joined = into < 2;
    widget.events.play.on(() => {
      if (!joined) { joined = true; widget.seek(into); }   // join part-way through
      stuck = false;
      setLoading(false);
      hiss.set(0);
      draw();
    });
    widget.events.progress.on((at, total) => { cloudAt = at; if (total) cloudLength = total; drawPosition(); });
    widget.events.ended.on(() => { if (set.on) tuneIn(); });
    widget.play();
    // Some browsers (iPad) won't let a page start Mixcloud's player by itself.
    setTimeout(() => { if (current?.show === show && loading) { stuck = true; setLoading(false); draw(); } }, 7000);
  } catch { failed = true; setLoading(false); draw(); }
}

function load(show, part, into) {
  current = { show, part };
  setLoading(true);
  failed = false;
  if (show.source === 'mixcloud') { audio.pause(); playCloud(show, into); return; }
  ejectCloud();
  audio.src = address(show, part);
  const start = () => {
    if (into > 1 && isFinite(audio.duration)) audio.currentTime = Math.min(into, Math.max(0, audio.duration - 2));
    audio.play().catch(() => stop());
  };
  if (into > 1) audio.addEventListener('loadedmetadata', start, { once: true });
  else start();
  audio.load();
}

// ---------- tuning ----------

function tuneIn() {
  const now = onAir(set.f);
  if (!now) { quiet(); ejectCloud(); current = null; setLoading(false); hiss.set(dial().includes(set.f) ? 0 : 1); draw(); return; }
  hiss.set(0);
  load(now.show, now.part, now.into);
  draw();
}

let settle = null;
function tuneTo(f, moving = false) {
  f = Math.min(MAX, Math.max(MIN, f));
  if (f === set.f && !moving) return;
  set.f = f;
  drawNeedle();
  draw();
  if (!set.on) return;
  // Off the station: hiss at once, then lock on when the needle rests.
  if (!(current && current.show.f === f)) { quiet(); setLoading(false); hiss.set(1); }
  clearTimeout(settle);
  settle = setTimeout(() => { if (set.on && !set.paused) tuneIn(); }, moving ? 350 : 200);
}

// The needle travels along the dial to a station.
let gliding = null;
function glide(target, direction) {
  clearInterval(gliding);
  gliding = null;
  if (target === set.f || matchMedia('(prefers-reduced-motion: reduce)').matches) { set.f = target; tuneTo(target, true); return; }
  direction ||= target > set.f ? 1 : -1;
  if (set.on) { quiet(); setLoading(false); hiss.set(1); }
  gliding = setInterval(() => {
    let f = set.f + direction * 2;
    if (f > MAX) f = MIN;
    if (f < MIN) f = MAX;
    const there = direction > 0 ? set.f < target && f >= target : set.f > target && f <= target;
    set.f = there ? target : f;
    if (there) { clearInterval(gliding); gliding = null; tuneTo(target, true); return; }
    drawNeedle();
    drawReadout();
  }, 14);
}

function seek(direction) {
  const all = dial();
  glide(direction > 0 ? all.find((f) => f > set.f) ?? all[0] : all.findLast((f) => f < set.f) ?? all.at(-1), direction);
}

// Let go of the dial anywhere and the needle carries on to the nearest station.
function snap() {
  const all = dial();
  if (all.length) glide(all.reduce((best, f) => (Math.abs(f - set.f) < Math.abs(best - set.f) ? f : best)));
}

// ---------- the keys ----------

function play() {
  hiss.start();
  startEngine();
  engine?.ctx.resume();
  const resume = set.on && set.paused && current;
  set.on = true;
  set.paused = false;
  if (resume && cloud) cloud.play();
  else if (resume) audio.play().catch(() => stop());   // carry on from where it was paused
  else tuneIn();                                   // join the broadcast where it is now
  draw();
}

function stop() {
  set.on = false;
  set.paused = false;
  quiet();
  setLoading(false);
  hiss.set(0);
  draw();
}

function pause() {
  if (!set.on) return;
  if (set.paused) { play(); return; }
  set.paused = true;
  quiet();
  setLoading(false);
  hiss.set(0);
  draw();
}

$('kPlay').onclick = play;
$('kStop').onclick = stop;
$('kPause').onclick = pause;
$('seekDown').onclick = () => seek(-1);
$('seekUp').onclick = () => seek(1);
$('swMode').onclick = () => {
  set.mono = !set.mono;
  $('swMode').setAttribute('aria-checked', set.mono);
  applySound();
};

audio.addEventListener('playing', () => { setLoading(false); hiss.set(0); draw(); });
audio.addEventListener('waiting', () => { if (set.on && !set.paused) setLoading(true); });
audio.addEventListener('ended', () => {
  if (!set.on) return;
  if (current && current.part < current.show.parts.length - 1) load(current.show, current.part + 1, 0);
  else tuneIn();
});
audio.addEventListener('error', () => { if (set.on && audio.src) { failed = true; setLoading(false); draw(); } });

// ---------- knobs ----------

const clamp = (v) => Math.min(1, Math.max(0, v));
function knob(el, start, onTurn, { centre = start, steps = 0, onRelease } = {}) {
  let value = start;
  let drag = null;
  const show = () => { el.style.transform = `rotate(${(value - 0.5) * 270}deg)`; };
  const turn = (v) => {
    v = clamp(v);
    if (steps) v = Math.round(v * steps) / steps;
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
knob($('knobBass'), set.bass, (v) => { set.bass = v; localStorage.setItem('boombox-bass', v); applySound(); });
knob($('knobTreble'), set.treble, (v) => { set.treble = v; localStorage.setItem('boombox-treble', v); applySound(); });
knob($('knobBalance'), set.balance, (v) => { set.balance = v; applySound(); });

// YEAR: eleven clicks, every year and then 1980 to 1989.
knob($('knobYear'), Math.max(0, YEARS.indexOf(set.year)) / 10, (v) => {
  set.year = YEARS[Math.round(v * 10)];
  localStorage.setItem('boombox-year', set.year);
  draw();
}, { centre: 0, steps: 10, onRelease: () => { if (set.on && !set.paused) tuneIn(); } });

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
  const known = current && length();
  position.set(known ? place() / length() : 0);
  $('posText').textContent = known ? clock(place()) : '';
}
audio.addEventListener('timeupdate', drawPosition);
audio.addEventListener('seeking', () => { if (set.on && !set.paused) setLoading(true); });
audio.addEventListener('seeked', () => { if (!audio.paused && audio.readyState > 2) setLoading(false); });

// ---------- the tuner ----------

const band = $('band');
function drawNeedle() {
  const marks = $('marks');
  $('needle').style.left = marks.offsetLeft + ((set.f - MIN) / (MAX - MIN)) * marks.clientWidth + 'px';
  band.setAttribute('aria-valuenow', (set.f / 10).toFixed(1));
}
function frequencyAt(clientX) {
  const scale = $('marks').getBoundingClientRect();
  return Math.round(MIN + ((clientX - scale.left) / scale.width) * (MAX - MIN));
}
{
  for (let mhz = 88; mhz <= 108; mhz += 4) {
    const n = document.createElement('span');
    n.textContent = mhz;
    n.style.left = ((mhz * 10 - MIN) / (MAX - MIN)) * 100 + '%';
    $('fmNums').append(n);
  }
  for (const f of stations.keys()) {
    const mark = document.createElement('i');
    if (f === HOME) mark.className = 'home';
    mark.style.left = ((f - MIN) / (MAX - MIN)) * 100 + '%';
    $('marks').append(mark);
  }
  let dragging = false;
  band.addEventListener('pointerdown', (e) => { clearInterval(gliding); dragging = true; band.setPointerCapture(e.pointerId); tuneTo(frequencyAt(e.clientX), true); });
  band.addEventListener('pointermove', (e) => { if (dragging) tuneTo(frequencyAt(e.clientX), true); });
  const letGo = () => { if (dragging) { dragging = false; snap(); } };
  band.addEventListener('pointerup', letGo);
  band.addEventListener('pointercancel', letGo);

  // The knob on the side of the set.
  let grip = null;
  const tune = $('tune');
  tune.addEventListener('pointerdown', (e) => { clearInterval(gliding); grip = { y: e.clientY, from: set.f }; tune.setPointerCapture(e.pointerId); });
  tune.addEventListener('pointermove', (e) => { if (grip) tuneTo(Math.round(grip.from + (grip.y - e.clientY) / 3), true); });
  const drop = () => { if (grip) { grip = null; snap(); } };
  tune.addEventListener('pointerup', drop);
  tune.addEventListener('pointercancel', drop);
}

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.matches?.('input, select, textarea, .knob')) return;
  const keys = {
    ArrowLeft: () => seek(-1),
    ArrowRight: () => seek(1),
    ' ': () => (set.on && !set.paused ? pause() : play()),
  };
  if (!keys[e.key] || (e.key === ' ' && e.target.matches?.('button, a'))) return;
  e.preventDefault();
  keys[e.key]();
});
window.addEventListener('resize', drawNeedle);

// ---------- drawing ----------

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// One button per station.
function drawPresets() {
  const row = $('presets');
  row.replaceChildren();
  for (const f of dial()) {
    const b = document.createElement('button');
    b.dataset.f = f;
    b.append(el('b', null, (f / 10).toFixed(1)), el('span', null, nameOf(stations.get(f)[0].station)));
    b.onclick = () => glide(f);
    row.append(b);
  }
}

// The display on the set: where the needle is, whose station, who is on.
function drawReadout() {
  const here = dial().includes(set.f) ? stations.get(set.f)[0].station : null;
  const show = onAir(set.f)?.show;
  $('roFreq').textContent = (set.f / 10).toFixed(1);
  $('roName').textContent = here ? nameOf(here) : '';
  $('roNow').textContent = show ? (show.dj || show.title) : here ? `Nothing from ${set.year}` : '';
  $('roDate').textContent = failed && set.on ? 'This tape is not answering'
    : stuck && set.on ? 'Press play on the Mixcloud bar below'
    : show ? longDate(show) + (show.source === 'mixcloud' ? ' · Mixcloud' : '') : '';
  for (const b of $('presets').children) {
    const f = Number(b.dataset.f);
    b.setAttribute('aria-pressed', f === set.f);
    b.classList.toggle('empty', !pool(f).length);
  }
}

function draw() {
  const rolling = set.on && !set.paused;
  const show = onAir(set.f)?.show;
  $('kPlay').setAttribute('aria-pressed', set.on);
  $('kPause').setAttribute('aria-pressed', set.paused);
  box.classList.toggle('rolling', rolling && !!show);
  document.body.classList.toggle('on', rolling && !!show);
  $('yearText').textContent = set.year || 'All';
  drawReadout();

  // The cassette in the door carries the show that is on.
  $('cassette').hidden = !show;
  if (show) {
    $('tapeWho').textContent = show.dj || show.title;
    $('tapeWhen').textContent = longDate(show);
  }
  drawPosition();

  // Lock screen and car display.
  if (set.on && show && 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: show.dj || show.title,
      artist: `${show.station} · ${longDate(show)}`,
      album: show.title,
      artwork: [{ src: 'icon.png', sizes: '512x512', type: 'image/png' }],
    });
    navigator.mediaSession.setActionHandler('play', play);
    navigator.mediaSession.setActionHandler('pause', pause);
  }
}

function setOnly(on) {
  set.only = on;
  localStorage.setItem('kiss-only', on ? '1' : '0');
  $('only').setAttribute('aria-pressed', on);
  box.classList.toggle('only', on);
  drawPresets();
  if (on && set.f !== HOME) glide(HOME);
  else draw();
}
$('only').onclick = () => setOnly(!set.only);
$('only').setAttribute('aria-pressed', set.only);
box.classList.toggle('only', set.only);

applySound();
drawPresets();
drawNeedle();
draw();
document.fonts?.ready.then(drawNeedle);
// Keep the display honest while nobody is listening.
setInterval(() => { if (!set.on) draw(); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !set.on) draw(); });
