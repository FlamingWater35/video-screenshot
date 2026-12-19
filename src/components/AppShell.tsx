import CaptureFlash from "./CaptureFlash";
import CaptureToastStack from "./CaptureToastStack";
import FolderSidebar from "./FolderSidebar";
import SettingsDrawer from "./SettingsDrawer";
import TopBar from "./TopBar";
import TransportBar from "./TransportBar";
import VideoSurfaceArea from "./VideoSurfaceArea";
export default function AppShell() {
  return (
    <div className="app-shell">
      <TopBar />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FolderSidebar />
        <VideoSurfaceArea />
        <SettingsDrawer />
      </div>
      <CaptureToastStack />
      <TransportBar />

      <CaptureFlash />
    </div>
  );
}
