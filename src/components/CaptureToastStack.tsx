import { AlertTriangle, Camera, FolderOpen, Info, X } from "lucide-react";
import { useRef } from "react";

import { cn } from "@/components/ui/primitives";
import { revealItem } from "@/lib/bridge";
import { useVideoOverlay } from "@/lib/video-overlays";
import type { Toast, ToastKind } from "@/stores/uiStore";
import { useUiStore } from "@/stores/uiStore";

const ICONS = {
  capture: Camera,
  error: AlertTriangle,
  info: Info,
} as const;

const ACCENTS: Record<ToastKind, { border: string; icon: string }> = {
  capture: { border: "border-l-amber/70", icon: "text-amber" },
  error: { border: "border-l-danger/70", icon: "text-danger" },
  info: { border: "border-l-line", icon: "text-muted" },
};

function ToastItem({ toast }: { toast: Toast }) {
  const dismissToast = useUiStore((state) => state.dismissToast);
  const ref = useRef<HTMLDivElement | null>(null);
  useVideoOverlay(ref, true);
  const Icon = ICONS[toast.kind];
  const accent = ACCENTS[toast.kind];

  const reveal = () => {
    const path = toast.path;
    if (!path) return;
    dismissToast(toast.id);
    void revealItem(path).catch((error: unknown) => {
      useUiStore.getState().pushToast({
        kind: "error",
        title: "Could not open the folder",
        detail: error instanceof Error ? error.message : path,
      });
    });
  };

  return (
    <div
      ref={ref}
      className={cn(
        "panel-surface animate-toast-in pointer-events-auto w-[320px] max-w-[calc(100vw-24px)] shrink-0 rounded-xl border-l-2 py-2.5 pl-3 pr-2.5",
        accent.border,
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className={cn("mt-0.5 shrink-0", accent.icon)}
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <p
              className="min-w-0 flex-1 truncate font-mono text-[0.71875rem] leading-5 text-text"
              title={toast.title}
            >
              {toast.title}
            </p>
            <button
              type="button"
              aria-label={`Dismiss ${toast.title}`}
              title="Dismiss"
              onClick={() => dismissToast(toast.id)}
              className="-mr-0.5 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-faint transition-colors hover:bg-white/[0.06] hover:text-text"
            >
              <X size={12} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>

          {toast.detail ? (
            <p
              className="mt-0.5 truncate text-[0.6875rem] leading-4 text-muted"
              title={toast.detail}
            >
              {toast.detail}
            </p>
          ) : null}

          {toast.kind === "capture" ? (
            <div className="mt-2 flex items-center gap-2">
              {toast.mode ? (
                <span
                  className={cn(
                    "rounded-[4px] border px-1.5 py-px font-mono text-[0.5625rem] uppercase leading-4 tracking-[0.16em]",
                    toast.mode === "subs"
                      ? "border-amber/40 bg-amber/10 text-amber"
                      : "border-line/80 text-muted",
                  )}
                >
                  {toast.mode === "subs" ? "Subs" : "Raw"}
                </span>
              ) : null}

              {toast.path ? (
                <button
                  type="button"
                  onClick={reveal}
                  className="no-drag flex items-center gap-1.5 rounded-md border border-line/70 bg-white/[0.03] px-1.5 py-0.5 text-[0.6875rem] font-medium text-text/85 transition-colors hover:border-line hover:bg-white/[0.07]"
                >
                  <FolderOpen size={12} strokeWidth={1.9} aria-hidden="true" />
                  Show in folder
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function CaptureToastStack() {
  const toasts = useUiStore((state) => state.toasts);
  const visible = toasts.slice(-3);
  if (visible.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none absolute bottom-full right-3 z-40 flex w-max max-w-[calc(100vw-24px)] flex-wrap items-stretch justify-end gap-2 pb-2"
    >
      {visible.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
