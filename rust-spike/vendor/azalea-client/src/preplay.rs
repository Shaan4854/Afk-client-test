//! Pre-play progress notes for the web UI console.
//!
//! Everything before the Play state (handshake, login, configuration) is
//! invisible to azalea's Event stream, so a stall there looks like a silent
//! hang. Key pre-play steps push one short line here; the app drains it into
//! the per-bot console. Lines are plain text, "<username>: ..." where the
//! username is known.

use std::sync::Mutex;

static LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn note(line: String) {
    let mut v = LINES.lock().unwrap();
    if v.len() >= 200 {
        v.remove(0);
    }
    v.push(line);
}

/// Take all pending lines (oldest first).
pub fn drain() -> Vec<String> {
    std::mem::take(&mut *LINES.lock().unwrap())
}
