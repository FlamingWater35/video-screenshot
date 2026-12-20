//! Windows surface embedding.
//!
//! DWM's blur-behind composition drops native child content placed *below* a
//! transparent WebView2, so the video surface is a child of the Tauri window
//! and sits on top of WebView2, clipped to the video viewport. Everything
//! interactive lives outside that rectangle (or passes mouse hit-testing
//! through): the top bar, transport dock, docked settings column and toast
//! strip are part of the normal layout rather than overlays over the video.
//!
//! The default path is `vo=gpu` + `wid`: mpv renders through Direct3D 11 into
//! the surface window, so the decoder hand-off is zero-copy (`d3d11va`) and
//! seeking/playback use far less CPU and memory bandwidth than an OpenGL
//! readback. A WGL OpenGL render-context path remains selectable for
//! compatibility; `screenshot-to-file` always reads the full-resolution
//! decoded frame in both paths. Auto prefers D3D11 and falls back to WGL if
//! the D3D11 surface cannot be attached.
//!
//! The viewport is stored as margins from the parent's client edges, so native
//! window resizes track synchronously on the UI thread; the webview only
//! reports bounds when the layout itself changes (drawer, sidebar, toast).

use std::cell::RefCell;
use std::ffi::{c_char, c_void, CString, OsString};
use std::os::windows::ffi::OsStrExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Once};
use std::thread;
use std::time::Duration;

use libmpv2::render::{OpenGLInitParams, RenderContext, RenderParam, RenderParamApiType};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};

use crate::engine::MpvEngine;
use crate::error::AppError;
use crate::ipc::VideoOverlayRect;

type Hwnd = isize;
type Hdc = *mut c_void;
type Hglrc = *mut c_void;

