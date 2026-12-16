//! Automatic performance policy shared by the engine and the frontend.
//!
//! All defaults are deliberately "auto": rendering prefers the zero-copy D3D11
//! surface on Windows, the demuxer cache scales with installed memory, and
//! input coalescing follows measured seek latency. The knobs exist for unusual
//! hardware, not because the defaults should need tuning.

#[cfg(target_os = "linux")]
use std::fs;

use crate::ipc::EngineConfig;

pub const RENDER_PATH_AUTO: &str = "auto";
pub const RENDER_PATH_D3D11: &str = "d3d11";
pub const RENDER_PATH_OPENGL: &str = "opengl";

pub const CACHE_PROFILE_AUTO: &str = "auto";
pub const CACHE_PROFILE_MINIMAL: &str = "minimal";
pub const CACHE_PROFILE_BALANCED: &str = "balanced";
pub const CACHE_PROFILE_GENEROUS: &str = "generous";

const MIB: u64 = 1024 * 1024;
const LOW_MEMORY_LIMIT: u64 = 8 * 1024 * 1024 * 1024;
const BALANCED_MEMORY_LIMIT: u64 = 16 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CacheBudget {
    pub max_bytes: u64,
    pub max_back_bytes: u64,
    pub readahead_secs: u32,
    pub cache_secs: u32,
}

impl CacheBudget {
    pub const MINIMAL: Self = Self {
        max_bytes: 64 * MIB,
        max_back_bytes: 64 * MIB,
        readahead_secs: 5,
        cache_secs: 10,
    };

    pub const BALANCED: Self = Self {
        max_bytes: 128 * MIB,
        max_back_bytes: 128 * MIB,
        readahead_secs: 10,
        cache_secs: 20,
    };

    pub const GENEROUS: Self = Self {
        max_bytes: 256 * MIB,
        max_back_bytes: 256 * MIB,
        readahead_secs: 20,
        cache_secs: 30,
    };
}

pub fn normalize_render_path(value: &str) -> &'static str {
    match value {
        RENDER_PATH_D3D11 => RENDER_PATH_D3D11,
        RENDER_PATH_OPENGL => RENDER_PATH_OPENGL,
        _ => RENDER_PATH_AUTO,
    }
}

pub fn normalize_cache_profile(value: &str) -> &'static str {
    match value {
        CACHE_PROFILE_MINIMAL => CACHE_PROFILE_MINIMAL,
        CACHE_PROFILE_BALANCED => CACHE_PROFILE_BALANCED,
        CACHE_PROFILE_GENEROUS => CACHE_PROFILE_GENEROUS,
        _ => CACHE_PROFILE_AUTO,
    }
}

/// Picks a cache profile from installed RAM. Unknown hardware stays balanced.
pub fn auto_cache_profile(total_memory_bytes: Option<u64>) -> &'static str {
    match total_memory_bytes {
        Some(bytes) if bytes <= LOW_MEMORY_LIMIT => CACHE_PROFILE_MINIMAL,
        Some(bytes) if bytes <= BALANCED_MEMORY_LIMIT => CACHE_PROFILE_BALANCED,
        Some(_) => CACHE_PROFILE_GENEROUS,
        None => CACHE_PROFILE_BALANCED,
    }
}

pub fn effective_cache_profile(profile: &str, total_memory_bytes: Option<u64>) -> &'static str {
    match normalize_cache_profile(profile) {
        CACHE_PROFILE_AUTO => auto_cache_profile(total_memory_bytes),
        explicit => explicit,
    }
}

pub fn cache_budget(profile: &str, total_memory_bytes: Option<u64>) -> CacheBudget {
    match effective_cache_profile(profile, total_memory_bytes) {
        CACHE_PROFILE_MINIMAL => CacheBudget::MINIMAL,
        CACHE_PROFILE_GENEROUS => CacheBudget::GENEROUS,
        _ => CacheBudget::BALANCED,
    }
}

/// Applies the startup-relevant fields (render path, cache profile) from the
/// frontend's persisted settings file before the native surface is created.
///
/// Only two scalar fields are read; malformed or absent data keeps the auto
/// defaults. The frontend remains the source of truth for the full schema.
pub fn apply_persisted_settings(config: &mut EngineConfig, json: &str) {
    let json = json.trim_start_matches('\u{feff}');
    let Ok(root) = serde_json::from_str::<serde_json::Value>(json) else {
        return;
    };
    let Some(playback) = root
        .get("video-screenshot.settings.v1")
        .and_then(|settings| settings.get("playback"))
    else {
        return;
    };
    if let Some(render_path) = playback.get("renderPath").and_then(|value| value.as_str()) {
        config.render_path = normalize_render_path(render_path).to_string();
    }
    if let Some(cache_profile) = playback
        .get("cacheProfile")
        .and_then(|value| value.as_str())
    {
        config.cache_profile = normalize_cache_profile(cache_profile).to_string();
    }
}

