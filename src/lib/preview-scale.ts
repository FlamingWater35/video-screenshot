import type { PreviewPercent, PreviewScale } from "./types";

/** Supported render percentages, largest first. */
export const PREVIEW_PERCENT_STEPS: readonly PreviewPercent[] = [100, 80, 60];

export const PREVIEW_SCALE_OPTIONS: readonly { value: PreviewScale; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "100", label: "100%" },
  { value: "80", label: "80%" },
  { value: "60", label: "60%" },
];

/** Render-scale thresholds used by the auto monitor. */
export const SEEK_SLOW_MS = 120;
export const SEEK_FAST_MS = 45;
export const SLOW_SEEK_STREAK = 3;
export const FAST_SEEK_STREAK = 20;
export const DOWNSCALE_COOLDOWN_MS = 1_500;
export const UPSCALE_COOLDOWN_MS = 4_000;

/**
 * Accepts every persisted or incoming value and falls back to `auto`.
 * The old fixed-width modes (`native`, `1080`, `720`, `540`) are intentionally
 * migrated to `auto`: their meaning changed from a source-width target to a
 * percentage of the viewport.
 */
export function normalizePreviewScale(value: unknown): PreviewScale {
  return value === "auto" || value === "100" || value === "80" || value === "60" ? value : "auto";
}

/** The percentage the renderer should use for the selected mode. */
export function previewPercentFor(
  scale: PreviewScale,
  autoPercent: PreviewPercent,
): PreviewPercent {
  switch (scale) {
    case "100":
      return 100;
    case "80":
      return 80;
    case "60":
      return 60;
    case "auto":
      return autoPercent;
  }
}

function nextLower(percent: PreviewPercent): PreviewPercent {
  return percent === 100 ? 80 : 60;
}

function nextHigher(percent: PreviewPercent): PreviewPercent {
  return percent === 60 ? 80 : 100;
}

/**
 * Adaptive preview scale used by the `auto` mode.
 *
 * Seeks slower than `SEEK_SLOW_MS` count towards a step down: after three
 * consecutive slow seeks the render percentage drops one step (100 → 80 →
 * 60). When seeks are consistently fast (`< SEEK_FAST_MS`), twenty in a row
 * allow one step back up after a cooldown. Medium seeks reset both streaks.
 * Cooldowns keep a borderline machine from oscillating between steps.
 *
 * The monitor is fed by `usePlayerBridge` on each seeking→false transition and
 * measures request-to-completion latency from `playerController`.
 */
export class AutoPreviewMonitor {
  private current: PreviewPercent = 100;
  private slowStreak = 0;
  private fastStreak = 0;
  private changedAt = Number.NEGATIVE_INFINITY;
  private latency: number | null = null;

  get percent(): PreviewPercent {
    return this.current;
  }

  get lastLatencyMs(): number | null {
    return this.latency;
  }

  /** Restarts at 100% (called when a new media file loads). */
  reset(): void {
    this.current = 100;
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.changedAt = Number.NEGATIVE_INFINITY;
    this.latency = null;
  }

  /** Records one completed seek; returns the percentage to use now. */
  report(latencyMs: number, now: number): PreviewPercent {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return this.current;
    this.latency = Math.round(latencyMs);

    if (latencyMs > SEEK_SLOW_MS) {
      this.fastStreak = 0;
      this.slowStreak += 1;
      if (
        this.slowStreak >= SLOW_SEEK_STREAK &&
        this.current > 60 &&
        now - this.changedAt >= DOWNSCALE_COOLDOWN_MS
      ) {
        this.current = nextLower(this.current);
        this.changedAt = now;
        this.slowStreak = 0;
        this.fastStreak = 0;
      }
      return this.current;
    }

    if (latencyMs < SEEK_FAST_MS) {
      this.slowStreak = 0;
      this.fastStreak += 1;
      if (
        this.fastStreak >= FAST_SEEK_STREAK &&
        this.current < 100 &&
        now - this.changedAt >= UPSCALE_COOLDOWN_MS
      ) {
        this.current = nextHigher(this.current);
        this.changedAt = now;
        this.slowStreak = 0;
        this.fastStreak = 0;
      }
      return this.current;
    }

    this.slowStreak = 0;
    this.fastStreak = 0;
    // A medium seek still counts as the latest observed latency for display.
    return this.current;
  }
}
