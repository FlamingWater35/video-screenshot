//! Non-target platforms run in demo/audio-only mode.

use crate::engine::MpvEngine;
use crate::error::AppError;

pub fn attach(_app: &tauri::AppHandle, _engine: &MpvEngine) -> Result<(), AppError> {
    Err(AppError::Internal(
        "native surface embedding is only implemented for Windows and Linux".to_string(),
    ))
}

pub fn set_bounds(
    _app: &tauri::AppHandle,
    _x: f64,
    _y: f64,
    _width: f64,
    _height: f64,
) -> Result<(), AppError> {
    Ok(())
}

pub fn set_visible(_app: &tauri::AppHandle, _visible: bool) -> Result<(), AppError> {
    Ok(())
}

pub fn set_overlays(
    _app: &tauri::AppHandle,
    _rects: Vec<crate::ipc::VideoOverlayRect>,
) -> Result<(), AppError> {
    Ok(())
}

pub fn set_cursor_hidden(_app: &tauri::AppHandle, _hidden: bool) -> Result<(), AppError> {
    Ok(())
}

pub fn teardown() {}