#[derive(Clone, Copy)]
struct Insets {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

/// Physical-pixel margins from the parent client edges to the video viewport.
static INSETS: Mutex<Option<Insets>> = Mutex::new(None);
static SURFACE: Mutex<Option<Hwnd>> = Mutex::new(None);
/// Whether the frontend currently has a ready video to show.
static VISIBLE: AtomicBool = AtomicBool::new(false);
/// Original mpv output child window proc, used to receive video gestures.
static MPV_HOOK: Mutex<Option<(Hwnd, isize)>> = Mutex::new(None);
/// The main window used to forward native video mouse gestures to React.
static MAIN_WINDOW: Mutex<Option<WebviewWindow>> = Mutex::new(None);
static HIDE_CURSOR: AtomicBool = AtomicBool::new(false);
static LAST_POINTER_MOVE: Mutex<Option<std::time::Instant>> = Mutex::new(None);
/// Transient HTML overlays, in CSS pixels relative to the video stage.
static OVERLAY_RECTS: Mutex<Vec<VideoOverlayRect>> = Mutex::new(Vec::new());
/// Window scale factor used to translate overlay CSS pixels to physical pixels.
static SCALE_FACTOR: Mutex<f64> = Mutex::new(1.0);

#[derive(Default)]
struct ClickState {
    last_click: Option<(std::time::Instant, i32, i32)>,
    suppress_up: bool,
}

static CLICK_STATE: Mutex<ClickState> = Mutex::new(ClickState {
    last_click: None,
    suppress_up: false,
});

thread_local! {
    static RENDER_STATE: RefCell<Option<RenderState>> = const { RefCell::new(None) };
}

struct RenderState {
    hwnd: Hwnd,
    hdc: Hdc,
    glrc: Hglrc,
    context: RenderContext<'static>,
    pending: Arc<AtomicBool>,
}

const WS_CHILD: u32 = 0x4000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
const WS_CLIPSIBLINGS: u32 = 0x0400_0000;
const WS_CLIPCHILDREN: u32 = 0x0200_0000;
/// Paint the idle GDI fallback surface black instead of showing the desktop.
const SS_BLACKRECT: u32 = 0x0000_0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SW_SHOWNOACTIVATE: i32 = 4;
const SW_HIDE: i32 = 0;

const WM_DESTROY: u32 = 0x0002;
const WM_SIZE: u32 = 0x0005;
const WM_PAINT: u32 = 0x000f;
const WM_ERASEBKGND: u32 = 0x0014;
const WM_SETCURSOR: u32 = 0x0020;
const WM_MOUSEACTIVATE: u32 = 0x0021;
const WM_MOUSEMOVE: u32 = 0x0200;
const WM_LBUTTONDOWN: u32 = 0x0201;
const WM_LBUTTONUP: u32 = 0x0202;
const WM_LBUTTONDBLCLK: u32 = 0x0203;
const WM_NCHITTEST: u32 = 0x0084;
const WM_APP_RENDER: u32 = 0x8001;
const HTCLIENT: isize = 1;
const MA_NOACTIVATE: isize = 3;
const GWLP_WNDPROC: i32 = -4;
const RGN_DIFF: i32 = 4;
const RGN_COPY: i32 = 5;

const PFD_DOUBLEBUFFER: u32 = 0x0000_0001;
const PFD_DRAW_TO_WINDOW: u32 = 0x0000_0004;
const PFD_SUPPORT_OPENGL: u32 = 0x0000_0020;
const PFD_TYPE_RGBA: u8 = 0;
const PFD_MAIN_PLANE: u8 = 0;
const BLACK_BRUSH: i32 = 4;

#[repr(C)]
#[derive(Clone, Copy)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl Rect {
    const EMPTY: Self = Self {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
}

#[repr(C)]
struct PixelFormatDescriptor {
    n_size: u16,
    n_version: u16,
    dw_flags: u32,
    i_pixel_type: u8,
    c_color_bits: u8,
    c_red_bits: u8,
    c_red_shift: u8,
    c_green_bits: u8,
    c_green_shift: u8,
    c_blue_bits: u8,
    c_blue_shift: u8,
    c_alpha_bits: u8,
    c_alpha_shift: u8,
    c_accum_bits: u8,
    c_accum_red_bits: u8,
    c_accum_green_bits: u8,
    c_accum_blue_bits: u8,
    c_accum_alpha_bits: u8,
    c_depth_bits: u8,
    c_stencil_bits: u8,
    c_aux_buffers: u8,
    i_layer_type: u8,
    b_reserved: u8,
    dw_layer_mask: u32,
    dw_visible_mask: u32,
    dw_damage_mask: u32,
}

impl PixelFormatDescriptor {
    fn rgba() -> Self {
        Self {
            n_size: std::mem::size_of::<Self>() as u16,
            n_version: 1,
            dw_flags: PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER,
            i_pixel_type: PFD_TYPE_RGBA,
            c_color_bits: 32,
            c_red_bits: 8,
            c_red_shift: 0,
            c_green_bits: 8,
            c_green_shift: 0,
            c_blue_bits: 8,
            c_blue_shift: 0,
            c_alpha_bits: 8,
            c_alpha_shift: 0,
            c_accum_bits: 0,
            c_accum_red_bits: 0,
            c_accum_green_bits: 0,
            c_accum_blue_bits: 0,
            c_accum_alpha_bits: 0,
            c_depth_bits: 0,
            c_stencil_bits: 0,
            c_aux_buffers: 0,
            i_layer_type: PFD_MAIN_PLANE,
            b_reserved: 0,
            dw_layer_mask: 0,
            dw_visible_mask: 0,
            dw_damage_mask: 0,
        }
    }
}

#[repr(C)]
struct WndClassExW {
    cb_size: u32,
    style: u32,
    lpfn_wnd_proc: Option<unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize>,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
    h_icon_sm: isize,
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
        instance: isize,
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
    fn DefWindowProcW(hwnd: Hwnd, msg: u32, wparam: usize, lparam: isize) -> isize;
    fn RegisterClassExW(class: *const WndClassExW) -> u16;
    fn PostMessageW(hwnd: Hwnd, msg: u32, wparam: usize, lparam: isize) -> i32;
    fn GetDC(hwnd: Hwnd) -> Hdc;
    fn ReleaseDC(hwnd: Hwnd, hdc: Hdc) -> i32;
    fn ValidateRect(hwnd: Hwnd, rect: *const Rect) -> i32;
    fn FindWindowExW(parent: Hwnd, after: Hwnd, class_name: *const u16, title: *const u16) -> Hwnd;
    fn IsWindow(hwnd: Hwnd) -> i32;
    fn IsWindowVisible(hwnd: Hwnd) -> i32;
    fn EnableWindow(hwnd: Hwnd, enable: i32) -> i32;
    fn SetWindowLongPtrW(hwnd: Hwnd, index: i32, value: isize) -> isize;
    fn SetWindowRgn(hwnd: Hwnd, region: isize, redraw: i32) -> i32;
    fn CallWindowProcW(proc: isize, hwnd: Hwnd, msg: u32, wparam: usize, lparam: isize) -> isize;
    fn GetDoubleClickTime() -> u32;
    fn GetSystemMetrics(index: i32) -> i32;
    fn SetCursor(cursor: isize) -> isize;
    fn LoadCursorW(instance: isize, name: *const u16) -> isize;
}

#[link(name = "gdi32")]
extern "system" {
    fn ChoosePixelFormat(hdc: Hdc, format: *const PixelFormatDescriptor) -> i32;
    fn SetPixelFormat(
        hdc: Hdc,
        format: i32,
        format_descriptor: *const PixelFormatDescriptor,
    ) -> i32;
    fn SwapBuffers(hdc: Hdc) -> i32;
    fn GetStockObject(index: i32) -> isize;
    fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> isize;
    fn CreateRoundRectRgn(
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
        width_ellipse: i32,
        height_ellipse: i32,
    ) -> isize;
    fn CombineRgn(dest: isize, source1: isize, source2: isize, mode: i32) -> i32;
    fn DeleteObject(object: isize) -> i32;
}

#[link(name = "opengl32")]
extern "system" {
    fn wglCreateContext(hdc: Hdc) -> Hglrc;
    fn wglMakeCurrent(hdc: Hdc, glrc: Hglrc) -> i32;
    fn wglDeleteContext(glrc: Hglrc) -> i32;
    fn wglGetProcAddress(name: *const c_char) -> *const c_void;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(name: *const u16) -> isize;
    fn GetProcAddress(module: isize, name: *const c_char) -> *const c_void;
}

pub fn attach(app: &AppHandle, engine: &MpvEngine) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;

