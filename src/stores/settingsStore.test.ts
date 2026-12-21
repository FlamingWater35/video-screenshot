import { beforeEach, describe, expect, it } from "vitest";

import type { RuntimeInfo } from "@/lib/types";
import { buildCaptureOptions, useSettingsStore } from "./settingsStore";

const RUNTIME: RuntimeInfo = {
  platform: "windows",
  version: "test",
  mpvVersion: "test",
  vo: "gpu",
  demo: false,
  defaultOutputDir: "C:/Pictures/VideoScreenshot",
  safeGraphicsRecommended: false,
  totalMemoryMb: null,
  logicalCpus: 4,
  thumbnailConcurrency: 2,
  webpSupported: true,
};

beforeEach(() => {
  useSettingsStore.getState().hydrate(RUNTIME, null);
});

describe("output settings", () => {
  it("defaults new output to JPEG with the recommended qualities", () => {
    const output = useSettingsStore.getState().output;

    expect(output.format).toBe("jpg");
    expect(output.jpegQuality).toBe(95);
    expect(output.webpQuality).toBe(90);
  });

  it("keeps WebP only when it is supported and falls back to JPEG otherwise", () => {
    useSettingsStore
      .getState()
      .hydrate({ ...RUNTIME, webpSupported: true }, { output: { format: "webp" } });
    expect(useSettingsStore.getState().output.format).toBe("webp");

    useSettingsStore
      .getState()
      .hydrate({ ...RUNTIME, webpSupported: false }, { output: { format: "webp" } });
    expect(useSettingsStore.getState().output.format).toBe("jpg");
  });

  it("passes WebP quality into capture options", () => {
    useSettingsStore.getState().updateOutput({ format: "webp", webpQuality: 84 });
    const options = buildCaptureOptions(false);

    expect(options.format).toBe("webp");
    expect(options.webpQuality).toBe(84);
  });
});
