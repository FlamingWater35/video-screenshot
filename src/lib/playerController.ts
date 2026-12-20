import * as bridge from "./bridge";
import { firstVideoByName } from "./folder-browser";
import {
  SEEK_LONG_SECONDS,
  SEEK_SHORT_SECONDS,
  debounceDelayMs,
  frameStepDeltaSeconds,
} from "./performance";
import type { PlayerError } from "./types";
import { folderActions, useFolderStore } from "@/stores/folderStore";
import { playerActions, usePlayerStore } from "@/stores/playerStore";
import { buildCaptureOptions, useSettingsStore } from "@/stores/settingsStore";
import { useUiStore } from "@/stores/uiStore";

interface StepTask {
  direction: 1 | -1;
  resolve: () => void;
}

interface SeekRecord {
  kind: "preview" | "exact" | "relative";
  startedAt: number;
  target: number | null;
}

interface SettleWaiter {
  minId: number;
  resolve: () => void;
}

const PREVIEW_SETTLE_DELAY_MS = 180;
const SEEK_SETTLE_TIMEOUT_MS = 5_000;

let previewTimer: ReturnType<typeof setTimeout> | null = null;
let previewIdleTimer: ReturnType<typeof setTimeout> | null = null;
let previewQueued: number | null = null;
let needsExact = false;
let latestTarget: number | null = null;
let lastPreviewDispatchAt = Number.NEGATIVE_INFINITY;
let outstandingSeeks = new Map<number, SeekRecord>();
let settledSeekId = 0;
let lastLatencySeekId = 0;
let settleWaiters: SettleWaiter[] = [];
let pendingDispatches = new Set<Promise<number | null>>();
let schedulerEpoch = 0;
let stepQueue: StepTask[] = [];
let stepRunning = false;
let stepEpoch = 0;
let activeStepWait: StepWait | null = null;
let stepUiTimer: ReturnType<typeof setTimeout> | null = null;
const STEP_UI_LINGER_MS = 280;
const thumbnailQueue: string[] = [];
const thumbnailQueued = new Set<string>();
const thumbnailInFlight = new Set<string>();

/**
 * Two-tier seeking, following the approach used by Subtitle Edit's mpv
 * backend: drag previews use fast keyframe seeks, while the resting frame is
 * always exact. The exact landing is queued when the pointer is released (or
 * when the burst settles), and operations that read the frame wait for it.
 * Commands are asynchronous, so preview seeks may overlap and a newer target
 * is never blocked behind a slow exact decode.
 */
function clearPreviewTimer(): void {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
}

function clearPreviewIdleTimer(): void {
  if (previewIdleTimer !== null) {
    clearTimeout(previewIdleTimer);
    previewIdleTimer = null;
  }
}

function cancelPreviewWork(): void {
  clearPreviewTimer();
  clearPreviewIdleTimer();
  previewQueued = null;
}

function armPreviewIdleTimer(): void {
  clearPreviewIdleTimer();
  previewIdleTimer = setTimeout(() => {
    previewIdleTimer = null;
    if (needsExact && latestTarget !== null) void settleExactSeek();
  }, PREVIEW_SETTLE_DELAY_MS);
}

function registerSeek(id: number, record: SeekRecord): void {
  if (!Number.isFinite(id) || id <= 0) return;
  if (id <= settledSeekId) {
    settleRecord(id, record);
    return;
  }
  outstandingSeeks.set(id, record);
}

function settleRecord(id: number, record: SeekRecord): void {
  outstandingSeeks.delete(id);
  if (id < lastLatencySeekId) return;
  lastLatencySeekId = id;
  const elapsed = performance.now() - record.startedAt;
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 10_000) {
    playerActions.setSeekLatency(elapsed);
  }
}

function dispatchSeek(
  kind: SeekRecord["kind"],
  target: number | null,
  request: () => Promise<number>,
): Promise<number | null> {
  const startedAt = performance.now();
  const epoch = schedulerEpoch;
  let wrapped: Promise<number | null>;
  wrapped = request()
    .then((id) => {
      if (epoch !== schedulerEpoch) return null;
      registerSeek(id, { kind, startedAt, target });
      return id;
    })
    .catch((error) => {
      if (epoch === schedulerEpoch) reportError(error);
      return null;
    })
    .finally(() => {
      pendingDispatches.delete(wrapped);
    });
  pendingDispatches.add(wrapped);
  return wrapped;
}

function dispatchPreviewTarget(target: number): void {
  lastPreviewDispatchAt = performance.now();
  needsExact = true;
  void dispatchSeek("preview", target, () => bridge.seekScrub(target));
}

function requestPreview(target: number, leading: boolean): void {
  previewQueued = target;
  needsExact = true;
  armPreviewIdleTimer();
  if (previewTimer !== null) return;

  const delay = debounceDelayMs(usePlayerStore.getState().seekLatencyMs);
  const elapsed = performance.now() - lastPreviewDispatchAt;
  if (leading && elapsed >= delay) {
    const queued = previewQueued;
    previewQueued = null;
    if (queued !== null) dispatchPreviewTarget(queued);
    return;
  }
  const waitMs = leading ? Math.max(0, delay - elapsed) : delay;
  previewTimer = setTimeout(() => {
    previewTimer = null;
    const queued = previewQueued;
    previewQueued = null;
    if (queued !== null) dispatchPreviewTarget(queued);
  }, waitMs);
}

