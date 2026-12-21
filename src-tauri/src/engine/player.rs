//! In-process libmpv player engine: property observation, event pump, transport.
//!
//! Threading model:
//! * the `tauri::ipc::Channel` is pushed from a dedicated event thread that
//!   only calls `mpv_wait_event` (never blocks the Tauri command thread);
//! * commands are thin property/command writes that libmpv serializes itself;
//! * the engine handle is leaked (`&'static Mpv`) so the Linux render client
//!   can hold a `'static` borrow without self-referential structs. The handle
//!   lives for the whole process by design.

use std::ffi::CString;
use std::path::Path;
use std::ptr;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};

use libmpv2::events::Event;
use libmpv2::{Format, Mpv};
use tauri::ipc::Channel;

use crate::engine::performance::{self, CacheBudget};
use crate::error::AppError;
use crate::ipc::{EngineConfig, MediaInfo, PlayerEvent, TrackInfo, TrackKind, VideoParams};

// libmpv2 cannot convert `MPV_FORMAT_NODE` property data (its `PropertyData`
// mapping panics with `unimplemented!`). Observe scalar properties only and
// read the track/video details on demand.
const OBSERVED: &[(&str, Format)] = &[
    ("time-pos", Format::Double),
    ("duration", Format::Double),
    ("pause", Format::Flag),
    ("speed", Format::Double),
    ("seeking", Format::Flag),
    ("track-list/count", Format::Int64),
    ("width", Format::Int64),
    ("path", Format::String),
    ("media-title", Format::String),
];

/// Async seek command replies carry `SEEK_REPLY_BASE + seek_id` so the event
/// loop can correlate them with playback restarts.
const SEEK_REPLY_BASE: u64 = 1 << 32;

#[derive(Default)]
struct EventState {
    seeking: bool,
    seek_acked: u64,
    seek_restarted: u64,
}

pub struct MpvEngine {
    mpv: &'static Mpv,
    channel: Arc<Mutex<Option<Channel<PlayerEvent>>>>,
    stop: Arc<AtomicBool>,
    worker: Mutex<Option<JoinHandle<()>>>,
    config: RwLock<EngineConfig>,
    scrub_muted: AtomicBool,
    mute_before_scrub: AtomicBool,
    next_seek_id: AtomicU64,
}

impl MpvEngine {
    pub fn new(config: &EngineConfig) -> Result<Self, AppError> {
        let mpv = Mpv::with_initializer(|init| {
            for (name, value) in base_options(config) {
                match init.set_option(name, value.as_str()) {
                    Ok(()) => {}
                    // Distro libmpv builds differ in optional settings (Ubuntu
                    // 24.04 ships mpv 0.37 without `background-color`). A
                    // missing cosmetic option must not drop the app to demo
                    // mode; keep it for Windows builds that do support it.
                    Err(libmpv2::Error::Raw(libmpv2::mpv_error::OptionNotFound)) => {
                        tracing::debug!("libmpv does not support option {name}; skipping");
                    }
                    Err(error) => return Err(error),
                }
            }
            Ok(())
        })
        .map_err(|error| AppError::Engine(format!("mpv failed to initialize: {error}")))?;

        // Leak once; the mpv handle is process-wide and the Linux render
        // context needs a `'static` borrow.
        let mpv: &'static Mpv = Box::leak(Box::new(mpv));
        // Forward mpv's own errors to tracing; the event loop below
        // receives them as `Event::LogMessage`.
        unsafe {
            libmpv2_sys::mpv_request_log_messages(mpv.ctx.as_ptr(), c"error".as_ptr());
        }

        let mut normalized = config.clone();
        normalized.render_path =
            performance::normalize_render_path(&config.render_path).to_string();
        normalized.cache_profile =
            performance::normalize_cache_profile(&config.cache_profile).to_string();
        let engine = Self {
            mpv,
            channel: Arc::new(Mutex::new(None)),
            stop: Arc::new(AtomicBool::new(false)),
            worker: Mutex::new(None),
            config: RwLock::new(normalized),
            scrub_muted: AtomicBool::new(false),
            mute_before_scrub: AtomicBool::new(false),
            next_seek_id: AtomicU64::new(1),
        };

        engine.install_observers()?;
        engine.spawn_event_thread()?;
        Ok(engine)
    }

    fn install_observers(&self) -> Result<(), AppError> {
        for (index, (name, format)) in OBSERVED.iter().enumerate() {
            self.mpv
                .observe_property(name, *format, index as u64)
                .map_err(|error| AppError::Engine(format!("cannot observe {name}: {error}")))?;
        }
        Ok(())
    }

