//! In-app updater.
//!
//! Installed Windows builds and Linux AppImages update themselves: the app
//! downloads the matching release asset, verifies it against the release's
//! `SHA256SUMS.txt`, and hands off to the installer (Windows) or replaces the
//! AppImage and relaunches it (Linux). Portable build and `.deb` / portable
//! tarball installs cannot replace themselves; they still check releases
//! through the same API and the frontend offers a link to the release page.
//!
//! Network and disk work happens on blocking worker threads (`spawn_blocking`
//! in the command layer). No console window is opened for the installer or the
//! relaunched app.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use crate::error::AppError;

const REPO_SLUG: &str = "FlamingWater35/video-screenshot";
const LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/FlamingWater35/video-screenshot/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/FlamingWater35/video-screenshot/releases/latest";
const CHECKSUM_ASSET: &str = "SHA256SUMS.txt";
const UPDATE_TEMP_DIR: &str = "video-screenshot-update";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheck {
    pub current_version: String,
    /// Normalized version of the latest published release (without a leading `v`).
    pub latest_version: String,
    pub available: bool,
    /// True when this build can install the update itself. False for portable
    /// builds, the `.deb` / portable tarball, and when a release lacks a
    /// matching asset or checksum file.
    pub self_update: bool,
    pub release_url: String,
    pub release_name: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownload {
    pub version: String,
    pub asset_name: String,
    pub size: u64,
}

#[derive(Clone)]
struct PendingUpdate {
    version: String,
    asset_name: String,
    asset_url: String,
    asset_size: Option<u64>,
    checksums_url: String,
}

#[derive(Clone)]
struct DownloadedUpdate {
    version: String,
    asset_name: String,
    path: PathBuf,
    sha256: String,
}

#[derive(Default)]
struct UpdaterInner {
    check: Option<UpdateCheck>,
    pending: Option<PendingUpdate>,
    download: Option<DownloadedUpdate>,
    downloading: bool,
}

/// Managed Tauri state shared by the updater commands.
#[derive(Default)]
pub struct UpdaterState {
    inner: Mutex<UpdaterInner>,
}

impl UpdaterState {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> Result<std::sync::MutexGuard<'_, UpdaterInner>, AppError> {
        self.inner
            .lock()
            .map_err(|_| AppError::Internal("updater state lock was poisoned".to_string()))
    }
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize, Clone)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

/// Removes leftover downloads from a previous run. A silent installer may
/// still hold its file briefly, so cleanup is best-effort.
pub fn cleanup_temp() {
    let _ = fs::remove_dir_all(std::env::temp_dir().join(UPDATE_TEMP_DIR));
}

/// Checks the latest GitHub release and stores the result for `download`.
pub fn check(app: &AppHandle, state: &UpdaterState) -> Result<UpdateCheck, AppError> {
    let current_text = app.package_info().version.to_string();
    let current = Version::parse(&current_text)
        .map_err(|error| AppError::Internal(format!("invalid app version: {error}")))?;
    let release = fetch_latest_release(&current_text)?;
    let (check, pending) = evaluate_release(&current, &release, self_update_supported())?;

    let mut inner = state.lock()?;
    if inner.downloading {
        return Err(AppError::invalid(
            "cannot check for updates while a download is in progress",
        ));
    }
    inner.check = Some(check.clone());
    inner.pending = pending;
    inner.download = None;
    Ok(check)
}

/// Downloads and verifies the update selected by the latest `check`.
pub fn download(
    app: &AppHandle,
    channel: &Channel<UpdateProgress>,
) -> Result<UpdateDownload, AppError> {
    let state = app.state::<UpdaterState>();
    let pending = {
        let mut inner = state.lock()?;
        if inner.downloading {
            return Err(AppError::invalid(
                "an update download is already in progress",
            ));
        }
        let pending = inner.pending.clone().ok_or_else(|| {
            AppError::invalid("no self-updating release is available; check for updates first")
        })?;
        inner.downloading = true;
        pending
    };

    let result = download_inner(app, &pending, channel);
    let mut inner = state.lock()?;
    inner.downloading = false;
    match result {
        Ok(downloaded) => {
            let response = UpdateDownload {
                version: downloaded.version.clone(),
                asset_name: downloaded.asset_name.clone(),
                size: fs::metadata(&downloaded.path)
                    .map(|meta| meta.len())
                    .unwrap_or_default(),
            };
            inner.download = Some(downloaded);
            Ok(response)
        }
        Err(error) => Err(error),
    }
}

