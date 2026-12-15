import { create } from "zustand";

import * as bridge from "@/lib/bridge";
import type { UpdateCheck, UpdateProgress } from "@/lib/types";

export type UpdaterPhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

const RELEASES_PAGE = "https://github.com/FlamingWater35/video-screenshot/releases/latest";

interface UpdaterStore {
  phase: UpdaterPhase;
  check: UpdateCheck | null;
  progress: UpdateProgress | null;
  error: string | null;
  /** Whether the "restart to finish updating?" confirmation is showing. */
  restartPrompt: boolean;

  /** Checks GitHub for the latest release. No-op while busy. */
  checkForUpdates: () => Promise<void>;
  /** Starts downloading the update selected by the last check. */
  download: () => Promise<void>;
  /** Installs the downloaded update and restarts. The app exits on success. */
  apply: () => Promise<void>;
  /** Hides the restart confirmation but keeps the downloaded update ready. */
  deferRestart: () => void;
  /** Opens the latest release page in the default browser. */
  openRelease: () => Promise<void>;
  /** Clears a stale error without changing the update state. */
  clearError: () => void;
}

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "Something went wrong while updating. Try again or download from the release page.";
}

export const useUpdaterStore = create<UpdaterStore>((set, get) => ({
  phase: "idle",
  check: null,
  progress: null,
  error: null,
  restartPrompt: false,

  checkForUpdates: async () => {
    const current = get().phase;
    if (
      current === "checking" ||
      current === "downloading" ||
      current === "ready" ||
      current === "installing"
    ) {
      return;
    }
    set({ phase: "checking", error: null });
    try {
      const check = await bridge.checkForUpdate();
      set({
        phase: check.available ? "available" : "up-to-date",
        check,
        error: null,
        progress: null,
        restartPrompt: false,
      });
    } catch (error) {
      set({ phase: "error", error: messageOf(error) });
    }
  },

  download: async () => {
    const { check, phase } = get();
    if (
      !check ||
      !check.available ||
      !check.selfUpdate ||
      (phase !== "available" && phase !== "error")
    ) {
      return;
    }
    set({
      phase: "downloading",
      error: null,
      progress: { downloaded: 0, total: check.assetSize ?? null, percent: 0 },
      restartPrompt: false,
    });
    try {
      const result = await bridge.downloadUpdate((progress) => {
        if (get().phase === "downloading") set({ progress });
      });
      set({
        phase: "ready",
        progress: {
          downloaded: result.size,
          total: result.size,
          percent: 100,
        },
        restartPrompt: true,
        error: null,
      });
    } catch (error) {
      set({ phase: "error", error: messageOf(error), progress: null });
    }
  },

  apply: async () => {
    if (get().phase !== "ready") return;
    set({ phase: "installing", error: null, restartPrompt: false });
    try {
      await bridge.applyUpdate();
    } catch (error) {
      set({ phase: "error", error: messageOf(error) });
    }
  },

  deferRestart: () => set({ restartPrompt: false }),

  openRelease: async () => {
    const url = get().check?.releaseUrl || RELEASES_PAGE;
    try {
      await bridge.openReleasePage(url);
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  clearError: () => set({ error: null }),
}));

/** True when an update is known and the settings icon should advertise it. */
export function selectUpdateAvailable(state: UpdaterStore): boolean {
  if (state.phase === "available" || state.phase === "downloading" || state.phase === "ready") {
    return Boolean(state.check?.available);
  }
  if (state.phase === "installing") return true;
  return state.phase === "error" && Boolean(state.check?.available);
}

export { RELEASES_PAGE as LATEST_RELEASE_PAGE };
