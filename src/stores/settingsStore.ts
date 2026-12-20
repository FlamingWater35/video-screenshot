import { create } from "zustand";

import {
  DEFAULT_FOLDER_BROWSER,
  normalizeFolderLayout,
  normalizeFolderSidebarCollapsed,
  normalizeFolderSort,
} from "@/lib/folder-browser";
import { normalizeCombo } from "@/lib/keycombo";
import {
  normalizeCacheProfile,
  normalizeDebounceMode,
  normalizeFrameStepMode,
  normalizeRenderPath,
} from "@/lib/performance";
import type {
  ActionId,
  AppPlatform,
  CaptureOptions,
  FolderBrowserSettings,
  FolderLayout,
  FolderSort,
  KeybindMap,
  OutputFormat,
  OutputSettings,
  PlaybackSettings,
  RuntimeInfo,
} from "@/lib/types";
import { DEFAULT_KEYBINDS, DEFAULT_TEMPLATE } from "@/lib/types";

export type SettingsTab = "keybinds" | "output" | "performance" | "updates";

export interface PersistedSettings {
  output?: Partial<OutputSettings>;
  playback?: Partial<PlaybackSettings>;
  keybinds?: Partial<KeybindMap>;
  folder?: Partial<FolderBrowserSettings>;
}

interface SettingsStore {
  hydrated: boolean;
  demoMode: boolean;
  platform: AppPlatform;
  runtime: RuntimeInfo | null;
  output: OutputSettings;
  playback: PlaybackSettings;
  keybinds: KeybindMap;
  folderBrowser: FolderBrowserSettings;
  drawerOpen: boolean;
  activeTab: SettingsTab;
  capturingAction: ActionId | null;
  keybindError: string | null;

  hydrate: (runtime: RuntimeInfo, persisted: PersistedSettings | null) => void;
  updateOutput: (patch: Partial<OutputSettings>) => void;
  updatePlayback: (patch: Partial<PlaybackSettings>) => void;
  setFormat: (format: OutputFormat) => void;
  setFolderSort: (sort: FolderSort) => void;
  setFolderLayout: (layout: FolderLayout) => void;
  setFolderSidebarCollapsed: (collapsed: boolean) => void;
  setDrawerOpen: (open: boolean) => void;
  toggleDrawer: () => void;
  setActiveTab: (tab: SettingsTab) => void;
  beginKeyCapture: (action: ActionId) => void;
  cancelKeyCapture: () => void;
  assignKeybind: (action: ActionId, combo: string) => boolean;
  clearKeybind: (action: ActionId) => void;
  resetKeybinds: () => void;
  resetAll: () => void;
}

const defaultOutput = (directory: string): OutputSettings => ({
  directory,
  template: DEFAULT_TEMPLATE,
  format: "png",
  pngCompression: 3,
  jpegQuality: 95,
  highBitDepth: false,
  tagColorspace: true,
  overwrite: false,
});

const defaultPlayback: PlaybackSettings = {
  hwdec: true,
  renderPath: "auto",
  cacheProfile: "auto",
  debounceMode: "auto",
  frameStepMode: "auto",
  seekShort: 5,
  seekLong: 30,
  safeGraphics: false,
};