    VISIBLE.store(false, Ordering::SeqCst);
    HIDE_CURSOR.store(false, Ordering::SeqCst);
    if let Ok(mut scale) = SCALE_FACTOR.lock() {
        *scale = window.scale_factor().unwrap_or(1.0);
    }
    if let Ok(mut slot) = MAIN_WINDOW.lock() {
        *slot = Some(window.clone());
    }
    let parent = parent_hwnd(&window)?;
    let surface = match engine.render_path().as_str() {
        "opengl" => match try_attach_render(parent, engine) {
            Ok(surface) => {
                tracing::info!("libmpv OpenGL render surface attached to window {surface}");
                surface
            }
            Err(error) => {
                tracing::warn!(
                    "OpenGL render surface unavailable ({error}); falling back to D3D11"
                );
                attach_d3d11(parent, engine)?
            }
        },
        _ => match attach_d3d11(parent, engine) {
            Ok(surface) => {
                tracing::info!("libmpv D3D11 surface attached to window {surface}");
                surface
            }
            Err(error) => {
                tracing::warn!(
                    "D3D11 surface unavailable ({error}); falling back to the OpenGL render API"
                );
                try_attach_render(parent, engine)?
            }
        },
    };

    if let Ok(mut slot) = SURFACE.lock() {
        *slot = Some(surface);
    }
    // Stay hidden until the frontend reports that a frame is ready. Loading
    // and empty stages are HTML and must not be covered by a stale surface.
    sync_surface(parent, surface);

    install_events(&window, parent, surface);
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
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;
    let parent = parent_hwnd(&window)?;
    let mut rect = Rect::EMPTY;
    unsafe {
        GetClientRect(parent, &mut rect);
    }
    let client_width = rect.right - rect.left;
    let client_height = rect.bottom - rect.top;
    if client_width > 0 && client_height > 0 {
        let scale = window.scale_factor().unwrap_or(1.0);
        if let Ok(mut stored) = SCALE_FACTOR.lock() {
            *stored = scale;
        }
        let left = (x * scale).round().max(0.0) as i32;
        let top = (y * scale).round().max(0.0) as i32;
        let pixel_width = (width * scale).round().max(0.0) as i32;
        let pixel_height = (height * scale).round().max(0.0) as i32;
        let right = (client_width - left - pixel_width).max(0);
        let bottom = (client_height - top - pixel_height).max(0);
        if let Ok(mut slot) = INSETS.lock() {
            *slot = Some(Insets {
                left,
                top,
                right,
                bottom,
            });
        }
    }
    let surface = SURFACE.lock().ok().and_then(|slot| *slot);
    if let Some(surface) = surface {
        sync_surface(parent, surface);
    }
    Ok(())
}

/// Shows or hides the native surface while loading, on the empty stage, or
/// when the webview takes over the viewport.
pub fn set_visible(app: &AppHandle, visible: bool) -> Result<(), AppError> {
    VISIBLE.store(visible, Ordering::SeqCst);
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;
    let parent = parent_hwnd(&window)?;
    if let Some(surface) = SURFACE.lock().ok().and_then(|slot| *slot) {
        sync_surface(parent, surface);
    }
    Ok(())
}

/// Cuts the active HTML overlays out of the native video window so menus and
/// tooltips can paint over the frame. Rects and corner radii are stage-relative
/// CSS pixels; unclipped rects keep corners square where the stage clips them.
pub fn set_overlays(_app: &AppHandle, rects: Vec<VideoOverlayRect>) -> Result<(), AppError> {
    if let Ok(mut stored) = OVERLAY_RECTS.lock() {
        *stored = rects;
    }
    if let Some(surface) = SURFACE.lock().ok().and_then(|slot| *slot) {
        sync_region(surface);
    }
    Ok(())
}

