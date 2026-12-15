//! Offscreen preview stage shared by the Windows and Linux surfaces.
//!
//! libmpv renders each frame into an FBO sized to `preview::render_size`
//! (a percentage of the video viewport in physical pixels). The result is then
//! blitted to the default framebuffer of the window, scaled up to fill the
//! viewport. Decoding and `screenshot-to-file` are untouched: capture still
//! reads the full-resolution decoded frame.
//!
//! The stage uses raw GL function pointers loaded by the caller's platform
//! loader (WGL on Windows, EGL/GLX on Linux), so no extra GL binding crate is
//! needed. All functions are called on the thread that owns the current GL
//! context.

use std::ffi::c_void;

use libmpv2::render::RenderContext;

use crate::engine::preview;

type GlProc = *const c_void;

const GL_TEXTURE_2D: u32 = 0x0de1;
const GL_TEXTURE_MIN_FILTER: u32 = 0x2801;
const GL_TEXTURE_MAG_FILTER: u32 = 0x2800;
const GL_TEXTURE_WRAP_S: u32 = 0x2802;
const GL_TEXTURE_WRAP_T: u32 = 0x2803;
const GL_LINEAR: u32 = 0x2601;
const GL_CLAMP_TO_EDGE: i32 = 0x812f;
const GL_RGBA: u32 = 0x1908;
const GL_RGBA8: i32 = 0x8058;
const GL_UNSIGNED_BYTE: u32 = 0x1401;
const GL_FRAMEBUFFER: u32 = 0x8d40;
const GL_READ_FRAMEBUFFER: u32 = 0x8ca8;
const GL_DRAW_FRAMEBUFFER: u32 = 0x8ca9;
const GL_COLOR_ATTACHMENT0: u32 = 0x8ce0;
const GL_FRAMEBUFFER_COMPLETE: u32 = 0x8cd5;
const GL_COLOR_BUFFER_BIT: u32 = 0x00004000;
const GL_SCISSOR_TEST: u32 = 0x0c11;
const GL_FRAMEBUFFER_SRGB: u32 = 0x8db9;
const GL_BACK: u32 = 0x0405;

type GlGenFramebuffers = unsafe extern "system" fn(i32, *mut u32);
type GlBindFramebuffer = unsafe extern "system" fn(u32, u32);
type GlFramebufferTexture2D = unsafe extern "system" fn(u32, u32, u32, u32, i32);
type GlCheckFramebufferStatus = unsafe extern "system" fn(u32) -> u32;
type GlDeleteFramebuffers = unsafe extern "system" fn(i32, *const u32);
type GlBlitFramebuffer =
    unsafe extern "system" fn(i32, i32, i32, i32, i32, i32, i32, i32, u32, u32);
type GlGenTextures = unsafe extern "system" fn(i32, *mut u32);
type GlBindTexture = unsafe extern "system" fn(u32, u32);
type GlTexImage2D =
    unsafe extern "system" fn(u32, i32, i32, i32, i32, i32, u32, u32, *const c_void);
type GlTexParameteri = unsafe extern "system" fn(u32, u32, i32);
type GlDeleteTextures = unsafe extern "system" fn(i32, *const u32);
type GlReadBuffer = unsafe extern "system" fn(u32);
type GlDrawBuffer = unsafe extern "system" fn(u32);
type GlDisable = unsafe extern "system" fn(u32);
type GlColorMask = unsafe extern "system" fn(u8, u8, u8, u8);

struct GlFns {
    gen_framebuffers: GlGenFramebuffers,
    bind_framebuffer: GlBindFramebuffer,
    framebuffer_texture_2d: GlFramebufferTexture2D,
    check_framebuffer_status: GlCheckFramebufferStatus,
    delete_framebuffers: GlDeleteFramebuffers,
    blit_framebuffer: GlBlitFramebuffer,
    gen_textures: GlGenTextures,
    bind_texture: GlBindTexture,
    tex_image_2d: GlTexImage2D,
    tex_parameter_i32: GlTexParameteri,
    delete_textures: GlDeleteTextures,
    read_buffer: Option<GlReadBuffer>,
    draw_buffer: Option<GlDrawBuffer>,
    disable: GlDisable,
    color_mask: GlColorMask,
}

fn load_fn<T: Copy>(loader: &dyn Fn(&str) -> GlProc, name: &str) -> Option<T> {
    let pointer = loader(name);
    if pointer.is_null() {
        return None;
    }
    // Function pointers and data pointers have the same size on the supported
    // targets (Windows x64 / Linux x64). The loader has already validated that
    // `pointer` is non-null and points at the requested GL entry point.
    Some(unsafe { std::mem::transmute_copy(&pointer) })
}

impl GlFns {
    fn load(loader: &dyn Fn(&str) -> GlProc) -> Option<Self> {
        Some(Self {
            gen_framebuffers: load_fn(loader, "glGenFramebuffers")?,
            bind_framebuffer: load_fn(loader, "glBindFramebuffer")?,
            framebuffer_texture_2d: load_fn(loader, "glFramebufferTexture2D")?,
            check_framebuffer_status: load_fn(loader, "glCheckFramebufferStatus")?,
            delete_framebuffers: load_fn(loader, "glDeleteFramebuffers")?,
            blit_framebuffer: load_fn(loader, "glBlitFramebuffer")?,
            gen_textures: load_fn(loader, "glGenTextures")?,
            bind_texture: load_fn(loader, "glBindTexture")?,
            tex_image_2d: load_fn(loader, "glTexImage2D")?,
            tex_parameter_i32: load_fn(loader, "glTexParameteri")?,
            delete_textures: load_fn(loader, "glDeleteTextures")?,
            read_buffer: load_fn(loader, "glReadBuffer"),
            draw_buffer: load_fn(loader, "glDrawBuffer"),
            disable: load_fn(loader, "glDisable")?,
            color_mask: load_fn(loader, "glColorMask")?,
        })
    }
}

