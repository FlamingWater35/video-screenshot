import * as bridge from "./bridge";
import type { PlayerError } from "./types";
import { playerActions, usePlayerStore } from "@/stores/playerStore";
import { buildCaptureOptions, useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

let exactTimer: number | null = null;
let pendingExact: number | null = null;
let seekRequestedAt: number | null = null;

/**
 * Marks the moment a seek was sent to the engine. `usePlayerBridge` consumes it
 * when the engine reports `seeking: false`, which measures request→completion
 * latency. Scrubbing resets the mark on every move, so a long drag is not
 * mistaken for one slow decode.
 */
function markSeekRequest(): void {
  seekRequestedAt = performance.now();
}

/** Clears the request mark without producing a sample (e.g. when media changes). */
export function resetSeekLatency(): void {
  seekRequestedAt = null;
}

/** Request→completion latency in milliseconds, or null when no fresh seek is pending. */
export function takeSeekLatency(now = performance.now()): number | null {
  const started = seekRequestedAt;
  seekRequestedAt = null;
  if (started === null) return null;
  const latency = now - started;
  return Number.isFinite(latency) && latency >= 0 && latency <= 10_000 ? latency : null;
}

export function describeError(error: unknown): PlayerError {
  if (typeof error === "string") return { code: "engine", message: error };
  if (error && typeof error === "object") {
    const candidate = error as { code?: unknown; message?: unknown };
    if (typeof candidate.message === "string") {
      return {
        code: typeof candidate.code === "string" ? candidate.code : "engine",
        message: candidate.message,
      };
    }
  }
  return { code: "engine", message: "Unknown playback error" };
}

function reportError(error: unknown): void {
  const described = describeError(error);
  playerActions.setError(described);
  useUiStore.getState().pushToast({
    kind: "error",
    title: "Playback error",
    detail: described.message,
  });
}

export async function openPath(path: string): Promise<void> {
  playerActions.setLoading();
  try {
    await bridge.openMedia(path);
  } catch (error) {
    reportError(error);
  }
}

export async function openVideoDialog(): Promise<void> {
  try {
    const path = await bridge.pickVideoFile();
    if (path) await openPath(path);
  } catch (error) {
    reportError(error);
  }
}

export async function loadExternalSubtitle(): Promise<void> {
  try {
    const path = await bridge.pickSubtitleFile();
    if (!path) return;
    await bridge.addSubtitle(path);
    useUiStore.getState().pushToast({ kind: "info", title: "Subtitle loaded", detail: path });
  } catch (error) {
    reportError(error);
  }
}

export async function togglePlayback(): Promise<void> {
  if (!usePlayerStore.getState().media) return;
  try {
    await bridge.togglePause();
  } catch (error) {
    reportError(error);
  }
}

export async function seekTo(seconds: number, exact = true): Promise<void> {
  const { duration } = usePlayerStore.getState();
  const target = Math.min(Math.max(0, seconds), duration || seconds);
  playerActions.setTimePos(target);
  markSeekRequest();
  try {
    if (exact) await bridge.seekExact(target);
    else await bridge.seekScrub(target);
  } catch (error) {
    reportError(error);
  }
}

export async function nudge(
  direction: "back" | "forward",
  distance: "short" | "long",
): Promise<void> {
  if (!usePlayerStore.getState().media) return;
  const { playback } = useSettingsStore.getState();
  const { timePos, duration } = usePlayerStore.getState();
  const amount = distance === "long" ? playback.seekLong : playback.seekShort;
  const delta = direction === "forward" ? amount : -amount;
  const target = Math.min(Math.max(0, timePos + delta), duration || timePos + Math.abs(delta));

  // Show the destination immediately, land on a keyframe at once, and refine
  // to the exact frame once the key repeat stops. Rapid holds therefore never
  // queue a pile of exact decodes.
  playerActions.setTimePos(target);
  pendingExact = target;
  if (exactTimer !== null) window.clearTimeout(exactTimer);
  exactTimer = window.setTimeout(() => {
    exactTimer = null;
    if (pendingExact === null) return;
    const value = pendingExact;
    pendingExact = null;
    markSeekRequest();
    void bridge.seekExact(value).catch(reportError);
  }, 140);

  markSeekRequest();
  try {
    await bridge.seekScrub(target);
  } catch (error) {
    reportError(error);
  }
}

export async function stepFrame(direction: 1 | -1): Promise<void> {
  if (!usePlayerStore.getState().media) return;
  try {
    await bridge.stepFrame(direction);
  } catch (error) {
    reportError(error);
  }
}

export async function changeSpeed(speed: number): Promise<void> {
  try {
    await bridge.setSpeed(speed);
  } catch (error) {
    reportError(error);
  }
}

export async function selectSubtitleTrack(id: number | null): Promise<void> {
  try {
    await bridge.setSubtitleTrack(id);
  } catch (error) {
    reportError(error);
  }
}

export async function selectAudioTrack(id: number | null): Promise<void> {
  try {
    await bridge.setAudioTrack(id);
  } catch (error) {
    reportError(error);
  }
}

export async function toggleSubtitles(): Promise<void> {
  const { subtitleVisible, tracks } = usePlayerStore.getState();
  const subtitleTracks = tracks.filter((track) => track.kind === "sub" && !track.external);
  try {
    if (subtitleVisible) {
      await bridge.setSubtitleVisibility(false);
      playerActions.setSubtitleVisible(false);
      return;
    }
    const active = subtitleTracks.find((track) => track.selected) ?? subtitleTracks[0];
    if (active) await bridge.setSubtitleTrack(active.id);
    await bridge.setSubtitleVisibility(true);
    playerActions.setSubtitleVisible(true);
  } catch (error) {
    reportError(error);
  }
}

export async function captureFrame(includeSubtitles: boolean): Promise<void> {
  const { media, capturing } = usePlayerStore.getState();
  if (!media || capturing) return;

  playerActions.setCapturing(true);
  try {
    await bridge.captureFrame(buildCaptureOptions(includeSubtitles));
  } catch (error) {
    reportError(error);
  } finally {
    playerActions.setCapturing(false);
  }
}

export async function toggleFullscreen(): Promise<void> {
  if (!bridge.isTauri) {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
    return;
  }
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const windowHandle = getCurrentWindow();
  const fullscreen = await windowHandle.isFullscreen();
  await windowHandle.setFullscreen(!fullscreen);
}
