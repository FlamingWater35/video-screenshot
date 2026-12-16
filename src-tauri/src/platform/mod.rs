//! Native surface embedding, one module per target OS.

#[cfg(any(target_os = "windows", target_os = "linux"))]
mod gl_stage;

#[cfg(target_os = "linux")]
pub mod linux;

#[cfg(target_os = "windows")]
pub mod windows;

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub mod unsupported;

#[cfg(target_os = "windows")]
pub use windows::{attach, refresh_preview, set_bounds, teardown};

#[cfg(target_os = "linux")]
pub use linux::{attach, refresh_preview, set_bounds, teardown};

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub use unsupported::{attach, refresh_preview, set_bounds, teardown};
