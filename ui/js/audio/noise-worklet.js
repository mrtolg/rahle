// Scales bring both kinds to about -16.5 dBFS RMS (0.15) so switching does not jump.
// Output 0: pink noise, output 1: brown noise. Both stereo, each channel with
// its own state and random stream. A kind is only generated while enabled
// through the port, so an unused one costs nothing.

const PINK_SCALE = 0.089;
const BROWN_SCALE = 2.64;
const BROWN_LEAK = 1 / 1.02;
const BROWN_DRIVE = 0.02 / 1.02;
const DC_R = 0.9995;

const channelState = () => ({
  b0: 0, b1: 0, b2: 0, b3: 0, b4: 0, b5: 0, b6: 0,
  brown: 0,
  dcInX: 0, dcInY: 0,
});

class RahleNoise extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pink = false;
    this.brown = false;
    this.pinkState = [channelState(), channelState()];
    this.brownState = [channelState(), channelState()];
    this.port.onmessage = ({ data }) => {
      this.pink = !!data.pink;
      this.brown = !!data.brown;
    };
  }

  process(_inputs, outputs) {
    const [pinkOut, brownOut] = outputs;
    if (this.pink) {
      for (let c = 0; c < pinkOut.length; c++) fillPink(this.pinkState[c], pinkOut[c]);
    }
    if (this.brown) {
      for (let c = 0; c < brownOut.length; c++) fillBrown(this.brownState[c], brownOut[c]);
    }
    return true;
  }
}

// Paul Kellet's "economy" pink filter (musicdsp.org), fed with uniform white noise.
function fillPink(s, out) {
  let { b0, b1, b2, b3, b4, b5, b6, dcInX, dcInY } = s;
  for (let i = 0; i < out.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const x = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    dcInY = x - dcInX + DC_R * dcInY;
    dcInX = x;
    out[i] = Math.max(-1, Math.min(1, dcInY * PINK_SCALE));
  }
  Object.assign(s, { b0, b1, b2, b3, b4, b5, b6, dcInX, dcInY });
}

function fillBrown(s, out) {
  let { brown, dcInX, dcInY } = s;
  for (let i = 0; i < out.length; i++) {
    const w = Math.random() * 2 - 1;
    brown = brown * BROWN_LEAK + w * BROWN_DRIVE;
    dcInY = brown - dcInX + DC_R * dcInY;
    dcInX = brown;
    out[i] = Math.max(-1, Math.min(1, dcInY * BROWN_SCALE));
  }
  Object.assign(s, { brown, dcInX, dcInY });
}

registerProcessor('rahle-noise', RahleNoise);
