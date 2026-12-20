import { describe, expect, it } from "vitest";

import {
  DEFAULT_FOLDER_BROWSER,
  FOLDER_SORT_OPTIONS,
  firstVideoByName,
  folderDisplayName,
  normalizeFolderLayout,
  normalizeFolderSidebarCollapsed,
  normalizeFolderSort,
  pathsEqual,
  sortVideoEntries,
} from "./folder-browser";
import type { VideoEntry } from "./types";

const entries: VideoEntry[] = [
  {
    path: "C:/Videos/clip 10.mp4",
    filename: "clip 10.mp4",
    sizeBytes: 300,
    modifiedMs: 2_000,
  },
  {
    path: "C:/Videos/Alpha.mkv",
    filename: "Alpha.mkv",
    sizeBytes: 100,
    modifiedMs: 3_000,
  },
  {
    path: "C:/Videos/clip 2.mp4",
    filename: "clip 2.mp4",
    sizeBytes: 500,
    modifiedMs: 1_000,
  },
];

function names(list: VideoEntry[]): string[] {
  return list.map((entry) => entry.filename);
}

describe("folder browser sorting and layout", () => {
  it("offers name, modified, size and duration sorts", () => {
    expect(DEFAULT_FOLDER_BROWSER).toEqual({
      sort: "name-asc",
      layout: "single",
      sidebarCollapsed: false,
    });
    expect(FOLDER_SORT_OPTIONS.map((option) => option.value)).toEqual([
      "name-asc",
      "name-desc",
      "modified-desc",
      "modified-asc",
      "size-desc",
      "size-asc",
      "duration-desc",
      "duration-asc",
    ]);
  });

  it("normalizes persisted sort and layout values", () => {
    expect(normalizeFolderSort("size-desc")).toBe("size-desc");
    expect(normalizeFolderSort("bogus")).toBe("name-asc");
    expect(normalizeFolderSort(undefined)).toBe("name-asc");
    expect(normalizeFolderLayout("double")).toBe("double");
    expect(normalizeFolderLayout("triple")).toBe("single");
    expect(normalizeFolderLayout(null)).toBe("single");
    expect(normalizeFolderSidebarCollapsed(true)).toBe(true);
    expect(normalizeFolderSidebarCollapsed("true")).toBe(false);
    expect(normalizeFolderSidebarCollapsed(null)).toBe(false);
  });

  it("sorts names alphabetically by default, including natural numbers", () => {
    expect(names(sortVideoEntries(entries, "name-asc"))).toEqual([
      "Alpha.mkv",
      "clip 2.mp4",
      "clip 10.mp4",
    ]);
    expect(names(sortVideoEntries(entries, "name-desc"))).toEqual([
      "clip 10.mp4",
      "clip 2.mp4",
      "Alpha.mkv",
    ]);
  });

  it("picks the first video by name regardless of current sort", () => {
    expect(firstVideoByName(entries)?.filename).toBe("Alpha.mkv");
    expect(firstVideoByName([])).toBeNull();
  });

  it("sorts by modification time and size in both directions", () => {
    expect(names(sortVideoEntries(entries, "modified-desc"))).toEqual([
      "Alpha.mkv",
      "clip 10.mp4",
      "clip 2.mp4",
    ]);
    expect(names(sortVideoEntries(entries, "modified-asc"))).toEqual([
      "clip 2.mp4",
      "clip 10.mp4",
      "Alpha.mkv",
    ]);
    expect(names(sortVideoEntries(entries, "size-desc"))).toEqual([
      "clip 2.mp4",
      "clip 10.mp4",
      "Alpha.mkv",
    ]);
    expect(names(sortVideoEntries(entries, "size-asc"))).toEqual([
      "Alpha.mkv",
      "clip 10.mp4",
      "clip 2.mp4",
    ]);
  });

  it("sorts known durations and always puts unknown durations last", () => {
    const durations = {
      "C:/Videos/clip 10.mp4": 70,
      "C:/Videos/Alpha.mkv": 40,
    };
    expect(names(sortVideoEntries(entries, "duration-desc", durations))).toEqual([
      "clip 10.mp4",
      "Alpha.mkv",
      "clip 2.mp4",
    ]);
    expect(names(sortVideoEntries(entries, "duration-asc", durations))).toEqual([
      "Alpha.mkv",
      "clip 10.mp4",
      "clip 2.mp4",
    ]);
    expect(names(sortVideoEntries(entries, "duration-desc", {}))).toEqual([
      "Alpha.mkv",
      "clip 2.mp4",
      "clip 10.mp4",
    ]);
  });

  it("does not mutate the provided entries", () => {
    const original = names(entries);
    sortVideoEntries(entries, "size-desc");
    expect(names(entries)).toEqual(original);
  });

  it("displays folder names and compares paths across separators and case", () => {
    expect(folderDisplayName("C:\\Videos\\Watchlist")).toBe("Watchlist");
    expect(folderDisplayName("C:/Videos/Watchlist/")).toBe("Watchlist");
    expect(folderDisplayName("/home/me/videos")).toBe("videos");
    expect(pathsEqual("C:\\Videos\\Alpha.mkv", "c:/videos/Alpha.mkv")).toBe(true);
    expect(pathsEqual("C:/Videos/a.mkv", "C:/Videos/b.mkv")).toBe(false);
    expect(pathsEqual(null, "C:/Videos/a.mkv")).toBe(false);
  });
});
