//! Folder browsing: listing video files and generating cached thumbnails.
//!
//! Thumbnails are produced by a short-lived, headless libmpv instance so the
//! playback engine is never disturbed. The instance decodes a frame near the
//! start of the video, scales it with a filter to 320px wide and writes a JPEG
//! into the app cache directory. Only the small JPEG is sent over IPC (as a
//! data URL); the full-resolution decode never reaches the webview.

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant, UNIX_EPOCH};

use libmpv2::events::Event;
use libmpv2::Mpv;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::AppError;
use crate::ipc::{VideoEntry, VideoThumbnail};

/// Keep in sync with `VIDEO_EXTENSIONS` in `src/lib/types.ts`.
const VIDEO_EXTENSIONS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "m2ts", "mpg", "mpeg", "ogv", "flv", "wmv",
    "vob", "3gp",
];

const THUMBNAIL_MAX_WIDTH: i64 = 320;
const THUMBNAIL_JPEG_QUALITY: i64 = 75;
/// Seek to 10% into the video, but never further than 30 seconds.
const THUMBNAIL_SEEK_FRACTION: f64 = 0.1;
const THUMBNAIL_SEEK_CAP_SECONDS: f64 = 30.0;
const FILE_LOAD_TIMEOUT: Duration = Duration::from_secs(12);
const SEEK_TIMEOUT: Duration = Duration::from_secs(12);
const SCREENSHOT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ThumbnailMeta {
    duration_sec: Option<f64>,
}

pub fn is_video_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| VIDEO_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn list_videos(folder: &Path) -> Result<Vec<VideoEntry>, AppError> {
    if !folder.is_dir() {
        return Err(AppError::invalid(format!(
            "not a folder: {}",
            folder.display()
        )));
    }

    let mut entries = Vec::new();
    for item in fs::read_dir(folder)? {
        let item = match item {
            Ok(item) => item,
            Err(error) => {
                tracing::debug!("skipping unreadable folder entry: {error}");
                continue;
            }
        };
        let path = item.path();
        if !is_video_path(&path) {
            continue;
        }
        let metadata = match fs::metadata(&path) {
            Ok(metadata) if metadata.is_file() => metadata,
            _ => continue,
        };
        let filename = item.file_name().to_string_lossy().to_string();
        let modified_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0);

        entries.push(VideoEntry {
            path: path.to_string_lossy().to_string(),
            filename,
            size_bytes: metadata.len(),
            modified_ms,
        });
    }

    entries.sort_by(|left, right| {
        left.filename
            .to_lowercase()
            .cmp(&right.filename.to_lowercase())
            .then_with(|| left.filename.cmp(&right.filename))
    });
    Ok(entries)
}

/// Returns a cached 320px-wide JPEG thumbnail as a data URL, generating it if
/// the cache entry is missing or stale. The duration is retained alongside the
/// image so the frontend can sort by length without loading the main engine.
pub fn thumbnail(cache_dir: &Path, path: &Path) -> Result<VideoThumbnail, AppError> {
    if !path.is_file() {
        return Err(AppError::invalid(format!(
            "file does not exist: {}",
            path.display()
        )));
    }

    let metadata = fs::metadata(path)?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0);
    let key = cache_key(&path.to_string_lossy(), metadata.len(), modified_ms);
    let image_path = cache_dir.join(format!("{key}.jpg"));
    let meta_path = cache_dir.join(format!("{key}.json"));

    fs::create_dir_all(cache_dir)?;

    let mut meta = read_cached_meta(&image_path, &meta_path);
    if meta.is_none() {
        let duration_sec = generate_thumbnail(path, cache_dir, &image_path)?;
        let generated = ThumbnailMeta { duration_sec };
        write_atomic(
            &meta_path,
            &serde_json::to_vec(&generated).map_err(|error| {
                AppError::Internal(format!("cannot encode thumbnail meta: {error}"))
            })?,
        )?;
        meta = Some(generated);
    }

    let bytes = fs::read(&image_path)?;
    if bytes.is_empty() {
        return Err(AppError::Internal(
            "thumbnail cache produced an empty image".to_string(),
        ));
    }
    let duration_sec = meta.and_then(|meta| meta.duration_sec);
    Ok(VideoThumbnail {
        data_url: format!("data:image/jpeg;base64,{}", encode_base64(&bytes)),
        duration_sec,
    })
}

