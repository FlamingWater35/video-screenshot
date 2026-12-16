import { Film, ImageOff, LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "@/components/ui/primitives";
import { requestThumbnail } from "@/lib/playerController";
import { useFolderStore } from "@/stores/folderStore";

/**
 * Lazy thumbnail for one video in the folder sidebar. The image is requested
 * only when the tile scrolls into (or near) view, and the actual decode runs
 * in a short-lived headless mpv instance on the Rust side.
 */
export default function FolderThumbnail({ path, className }: { path: string; className?: string }) {
  const thumbnail = useFolderStore((state) => state.thumbnails[path]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (thumbnail) return;
    const node = containerRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      requestThumbnail(path);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting || entry.intersectionRatio > 0)) {
          observer.disconnect();
          requestThumbnail(path);
        }
      },
      { rootMargin: "180px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [path, thumbnail]);

  return (
    <div
      ref={containerRef}
      className={cn("relative overflow-hidden bg-black/45", className)}
      data-no-playback
    >
      {thumbnail?.status === "ready" && thumbnail.dataUrl ? (
        <img
          src={thumbnail.dataUrl}
          alt=""
          draggable={false}
          className="h-full w-full object-cover"
        />
      ) : thumbnail?.status === "error" ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-faint">
          <ImageOff size={16} strokeWidth={1.5} aria-hidden="true" />
          <span className="font-mono text-[0.5rem] uppercase tracking-[0.12em]">No preview</span>
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center text-faint/80">
          {thumbnail?.status === "loading" ? (
            <LoaderCircle size={16} strokeWidth={1.6} className="animate-spin" aria-hidden="true" />
          ) : (
            <Film size={16} strokeWidth={1.5} aria-hidden="true" />
          )}
        </div>
      )}
      {thumbnail?.status === "ready" ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/55 to-transparent"
        />
      ) : null}
    </div>
  );
}
