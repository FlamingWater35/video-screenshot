import { afterEach, describe, expect, it } from "vitest";

import { DEMO_MEDIA_PATH, demoEngine } from "./demo-engine";
import type { CaptureOptions, PlayerEvent } from "./types";

const OPTIONS: CaptureOptions = {
  includeSubtitles: true,
  directory: "C:/Pictures/VideoScreenshot",
  template: "{video_name}_{timestamp}_{subs_flag}.{ext}",
  format: "png",
  pngCompression: 6,
  jpegQuality: 92,
  highBitDepth: false,
  tagColorspace: true,
  overwrite: false,
};

function collect(): PlayerEvent[] {
  const events: PlayerEvent[] = [];
  demoEngine.attach((event) => events.push(event));
  return events;
}

afterEach(() => {
  demoEngine.detach();
});

describe("DemoEngine", () => {
  it("emits the full initial snapshot for the demo media", () => {
    const events = collect();

    expect(events.map((event) => event.event)).toEqual([
      "media",
      "duration",
      "videoParams",
      "tracks",
      "paused",
      "speed",
      "timePos",
    ]);

    const media = events.find((event) => event.event === "media");
    expect(media && media.data).toMatchObject({
      path: DEMO_MEDIA_PATH,
      width: 3840,
      height: 2160,
    });
  });

  it("keeps the capture at source resolution and marks subtitle mode", async () => {
    collect();

    const result = await demoEngine.capture(OPTIONS);

    expect(result.width).toBe(3840);
    expect(result.height).toBe(2160);
    expect(result.mode).toBe("subs");
    expect(result.filename).toMatch(
      /^Blade_Runner_2049_2017_2160p_HDR_\d{2}-\d{2}-\d{2}\.\d{3}_subs\.png$/,
    );
    expect(result.path.startsWith("C:/Pictures/VideoScreenshot/")).toBe(true);
  });

  it("marks raw captures and honours the requested extension", async () => {
    collect();

    const result = await demoEngine.capture({
      ...OPTIONS,
      includeSubtitles: false,
      format: "jpg",
    });

    expect(result.mode).toBe("raw");
    expect(result.filename.endsWith("_raw.jpg")).toBe(true);
  });
});