    fn spawn_event_thread(&self) -> Result<(), AppError> {
        let mpv = self.mpv;
        let stop = Arc::clone(&self.stop);
        let channel = Arc::clone(&self.channel);

        let handle = thread::Builder::new()
            .name("mpv-events".into())
            .spawn(move || {
                let mut state = EventState::default();
                while !stop.load(Ordering::Relaxed) {
                    match mpv.wait_event(0.05) {
                        Some(Ok(event)) => dispatch(mpv, &channel, event, &mut state),
                        Some(Err(error)) => {
                            tracing::debug!("mpv event error: {error}");
                        }
                        None => {}
                    }
                }
            })
            .map_err(|error| {
                AppError::Internal(format!("cannot start mpv event thread: {error}"))
            })?;

        if let Ok(mut slot) = self.worker.lock() {
            *slot = Some(handle);
        }
        Ok(())
    }

    pub fn set_channel(&self, channel: Channel<PlayerEvent>) {
        if let Ok(mut slot) = self.channel.lock() {
            *slot = Some(channel);
        }
    }

    /// Pushes an event directly (used for `captureComplete` after a blocking
    /// capture completes on the command thread).
    pub fn emit(&self, event: PlayerEvent) {
        if let Ok(slot) = self.channel.lock() {
            if let Some(channel) = slot.as_ref() {
                let _ = channel.send(event);
            }
        }
    }

