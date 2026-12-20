import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./bridge", () => ({
  seekExact: vi.fn(),
  seekScrub: vi.fn(),
  seekRelative: vi.fn(),
  stepFrame: vi.fn(),
  setPaused: vi.fn(),
  openMedia: vi.fn(),
  togglePause: vi.fn(),
  captureFrame: vi.fn(),
}));

import * as bridge from "./bridge";
import {
  captureFrame,
  handleSeekSettled,
  handleTimePos,
  nudge,
  resetFrameSteps,
  resetSeekScheduler,
  seekTo,
  settleExactSeek,
  stepFrame,
} from "./playerController";
import { playerActions, usePlayerStore } from "@/stores/playerStore";

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

function stubBridge(): void {
  let nextId = 0;
  const nextSeek = (): Promise<number> => Promise.resolve(++nextId);
  vi.mocked(bridge.seekExact).mockImplementation(nextSeek);
  vi.mocked(bridge.seekScrub).mockImplementation(nextSeek);
  vi.mocked(bridge.seekRelative).mockImplementation(nextSeek);
  vi.mocked(bridge.stepFrame).mockResolvedValue(undefined);
  vi.mocked(bridge.setPaused).mockResolvedValue(undefined);
  vi.mocked(bridge.openMedia).mockResolvedValue(undefined);
  vi.mocked(bridge.togglePause).mockResolvedValue(undefined);
  vi.mocked(bridge.captureFrame).mockResolvedValue({} as never);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  stubBridge();
  resetSeekScheduler();
  resetFrameSteps();
  usePlayerStore.setState({
    status: "ready",
    media: {
      path: "test.mkv",
      filename: "test.mkv",
      title: "test",
      duration: 100,
      width: 1920,
      height: 1080,
      fps: 25,
      isVfr: false,
    },
    video: { width: 1920, height: 1080, fps: 25, isVfr: false, pixelAspect: 1 },
    duration: 100,
    timePos: 50,
    paused: true,
    seeking: false,
    stepPending: 0,
    stepDirection: null,
    error: null,
    loadingPath: null,
    seekLatencyMs: null,
  });
});

afterEach(() => {
  resetSeekScheduler();
  resetFrameSteps();
  vi.useRealTimers();
});

describe("seek scheduler", () => {
  it("dispatches discrete nudge shortcuts immediately as exact seeks", () => {
    void nudge("forward", "short");

    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenCalledWith(55);
  });

  it("uses keyframe previews for drags and coalesces rapid moves", () => {
    void seekTo(60, false, true);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
    expect(bridge.seekScrub).toHaveBeenCalledWith(60);

    // A second move inside the coalescing window waits for the timer.
    void seekTo(62, false, true);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(80);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(2);
    expect(bridge.seekScrub).toHaveBeenLastCalledWith(62);

    resetSeekScheduler();
    vi.clearAllMocks();
    stubBridge();

    void seekTo(70, false);
    expect(bridge.seekScrub).not.toHaveBeenCalled();
    vi.advanceTimersByTime(80);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
    expect(bridge.seekScrub).toHaveBeenCalledWith(70);
  });

  it("does not make later previews wait for the previous preview to settle", async () => {
    void seekTo(60, false, true);
    await flushMicrotasks();

    void seekTo(64, false, true);
    vi.advanceTimersByTime(80);

    expect(bridge.seekScrub).toHaveBeenCalledTimes(2);
    expect(bridge.seekScrub).toHaveBeenLastCalledWith(64);
  });

  it("sends an exact landing on release and clears queued previews", () => {
    void seekTo(60, false, true);
    void seekTo(70, true);

    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenCalledWith(70);

    vi.advanceTimersByTime(80);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
  });

  it("pays a deferred exact landing when the scrub burst settles", async () => {
    void seekTo(60, false, true);
    await flushMicrotasks();

    vi.advanceTimersByTime(200);
    await flushMicrotasks();

    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenCalledWith(60);
  });

  it("settleExactSeek pays a deferred exact landing and waits for its completion", async () => {
    void seekTo(60, false, true);
    await flushMicrotasks();

    let resolved = false;
    const settle = settleExactSeek().then(() => {
      resolved = true;
    });
    await flushMicrotasks();

    expect(bridge.seekExact).toHaveBeenCalledWith(60);
    expect(resolved).toBe(false);

    handleSeekSettled(1);
    await flushMicrotasks();
    expect(resolved).toBe(false);

    handleSeekSettled(2);
    await settle;
    expect(resolved).toBe(true);
  });

  it("waits for an in-flight exact seek before settling", async () => {
    void seekTo(20, true);
    await flushMicrotasks();

    let resolved = false;
    const settle = settleExactSeek().then(() => {
      resolved = true;
    });
    await flushMicrotasks();
    expect(resolved).toBe(false);

    handleSeekSettled(1);
    await settle;
    expect(resolved).toBe(true);
  });

  it("handles a settlement event that arrives before the seek promise resolves", async () => {
    let resolveSeek!: (id: number) => void;
    vi.mocked(bridge.seekExact).mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          resolveSeek = resolve;
        }),
    );

    void seekTo(40, true);
    handleSeekSettled(7);
    resolveSeek(7);
    await flushMicrotasks();

    await settleExactSeek();
    expect(usePlayerStore.getState().seekLatencyMs).not.toBeNull();
  });

  it("keeps the optimistic target pinned while keyframe previews are pending", async () => {
    void seekTo(60, false, true);
    await flushMicrotasks();

    handleTimePos(58);
    expect(usePlayerStore.getState().timePos).toBe(60);

    handleSeekSettled(1);
    void seekTo(60, true);
    await flushMicrotasks();
    handleTimePos(59.96);
    expect(usePlayerStore.getState().timePos).toBe(59.96);
  });

  it("settles a preview before capturing the resting frame", async () => {
    void seekTo(60, false, true);
    await flushMicrotasks();

    const capture = captureFrame(false);
    await flushMicrotasks();

    expect(bridge.seekExact).toHaveBeenCalledWith(60);
    expect(bridge.captureFrame).not.toHaveBeenCalled();

    handleSeekSettled(2);
    await capture;
    expect(bridge.captureFrame).toHaveBeenCalledTimes(1);
  });
});

