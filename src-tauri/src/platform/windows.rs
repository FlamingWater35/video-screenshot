//! Windows surface embedding.
//!
//! A transparent WebView2 window cannot host a native video child: DWM's
//! blur-behind composition drops GDI/DXGI child content, so the video area
//! shows the desktop instead of the video. The Windows backend therefore
//! renders libmpv into a borderless top-level window that sits directly
//! *behind* the Tauri window. The transparent WebView above it is the overlay
//! layer, so the transport bars and toasts float over the video while the
//! video itself is composited by DWM as a normal window.
//!
//! The surface is repositioned from Rust window events (never polled from JS)
//! and re-inserted behind the app window whenever the app is focused, so the
//! two windows always move together.

use std::ffi::{c_void, OsString};
use std::os::windows::ffi::OsStrExt;
use std::sync::Mutex;

use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

use crate::engine::MpvEngine;
use crate::error::AppError;

type Hwnd = isize;

#[derive(Clone, Copy)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// CSS-pixel rectangle of the webview's video viewport.
static BOUNDS: Mutex<Option<Bounds>> = Mutex::new(None);
static SURFACE: Mutex<Option<Hwnd>> = Mutex::new(None);

const WS_POPUP: u32 = 0x8000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
/// Paint the idle surface black instead of showing the desktop through it.
const SS_BLACKRECT: u32 = 0x0000_0004;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
const SWP_NOACTIVATE: u32 = 0x0010;
const SW_SHOWNOACTIVATE: i32 = 4;
const SW_HIDE: i32 = 0;

#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

#[link(name = "user32")]
extern "system" {
    fn GetClientRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
    fn ClientToScreen(hwnd: Hwnd, point: *mut Point) -> i32;
    fn CreateWindowExW(
        ex_style: u32,
        class_name: *const u16,
        window_name: *const u16,
        style: u32,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: Hwnd,
        menu: Hwnd,
        instance: Hwnd,
        param: *mut c_void,
    ) -> Hwnd;
    fn SetWindowPos(
        hwnd: Hwnd,
        insert_after: Hwnd,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
    fn ShowWindow(hwnd: Hwnd, cmd: i32) -> i32;
    fn DestroyWindow(hwnd: Hwnd) -> i32;
}

pub fn attach(app: &AppHandle, engine: &MpvEngine) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;

    let parent = parent_hwnd(&window)?;
    let surface = create_surface(parent)?;
    if let Ok(mut slot) = SURFACE.lock() {
        *slot = Some(surface);
    }

    engine.attach_handle(surface as i64)?;
    sync_surface(&window, parent, surface);
    unsafe {
        ShowWindow(surface, SW_SHOWNOACTIVATE);
    }

    let app_window = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
            sync_surface(&app_window, parent, surface);
        }
        WindowEvent::ScaleFactorChanged { .. } => {
            sync_surface(&app_window, parent, surface);
        }
        WindowEvent::Focused(true) => {
            // Focusing the app raises it; put the video straight back behind.
            sync_surface(&app_window, parent, surface);
        }
        WindowEvent::Destroyed => unsafe {
            DestroyWindow(surface);
            if let Ok(mut slot) = SURFACE.lock() {
                *slot = None;
            }
        },
        _ => {}
    });

    tracing::info!("libmpv surface attached to window {surface}");
    Ok(())
}

/// Moves the video window to the viewport reported by the frontend.
pub fn set_bounds(
    app: &AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), AppError> {
    if let Ok(mut slot) = BOUNDS.lock() {
        *slot = Some(Bounds {
            x,
            y,
            width,
            height,
        });
    }

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;
    let parent = parent_hwnd(&window)?;
    let surface = SURFACE.lock().ok().and_then(|slot| *slot);
    if let Some(surface) = surface {
        sync_surface(&window, parent, surface);
    }
    Ok(())
}

fn parent_hwnd(window: &WebviewWindow) -> Result<Hwnd, AppError> {
    let handle = window
        .window_handle()
        .map_err(|error| AppError::Internal(format!("window handle unavailable: {error}")))?;

    match handle.as_raw() {
        RawWindowHandle::Win32(win32) => Ok(win32.hwnd.get()),
        other => Err(AppError::Internal(format!(
            "unexpected native window handle: {other:?}"
        ))),
    }
}

fn create_surface(parent: Hwnd) -> Result<Hwnd, AppError> {
    let class = wide("STATIC");
    let title = wide("video-screenshot surface");
    let mut rect = Rect {
        left: 0,
        top: 0,
        right: 1,
        bottom: 1,
    };
    unsafe {
        GetClientRect(parent, &mut rect);
    }
    let width = (rect.right - rect.left).max(1);
    let height = (rect.bottom - rect.top).max(1);

    let surface = unsafe {
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP | WS_VISIBLE | SS_BLACKRECT,
            0,
            0,
            width,
            height,
            0,
            0,
            0,
            std::ptr::null_mut(),
        )
    };
    if surface == 0 {
        return Err(AppError::Internal(
            "CreateWindowExW failed for the video surface".to_string(),
        ));
    }

    unsafe {
        // Insert behind the app window and pin the size to its client area.
        SetWindowPos(surface, parent, 0, 0, width, height, SWP_NOACTIVATE);
    }

    Ok(surface)
}

/// Moves the video window under the app's client area, directly behind it.
fn sync_surface(window: &WebviewWindow, parent: Hwnd, surface: Hwnd) {
    let Ok(size) = window.inner_size() else {
        return;
    };
    if size.width == 0 || size.height == 0 {
        // Minimized: the surface must not float on its own.
        unsafe {
            ShowWindow(surface, SW_HIDE);
        }
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let (offset_x, offset_y, width, height) = match BOUNDS.lock().ok().and_then(|slot| *slot) {
        Some(bounds) => (
            (bounds.x * scale).round() as i32,
            (bounds.y * scale).round() as i32,
            (bounds.width * scale).round() as i32,
            (bounds.height * scale).round() as i32,
        ),
        None => (0, 0, size.width as i32, size.height as i32),
    };
    let width = width.max(1);
    let height = height.max(1);
    let mut origin = Point { x: 0, y: 0 };
    unsafe {
        ShowWindow(surface, SW_SHOWNOACTIVATE);
        ClientToScreen(parent, &mut origin);
        SetWindowPos(
            surface,
            parent,
            origin.x + offset_x,
            origin.y + offset_y,
            width,
            height,
            SWP_NOACTIVATE,
        );
    }
}

fn wide(value: &str) -> Vec<u16> {
    let wide: OsString = OsString::from(value);
    wide.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}