/// Re-verifies the downloaded file and launches the installer / replacement.
/// The command layer exits the app after this returns successfully.
pub fn apply(app: &AppHandle) -> Result<(), AppError> {
    if !self_update_supported() {
        return Err(AppError::invalid(
            "this build does not support self-update; download the release manually",
        ));
    }

    let state = app.state::<UpdaterState>();
    let downloaded = {
        let inner = state.lock()?;
        inner
            .download
            .clone()
            .ok_or_else(|| AppError::invalid("no update has been downloaded yet"))?
    };

    if !downloaded.path.is_file() {
        return Err(AppError::Internal(
            "the downloaded update file is missing; download it again".to_string(),
        ));
    }

    let actual = sha256_file(&downloaded.path)?;
    if !actual.eq_ignore_ascii_case(&downloaded.sha256) {
        return Err(AppError::Internal(
            "the downloaded update failed integrity verification; download it again".to_string(),
        ));
    }

    install_and_restart(app, &downloaded)
}

fn evaluate_release(
    current: &Version,
    release: &GithubRelease,
    self_update_build: bool,
) -> Result<(UpdateCheck, Option<PendingUpdate>), AppError> {
    let latest = parse_version_tag(&release.tag_name)?;
    let latest_text = latest.to_string();
    let available = latest > *current;
    let release_url = release_url(release);
    let mut self_update = false;
    let mut asset_name = None;
    let mut asset_size = None;
    let mut pending = None;

    if available && self_update_build {
        if let Some(name) = asset_name_for_platform(&latest_text, platform_name()) {
            let asset = release.assets.iter().find(|asset| asset.name == name);
            let checksums = release
                .assets
                .iter()
                .find(|asset| asset.name == CHECKSUM_ASSET);
            if let (Some(asset), Some(checksums)) = (asset, checksums) {
                self_update = true;
                asset_name = Some(asset.name.clone());
                asset_size = Some(asset.size);
                pending = Some(PendingUpdate {
                    version: latest_text.clone(),
                    asset_name: asset.name.clone(),
                    asset_url: asset.browser_download_url.clone(),
                    asset_size: Some(asset.size),
                    checksums_url: checksums.browser_download_url.clone(),
                });
            }
        }
    }

    let check = UpdateCheck {
        current_version: current.to_string(),
        latest_version: latest_text,
        available,
        self_update,
        release_url,
        release_name: release.name.clone(),
        asset_name,
        asset_size,
    };
    Ok((check, pending))
}

fn parse_version_tag(tag: &str) -> Result<Version, AppError> {
    let trimmed = tag.trim();
    let trimmed = trimmed.strip_prefix('v').unwrap_or(trimmed);
    Version::parse(trimmed).map_err(|error| {
        AppError::Internal(format!(
            "the latest release has an invalid version tag: {error}"
        ))
    })
}

fn release_url(release: &GithubRelease) -> String {
    if release.html_url.starts_with("https://") {
        release.html_url.clone()
    } else {
        RELEASE_PAGE.to_string()
    }
}

fn asset_name_for_platform(version: &str, platform: &str) -> Option<String> {
    match platform {
        "windows" => Some(format!("VideoScreenshot_{version}_x64_setup.exe")),
        "linux" => Some(format!("VideoScreenshot_{version}_x64_linux.AppImage")),
        _ => None,
    }
}

fn platform_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        "unknown"
    }
}

/// Whether the running binary is an install that can replace itself.
///
/// * Windows: the NSIS installer writes `uninstall.exe` next to the app. A
///   portable folder has no uninstaller.
/// * Linux: the AppImage runtime exports `APPIMAGE` pointing at the `.AppImage`
///   file. `.deb` and extracted tarball installs do not set it.
#[cfg(target_os = "windows")]
fn self_update_supported() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("uninstall.exe").is_file()))
        .unwrap_or(false)
}

