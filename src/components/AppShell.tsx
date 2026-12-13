import CaptureFlash from "./CaptureFlash";
import CaptureToastStack from "./CaptureToastStack";
import SettingsDrawer from "./SettingsDrawer";
import TopBar from "./TopBar";
import TransportBar from "./TransportBar";
import VideoSurfaceArea from "./VideoSurfaceArea";
import { usePlayerStore } from "@/stores/playerStore";

export default function AppShell() {
  const hasMedia = usePlayerStore((state) => state.status === "ready" && state.media !== null);

  return (
    <div className="app-shell" data-has-media={hasMedia ? "true" : "false"}>
      <div className="stage-backdrop" aria-hidden />
      <div className="edge-shade" aria-hidden />

      <TopBar />
      <VideoSurfaceArea />
      <TransportBar />

      <CaptureFlash />
      <SettingsDrawer />
      <CaptureToastStack />
    </div>
  );
}
