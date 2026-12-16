import { describe, expect, it } from "vitest";

import {
  CACHE_BUDGETS,
  cacheBudgetFor,
  debounceDelayMs,
  effectiveCacheProfile,
  normalizeCacheProfile,
  normalizeDebounceMode,
  normalizeRenderPath,
} from "./performance";

describe("performance preferences", () => {
  it("normalizes unknown persisted values to auto", () => {
    expect(normalizeRenderPath("d3d11")).toBe("d3d11");
    expect(normalizeRenderPath("opengl")).toBe("opengl");
    expect(normalizeRenderPath("metal")).toBe("auto");
    expect(normalizeCacheProfile("minimal")).toBe("minimal");
    expect(normalizeCacheProfile("giant")).toBe("auto");
    expect(normalizeDebounceMode("smooth")).toBe("smooth");
    expect(normalizeDebounceMode("turbo")).toBe("auto");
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

  it("adapts auto debounce to measured seek latency", () => {
    expect(debounceDelayMs("instant", 500)).toBe(0);
    expect(debounceDelayMs("balanced", 20)).toBe(40);
    expect(debounceDelayMs("smooth", 20)).toBe(80);
    expect(debounceDelayMs("auto", null)).toBe(24);
    expect(debounceDelayMs("auto", 45)).toBe(12);
    expect(debounceDelayMs("auto", 120)).toBe(32);
    expect(debounceDelayMs("auto", 400)).toBe(64);
  });
});
