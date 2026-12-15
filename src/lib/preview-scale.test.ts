import { describe, expect, it } from "vitest";

import {
  AutoPreviewMonitor,
  normalizePreviewScale,
  PREVIEW_SCALE_OPTIONS,
  previewPercentFor,
  UPSCALE_COOLDOWN_MS,
} from "./preview-scale";

describe("preview scale modes", () => {
  it("offers auto and the three viewport percentages", () => {
    expect(PREVIEW_SCALE_OPTIONS.map((option) => option.value)).toEqual([
      "auto",
      "100",
      "80",
      "60",
    ]);
    expect(PREVIEW_SCALE_OPTIONS.map((option) => option.label)).toEqual([
      "Auto",
      "100%",
      "80%",
      "60%",
    ]);
  });

  it("migrates legacy fixed-width modes and rejects unknown values", () => {
    expect(normalizePreviewScale("native")).toBe("auto");
    expect(normalizePreviewScale("1080")).toBe("auto");
    expect(normalizePreviewScale("720")).toBe("auto");
    expect(normalizePreviewScale(undefined)).toBe("auto");
    expect(normalizePreviewScale("auto")).toBe("auto");
    expect(normalizePreviewScale("100")).toBe("100");
    expect(normalizePreviewScale("80")).toBe("80");
    expect(normalizePreviewScale("60")).toBe("60");
  });

  it("uses the explicit percentage over the auto one", () => {
    expect(previewPercentFor("100", 60)).toBe(100);
    expect(previewPercentFor("80", 100)).toBe(80);
    expect(previewPercentFor("60", 100)).toBe(60);
    expect(previewPercentFor("auto", 100)).toBe(100);
    expect(previewPercentFor("auto", 80)).toBe(80);
    expect(previewPercentFor("auto", 60)).toBe(60);
  });
});

describe("auto preview monitor", () => {
  it("steps down after three consecutive slow seeks with a cooldown", () => {
    const monitor = new AutoPreviewMonitor();
    expect(monitor.report(200, 1_000)).toBe(100);
    expect(monitor.report(200, 1_100)).toBe(100);
    expect(monitor.report(200, 1_200)).toBe(80);

    // Still slow, but the cooldown blocks an immediate second step.
    expect(monitor.report(200, 1_300)).toBe(80);
    expect(monitor.report(200, 1_400)).toBe(80);
    // The third slow seek after the cooldown reaches the next step.
    expect(monitor.report(200, 2_700)).toBe(60);
    // 60% is the floor.
    expect(monitor.report(200, 5_000)).toBe(60);
  });

  it("steps back up after a long run of fast seeks and the upscale cooldown", () => {
    const monitor = new AutoPreviewMonitor();
    for (let i = 0; i < 3; i += 1) monitor.report(200, i * 100);
    expect(monitor.percent).toBe(80);
    for (let i = 0; i < 3; i += 1) monitor.report(200, 2_000 + i * 100);
    expect(monitor.percent).toBe(60);

    const changeAt = 2_200;
    const sampleAt = (index: number) => changeAt + 300 * (index + 1);
    for (let i = 0; i < 19; i += 1) monitor.report(10, sampleAt(i));
    expect(monitor.percent).toBe(60);
    expect(monitor.report(10, sampleAt(19))).toBe(80);
    expect(monitor.report(10, sampleAt(19) + UPSCALE_COOLDOWN_MS)).toBe(80);
  });

  it("resets streaks on medium seeks", () => {
    const monitor = new AutoPreviewMonitor();
    monitor.report(200, 0);
    monitor.report(200, 100);
    expect(monitor.report(80, 200)).toBe(100);
    monitor.report(200, 300);
    monitor.report(200, 400);
    expect(monitor.report(200, 500)).toBe(80);
  });

  it("resets to 100% and clears the last latency", () => {
    const monitor = new AutoPreviewMonitor();
    monitor.report(200, 0);
    monitor.report(200, 100);
    monitor.report(200, 200);
    expect(monitor.percent).toBe(80);
    expect(monitor.lastLatencyMs).toBe(200);

    monitor.reset();
    expect(monitor.percent).toBe(100);
    expect(monitor.lastLatencyMs).toBeNull();
  });

  it("ignores invalid latency values", () => {
    const monitor = new AutoPreviewMonitor();
    expect(monitor.report(Number.NaN, 0)).toBe(100);
    expect(monitor.report(-5, 0)).toBe(100);
    expect(monitor.lastLatencyMs).toBeNull();
  });
});