/// Hides the cursor over the native video child while playback is idle, in
/// step with the same behaviour the webview area had before the child window
/// covered it.
pub fn set_cursor_hidden(_app: &AppHandle, hidden: bool) -> Result<(), AppError> {
    HIDE_CURSOR.store(hidden, Ordering::SeqCst);
    unsafe {
        if hidden {
            SetCursor(0);
        } else {
            SetCursor(LoadCursorW(0, 32512 as *const u16));
        }
    }
    Ok(())
}

/// Destroys the native video surface and releases its GL/libmpv render context.
///
/// Must run on the thread that created the WGL context (the Tauri main
/// thread). Safe to call repeatedly: the surface is taken out of the global
/// slot first, so a later `WindowEvent::Destroyed` is a no-op.
pub fn teardown() {
    VISIBLE.store(false, Ordering::SeqCst);
    HIDE_CURSOR.store(false, Ordering::SeqCst);
    let surface = SURFACE.lock().ok().and_then(|mut slot| slot.take());
    if let Some(surface) = surface {
        unsafe {
            destroy_render_state(surface);
            DestroyWindow(surface);
        }
    }
    if let Ok(mut hook) = MPV_HOOK.lock() {
        *hook = None;
    }
    if let Ok(mut overlays) = OVERLAY_RECTS.lock() {
        overlays.clear();
    }
    if let Ok(mut window) = MAIN_WINDOW.lock() {
        *window = None;
    }
}

fn install_events(window: &WebviewWindow, parent: Hwnd, surface: Hwnd) {
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
            sync_surface(parent, surface);
        }
        WindowEvent::ScaleFactorChanged { scale_factor, .. } => {
            if let Ok(mut stored) = SCALE_FACTOR.lock() {
                *stored = *scale_factor;
            }
            sync_surface(parent, surface);
        }
        WindowEvent::Destroyed => teardown(),
        _ => {}
    });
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

/// Creates the GL-backed surface and switches libmpv to the render API. On
/// failure the caller falls back to the `vo=gpu` + `wid` path.
fn try_attach_render(parent: Hwnd, engine: &MpvEngine) -> Result<Hwnd, AppError> {
    let surface = create_render_surface(parent)?;
    if let Err(error) = setup_render_state(surface, engine) {
        destroy_render_state(surface);
        unsafe {
            DestroyWindow(surface);
        }
        return Err(error);
    }
    Ok(surface)
}

/// The preferred zero-copy path: mpv's GPU output renders directly into the
/// surface window through D3D11, and hardware decoding stays in D3D11 surfaces
/// instead of copying frames back to the decoder for an OpenGL readback.
fn attach_d3d11(parent: Hwnd, engine: &MpvEngine) -> Result<Hwnd, AppError> {
    let surface = create_gpu_surface(parent)?;
    let result = (|| -> Result<(), AppError> {
        engine.set_video_output("gpu")?;
        engine.set_flag("screenshot-sw", true)?;
        engine.attach_handle(surface as i64)?;
        Ok(())
    })();
    if let Err(error) = result {
        unsafe {
            DestroyWindow(surface);
        }
        return Err(error);
    }
    spawn_mpv_hook(surface);
    Ok(surface)
}

fn create_render_surface(parent: Hwnd) -> Result<Hwnd, AppError> {
    let instance = register_render_class();
    let class = wide("VideoScreenshotSurface");
    let title = wide("video-screenshot surface");
    let mut rect = Rect::EMPTY;
    unsafe {
        GetClientRect(parent, &mut rect);
    }
    let width = (rect.right - rect.left).max(1);
    let height = (rect.bottom - rect.top).max(1);

    let surface = unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN,
            0,
            0,
            width,
            height,
            parent,
            0,
            instance,
            std::ptr::null_mut(),
        )
    };
    if surface == 0 {
        return Err(AppError::Engine(
            "CreateWindowExW failed for the OpenGL video surface".to_string(),
        ));
    }

    unsafe {
        // Keep the surface above WebView2 inside the app window.
        SetWindowPos(surface, 0, 0, 0, width, height, SWP_NOACTIVATE);
    }

    Ok(surface)
}

