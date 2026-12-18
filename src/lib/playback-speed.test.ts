import { describe, expect, it } from "vitest";

import {
  DEFAULT_SPEED_INDEX,
  PLAYBACK_SPEEDS,
  nearestSpeedIndex,
  speedAtIndex,
  speedLabel,
} from "./playback-speed";

describe("playback speed snap points", () => {
  it("contains the exact requested snap points", () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([
      0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8,
    ]);
    expect(PLAYBACK_SPEEDS[DEFAULT_SPEED_INDEX]).toBe(1);
  });

  it("maps slider indices to exact speeds and clamps out-of-range input", () => {
    expect(speedAtIndex(0)).toBe(0.25);
    expect(speedAtIndex(7)).toBe(2);
    expect(speedAtIndex(PLAYBACK_SPEEDS.length - 1)).toBe(8);
    expect(speedAtIndex(-5)).toBe(0.25);
    expect(speedAtIndex(99)).toBe(8);
  });

  it("finds the closest snap point and labels it with the multiplication sign", () => {
    expect(nearestSpeedIndex(1.1)).toBe(DEFAULT_SPEED_INDEX);
    expect(nearestSpeedIndex(2.4)).toBe(8);
    expect(nearestSpeedIndex(7.9)).toBe(PLAYBACK_SPEEDS.length - 1);
    expect(speedLabel(1.25)).toBe("1.25×");
  });
});
