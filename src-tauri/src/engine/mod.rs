//! Native playback engine (embedded libmpv).

pub mod capture;
mod player;
pub mod preview;

pub use player::MpvEngine;
