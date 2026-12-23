//! A second copy of Rahle signals the first one to come forward, through a named
//! Windows event. macOS does that by itself when the app is opened again.

use std::path::Path;

#[cfg(windows)]
fn event_name(dir: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;

    // The same folder can be spelled in several ways. A backslash would mean a
    // namespace in the name.
    let dir = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let mut name: Vec<u16> = "Local\\Rahle ".encode_utf16().collect();
    name.extend(dir.as_os_str().encode_wide().map(|c| {
        if c == u16::from(b'\\') {
            u16::from(b'/')
        } else {
            c
        }
    }));
    name.push(0);
    name
}

/// Calls `wake` whenever another copy on the same data folder signals.
#[cfg(windows)]
pub fn listen(dir: &Path, wake: impl Fn() + Send + 'static) {
    use windows_sys::Win32::Foundation::WAIT_OBJECT_0;
    use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject, INFINITE};

    let name = event_name(dir);
    std::thread::spawn(move || {
        // SAFETY: `name` is zero-terminated and outlives the call. The event resets itself.
        let event = unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) };
        if event.is_null() {
            let error = std::io::Error::last_os_error();
            eprintln!("could not listen for a second copy: {error}");
            return;
        }
        // SAFETY: the handle is never closed, so it stays valid while the thread runs.
        while unsafe { WaitForSingleObject(event, INFINITE) } == WAIT_OBJECT_0 {
            wake();
        }
    });
}

#[cfg(windows)]
pub fn signal(dir: &Path) {
    use windows_sys::Win32::System::Threading::{OpenEventW, SetEvent, EVENT_MODIFY_STATE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY};

    let name = event_name(dir);
    // SAFETY: `name` is zero-terminated and outlives the call, and the handle is only
    // used when it is valid.
    unsafe {
        let event = OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr());
        if !event.is_null() {
            // Only the process the user just started may hand on the right to come forward.
            AllowSetForegroundWindow(ASFW_ANY);
            SetEvent(event);
        }
    }
}

#[cfg(not(windows))]
pub fn listen(_dir: &Path, _wake: impl Fn() + Send + 'static) {}

#[cfg(not(windows))]
pub fn signal(_dir: &Path) {}
