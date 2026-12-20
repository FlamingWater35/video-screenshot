import { describe, expect, it } from "vitest";

import {
  CACHE_BUDGETS,
  SEEK_LONG_SECONDS,
  SEEK_SHORT_SECONDS,
  cacheBudgetFor,
  debounceDelayMs,
  effectiveCacheProfile,
  frameStepDeltaSeconds,
  normalizeCacheProfile,
  normalizeRenderPath,
} from "./performance";

describe("performance preferences", () => {
  it("normalizes unknown persisted values to auto", () => {
    expect(normalizeRenderPath("d3d11")).toBe("d3d11");
    expect(normalizeRenderPath("opengl")).toBe("opengl");
    expect(normalizeRenderPath("metal")).toBe("auto");
    expect(normalizeCacheProfile("minimal")).toBe("minimal");
    expect(normalizeCacheProfile("giant")).toBe("auto");
  });

  it("picks a cache profile from installed memory", () => {
    expect(effectiveCacheProfile("auto", 4 * 1024)).toBe("minimal");
    expect(effectiveCacheProfile("auto", 8 * 1024)).toBe("minimal");
    expect(effectiveCacheProfile("auto", 12 * 1024)).toBe("balanced");
    expect(effectiveCacheProfile("auto", 32 * 1024)).toBe("generous");
    expect(effectiveCacheProfile("auto", null)).toBe("balanced");
  });

  it("keeps explicit cache overrides and maps them to the shared budgets", () => {
    expect(effectiveCacheProfile("minimal", 32 * 1024)).toBe("minimal");
    expect(cacheBudgetFor("auto", 32 * 1024)).toEqual(CACHE_BUDGETS.generous);
    expect(cacheBudgetFor("auto", null)).toEqual(CACHE_BUDGETS.balanced);
  });

  it("adapts preview debounce to measured seek latency", () => {
    expect(debounceDelayMs(null)).toBe(24);
    expect(debounceDelayMs(45)).toBe(12);
    expect(debounceDelayMs(120)).toBe(32);
    expect(debounceDelayMs(400)).toBe(64);
  });

  it("uses the fixed short and long seek intervals", () => {
    expect(SEEK_SHORT_SECONDS).toBe(5);
    expect(SEEK_LONG_SECONDS).toBe(30);
  });

  it("uses a relative backward seek only where the frame duration is reliable", () => {
    const cfr = { fps: 25, isVfr: false };
    const vfr = { fps: 25, isVfr: true };
    expect(frameStepDeltaSeconds(1, cfr)).toBeNull();
    expect(frameStepDeltaSeconds(-1, cfr)).toBeCloseTo(-0.04);
    expect(frameStepDeltaSeconds(-1, vfr)).toBeNull();
    expect(frameStepDeltaSeconds(-1, { fps: null, isVfr: false })).toBeNull();
  });
});
