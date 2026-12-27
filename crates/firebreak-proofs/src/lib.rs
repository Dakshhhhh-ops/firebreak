//! Proofs for every input within stated bounds, checked by a machine. What each one says in plain
//! words, for which inputs, and what is not proven: docs/PROOFS.md
//!
//! `cargo kani -p firebreak-proofs -Z stubbing` runs them. Without Kani this crate is empty.
#![cfg(kani)]

mod door;
mod math;
mod rule;
