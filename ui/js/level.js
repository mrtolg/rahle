const STEP = 0.05;

/** One step up (1) or down (-1), kept on the grid so the saved number stays short. */
export function stepLevel(level, direction) {
  const steps = Math.round(level / STEP) + direction;
  return Math.min(1, Math.max(0, Math.round(steps * STEP * 100) / 100));
}

export const levelText = (level) => `%${Math.round(level * 100)}`;
