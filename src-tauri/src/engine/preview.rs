//! Preview render scale rules.
//!
//! The preview is rendered by libmpv into an offscreen framebuffer whose size
//! is a percentage of the video viewport, then blitted back up to the whole
//! viewport. Capture (`screenshot-to-file`) still reads the untouched decoded
//! frame from the source resolution.
//!
//! The percentage is chosen by the frontend: fixed modes send their value,
//! while `auto` sends the percentage its seek-latency monitor currently
//! selected (100, 80 or 60).

/// Snaps an arbitrary value to the nearest supported render percentage.
pub fn snap_percent(percent: u8) -> u8 {
    if percent >= 90 {
        100
    } else if percent >= 70 {
        80
    } else {
        60
    }
}

/// Resolves the configured mode and percentage into the render scale to use.
pub fn effective_percent(preview_scale: &str, auto_percent: Option<u8>) -> u8 {
    match preview_scale {
        "100" => 100,
        "80" => 80,
        "60" => 60,
        "auto" => snap_percent(auto_percent.unwrap_or(100)),
        _ => 100,
    }
}

/// Render target size for a viewport of `width × height` physical pixels.
pub fn render_size(width: u32, height: u32, percent: u8) -> (u32, u32) {
    let percent = percent.clamp(1, 100) as f64 / 100.0;
    let scale = |value: u32| ((value.max(1) as f64) * percent).round().max(1.0) as u32;
    (scale(width), scale(height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explicit_modes_ignore_the_auto_percentage() {
        assert_eq!(effective_percent("100", Some(60)), 100);
        assert_eq!(effective_percent("80", Some(100)), 80);
        assert_eq!(effective_percent("60", None), 60);
        assert_eq!(effective_percent("native", None), 100);
    }

    #[test]
    fn auto_defaults_to_one_hundred_and_snaps() {
        assert_eq!(effective_percent("auto", None), 100);
        assert_eq!(effective_percent("auto", Some(100)), 100);
        assert_eq!(effective_percent("auto", Some(80)), 80);
        assert_eq!(effective_percent("auto", Some(60)), 60);
        assert_eq!(snap_percent(0), 60);
        assert_eq!(snap_percent(89), 80);
        assert_eq!(snap_percent(90), 100);
    }

    #[test]
    fn render_size_is_relative_to_the_viewport() {
        assert_eq!(render_size(1920, 1080, 100), (1920, 1080));
        assert_eq!(render_size(1920, 1080, 80), (1536, 864));
        assert_eq!(render_size(1920, 1080, 60), (1152, 648));
        assert_eq!(render_size(3, 3, 60), (2, 2));
        assert_eq!(render_size(0, 0, 60), (1, 1));
    }
}
