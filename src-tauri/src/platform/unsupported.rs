//! Non-target platforms run in demo/audio-only mode.

use crate::engine::MpvEngine;
use crate::error::AppError;

pub fn attach(_app: &tauri::AppHandle, _engine: &MpvEngine) -> Result<(), AppError> {
    Err(AppError::Internal(
        "native surface embedding is only implemented for Windows and Linux".to_string(),
    ))
}
