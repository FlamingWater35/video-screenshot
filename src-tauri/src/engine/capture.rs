//! Exact frame extraction.
//!
//! `screenshot-to-file` with the `video`/`subtitles` mode reads the decoded
//! frame at the source resolution: viewport scaling never touches the
//! capture because the preview is rendered at viewport size only.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::thread::sleep;
use std::time::{Duration, Instant};

use capture_naming::{
    ensure_directory, ensure_extension, format_timestamp, render_template, sanitize_file_name,
    unique_destination, TemplateContext,
};
use libmpv2::events::Event;
use libmpv2::Mpv;
use uuid::Uuid;

use crate::engine::MpvEngine;
use crate::error::AppError;
use crate::ipc::{CaptureOptions, CaptureResult, OutputFormat};

pub fn capture(engine: &MpvEngine, options: &CaptureOptions) -> Result<CaptureResult, AppError> {
    let started = Instant::now();

    if !engine.property_bool("pause").unwrap_or(false) {
        engine.set_pause(true)?;
        sleep(Duration::from_millis(80));
    }

    let time_pos = engine.time_pos().unwrap_or(0.0).max(0.0);
    let frame = engine
        .property_i64("estimated-frame-number")
        .filter(|frame| *frame >= 0)
        .unwrap_or(0);
    let (video_width, video_height) = engine.video_size().unwrap_or((0, 0));

    let directory = PathBuf::from(&options.directory);
    ensure_directory(&directory)?;

    let extension = options.format.extension();
    let video_name = video_name(engine);
    let timestamp = format_timestamp(time_pos);
    let subs_flag = if options.include_subtitles {
        "subs"
    } else {
        "raw"
    };
    let context = TemplateContext {
        video_name: &video_name,
        timestamp: &timestamp,
        frame,
        subs_flag,
        ext: extension,
    };

    let rendered = sanitize_file_name(&render_template(&options.template, &context), "frame");
    let file_name = ensure_extension(&rendered, extension);
    let destination = unique_destination(&directory, &file_name, options.overwrite);

    // mpv writes synchronously (`screenshot-sw=yes`) but still needs to be
    // told the desired encoder settings first.
    sync_screenshot_options(engine, options)?;

    // Keep the real extension on the temporary file: screenshot-to-file
    // chooses its encoder from the filename, not from the destination path.
    let temp = directory.join(format!(".tmp_{}.{}", Uuid::new_v4(), extension));

    let result = run_capture(
        engine,
        options,
        &temp,
        &destination,
        video_width,
        video_height,
        time_pos,
    );
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map(|mut capture| {
        capture.elapsed_ms = started.elapsed().as_millis() as u64;
        capture
    })
}

#[allow(clippy::too_many_arguments)]
fn run_capture(
    engine: &MpvEngine,
    options: &CaptureOptions,
    temp: &Path,
    destination: &Path,
    width: u32,
    height: u32,
    time_pos: f64,
) -> Result<CaptureResult, AppError> {
    engine.screenshot_to_file(&temp.display().to_string(), options.include_subtitles)?;

    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        if file_is_stable(temp)? {
            break;
        }
        if Instant::now() > deadline {
            return Err(AppError::Engine(
                "timed out waiting for the screenshot to be written".to_string(),
            ));
        }
        sleep(Duration::from_millis(50));
    }

    if !file_matches_format(temp, options.format)? {
        return Err(AppError::Engine(format!(
            "screenshot encoder did not produce {} data",
            options.format.extension()
        )));
    }

    if destination.exists() {
        fs::remove_file(destination)?;
    }
    fs::rename(temp, destination)?;

    Ok(CaptureResult {
        path: destination.display().to_string(),
        filename: destination
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_default(),
        width,
        height,
        mode: if options.include_subtitles {
            "subs"
        } else {
            "raw"
        }
        .to_string(),
        timestamp_ms: (time_pos * 1000.0).round() as u64,
        elapsed_ms: 0,
    })
}

