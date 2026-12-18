/**
 * Playback-speed snap points. The list is deliberately denser below 2× and
 * continues in half-step increments up to the engine's 8× limit.
 */
export const PLAYBACK_SPEEDS = [
  0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8,
] as const;

export const DEFAULT_SPEED_INDEX = PLAYBACK_SPEEDS.indexOf(1);

export function speedLabel(speed: number): string {
  return `${speed}×`;
}

/** Closest snap point index for a speed value (the first one wins ties). */
export function nearestSpeedIndex(speed: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < PLAYBACK_SPEEDS.length; index += 1) {
    const distance = Math.abs(PLAYBACK_SPEEDS[index] - speed);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}

export function speedAtIndex(index: number): number {
  const safe = Math.min(Math.max(Math.round(index), 0), PLAYBACK_SPEEDS.length - 1);
  return PLAYBACK_SPEEDS[safe];
}
