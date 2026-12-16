/**
 * Capture actions.
 *
 * Both buttons talk to the engine's frame capture; the native size in the
 * tooltip comes from the loaded media so the promise ("exact native
 * resolution") is explicit rather than implied.
 */

import { Camera, Captions, LoaderCircle } from "lucide-react";

import { Tip } from "@/components/transport/chrome";
import { Kbd, cn } from "@/components/ui/primitives";
import { displayCombo } from "@/lib/keycombo";
import { formatResolution } from "@/lib/format";
import { captureFrame } from "@/lib/playerController";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

const ICON_SIZE = 15;
const STROKE = 1.75;

export default function CaptureButtons() {
  const status = usePlayerStore((state) => state.status);
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);
  const capturing = usePlayerStore((state) => state.capturing);
  const width = usePlayerStore((state) => (state.media ? state.media.width : 0));
  const height = usePlayerStore((state) => (state.media ? state.media.height : 0));
  const keybinds = useSettingsStore((state) => state.keybinds);

  const disabled = !hasMedia || capturing;
  const loading = status === "loading";
  const resolution = width > 0 && height > 0 ? formatResolution(width, height) : null;
  const rawCombo = keybinds.captureRaw[0];
  const subsCombo = keybinds.captureSubs[0];

  const nativeHint = resolution ? `Exact native ${resolution}` : "Load a video to capture a frame";

  return (
    <div className="flex items-center gap-1.5">
      <Tip label={nativeHint} hint="without subtitles">
        <button
          type="button"
          aria-label="Capture frame at native resolution"
          aria-busy={capturing || loading}
          title=""
          disabled={disabled}
          onClick={() => void captureFrame(false)}
          className={cn(
            "btn btn-primary no-drag h-9 gap-1.5 px-2.5 py-0 text-[0.75rem]",
            // A working capture should not read as "unavailable"; the disabled
            // state is only there to swallow repeat clicks.
            capturing && "disabled:cursor-progress disabled:opacity-90",
            loading && "disabled:cursor-progress disabled:opacity-80",
          )}
        >
          {capturing || loading ? (
            <LoaderCircle size={ICON_SIZE} strokeWidth={2} className="animate-spin" aria-hidden />
          ) : (
            <Camera size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
          )}
          <span>Capture</span>
          {rawCombo ? (
            <span className="hidden items-center min-[1200px]:inline-flex">
              <span className="inline-flex min-w-[1.3rem] items-center justify-center rounded-[5px] border border-black/25 border-b-2 bg-black/15 px-1.5 font-mono text-[0.625rem] leading-[1.1rem] text-[#241705]">
                {displayCombo(rawCombo)}
              </span>
            </span>
          ) : null}
        </button>
      </Tip>

      <Tip label={nativeHint} hint="with subtitles burned in">
        <button
          type="button"
          aria-label="Capture frame with subtitles burned in"
          aria-busy={loading || undefined}
          title=""
          disabled={disabled}
          onClick={() => void captureFrame(true)}
          className={cn(
            "btn btn-ghost no-drag h-9 gap-1.5 px-2.5 py-0 text-[0.75rem]",
            loading && "disabled:cursor-progress disabled:opacity-65",
          )}
        >
          <Captions size={ICON_SIZE} strokeWidth={STROKE} aria-hidden />
          <span className="hidden min-[1080px]:inline">With subs</span>
          {subsCombo ? (
            <span className="hidden items-center min-[1200px]:inline-flex">
              <Kbd>{displayCombo(subsCombo)}</Kbd>
            </span>
          ) : null}
        </button>
      </Tip>
    </div>
  );
}