function mergeKeybinds(persisted?: Partial<KeybindMap>): KeybindMap {
  const merged = {} as KeybindMap;
  for (const [action, combos] of Object.entries(DEFAULT_KEYBINDS) as [ActionId, string[]][]) {
    const override = persisted?.[action];
    merged[action] = Array.isArray(override) && override.length > 0 ? override : combos;
  }
  return merged;
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  hydrated: false,
  demoMode: false,
  platform: "unknown",
  runtime: null,
  output: defaultOutput(""),
  playback: { ...defaultPlayback },
  keybinds: mergeKeybinds(),
  folderBrowser: { ...DEFAULT_FOLDER_BROWSER },
  drawerOpen: false,
  activeTab: "output",
  capturingAction: null,
  keybindError: null,

  hydrate: (runtime, persisted) => {
    const directory = persisted?.output?.directory?.trim() || runtime.defaultOutputDir;
    const persistedPlayback = persisted?.playback;
    set({
      hydrated: true,
      demoMode: runtime.demo,
      platform: runtime.platform,
      runtime,
      output: { ...defaultOutput(directory), ...persisted?.output, directory },
      playback: {
        hwdec: persistedPlayback?.hwdec ?? defaultPlayback.hwdec,
        renderPath: normalizeRenderPath(persistedPlayback?.renderPath),
        cacheProfile: normalizeCacheProfile(persistedPlayback?.cacheProfile),
        debounceMode: normalizeDebounceMode(persistedPlayback?.debounceMode),
        frameStepMode: normalizeFrameStepMode(persistedPlayback?.frameStepMode),
        seekShort: persistedPlayback?.seekShort ?? defaultPlayback.seekShort,
        seekLong: persistedPlayback?.seekLong ?? defaultPlayback.seekLong,
        safeGraphics: persistedPlayback?.safeGraphics ?? defaultPlayback.safeGraphics,
      },
      keybinds: mergeKeybinds(persisted?.keybinds),
      folderBrowser: {
        sort: normalizeFolderSort(persisted?.folder?.sort),
        layout: normalizeFolderLayout(persisted?.folder?.layout),
        sidebarCollapsed: normalizeFolderSidebarCollapsed(persisted?.folder?.sidebarCollapsed),
      },
      capturingAction: null,
      keybindError: null,
    });
  },

  updateOutput: (patch) => set((state) => ({ output: { ...state.output, ...patch } })),
  updatePlayback: (patch) => set((state) => ({ playback: { ...state.playback, ...patch } })),
  setFormat: (format) => set((state) => ({ output: { ...state.output, format } })),
  setFolderSort: (sort) => set((state) => ({ folderBrowser: { ...state.folderBrowser, sort } })),
  setFolderLayout: (layout) =>
    set((state) => ({ folderBrowser: { ...state.folderBrowser, layout } })),
  setFolderSidebarCollapsed: (sidebarCollapsed) =>
    set((state) => ({ folderBrowser: { ...state.folderBrowser, sidebarCollapsed } })),
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  toggleDrawer: () => set((state) => ({ drawerOpen: !state.drawerOpen })),
  setActiveTab: (activeTab) => set({ activeTab }),

  beginKeyCapture: (action) => set({ capturingAction: action, keybindError: null }),
  cancelKeyCapture: () => set({ capturingAction: null, keybindError: null }),

  assignKeybind: (action, combo) => {
    const normalized = normalizeCombo(combo);
    if (!normalized) return false;
    const { keybinds } = get();
    const conflict = (Object.entries(keybinds) as [ActionId, string[]][]).find(
      ([other, combos]) =>
        other !== action && combos.some((candidate) => normalizeCombo(candidate) === normalized),
    );
    if (conflict) {
      set({ keybindError: `Already bound to “${conflict[0]}”` });
      return false;
    }
    set({
      keybinds: { ...keybinds, [action]: [normalized] },
      capturingAction: null,
      keybindError: null,
    });
    return true;
  },

  clearKeybind: (action) => {
    const { keybinds } = get();
    set({ keybinds: { ...keybinds, [action]: [] }, keybindError: null });
  },

  resetKeybinds: () => set({ keybinds: mergeKeybinds(), keybindError: null }),

  resetAll: () =>
    set((state) => ({
      output: defaultOutput(state.runtime?.defaultOutputDir ?? ""),
      playback: { ...defaultPlayback },
      keybinds: mergeKeybinds(),
      folderBrowser: { ...DEFAULT_FOLDER_BROWSER },
      keybindError: null,
    })),
}));

export function buildCaptureOptions(includeSubtitles: boolean): CaptureOptions {
  const { output } = useSettingsStore.getState();
  return {
    includeSubtitles,
    directory: output.directory,
    template: output.template,
    format: output.format,
    pngCompression: output.pngCompression,
    jpegQuality: output.jpegQuality,
    highBitDepth: output.highBitDepth,
    tagColorspace: output.tagColorspace,
    overwrite: output.overwrite,
  };
}