function requestSeek(targetSeconds: number, exact: boolean, leading = false): void {
  // A seek or jump supersedes any queued frame steps; otherwise a long step
  // backlog would keep landing after the user already navigated elsewhere.
  resetStepQueue();
  const { duration } = usePlayerStore.getState();
  const target = Math.min(Math.max(0, targetSeconds), duration || targetSeconds);
  latestTarget = target;
  playerActions.setTimePos(target);

  if (exact) {
    cancelPreviewWork();
    needsExact = false;
    void dispatchSeek("exact", target, () => bridge.seekExact(target));
    return;
  }
  requestPreview(target, leading);
}

function resolveSettledWaiters(through: number): void {
  const ready: SettleWaiter[] = [];
  const remaining: SettleWaiter[] = [];
  for (const waiter of settleWaiters) {
    if (waiter.minId <= through) ready.push(waiter);
    else remaining.push(waiter);
  }
  settleWaiters = remaining;
  for (const waiter of ready) waiter.resolve();
}

/** Called by the bridge for each `seekSettled` event from mpv. */
export function handleSeekSettled(id: number): void {
  if (!Number.isFinite(id) || id <= 0) return;
  if (id > settledSeekId) {
    settledSeekId = id;
    const finished = [...outstandingSeeks.entries()]
      .filter(([seekId]) => seekId <= id)
      .sort((a, b) => a[0] - b[0]);
    for (const [seekId, record] of finished) settleRecord(seekId, record);
  }
  resolveSettledWaiters(id);
}

/** Keeps the timeline on the requested target while keyframe previews land. */
export function handleTimePos(value: number): void {
  if (needsExact) return;
  for (const record of outstandingSeeks.values()) {
    if (record.kind === "preview") return;
  }
  playerActions.setTimePos(value);
}

function createSettledWait(minId: number, timeoutMs: number): StepWait {
  let settled = false;
  let resolvePromise: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const finish = (): void => {
    if (settled) return;
    settled = true;
    if (timer !== null) clearTimeout(timer);
    const index = settleWaiters.indexOf(waiter);
    if (index >= 0) settleWaiters.splice(index, 1);
    resolvePromise();
  };
  const waiter: SettleWaiter = { minId, resolve: finish };
  if (minId <= settledSeekId) finish();
  else {
    timer = setTimeout(finish, timeoutMs);
    settleWaiters.push(waiter);
  }
  return { promise, cancel: finish };
}

/**
 * Guarantees the resting frame is exact before capture, stepping, playback or
 * any other position-dependent command. Sends the deferred exact landing if
 * needed and waits for all queued seeks through the latest id to settle.
 */
export async function settleExactSeek(): Promise<void> {
  const epoch = schedulerEpoch;
  while (epoch === schedulerEpoch) {
    const pending = [...pendingDispatches];
    if (pending.length > 0) await Promise.all(pending);
    if (epoch !== schedulerEpoch) return;

    if (needsExact && latestTarget !== null) {
      const target = latestTarget;
      cancelPreviewWork();
      needsExact = false;
      await dispatchSeek("exact", target, () => bridge.seekExact(target));
      if (epoch !== schedulerEpoch) return;
      continue;
    }

    const maxId = outstandingSeeks.size > 0 ? Math.max(...outstandingSeeks.keys()) : 0;
    if (maxId <= 0) return;
    await createSettledWait(maxId, SEEK_SETTLE_TIMEOUT_MS).promise;
    if (epoch !== schedulerEpoch) return;
    if (needsExact) continue;
    return;
  }
}

/** Drops queued seeks/timers (media changed or the file is being replaced). */
export function resetSeekScheduler(): void {
  schedulerEpoch += 1;
  cancelPreviewWork();
  needsExact = false;
  latestTarget = null;
  lastPreviewDispatchAt = Number.NEGATIVE_INFINITY;
  outstandingSeeks.clear();
  pendingDispatches.clear();
  settledSeekId = 0;
  lastLatencySeekId = 0;
  const waiters = settleWaiters.splice(0);
  for (const waiter of waiters) waiter.resolve();
}

/** Drops queued frame steps and resolves their callers. Also used by tests. */
export function resetFrameSteps(): void {
  stepEpoch += 1;
  activeStepWait?.cancel();
  activeStepWait = null;
  clearStepDirection();
  const tasks = stepQueue.splice(0);
  for (const task of tasks) task.resolve();
  playerActions.setStepPending(0);
}

const resetStepQueue = resetFrameSteps;

function clearStepUiTimer(): void {
  if (stepUiTimer !== null) {
    clearTimeout(stepUiTimer);
    stepUiTimer = null;
  }
}

/** Clears the stable stepping highlight and timer. */
function clearStepDirection(): void {
  clearStepUiTimer();
  playerActions.setStepDirection(null);
}