fn setup_render_state(surface: Hwnd, engine: &MpvEngine) -> Result<(), AppError> {
    let hdc = unsafe { GetDC(surface) };
    if hdc.is_null() {
        return Err(AppError::Engine(
            "GetDC failed for the OpenGL video surface".to_string(),
        ));
    }

    let descriptor = PixelFormatDescriptor::rgba();
    let format = unsafe { ChoosePixelFormat(hdc, &descriptor) };
    if format == 0 || unsafe { SetPixelFormat(hdc, format, &descriptor) } == 0 {
        unsafe {
            ReleaseDC(surface, hdc);
        }
        return Err(AppError::Engine(
            "no usable OpenGL pixel format for the video surface".to_string(),
        ));
    }

    let glrc = unsafe { wglCreateContext(hdc) };
    if glrc.is_null() {
        unsafe {
            ReleaseDC(surface, hdc);
        }
        return Err(AppError::Engine(
            "wglCreateContext failed for the video surface".to_string(),
        ));
    }
    if unsafe { wglMakeCurrent(hdc, glrc) } == 0 {
        unsafe {
            wglDeleteContext(glrc);
            ReleaseDC(surface, hdc);
        }
        return Err(AppError::Engine(
            "wglMakeCurrent failed for the video surface".to_string(),
        ));
    }

    let guard = GlGuard {
        hwnd: surface,
        hdc,
        glrc,
        armed: true,
    };

    // SwapBuffers with no interval lets the frame be presented right away;
    // mpv's render timing still paces playback.
    if let Some(swap_interval) =
        unsafe { load_optional::<unsafe extern "system" fn(i32) -> i32>("wglSwapIntervalEXT") }
    {
        unsafe {
            swap_interval(0);
        }
    }

    engine.set_video_output("libmpv")?;
    let mpv = engine.mpv_static();
    let params = vec![
        RenderParam::ApiType(RenderParamApiType::OpenGl),
        RenderParam::InitParams(OpenGLInitParams {
            get_proc_address,
            ctx: (),
        }),
        RenderParam::AdvancedControl(true),
    ];
    let mut context = mpv.create_render_context(params).map_err(|error| {
        AppError::Engine(format!("cannot create the libmpv render context: {error}"))
    })?;

    let pending = Arc::new(AtomicBool::new(false));
    let pending_callback = Arc::clone(&pending);
    context.set_update_callback(move || {
        if pending_callback.swap(true, Ordering::SeqCst) {
            return;
        }
        let posted = unsafe { PostMessageW(surface, WM_APP_RENDER, 0, 0) };
        if posted == 0 {
            pending_callback.store(false, Ordering::SeqCst);
        }
    });

    // vo=libmpv does not expose a software-screenable frame; use the render
    // API's GPU readback (enabled by AdvancedControl above) instead so
    // `screenshot-to-file` still receives the full-resolution source frame.
    engine.set_flag("screenshot-sw", false)?;

    RENDER_STATE.with(|slot| {
        *slot.borrow_mut() = Some(RenderState {
            hwnd: surface,
            hdc,
            glrc,
            context,
            pending,
        });
    });

    // Ownership of the DC and GL context moved into the thread-local state.
    std::mem::forget(guard);
    Ok(())
}

struct GlGuard {
    hwnd: Hwnd,
    hdc: Hdc,
    glrc: Hglrc,
    armed: bool,
}

impl Drop for GlGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        unsafe {
            wglMakeCurrent(std::ptr::null_mut(), std::ptr::null_mut());
            wglDeleteContext(self.glrc);
            ReleaseDC(self.hwnd, self.hdc);
        }
    }
}

fn create_gpu_surface(parent: Hwnd) -> Result<Hwnd, AppError> {
    let class = wide("STATIC");
    let title = wide("video-screenshot surface");
    let mut rect = Rect::EMPTY;
    unsafe {
        GetClientRect(parent, &mut rect);
    }
    let width = (rect.right - rect.left).max(1);
    let height = (rect.bottom - rect.top).max(1);

    let surface = unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN | SS_BLACKRECT,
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
    if surface == 0 {
        return Err(AppError::Internal(
            "CreateWindowExW failed for the video surface".to_string(),
        ));
    }

    unsafe {
        // Keep the surface above WebView2 inside the app window.
        SetWindowPos(surface, 0, 0, 0, width, height, SWP_NOACTIVATE);
    }

    Ok(surface)
}

