//! Native surface embedding, one module per target OS.

#[cfg(target_os = "linux")]
pub mod linux;

#[cfg(target_os = "windows")]
pub mod windows;

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub mod unsupported;

#[cfg(target_os = "windows")]
pub use windows::{attach, set_bounds, set_cursor_hidden, set_overlays, set_visible, teardown};

#[cfg(target_os = "linux")]
pub use linux::{attach, set_bounds, set_cursor_hidden, set_overlays, set_visible, teardown};

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub use unsupported::{attach, set_bounds, set_cursor_hidden, set_overlays, set_visible, teardown};
