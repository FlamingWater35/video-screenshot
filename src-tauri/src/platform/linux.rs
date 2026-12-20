//! Linux surface embedding: GTK3 `GtkOverlay` with a `GtkGLArea` underneath
//! a transparent `WebKitWebView`.
//!
//! GTK drives the same code path on X11 (GLX/EGL) and Wayland (EGL), which is
//! why no `--wid` reparenting is needed. The libmpv render context is created
//! on the GTK main thread and its update callback re-queues a draw through
//! `glib::MainContext`, so rendering stays on the GTK thread.
//!
//! VALIDATION STATUS: compiled on Linux CI only. The overlay tree shape is
//! validated against Tauri's GTK layout at runtime; failures are logged and
//! leave the UI usable (audio controls, demo stills). See DESIGN.md.

use std::cell::RefCell;
use std::ffi::{c_char, c_void, CString};
use std::sync::OnceLock;

use gtk::prelude::*;
use libmpv2::render::{OpenGLInitParams, RenderContext, RenderParam, RenderParamApiType};
use libmpv2::Mpv;
use tauri::{AppHandle, Manager};
use webkit2gtk::WebViewExt;

use crate::engine::MpvEngine;
use crate::error::AppError;

thread_local! {
    static AREA: RefCell<Option<gtk::GLArea>> = const { RefCell::new(None) };
    static RENDER: RefCell<Option<RenderContext<'static>>> = const { RefCell::new(None) };
}

/// Returns whether the NVIDIA/WebKitGTK DMA-BUF workaround is recommended.
pub fn prepare_environment() -> bool {
    if is_nvidia_gpu() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        tracing::info!("NVIDIA GPU detected; disabled the WebKitGTK DMA-BUF renderer");
        true
    } else {
        false
    }
}

pub fn attach(app: &AppHandle, engine: &MpvEngine) -> Result<(), AppError> {
    // Reparenting the WebKitGTK view into a GtkOverlay is still experimental:
    // under software GL (WSLg, Xvfb, VMs) the view stopped painting entirely.
    // Keep the UI usable by default and let the surface be opted into.
    if std::env::var_os("VIDEO_SCREENSHOT_LINUX_OVERLAY").is_none() {
        tracing::info!(
            "Linux video surface disabled; set VIDEO_SCREENSHOT_LINUX_OVERLAY=1 to try it"
        );
        return Ok(());
    }

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Internal("main window is missing".to_string()))?;
    let gtk_window = window
        .gtk_window()
        .map_err(|error| AppError::Internal(format!("gtk window unavailable: {error}")))?;

    let webview = find_webview(gtk_window.upcast_ref::<gtk::Container>()).ok_or_else(|| {
        AppError::Internal("WebKitWebView not found in the window tree".to_string())
    })?;
    webview.set_background_color(&gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));

    let parent = webview
        .parent()
        .and_then(|parent| parent.downcast::<gtk::Box>().ok())
        .ok_or_else(|| AppError::Internal("WebView parent is not a GtkBox".to_string()))?;
    let position = parent.child_position(&webview);
    parent.remove(&webview);

    let overlay = gtk::Overlay::new();
    overlay.set_hexpand(true);
    overlay.set_vexpand(true);

    let area = gtk::GLArea::new();
    area.set_hexpand(true);
    area.set_vexpand(true);
    area.set_has_alpha(false);
    area.set_auto_render(false);

    overlay.add(&area);
    overlay.add_overlay(&webview);
    overlay.set_overlay_pass_through(&webview, true);
    parent.pack_start(&overlay, true, true, 0);
    parent.reorder_child(&overlay, position);
    overlay.show_all();
    webview.show();

    let mpv = engine.mpv_static();
    AREA.with(|slot| *slot.borrow_mut() = Some(area.clone()));

    area.connect_realize(move |area| {
        area.make_current();
        if let Some(error) = area.error() {
            tracing::error!("cannot make the GL area current: {error}");
            return;
        }
        if let Err(error) = build_render_context(mpv) {
            tracing::error!("cannot create the libmpv render context: {error}");
            return;
        }
        area.queue_render();
    });

    area.connect_render(move |area, _context| {
        let scale = area.scale_factor().max(1);
        let width = (area.allocated_width() * scale).max(1);
        let height = (area.allocated_height() * scale).max(1);
        RENDER.with(|slot| {
            if let Some(context) = slot.borrow().as_ref() {
                let _ = context.update();
                if let Err(error) = context.render::<()>(0, width, height, true) {
                    tracing::debug!("OpenGL render failed: {error}");
                }
            }
        });
        gtk::glib::Propagation::Stop
    });

    Ok(())
}