/// Positions the native child inside the app's client area. Resizes use the
/// stored margins directly on the UI thread; no JS round-trip is needed.
fn sync_surface(parent: Hwnd, surface: Hwnd) {
    if !VISIBLE.load(Ordering::SeqCst) {
        unsafe {
            ShowWindow(surface, SW_HIDE);
        }
        return;
    }
    let mut client = Rect::EMPTY;
    unsafe {
        GetClientRect(parent, &mut client);
    }
    let client_width = client.right - client.left;
    let client_height = client.bottom - client.top;
    if client_width <= 0 || client_height <= 0 {
        // Minimized: hide the surface with the window.
        unsafe {
            ShowWindow(surface, SW_HIDE);
        }
        return;
    }
    let (left, top, width, height) = match INSETS.lock().ok().and_then(|slot| *slot) {
        Some(insets) => (
            insets.left.max(0),
            insets.top.max(0),
            (client_width - insets.left - insets.right).max(1),
            (client_height - insets.top - insets.bottom).max(1),
        ),
        None => (0, 0, client_width.max(1), client_height.max(1)),
    };
    unsafe {
        if IsWindowVisible(surface) == 0 {
            ShowWindow(surface, SW_SHOWNOACTIVATE);
        }
        // HWND_TOP keeps the video above the WebView2 siblings; coordinates are
        // relative to the parent's client area for WS_CHILD windows.
        SetWindowPos(surface, 0, left, top, width, height, SWP_NOACTIVATE);
        // WM_SIZE normally triggers the redraw, but explicitly requesting one
        // also covers resizes where the size did not change (e.g. DPI move).
        PostMessageW(surface, WM_APP_RENDER, 0, 0);
    }
    sync_region(surface);
}

/// Clips the native video window (and mpv's own output child) around the active
/// HTML overlays. Child windows are not clipped by the parent's region, so both
/// windows receive the same region. `SetWindowRgn` takes ownership of the
/// region on success.
fn sync_region(surface: Hwnd) {
    let mut rect = Rect::EMPTY;
    if unsafe { GetClientRect(surface, &mut rect) } == 0 {
        return;
    }
    let width = (rect.right - rect.left).max(0);
    let height = (rect.bottom - rect.top).max(0);
    if width == 0 || height == 0 {
        return;
    }
    let scale = SCALE_FACTOR.lock().map(|value| *value).unwrap_or(1.0);
    let overlays = OVERLAY_RECTS
        .lock()
        .map(|rects| rects.clone())
        .unwrap_or_default();
    let region = unsafe { CreateRectRgn(0, 0, width, height) };
    if region == 0 {
        return;
    }
    for overlay in overlays {
        let left = (overlay.left * scale).floor() as i32;
        let top = (overlay.top * scale).floor() as i32;
        let right = (overlay.right * scale).ceil() as i32;
        let bottom = (overlay.bottom * scale).ceil() as i32;
        if right <= 0
            || bottom <= 0
            || left >= width
            || top >= height
            || right <= left
            || bottom <= top
        {
            continue;
        }
        let diameter = ((overlay.radius * scale).round().max(0.0) as i32 * 2)
            .min(right - left)
            .min(bottom - top);
        let hole = if diameter > 0 {
            unsafe { CreateRoundRectRgn(left, top, right, bottom, diameter, diameter) }
        } else {
            unsafe { CreateRectRgn(left, top, right, bottom) }
        };
        if hole == 0 {
            continue;
        }
        unsafe {
            CombineRgn(region, region, hole, RGN_DIFF);
            DeleteObject(hole);
        }
    }
    let class = wide("mpv");
    let child = unsafe { FindWindowExW(surface, 0, class.as_ptr(), std::ptr::null()) };
    let child_region = if child != 0 {
        let copy = unsafe { CreateRectRgn(0, 0, 0, 0) };
        if copy != 0 && unsafe { CombineRgn(copy, region, 0, RGN_COPY) } != 0 {
            Some(copy)
        } else {
            if copy != 0 {
                unsafe { DeleteObject(copy) };
            }
            None
        }
    } else {
        None
    };
    unsafe {
        if SetWindowRgn(surface, region, 1) == 0 {
            DeleteObject(region);
        }
        if let Some(child_region) = child_region {
            if child != 0 && SetWindowRgn(child, child_region, 1) == 0 {
                DeleteObject(child_region);
            }
        }
    }
}

/// mpv creates its own output child below the `wid` host on the D3D11 path.
/// Make that child click-through so the transparent WebView beneath the video
/// still receives click, double-click, hover and cursor events.
fn spawn_mpv_hook(surface: Hwnd) {
    let _ = thread::Builder::new()
        .name("mpv-input-hook".to_string())
        .spawn(move || loop {
            if unsafe { IsWindow(surface) } == 0 {
                break;
            }
            let hooked = hook_mpv_child(surface);
            // Poll quickly until mpv has created its output child, then only
            // occasionally in case the child is recreated. This keeps the
            // input thread from waking every 80 ms for the whole run.
            thread::sleep(Duration::from_millis(if hooked { 1000 } else { 40 }));
        });
}

