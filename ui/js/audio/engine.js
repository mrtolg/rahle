import { LOOP_START, RECORDINGS } from './recordings.js';

const NOISES = ['brown', 'pink'];
const KINDS = ['off', ...NOISES, ...Object.keys(RECORDINGS)];
const FADE = 0.3;
const CROSSFADE = 1.5;
const DUCK_LEVEL = 0.35;
// Brings the generated noise down to the loudness of the recordings.
const NOISE_LEVEL = 0.6;
const CHIME_PEAK = 0.075;
const CHIME_DECAY = 1.2;
const E5 = 659.26, A5 = 880, CS6 = 1108.73, E6 = 1318.51;
// Each cue is a few notes of the same bell: [frequency, delay in s, level].
// A phase ends on a rising fifth; pausing answers with the same fifth falling,
// resuming lifts it back, and a reset runs down the whole chord.
const CUES = {
  end: { decay: CHIME_DECAY, notes: [[A5, 0, 1], [E6, 0.17, 0.8]] },
  pause: { decay: 0.7, notes: [[E6, 0, 0.6], [A5, 0.13, 0.7]] },
  resume: { decay: 0.7, notes: [[A5, 0, 0.6], [CS6, 0.13, 0.6]] },
  reset: { decay: 0.8, notes: [[E6, 0, 0.55], [CS6, 0.1, 0.55], [A5, 0.2, 0.6], [E5, 0.3, 0.65]] },
};

const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

function ramp(param, value, seconds, now) {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + seconds);
}

