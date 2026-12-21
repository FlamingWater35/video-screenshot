//! Shared application state.

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use crate::engine::performance;
use crate::engine::MpvEngine;
use crate::error::AppError;
use crate::ipc::{EngineConfig, RuntimeInfo};

pub struct AppState {
    engine: Option<Arc<MpvEngine>>,
    engine_error: Option<String>,
    default_output_dir: PathBuf,
    safe_graphics_recommended: bool,
    config: RwLock<EngineConfig>,
}

impl AppState {
    pub fn new(
        engine: Result<Arc<MpvEngine>, String>,
        default_output_dir: PathBuf,
        safe_graphics_recommended: bool,
        config: EngineConfig,
    ) -> Self {
        let (engine, engine_error) = match engine {
            Ok(engine) => (Some(engine), None),
            Err(error) => (None, Some(error)),
        };

        Self {
            engine,
            engine_error,
            default_output_dir,
            safe_graphics_recommended,
            config: RwLock::new(config),
        }
    }

    pub fn engine(&self) -> Result<Arc<MpvEngine>, AppError> {
        self.engine.clone().ok_or_else(|| {
            AppError::Engine(
                self.engine_error
                    .clone()
                    .unwrap_or_else(|| "player engine unavailable".to_string()),
            )
        })
    }

    pub fn set_config(&self, config: EngineConfig) {
        if let Ok(mut guard) = self.config.write() {
            *guard = config;
        }
    }

    pub fn shutdown(&self) {
        if let Some(engine) = &self.engine {
            engine.shutdown();
        }
    }

    pub fn runtime_info(&self) -> RuntimeInfo {
        let engine = self.engine.as_ref();
        let total_memory = performance::total_memory_bytes();
        let logical_cpus = performance::logical_cpus();
        let thumbnail_concurrency =
            performance::thumbnail_concurrency(logical_cpus, total_memory) as u32;

        RuntimeInfo {
            platform: platform_name(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            mpv_version: engine.and_then(|engine| engine.mpv_version()),
            vo: engine.and_then(|engine| engine.property_string("vo")),
            demo: engine.is_none(),
            default_output_dir: self.default_output_dir.display().to_string(),
            safe_graphics_recommended: self.safe_graphics_recommended,
            engine_error: self.engine_error.clone(),
            total_memory_mb: total_memory.map(|bytes| bytes / (1024 * 1024)),
            logical_cpus: logical_cpus as u32,
            thumbnail_concurrency,
            webp_supported: engine.is_some() && crate::engine::capture::webp_supported(),
        }
    }
}

fn platform_name() -> String {
    #[cfg(target_os = "windows")]
    {
        "windows".to_string()
    }
    #[cfg(target_os = "linux")]
    {
        "linux".to_string()
    }
    #[cfg(target_os = "macos")]
    {
        "macos".to_string()
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        std::env::consts::OS.to_string()
    }
}
