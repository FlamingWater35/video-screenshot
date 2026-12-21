//! Serde mirrors of the TypeScript IPC contract in `src/lib/types.ts`.
//!
//! Everything here is `camelCase` on the wire to match the frontend. The
//! backend never invents a field the frontend does not know about; new
//! `PlayerEvent` variants are additive and must also be added to
//! `types.ts` and `usePlayerBridge`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrackKind {
    Video,
    Audio,
    Sub,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackInfo {
    pub id: i64,
    pub kind: TrackKind,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub codec: Option<String>,
    #[serde(default)]
    pub selected: bool,
    #[serde(default)]
    pub external: bool,
    #[serde(default)]
    pub default: bool,
    #[serde(default)]
    pub forced: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoParams {
    pub width: u32,
    pub height: u32,
    pub fps: Option<f64>,
    pub is_vfr: bool,
    pub pixel_aspect: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub filename: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default)]
    pub is_vfr: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoEntry {
    pub path: String,
    pub filename: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoThumbnail {
    pub data_url: String,
    pub duration_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureResult {
    pub path: String,
    pub filename: String,
    pub width: u32,
    pub height: u32,
    /// `"raw"` (video only) or `"subs"` (subtitles burned in).
    pub mode: String,
    pub timestamp_ms: u64,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerError {
    pub code: String,
    pub message: String,
}

#[allow(dead_code)]
impl From<&crate::error::AppError> for PlayerError {
    fn from(error: &crate::error::AppError) -> Self {
        Self {
            code: error.code().to_string(),
            message: error.to_string(),
        }
    }
}

/// A transient HTML overlay that must show through the native video child.
/// Coordinates are CSS pixels relative to the video stage's top-left corner.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoOverlayRect {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    /// Uniform border radius in CSS pixels; rounded cut-outs keep panel corners clean.
    #[serde(default)]
    pub radius: f64,
}

/// Events streamed to the frontend over `tauri::ipc::Channel`.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum PlayerEvent {
    TimePos(f64),
    Duration(f64),
    Paused(bool),
    Speed(f64),
    Tracks(Vec<TrackInfo>),
    VideoParams(Option<VideoParams>),
    Media(MediaInfo),
    Seeking(bool),
    /// The seek command identified by this id reached a playback restart.
    SeekSettled(u64),
    CaptureComplete(CaptureResult),
    #[allow(dead_code)]
    Error(PlayerError),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutputFormat {
    Png,
    Jpg,
    Webp,
}

impl OutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Webp => "webp",
        }
    }

    /// mpv's image-writer format name (also the extension `screenshot-to-file`
    /// uses to infer the encoder).
    pub fn mpv_format(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpg => "jpg",
            Self::Webp => "webp",
        }
    }
}

/// Full capture request. `include_subtitles` is folded in by the command
/// (`capture_frame(include_subtitles, options)`), so it is not duplicated
/// in the TypeScript `CaptureOptions` object.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureOptions {
    pub include_subtitles: bool,
    pub directory: String,
    pub template: String,
    pub format: OutputFormat,
    #[serde(default = "default_png_compression")]
    pub png_compression: i64,
    #[serde(default = "default_jpeg_quality")]
    pub jpeg_quality: i64,
    #[serde(default = "default_webp_quality")]
    pub webp_quality: i64,
    #[serde(default)]
    pub high_bit_depth: bool,
    #[serde(default = "default_true")]
    pub tag_colorspace: bool,
    #[serde(default)]
    pub overwrite: bool,
}

fn default_png_compression() -> i64 {
    3
}

fn default_jpeg_quality() -> i64 {
    95
}

fn default_webp_quality() -> i64 {
    90
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    /// `"auto" | "d3d11" | "opengl"`.
    #[serde(default = "default_render_path")]
    pub render_path: String,
    /// `"auto" | "minimal" | "balanced" | "generous"`.
    #[serde(default = "default_cache_profile")]
    pub cache_profile: String,
    #[serde(default = "default_true")]
    pub hwdec: bool,
}

fn default_render_path() -> String {
    "auto".to_string()
}

fn default_cache_profile() -> String {
    "auto".to_string()
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            render_path: default_render_path(),
            cache_profile: default_cache_profile(),
            hwdec: true,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub platform: String,
    pub version: String,
    pub mpv_version: Option<String>,
    pub vo: Option<String>,
    pub demo: bool,
    pub default_output_dir: String,
    pub safe_graphics_recommended: bool,
    pub engine_error: Option<String>,
    /// Installed physical memory in MiB, when the platform can report it.
    pub total_memory_mb: Option<u64>,
    pub logical_cpus: u32,
    /// Automatic number of folder-thumbnail probes allowed to run at once.
    pub thumbnail_concurrency: u32,
    /// Whether this libmpv build can encode WebP screenshots.
    pub webp_supported: bool,
}