#[cfg(target_os = "linux")]
fn self_update_supported() -> bool {
    std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .map(|path| path.is_file())
        .unwrap_or(false)
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn self_update_supported() -> bool {
    false
}

fn http_client(current_version: &str) -> Result<reqwest::blocking::Client, AppError> {
    reqwest::blocking::Client::builder()
        .user_agent(format!(
            "VideoScreenshot/{current_version} (+https://github.com/{REPO_SLUG})"
        ))
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| AppError::Internal(format!("could not prepare update request: {error}")))
}

fn fetch_latest_release(current_version: &str) -> Result<GithubRelease, AppError> {
    let client = http_client(current_version)?;
    let response = client
        .get(LATEST_RELEASE_API)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .map_err(|error| {
            AppError::Internal(format!(
                "could not check for updates; check your connection: {error}"
            ))
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "could not check for updates: GitHub returned HTTP {status}"
        )));
    }
    response
        .json::<GithubRelease>()
        .map_err(|error| AppError::Internal(format!("could not read the latest release: {error}")))
}

fn download_inner(
    app: &AppHandle,
    pending: &PendingUpdate,
    channel: &Channel<UpdateProgress>,
) -> Result<DownloadedUpdate, AppError> {
    let current_version = app.package_info().version.to_string();
    let client = http_client(&current_version)?;
    let expected_hash = fetch_expected_hash(&client, pending)?;
    let dir = std::env::temp_dir()
        .join(UPDATE_TEMP_DIR)
        .join(&pending.version);
    fs::create_dir_all(&dir)?;

    let final_path = dir.join(&pending.asset_name);
    let part_path = dir.join(format!("{}.part", pending.asset_name));
    let _ = fs::remove_file(&part_path);

    let response = client
        .get(&pending.asset_url)
        // Asset transfers can be large; override the short check timeout.
        .timeout(Duration::from_secs(30 * 60))
        .header("Accept", "application/octet-stream")
        .send()
        .map_err(|error| AppError::Internal(format!("could not download the update: {error}")))?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "could not download the update: GitHub returned HTTP {status}"
        )));
    }

    let total = response.content_length().or(pending.asset_size);
    let mut file = File::create(&part_path)?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_report = Instant::now();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut reader = response;

    let result = (|| -> Result<(), AppError> {
        loop {
            let read = reader.read(&mut buffer).map_err(|error| {
                AppError::Internal(format!("could not download the update: {error}"))
            })?;
            if read == 0 {
                break;
            }
            file.write_all(&buffer[..read])?;
            hasher.update(&buffer[..read]);
            downloaded += read as u64;
            if last_report.elapsed() >= Duration::from_millis(100)
                || total.is_some_and(|size| downloaded >= size)
            {
                send_progress(channel, downloaded, total);
                last_report = Instant::now();
            }
        }
        file.sync_all()?;
        Ok(())
    })();

    drop(file);
    if let Err(error) = result {
        let _ = fs::remove_file(&part_path);
        return Err(error);
    }

    if let Some(expected_size) = pending.asset_size {
        if expected_size > 0 && downloaded != expected_size {
            let _ = fs::remove_file(&part_path);
            return Err(AppError::Internal(format!(
                "the update download was incomplete ({downloaded} of {expected_size} bytes)"
            )));
        }
    }

    let actual_hash = hex(&hasher.finalize());
    if !actual_hash.eq_ignore_ascii_case(&expected_hash) {
        let _ = fs::remove_file(&part_path);
        return Err(AppError::Internal(
            "the update failed checksum verification and was discarded".to_string(),
        ));
    }

    if !asset_signature_matches(&part_path)? {
        let _ = fs::remove_file(&part_path);
        return Err(AppError::Internal(
            "the downloaded file is not a valid update for this platform".to_string(),
        ));
    }

    if final_path.exists() {
        fs::remove_file(&final_path)?;
    }
    fs::rename(&part_path, &final_path)?;
    send_progress(channel, downloaded, total);

    Ok(DownloadedUpdate {
        version: pending.version.clone(),
        asset_name: pending.asset_name.clone(),
        path: final_path,
        sha256: actual_hash,
    })
}

fn send_progress(channel: &Channel<UpdateProgress>, downloaded: u64, total: Option<u64>) {
    let percent = total
        .filter(|size| *size > 0)
        .map(|size| (downloaded.min(size) as f64 / size as f64 * 100.0).clamp(0.0, 100.0));
    let _ = channel.send(UpdateProgress {
        downloaded,
        total,
        percent,
    });
}