    /// The leaked libmpv handle, for the platform render contexts.
    #[cfg_attr(not(any(target_os = "linux", target_os = "windows")), allow(dead_code))]
    pub fn mpv_static(&self) -> &'static Mpv {
        self.mpv
    }

    /// Requested render path (`"auto" | "d3d11" | "opengl"`), read once when
    /// the native surface is attached. Changes apply on the next launch.
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub fn render_path(&self) -> String {
        self.config
            .read()
            .map(|config| config.render_path.clone())
            .unwrap_or_else(|_| "auto".to_string())
    }

    /// Selects the video output. Used by surface embedding to switch from
    /// `vo=gpu` to the libmpv render API and back if the GL path fails.
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub fn set_video_output(&self, vo: &str) -> Result<(), AppError> {
        self.mpv.set_property("vo", vo)?;
        Ok(())
    }

    pub fn shutdown(&self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Ok(mut slot) = self.worker.lock() {
            if let Some(handle) = slot.take() {
                let _ = handle.join();
            }
        }
    }

    // ------------------------------------------------------------------
    // Observation helpers (used by the event thread).
    // ------------------------------------------------------------------

    pub fn property_f64(&self, name: &str) -> Option<f64> {
        self.mpv.get_property::<f64>(name).ok()
    }

    pub fn property_i64(&self, name: &str) -> Option<i64> {
        self.mpv.get_property::<i64>(name).ok()
    }

    pub fn property_bool(&self, name: &str) -> Option<bool> {
        self.mpv.get_property::<bool>(name).ok()
    }

    pub fn property_string(&self, name: &str) -> Option<String> {
        self.mpv.get_property::<String>(name).ok()
    }

    pub fn mpv_version(&self) -> Option<String> {
        self.property_string("mpv-version")
    }

    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub fn attach_handle(&self, handle: i64) -> Result<(), AppError> {
        // `wid` must be set before the VO is created; the window is only
        // forced once the host surface is known.
        self.mpv.set_property("wid", handle)?;
        self.mpv.set_property("force-window", "yes")?;
        Ok(())
    }

    pub fn load_file(&self, path: &str) -> Result<(), AppError> {
        if !Path::new(path).is_file() {
            return Err(AppError::invalid(format!("file does not exist: {path}")));
        }

        // Open paused so the user starts on the first frame.
        self.mpv.set_property("pause", true)?;
        self.mpv.command("loadfile", &[path, "replace"])?;
        Ok(())
    }

    pub fn toggle_pause(&self) -> Result<bool, AppError> {
        let paused = self.property_bool("pause").unwrap_or(false);
        self.set_pause(!paused)?;
        Ok(!paused)
    }

    pub fn set_pause(&self, paused: bool) -> Result<(), AppError> {
        self.mpv.set_property("pause", paused)?;
        Ok(())
    }

    /// Sends a fast keyframe preview. The frontend must follow with an exact
    /// landing before the resting frame is used, captured or stepped from.
    pub fn seek_scrub(&self, target_seconds: f64) -> Result<u64, AppError> {
        let target = target_seconds.max(0.0);
        self.mute_for_scrub();
        self.seek_async(target, "absolute+keyframes")
    }

    pub fn seek_exact(&self, target_seconds: f64) -> Result<u64, AppError> {
        let target = target_seconds.max(0.0);
        let id = self.seek_async(target, "absolute+exact")?;
        self.restore_after_scrub();
        Ok(id)
    }

    pub fn seek_relative(&self, delta_seconds: f64) -> Result<u64, AppError> {
        let id = self.seek_async(delta_seconds, "relative+exact")?;
        self.restore_after_scrub();
        Ok(id)
    }

    /// Queues an mpv seek without blocking on the decoder. The command reply
    /// and the following playback restart let the event loop emit
    /// `SeekSettled` for the matching id.
    fn seek_async(&self, value: f64, flags: &str) -> Result<u64, AppError> {
        let id = self.next_seek_id.fetch_add(1, Ordering::Relaxed);
        let command =
            CString::new("seek").map_err(|error| AppError::Internal(error.to_string()))?;
        let value = CString::new(format!("{value:.3}"))
            .map_err(|error| AppError::Internal(error.to_string()))?;
        let flags = CString::new(flags).map_err(|error| AppError::Internal(error.to_string()))?;
        let mut args = [
            command.as_ptr(),
            value.as_ptr(),
            flags.as_ptr(),
            ptr::null(),
        ];
        let code = unsafe {
            libmpv2_sys::mpv_command_async(
                self.mpv.ctx.as_ptr(),
                SEEK_REPLY_BASE + id,
                args.as_mut_ptr(),
            )
        };
        if code < 0 {
            return Err(libmpv2::Error::Raw(code).into());
        }
        Ok(id)
    }

    pub fn step_frame(&self, forward: bool) -> Result<(), AppError> {
        if forward {
            self.mpv.command("frame-step", &[])?;
        } else {
            self.mpv.command("frame-back-step", &[])?;
        }
        self.restore_after_scrub();
        Ok(())
    }

    pub fn set_speed(&self, speed: f64) -> Result<(), AppError> {
        if !(0.1..=8.0).contains(&speed) {
            return Err(AppError::invalid(format!("speed out of range: {speed}")));
        }
        self.mpv.set_property("speed", speed)?;
        Ok(())
    }

    pub fn set_subtitle_track(&self, track: Option<i64>) -> Result<(), AppError> {
        match track {
            Some(id) => self.mpv.set_property("sid", id)?,
            None => self.mpv.set_property("sid", "no")?,
        }
        self.emit(PlayerEvent::Tracks(read_tracks(self.mpv)));
        Ok(())
    }

    pub fn set_audio_track(&self, track: Option<i64>) -> Result<(), AppError> {
        match track {
            Some(id) => self.mpv.set_property("aid", id)?,
            None => self.mpv.set_property("aid", "no")?,
        }
        self.emit(PlayerEvent::Tracks(read_tracks(self.mpv)));
        Ok(())
    }

    pub fn set_subtitle_visibility(&self, visible: bool) -> Result<(), AppError> {
        self.mpv.set_property("sub-visibility", visible)?;
        Ok(())
    }

    pub fn add_subtitle(&self, path: &str) -> Result<(), AppError> {
        if !Path::new(path).is_file() {
            return Err(AppError::invalid(format!(
                "subtitle file does not exist: {path}"
            )));
        }
        self.mpv.command("sub-add", &[path, "select"])?;
        Ok(())
    }

    pub fn screenshot_to_file(&self, path: &str, with_subtitles: bool) -> Result<(), AppError> {
        let mode = if with_subtitles { "subtitles" } else { "video" };
        self.mpv.command("screenshot-to-file", &[path, mode])?;
        Ok(())
    }

    pub fn set_number(&self, name: &str, value: i64) -> Result<(), AppError> {
        self.mpv.set_property(name, value)?;
        Ok(())
    }

    pub fn set_string(&self, name: &str, value: &str) -> Result<(), AppError> {
        self.mpv.set_property(name, value)?;
        Ok(())
    }

    pub fn set_flag(&self, name: &str, value: bool) -> Result<(), AppError> {
        self.mpv.set_property(name, value)?;
        Ok(())
    }

    pub fn video_size(&self) -> Option<(u32, u32)> {
        let width = self.property_i64("width")?;
        let height = self.property_i64("height")?;
        if width <= 0 || height <= 0 {
            None
        } else {
            Some((width as u32, height as u32))
        }
    }

    pub fn time_pos(&self) -> Option<f64> {
        self.property_f64("time-pos")
    }

    /// Applies a new engine configuration (hardware decoding + cache profile).
    ///
    /// `render_path` is stored for the next launch but cannot be switched live
    /// without recreating the native surface; the settings UI says so.
    pub fn apply_config(&self, config: &EngineConfig) -> Result<(), AppError> {
        let mut normalized = config.clone();
        normalized.render_path =
            performance::normalize_render_path(&config.render_path).to_string();
        normalized.cache_profile =
            performance::normalize_cache_profile(&config.cache_profile).to_string();
        if let Ok(mut guard) = self.config.write() {
            *guard = normalized.clone();
        }
        let hwdec = if normalized.hwdec { "auto-safe" } else { "no" };
        self.mpv.set_property("hwdec", hwdec)?;
        let budget =
            performance::cache_budget(&normalized.cache_profile, performance::total_memory_bytes());
        self.apply_cache_budget(&budget)?;
        Ok(())
    }

    fn apply_cache_budget(&self, budget: &CacheBudget) -> Result<(), AppError> {
        self.set_optional_property("demuxer-max-bytes", &budget.max_bytes.to_string())?;
        self.set_optional_property("demuxer-max-back-bytes", &budget.max_back_bytes.to_string())?;
        self.set_optional_property("demuxer-readahead-secs", &budget.readahead_secs.to_string())?;
        self.set_optional_property("cache-secs", &budget.cache_secs.to_string())?;
        Ok(())
    }

    fn set_optional_property(&self, name: &str, value: &str) -> Result<(), AppError> {
        match self.mpv.set_property(name, value) {
            Ok(()) => Ok(()),
            Err(libmpv2::Error::Raw(libmpv2::mpv_error::OptionNotFound)) => {
                tracing::debug!("libmpv does not support option {name}; skipping");
                Ok(())
            }
            Err(error) => Err(error.into()),
        }
    }

    fn mute_for_scrub(&self) {
        if self.scrub_muted.swap(true, Ordering::Relaxed) {
            return;
        }
        let was_muted = self.property_bool("mute").unwrap_or(false);
        self.mute_before_scrub.store(was_muted, Ordering::Relaxed);
        let _ = self.mpv.set_property("mute", true);
    }

    fn restore_after_scrub(&self) {
        if !self.scrub_muted.swap(false, Ordering::Relaxed) {
            return;
        }
        let was_muted = self.mute_before_scrub.load(Ordering::Relaxed);
        let _ = self.mpv.set_property("mute", was_muted);
    }
}

