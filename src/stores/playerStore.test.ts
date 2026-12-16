import { beforeEach, describe, expect, it } from "vitest";

import type { MediaInfo } from "@/lib/types";
import { playerActions, usePlayerStore } from "./playerStore";

const media: MediaInfo = {
  path: "D:/Media/Dune_Part_Two_2024_2160p.mkv",
  filename: "Dune_Part_Two_2024_2160p.mkv",
  title: "Dune: Part Two",
  duration: 9960,
  width: 3840,
  height: 2160,
  fps: 24,
  isVfr: false,
};

describe("player loading state", () => {
  beforeEach(() => {
    playerActions.reset();
  });

  it("remembers the pending path while a video loads", () => {
    playerActions.setSeeking(true);
    playerActions.setPaused(false);

    playerActions.setLoading(media.path);

    const state = usePlayerStore.getState();
    expect(state.status).toBe("loading");
    expect(state.loadingPath).toBe(media.path);
    expect(state.paused).toBe(true);
    expect(state.seeking).toBe(false);
  });

  it("drops the pending path when the first frame arrives", () => {
    playerActions.setLoading(media.path);

    playerActions.setMedia(media);

    const state = usePlayerStore.getState();
    expect(state.status).toBe("ready");
    expect(state.loadingPath).toBeNull();
    expect(state.media).toEqual(media);
    expect(state.paused).toBe(true);
  });

  it("drops the pending path when opening fails", () => {
    playerActions.setLoading(media.path);

    playerActions.setError({ code: "MPV", message: "Could not open file" });

    const state = usePlayerStore.getState();
    expect(state.status).toBe("error");
    expect(state.loadingPath).toBeNull();
    expect(state.paused).toBe(true);
  });
});
