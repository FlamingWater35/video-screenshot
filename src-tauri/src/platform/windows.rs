//! Windows surface embedding.
//!
//! A same-process child `HWND` is created under the Tauri window and handed
//! to libmpv via `wid`. Because the transparent WebView2 and the video child
//! share one window hierarchy, z-ordering is compositor-level: the WebView is
//! on top and simply keeps its video region transparent. Resize is forwarded
//! from Rust window events, never polled through JS.

use std::ffi::{c_void, OsString};
use std::os::windows::ffi::OsStrExt;

use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::engine::MpvEngine;
use crate::error::AppError;

type Hwnd = isize;

const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_CLIPSIBLINGS: u32 = 0x0400_0000;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_NOZORDER: u32 = 0x0004;
const HWND_BOTTOM: Hwnd = 1;
const SW_SHOWNOACTIVATE: i32 = 4;

#[repr(C)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[link(name = "user32")]
extern "system" {
    fn GetClientRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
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
    fn SetParent(child: Hwnd, parent: Hwnd) -> Hwnd;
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
}

pub fn attach(app: &AppHandle, engine: &MpvEngine) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;

    let parent = parent_hwnd(&window)?;
    let child = create_child(parent)?;

    engine.attach_handle(child as i64)?;
    sync_size(&window, child);
    unsafe {
        ShowWindow(child, SW_SHOWNOACTIVATE);
    }

    let resize_window = window.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            sync_size(&resize_window, child);
        }
    });

    tracing::info!("libmpv surface attached to child hwnd {child}");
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

fn create_child(parent: Hwnd) -> Result<Hwnd, AppError> {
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

    let child = unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0,
            0,
            width,
            height,
            parent,
            0,
            0,
            std::ptr::null_mut(),
        )
    };
    if child == 0 {
        return Err(AppError::Internal(
            "CreateWindowExW failed for the video surface".to_string(),
        ));
    }

    unsafe {
        SetParent(child, parent);
        SetWindowPos(
            child,
            HWND_BOTTOM,
            0,
            0,
            width,
            height,
            SWP_NOACTIVATE | SWP_NOZORDER,
        );
    }

    Ok(child)
}

fn sync_size(window: &WebviewWindow, child: Hwnd) {
    let Ok(size) = window.inner_size() else {
        return;
    };
    let width = (size.width as i32).max(1);
    let height = (size.height as i32).max(1);
    unsafe {
        SetWindowPos(child, HWND_BOTTOM, 0, 0, width, height, SWP_NOACTIVATE);
    }
}

fn wide(value: &str) -> Vec<u16> {
    let wide: OsString = OsString::from(value);
    wide.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}