impl Drop for MpvEngine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn base_options(config: &EngineConfig) -> Vec<(&'static str, String)> {
    fn opt(name: &'static str, value: impl Into<String>) -> (&'static str, String) {
        (name, value.into())
    }

    let hwdec = if config.hwdec { "auto-safe" } else { "no" };
    let cache = performance::cache_budget(&config.cache_profile, performance::total_memory_bytes());
    // Windows prefers `vo=gpu` + `wid` (Direct3D 11, zero-copy decode); the
    // OpenGL render path switches to `vo=libmpv` during surface attachment.
    // On Linux the GTK/OpenGL render context drives the libmpv VO.
    #[cfg(target_os = "windows")]
    let video_output: &[(&str, &str)] = &[("vo", "gpu")];
    // The GTK overlay creates a render context only when explicitly enabled.
    // Without one, libmpv 0.37 (Ubuntu 24.04) fails to initialize `vo=libmpv`
    // and never loads the file; `vo=null` still decodes and supports
    // screenshot-to-file with `screenshot-sw=yes`.
    #[cfg(target_os = "linux")]
    let video_output: &[(&str, &str)] =
        if std::env::var_os("VIDEO_SCREENSHOT_LINUX_OVERLAY").is_some() {
            &[("vo", "libmpv")]
        } else {
            &[("vo", "null")]
        };
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    let video_output: &[(&str, &str)] = &[("vo", "libmpv")];

    let mut options = vec![
        opt("idle", "yes"),
        opt("keep-open", "yes"),
        opt("pause", "yes"),
        opt("terminal", "no"),
        opt("msg-level", "all=error"),
        opt("input-default-bindings", "no"),
        opt("input-vo-keyboard", "no"),
        opt("osc", "no"),
        opt("osd-level", "0"),
        opt("hr-seek", "yes"),
        opt("hr-seek-framedrop", "yes"),
        opt("demuxer-max-bytes", cache.max_bytes.to_string()),
        opt("demuxer-max-back-bytes", cache.max_back_bytes.to_string()),
        opt("demuxer-readahead-secs", cache.readahead_secs.to_string()),
        opt("cache", "yes"),
        opt("cache-secs", cache.cache_secs.to_string()),
        opt("screenshot-sw", "yes"),
        opt("screenshot-format", "png"),
        opt("screenshot-tag-colorspace", "yes"),
        opt("screenshot-high-bit-depth", "no"),
        opt("tone-mapping", "spline"),
        opt("hdr-compute-peak", "yes"),
        opt("target-colorspace-hint", "no"),
        opt("keepaspect-window", "yes"),
        opt("background-color", "#000000"),
        opt("audio-client-name", "video-screenshot"),
    ];
    #[cfg(target_os = "windows")]
    options.push(opt("gpu-api", "d3d11"));
    options.push(opt("hwdec", hwdec));
    options.extend(
        video_output
            .iter()
            .map(|(name, value)| (*name, (*value).to_string())),
    );
    options
}

