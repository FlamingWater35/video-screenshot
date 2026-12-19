import { useUiStore } from "@/stores/uiStore";

/**
 * A short amber frame pulse on the window chrome when a capture completes.
 * It deliberately stays outside the native video rectangle: the video surface
 * is a child window above the webview and cannot be covered by HTML.
 */
export default function CaptureFlash() {
  const captureFlash = useUiStore((state) => state.captureFlash);

  if (captureFlash === 0) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[45] overflow-hidden">
      <div
        key={captureFlash}
        className="animate-capture-flash absolute inset-0 ring-2 ring-inset ring-amber/80 shadow-[inset_0_0_90px_rgba(255,248,236,0.18)]"
      />
    </div>
  );
}
