import { enableDemoFallback, getRuntimeInfo, isDemo } from "./bridge";
import { loadPersistedSettings } from "./settings-storage";
import type { RuntimeInfo } from "./types";
import { useSettingsStore } from "@/stores/settingsStore";

const FALLBACK_DIRECTORY =
  typeof navigator !== "undefined" && navigator.userAgent.includes("Linux")
    ? "~/Pictures/VideoScreenshot"
    : "C:\\Users\\You\\Pictures\\VideoScreenshot";

function fallbackRuntime(): RuntimeInfo {
  return {
    platform: "unknown",
    version: "demo",
    mpvVersion: null,
    vo: null,
    demo: isDemo,
    defaultOutputDir: FALLBACK_DIRECTORY,
    safeGraphicsRecommended: false,
  };
}

/**
 * Loads runtime facts and user settings before the first paint, so the UI never
 * flashes the placeholder output directory.
 */
export async function bootstrap(): Promise<void> {
  const [runtime, persisted] = await Promise.all([
    getRuntimeInfo().catch((error) => {
      console.warn("Runtime info unavailable, using browser defaults", error);
      return fallbackRuntime();
    }),
    loadPersistedSettings(),
  ]);

  if (runtime.demo && !isDemo) {
    enableDemoFallback();
  }

  useSettingsStore.getState().hydrate(runtime, persisted);
}