fn file_is_stable(path: &Path) -> Result<bool, AppError> {
    let first = match fs::metadata(path) {
        Ok(metadata) => metadata.len(),
        Err(_) => return Ok(false),
    };
    if first == 0 {
        return Ok(false);
    }
    sleep(Duration::from_millis(40));
    let second = fs::metadata(path)?.len();
    Ok(second == first)
}

fn sync_screenshot_options(engine: &MpvEngine, options: &CaptureOptions) -> Result<(), AppError> {
    engine.set_string("screenshot-format", options.format.mpv_format())?;
    match options.format {
        OutputFormat::Png => engine.set_number(
            "screenshot-png-compression",
            options.png_compression.clamp(0, 9),
        )?,
        OutputFormat::Jpg => engine.set_number(
            "screenshot-jpeg-quality",
            options.jpeg_quality.clamp(0, 100),
        )?,
        OutputFormat::Webp => engine.set_number(
            "screenshot-webp-quality",
            options.webp_quality.clamp(0, 100),
        )?,
    }
    let _ = engine.set_flag("screenshot-tag-colorspace", options.tag_colorspace);
    let _ = engine.set_flag("screenshot-high-bit-depth", options.high_bit_depth);
    Ok(())
}

fn file_matches_format(path: &Path, format: OutputFormat) -> Result<bool, AppError> {
    let mut header = [0u8; 12];
    let read = fs::File::open(path)?.read(&mut header)?;
    Ok(match format {
        OutputFormat::Png => read >= 8 && header[..8] == *b"\x89PNG\r\n\x1a\n",
        OutputFormat::Jpg => read >= 3 && header[..3] == *b"\xff\xd8\xff",
        OutputFormat::Webp => read >= 12 && header[..4] == *b"RIFF" && header[8..12] == *b"WEBP",
    })
}

/// Whether the linked libmpv/FFmpeg can encode WebP screenshots.
///
/// mpv exposes `screenshot-format=webp` even when its FFmpeg build lacks the
/// `libwebp` encoder, so option presence is not enough. Probe once with a tiny
/// headless still image and verify the produced file's magic bytes.
pub fn webp_supported() -> bool {
    static WEBP_SUPPORTED: OnceLock<bool> = OnceLock::new();
    *WEBP_SUPPORTED.get_or_init(probe_webp_support)
}

