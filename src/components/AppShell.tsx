import CaptureFlash from "./CaptureFlash";
import CaptureToastStack from "./CaptureToastStack";
import SettingsDrawer from "./SettingsDrawer";
import TopBar from "./TopBar";
import TransportBar from "./TransportBar";
import VideoSurfaceArea from "./VideoSurfaceArea";
export default function AppShell() {
  return (
    <div className="app-shell">
      <TopBar />
      <VideoSurfaceArea />
      <TransportBar />

      <CaptureFlash />
      <SettingsDrawer />
      <CaptureToastStack />
    </div>
  );
}