/// Offscreen FBO holder. Create only while the target GL context is current
/// and call [`GlStage::dispose`] with that same context current.
pub struct GlStage {
    fns: GlFns,
    fbo: u32,
    texture: u32,
    width: i32,
    height: i32,
}

impl GlStage {
    pub fn new(loader: &dyn Fn(&str) -> GlProc) -> Option<Self> {
        Some(Self {
            fns: GlFns::load(loader)?,
            fbo: 0,
            texture: 0,
            width: 0,
            height: 0,
        })
    }

    /// Renders the current libmpv frame at `percent` of the viewport into
    /// `context`, then blits it up to fill the whole default framebuffer.
    pub fn render(
        &mut self,
        context: &RenderContext<'_>,
        viewport_width: i32,
        viewport_height: i32,
        percent: u8,
    ) -> Result<(), String> {
        let viewport_width = viewport_width.max(1);
        let viewport_height = viewport_height.max(1);
        let (render_width, render_height) =
            preview::render_size(viewport_width as u32, viewport_height as u32, percent);
        let render_width = render_width as i32;
        let render_height = render_height as i32;

        if self.fbo == 0 || self.width != render_width || self.height != render_height {
            self.recreate(render_width, render_height)?;
        }

        // libmpv writes FBO rows bottom-up; requesting FLIP_Y makes the FBO
        // upright for the straight glBlitFramebuffer present below. (Without
        // it, the texture presents upside-down.)
        context
            .render::<()>(self.fbo as i32, render_width, render_height, true)
            .map_err(|error| format!("libmpv render failed: {error}"))?;

        unsafe {
            // libmpv leaves its own GL state behind; restore the minimal state
            // needed for a full-viewport blit.
            (self.fns.bind_framebuffer)(GL_FRAMEBUFFER, 0);
            (self.fns.disable)(GL_SCISSOR_TEST);
            (self.fns.disable)(GL_FRAMEBUFFER_SRGB);
            (self.fns.color_mask)(1, 1, 1, 1);

            (self.fns.bind_framebuffer)(GL_READ_FRAMEBUFFER, self.fbo);
            if let Some(read_buffer) = self.fns.read_buffer {
                read_buffer(GL_COLOR_ATTACHMENT0);
            }
            (self.fns.bind_framebuffer)(GL_DRAW_FRAMEBUFFER, 0);
            if let Some(draw_buffer) = self.fns.draw_buffer {
                draw_buffer(GL_BACK);
            }
            (self.fns.blit_framebuffer)(
                0,
                0,
                render_width,
                render_height,
                0,
                0,
                viewport_width,
                viewport_height,
                GL_COLOR_BUFFER_BIT,
                GL_LINEAR,
            );
            (self.fns.bind_framebuffer)(GL_FRAMEBUFFER, 0);
        }

        Ok(())
    }

    /// Deletes the FBO and its texture. The GL context must be current.
    pub fn dispose(&mut self) {
        unsafe {
            if self.fbo != 0 {
                (self.fns.delete_framebuffers)(1, &self.fbo);
            }
            if self.texture != 0 {
                (self.fns.delete_textures)(1, &self.texture);
            }
        }
        self.fbo = 0;
        self.texture = 0;
        self.width = 0;
        self.height = 0;
    }

    fn recreate(&mut self, width: i32, height: i32) -> Result<(), String> {
        self.dispose();
        unsafe {
            let mut texture = 0u32;
            (self.fns.gen_textures)(1, &mut texture);
            (self.fns.bind_texture)(GL_TEXTURE_2D, texture);
            (self.fns.tex_parameter_i32)(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR as i32);
            (self.fns.tex_parameter_i32)(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR as i32);
            (self.fns.tex_parameter_i32)(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
            (self.fns.tex_parameter_i32)(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
            (self.fns.tex_image_2d)(
                GL_TEXTURE_2D,
                0,
                GL_RGBA8,
                width,
                height,
                0,
                GL_RGBA,
                GL_UNSIGNED_BYTE,
                std::ptr::null(),
            );

            let mut fbo = 0u32;
            (self.fns.gen_framebuffers)(1, &mut fbo);
            (self.fns.bind_framebuffer)(GL_FRAMEBUFFER, fbo);
            (self.fns.framebuffer_texture_2d)(
                GL_FRAMEBUFFER,
                GL_COLOR_ATTACHMENT0,
                GL_TEXTURE_2D,
                texture,
                0,
            );
            let status = (self.fns.check_framebuffer_status)(GL_FRAMEBUFFER);
            (self.fns.bind_framebuffer)(GL_FRAMEBUFFER, 0);
            (self.fns.bind_texture)(GL_TEXTURE_2D, 0);

            if status != GL_FRAMEBUFFER_COMPLETE {
                (self.fns.delete_framebuffers)(1, &fbo);
                (self.fns.delete_textures)(1, &texture);
                return Err(format!("preview framebuffer is incomplete (0x{status:x})"));
            }

            self.fbo = fbo;
            self.texture = texture;
            self.width = width;
            self.height = height;
        }
        Ok(())
    }
}
