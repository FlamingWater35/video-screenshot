import { LoaderCircle } from "lucide-react";

import { basename } from "@/lib/format";

/**
 * Covers the stage while the player opens a file, so switching videos never
 * flashes the "open a video" greeting. The first frame has not arrived yet;
 * once it does, the native surface is revealed underneath the webview.
 */
export default function LoadingStage({ path }: { path: string | null }) {
  const filename = path ? basename(path) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="loading-stage-bg absolute inset-0 z-10 flex items-center justify-center overflow-hidden px-6"
    >
      <div
        aria-hidden="true"
        className="sprockets pointer-events-none absolute inset-x-8 top-5 h-[7px] opacity-20"
      />
      <div
        aria-hidden="true"
        className="sprockets pointer-events-none absolute inset-x-8 bottom-5 h-[7px] opacity-20"
      />

      <div className="animate-stage-in relative w-full max-w-[430px]">
        <div className="flex items-center gap-4">
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-line/70 bg-white/[0.025]">
            <span
              aria-hidden="true"
              className="absolute inset-0 animate-pulse-amber rounded-2xl border border-amber/25"
            />
            <LoaderCircle
              size={24}
              strokeWidth={1.6}
              className="animate-spin text-amber"
              aria-hidden="true"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 font-mono text-[0.625rem] uppercase tracking-[0.2em] text-amber/80">
              <span aria-hidden="true" className="h-px w-4 bg-amber/50" />
              Loading reel
            </p>
            <h2
              className="mt-1.5 truncate text-[1.0625rem] font-medium tracking-[-0.02em] text-text"
              title={path ?? undefined}
            >
              {filename ?? "Opening video…"}
            </h2>
            <p className="mt-1 truncate text-[0.75rem] text-faint">
              Decoding the first frame at native resolution
            </p>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="mt-6 h-[2px] overflow-hidden rounded-full bg-white/[0.08]"
        >
          <span className="block h-full w-2/5 animate-loading-sweep rounded-full bg-gradient-to-r from-transparent via-amber to-transparent" />
        </div>
        <div className="mt-3 flex items-center justify-between font-mono text-[0.5625rem] uppercase tracking-[0.14em] text-faint">
          <span>Preparing frame 0</span>
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-1 w-1 animate-pulse-amber rounded-full bg-amber"
            />
            libmpv
          </span>
        </div>
      </div>
    </div>
  );
}