function scheduleStepUiClear(delay = STEP_UI_LINGER_MS): void {
  clearStepUiTimer();
  stepUiTimer = setTimeout(() => {
    stepUiTimer = null;
    if (stepRunning || stepQueue.length > 0) {
      scheduleStepUiClear(120);
      return;
    }
    playerActions.setStepDirection(null);
  }, delay);
}

function markStepActivity(direction: 1 | -1): void {
  playerActions.setStepDirection(direction);
  scheduleStepUiClear();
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
  // Stop any frame-step highlight and let mpv's pause event through again.
  clearStepDirection();
  try {
    // Playback must start from the exact resting frame, never a keyframe preview.
    if (usePlayerStore.getState().paused) await settleExactSeek();
    await bridge.togglePause();
  } catch (error) {
    reportError(error);
  }
}

export async function seekTo(seconds: number, exact = true, leading = false): Promise<void> {
  // Drag moves are fast keyframe previews; releasing the pointer sends the
  // exact landing immediately. settleExactSeek() pays any deferred landing
  // before capture, stepping or playback.
  requestSeek(seconds, exact, leading);
}

export async function nudge(
  direction: "back" | "forward",
  distance: "short" | "long",
): Promise<void> {
  if (!usePlayerStore.getState().media) return;
  const { timePos, duration } = usePlayerStore.getState();
  const amount = distance === "long" ? SEEK_LONG_SECONDS : SEEK_SHORT_SECONDS;
  const delta = direction === "forward" ? amount : -amount;
  const target = Math.min(Math.max(0, timePos + delta), duration || timePos + Math.abs(delta));

  // Discrete navigation lands on the exact frame immediately.
  requestSeek(target, true);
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
      const first = stepQueue[0];
      const delta = frameStepDeltaSeconds(first.direction, usePlayerStore.getState().video);
      // Consecutive backward taps are one target when the frame duration is
      // reliable (CFR Auto/Fast): one exact relative seek replaces N separate
      // GOP decodes. Forward and VFR/Accurate steps stay one at a time.
      let count = 1;
      if (first.direction === -1 && delta !== null) {
        while (count < stepQueue.length && stepQueue[count].direction === -1) count += 1;
      }
      const tasks = stepQueue.slice(0, count);
      playerActions.setStepPending(stepQueue.length);

      // Pause before installing the seek-completion wait so pause/resync
      // events cannot complete the step prematurely.
      if (!usePlayerStore.getState().paused) {
        try {
          await bridge.setPaused(true);
        } catch (error) {
          reportError(error);
          const dropped = stepQueue.splice(0);
          for (const pending of dropped) pending.resolve();
          playerActions.setStepPending(0);
          break;
        }
      }
      if (epoch !== stepEpoch) break;

      // Frame stepping starts from the exact resting frame, not a scrub
      // keyframe or preview that is still settling.
      await settleExactSeek();
      if (epoch !== stepEpoch) break;

      const before = usePlayerStore.getState().timePos;
      let completion: StepWait | null = null;
      try {
        if (delta !== null) {
          const id = await dispatchSeek("relative", null, () => bridge.seekRelative(delta * count));
          if (epoch !== stepEpoch) break;
          if (id === null) {
            const dropped = stepQueue.splice(0);
            for (const pending of dropped) pending.resolve();
            playerActions.setStepPending(0);
            break;
          }
          completion = createSettledWait(id, 4_000);
          activeStepWait = completion;
        } else {
          completion = createStepWait(first.direction === -1 ? "seek" : "position", before, 4_000);
          activeStepWait = completion;
          await bridge.stepFrame(first.direction);
        }
      } catch (error) {
        completion?.cancel();
        if (activeStepWait === completion) activeStepWait = null;
        reportError(error);
        const dropped = stepQueue.splice(0);
        for (const pending of dropped) pending.resolve();
        break;
      }
      if (epoch !== stepEpoch) {
        completion?.cancel();
        if (activeStepWait === completion) activeStepWait = null;
        break;
      }
      // Relative seek steps wait for their `seekSettled`; forward frame-step
      // and VFR frame-back-step wait for timePos or the seeking cycle.
      await completion.promise;
      if (activeStepWait === completion) activeStepWait = null;
      if (epoch !== stepEpoch) break;
      stepQueue.splice(0, count);
      for (const task of tasks) task.resolve();
    }
  } finally {
    stepRunning = false;
    playerActions.setStepPending(stepQueue.length);
    if (stepQueue.length > 0) void pumpStepQueue();
  }
}

function createStepWait(mode: "seek" | "position", previous: number, timeoutMs: number): StepWait {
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
    if (mode === "position") {
      if (state.timePos !== previous) finish();
      return;
    }
    if (state.seeking) sawSeeking = true;
    else if (sawSeeking) finish();
  });
  timer = setTimeout(finish, timeoutMs);
  return { promise, cancel: finish };
}

export function stepFrame(direction: 1 | -1, repeat = false): Promise<void> {
  if (!usePlayerStore.getState().media) return Promise.resolve();
  markStepActivity(direction);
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
    // Never capture a transient keyframe preview: pay the exact landing first.
    await settleExactSeek();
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
