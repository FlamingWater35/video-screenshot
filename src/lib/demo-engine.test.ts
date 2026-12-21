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
  webpQuality: 90,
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

  it("writes WebP captures with the webp extension", async () => {
    collect();

    const result = await demoEngine.capture({
      ...OPTIONS,
      includeSubtitles: false,
      format: "webp",
    });

    expect(result.filename.endsWith("_raw.webp")).toBe(true);
  });

  it("brackets a seek with seeking true/false and reports its settled id", () => {
    const events = collect();
    events.length = 0;

    const seekId = demoEngine.seek(12.5);

    expect(events.map((event) => event.event)).toEqual([
      "seeking",
      "timePos",
      "seeking",
      "seekSettled",
    ]);
    expect(events[0]).toMatchObject({ event: "seeking", data: true });
    expect(events[1]).toMatchObject({ event: "timePos", data: 12.5 });
    expect(events[2]).toMatchObject({ event: "seeking", data: false });
    expect(events[3]).toMatchObject({ event: "seekSettled", data: seekId });
  });
});
