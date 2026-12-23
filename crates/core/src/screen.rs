use serde::{Deserialize, Serialize};

/// In physical pixels.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

const TITLE_BAR: u32 = 40;

/// How far two stretches overlap; negative when they are apart.
fn overlap(a: i32, a_len: u32, b: i32, b_len: u32) -> i64 {
    let end = |start: i32, len: u32| i64::from(start) + i64::from(len);
    end(a, a_len).min(end(b, b_len)) - i64::from(a.max(b))
}

/// Whether enough of the window's title bar is on a monitor to see it and drag it.
pub fn reachable(window: Rect, monitors: &[Rect]) -> bool {
    monitors.iter().any(|m| {
        overlap(window.x, window.w, m.x, m.w) >= 100
            // Half of it will do: a maximised window hangs over the edges by its borders.
            && overlap(window.y, TITLE_BAR, m.y, m.h) >= i64::from(TITLE_BAR / 2)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAIN: Rect = rect(0, 0, 1920, 1080);
    const LEFT: Rect = rect(-2560, 0, 2560, 1600);

    const fn rect(x: i32, y: i32, w: u32, h: u32) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn a_window_on_any_monitor_is_reachable() {
        assert!(reachable(rect(100, 100, 1100, 720), &[MAIN]));
        assert!(reachable(rect(-2400, 200, 1100, 720), &[MAIN, LEFT]));
        // Across both, and hanging out at the bottom right.
        assert!(reachable(rect(-500, 100, 1100, 720), &[MAIN, LEFT]));
        assert!(reachable(rect(1800, 1000, 1100, 720), &[MAIN]));
    }

    #[test]
    fn a_window_on_an_unplugged_monitor_is_not() {
        assert!(!reachable(rect(-2400, 200, 1100, 720), &[MAIN]));
        assert!(!reachable(rect(100, 100, 1100, 720), &[]));
    }

    #[test]
    fn a_sliver_or_a_hidden_title_bar_is_not_enough() {
        assert!(!reachable(rect(1850, 100, 1100, 720), &[MAIN]));
        assert!(!reachable(rect(100, 1070, 1100, 720), &[MAIN]));
        assert!(!reachable(rect(100, -200, 1100, 720), &[MAIN]));
    }

    #[test]
    fn a_maximised_window_hangs_over_every_edge_and_is_reachable() {
        // Windows places it outside by the width of its borders, 14 px at 200 %.
        assert!(reachable(rect(-14, -14, 1920, 1080), &[MAIN]));
    }

    #[test]
    fn a_minimised_window_is_not() {
        assert!(!reachable(rect(-32_000, -32_000, 340, 96), &[MAIN, LEFT]));
    }
}
