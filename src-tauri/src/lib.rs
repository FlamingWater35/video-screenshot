//! Video Screenshot Tauri application.

mod commands;
mod engine;
mod error;
mod folder;
mod ipc;
mod platform;
mod state;
mod updater;

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use tauri::Manager;

use crate::engine::MpvEngine;
use crate::ipc::EngineConfig;
use crate::state::AppState;

static STARTUP_FILE: OnceLock<Option<String>> = OnceLock::new();

pub fn startup_file() -> Option<String> {
    STARTUP_FILE.get().cloned().flatten()
}

pub fn run() {
    let startup = std::env::args().skip(1).find(|arg| !arg.starts_with('-'));
    let _ = STARTUP_FILE.set(startup);

    init_tracing();
    force_c_locale();

    #[cfg(target_os = "linux")]
    let safe_graphics_recommended = platform::linux::prepare_environment();
    #[cfg(not(target_os = "linux"))]
    let safe_graphics_recommended = false;

    tauri::Builder::default()
        .manage(crate::updater::UpdaterState::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            commands::get_runtime_info,
            commands::get_startup_file,
            commands::list_folder_videos,
            commands::get_video_thumbnail,
            commands::set_video_bounds,
            commands::set_video_visible,
            commands::set_video_cursor_hidden,
            commands::set_video_overlays,
            commands::player_set_channel,
            commands::player_open_file,
            commands::player_toggle_pause,
            commands::player_set_pause,
            commands::player_seek_scrub,
            commands::player_seek_exact,
            commands::player_seek_relative,
            commands::player_step_frame,
            commands::player_set_speed,
            commands::player_set_subtitle_track,
            commands::player_set_audio_track,
            commands::player_set_subtitle_visibility,
            commands::player_add_subtitle,
            commands::capture_frame,
            commands::apply_engine_config,
            commands::updater_check,
            commands::updater_download,
            commands::updater_apply,
        ])
        .setup(move |app| {
            updater::cleanup_temp();
            let config = startup_engine_config(app.handle());

            let engine = match MpvEngine::new(&config) {
                Ok(engine) => {
                    let engine = Arc::new(engine);
                    if let Err(error) = platform::attach(app.handle(), &engine) {
                        tracing::warn!("native video surface unavailable: {error}");
                    }
                    Ok(engine)
                }
                Err(error) => {
                    tracing::error!("player engine unavailable, running in demo mode: {error}");
                    Err(error.to_string())
                }
            };

            let default_output_dir = app
                .path()
                .picture_dir()
                .map(|dir| dir.join("VideoScreenshot"))
                .unwrap_or_else(|_| PathBuf::from("."));

            let can_capture = engine.is_ok();
            app.manage(AppState::new(
                engine,
                default_output_dir,
                safe_graphics_recommended,
                config,
            ));

            // Probe WebP encoder support in the background while the window
            // boots, so the first runtime-info call rarely waits for it.
            if can_capture {
                std::thread::spawn(|| {
                    let _ = crate::engine::capture::webp_supported();
                });
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the video screenshot application")
        .run(|app, event| match event {
            // Destroy the native video surface before Tauri tears the app down.
            // Programmatic exits (e.g. the updater) do not always emit the
            // window `Destroyed` event, and a surviving GL surface keeps the
            // process (and the executable lock) alive.
            tauri::RunEvent::ExitRequested { .. } => {
                platform::teardown();
            }
            tauri::RunEvent::Exit => {
                platform::teardown();
                if let Some(state) = app.try_state::<AppState>() {
                    state.shutdown();
                }
            }
            _ => {}
        });
}

/// Reads the two performance fields that must be known before the native
/// surface is created. The frontend still owns and saves the full settings
/// schema; this only avoids a restart being needed for the cache choices.
fn startup_engine_config(app: &tauri::AppHandle) -> EngineConfig {
    let mut config = EngineConfig::default();
    if let Ok(dir) = app.path().app_config_dir() {
        if let Ok(text) = std::fs::read_to_string(dir.join("settings.json")) {
            crate::engine::performance::apply_persisted_settings(&mut config, &text);
        }
    }
    config
}

fn init_tracing() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info,tao=warn,wry=warn"));

    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

/// libmpv requires `LC_NUMERIC=C`. GTK sets the process locale, so this must
/// run after GTK initialization (Linux) and before `mpv_create()`.
fn force_c_locale() {
    unsafe {
        libc::setlocale(libc::LC_NUMERIC, c"C".as_ptr());
    }
}
