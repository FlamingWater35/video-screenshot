import { frameAt, formatFps, formatResolution, formatTimecode } from "@/lib/format";
import { usePlayerStore } from "@/stores/playerStore";

/**
 * Stand-in "frame" for the browser demo (and for a native build without
 * libmpv). It keeps the product intent visible — a paused, high-resolution
 * frame with metadata — instead of an unexplained black void.
 */
export default function DemoStill() {
  const media = usePlayerStore((state) => state.media);
  const timePos = usePlayerStore((state) => state.timePos);
  const paused = usePlayerStore((state) => state.paused);

  if (!media) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(85% 65% at 50% 10%, color-mix(in oklab, var(--color-amber) 16%, transparent), transparent 62%), radial-gradient(70% 55% at 50% 105%, color-mix(in oklab, var(--color-panel) 92%, transparent), transparent 70%), var(--color-void)",
        }}
      />
      <div
        className="absolute inset-0 opacity-40"
        style={{
          background:
            "linear-gradient(112deg, transparent 38%, color-mix(in oklab, var(--color-amber) 10%, transparent) 50%, transparent 62%)",
        }}
      />

      {/* Cinematic bars */}
      <div className="absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-void/90 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-void/95 to-transparent" />

      <div className="absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
        <p className="flex items-center gap-2 font-mono text-[0.625rem] uppercase tracking-[0.3em] text-amber/80">
          <span className="h-px w-6 bg-amber/50" />
          Demo transport · no decode
          <span className="h-px w-6 bg-amber/50" />
        </p>

        <h2 className="mt-6 max-w-[24ch] text-[clamp(1.9rem,4.2vw,3.25rem)] font-medium leading-[1.02] tracking-[-0.04em] text-text">
          {media.title || media.filename}
        </h2>

        <p className="mt-5 font-mono text-[0.6875rem] uppercase tracking-[0.18em] text-muted">
          {formatResolution(media.width, media.height)} · {formatFps(media.fps)} fps · HEVC Main 10
          · HDR10
        </p>

        <p className="mt-8 max-w-[46ch] text-[0.8125rem] leading-relaxed text-faint">
          This is a simulated frame. The native build renders the decoded picture underneath this UI
          — open a real file to replace it.
        </p>
      </div>

      <div className="absolute inset-x-8 bottom-32 flex items-end justify-between font-mono text-[0.625rem] uppercase tracking-[0.14em] text-faint">
        <span>
          {formatTimecode(timePos, { millis: true })} {paused ? "· paused" : "· playing"}
        </span>
        <span>frame ~{frameAt(timePos, media.fps).toLocaleString("en-US")}</span>
      </div>
    </div>
  );
}