/** `onFail` is called when a sound cannot be played; nothing plays then. */
export function createAmbience(onFail) {
  let kind = 'off';
  let volume = 0.5;
  let ducked = false;
  let stopped = false;

  let ctx = null;
  let g = null;
  let noiseNode = null;
  let moduleReady = null;
  let appliedKind = 'off';
  let epoch = 0;
  let offTimer = 0;
  let flagTimer = 0;
  let tape = null;
  let loaded = null;
  let idleTimer = 0;
  let chimeBusyUntil = 0;
  let armed = false;

  const volumeCurve = (v) => v * v;

  function ensureContext() {
    if (ctx) return ctx;
    const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Ctor) return null;
    try {
      ctx = new Ctor({ latencyHint: 'playback' });
    } catch {
      return null;
    }
    const c = ctx;
    const gain = (value) => makeGain(c, value);
    g = {
      brown: gain(0),
      pink: gain(0),
      duck: gain(ducked ? DUCK_LEVEL : 1),
      volume: gain(volumeCurve(volume)),
      master: gain(1),
    };
    for (const k of NOISES) g[k].connect(g.duck);
    g.duck.connect(g.volume).connect(g.master).connect(c.destination);

    c.onstatechange = () => {
      if (c.state === 'running') disarm();
    };
    return c;
  }

  function makeGain(c, value) {
    const node = c.createGain();
    node.gain.value = value;
    return node;
  }

  function onGesture() {
    disarm();
    ctx?.resume().catch(() => {});
  }

  function arm() {
    if (armed) return;
    armed = true;
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
  }

  function disarm() {
    if (!armed) return;
    armed = false;
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  }

  function wake(c) {
    if (c.state === 'running') return;
    c.resume().catch(() => {});
    if (c.state !== 'running') arm();
  }

  function ensureNoise(c) {
    if (noiseNode) return Promise.resolve(true);
    moduleReady ??= c.audioWorklet
      .addModule(new URL('./noise-worklet.js', import.meta.url))
      .then(() => true, () => {
        moduleReady = null;
        return false;
      });
    return moduleReady.then((ok) => {
      if (!ok || c !== ctx || noiseNode) return ok && c === ctx;
      noiseNode = new AudioWorkletNode(c, 'rahle-noise', {
        numberOfInputs: 0,
        numberOfOutputs: 2,
        outputChannelCount: [2, 2],
      });
      noiseNode.connect(g.pink, 0);
      noiseNode.connect(g.brown, 1);
      return true;
    });
  }

  function dropNoise() {
    if (!noiseNode) return;
    noiseNode.disconnect();
    noiseNode.port.onmessage = null;
    noiseNode = null;
  }

  function sendFlags(pink, brown) {
    noiseNode?.port.postMessage({ pink, brown });
  }

  /** The decoded recording. Only the latest one is kept: a minute of audio takes about 25 MB. */
  function load(name) {
    if (loaded?.name === name) return loaded.buffer;
    const buffer = fetch(new URL(`../../sounds/${name}.mp3`, import.meta.url))
      .then((res) => {
        if (!res.ok) throw new Error(`${name}.mp3: ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data));
    const mine = { name, buffer };
    loaded = mine;
    buffer.catch(() => {
      if (loaded === mine) loaded = null;
    });
    return buffer;
  }

  function startTape(name, buffer, seconds) {
    const length = RECORDINGS[name];
    const source = ctx.createBufferSource();
    const gain = makeGain(ctx, 0);
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = LOOP_START;
    source.loopEnd = LOOP_START + length;
    source.connect(gain).connect(g.duck);
    // Not from the top every time, or each session would open with the same crackle.
    source.start(0, LOOP_START + Math.random() * length);
    ramp(gain.gain, 1, seconds, ctx.currentTime);
    tape = { source, gain };
  }

  function dropTape(seconds) {
    if (!tape) return;
    const { source, gain } = tape;
    tape = null;
    ramp(gain.gain, 0, seconds, ctx.currentTime);
    source.onended = () => gain.disconnect();
    source.stop(ctx.currentTime + seconds + 0.05);
  }

  function applyKind(buffer) {
    const c = ctx;
    if (!c || stopped) return;
    const now = c.currentTime;
    const dur = appliedKind === 'off' ? FADE : CROSSFADE;
    const prev = appliedKind;
    appliedKind = kind;
    sendFlags([kind, prev].includes('pink'), [kind, prev].includes('brown'));
    for (const k of NOISES) ramp(g[k].gain, kind === k ? NOISE_LEVEL : 0, dur, now);
    dropTape(dur);
    if (buffer) startTape(kind, buffer, dur);
    clearTimeout(flagTimer);
    flagTimer = setTimeout(() => sendFlags(kind === 'pink', kind === 'brown'), (dur + 0.2) * 1000);
  }

  function maybeSuspend() {
    clearTimeout(idleTimer);
    if (!ctx || stopped || kind !== 'off') return;
    const wait = chimeBusyUntil - performance.now();
    if (wait > 0) {
      idleTimer = setTimeout(maybeSuspend, wait + 50);
      return;
    }
    ctx.suspend().catch(() => {});
  }

  function setKind(next) {
    if (!KINDS.includes(next)) return;
    stopped = false;
    kind = next;
    const mine = ++epoch;
    clearTimeout(offTimer);

    if (next === 'off') {
      if (!ctx) return;
      const now = ctx.currentTime;
      appliedKind = 'off';
      clearTimeout(flagTimer);
      for (const k of NOISES) ramp(g[k].gain, 0, FADE, now);
      dropTape(FADE);
      offTimer = setTimeout(() => {
        if (mine !== epoch) return;
        sendFlags(false, false);
        dropNoise();
        loaded = null;
        maybeSuspend();
      }, (FADE + 0.15) * 1000);
      return;
    }

    const c = ensureContext();
    if (!c) return;
    clearTimeout(idleTimer);
    wake(c);
    const current = () => mine === epoch && c === ctx;
    const fail = () => {
      if (!current()) return;
      setKind('off');
      onFail();
    };
    if (NOISES.includes(next)) {
      ensureNoise(c).then((ok) => { if (!ok) fail(); else if (current()) applyKind(); });
    } else {
      load(next).then((buffer) => { if (current()) applyKind(buffer); }, (err) => { console.warn('ses', err); fail(); });
    }
  }

  function setVolume(v) {
    volume = clamp01(v);
    if (!ctx || stopped) return;
    ramp(g.volume.gain, volumeCurve(volume), FADE, ctx.currentTime);
  }

  function duck(on) {
    ducked = !!on;
    if (!ctx || stopped) return;
    ramp(g.duck.gain, ducked ? DUCK_LEVEL : 1, FADE, ctx.currentTime);
  }

  function chime(name = 'end') {
    const cue = CUES[name];
    if (stopped || !cue) return;
    const c = ensureContext();
    if (!c) return;
    const asked = performance.now();
    const play = () => {
      // A resume that waited for a gesture must not ring minutes late.
      if (c !== ctx || stopped || performance.now() - asked > 1500) return;
      const t0 = c.currentTime + 0.02;
      for (const [freq, delay, level] of cue.notes) bell(c, freq, t0 + delay, CHIME_PEAK * level, cue.decay);
      // Never shorten a wait that a longer cue has already asked for.
      chimeBusyUntil = Math.max(chimeBusyUntil, performance.now() + (cue.decay + 0.8) * 1000);
      if (kind === 'off') {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(maybeSuspend, chimeBusyUntil - performance.now() + 50);
      }
    };
    if (c.state === 'running') {
      play();
    } else {
      c.resume().then(play, () => {});
      if (c.state !== 'running') arm();
    }
  }

  // A sine with a quiet triangle an octave up, which adds a little bell color.
  function bell(c, freq, t, peak, decay) {
    const env = c.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    env.connect(g.master);
    for (const [type, mult, level] of [['sine', 1, 1], ['triangle', 2, 0.18]]) {
      const osc = c.createOscillator();
      const amp = makeGain(c, level);
      osc.type = type;
      osc.frequency.value = freq * mult;
      osc.connect(amp).connect(env);
      osc.start(t);
      osc.stop(t + decay + 0.05);
      osc.onended = () => amp.disconnect();
    }
    setTimeout(() => env.disconnect(), (decay + 0.3) * 1000 + (t - c.currentTime) * 1000);
  }

  function stop() {
    if (stopped && !ctx) return;
    const old = ctx;
    const oldGraph = g;
    stopped = true;
    epoch++;
    kind = 'off';
    appliedKind = 'off';
    for (const t of [offTimer, flagTimer, idleTimer]) clearTimeout(t);
    disarm();
    chimeBusyUntil = 0;
    ctx = null;
    g = null;
    noiseNode = null;
    moduleReady = null;
    tape = null;
    loaded = null;
    if (!old) return;
    old.onstatechange = null;
    ramp(oldGraph.master.gain, 0, FADE, old.currentTime);
    setTimeout(() => old.close().catch(() => {}), (FADE + 0.1) * 1000);
  }

  return { setKind, setVolume, duck, chime, stop };
}