fn probe_webp_support() -> bool {
    let directory = std::env::temp_dir();
    let token = Uuid::new_v4();
    let input = directory.join(format!(".video-screenshot-webp-probe-{token}.ppm"));
    let output = directory.join(format!(".video-screenshot-webp-probe-{token}.webp"));

    let supported = (|| -> Result<bool, AppError> {
        let mut ppm = b"P6\n2 2\n255\n".to_vec();
        ppm.extend_from_slice(&[255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
        fs::write(&input, ppm)?;

        let input_text = input
            .to_str()
            .ok_or_else(|| AppError::invalid("WebP probe input path is not valid UTF-8"))?;
        let output_text = output
            .to_str()
            .ok_or_else(|| AppError::invalid("WebP probe output path is not valid UTF-8"))?;

        let mpv = Mpv::with_initializer(|init| {
            for (name, value) in webp_probe_options() {
                match init.set_option(name, value) {
                    Ok(()) => {}
                    Err(libmpv2::Error::Raw(libmpv2::mpv_error::OptionNotFound)) => {}
                    Err(error) => return Err(error),
                }
            }
            Ok(())
        })
        .map_err(|error| AppError::Engine(format!("WebP probe engine failed to start: {error}")))?;

        mpv.command("loadfile", &[input_text, "replace"])?;
        if !wait_for_probe_event(
            &mpv,
            |event| matches!(event, Event::FileLoaded),
            Duration::from_secs(2),
        ) {
            return Ok(false);
        }
        drain_probe_events(&mpv, Duration::from_millis(80));
        mpv.command("seek", &["0", "absolute+exact"])?;
        if !wait_for_probe_event(
            &mpv,
            |event| matches!(event, Event::PlaybackRestart),
            Duration::from_secs(2),
        ) {
            return Ok(false);
        }
        sleep(Duration::from_millis(80));
        mpv.command("screenshot-to-file", &[output_text, "video"])?;

        let deadline = Instant::now() + Duration::from_millis(1_500);
        let mut last_len = 0u64;
        while Instant::now() < deadline {
            if let Ok(metadata) = fs::metadata(&output) {
                let len = metadata.len();
                if len > 12
                    && len == last_len
                    && file_matches_format(&output, OutputFormat::Webp).unwrap_or(false)
                {
                    return Ok(true);
                }
                last_len = len;
            }
            sleep(Duration::from_millis(30));
        }
        Ok(false)
    })()
    .unwrap_or(false);

    let _ = fs::remove_file(&input);
    let _ = fs::remove_file(&output);
    supported
}

fn webp_probe_options() -> Vec<(&'static str, String)> {
    vec![
        ("vo", "null".to_string()),
        ("ao", "null".to_string()),
        ("audio", "no".to_string()),
        ("sub", "no".to_string()),
        ("pause", "yes".to_string()),
        ("hr-seek", "yes".to_string()),
        ("screenshot-sw", "yes".to_string()),
        ("screenshot-format", "webp".to_string()),
        ("screenshot-webp-quality", "80".to_string()),
        ("osd-level", "0".to_string()),
        ("osc", "no".to_string()),
        ("load-scripts", "no".to_string()),
        ("input-default-bindings", "no".to_string()),
        ("input-vo-keyboard", "no".to_string()),
        ("force-window", "no".to_string()),
        ("keep-open", "yes".to_string()),
        ("terminal", "no".to_string()),
        ("image-display-duration", "inf".to_string()),
    ]
}

fn wait_for_probe_event(mpv: &Mpv, ready: impl Fn(&Event) -> bool, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match mpv.wait_event(0.05) {
            Some(Ok(Event::EndFile(_))) => return false,
            Some(Ok(event)) if ready(&event) => return true,
            Some(Ok(_)) | Some(Err(_)) | None => {}
        }
    }
    false
}

fn drain_probe_events(mpv: &Mpv, duration: Duration) {
    let deadline = Instant::now() + duration;
    while Instant::now() < deadline {
        if mpv.wait_event(0.02).is_none() {
            sleep(Duration::from_millis(10));
        }
    }
}

fn video_name(engine: &MpvEngine) -> String {
    if let Some(filename) = engine.property_string("filename") {
        if let Some(stem) = Path::new(&filename).file_stem() {
            return stem.to_string_lossy().to_string();
        }
    }
    "video".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_image_magic_bytes_by_requested_format() {
        let directory =
            std::env::temp_dir().join(format!("video-screenshot-format-{}", Uuid::new_v4()));
        fs::create_dir_all(&directory).unwrap();
        let samples: [(OutputFormat, &[u8]); 3] = [
            (OutputFormat::Png, b"\x89PNG\r\n\x1a\nrest-of-data"),
            (OutputFormat::Jpg, b"\xff\xd8\xff\xe0rest-of-data"),
            (OutputFormat::Webp, b"RIFF\x24\x00\x00\x00WEBPVP8 rest"),
        ];

        for (format, bytes) in samples {
            let path = directory.join(format!("sample.{}", format.extension()));
            fs::write(&path, bytes).unwrap();
            assert!(file_matches_format(&path, format).unwrap());
            for (other, _) in samples {
                if other != format {
                    assert!(!file_matches_format(&path, other).unwrap());
                }
            }
        }

        fs::remove_dir_all(&directory).unwrap();
    }
}
