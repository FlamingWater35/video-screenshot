import {
  FilePlus,
  Film,
  FolderOpen,
  LayoutGrid,
  List,
  LoaderCircle,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import FolderThumbnail from "./FolderThumbnail";
import { Button, IconButton, cn } from "./ui/primitives";
import {
  FOLDER_SORT_OPTIONS,
  folderDisplayName,
  formatModifiedTime,
  pathsEqual,
  sortVideoEntries,
} from "@/lib/folder-browser";
import { formatBytes, formatTimecode } from "@/lib/format";
import {
  openFolderDialog,
  openPath,
  openVideoDialog,
  requestThumbnails,
} from "@/lib/playerController";
import { useFolderStore } from "@/stores/folderStore";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

function durationLabel(duration: number | null | undefined): string {
  return duration != null && Number.isFinite(duration) && duration > 0
    ? formatTimecode(duration)
    : "—";
}

function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          className="flex animate-pulse items-center gap-2.5 rounded-lg border border-transparent p-1.5"
        >
          <div className="aspect-video w-[92px] shrink-0 rounded-md bg-white/[0.05]" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="h-2.5 w-4/5 rounded bg-white/[0.06]" />
            <div className="h-2 w-1/2 rounded bg-white/[0.04]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function FolderSidebar() {
  const folder = useFolderStore((state) => state.folder);
  const entries = useFolderStore((state) => state.entries);
  const durations = useFolderStore((state) => state.durations);
  const loading = useFolderStore((state) => state.loading);
  const sort = useSettingsStore((state) => state.folderBrowser.sort);
  const layout = useSettingsStore((state) => state.folderBrowser.layout);
  const collapsed = useSettingsStore((state) => state.folderBrowser.sidebarCollapsed);
  const setFolderSort = useSettingsStore((state) => state.setFolderSort);
  const setFolderLayout = useSettingsStore((state) => state.setFolderLayout);
  const setSidebarCollapsed = useSettingsStore((state) => state.setFolderSidebarCollapsed);
  const status = usePlayerStore((state) => state.status);
  const mediaPath = usePlayerStore((state) => state.media?.path ?? null);
  const loadingPath = usePlayerStore((state) => state.loadingPath);
  const activePath = status === "loading" && loadingPath ? loadingPath : mediaPath;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sortedEntries = useMemo(
    () => sortVideoEntries(entries, sort, durations),
    [entries, sort, durations],
  );

  // Duration sorting needs every file's length, so probe them in the
  // background (two at a time). Other sorts stay lazy and load on scroll.
  useEffect(() => {
    if (!sort.startsWith("duration")) return;
    requestThumbnails(entries.map((entry) => entry.path));
  }, [entries, sort]);

  useEffect(() => {
    if (!activePath) return;
    const node = scrollRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    node?.scrollIntoView({ block: "nearest" });
  }, [activePath, folder, layout, collapsed]);

  if (!folder) return null;

  if (collapsed) {
    return (
      <aside
        aria-label="Folder sidebar"
        data-sidebar-collapsed="true"
        className="relative z-10 flex h-full w-10 shrink-0 flex-col items-center border-r border-line/60 bg-ink pt-3"
      >
        <IconButton label="Expand folder sidebar" onClick={() => setSidebarCollapsed(false)}>
          <PanelLeftOpen size={15} strokeWidth={1.8} aria-hidden="true" />
        </IconButton>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Folder videos"
      data-sidebar-collapsed="false"
      className="relative z-10 flex h-full w-[320px] shrink-0 flex-col border-r border-line/60 bg-ink"
    >
      <div className="border-b border-line/55 px-3 pb-3 pt-2.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[0.5625rem] uppercase tracking-[0.2em] text-amber/75">
              Folder reel
            </p>
            <p
              className="mt-1 truncate text-[0.8125rem] font-medium tracking-[-0.01em] text-text/95"
              title={folder}
            >
              {folderDisplayName(folder)}
            </p>
            <p className="mt-0.5 truncate font-mono text-[0.625rem] text-faint" title={folder}>
              {folder}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton label="Open video file" size="sm" onClick={() => void openVideoDialog()}>
              <FilePlus size={14} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Open another folder"
              size="sm"
              onClick={() => void openFolderDialog()}
            >
              <FolderOpen size={14} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
            <IconButton
              label="Collapse folder sidebar"
              size="sm"
              onClick={() => setSidebarCollapsed(true)}
            >
              <PanelLeftClose size={14} strokeWidth={1.8} aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <select
            aria-label="Sort videos"
            value={sort}
            onChange={(event) => setFolderSort(event.target.value as typeof sort)}
            className="field h-8 min-w-0 flex-1 cursor-pointer py-1 text-[0.6875rem]"
          >
            {FOLDER_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div
            role="group"
            aria-label="Sidebar layout"
            className="flex shrink-0 items-center gap-0.5 rounded-[9px] border border-line/70 bg-black/25 p-0.5"
          >
            <button
              type="button"
              aria-label="Single column"
              title="Single column"
              aria-pressed={layout === "single"}
              onClick={() => setFolderLayout("single")}
              className={cn(
                "flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors",
                layout === "single"
                  ? "bg-white/10 text-amber shadow-[0_0_0_1px_rgba(255,255,255,0.06)_inset]"
                  : "text-faint hover:text-muted",
              )}
            >
              <List size={13} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Two columns"
              title="Two columns"
              aria-pressed={layout === "double"}
              onClick={() => setFolderLayout("double")}
              className={cn(
                "flex h-6 w-7 items-center justify-center rounded-[6px] transition-colors",
                layout === "double"
                  ? "bg-white/10 text-amber shadow-[0_0_0_1px_rgba(255,255,255,0.06)_inset]"
                  : "text-faint hover:text-muted",
              )}
            >
              <LayoutGrid size={13} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-between font-mono text-[0.5625rem] uppercase tracking-[0.14em] text-faint">
          <span>{entries.length === 1 ? "1 video" : `${entries.length} videos`}</span>
          {loading ? (
            <span className="flex items-center gap-1 text-amber/80">
              <LoaderCircle size={11} strokeWidth={2} className="animate-spin" aria-hidden="true" />
              Reading
            </span>
          ) : (
            <span>Local folder</span>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="scroll-area flex-1 overflow-y-auto px-2 pb-4 pt-2">
        {loading && entries.length === 0 ? (
          <SidebarSkeleton />
        ) : sortedEntries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line/70 bg-white/[0.03] text-faint">
              <Film size={17} strokeWidth={1.5} aria-hidden="true" />
            </div>
            <div>
              <p className="text-[0.8125rem] text-text/85">No videos in this folder</p>
              <p className="mt-1 break-all font-mono text-[0.625rem] leading-relaxed text-faint">
                {folder}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="ghost"
                className="h-8 px-2.5 text-[0.6875rem]"
                onClick={() => void openFolderDialog()}
              >
                <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
                Another folder
              </Button>
              <Button
                variant="quiet"
                className="h-8 px-2.5 text-[0.6875rem]"
                onClick={() => void openVideoDialog()}
              >
                <FilePlus size={13} strokeWidth={1.8} aria-hidden="true" />
                Open file
              </Button>
            </div>
          </div>
        ) : layout === "single" ? (
          <div className="flex flex-col gap-1.5">
            {sortedEntries.map((entry) => {
              const active = pathsEqual(entry.path, activePath);
              return (
                <button
                  key={entry.path}
                  type="button"
                  aria-label={`Open ${entry.filename}`}
                  aria-current={active ? "true" : undefined}
                  title={entry.path}
                  data-video-path={entry.path}
                  onClick={() => void openPath(entry.path)}
                  className={cn(
                    "group flex w-full items-center gap-2.5 rounded-lg border p-1.5 text-left transition-colors",
                    active
                      ? "border-amber/55 bg-amber/[0.08]"
                      : "border-transparent hover:border-line/70 hover:bg-white/[0.035]",
                  )}
                >
                  <FolderThumbnail
                    path={entry.path}
                    className="aspect-video w-[92px] shrink-0 rounded-md border border-white/5"
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "line-clamp-2 break-words text-[0.75rem] font-medium leading-[1.3]",
                        active ? "text-amber-hi" : "text-text/90",
                      )}
                    >
                      {entry.filename}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[0.5625rem] uppercase tracking-[0.08em] text-faint">
                      <span className="timecode text-muted">
                        {durationLabel(durations[entry.path])}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(entry.sizeBytes)}</span>
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[0.5625rem] text-faint/80">
                      {formatModifiedTime(entry.modifiedMs)}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {sortedEntries.map((entry) => {
              const active = pathsEqual(entry.path, activePath);
              return (
                <button
                  key={entry.path}
                  type="button"
                  aria-label={`Open ${entry.filename}`}
                  aria-current={active ? "true" : undefined}
                  title={entry.path}
                  data-video-path={entry.path}
                  onClick={() => void openPath(entry.path)}
                  className={cn(
                    "group flex min-w-0 flex-col overflow-hidden rounded-lg border text-left transition-colors",
                    active
                      ? "border-amber/55 bg-amber/[0.08]"
                      : "border-line/50 bg-white/[0.015] hover:border-line hover:bg-white/[0.04]",
                  )}
                >
                  <FolderThumbnail
                    path={entry.path}
                    className="aspect-video w-full border-b border-white/5"
                  />
                  <span className="min-w-0 px-1.5 py-1.5">
                    <span
                      className={cn(
                        "line-clamp-2 break-words text-[0.6875rem] font-medium leading-[1.25]",
                        active ? "text-amber-hi" : "text-text/90",
                      )}
                    >
                      {entry.filename}
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-1 font-mono text-[0.5625rem] text-faint">
                      <span className="timecode text-muted">
                        {durationLabel(durations[entry.path])}
                      </span>
                      <span className="truncate">{formatBytes(entry.sizeBytes)}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