/// Total physical memory in bytes, when the platform can report it.
#[cfg(target_os = "windows")]
pub fn total_memory_bytes() -> Option<u64> {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        memory_load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page_file: u64,
        avail_page_file: u64,
        total_virtual: u64,
        avail_virtual: u64,
        avail_extended_virtual: u64,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(buffer: *mut MemoryStatusEx) -> i32;
    }

    let mut status = MemoryStatusEx {
        length: std::mem::size_of::<MemoryStatusEx>() as u32,
        memory_load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page_file: 0,
        avail_page_file: 0,
        total_virtual: 0,
        avail_virtual: 0,
        avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    if ok != 0 && status.total_phys > 0 {
        Some(status.total_phys)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
pub fn total_memory_bytes() -> Option<u64> {
    let text = fs::read_to_string("/proc/meminfo").ok()?;
    let line = text.lines().find(|line| line.starts_with("MemTotal:"))?;
    let kib = line.split_whitespace().nth(1)?.parse::<u64>().ok()?;
    Some(kib.saturating_mul(1024))
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub fn total_memory_bytes() -> Option<u64> {
    None
}

pub fn logical_cpus() -> usize {
    std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(1)
}

/// Folder thumbnails can decode in parallel, but low-end machines get one
/// probe at a time so metadata extraction never competes with seeking.
pub fn thumbnail_concurrency(logical_cpus: usize, total_memory_bytes: Option<u64>) -> usize {
    if logical_cpus <= 4 || total_memory_bytes.is_some_and(|bytes| bytes <= LOW_MEMORY_LIMIT) {
        1
    } else {
        2
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn render_path_normalizes_unknown_values_to_auto() {
        assert_eq!(normalize_render_path("d3d11"), "d3d11");
        assert_eq!(normalize_render_path("opengl"), "opengl");
        assert_eq!(normalize_render_path("auto"), "auto");
        assert_eq!(normalize_render_path("vulkan"), "auto");
        assert_eq!(normalize_render_path(""), "auto");
    }

    #[test]
    fn cache_profile_normalizes_unknown_values_to_auto() {
        assert_eq!(normalize_cache_profile("minimal"), "minimal");
        assert_eq!(normalize_cache_profile("balanced"), "balanced");
        assert_eq!(normalize_cache_profile("generous"), "generous");
        assert_eq!(normalize_cache_profile("auto"), "auto");
        assert_eq!(normalize_cache_profile("huge"), "auto");
    }

    #[test]
    fn auto_cache_profile_follows_installed_memory() {
        assert_eq!(auto_cache_profile(Some(4 * 1024 * MIB)), "minimal");
        assert_eq!(auto_cache_profile(Some(8 * 1024 * MIB)), "minimal");
        assert_eq!(auto_cache_profile(Some(12 * 1024 * MIB)), "balanced");
        assert_eq!(auto_cache_profile(Some(16 * 1024 * MIB)), "balanced");
        assert_eq!(auto_cache_profile(Some(32 * 1024 * MIB)), "generous");
        assert_eq!(auto_cache_profile(None), "balanced");
    }

    #[test]
    fn explicit_cache_profile_overrides_detected_memory() {
        assert_eq!(
            effective_cache_profile("minimal", Some(32 * 1024 * MIB)),
            "minimal"
        );
        assert_eq!(
            cache_budget("balanced", Some(4 * 1024 * MIB)),
            CacheBudget::BALANCED
        );
        assert_eq!(
            cache_budget("auto", Some(32 * 1024 * MIB)),
            CacheBudget::GENEROUS
        );
        assert_eq!(cache_budget("auto", None), CacheBudget::BALANCED);
    }

    #[test]
    fn persisted_settings_apply_render_path_and_cache() {
        let mut config = EngineConfig::default();
        let json = r#"{
            "video-screenshot.settings.v1": {
                "playback": { "renderPath": "opengl", "cacheProfile": "minimal" }
            }
        }"#;
        apply_persisted_settings(&mut config, json);
        assert_eq!(config.render_path, "opengl");
        assert_eq!(config.cache_profile, "minimal");
    }

    #[test]
    fn persisted_settings_ignore_broken_json_and_unknown_values() {
        let mut config = EngineConfig::default();
        apply_persisted_settings(&mut config, "{not json");
        assert_eq!(config.render_path, "auto");
        assert_eq!(config.cache_profile, "auto");

        let json = r#"{"video-screenshot.settings.v1":{"playback":{"renderPath":"metal","cacheProfile":"giant"}}}"#;
        apply_persisted_settings(&mut config, json);
        assert_eq!(config.render_path, "auto");
        assert_eq!(config.cache_profile, "auto");
    }

    #[test]
    fn persisted_settings_accept_a_utf8_bom() {
        let mut config = EngineConfig::default();
        let json = format!(
            "\u{feff}{}",
            r#"{"video-screenshot.settings.v1":{"playback":{"renderPath":"d3d11"}}}"#
        );
        apply_persisted_settings(&mut config, &json);
        assert_eq!(config.render_path, "d3d11");
    }

    #[test]
    fn thumbnail_concurrency_scales_down_on_low_end_machines() {
        assert_eq!(thumbnail_concurrency(2, Some(8 * 1024 * MIB)), 1);
        assert_eq!(thumbnail_concurrency(12, Some(4 * 1024 * MIB)), 1);
        assert_eq!(thumbnail_concurrency(12, Some(32 * 1024 * MIB)), 2);
        assert_eq!(thumbnail_concurrency(8, None), 2);
    }
}
