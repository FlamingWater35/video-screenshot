//! Native playback engine (embedded libmpv).

pub mod capture;
mod player;

pub use player::MpvEngine;
