import * as bridge from "./bridge";
import { firstVideoByName } from "./folder-browser";
import { debounceDelayMs, frameStepDeltaSeconds } from "./performance";
import type { PlayerError } from "./types";
import { folderActions, useFolderStore } from "@/stores/folderStore";
import { playerActions, usePlayerStore } from "@/stores/playerStore";
import { buildCaptureOptions, useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

interface PendingSeek {
  target: number;
  exact: boolean;
}

interface StepTask {
  direction: 1 | -1;
  resolve: () => void;
}

let seekRequestedAt: number | null = null;
let pendingSeek: PendingSeek | null = null;
let seekTimer: ReturnType<typeof setTimeout> | null = null;
let seekSafetyTimer: ReturnType<typeof setTimeout> | null = null;
let seekInFlight = false;
let flushQueued = false;
let stepQueue: StepTask[] = [];
let stepRunning = false;
let stepEpoch = 0;
let activeStepWait: StepWait | null = null;
const thumbnailQueue: string[] = [];
const thumbnailQueued = new Set<string>();
const thumbnailInFlight = new Set<string>();

/**
 * Seeks are always exact: keyframe-only previews skipped whole GOPs and jumped
 * the picture away from the requested time. To stay fast without skipping
 * frames, only one seek is in flight at a time; newer targets replace the
 * pending one, and the first seek of a burst waits for the debounce window
 * selected by the input mode (Auto follows measured latency).
 */
function finishInFlightSeek(): void {
  if (!seekInFlight) return;
  seekInFlight = false;
  if (seekSafetyTimer !== null) {
    clearTimeout(seekSafetyTimer);
    seekSafetyTimer = null;
  }
  if (pendingSeek !== null && seekTimer === null) scheduleSeekFlush();
}

function scheduleSeekFlush(): void {
  if (flushQueued) return;
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    if (!seekInFlight && pendingSeek !== null && seekTimer === null) dispatchPendingSeek();
  });
}

function dispatchPendingSeek(): void {
  if (seekInFlight || pendingSeek === null) return;
  const next = pendingSeek;
  pendingSeek = null;
  if (seekTimer !== null) {
    clearTimeout(seekTimer);
    seekTimer = null;
  }
  seekInFlight = true;
  seekRequestedAt = performance.now();
  seekSafetyTimer = setTimeout(() => {
    seekSafetyTimer = null;
    seekRequestedAt = null;
    finishInFlightSeek();
  }, 5_000);

  const request = next.exact ? bridge.seekExact(next.target) : bridge.seekScrub(next.target);
  void request.catch((error) => {
    reportError(error);
    finishInFlightSeek();
  });
}

function requestSeek(targetSeconds: number, exact: boolean, urgent: boolean): void {
  // A seek or jump supersedes any queued frame steps; otherwise a long step
  // backlog would keep landing after the user already navigated elsewhere.
  resetStepQueue();
  const { duration } = usePlayerStore.getState();
  const target = Math.min(Math.max(0, targetSeconds), duration || targetSeconds);
  playerActions.setTimePos(target);
  pendingSeek = { target, exact };

  if (urgent) {
    if (seekTimer !== null) {
      clearTimeout(seekTimer);
      seekTimer = null;
    }
    if (!seekInFlight) dispatchPendingSeek();
    return;
  }
  if (seekInFlight || seekTimer !== null) return;

  const { playback } = useSettingsStore.getState();
  const delay = debounceDelayMs(playback.debounceMode, usePlayerStore.getState().seekLatencyMs);
  if (delay <= 0) {
    dispatchPendingSeek();
    return;
  }
  seekTimer = setTimeout(() => {
    seekTimer = null;
    dispatchPendingSeek();
  }, delay);
}

/**
 * Called by `usePlayerBridge` when mpv reports `seeking: false`. Returns the
 * request→completion latency and releases the next pending target.
 */
