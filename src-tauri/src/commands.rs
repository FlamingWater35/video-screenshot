//! Tauri command layer.
//!
//! Command names and argument names match `src/lib/bridge.ts` exactly. Keep
//! the two files in lock-step; a mismatch only shows up at runtime as a
//! rejected invoke.

use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::error::AppError;
use crate::ipc::{CaptureOptions, CaptureResult, EngineConfig, PlayerEvent, RuntimeInfo};
use crate::state::AppState;

#[tauri::command]
pub fn get_runtime_info(state: State<'_, AppState>) -> RuntimeInfo {
    state.runtime_info()
}

#[tauri::command]
pub fn get_startup_file() -> Option<String> {
    crate::startup_file()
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
pub fn player_set_channel(
    state: State<'_, AppState>,
    channel: Channel<PlayerEvent>,
) -> Result<(), AppError> {
    state.engine()?.set_channel(channel);
    Ok(())
}

#[tauri::command]
pub fn player_open_file(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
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
pub fn player_seek_scrub(state: State<'_, AppState>, seconds: f64) -> Result<(), AppError> {
    state.engine()?.seek_scrub(seconds)
}

#[tauri::command]
pub fn player_seek_exact(state: State<'_, AppState>, seconds: f64) -> Result<(), AppError> {
    state.engine()?.seek_exact(seconds)
}

#[tauri::command]
pub fn player_seek_relative(state: State<'_, AppState>, delta: f64) -> Result<(), AppError> {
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
    crate::platform::refresh_preview();
    Ok(())
}