fn dispatch(
    mpv: &Mpv,
    channel: &Arc<Mutex<Option<Channel<PlayerEvent>>>>,
    event: Event,
    state: &mut EventState,
) {
    match event {
        Event::PropertyChange { name, .. } => match name {
            "time-pos" => {
                if let Some(value) = prop_f64(mpv, "time-pos") {
                    emit(channel, PlayerEvent::TimePos(value));
                }
            }
            "duration" => {
                if let Some(value) = prop_f64(mpv, "duration") {
                    emit(channel, PlayerEvent::Duration(value));
                }
            }
            "pause" => emit(
                channel,
                PlayerEvent::Paused(prop_bool(mpv, "pause").unwrap_or(false)),
            ),
            "speed" => emit(
                channel,
                PlayerEvent::Speed(prop_f64(mpv, "speed").unwrap_or(1.0)),
            ),
            "seeking" => {
                let value = prop_bool(mpv, "seeking").unwrap_or(false);
                // Event::Seek already forwarded the true transition. Only
                // forward a property change when it adds a transition, so a
                // stale property event cannot masquerade as the start of a
                // pre-empting seek.
                if value != state.seeking {
                    emit(channel, PlayerEvent::Seeking(value));
                    state.seeking = value;
                }
            }
            "track-list/count" => emit(channel, PlayerEvent::Tracks(read_tracks(mpv))),
            "width" => {
                if let Some(params) = read_video_params(mpv) {
                    emit(channel, PlayerEvent::VideoParams(Some(params)));
                }
            }
            "path" | "media-title" => {
                if let Some(media) = read_media(mpv) {
                    emit(channel, PlayerEvent::Media(media));
                }
            }
            _ => {}
        },
        Event::FileLoaded => {
            state.seek_acked = 0;
            state.seek_restarted = 0;
            emit(channel, PlayerEvent::Tracks(read_tracks(mpv)));
            if let Some(params) = read_video_params(mpv) {
                emit(channel, PlayerEvent::VideoParams(Some(params)));
            }
            if let Some(media) = read_media(mpv) {
                tracing::info!(
                    "media loaded: {} ({}x{}, {:.2}s)",
                    media.filename,
                    media.width,
                    media.height,
                    media.duration
                );
                tracing::info!(
                    "playback path: vo={:?} hwdec-current={:?} cache-max={:?}",
                    prop_string(mpv, "vo"),
                    prop_string(mpv, "hwdec-current"),
                    prop_i64(mpv, "demuxer-max-bytes")
                );
                emit(channel, PlayerEvent::Media(media));
            }
        }
        Event::Seek => {
            // Property changes are coalesced by libmpv when the queue backs
            // up. The discrete event guarantees a "started" signal for every
            // seek, including one that pre-empts an older in-flight seek.
            emit(channel, PlayerEvent::Seeking(true));
            state.seeking = true;
        }
        Event::CommandReply(userdata) => {
            if userdata >= SEEK_REPLY_BASE {
                state.seek_acked = state.seek_acked.max(userdata - SEEK_REPLY_BASE);
            }
        }
        Event::PlaybackRestart => {
            if state.seek_acked > state.seek_restarted {
                state.seek_restarted = state.seek_acked;
                emit(channel, PlayerEvent::SeekSettled(state.seek_restarted));
            }
        }
        Event::StartFile => {
            state.seek_acked = 0;
            state.seek_restarted = 0;
        }
        Event::EndFile(reason) => {
            state.seek_acked = 0;
            state.seek_restarted = 0;
            tracing::debug!("mpv end-file: {reason:?}");
        }
        Event::Shutdown => {
            tracing::debug!("mpv shutdown event");
        }
        Event::LogMessage {
            prefix,
            level,
            text,
            ..
        } => {
            tracing::warn!("mpv [{prefix}/{level}]: {}", text.trim_end());
        }
        _ => {}
    }
}

