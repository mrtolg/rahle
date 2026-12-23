use std::path::Path;

use rahle_core::model::WindowMode;
use rahle_core::screen::{reachable, Rect};
use serde::{Deserialize, Serialize};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, WebviewWindow};

const MINI_SIZE: LogicalSize<f64> = LogicalSize::new(340.0, 96.0);
const BOARD_SIZE: LogicalSize<f64> = LogicalSize::new(1100.0, 720.0);
const MINI_MARGIN: i32 = 24;

/// False for a place on a monitor that has been unplugged since.
fn still_reachable(win: &WebviewWindow, place: Rect) -> bool {
    let monitors: Vec<Rect> = win
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| Rect {
            x: m.position().x,
            y: m.position().y,
            w: m.size().width,
            h: m.size().height,
        })
        .collect();
    reachable(place, &monitors)
}

/// Where each mode's window was last left, in physical pixels.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Geometry {
    board: Option<Rect>,
    board_fullscreen: bool,
    mini: Option<(i32, i32)>,
    /// False until the first launch has placed the board.
    placed: bool,
}

impl Geometry {
    pub fn load(dir: &Path) -> Self {
        std::fs::read(dir.join("window.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) {
        // Losing window placement is harmless, so a failed write is only logged.
        let result = serde_json::to_vec(self)
            .map_err(std::io::Error::other)
            .and_then(|bytes| std::fs::write(dir.join("window.json"), bytes));
        if let Err(e) = result {
            eprintln!("could not save window placement: {e}");
        }
    }

    /// Records where the window currently is, for the mode it is in.
    pub fn capture(&mut self, win: &WebviewWindow, mode: WindowMode) {
        let Ok(pos) = win.outer_position() else {
            return;
        };
        match mode {
            WindowMode::Mini => self.mini = Some((pos.x, pos.y)),
            WindowMode::Board => {
                let fullscreen = win.is_fullscreen().unwrap_or(false);
                self.board_fullscreen = fullscreen;
                // A fullscreen window reports the monitor's bounds; keep the
                // windowed bounds from before instead.
                if !fullscreen && !win.is_minimized().unwrap_or(false) {
                    if let Ok(size) = win.inner_size() {
                        self.board = Some(Rect {
                            x: pos.x,
                            y: pos.y,
                            w: size.width,
                            h: size.height,
                        });
                    }
                }
            }
        }
    }

    pub fn apply(&mut self, win: &WebviewWindow, mode: WindowMode) -> tauri::Result<()> {
        match mode {
            WindowMode::Board => self.apply_board(win),
            WindowMode::Mini => self.apply_mini(win),
        }
    }

    fn apply_board(&mut self, win: &WebviewWindow) -> tauri::Result<()> {
        win.set_always_on_top(false)?;
        win.set_skip_taskbar(false)?;
        win.set_decorations(true)?;
        win.set_resizable(true)?;
        if !self.placed {
            self.placed = true;
            self.place_first_time(win)?;
        }
        match self.board.filter(|r| still_reachable(win, *r)) {
            Some(r) => {
                // Moving to a monitor with another scale resizes the window, so the size comes last.
                win.set_position(PhysicalPosition::new(r.x, r.y))?;
                win.set_size(PhysicalSize::new(r.w, r.h))?;
            }
            None => {
                win.set_size(BOARD_SIZE)?;
                win.center()?;
            }
        }
        win.set_fullscreen(self.board_fullscreen)
    }

    /// On a multi-monitor setup the board starts fullscreen on a secondary
    /// monitor, since that is where it is meant to live.
    fn place_first_time(&mut self, win: &WebviewWindow) -> tauri::Result<()> {
        let primary = win.primary_monitor()?;
        let side = win.available_monitors()?.into_iter().find(|m| {
            primary
                .as_ref()
                .is_some_and(|p| m.position() != p.position())
        });
        if let Some(monitor) = side {
            let pos = monitor.position();
            let size = monitor.size();
            self.board = Some(Rect {
                x: pos.x + size.width as i32 / 8,
                y: pos.y + size.height as i32 / 8,
                w: size.width * 3 / 4,
                h: size.height * 3 / 4,
            });
            self.board_fullscreen = true;
        }
        Ok(())
    }

    fn apply_mini(&mut self, win: &WebviewWindow) -> tauri::Result<()> {
        // Read the monitor before leaving fullscreen so the mini window lands
        // on the screen the board was on.
        let monitor = win.current_monitor()?;
        win.set_fullscreen(false)?;
        win.set_decorations(false)?;
        win.set_resizable(false)?;
        win.set_size(MINI_SIZE)?;
        win.set_always_on_top(true)?;
        win.set_skip_taskbar(true)?;

        let saved = self.mini.filter(|&(x, y)| {
            let (w, h) = (MINI_SIZE.width as u32, MINI_SIZE.height as u32);
            still_reachable(win, Rect { x, y, w, h })
        });
        let pos = saved.or_else(|| {
            let m = monitor?;
            let scale = m.scale_factor();
            let (w, h) = (
                (MINI_SIZE.width * scale) as i32,
                (MINI_SIZE.height * scale) as i32,
            );
            Some((
                m.position().x + m.size().width as i32 - w - MINI_MARGIN,
                m.position().y + m.size().height as i32 - h - MINI_MARGIN * 3,
            ))
        });
        if let Some((x, y)) = pos {
            win.set_position(PhysicalPosition::new(x, y))?;
        }
        Ok(())
    }
}
