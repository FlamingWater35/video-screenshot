import { enableDemoFallback, getRuntimeInfo, getStartupFile, isDemo } from "./bridge";
import { thumbnailConcurrencyFor } from "./performance";
import { loadPersistedSettings } from "./settings-storage";
import type { RuntimeInfo } from "./types";
import { playerActions } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

const FALLBACK_DIRECTORY =
  typeof navigator !== "undefined" && navigator.userAgent.includes("Linux")
    ? "~/Pictures/VideoScreenshot"
    : "C:\\Users\\You\\Pictures\\VideoScreenshot";

function fallbackRuntime(): RuntimeInfo {
  const logicalCpus = navigator.hardwareConcurrency || 4;
  return {
    platform: "unknown",
    version: "demo",
    mpvVersion: null,
    vo: null,
    demo: isDemo,
    defaultOutputDir: FALLBACK_DIRECTORY,
    safeGraphicsRecommended: false,
    totalMemoryMb: null,
    logicalCpus,
    thumbnailConcurrency: thumbnailConcurrencyFor(logicalCpus, null),
    webpSupported: false,
  };
}

/**
 * Loads runtime facts and user settings before the first paint, so the UI never
 * flashes the placeholder output directory.
 */
export async function bootstrap(): Promise<void> {
  const [runtime, persisted, startupFile] = await Promise.all([
    getRuntimeInfo().catch((error) => {
      console.warn("Runtime info unavailable, using browser defaults", error);
      return fallbackRuntime();
    }),
    loadPersistedSettings(),
    getStartupFile().catch(() => null),
  ]);

  if (runtime.demo && !isDemo) {
    enableDemoFallback();
  }

  useSettingsStore.getState().hydrate(runtime, persisted);

  // If the app was launched from a file association, paint the loading view on
  // the very first frame instead of flashing the greeting before the bridge
  // opens the video.
  if (startupFile) playerActions.setLoading(startupFile);
}