fn fetch_expected_hash(
    client: &reqwest::blocking::Client,
    pending: &PendingUpdate,
) -> Result<String, AppError> {
    let response = client.get(&pending.checksums_url).send().map_err(|error| {
        AppError::Internal(format!("could not download the release checksums: {error}"))
    })?;
    let status = response.status();
    if !status.is_success() {
        return Err(AppError::Internal(format!(
            "could not download the release checksums: GitHub returned HTTP {status}"
        )));
    }
    let text = response.text().map_err(|error| {
        AppError::Internal(format!("could not read the release checksums: {error}"))
    })?;
    parse_sha256sums(&text)
        .remove(&pending.asset_name)
        .ok_or_else(|| {
            AppError::Internal(format!(
                "the release checksums do not include {}; open the release page to download it manually",
                pending.asset_name
            ))
        })
}

fn parse_sha256sums(text: &str) -> std::collections::HashMap<String, String> {
    let mut hashes = std::collections::HashMap::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(hash) = parts.next() else { continue };
        let Some(name) = parts.next() else { continue };
        if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let name = name.trim_start_matches('*');
        hashes.insert(name.to_string(), hash.to_ascii_lowercase());
    }
    hashes
}

fn hex(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(output, "{byte:02x}");
    }
    output
}

fn sha256_file(path: &Path) -> Result<String, AppError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex(&hasher.finalize()))
}

#[cfg(target_os = "windows")]
fn asset_signature_matches(path: &Path) -> Result<bool, AppError> {
    let mut file = File::open(path)?;
    let mut magic = [0u8; 2];
    file.read_exact(&mut magic)?;
    Ok(&magic == b"MZ")
}

#[cfg(target_os = "linux")]
fn asset_signature_matches(path: &Path) -> Result<bool, AppError> {
    let mut file = File::open(path)?;
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic)?;
    Ok(&magic == b"\x7fELF")
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn asset_signature_matches(_path: &Path) -> Result<bool, AppError> {
    Ok(false)
}

