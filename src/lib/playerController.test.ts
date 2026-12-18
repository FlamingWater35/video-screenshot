import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./bridge", () => ({
  seekExact: vi.fn(() => Promise.resolve()),
  seekScrub: vi.fn(() => Promise.resolve()),
  seekRelative: vi.fn(() => Promise.resolve()),
  stepFrame: vi.fn(() => Promise.resolve()),
  setPaused: vi.fn(() => Promise.resolve()),
  openMedia: vi.fn(() => Promise.resolve()),
}));

import * as bridge from "./bridge";
import {
  completeSeek,
  nudge,
  resetFrameSteps,
  resetSeekScheduler,
  seekStarted,
  seekTo,
  stepFrame,
} from "./playerController";
import { playerActions, usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  resetSeekScheduler();
  resetFrameSteps();
  useSettingsStore.getState().updatePlayback({
    debounceMode: "smooth",
    frameStepMode: "auto",
    seekShort: 5,
    seekLong: 30,
  });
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
    error: null,
    loadingPath: null,
  });
});

afterEach(() => {
  resetSeekScheduler();
  resetFrameSteps();
  vi.useRealTimers();
});

describe("seek scheduler", () => {
  it("dispatches discrete nudge shortcuts without waiting for the debounce", () => {
    void nudge("forward", "short");

    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenCalledWith(55);
  });

  it("supports leading-edge scrub moves but keeps debounced scrubs for non-leading calls", () => {
    void seekTo(60, false, true);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
    expect(bridge.seekScrub).toHaveBeenCalledWith(60);

    resetSeekScheduler();
    vi.clearAllMocks();

    void seekTo(70, false);
    expect(bridge.seekScrub).not.toHaveBeenCalled();
    vi.advanceTimersByTime(80);
    expect(bridge.seekScrub).toHaveBeenCalledTimes(1);
    expect(bridge.seekScrub).toHaveBeenCalledWith(70);
  });

  it("pre-empts an already-started seek and ignores its stale completion", () => {
    void seekTo(20, true, true);
    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenLastCalledWith(20);

    seekStarted();
    void seekTo(40, true, true);
    expect(bridge.seekExact).toHaveBeenCalledTimes(2);
    expect(bridge.seekExact).toHaveBeenLastCalledWith(40);

    // The superseded seek's completion cannot release the new seek.
    expect(completeSeek()).toBeNull();

    seekStarted();
    expect(completeSeek()).not.toBeNull();
  });

  it("waits for the old seek before pre-empting when the new seek has not started yet", async () => {
    void seekTo(20, true, true);
    void seekTo(40, true, true);
    expect(bridge.seekExact).toHaveBeenCalledTimes(1);
    expect(bridge.seekExact).toHaveBeenCalledWith(20);

    completeSeek();
    await flushMicrotasks();

    expect(bridge.seekExact).toHaveBeenCalledTimes(2);
    expect(bridge.seekExact).toHaveBeenLastCalledWith(40);
  });

  it("pre-empts the new seek with the latest urgent target once its start is acknowledged", () => {
    void seekTo(20, true, true);
    seekStarted();
    void seekTo(40, true, true);
    expect(bridge.seekExact).toHaveBeenCalledTimes(2);

    // The seek to 40 has not started yet, so 50 waits as the pending target.
    void seekTo(50, true, true);
    expect(bridge.seekExact).toHaveBeenCalledTimes(2);

    // mpv acknowledges the start of 40; the latest urgent target pre-empts it.
    seekStarted();
    expect(bridge.seekExact).toHaveBeenCalledTimes(3);
    expect(bridge.seekExact).toHaveBeenLastCalledWith(50);
    expect(completeSeek()).toBeNull();

    seekStarted();
    expect(completeSeek()).not.toBeNull();
  });
});

describe("frame stepping", () => {
  it("coalesces queued backward CFR steps into one exact relative seek", async () => {
    const steps = [stepFrame(-1), stepFrame(-1), stepFrame(-1), stepFrame(-1), stepFrame(-1)];
    await flushMicrotasks();

    expect(bridge.seekRelative).toHaveBeenCalledTimes(1);
    expect(bridge.seekRelative).toHaveBeenLastCalledWith(-0.04);

    playerActions.setSeeking(true);
    playerActions.setSeeking(false);
    await flushMicrotasks();

    expect(bridge.seekRelative).toHaveBeenCalledTimes(2);
    expect(bridge.seekRelative).toHaveBeenLastCalledWith(-0.16);

    playerActions.setSeeking(true);
    playerActions.setSeeking(false);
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

  it("cancels queued steps when a seek supersedes them", async () => {
    const first = stepFrame(-1);
    const second = stepFrame(-1);
    await flushMicrotasks();
    expect(bridge.seekRelative).toHaveBeenCalledTimes(1);

    await seekTo(10, true);
    await Promise.all([first, second]);

    expect(bridge.seekExact).toHaveBeenCalledWith(10);
    expect(usePlayerStore.getState().stepPending).toBe(0);
  });
});
