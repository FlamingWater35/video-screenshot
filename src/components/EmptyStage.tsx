import { FolderOpen } from "lucide-react";

import { Kbd } from "@/components/ui/primitives";
import { displayCombo } from "@/lib/keycombo";
import { openFolderDialog, openVideoDialog } from "@/lib/playerController";
import { useSettingsStore } from "@/stores/settingsStore";

const FEATURE_NOTES = ["Native resolution", "ASS · PGS · SRT", "VFR-safe timestamps"];

function comboParts(combos: string[] | undefined): string[] {
  const first = combos?.[0];
  if (!first) return [];
  const label = displayCombo(first);
  if (!label || label === "—") return [];
  return label.split(" + ").map((part) => (part.length === 1 ? part.toUpperCase() : part));
}

function Keycaps({ parts }: { parts: string[] }) {
  if (parts.length === 0) return <Kbd>—</Kbd>;
  return (
    <span className="flex items-center gap-1">
      {parts.map((part, index) => (
        <span key={`${part}-${index}`} className="flex items-center gap-1">
          {index > 0 ? (
            <span className="text-faint/70" aria-hidden="true">
              +
            </span>
          ) : null}
          <Kbd>{part}</Kbd>
        </span>
      ))}
    </span>
  );
}

/** A strip of film: perforations above and below, one unbroken frame line, an amber registration mark. */
function FilmStrip() {
  return (
    <div className="relative h-8 w-full" aria-hidden="true">
      <div className="sprockets absolute inset-x-0 top-0 h-[7px] opacity-60" />
      <div className="sprockets absolute inset-x-0 bottom-0 h-[7px] opacity-60" />
      <div className="absolute inset-x-0 top-1/2 h-px bg-gradient-to-r from-transparent via-line/80 to-transparent" />
      <span className="absolute left-0 top-1/2 h-1 w-1 -translate-y-1/2 rounded-[1px] bg-amber/80" />
    </div>
  );
}

export default function EmptyStage() {
  const keybinds = useSettingsStore((state) => state.keybinds);
  const openKeys = comboParts(keybinds.openFile);
  const captureKeys = comboParts(keybinds.captureRaw);
  const captureSubsKeys = comboParts(keybinds.captureSubs);

  return (
    <div className="scroll-area h-full overflow-y-auto px-6 pb-28 pt-16">
      <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col justify-center">
        <FilmStrip />

        <div className="relative mt-8">
          <div className="relative">
            <p className="flex items-center gap-2.5 font-mono text-[0.625rem] uppercase tracking-[0.22em] text-amber/85">
              <span className="h-px w-6 bg-amber/60" aria-hidden="true" />
              Frame-accurate capture
            </p>

            <h1 className="mt-5 text-[clamp(2.25rem,5.2vw,3.4rem)] font-medium leading-[0.98] tracking-[-0.035em] text-text">
              Take the frame,
              <br />
              not a re-encode.
            </h1>

            <p className="mt-5 max-w-[48ch] text-[0.9375rem] leading-[1.7] text-muted">
              Video Screenshot hands over the decoded frame at the source&rsquo;s native resolution
              without resampling or re-encoding. ASS and PGS subtitles are composited only when you
              ask for them.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3">
              <button
                type="button"
                aria-label="Open a video"
                onClick={() => void openVideoDialog()}
                className="btn btn-primary no-drag h-10 gap-2 px-4 text-[0.8125rem]"
              >
                <FolderOpen size={15} strokeWidth={2} aria-hidden="true" />
                Open a video
              </button>
              <button
                type="button"
                aria-label="Open a folder"
                onClick={() => void openFolderDialog()}
                className="btn btn-ghost no-drag h-10 gap-2 px-4 text-[0.8125rem]"
              >
                <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
                Open a folder
              </button>
              <span className="flex items-center gap-2 text-[0.75rem] text-faint">
                <span className="h-3 w-px bg-line/80" aria-hidden="true" />
                Drop a file anywhere
              </span>
            </div>

            <ul className="mt-10 grid grid-cols-1 divide-y divide-line/45 border-y border-line/45 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {FEATURE_NOTES.map((note) => (
                <li
                  key={note}
                  className="flex items-center gap-2.5 py-3 sm:px-4 sm:first:pl-0 sm:last:pr-0"
                >
                  <span className="h-1 w-1 rounded-[1px] bg-amber/80" aria-hidden="true" />
                  <span className="text-[0.78125rem] tracking-[-0.01em] text-muted">{note}</span>
                </li>
              ))}
            </ul>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
              <p className="font-mono text-[0.625rem] uppercase tracking-[0.14em] text-muted/80">
                MKV · MP4 · HEVC · AV1 · VP9 · H.264
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.6875rem] text-muted/80">
                <span className="flex items-center gap-1.5">
                  Open
                  <Keycaps parts={openKeys} />
                </span>
                <span className="flex items-center gap-1.5">
                  Capture
                  <Keycaps parts={captureKeys} />
                </span>
                <span className="flex items-center gap-1.5">
                  With subtitles
                  <Keycaps parts={captureSubsKeys} />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
