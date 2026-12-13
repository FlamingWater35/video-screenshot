//! Application-wide error type.
//!
//! Every error that can cross the IPC boundary is serialized as a
//! `{ code, message }` object so the React layer can react to the code and
//! show the message. The mapping lives here and only here.

use std::io;

use libmpv2::Error as MpvError;
use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("{0}")]
    Engine(String),

    #[error("{0}")]
    InvalidArgument(String),

    #[error(transparent)]
    Io(#[from] io::Error),

    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Engine(_) => "engine",
            Self::InvalidArgument(_) => "invalid-argument",
            Self::Io(_) => "io",
            Self::Internal(_) => "internal",
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::InvalidArgument(message.into())
    }
}

impl From<MpvError> for AppError {
    fn from(error: MpvError) -> Self {
        Self::Engine(error.to_string())
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut state = serializer.serialize_struct("PlayerError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}
