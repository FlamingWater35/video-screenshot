/**
 * Transport cluster: frame steps at the outside, seek intervals inside, and a
 * light-on-dark play button as the physical centre of the dock.
 *
 * Subscribes only to pause/loading state — position lives in the scrubber and
 * the timecode readout, so this component does not re-render at 60 Hz.
 */

import {
  FastForward,
  LoaderCircle,
  Pause,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
} from "lucide-react";

import { Tip } from "@/components/transport/chrome";
import { IconButton, cn } from "@/components/ui/primitives";
import { displayCombo } from "@/lib/keycombo";
import { SEEK_SHORT_SECONDS } from "@/lib/performance";
import { nudge, stepFrame, togglePlayback } from "@/lib/playerController";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

const ICON_SIZE = 17;
const STROKE = 1.75;

export default function PlaybackControls() {
  const status = usePlayerStore((state) => state.status);
  const paused = usePlayerStore((state) => state.paused);
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);
  const stepDirection = usePlayerStore((state) => state.stepDirection);
  const keybinds = useSettingsStore((state) => state.keybinds);

  const loading = status === "loading";
  const stepping = stepDirection !== null;
  const hint = (action: keyof typeof keybinds): string | undefined => {
    const combo = keybinds[action][0];
    return combo ? displayCombo(combo) : undefined;
  };

  const disabledClass =
    "disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

  return (
    <div aria-busy={loading || stepping} className="flex items-center gap-0.5">
      <Tip label="Back one frame" hint={hint("stepBack")}>
        <IconButton
          label="Step back one frame"
          title=""
          active={stepDirection === -1}
          aria-busy={stepDirection === -1 || undefined}
          disabled={!hasMedia}
          onClick={() => void stepFrame(-1)}
          className={disabledClass}
        >
          <SkipBack size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
        </IconButton>
      </Tip>

      <Tip label={`Back ${SEEK_SHORT_SECONDS}s`} hint={hint("seekShortBack")}>
        <IconButton
          label={`Seek back ${SEEK_SHORT_SECONDS} seconds`}
          title=""
          disabled={!hasMedia}
          onClick={() => void nudge("back", "short")}
          className={disabledClass}
        >
          <Rewind size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
        </IconButton>
      </Tip>

      <span aria-hidden className="mx-1 h-6 w-px bg-line/70" />

      <Tip label={paused ? "Play" : "Pause"} hint={hint("playPause")}>
        <button
          type="button"
          aria-label={paused ? "Play" : "Pause"}
          aria-busy={loading || undefined}
          title=""
          disabled={!hasMedia}
          onClick={() => void togglePlayback()}
          className={cn(
            "no-drag relative flex h-11 w-11 items-center justify-center rounded-full bg-[#ece9e3] text-[#0b0d10] transition-[transform,background-color,box-shadow] duration-150 hover:bg-white active:scale-[0.96]",
            !paused && "shadow-[0_0_0_4px_rgba(243,163,58,0.13)]",
            loading && "ring-4 ring-amber/15",
            "disabled:cursor-not-allowed disabled:hover:bg-[#ece9e3]",
            loading ? "disabled:opacity-80" : "disabled:opacity-40",
          )}
        >
          {loading ? (
            <LoaderCircle size={18} strokeWidth={2} className="animate-spin" aria-hidden />
          ) : paused ? (
            <Play
              size={17}
              strokeWidth={2}
              className="translate-x-[1px] fill-current"
              aria-hidden
            />
          ) : (
            <Pause size={17} strokeWidth={2} className="fill-current" aria-hidden />
          )}
        </button>
      </Tip>

      <span aria-hidden className="mx-1 h-6 w-px bg-line/70" />

      <Tip label={`Forward ${SEEK_SHORT_SECONDS}s`} hint={hint("seekShortForward")}>
        <IconButton
          label={`Seek forward ${SEEK_SHORT_SECONDS} seconds`}
          title=""
          disabled={!hasMedia}
          onClick={() => void nudge("forward", "short")}
          className={disabledClass}
        >
          <FastForward size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
        </IconButton>
      </Tip>

      <Tip label="Forward one frame" hint={hint("stepForward")}>
        <IconButton
          label="Step forward one frame"
          title=""
          active={stepDirection === 1}
          aria-busy={stepDirection === 1 || undefined}
          disabled={!hasMedia}
          onClick={() => void stepFrame(1)}
          className={disabledClass}
        >
          <SkipForward size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
        </IconButton>
      </Tip>
    </div>
  );
}