fn build_render_context(mpv: &'static Mpv) -> Result<(), AppError> {
    let params = vec![
        RenderParam::ApiType(RenderParamApiType::OpenGl),
        RenderParam::InitParams(OpenGLInitParams {
            get_proc_address: load_proc_address,
            ctx: (),
        }),
    ];

    let mut context = mpv.create_render_context(params)?;
    context.set_update_callback(|| {
        glib::MainContext::default().invoke(|| {
            AREA.with(|slot| {
                if let Some(area) = slot.borrow().as_ref() {
                    area.queue_render();
                }
            });
        });
    });

    RENDER.with(|slot| *slot.borrow_mut() = Some(context));
    Ok(())
}

fn load_proc_address(_ctx: &(), name: &str) -> *mut c_void {
    static EGL: OnceLock<Option<libloading::Library>> = OnceLock::new();
    static GL: OnceLock<Option<libloading::Library>> = OnceLock::new();
    let egl = EGL.get_or_init(|| unsafe { libloading::Library::new("libEGL.so.1").ok() });
    let gl = GL.get_or_init(|| unsafe { libloading::Library::new("libGL.so.1").ok() });
    let Ok(cname) = CString::new(name) else {
        return std::ptr::null_mut();
    };

    unsafe {
        if let Some(library) = egl {
            if let Ok(get_proc) = library
                .get::<unsafe extern "C" fn(*const c_char) -> *mut c_void>(b"eglGetProcAddress\0")
            {
                let pointer = get_proc(cname.as_ptr());
                if !pointer.is_null() {
                    return pointer;
                }
            }
        }

        if let Some(library) = gl {
            if let Ok(get_proc) = library.get::<unsafe extern "C" fn(*const c_char) -> *mut c_void>(
                b"glXGetProcAddressARB\0",
            ) {
                let pointer = get_proc(cname.as_ptr());
                if !pointer.is_null() {
                    return pointer;
                }
            }
            let symbol_name = format!("{name}\0");
            if let Ok(symbol) = library.get::<*mut c_void>(symbol_name.as_bytes()) {
                if !(*symbol).is_null() {
                    return *symbol;
                }
            }
        }

        if let Some(library) = egl {
            let symbol_name = format!("{name}\0");
            if let Ok(symbol) = library.get::<*mut c_void>(symbol_name.as_bytes()) {
                if !(*symbol).is_null() {
                    return *symbol;
                }
            }
        }

        std::ptr::null_mut()
    }
}

fn find_webview(container: &gtk::Container) -> Option<webkit2gtk::WebView> {
    for child in container.children() {
        if let Some(webview) = child.downcast_ref::<webkit2gtk::WebView>() {
            return Some(webview.clone());
        }
        if let Some(nested) = child.downcast_ref::<gtk::Container>() {
            if let Some(webview) = find_webview(nested) {
                return Some(webview);
            }
        }
    }
    None
}

fn is_nvidia_gpu() -> bool {
    let Ok(entries) = std::fs::read_dir("/sys/bus/pci/devices") else {
        return false;
    };

    entries.flatten().any(|entry| {
        std::fs::read_to_string(entry.path().join("vendor"))
            .map(|vendor| vendor.trim().eq_ignore_ascii_case("0x10de"))
            .unwrap_or(false)
    })
}

/// Linux renders through the GTK overlay, which already tracks the widget
/// allocation, so an explicit viewport rectangle is not needed there.
pub fn set_bounds(
    _app: &AppHandle,
    _x: f64,
    _y: f64,
    _width: f64,
    _height: f64,
) -> Result<(), AppError> {
    Ok(())
}

/// The GTK overlay is part of the window tree and follows the viewport widget;
/// loading and empty stages replace it in the layout already.
pub fn set_visible(_app: &AppHandle, _visible: bool) -> Result<(), AppError> {
    Ok(())
}

/// The GTK GL area already sits below the WebView overlay, so HTML popovers
/// paint above it without needing cut-outs.
pub fn set_overlays(
    _app: &AppHandle,
    _rects: Vec<crate::ipc::VideoOverlayRect>,
) -> Result<(), AppError> {
    Ok(())
}

pub fn set_cursor_hidden(_app: &AppHandle, _hidden: bool) -> Result<(), AppError> {
    Ok(())
}

/// The GTK overlay is owned by the window and cleaned up with it.
pub fn teardown() {}
