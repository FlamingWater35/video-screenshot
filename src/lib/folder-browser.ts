import type { FolderBrowserSettings, FolderLayout, FolderSort, VideoEntry } from "./types";

export const DEFAULT_FOLDER_BROWSER: FolderBrowserSettings = {
  sort: "name-asc",
  layout: "single",
  sidebarCollapsed: false,
};

export const FOLDER_SORT_OPTIONS: Array<{ value: FolderSort; label: string }> = [
  { value: "name-asc", label: "Name · A to Z" },
  { value: "name-desc", label: "Name · Z to A" },
  { value: "modified-desc", label: "Modified · newest" },
  { value: "modified-asc", label: "Modified · oldest" },
  { value: "size-desc", label: "Size · largest" },
  { value: "size-asc", label: "Size · smallest" },
  { value: "duration-desc", label: "Duration · longest" },
  { value: "duration-asc", label: "Duration · shortest" },
];

const SORT_VALUES = new Set<string>(FOLDER_SORT_OPTIONS.map((option) => option.value));

const nameCollator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

export function normalizeFolderSort(value: unknown): FolderSort {
  return typeof value === "string" && SORT_VALUES.has(value)
    ? (value as FolderSort)
    : DEFAULT_FOLDER_BROWSER.sort;
}

export function normalizeFolderLayout(value: unknown): FolderLayout {
  return value === "single" || value === "double" ? value : DEFAULT_FOLDER_BROWSER.layout;
}

export function normalizeFolderSidebarCollapsed(value: unknown): boolean {
  return value === true;
}

function compareNames(left: VideoEntry, right: VideoEntry): number {
  return (
    nameCollator.compare(left.filename, right.filename) ||
    left.filename.localeCompare(right.filename) ||
    left.path.localeCompare(right.path)
  );
}

function validDuration(
  durations: Readonly<Record<string, number | null | undefined>>,
  entry: VideoEntry,
): number | null {
  const duration = durations[entry.path];
  return duration != null && Number.isFinite(duration) && duration > 0 ? duration : null;
}

function compareNumber(left: number, right: number, direction: "asc" | "desc"): number {
  return direction === "asc" ? left - right : right - left;
}

export function compareVideoEntries(
  left: VideoEntry,
  right: VideoEntry,
  sort: FolderSort,
  durations: Readonly<Record<string, number | null | undefined>> = {},
): number {
  switch (sort) {
    case "name-asc":
      return compareNames(left, right);
    case "name-desc":
      return compareNames(right, left);
    case "modified-desc":
      return compareNumber(left.modifiedMs, right.modifiedMs, "desc") || compareNames(left, right);
    case "modified-asc":
      return compareNumber(left.modifiedMs, right.modifiedMs, "asc") || compareNames(left, right);
    case "size-desc":
      return compareNumber(left.sizeBytes, right.sizeBytes, "desc") || compareNames(left, right);
    case "size-asc":
      return compareNumber(left.sizeBytes, right.sizeBytes, "asc") || compareNames(left, right);
    case "duration-desc":
    case "duration-asc": {
      const leftDuration = validDuration(durations, left);
      const rightDuration = validDuration(durations, right);
      if (leftDuration === null && rightDuration === null) return compareNames(left, right);
      if (leftDuration === null) return 1;
      if (rightDuration === null) return -1;
      const direction = sort === "duration-desc" ? "desc" : "asc";
      return compareNumber(leftDuration, rightDuration, direction) || compareNames(left, right);
    }
  }
}

export function sortVideoEntries(
  entries: readonly VideoEntry[],
  sort: FolderSort,
  durations: Readonly<Record<string, number | null | undefined>> = {},
): VideoEntry[] {
  return [...entries].sort((left, right) => compareVideoEntries(left, right, sort, durations));
}

export function firstVideoByName(entries: readonly VideoEntry[]): VideoEntry | null {
  if (entries.length === 0) return null;
  return sortVideoEntries(entries, "name-asc")[0] ?? null;
}

export function folderDisplayName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const name = trimmed.split(/[\\/]/).pop();
  return name || path;
}

export function pathsEqual(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) return false;
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return normalize(left) === normalize(right);
}

export function formatModifiedTime(modifiedMs: number): string {
  if (!Number.isFinite(modifiedMs) || modifiedMs <= 0) return "Unknown date";
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(modifiedMs));
  } catch {
    return "Unknown date";
  }
}