fn hook_mpv_child(surface: Hwnd) -> bool {
    let class = wide("mpv");
    let child = unsafe { FindWindowExW(surface, 0, class.as_ptr(), std::ptr::null()) };
    if child == 0 {
        return false;
    }
    // mpv creates its D3D11 output child disabled, so hit testing falls through
    // to the parent STATIC host (which ignores mouse input). Enable it so the
    // subclassed output window receives clicks and forwards them to the UI.
    unsafe {
        EnableWindow(child, 1);
    }
    let Ok(mut hook) = MPV_HOOK.lock() else {
        return false;
    };
    if let Some((hooked, _)) = *hook {
        if hooked == child && unsafe { IsWindow(hooked) } != 0 {
            return true;
        }
    }
    let new_proc = mpv_child_wndproc as *const () as usize as isize;
    let previous = unsafe { SetWindowLongPtrW(child, GWLP_WNDPROC, new_proc) };
    if previous == 0 {
        tracing::debug!("could not subclass the mpv output window for mouse pass-through");
        return false;
    }
    *hook = Some((child, previous));
    drop(hook);
    sync_region(surface);
    true
}

unsafe extern "system" fn mpv_child_wndproc(
    hwnd: Hwnd,
    msg: u32,
    wparam: usize,
    lparam: isize,
) -> isize {
    if let Some(result) = handle_video_mouse(msg, lparam) {
        return result;
    }
    match msg {
        WM_NCHITTEST => HTCLIENT,
        WM_MOUSEACTIVATE => MA_NOACTIVATE,
        WM_SETCURSOR => {
            set_video_cursor();
            1
        }
        _ => {
            let original = MPV_HOOK
                .lock()
                .ok()
                .and_then(|slot| *slot)
                .filter(|(hooked, _)| *hooked == hwnd)
                .map(|(_, proc)| proc);
            match original {
                Some(proc) => CallWindowProcW(proc, hwnd, msg, wparam, lparam),
                None => DefWindowProcW(hwnd, msg, wparam, lparam),
            }
        }
    }
}

fn set_video_cursor() {
    unsafe {
        if HIDE_CURSOR.load(Ordering::SeqCst) {
            SetCursor(0);
        } else {
            SetCursor(LoadCursorW(0, 32512 as *const u16));
        }
    }
}

/// Translates mouse gestures on a native video surface into the same actions
/// the webview stage handler performs, and keeps keyboard focus on the
/// webview. Mouse movement also wakes the webview's idle-cursor timer.
fn handle_video_mouse(msg: u32, lparam: isize) -> Option<isize> {
    match msg {
        WM_MOUSEMOVE => {
            emit_pointer_move();
            Some(0)
        }
        WM_LBUTTONDOWN => {
            let x = (lparam & 0xffff) as i16 as i32;
            let y = ((lparam >> 16) & 0xffff) as i16 as i32;
            let now = std::time::Instant::now();
            let double_click_time = Duration::from_millis(unsafe { GetDoubleClickTime() } as u64);
            let tolerance_x = (unsafe { GetSystemMetrics(36) } / 2).max(4);
            let tolerance_y = (unsafe { GetSystemMetrics(37) } / 2).max(4);
            let is_double = CLICK_STATE
                .lock()
                .ok()
                .and_then(|state| state.last_click)
                .is_some_and(|(then, last_x, last_y)| {
                    now.duration_since(then) <= double_click_time
                        && (x - last_x).abs() <= tolerance_x
                        && (y - last_y).abs() <= tolerance_y
                });
            if let Ok(mut state) = CLICK_STATE.lock() {
                if is_double {
                    state.last_click = None;
                    state.suppress_up = true;
                } else {
                    state.last_click = Some((now, x, y));
                    state.suppress_up = false;
                }
            }
            if is_double {
                emit_video_event("video-double-click", true);
            }
            Some(0)
        }
        WM_LBUTTONDBLCLK => {
            if let Ok(mut state) = CLICK_STATE.lock() {
                state.last_click = None;
                state.suppress_up = true;
            }
            emit_video_event("video-double-click", true);
            Some(0)
        }
        WM_LBUTTONUP => {
            let suppressed = CLICK_STATE
                .lock()
                .ok()
                .map(|mut state| {
                    let suppress = state.suppress_up;
                    state.suppress_up = false;
                    suppress
                })
                .unwrap_or(false);
            if !suppressed {
                emit_video_event("video-click", true);
            }
            Some(0)
        }
        _ => None,
    }
}

fn emit_pointer_move() {
    let now = std::time::Instant::now();
    let Ok(mut last) = LAST_POINTER_MOVE.lock() else {
        return;
    };
    if last.is_some_and(|previous| now.duration_since(previous) < Duration::from_millis(80)) {
        return;
    }
    *last = Some(now);
    drop(last);
    emit_video_event("video-pointer-move", false);
}

