//! Tauri command layer.
//!
//! Command names and argument names match `src/lib/bridge.ts` exactly. Keep
//! the two files in lock-step; a mismatch only shows up at runtime as a
//! rejected invoke.

use std::path::Path;
use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::error::AppError;
use crate::ipc::{
    CaptureOptions, CaptureResult, EngineConfig, PlayerEvent, RuntimeInfo, VideoEntry,
    VideoOverlayRect, VideoThumbnail,
};
use crate::state::AppState;
use crate::updater::{UpdateCheck, UpdateDownload, UpdateProgress};

#[tauri::command]
pub fn get_runtime_info(state: State<'_, AppState>) -> RuntimeInfo {
    state.runtime_info()
}

#[tauri::command]
pub fn get_startup_file() -> Option<String> {
    crate::startup_file()
}

#[tauri::command]
pub fn list_folder_videos(folder: String) -> Result<Vec<VideoEntry>, AppError> {
    crate::folder::list_videos(Path::new(&folder))
}

#[tauri::command]
pub async fn get_video_thumbnail(app: AppHandle, path: String) -> Result<VideoThumbnail, AppError> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| {
            AppError::Internal(format!(
                "cannot resolve the thumbnail cache directory: {error}"
            ))
        })?
        .join("thumbnails");
    tauri::async_runtime::spawn_blocking(move || {
        crate::folder::thumbnail(&cache_dir, Path::new(&path))
    })
    .await
    .map_err(|error| AppError::Internal(format!("thumbnail task failed: {error}")))?
}

#[tauri::command]
pub fn set_video_bounds(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    crate::platform::set_bounds(&app, x, y, width, height)
}

#[tauri::command]
pub fn set_video_visible(app: AppHandle, visible: bool) -> Result<(), AppError> {
    crate::platform::set_visible(&app, visible)
}

#[tauri::command]
pub fn set_video_cursor_hidden(app: AppHandle, hidden: bool) -> Result<(), AppError> {
    crate::platform::set_cursor_hidden(&app, hidden)
}

#[tauri::command]
pub fn set_video_overlays(app: AppHandle, rects: Vec<VideoOverlayRect>) -> Result<(), AppError> {
    crate::platform::set_overlays(&app, rects)
}

#[tauri::command]
pub fn player_set_channel(
    state: State<'_, AppState>,
    channel: Channel<PlayerEvent>,
) -> Result<(), AppError> {
    state.engine()?.set_channel(channel);
    Ok(())
}

#[tauri::command]
pub fn player_open_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), AppError> {
    // Hide the old frame before mpv starts loading the next file; the frontend
    // shows the surface again when the new media reaches the ready state.
    crate::platform::set_visible(&app, false)?;
    state.engine()?.load_file(&path)
}

#[tauri::command]
pub fn player_toggle_pause(state: State<'_, AppState>) -> Result<bool, AppError> {
    state.engine()?.toggle_pause()
}

#[tauri::command]
pub fn player_set_pause(state: State<'_, AppState>, paused: bool) -> Result<(), AppError> {
    state.engine()?.set_pause(paused)
}

#[tauri::command]
pub fn player_seek_scrub(state: State<'_, AppState>, seconds: f64) -> Result<u64, AppError> {
    state.engine()?.seek_scrub(seconds)
}

#[tauri::command]
pub fn player_seek_exact(state: State<'_, AppState>, seconds: f64) -> Result<u64, AppError> {
    state.engine()?.seek_exact(seconds)
}

#[tauri::command]
pub fn player_seek_relative(state: State<'_, AppState>, delta: f64) -> Result<u64, AppError> {
    state.engine()?.seek_relative(delta)
}

#[tauri::command]
pub fn player_step_frame(state: State<'_, AppState>, direction: i64) -> Result<(), AppError> {
    state.engine()?.step_frame(direction >= 0)
}

#[tauri::command]
pub fn player_set_speed(state: State<'_, AppState>, speed: f64) -> Result<(), AppError> {
    state.engine()?.set_speed(speed)
}

#[tauri::command]
pub fn player_set_subtitle_track(
    state: State<'_, AppState>,
    id: Option<i64>,
) -> Result<(), AppError> {
    state.engine()?.set_subtitle_track(id)
}

#[tauri::command]
pub fn player_set_audio_track(state: State<'_, AppState>, id: Option<i64>) -> Result<(), AppError> {
    state.engine()?.set_audio_track(id)
}

#[tauri::command]
pub fn player_set_subtitle_visibility(
    state: State<'_, AppState>,
    visible: bool,
) -> Result<(), AppError> {
    state.engine()?.set_subtitle_visibility(visible)
}

#[tauri::command]
pub fn player_add_subtitle(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    state.engine()?.add_subtitle(&path)
}

#[tauri::command]
pub async fn capture_frame(
    state: State<'_, AppState>,
    options: CaptureOptions,
) -> Result<CaptureResult, AppError> {
    let engine = state.engine()?;
    let task_engine = Arc::clone(&engine);

    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::engine::capture::capture(&task_engine, &options)
    })
    .await
    .map_err(|error| AppError::Internal(format!("capture task failed: {error}")))??;

    engine.emit(PlayerEvent::CaptureComplete(result.clone()));
    Ok(result)
}

#[tauri::command]
pub fn apply_engine_config(
    state: State<'_, AppState>,
    config: EngineConfig,
) -> Result<(), AppError> {
    let engine = state.engine()?;
    engine.apply_config(&config)?;
    state.set_config(config);
    Ok(())
}

#[tauri::command]
pub async fn updater_check(app: AppHandle) -> Result<UpdateCheck, AppError> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = worker.state::<crate::updater::UpdaterState>();
        crate::updater::check(&worker, &state)
    })
    .await
    .map_err(|error| AppError::Internal(format!("update check task failed: {error}")))?
}

#[tauri::command]
pub async fn updater_download(
    app: AppHandle,
    channel: Channel<UpdateProgress>,
) -> Result<UpdateDownload, AppError> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || crate::updater::download(&worker, &channel))
        .await
        .map_err(|error| AppError::Internal(format!("update download task failed: {error}")))?
}

#[tauri::command]
pub async fn updater_apply(app: AppHandle) -> Result<(), AppError> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || crate::updater::apply(&worker))
        .await
        .map_err(|error| AppError::Internal(format!("update install task failed: {error}")))??;
    app.exit(0);
    Ok(())
}
