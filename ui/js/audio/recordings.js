// Length in seconds of the loop inside each file in ui/sounds. The files run a
// little past it, repeating their opening, because MP3 pads both ends with
// silence that would otherwise be heard at every turn.
export const RECORDINGS = {
  rain: 40,
  fire: 76,
  stream: 70,
  waves: 76,
  wind: 70,
  birds: 74,
  night: 44.0083,
  cafe: 76,
  train: 34,
};

export const LOOP_START = 0.25;