#[cfg(target_os = "windows")]
fn install_and_restart(_app: &AppHandle, downloaded: &DownloadedUpdate) -> Result<(), AppError> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    // The Tauri NSIS installer supports `/S` (silent), `/UPDATE` (skip the
    // uninstall choice) and `/R` (relaunch the installed app after success).
    // The app exits right after spawning it, so the installer's Restart Manager
    // does not have to kill a live instance.
    Command::new(&downloaded.path)
        .args(["/S", "/UPDATE", "/R"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|error| {
            AppError::Internal(format!("could not start the update installer: {error}"))
        })?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn install_and_restart(_app: &AppHandle, downloaded: &DownloadedUpdate) -> Result<(), AppError> {
    use std::os::unix::fs::PermissionsExt;
    use std::process::{Command, Stdio};

    let appimage = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .ok_or_else(|| AppError::invalid("APPIMAGE is not set"))?;
    if !appimage.is_file() {
        return Err(AppError::Internal(
            "the running AppImage path was not found".to_string(),
        ));
    }
    let directory = appimage
        .parent()
        .ok_or_else(|| AppError::Internal("the AppImage has no parent directory".to_string()))?;
    let token = uuid::Uuid::new_v4();
    let staged = directory.join(format!(".video-screenshot-update-{token}.AppImage"));
    let backup = directory.join(format!(".video-screenshot-backup-{token}.AppImage"));
    let mode = fs::metadata(&appimage)?.permissions().mode();

    let result = (|| -> Result<(), AppError> {
        fs::copy(&downloaded.path, &staged)?;
        fs::set_permissions(&staged, fs::Permissions::from_mode(mode | 0o755))?;
        {
            let file = File::open(&staged)?;
            file.sync_all()?;
        }
        fs::rename(&appimage, &backup).map_err(|error| {
            let _ = fs::remove_file(&staged);
            AppError::Internal(format!(
                "could not replace the AppImage (is its folder writable?): {error}"
            ))
        })?;
        if let Err(error) = fs::rename(&staged, &appimage) {
            let _ = fs::rename(&backup, &appimage);
            let _ = fs::remove_file(&staged);
            return Err(AppError::Internal(format!(
                "could not install the new AppImage: {error}"
            )));
        }
        if let Err(error) = Command::new(&appimage)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            let _ = fs::rename(&backup, &appimage);
            return Err(AppError::Internal(format!(
                "the new AppImage could not be launched: {error}"
            )));
        }
        let _ = fs::remove_file(&backup);
        Ok(())
    })();

    result
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
fn install_and_restart(_app: &AppHandle, _downloaded: &DownloadedUpdate) -> Result<(), AppError> {
    Err(AppError::invalid(
        "this platform does not support self-update",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, assets: &[(&str, u64)]) -> GithubRelease {
        GithubRelease {
            tag_name: tag.to_string(),
            name: Some(format!("Video Screenshot {tag}")),
            html_url: format!("https://github.com/{REPO_SLUG}/releases/tag/{tag}"),
            assets: assets
                .iter()
                .map(|(name, size)| GithubAsset {
                    name: (*name).to_string(),
                    browser_download_url: format!("https://example.invalid/{name}"),
                    size: *size,
                })
                .collect(),
        }
    }

    #[test]
    fn recognizes_available_and_current_releases() {
        let current = Version::parse("1.1.5").unwrap();
        let (check, pending) = evaluate_release(
            &current,
            &release(
                "v1.2.0",
                &[
                    ("VideoScreenshot_1.2.0_x64_setup.exe", 42),
                    ("VideoScreenshot_1.2.0_x64_linux.AppImage", 43),
                    (CHECKSUM_ASSET, 2),
                ],
            ),
            true,
        )
        .unwrap();
        assert!(check.available);
        assert_eq!(check.latest_version, "1.2.0");
        assert!(check.self_update);
        assert!(pending.is_some());
        if cfg!(target_os = "windows") {
            assert_eq!(
                check.asset_name.as_deref(),
                Some("VideoScreenshot_1.2.0_x64_setup.exe")
            );
        } else if cfg!(target_os = "linux") {
            assert_eq!(
                check.asset_name.as_deref(),
                Some("VideoScreenshot_1.2.0_x64_linux.AppImage")
            );
        }

        let (same, pending) = evaluate_release(&current, &release("v1.1.5", &[]), true).unwrap();
        assert!(!same.available);
        assert!(!same.self_update);
        assert!(pending.is_none());
    }

    #[test]
    fn newer_version_without_checksum_falls_back_to_release_link() {
        let current = Version::parse("1.1.5").unwrap();
        let (check, pending) = evaluate_release(
            &current,
            &release("v2.0.0", &[("VideoScreenshot_2.0.0_x64_setup.exe", 42)]),
            true,
        )
        .unwrap();
        assert!(check.available);
        assert!(!check.self_update);
        assert!(pending.is_none());
        assert_eq!(
            check.release_url,
            "https://github.com/FlamingWater35/video-screenshot/releases/tag/v2.0.0"
        );
    }

    #[test]
    fn selects_platform_asset_names() {
        assert_eq!(
            asset_name_for_platform("2.1.0", "windows").as_deref(),
            Some("VideoScreenshot_2.1.0_x64_setup.exe")
        );
        assert_eq!(
            asset_name_for_platform("2.1.0", "linux").as_deref(),
            Some("VideoScreenshot_2.1.0_x64_linux.AppImage")
        );
        assert_eq!(asset_name_for_platform("2.1.0", "macos"), None);
    }

    #[test]
    fn parses_checksum_files() {
        let hash = "a".repeat(64);
        let parsed = parse_sha256sums(&format!(
            "{hash}  VideoScreenshot_1.2.0_x64_setup.exe\n{} *other.zip\nnot-a-hash ignored\n",
            "b".repeat(64)
        ));
        assert_eq!(
            parsed
                .get("VideoScreenshot_1.2.0_x64_setup.exe")
                .map(String::as_str),
            Some(hash.as_str())
        );
        assert_eq!(
            parsed.get("other.zip").map(String::as_str),
            Some("b".repeat(64).as_str())
        );
        assert_eq!(parsed.len(), 2);
    }

    #[test]
    fn parses_version_tags() {
        assert_eq!(parse_version_tag("v1.2.0").unwrap(), Version::new(1, 2, 0));
        assert_eq!(parse_version_tag("1.2.3").unwrap(), Version::new(1, 2, 3));
        assert!(parse_version_tag("latest").is_err());
    }
}
