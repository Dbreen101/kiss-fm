// The hiss between stations, made in the browser. No sound file.

export function createStatic() {
  let ctx = null, gain = null;
  let level = 0;      // 0 = locked on a station, 1 = between stations
  let volume = 0.8;
  let enabled = true;
  const LOUDEST = 0.09;

  function start() {
    if (ctx) { ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    // Two seconds of pink-ish noise, looped.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.0990460;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.25;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const high = ctx.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 500;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 7000;

    gain = ctx.createGain();
    gain.gain.value = 0;
    noise.connect(high).connect(low).connect(gain).connect(ctx.destination);
    noise.start();
    apply();
  }

  function apply() {
    if (!gain) return;
    const target = enabled ? level * volume * LOUDEST : 0;
    gain.gain.setTargetAtTime(target, ctx.currentTime, level ? 0.05 : 0.25);
  }

  return {
    start,
    stop() { if (ctx) ctx.suspend(); },
    set(l) { level = l; apply(); },
    setVolume(v) { volume = v; apply(); },
    setEnabled(on) { enabled = on; apply(); },
  };
}