fn read_cached_meta(image_path: &Path, meta_path: &Path) -> Option<ThumbnailMeta> {
    let image_ok = fs::metadata(image_path)
        .map(|metadata| metadata.is_file() && metadata.len() > 0)
        .unwrap_or(false);
    if !image_ok {
        return None;
    }

    let bytes = fs::read(meta_path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Generates the thumbnail and renames it into the cache. Returns the video
/// duration in seconds when mpv reports a finite positive value.
fn generate_thumbnail(
    path: &Path,
    cache_dir: &Path,
    image_path: &Path,
) -> Result<Option<f64>, AppError> {
    let path_text = path
        .to_str()
        .ok_or_else(|| AppError::invalid("video path is not valid UTF-8"))?;
    let temp_path = cache_dir.join(format!(".tmp_{}.jpg", Uuid::new_v4()));
    let temp_text = temp_path
        .to_str()
        .ok_or_else(|| AppError::invalid("cache path is not valid UTF-8"))?;

    let result = (|| {
        let mpv = Mpv::with_initializer(|init| {
            for (name, value) in thumbnail_options() {
                match init.set_option(name, value) {
                    Ok(()) => {}
                    Err(libmpv2::Error::Raw(libmpv2::mpv_error::OptionNotFound)) => {}
                    Err(error) => return Err(error),
                }
            }
            Ok(())
        })
        .map_err(|error| AppError::Engine(format!("thumbnail engine failed to start: {error}")))?;

        mpv.command("loadfile", &[path_text, "replace"])?;
        wait_for_file_loaded(&mpv)?;

        let width = mpv.get_property::<i64>("width").unwrap_or(0);
        if width <= 0 {
            return Err(AppError::Engine(format!(
                "no video stream in {}",
                path.display()
            )));
        }

        let duration = mpv
            .get_property::<f64>("duration")
            .ok()
            .filter(|value| value.is_finite() && *value > 0.0);

        let target = duration
            .map(|seconds| (seconds * THUMBNAIL_SEEK_FRACTION).min(THUMBNAIL_SEEK_CAP_SECONDS))
            .unwrap_or(0.0);

        if target > 0.5 {
            // Drop the initial PlaybackRestart before seeking so it cannot be
            // mistaken for the seek completion event.
            drain_events(&mpv, Duration::from_millis(80));
            mpv.command("seek", &[&format!("{target:.3}"), "absolute+exact"])?;
            wait_for_playback_restart(&mpv)?;
            std::thread::sleep(Duration::from_millis(120));
        } else {
            std::thread::sleep(Duration::from_millis(200));
        }

        mpv.command("screenshot-to-file", &[temp_text, "video"])?;
        wait_for_stable_file(&temp_path)?;
        Ok(duration)
    })();

    match result {
        Ok(duration) => {
            if let Err(error) = replace_file(&temp_path, image_path) {
                let _ = fs::remove_file(&temp_path);
                return Err(error);
            }
            Ok(duration)
        }
        Err(error) => {
            let _ = fs::remove_file(&temp_path);
            Err(error)
        }
    }
}

fn thumbnail_options() -> Vec<(&'static str, String)> {
    vec![
        ("vo", "null".to_string()),
        ("ao", "null".to_string()),
        ("audio", "no".to_string()),
        ("sub", "no".to_string()),
        ("pause", "yes".to_string()),
        ("hr-seek", "yes".to_string()),
        ("screenshot-sw", "yes".to_string()),
        ("vf", format!("scale={THUMBNAIL_MAX_WIDTH}:-2")),
        ("screenshot-format", "jpg".to_string()),
        (
            "screenshot-jpeg-quality",
            THUMBNAIL_JPEG_QUALITY.to_string(),
        ),
        ("screenshot-tag-colorspace", "no".to_string()),
        ("osd-level", "0".to_string()),
        ("osc", "no".to_string()),
        ("load-scripts", "no".to_string()),
        ("input-default-bindings", "no".to_string()),
        ("input-vo-keyboard", "no".to_string()),
        ("force-window", "no".to_string()),
        ("keep-open", "yes".to_string()),
        ("terminal", "no".to_string()),
    ]
}

fn wait_for_file_loaded(mpv: &Mpv) -> Result<(), AppError> {
    let deadline = Instant::now() + FILE_LOAD_TIMEOUT;
    while Instant::now() < deadline {
        match mpv.wait_event(0.05) {
            Some(Ok(Event::FileLoaded)) => return Ok(()),
            Some(Ok(Event::EndFile(reason))) => {
                return Err(AppError::Engine(format!(
                    "video could not be loaded (end file: {reason:?})"
                )));
            }
            Some(Ok(_)) | Some(Err(_)) | None => {}
        }
    }
    Err(AppError::Engine(
        "timed out waiting for the video to load".to_string(),
    ))
}

fn drain_events(mpv: &Mpv, duration: Duration) {
    let deadline = Instant::now() + duration;
    while Instant::now() < deadline {
        if mpv.wait_event(0.02).is_none() {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

fn wait_for_playback_restart(mpv: &Mpv) -> Result<(), AppError> {
    let deadline = Instant::now() + SEEK_TIMEOUT;
    while Instant::now() < deadline {
        match mpv.wait_event(0.05) {
            Some(Ok(Event::PlaybackRestart)) => return Ok(()),
            Some(Ok(Event::EndFile(reason))) => {
                return Err(AppError::Engine(format!(
                    "video ended before the thumbnail frame was decoded ({reason:?})"
                )));
            }
            Some(Ok(_)) | Some(Err(_)) | None => {}
        }
    }
    Err(AppError::Engine(
        "timed out waiting for the thumbnail seek".to_string(),
    ))
}

fn wait_for_stable_file(path: &Path) -> Result<(), AppError> {
    let deadline = Instant::now() + SCREENSHOT_TIMEOUT;
    let mut last_len = 0u64;
    while Instant::now() < deadline {
        if let Ok(metadata) = fs::metadata(path) {
            let len = metadata.len();
            if len > 0 && len == last_len {
                return Ok(());
            }
            last_len = len;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    Err(AppError::Engine(
        "timed out waiting for the thumbnail to be written".to_string(),
    ))
}

fn write_atomic(destination: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let parent = destination
        .parent()
        .ok_or_else(|| AppError::Internal("cache path has no parent".to_string()))?;
    let temp = parent.join(format!(".tmp_{}.part", Uuid::new_v4()));
    fs::write(&temp, bytes)?;
    if destination.exists() {
        fs::remove_file(destination)?;
    }
    if let Err(error) = fs::rename(&temp, destination) {
        let _ = fs::remove_file(&temp);
        return Err(error.into());
    }
    Ok(())
}

fn replace_file(temp: &Path, destination: &Path) -> Result<(), AppError> {
    if destination.exists() {
        fs::remove_file(destination)?;
    }
    fs::rename(temp, destination)?;
    Ok(())
}

fn cache_key(path: &str, size_bytes: u64, modified_ms: u64) -> String {
    let mut hasher = Sha256::new();
    hasher.update(path.as_bytes());
    hasher.update(b"|");
    hasher.update(size_bytes.to_le_bytes());
    hasher.update(b"|");
    hasher.update(modified_ms.to_le_bytes());
    format!("{:x}", hasher.finalize())
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut output = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let first = chunk[0];
        let second = chunk.get(1).copied().unwrap_or(0);
        let third = chunk.get(2).copied().unwrap_or(0);
        output.push(TABLE[(first >> 2) as usize] as char);
        output.push(TABLE[(((first & 0x03) << 4) | (second >> 4)) as usize] as char);
        if chunk.len() > 1 {
            output.push(TABLE[(((second & 0x0f) << 2) | (third >> 6)) as usize] as char);
        } else {
            output.push('=');
        }
        if chunk.len() > 2 {
            output.push(TABLE[(third & 0x3f) as usize] as char);
        } else {
            output.push('=');
        }
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_video_extensions_case_insensitively() {
        assert!(is_video_path(Path::new("movie.MKV")));
        assert!(is_video_path(Path::new("clip.mp4")));
        assert!(!is_video_path(Path::new("subtitle.ass")));
        assert!(!is_video_path(Path::new("cover.jpg")));
        assert!(!is_video_path(Path::new("no_extension")));
    }

    #[test]
    fn encodes_base64() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode_base64(&[0xff, 0xfe, 0xfd, 0x00]), "//79AA==");
    }

    #[test]
    fn lists_only_video_files_in_a_folder() {
        let root = std::env::temp_dir().join(format!("vs-folder-test-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("nested")).unwrap();
        fs::write(root.join("b.mp4"), b"b").unwrap();
        fs::write(root.join("A.mkv"), b"a").unwrap();
        fs::write(root.join("cover.jpg"), b"j").unwrap();
        fs::write(root.join("nested").join("nested.mp4"), b"n").unwrap();

        let entries = list_videos(&root).unwrap();
        let names: Vec<&str> = entries
            .iter()
            .map(|entry| entry.filename.as_str())
            .collect();
        assert_eq!(names, vec!["A.mkv", "b.mp4"]);
        assert!(entries.iter().all(|entry| entry.size_bytes == 1));

        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn rejects_non_folders() {
        let root = std::env::temp_dir().join(format!("vs-folder-file-{}", Uuid::new_v4()));
        fs::write(&root, b"not a folder").unwrap();
        assert!(list_videos(&root).is_err());
        fs::remove_file(root).ok();
    }
}
