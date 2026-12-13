//! Exact frame extraction.
//!
//! `screenshot-to-file` with the `video`/`subtitles` mode reads the decoded
//! frame at the source resolution: viewport scaling never touches the
//! capture because preview scaling is applied at render time only.

use std::fs;
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, Instant};

use capture_naming::{
    ensure_directory, ensure_extension, format_timestamp, render_template, sanitize_file_name,
    unique_destination, TemplateContext,
};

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
    sync_screenshot_options(engine, options);

    let temp = directory.join(format!(".tmp_{}_{}", uuid::Uuid::new_v4(), extension));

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

fn sync_screenshot_options(engine: &MpvEngine, options: &CaptureOptions) {
    match options.format {
        OutputFormat::Png => {
            let _ = engine.set_number(
                "screenshot-png-compression",
                options.png_compression.clamp(0, 9),
            );
        }
        OutputFormat::Jpg => {
            let _ = engine.set_number(
                "screenshot-jpeg-quality",
                options.jpeg_quality.clamp(0, 100),
            );
        }
    }
    let _ = engine.set_flag("screenshot-tag-colorspace", options.tag_colorspace);
    let _ = engine.set_flag("screenshot-high-bit-depth", options.high_bit_depth);
}

fn video_name(engine: &MpvEngine) -> String {
    if let Some(filename) = engine.property_string("filename") {
        if let Some(stem) = Path::new(&filename).file_stem() {
            return stem.to_string_lossy().to_string();
        }
    }
    "video".to_string()
}
