import type { CacheProfile, DebounceMode, RenderPath } from "./types";

export interface PerformanceOption<T extends string> {
  value: T;
  label: string;
}

export const RENDER_PATH_OPTIONS: readonly PerformanceOption<RenderPath>[] = [
  { value: "auto", label: "Auto" },
  { value: "d3d11", label: "Direct3D 11" },
  { value: "opengl", label: "OpenGL" },
];

export const CACHE_PROFILE_OPTIONS: readonly PerformanceOption<CacheProfile>[] = [
  { value: "auto", label: "Auto" },
  { value: "minimal", label: "Low" },
  { value: "balanced", label: "Balanced" },
  { value: "generous", label: "Generous" },
];

export const DEBOUNCE_MODE_OPTIONS: readonly PerformanceOption<DebounceMode>[] = [
  { value: "auto", label: "Auto" },
  { value: "instant", label: "Instant" },
  { value: "balanced", label: "Balanced" },
  { value: "smooth", label: "Smooth" },
];

export type ExplicitCacheProfile = Exclude<CacheProfile, "auto">;

export interface CacheBudget {
  maxBytes: number;
  maxBackBytes: number;
  readaheadSecs: number;
  cacheSecs: number;
}

const MIB = 1024 * 1024;

export const CACHE_BUDGETS: Record<ExplicitCacheProfile, CacheBudget> = {
  minimal: {
    maxBytes: 64 * MIB,
    maxBackBytes: 64 * MIB,
    readaheadSecs: 5,
    cacheSecs: 10,
  },
  balanced: {
    maxBytes: 128 * MIB,
    maxBackBytes: 128 * MIB,
    readaheadSecs: 10,
    cacheSecs: 20,
  },
  generous: {
    maxBytes: 256 * MIB,
    maxBackBytes: 256 * MIB,
    readaheadSecs: 20,
    cacheSecs: 30,
  },
};

export const LOW_MEMORY_MB = 8 * 1024;
export const BALANCED_MEMORY_MB = 16 * 1024;

export function normalizeRenderPath(value: unknown): RenderPath {
  return value === "d3d11" || value === "opengl" ? value : "auto";
}

export function normalizeCacheProfile(value: unknown): CacheProfile {
  return value === "minimal" || value === "balanced" || value === "generous" ? value : "auto";
}

export function normalizeDebounceMode(value: unknown): DebounceMode {
  return value === "instant" || value === "balanced" || value === "smooth" ? value : "auto";
}

/** Resolves an Auto cache profile from installed memory; mirrors the Rust policy. */
export function effectiveCacheProfile(
  profile: CacheProfile,
  totalMemoryMb: number | null,
): ExplicitCacheProfile {
  if (profile !== "auto") return profile;
  if (totalMemoryMb === null) return "balanced";
  if (totalMemoryMb <= LOW_MEMORY_MB) return "minimal";
  if (totalMemoryMb <= BALANCED_MEMORY_MB) return "balanced";
  return "generous";
}

export function cacheBudgetFor(profile: CacheProfile, totalMemoryMb: number | null): CacheBudget {
  return CACHE_BUDGETS[effectiveCacheProfile(profile, totalMemoryMb)];
}

/** Mirrors the Rust default: one probe on low-end machines, otherwise two. */
export function thumbnailConcurrencyFor(logicalCpus: number, totalMemoryMb: number | null): number {
  return logicalCpus <= 4 || (totalMemoryMb !== null && totalMemoryMb <= LOW_MEMORY_MB) ? 1 : 2;
}

/**
 * Delay before a burst of seek commands is sent to libmpv.
 *
 * Auto follows the last measured seek latency: fast machines (zero-copy D3D11)
 * start seeks almost immediately, while slower machines wait longer so the
 * decoder is not flooded with targets it cannot finish. The delay never
 * changes which frame is landed on; every seek stays exact.
 */
export function debounceDelayMs(mode: DebounceMode, lastLatencyMs: number | null): number {
  switch (mode) {
    case "instant":
      return 0;
    case "balanced":
      return 40;
    case "smooth":
      return 80;
    case "auto":
      if (lastLatencyMs === null) return 24;
      if (lastLatencyMs < 90) return 12;
      if (lastLatencyMs < 200) return 32;
      return 64;
  }
}
