import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAmbience } from './audio/engine.js';

class Param {
  constructor(value) { this.value = value; }
  cancelScheduledValues() {}
  setValueAtTime() {}
  linearRampToValueAtTime(value) { this.value = value; }
}

class Sound {
  connect(next) { return next; }
  disconnect() {}
}

/** An audio context that knows which recordings play and can't decode the ones in `broken`. */
function fakeAudio(broken) {
  const playing = new Set();
  globalThis.fetch = async (url) => ({ ok: true, arrayBuffer: async () => String(url).match(/(\w+)\.mp3/)[1] });
  globalThis.AudioContext = class {
    state = 'running';
    currentTime = 0;
    audioWorklet = { addModule: async () => { throw new Error('no worklet'); } };
    async resume() {}
    async suspend() {}
    createGain() { return Object.assign(new Sound(), { gain: new Param(1) }); }
    createBufferSource() {
      return Object.assign(new Sound(), {
        start() { playing.add(this.buffer); },
        stop() { playing.delete(this.buffer); },
      });
    }
    async decodeAudioData(name) {
      if (broken.includes(name)) throw new Error('Unable to decode audio data');
      return name;
    }
  };
  return playing;
}

const settle = () => new Promise(setImmediate);

for (const [what, kind] of [['a recording that cannot be decoded', 'fire'], ['noise that cannot be generated', 'brown']]) {
  test(`${what} leaves silence, not the sound before it, and says so`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(console, 'warn', () => {});
    const playing = fakeAudio(['fire']);
    const onFail = t.mock.fn();
    const audio = createAmbience(onFail);

    audio.setKind('rain');
    await settle();
    assert.deepEqual([...playing], ['rain']);
    assert.equal(onFail.mock.callCount(), 0);

    audio.setKind(kind);
    await settle();
    assert.deepEqual([...playing], []);
    assert.equal(onFail.mock.callCount(), 1);
  });
}

test('a recording that fails after another was picked changes nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const playing = fakeAudio(['fire']);
  const onFail = t.mock.fn();
  const audio = createAmbience(onFail);
  audio.setKind('fire');
  audio.setKind('rain');
  await settle();
  assert.deepEqual([...playing], ['rain']);
  assert.equal(onFail.mock.callCount(), 0);
});
