import { AlertTriangle, FolderOpen } from "lucide-react";
import { useRef, useState } from "react";

import { Button, SectionTitle, SegmentedControl, Slider, Switch } from "@/components/ui/primitives";
import { isDemo, pickDirectory } from "@/lib/bridge";
import { frameAt, previewTemplate } from "@/lib/format";
import { DEFAULT_TEMPLATE } from "@/lib/types";
import { usePlayerStore } from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";

/** Stand-in source for the filename preview when nothing is loaded. */
const SAMPLE_VIDEO = "Blade_Runner_2049_2016_2160p";
const SAMPLE_SECONDS = 754.567;
const SAMPLE_FPS = 23.976;

const TEMPLATE_TOKENS = ["{video_name}", "{timestamp}", "{frame}", "{subs_flag}", "{ext}"] as const;

const pad = (value: number, size = 2): string => String(value).padStart(size, "0");

/**
 * Mirrors `capture-naming::format_timestamp`: `HH-MM-SS.mmm`, filesystem safe.
 * Kept here because the preview must show exactly what lands on disk.
 */
function formatCaptureStamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const totalSeconds = Math.floor(totalMs / 1000);
  const ms = totalMs % 1000;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const secs = totalSeconds % 60;
  return `${pad(hours)}-${pad(minutes)}-${pad(secs)}.${pad(ms, 3)}`;
}

function SectionHeading({ children }: { children: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <SectionTitle>{children}</SectionTitle>
      <span aria-hidden className="h-px flex-1 bg-line/50" />
    </div>
  );
}

/**
 * The shared Slider strips the native range appearance, so the knob has to be
 * drawn explicitly — otherwise WebView2 shows a bare track with no thumb.
 */
const SLIDER_TONE = [
  "[&_input::-webkit-slider-runnable-track]:h-1.5",
  "[&_input::-webkit-slider-thumb]:mt-[-3px]",
  "[&_input::-webkit-slider-thumb]:h-3",
  "[&_input::-webkit-slider-thumb]:w-3",
  "[&_input::-webkit-slider-thumb]:appearance-none",
  "[&_input::-webkit-slider-thumb]:rounded-full",
  "[&_input::-webkit-slider-thumb]:bg-amber",
  "[&_input::-webkit-slider-thumb]:shadow-[0_1px_3px_rgba(0,0,0,0.55)]",
  "[&_input::-moz-range-track]:h-1.5",
  "[&_input::-moz-range-thumb]:h-3",
  "[&_input::-moz-range-thumb]:w-3",
  "[&_input::-moz-range-thumb]:appearance-none",
  "[&_input::-moz-range-thumb]:rounded-full",
  "[&_input::-moz-range-thumb]:border-0",
  "[&_input::-moz-range-thumb]:bg-amber",
].join(" ");

