import { useUiStore } from "@/stores/uiStore";

/**
 * A single exposure on top of the stage whenever a capture completes.
 * The counter remounts the animated layer; a fresh mount at zero stays quiet.
 */
export default function CaptureFlash() {
  const captureFlash = useUiStore((state) => state.captureFlash);

  if (captureFlash === 0) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[45] overflow-hidden">
      <div
        key={captureFlash}
        className="animate-capture-flash absolute inset-0"
        style={{
          background:
            "radial-gradient(115% 105% at 50% 44%, rgba(255, 248, 236, 0.92) 0%, rgba(243, 163, 58, 0.35) 58%, rgba(243, 163, 58, 0) 100%)",
        }}
      />
    </div>
  );
}