export function completeSeek(now = performance.now()): number | null {
  const started = seekRequestedAt;
  seekRequestedAt = null;
  let latency: number | null = null;
  if (started !== null) {
    const value = now - started;
    if (Number.isFinite(value) && value >= 0 && value <= 10_000) latency = value;
  }
  finishInFlightSeek();
  return latency;
}

/** Drops queued seeks/timers (media changed or the file is being replaced). */
export function resetSeekScheduler(): void {
  if (seekTimer !== null) {
    clearTimeout(seekTimer);
    seekTimer = null;
  }
  if (seekSafetyTimer !== null) {
    clearTimeout(seekSafetyTimer);
    seekSafetyTimer = null;
  }
  pendingSeek = null;
  seekInFlight = false;
  seekRequestedAt = null;
}

function resetStepQueue(): void {
  stepEpoch += 1;
  activeStepWait?.cancel();
  activeStepWait = null;
  const tasks = stepQueue.splice(0);
  for (const task of tasks) task.resolve();
  playerActions.setStepPending(0);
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
  resetSeekScheduler();
  resetStepQueue();
  playerActions.setLoading(path);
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

export async function openFolderDialog(): Promise<void> {
  try {
    const current = useFolderStore.getState().folder ?? undefined;
    const folder = await bridge.pickVideoFolder(current);
    if (folder) await openFolderPath(folder);
  } catch (error) {
    const described = describeError(error);
    useUiStore.getState().pushToast({
      kind: "error",
      title: "Could not open folder",
      detail: described.message,
    });
  }
}

export async function openFolderPath(folder: string): Promise<void> {
  const requestId = folderActions.beginLoad();
  resetThumbnailQueue();
  try {
    const entries = await bridge.listFolderVideos(folder);
    if (!folderActions.isCurrent(requestId)) return;
    resetThumbnailQueue();
    if (!folderActions.finishLoad(requestId, folder, entries)) return;
    const first = firstVideoByName(entries);
    if (!first) {
      useUiStore.getState().pushToast({
        kind: "info",
        title: "No videos in this folder",
        detail: folder,
      });
      return;
    }
    await openPath(first.path);
  } catch (error) {
    if (!folderActions.isCurrent(requestId)) return;
    const described = describeError(error);
    folderActions.failLoad(requestId, described.message);
    useUiStore.getState().pushToast({
      kind: "error",
      title: "Could not open folder",
      detail: described.message,
    });
  }
}

function resetThumbnailQueue(): void {
  thumbnailQueue.length = 0;
  thumbnailQueued.clear();
}

function pumpThumbnailQueue(): void {
  const limit = Math.max(1, useSettingsStore.getState().runtime?.thumbnailConcurrency ?? 2);
  while (thumbnailInFlight.size < limit && thumbnailQueue.length > 0) {
    const path = thumbnailQueue.shift();
    if (!path) break;
    thumbnailQueued.delete(path);
    const state = useFolderStore.getState();
    if (!state.entries.some((entry) => entry.path === path)) continue;
    thumbnailInFlight.add(path);
    folderActions.setThumbnailLoading(path);
    void bridge
      .getVideoThumbnail(path)
      .then((result) => {
        folderActions.setThumbnailSuccess(path, result.dataUrl, result.durationSec);
      })
      .catch(() => {
        folderActions.setThumbnailError(path);
      })
      .finally(() => {
        thumbnailInFlight.delete(path);
        pumpThumbnailQueue();
      });
  }
}

/** Queues a thumbnail request (the runtime-detected number of probes run at once). */
export function requestThumbnail(path: string): void {
  const state = useFolderStore.getState();
  if (!state.entries.some((entry) => entry.path === path)) return;
  if (state.thumbnails[path] || thumbnailQueued.has(path) || thumbnailInFlight.has(path)) {
    return;
  }
  thumbnailQueue.push(path);
  thumbnailQueued.add(path);
  pumpThumbnailQueue();
}

export function requestThumbnails(paths: readonly string[]): void {
  for (const path of paths) requestThumbnail(path);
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
  // Timeline drag moves are coalesced; releasing the pointer (exact) flushes
  // the final target immediately. Both paths stay exact.
  requestSeek(seconds, exact, exact);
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

  // No keyframe shortcut: every landed target is the exact frame. Debouncing
  // plus the one-in-flight rule keeps key repeats from queuing stale decodes.
  requestSeek(target, true, false);
}

interface StepWait {
  promise: Promise<void>;
  cancel: () => void;
}

async function pumpStepQueue(): Promise<void> {
  if (stepRunning) return;
  stepRunning = true;
  const epoch = stepEpoch;
  try {
    while (stepQueue.length > 0 && epoch === stepEpoch) {
      const task = stepQueue[0];
      playerActions.setStepPending(stepQueue.length);
      const before = usePlayerStore.getState().timePos;
      const completion = createStepWait(before, 4_000);
      activeStepWait = completion;
      try {
        const { playback } = useSettingsStore.getState();
        const delta = frameStepDeltaSeconds(
          playback.frameStepMode,
          task.direction,
          usePlayerStore.getState().video,
        );
        if (delta !== null) {
          // Relative seeking keeps playing if playback was active; stepping
          // must always stop on the frame.
          if (!usePlayerStore.getState().paused) await bridge.setPaused(true);
          await bridge.seekRelative(delta);
        } else {
          await bridge.stepFrame(task.direction);
        }
      } catch (error) {
        completion.cancel();
        if (activeStepWait === completion) activeStepWait = null;
        reportError(error);
        const dropped = stepQueue.splice(0);
        for (const pending of dropped) pending.resolve();
        break;
      }
      if (epoch !== stepEpoch) {
        completion.cancel();
        if (activeStepWait === completion) activeStepWait = null;
        break;
      }
      // mpv's frame-step commands return quickly and coalesce when issued
      // back-to-back; a relative seek reports a seek cycle. Wait for the
      // observed position (or seek cycle) before issuing the next step so
      // every queued frame lands instead of being merged away.
      await completion.promise;
      if (activeStepWait === completion) activeStepWait = null;
      if (epoch !== stepEpoch) break;
      stepQueue.shift();
      task.resolve();
    }
  } finally {
    stepRunning = false;
    playerActions.setStepPending(stepQueue.length);
    if (stepQueue.length > 0) void pumpStepQueue();
  }
}

function createStepWait(previous: number, timeoutMs: number): StepWait {
  let settled = false;
  let sawSeeking = false;
  let resolvePromise: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  let unsubscribe = (): void => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const finish = (): void => {
    if (settled) return;
    settled = true;
    if (timer !== null) clearTimeout(timer);
    unsubscribe();
    resolvePromise();
  };
  unsubscribe = usePlayerStore.subscribe((state) => {
    if (state.timePos !== previous) {
      finish();
    } else if (state.seeking) {
      sawSeeking = true;
    } else if (sawSeeking) {
      finish();
    }
  });
  timer = setTimeout(finish, timeoutMs);
  return { promise, cancel: finish };
}

export function stepFrame(direction: 1 | -1, repeat = false): Promise<void> {
  if (!usePlayerStore.getState().media) return Promise.resolve();
  // OS key-repeat should drive stepping at the decoder's pace, not build a
  // backlog of dozens of queued frames while a slow backward decode runs.
  if (repeat && (stepRunning || stepQueue.length > 0)) return Promise.resolve();
  return new Promise((resolve) => {
    stepQueue.push({ direction, resolve });
    playerActions.setStepPending(stepQueue.length);
    void pumpStepQueue();
  });
}

export async function changeSpeed(speed: number): Promise<void> {
  const previous = usePlayerStore.getState().speed;
  // Keep the slider thumb glued to the pointer while libmpv acknowledges the
  // property change; the engine's speed event then confirms the same value.
  playerActions.setSpeed(speed);
  try {
    await bridge.setSpeed(speed);
  } catch (error) {
    if (usePlayerStore.getState().speed === speed) playerActions.setSpeed(previous);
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

  // Capture the frame the user is looking at, not a frame from a stale step.
  resetStepQueue();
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
