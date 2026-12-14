//! Pure, testable naming rules for captured frames.
//!
//! This crate deliberately has no I/O-side dependencies beyond `std::fs` for
//! collision probing, so its unit tests run without libmpv or a GPU.

use std::fs;
use std::path::{Path, PathBuf};

/// Values available to a filename template.
#[derive(Debug, Clone)]
pub struct TemplateContext<'a> {
    pub video_name: &'a str,
    pub timestamp: &'a str,
    pub frame: i64,
    pub subs_flag: &'a str,
    pub ext: &'a str,
}

/// Replaces the supported tokens. Unknown `{tokens}` are left untouched so the
/// user can see them in the resulting filename instead of silently losing text.
pub fn render_template(template: &str, context: &TemplateContext<'_>) -> String {
    template
        .replace("{video_name}", context.video_name)
        .replace("{timestamp}", context.timestamp)
        .replace("{frame}", &context.frame.to_string())
        .replace("{subs_flag}", context.subs_flag)
        .replace("{ext}", context.ext)
}

/// Formats a playback timestamp as `HH-MM-SS.mmm` (filesystem friendly, no
/// colons). Negative or non-finite input clamps to zero.
pub fn format_timestamp(seconds: f64) -> String {
    let total_ms = if seconds.is_finite() && seconds > 0.0 {
        (seconds * 1000.0).round() as u64
    } else {
        0
    };
    let ms = total_ms % 1000;
    let total_seconds = total_ms / 1000;
    let secs = total_seconds % 60;
    let minutes = (total_seconds / 60) % 60;
    let hours = total_seconds / 3600;
    format!("{hours:02}-{minutes:02}-{secs:02}.{ms:03}")
}

/// Removes characters that are illegal in Windows filenames (and awkward on
/// Linux), collapses control characters, and trims trailing dots/spaces.
pub fn sanitize_file_name(name: &str, fallback: &str) -> String {
    let mut cleaned = String::with_capacity(name.len());
    let mut last_was_space = false;

    for ch in name.chars() {
        let replacement =
            matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || ch.is_control();
        let ch = if replacement { '_' } else { ch };

        if ch == ' ' {
            if last_was_space {
                continue;
            }
            last_was_space = true;
        } else {
            last_was_space = false;
        }
        cleaned.push(ch);
    }

    let cleaned = cleaned
        .trim()
        .trim_end_matches(['.', ' '])
        .trim_start_matches(['.', ' ']);
    let cleaned = if cleaned.is_empty() {
        fallback
    } else {
        cleaned
    };

    // Keep well below the 255-byte component limit on every target filesystem.
    let mut truncated: String = cleaned.chars().take(180).collect();
    truncated = truncated.trim_end_matches(['.', ' ']).to_string();
    if truncated.is_empty() {
        fallback.to_string()
    } else {
        truncated
    }
}

/// Ensures the filename ends in the requested extension (case-insensitive).
/// A user-supplied different media extension is preserved when it is a known
/// image extension; otherwise the requested one is appended.
pub fn ensure_extension(file_name: &str, ext: &str) -> String {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let lower = file_name.to_ascii_lowercase();
    for known in ["png", "jpg", "jpeg", "webp", "avif"] {
        if lower.ends_with(&format!(".{known}")) {
            return file_name.to_string();
        }
    }
    format!("{}.{}", file_name.trim_end_matches('.'), ext)
}

/// Returns the destination path, adding `_1`, `_2`, … before the extension when
/// the name is taken and `overwrite` is false.
pub fn unique_destination(dir: &Path, file_name: &str, overwrite: bool) -> PathBuf {
    let candidate = dir.join(file_name);
    if overwrite || !candidate.exists() {
        return candidate;
    }

    let path = Path::new(file_name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("frame");
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("png");

    for index in 1..=9999u32 {
        let candidate = dir.join(format!("{stem}_{index}.{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }

    // Practically unreachable: fall back to a uuid-free timestamp suffix.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    dir.join(format!("{stem}_{stamp}.{extension}"))
}

/// Creates the output directory if necessary and returns it.
pub fn ensure_directory(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn context<'a>(frame: i64) -> TemplateContext<'a> {
        TemplateContext {
            video_name: "movie",
            timestamp: "01-02-03.456",
            frame,
            subs_flag: "raw",
            ext: "png",
        }
    }

    #[test]
    fn renders_all_supported_tokens() {
        let rendered = render_template(
            "{video_name}_{timestamp}_{frame}_{subs_flag}.{ext}",
            &context(1234),
        );
        assert_eq!(rendered, "movie_01-02-03.456_1234_raw.png");
    }

    #[test]
    fn leaves_unknown_tokens_visible() {
        assert_eq!(
            render_template("{video_name}_{unknown}", &context(1)),
            "movie_{unknown}"
        );
    }

    #[test]
    fn formats_timestamps_without_colons() {
        assert_eq!(format_timestamp(3723.045), "01-02-03.045");
        assert_eq!(format_timestamp(0.0), "00-00-00.000");
        assert_eq!(format_timestamp(f64::NAN), "00-00-00.000");
    }

    #[test]
    fn sanitizes_windows_reserved_characters() {
        assert_eq!(
            sanitize_file_name("a<b>c:d\"e/f\\g|h?i*j", "fallback"),
            "a_b_c_d_e_f_g_h_i_j"
        );
    }

    #[test]
    fn trims_dots_and_spaces_and_falls_back() {
        assert_eq!(sanitize_file_name("  ...  ", "frame"), "frame");
        assert_eq!(sanitize_file_name("name. . ", "frame"), "name");
    }

    #[test]
    fn appends_extension_when_missing() {
        assert_eq!(ensure_extension("frame", "png"), "frame.png");
        assert_eq!(ensure_extension("frame.PNG", "png"), "frame.PNG");
        assert_eq!(ensure_extension("frame.jpg", "png"), "frame.jpg");
    }

    #[test]
    fn collision_probing_uses_incrementing_suffix() {
        // Keep test output inside the crate's target dir: OS temp directories
        // are not guaranteed to be writable in sandboxed CI/agent runs.
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("test-tmp")
            .join(format!(
                "capture-naming-{}",
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
        ensure_directory(&dir).unwrap();
        fs::write(dir.join("frame.png"), b"one").unwrap();

        let next = unique_destination(&dir, "frame.png", false);
        assert_eq!(next.file_name().unwrap(), "frame_1.png");

        fs::write(dir.join("frame_1.png"), b"two").unwrap();
        let third = unique_destination(&dir, "frame.png", false);
        assert_eq!(third.file_name().unwrap(), "frame_2.png");

        let overwrite = unique_destination(&dir, "frame.png", true);
        assert_eq!(overwrite.file_name().unwrap(), "frame.png");

        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn truncates_extremely_long_names() {
        let long = "a".repeat(400);
        let sanitized = sanitize_file_name(&long, "frame");
        assert_eq!(sanitized.chars().count(), 180);
    }
}