describe("frame stepping", () => {
  it("coalesces queued backward CFR steps into one exact relative seek", async () => {
    const steps = [stepFrame(-1), stepFrame(-1), stepFrame(-1), stepFrame(-1), stepFrame(-1)];
    await flushMicrotasks();

    expect(bridge.seekRelative).toHaveBeenCalledTimes(1);
    expect(bridge.seekRelative).toHaveBeenLastCalledWith(-0.04);

    handleSeekSettled(1);
    await flushMicrotasks();

    expect(bridge.seekRelative).toHaveBeenCalledTimes(2);
    expect(bridge.seekRelative).toHaveBeenLastCalledWith(-0.16);

    handleSeekSettled(2);
    await flushMicrotasks();

    await Promise.all(steps);
    expect(usePlayerStore.getState().stepPending).toBe(0);
  });

  it("keeps VFR backward frame-back-step commands serial", async () => {
    usePlayerStore.setState({
      video: { width: 1920, height: 1080, fps: 25, isVfr: true, pixelAspect: 1 },
    });
    const steps = [stepFrame(-1), stepFrame(-1), stepFrame(-1)];
    await flushMicrotasks();

    for (let index = 1; index <= 3; index += 1) {
      expect(bridge.stepFrame).toHaveBeenCalledTimes(index);
      expect(bridge.stepFrame).toHaveBeenLastCalledWith(-1);
      playerActions.setSeeking(true);
      playerActions.setSeeking(false);
      await flushMicrotasks();
    }

    await Promise.all(steps);
    expect(bridge.seekRelative).not.toHaveBeenCalled();
  });

  it("keeps forward frame-step commands serial and waits for timePos", async () => {
    const steps = [stepFrame(1), stepFrame(1)];
    await flushMicrotasks();
    expect(bridge.stepFrame).toHaveBeenCalledTimes(1);
    expect(bridge.stepFrame).toHaveBeenLastCalledWith(1);

    playerActions.setTimePos(50.04);
    await flushMicrotasks();
    expect(bridge.stepFrame).toHaveBeenCalledTimes(2);
    expect(bridge.stepFrame).toHaveBeenLastCalledWith(1);

    playerActions.setTimePos(50.08);
    await flushMicrotasks();
    await Promise.all(steps);
  });

  it("keeps the stepping highlight stable through a step, then fades it out", async () => {
    const step = stepFrame(1);
    await flushMicrotasks();
    expect(usePlayerStore.getState().stepDirection).toBe(1);
    expect(bridge.stepFrame).toHaveBeenCalledWith(1);

    playerActions.setTimePos(50.04);
    await flushMicrotasks();
    await step;

    expect(usePlayerStore.getState().stepPending).toBe(0);
    expect(usePlayerStore.getState().stepDirection).toBe(1);

    vi.advanceTimersByTime(300);
    expect(usePlayerStore.getState().stepDirection).toBeNull();
  });

  it("cancels queued steps when a seek supersedes them", async () => {
    const first = stepFrame(-1);
    const second = stepFrame(-1);
    await flushMicrotasks();
    expect(bridge.seekRelative).toHaveBeenCalledTimes(1);

    await seekTo(10, true);
    await Promise.all([first, second]);

    expect(bridge.seekExact).toHaveBeenCalledWith(10);
    expect(usePlayerStore.getState().stepPending).toBe(0);
    expect(usePlayerStore.getState().stepDirection).toBeNull();
  });
});
