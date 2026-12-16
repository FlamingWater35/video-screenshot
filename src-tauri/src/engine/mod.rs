//! Native playback engine (embedded libmpv).

pub mod capture;
pub mod performance;
mod player;

pub use player::MpvEngine;
