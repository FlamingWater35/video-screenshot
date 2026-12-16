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
//! The default path is `vo=gpu` + `wid`: mpv renders through Direct3D 11 into
//! the surface window, so the decoder hand-off is zero-copy (`d3d11va`) and
//! seeking/playback use far less CPU and memory bandwidth than an OpenGL
//! readback. A WGL OpenGL render-context path remains selectable for
//! compatibility; `screenshot-to-file` always reads the full-resolution
//! decoded frame in both paths. Auto prefers D3D11 and falls back to WGL if
//! the D3D11 surface cannot be attached.
//!
//! The surface is repositioned from Rust window events (never polled from JS)
//! and re-inserted behind the app window whenever the app is focused, so the
//! two windows always move together.

use std::cell::RefCell;
use std::ffi::{c_char, c_void, CString, OsString};
use std::os::windows::ffi::OsStrExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Once};

use libmpv2::render::{OpenGLInitParams, RenderContext, RenderParam, RenderParamApiType};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use tauri::{AppHandle, Manager, WebviewWindow, WindowEvent};

use crate::engine::MpvEngine;
use crate::error::AppError;

type Hwnd = isize;
type Hdc = *mut c_void;
type Hglrc = *mut c_void;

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

const WS_POPUP: u32 = 0x8000_0000;
const WS_VISIBLE: u32 = 0x1000_0000;
/// Paint the idle GDI fallback surface black instead of showing the desktop.
const SS_BLACKRECT: u32 = 0x0000_0004;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
const SWP_NOACTIVATE: u32 = 0x0010;
const SW_SHOWNOACTIVATE: i32 = 4;
const SW_HIDE: i32 = 0;

const WM_DESTROY: u32 = 0x0002;
const WM_SIZE: u32 = 0x0005;
const WM_PAINT: u32 = 0x000f;
const WM_ERASEBKGND: u32 = 0x0014;
const WM_NCHITTEST: u32 = 0x0084;
const WM_APP_RENDER: u32 = 0x8001;
const HTTRANSPARENT: isize = -1;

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
#[derive(Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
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
    sync_surface(&window, parent, surface);
    unsafe {
        ShowWindow(surface, SW_SHOWNOACTIVATE);
    }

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

/// Destroys the native video surface and releases its GL/libmpv render context.
///
/// Must run on the thread that created the WGL context (the Tauri main
/// thread). Safe to call repeatedly: the surface is taken out of the global
/// slot first, so a later `WindowEvent::Destroyed` is a no-op.
pub fn teardown() {
    let surface = SURFACE.lock().ok().and_then(|mut slot| slot.take());
    if let Some(surface) = surface {
        unsafe {
            destroy_render_state(surface);
            DestroyWindow(surface);
        }
    }
}

fn install_events(window: &WebviewWindow, parent: Hwnd, surface: Hwnd) {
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
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class.as_ptr(),
            title.as_ptr(),
            WS_POPUP | WS_VISIBLE,
            0,
            0,
            width,
            height,
            0,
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
        // Insert behind the app window and pin the size to its client area.
        SetWindowPos(surface, parent, 0, 0, width, height, SWP_NOACTIVATE);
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
        // WM_SIZE normally triggers the redraw, but explicitly requesting one
        // also covers resizes where the size did not change (e.g. DPI move).
        PostMessageW(surface, WM_APP_RENDER, 0, 0);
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
        WM_NCHITTEST => HTTRANSPARENT,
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