export default function OutputTab() {
  const output = useSettingsStore((state) => state.output);
  const updateOutput = useSettingsStore((state) => state.updateOutput);
  const setFormat = useSettingsStore((state) => state.setFormat);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const timePos = usePlayerStore((state) => state.timePos);
  const fps = usePlayerStore((state) => state.video?.fps ?? null);
  const media = usePlayerStore((state) => state.media);

  const [browsing, setBrowsing] = useState(false);
  const templateRef = useRef<HTMLInputElement>(null);

  const seconds = timePos > 0 ? timePos : SAMPLE_SECONDS;
  const ext = output.format === "png" ? "png" : "jpg";
  const videoName = media
    ? media.filename.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    : SAMPLE_VIDEO;
  const rendered = previewTemplate(output.template, {
    videoName,
    timestamp: formatCaptureStamp(seconds),
    frame: frameAt(seconds, fps ?? SAMPLE_FPS),
    subsFlag: "raw",
    ext,
  });
  const missingExt = !output.template.includes("{ext}");
  const isPng = output.format === "png";

  const handleBrowse = async (): Promise<void> => {
    setBrowsing(true);
    try {
      const picked = await pickDirectory(output.directory);
      if (picked) updateOutput({ directory: picked });
    } catch (error) {
      console.warn("Could not choose an output folder", error);
    } finally {
      setBrowsing(false);
    }
  };

  const insertToken = (token: string): void => {
    const input = templateRef.current;
    const focused = input !== null && document.activeElement === input;
    const start = focused
      ? (input.selectionStart ?? output.template.length)
      : output.template.length;
    const end = focused ? (input.selectionEnd ?? start) : start;
    const next = `${output.template.slice(0, start)}${token}${output.template.slice(end)}`;
    updateOutput({ template: next });
    const caret = start + token.length;
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(caret, caret);
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="space-y-3">
        <SectionHeading>Format</SectionHeading>

        <SegmentedControl
          value={output.format}
          options={[
            { value: "png", label: "PNG" },
            { value: "jpg", label: "JPEG" },
          ]}
          onChange={setFormat}
        />

        <p className="text-[0.625rem] leading-relaxed text-muted">
          {isPng
            ? "Lossless and pixel-exact. Compression trades encode time for file size."
            : "Lossy but small. Above 90 the frame stays visually intact; lower values smooth fine grain."}
        </p>

        {isPng ? (
          <div className="space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint">
                Compression
              </span>
              <span className="text-[0.625rem] text-faint">0–9</span>
            </div>
            <Slider
              value={output.pngCompression}
              min={0}
              max={9}
              step={1}
              className={SLIDER_TONE}
              aria-label="PNG compression"
              onChange={(value) => updateOutput({ pngCompression: value })}
            />
            <div className="flex justify-between text-[0.5625rem] text-faint">
              <span>0 Fastest</span>
              <span>9 Smallest</span>
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint">
                Quality
              </span>
              <span className="text-[0.625rem] text-faint">1–100</span>
            </div>
            <Slider
              value={output.jpegQuality}
              min={1}
              max={100}
              step={1}
              className={SLIDER_TONE}
              aria-label="JPEG quality"
              onChange={(value) => updateOutput({ jpegQuality: value })}
            />
            <div className="flex justify-between text-[0.5625rem] text-faint">
              <span>1 Lowest</span>
              <span>100 Highest</span>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <SectionHeading>Destination</SectionHeading>

        <div className="space-y-1.5">
          <label
            htmlFor="settings-output-folder"
            className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint"
          >
            Folder
          </label>
          <div className="flex items-center gap-2">
            <input
              id="settings-output-folder"
              readOnly
              value={output.directory}
              title={output.directory}
              placeholder="No folder selected"
              className="field min-w-0 flex-1 truncate"
            />
            <Button
              variant="ghost"
              disabled={browsing}
              onClick={() => void handleBrowse()}
              className="h-[34px] shrink-0 px-2.5 text-[0.6875rem]"
            >
              <FolderOpen size={13} />
              {browsing ? "Choosing…" : "Browse"}
            </Button>
          </div>
          {demoMode && isDemo ? (
            <p className="text-[0.625rem] leading-relaxed text-faint">
              Demo mode: the folder picker returns the current path.
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="settings-output-template"
            className="text-[0.6875rem] font-medium uppercase tracking-[0.14em] text-faint"
          >
            Filename template
          </label>
          <input
            id="settings-output-template"
            ref={templateRef}
            value={output.template}
            onChange={(event) => updateOutput({ template: event.target.value })}
            placeholder={DEFAULT_TEMPLATE}
            spellCheck={false}
            autoComplete="off"
            className="field"
          />
          <div className="flex flex-wrap items-center gap-1">
            {TEMPLATE_TOKENS.map((token) => (
              <button
                key={token}
                type="button"
                title={`Insert ${token}`}
                // Keep the caret in the template field when the chip is clicked.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => insertToken(token)}
                className="keycap cursor-pointer appearance-none transition-colors hover:border-amber/50 hover:text-amber-hi"
              >
                {token}
              </button>
            ))}
          </div>
          {missingExt ? (
            <p className="flex items-start gap-1.5 pt-0.5 text-[0.625rem] leading-snug text-danger">
              <AlertTriangle size={11} className="mt-px shrink-0" />
              <span>No {`{ext}`} token — the extension is appended automatically.</span>
            </p>
          ) : null}
        </div>

        <div className="rounded-lg border border-line/60 bg-black/25 px-3 py-2">
          <div className="flex items-baseline justify-between gap-2">
            <SectionTitle>Preview</SectionTitle>
            <span className="font-mono text-[0.5625rem] uppercase tracking-[0.14em] text-faint">
              {isPng ? "png" : "jpg"}
            </span>
          </div>
          <p className="mt-1 truncate font-mono text-[0.75rem] text-text" title={rendered}>
            {rendered || "—"}
          </p>
          <p className="mt-1 text-[0.5625rem] leading-snug text-faint">
            Sample 2160p source, rendered at the current playback position.
          </p>
        </div>
      </section>

      <section className="space-y-2">
        <SectionHeading>Frame</SectionHeading>

        <Switch
          checked={output.highBitDepth}
          onChange={(highBitDepth) => updateOutput({ highBitDepth })}
          label="16-bit output"
          description="Writes 16-bit PNG when the source and decoder support it; PNG only."
          disabled={!isPng}
        />
        <Switch
          checked={output.tagColorspace}
          onChange={(tagColorspace) => updateOutput({ tagColorspace })}
          label="Embed colour profile"
          description="Keeps the source ICC profile so other apps show the same colours."
        />
        <Switch
          checked={output.overwrite}
          onChange={(overwrite) => updateOutput({ overwrite })}
          label="Overwrite on name collision"
          description="Replaces an existing file instead of adding a counter suffix."
        />
      </section>
    </div>
  );
}
