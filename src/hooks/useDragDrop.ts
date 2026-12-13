import { useEffect } from "react";

import { addSubtitle, isDemo, isTauri } from "@/lib/bridge";
import { openPath } from "@/lib/playerController";
import { SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS } from "@/lib/types";
import { useUiStore } from "@/stores/uiStore";

function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Native file-drop → open video or attach an external subtitle. */
export function useDragDrop(): void {
  useEffect(() => {
    if (!isTauri || isDemo) return;

    let unlisten: (() => void) | undefined;
    let disposed = false;

    void import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      const stop = await getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type !== "drop") return;
        const [path] = payload.paths;
        if (!path) return;
        const extension = extensionOf(path);
        if ((VIDEO_EXTENSIONS as readonly string[]).includes(extension)) {
          void openPath(path);
        } else if ((SUBTITLE_EXTENSIONS as readonly string[]).includes(extension)) {
          void addSubtitle(path);
        } else {
          useUiStore.getState().pushToast({
            kind: "info",
            title: "Unsupported file",
            detail: path,
          });
        }
      });
      if (disposed) stop();
      else unlisten = stop;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
