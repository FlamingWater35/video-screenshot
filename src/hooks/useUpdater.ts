import { useEffect } from "react";

import { useUpdaterStore } from "@/stores/updaterStore";

/** Wait a moment after launch so the update check never competes with startup. */
const AUTO_CHECK_DELAY_MS = 1_000;
/** Refresh the check occasionally while the app stays open for a long time. */
const AUTO_RECHECK_MS = 6 * 60 * 60 * 1_000;

/**
 * Checks for updates automatically when the app opens (and every six hours
 * while it stays open). Manual checks and downloads live in the updater store.
 */
export function useUpdater(): void {
  useEffect(() => {
    const check = (): void => {
      const { phase, checkForUpdates } = useUpdaterStore.getState();
      if (phase === "idle" || phase === "up-to-date" || phase === "error") {
        void checkForUpdates();
      }
    };
    const initial = setTimeout(check, AUTO_CHECK_DELAY_MS);
    const interval = setInterval(check, AUTO_RECHECK_MS);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, []);
}
