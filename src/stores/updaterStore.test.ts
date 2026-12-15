import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UpdateCheck, UpdateProgress } from "@/lib/types";

const bridge = vi.hoisted(() => ({
  checkForUpdate: vi.fn(),
  downloadUpdate: vi.fn(),
  applyUpdate: vi.fn(),
  openReleasePage: vi.fn(),
}));

vi.mock("@/lib/bridge", () => bridge);

import { selectUpdateAvailable, useUpdaterStore } from "./updaterStore";

const available: UpdateCheck = {
  currentVersion: "1.2.0",
  latestVersion: "1.3.0",
  available: true,
  selfUpdate: true,
  releaseUrl: "https://github.com/FlamingWater35/video-screenshot/releases/tag/v1.3.0",
  releaseName: "Video Screenshot v1.3.0",
  assetName: "VideoScreenshot_1.3.0_x64_setup.exe",
  assetSize: 100,
};

describe("updater store", () => {
  beforeEach(() => {
    bridge.checkForUpdate.mockReset();
    bridge.downloadUpdate.mockReset();
    bridge.applyUpdate.mockReset();
    bridge.openReleasePage.mockReset();
    useUpdaterStore.setState({
      phase: "idle",
      check: null,
      progress: null,
      error: null,
      restartPrompt: false,
    });
  });

  it("advertises an available update", async () => {
    bridge.checkForUpdate.mockResolvedValue(available);

    await useUpdaterStore.getState().checkForUpdates();

    const state = useUpdaterStore.getState();
    expect(state.phase).toBe("available");
    expect(state.check?.latestVersion).toBe("1.3.0");
    expect(selectUpdateAvailable(state)).toBe(true);
  });

  it("does not advertise when the app is up to date", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      ...available,
      available: false,
      latestVersion: "1.2.0",
    });

    await useUpdaterStore.getState().checkForUpdates();

    const state = useUpdaterStore.getState();
    expect(state.phase).toBe("up-to-date");
    expect(selectUpdateAvailable(state)).toBe(false);
  });

  it("tracks download progress and asks for a restart", async () => {
    bridge.checkForUpdate.mockResolvedValue(available);
    bridge.downloadUpdate.mockImplementation(
      async (onProgress: (progress: UpdateProgress) => void) => {
        onProgress({ downloaded: 50, total: 100, percent: 50 });
        onProgress({ downloaded: 100, total: 100, percent: 100 });
        return { version: "1.3.0", assetName: available.assetName ?? "", size: 100 };
      },
    );
    await useUpdaterStore.getState().checkForUpdates();

    await useUpdaterStore.getState().download();

    const state = useUpdaterStore.getState();
    expect(state.phase).toBe("ready");
    expect(state.restartPrompt).toBe(true);
    expect(state.progress).toEqual({ downloaded: 100, total: 100, percent: 100 });
    expect(selectUpdateAvailable(state)).toBe(true);

    useUpdaterStore.getState().deferRestart();
    expect(useUpdaterStore.getState().restartPrompt).toBe(false);
    expect(useUpdaterStore.getState().phase).toBe("ready");
  });

  it("reports download errors without losing the available release", async () => {
    bridge.checkForUpdate.mockResolvedValue(available);
    bridge.downloadUpdate.mockRejectedValue(new Error("network down"));
    await useUpdaterStore.getState().checkForUpdates();

    await useUpdaterStore.getState().download();

    const state = useUpdaterStore.getState();
    expect(state.phase).toBe("error");
    expect(state.error).toBe("network down");
    expect(state.check?.available).toBe(true);
    expect(selectUpdateAvailable(state)).toBe(true);
  });

  it("enters installing on apply and recovers if it fails", async () => {
    bridge.applyUpdate.mockRejectedValue(new Error("installer failed"));
    useUpdaterStore.setState({
      phase: "ready",
      check: available,
      restartPrompt: true,
    });

    await useUpdaterStore.getState().apply();

    const state = useUpdaterStore.getState();
    expect(state.phase).toBe("error");
    expect(state.error).toBe("installer failed");
    expect(state.restartPrompt).toBe(false);
  });

  it("ignores checks while a download is in progress or ready", async () => {
    bridge.checkForUpdate.mockResolvedValue(available);
    useUpdaterStore.setState({ phase: "ready", check: available });

    await useUpdaterStore.getState().checkForUpdates();

    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });
});
