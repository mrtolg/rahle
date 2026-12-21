const KINDS = ['off', 'brown', 'pink', 'rain'];
const FADE = 0.3;
const CROSSFADE = 1.5;
const DUCK_LEVEL = 0.35;
const RAIN_BED_GAIN = 1.1;
const DROP_LOOKAHEAD = 1.2;
const DROP_TICK_MS = 300;
const DROPS_PER_SECOND = 6;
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
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function ramp(param, value, seconds, now) {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  param.linearRampToValueAtTime(value, now + seconds);
}

export function createAmbience() {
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
  let dropTimer = 0;
  let nextDrop = 0;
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
      bed: gain(0),
      drops: gain(0),
      duck: gain(ducked ? DUCK_LEVEL : 1),
      volume: gain(volumeCurve(volume)),
      master: gain(1),
    };
    // Gentle band-limited rain bed taken from the pink output.
    g.bedHP = c.createBiquadFilter();
    g.bedHP.type = 'highpass';
    g.bedHP.frequency.value = 280;
    g.bedHP.Q.value = 0.6;
    g.bedLP = c.createBiquadFilter();
    g.bedLP.type = 'lowpass';
    g.bedLP.frequency.value = 7500;
    g.bedLP.Q.value = 0.5;
    g.bedShelf = c.createBiquadFilter();
    g.bedShelf.type = 'highshelf';
    g.bedShelf.frequency.value = 2500;
    g.bedShelf.gain.value = 4;
    g.bedHP.connect(g.bedLP).connect(g.bedShelf).connect(g.bed);

    for (const k of ['brown', 'pink', 'bed', 'drops']) g[k].connect(g.duck);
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
      noiseNode.connect(g.bedHP, 0);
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

  function scheduleDrops() {
    if (!ctx || ctx.state !== 'running' || appliedKind !== 'rain') return;
    const horizon = ctx.currentTime + DROP_LOOKAHEAD;
    if (nextDrop < ctx.currentTime) nextDrop = ctx.currentTime;
    while (nextDrop < horizon) {
      droplet(nextDrop);
      nextDrop += -Math.log(1 - Math.random()) / DROPS_PER_SECOND;
    }
  }

  function droplet(t) {
    const c = ctx;
    const osc = c.createOscillator();
    const env = c.createGain();
    const pan = c.createStereoPanner();
    const f = Math.exp(rand(Math.log(1600), Math.log(5200)));
    const len = rand(0.025, 0.08);
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(f * rand(1.15, 1.5), t + len * 0.6);
    pan.pan.value = rand(-0.8, 0.8);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(rand(0.015, 0.06), t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(env).connect(pan).connect(g.drops);
    osc.start(t);
    osc.stop(t + len + 0.02);
    osc.onended = () => pan.disconnect();
  }

  function startDrops() {
    if (dropTimer) return;
    nextDrop = 0;
    scheduleDrops();
    dropTimer = setInterval(scheduleDrops, DROP_TICK_MS);
  }

  function stopDrops() {
    clearInterval(dropTimer);
    dropTimer = 0;
  }

  function applyKind() {
    const c = ctx;
    if (!c || stopped) return;
    const now = c.currentTime;
    const dur = appliedKind === 'off' ? FADE : CROSSFADE;
    const prev = appliedKind;
    appliedKind = kind;
    const wantPink = kind === 'pink' || kind === 'rain';
    const prevPink = prev === 'pink' || prev === 'rain';
    sendFlags(wantPink || prevPink, kind === 'brown' || prev === 'brown');
    ramp(g.brown.gain, kind === 'brown' ? 1 : 0, dur, now);
    ramp(g.pink.gain, kind === 'pink' ? 1 : 0, dur, now);
    ramp(g.bed.gain, kind === 'rain' ? RAIN_BED_GAIN : 0, dur, now);
    ramp(g.drops.gain, kind === 'rain' ? 1 : 0, dur, now);
    if (kind === 'rain') startDrops();
    else stopDrops();
    clearTimeout(flagTimer);
    flagTimer = setTimeout(() => sendFlags(wantPink, kind === 'brown'), (dur + 0.2) * 1000);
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
      stopDrops();
      clearTimeout(flagTimer);
      for (const k of ['brown', 'pink', 'bed', 'drops']) ramp(g[k].gain, 0, FADE, now);
      offTimer = setTimeout(() => {
        if (mine !== epoch) return;
        sendFlags(false, false);
        dropNoise();
        maybeSuspend();
      }, (FADE + 0.15) * 1000);
      return;
    }

    const c = ensureContext();
    if (!c) return;
    clearTimeout(idleTimer);
    wake(c);
    ensureNoise(c).then((ok) => {
      if (ok && mine === epoch && c === ctx) applyKind();
    });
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
    stopDrops();
    disarm();
    chimeBusyUntil = 0;
    ctx = null;
    g = null;
    noiseNode = null;
    moduleReady = null;
    if (!old) return;
    old.onstatechange = null;
    ramp(oldGraph.master.gain, 0, FADE, old.currentTime);
    setTimeout(() => old.close().catch(() => {}), (FADE + 0.1) * 1000);
  }

  return { setKind, setVolume, duck, chime, stop };
}