fn emit(channel: &Arc<Mutex<Option<Channel<PlayerEvent>>>>, event: PlayerEvent) {
    if let Ok(slot) = channel.lock() {
        if let Some(channel) = slot.as_ref() {
            let _ = channel.send(event);
        }
    }
}

fn prop_f64(mpv: &Mpv, name: &str) -> Option<f64> {
    mpv.get_property::<f64>(name).ok()
}

fn prop_bool(mpv: &Mpv, name: &str) -> Option<bool> {
    mpv.get_property::<bool>(name).ok()
}

fn prop_i64(mpv: &Mpv, name: &str) -> Option<i64> {
    mpv.get_property::<i64>(name).ok()
}

fn prop_string(mpv: &Mpv, name: &str) -> Option<String> {
    mpv.get_property::<String>(name).ok()
}

pub(crate) fn read_tracks(mpv: &Mpv) -> Vec<TrackInfo> {
    let count = prop_i64(mpv, "track-list/count").unwrap_or(0);
    let mut tracks = Vec::with_capacity(count.max(0) as usize);

    for index in 0..count {
        let prefix = format!("track-list/{index}");
        let kind = match prop_string(mpv, &format!("{prefix}/type")).as_deref() {
            Some("video") => TrackKind::Video,
            Some("audio") => TrackKind::Audio,
            Some("sub") => TrackKind::Sub,
            _ => continue,
        };

        tracks.push(TrackInfo {
            id: prop_i64(mpv, &format!("{prefix}/id")).unwrap_or(0),
            kind,
            title: prop_string(mpv, &format!("{prefix}/title")).filter(|value| !value.is_empty()),
            language: prop_string(mpv, &format!("{prefix}/lang")).filter(|value| !value.is_empty()),
            codec: prop_string(mpv, &format!("{prefix}/codec")).filter(|value| !value.is_empty()),
            selected: prop_bool(mpv, &format!("{prefix}/selected")).unwrap_or(false),
            external: prop_bool(mpv, &format!("{prefix}/external")).unwrap_or(false),
            default: prop_bool(mpv, &format!("{prefix}/default")).unwrap_or(false),
            forced: prop_bool(mpv, &format!("{prefix}/forced")).unwrap_or(false),
        });
    }

    tracks
}

pub(crate) fn read_video_params(mpv: &Mpv) -> Option<VideoParams> {
    let width = prop_i64(mpv, "width")?;
    let height = prop_i64(mpv, "height")?;
    if width <= 0 || height <= 0 {
        return None;
    }

    let container_fps = prop_f64(mpv, "container-fps").filter(|fps| *fps > 0.0);
    let estimated_fps = prop_f64(mpv, "estimated-vf-fps").filter(|fps| *fps > 0.0);
    let fps = estimated_fps.or(container_fps);
    let is_vfr = matches!((container_fps, estimated_fps), (Some(container), Some(estimated))
        if (container - estimated).abs() > 0.01);

    Some(VideoParams {
        width: width as u32,
        height: height as u32,
        fps,
        is_vfr,
        pixel_aspect: prop_f64(mpv, "video-params/par").unwrap_or(1.0),
    })
}

fn read_media(mpv: &Mpv) -> Option<MediaInfo> {
    let path = prop_string(mpv, "path")?;
    if path.is_empty() {
        return None;
    }

    let filename = prop_string(mpv, "filename").or_else(|| {
        Path::new(&path)
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
    })?;

    let params = read_video_params(mpv);

    Some(MediaInfo {
        path,
        filename,
        title: prop_string(mpv, "media-title").unwrap_or_default(),
        duration: prop_f64(mpv, "duration")
            .filter(|duration| *duration > 0.0)
            .unwrap_or(0.0),
        width: params.map(|params| params.width).unwrap_or(0),
        height: params.map(|params| params.height).unwrap_or(0),
        fps: params.and_then(|params| params.fps),
        is_vfr: params.map(|params| params.is_vfr).unwrap_or(false),
    })
}