fn emit_video_event(name: &str, focus_webview: bool) {
    let Ok(window) = MAIN_WINDOW.lock() else {
        return;
    };
    let Some(window) = window.as_ref() else {
        return;
    };
    let _ = window.emit(name, ());
    if focus_webview {
        let _ = window.set_focus();
    }
}

fn register_render_class() -> isize {
    static REGISTER: Once = Once::new();
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        REGISTER.call_once(|| {
            let class_name: &'static [u16] =
                Box::leak(wide("VideoScreenshotSurface").into_boxed_slice());
            let class = WndClassExW {
                cb_size: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                lpfn_wnd_proc: Some(surface_wndproc),
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance: instance,
                h_icon: 0,
                h_cursor: 0,
                hbr_background: GetStockObject(BLACK_BRUSH),
                lpsz_menu_name: std::ptr::null(),
                lpsz_class_name: class_name.as_ptr(),
                h_icon_sm: 0,
            };
            RegisterClassExW(&class);
        });
        instance
    }
}

unsafe extern "system" fn surface_wndproc(
    hwnd: Hwnd,
    msg: u32,
    wparam: usize,
    lparam: isize,
) -> isize {
    if let Some(result) = handle_video_mouse(msg, lparam) {
        return result;
    }
    match msg {
        WM_APP_RENDER | WM_SIZE => {
            render_surface(hwnd);
            0
        }
        WM_PAINT => {
            ValidateRect(hwnd, std::ptr::null());
            render_surface(hwnd);
            0
        }
        WM_ERASEBKGND => 1,
        WM_NCHITTEST => HTCLIENT,
        WM_MOUSEACTIVATE => MA_NOACTIVATE,
        WM_SETCURSOR => {
            set_video_cursor();
            1
        }
        WM_DESTROY => {
            destroy_render_state(hwnd);
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

fn render_surface(hwnd: Hwnd) {
    RENDER_STATE.with(|slot| {
        let Ok(mut guard) = slot.try_borrow_mut() else {
            return;
        };
        let Some(state) = guard.as_mut() else {
            return;
        };
        if state.hwnd != hwnd {
            return;
        }
        state.pending.store(false, Ordering::SeqCst);
        if unsafe { wglMakeCurrent(state.hdc, state.glrc) } == 0 {
            return;
        }

        let mut rect = Rect::EMPTY;
        unsafe {
            GetClientRect(hwnd, &mut rect);
        }
        let width = (rect.right - rect.left).max(1);
        let height = (rect.bottom - rect.top).max(1);
        let _ = state.context.update();
        if let Err(error) = state.context.render::<()>(0, width, height, true) {
            tracing::debug!("OpenGL render failed: {error}");
            return;
        }
        unsafe {
            SwapBuffers(state.hdc);
        }
        state.context.report_swap();
    });
}

fn destroy_render_state(hwnd: Hwnd) {
    RENDER_STATE.with(|slot| {
        let Ok(mut guard) = slot.try_borrow_mut() else {
            return;
        };
        let matches = guard.as_ref().is_some_and(|state| state.hwnd == hwnd);
        if !matches {
            return;
        }
        let Some(state) = guard.take() else {
            return;
        };
        let RenderState {
            hwnd,
            hdc,
            glrc,
            context,
            ..
        } = state;
        unsafe {
            wglMakeCurrent(hdc, glrc);
        }
        // Drop the render context while its GL context is still current.
        drop(context);
        unsafe {
            wglMakeCurrent(std::ptr::null_mut(), std::ptr::null_mut());
            wglDeleteContext(glrc);
            ReleaseDC(hwnd, hdc);
        }
    });
}

fn get_proc_address(_ctx: &(), name: &str) -> *mut c_void {
    opengl_proc(name) as *mut c_void
}

fn opengl_proc(name: &str) -> *const c_void {
    let Ok(cname) = CString::new(name) else {
        return std::ptr::null();
    };
    unsafe {
        let pointer = wglGetProcAddress(cname.as_ptr());
        // wglGetProcAddress reports failure as 0, 1, 2, 3 or -1.
        if !pointer.is_null() && pointer as usize > 3 && pointer as isize != -1 {
            return pointer;
        }
        let module = GetModuleHandleW(wide("opengl32.dll").as_ptr());
        if module == 0 {
            return std::ptr::null();
        }
        GetProcAddress(module, cname.as_ptr())
    }
}

/// Loads an optional GL/WGL extension entry point. Used for vsync control,
/// which is not required for rendering.
unsafe fn load_optional<T: Copy>(name: &str) -> Option<T> {
    let pointer = opengl_proc(name);
    if pointer.is_null() {
        return None;
    }
    Some(std::mem::transmute_copy(&pointer))
}

fn wide(value: &str) -> Vec<u16> {
    let wide: OsString = OsString::from(value);
    wide.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}
