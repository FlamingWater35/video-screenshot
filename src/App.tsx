import { useEffect } from "react";

import AppShell from "./components/AppShell";
import { useDragDrop } from "./hooks/useDragDrop";
import { useHotkeys } from "./hooks/useHotkeys";
import { usePlayerBridge } from "./hooks/usePlayerBridge";
import { useUpdater } from "./hooks/useUpdater";
import { savePersistedSettings } from "./lib/settings-storage";
import {
  captureFrame,
  nudge,
  openVideoDialog,
  stepFrame,
  toggleFullscreen,
  togglePlayback,
  toggleSubtitles,
} from "./lib/playerController";
import { useSettingsStore } from "./stores/settingsStore";

function useSettingsPersistence(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useSettingsStore.subscribe((state, previous) => {
      if (!state.hydrated) return;
      if (
        state.output === previous.output &&
        state.playback === previous.playback &&
        state.keybinds === previous.keybinds &&
        state.folderBrowser === previous.folderBrowser
      ) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        void savePersistedSettings({
          output: state.output,
          playback: state.playback,
          keybinds: state.keybinds,
          folder: state.folderBrowser,
        });
      }, 350);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);
}

export default function App() {
  const hydrated = useSettingsStore((state) => state.hydrated);

  usePlayerBridge();
  useDragDrop();
  useUpdater();
  useSettingsPersistence();

  useHotkeys({
    playPause: () => void togglePlayback(),
    stepBack: (event) => void stepFrame(-1, event.repeat),
    stepForward: (event) => void stepFrame(1, event.repeat),
    seekShortBack: () => void nudge("back", "short"),
    seekShortForward: () => void nudge("forward", "short"),
    seekLongBack: () => void nudge("back", "long"),
    seekLongForward: () => void nudge("forward", "long"),
    captureRaw: () => void captureFrame(false),
    captureSubs: () => void captureFrame(true),
    toggleSubtitles: () => void toggleSubtitles(),
    toggleSettings: () => useSettingsStore.getState().toggleDrawer(),
    toggleFullscreen: () => void toggleFullscreen(),
    openFile: () => void openVideoDialog(),
  });

  if (!hydrated) {
    return (
      <div className="flex h-dvh w-screen items-center justify-center bg-void">
        <div className="flex items-center gap-3 text-[0.75rem] text-faint">
          <span className="h-1.5 w-1.5 rounded-full bg-amber animate-pulse-amber" />
          Preparing the stage
        </div>
      </div>
    );
  }

  return <AppShell />;
}
