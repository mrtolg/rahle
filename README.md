# Rahle

[![CI](https://github.com/mrtolg/rahle/actions/workflows/ci.yml/badge.svg)](https://github.com/mrtolg/rahle/actions/workflows/ci.yml)

A clock to leave open on the side monitor while you study. Next to the time it keeps a focus timer, today's tasks, exam countdowns and a ruler of the day that fills in as you work. The interface is in Turkish. A *rahle* is the low wooden stand a book rests on.

![The board in dark mode, with a focus session running](docs/pano.png)

Rahle is a Tauri app: the timer, statistics and storage are plain Rust, and the window is HTML, CSS and JavaScript with no framework and no build step. It runs on Windows and macOS.

## What it does

- Shows the time on one of four clock faces (plain, flip, rolling digits, or written out in words), in light or dark, with six accent colours.
- Runs a focus timer. Pick a ready-made plan (25/5, 50/10, 90/20 or 15/3), set your own lengths, or use flow mode, which counts up and, when you finish, starts a break a fifth as long as the time you worked. The timer stores end times, not a countdown, so it stays right when the computer sleeps.
- Keeps today's tasks. Type `Türev alıştırmaları @Matematik` to give a task a subject; a session started on a task counts toward both.
- Counts down to exams. Give an exam a target number of hours and Rahle tells you how much a day that comes to and how far along you are today. It counts the tasks whose subject is the exam's name, so call the exam `Matematik` if the tasks say `@Matematik`.
- Draws the day as a ruler along the bottom: finished sessions, the session in progress and where it will end, and today's exams.
- Leaves only the clock on screen while a focus session runs. Move the pointer and everything else comes back for a moment.
- Plays recordings of rain, a wood fire, a stream, waves, wind, birds, crickets, a café or a train, or brown and pink noise generated in the app. The recordings are public domain; [CREDITS.md](ui/sounds/CREDITS.md) says where each one comes from.
- Keeps a study log: each day's sessions with their times, tasks and subjects, week by week.
- Comments on the log with a handful of fixed rules, for example when an exam is getting less time than it needs, or when you have worked for long without a break. The rules run on the computer; no AI service is involved.
- Takes a note when something crosses your mind mid-session, and lists the notes at the break.
- Asks whether you were still working when you come back after ten minutes without keyboard or mouse input, instead of pausing on its own. Reading from a book looks the same as being away. If you were not, only that time comes out of the log.
- Shrinks to a small always-on-top strip with the time and the time left.
- Walks through the look, the plan, and notifications and sound on first run.

Everything is stored on the computer, in `%APPDATA%\app.rahle.clock` on Windows and `~/Library/Application Support/app.rahle.clock` on macOS. There is no account, and the app makes no network requests.

![The day ruler](docs/cetvel.png)

![The board in light mode](docs/pano-acik.png)

## Install

The Windows installer (`.exe`) and the Mac disk image (`.dmg`) are on the [download page](https://mrtolg.github.io/rahle/) and under [Releases](https://github.com/mrtolg/rahle/releases/latest). They are built by the [Build installers](.github/workflows/build.yml) workflow, which runs on a version tag such as `v0.1.0` and drafts a release with both files.

Windows needs the WebView2 runtime. Windows 11 has it, and the installer fetches it on Windows 10 if it is missing.

macOS needs version 14.5 or later. The Mac build is signed ad hoc and not notarised, because notarising needs a paid Apple Developer account. macOS will refuse to open it the first time; allow it under System Settings → Privacy & Security → Open Anyway, or clear the quarantine flag:

```sh
xattr -dr com.apple.quarantine /Applications/Rahle.app
```

The Mac build is compiled and started in CI, which also takes a picture of it:

![Rahle on the macOS runner](docs/mac.png)

Nobody has used it on a real Mac yet, so the mini window, full screen, sound and notifications are untested there.

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Start or pause |
| S | End the session, or skip the break |
| R | Reset |
| T, D | New task, new exam |
| G | Show or hide tasks and exams |
| N | Note |
| Y | Change the clock face |
| I | Study log |
| H | Only the clock during focus, on or off |
| A | Sounds |
| ↑, ↓ | Sound level |
| M, F | Mini window, full screen |
| , | Settings |
| Ctrl+Alt+P | Start or pause from any app |
| Ctrl+Alt+N | Note from any app |

On a Mac the last two are ⌃⌥P and ⌃⌥N.

## Build from source

You need Rust (stable), Node 22 or later, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
npm install
npm run dev      # run the app
npm run build    # build the installer for this system
```

## Tests

```sh
npm test             # Rust core and the DOM-free JavaScript
npm run test:e2e     # starts the real window on scratch data (Windows only, not part of CI)
```

[docs/TESTING.md](docs/TESTING.md) says what each layer covers and what is still checked by hand.

## Layout

| Path | What is in it |
| --- | --- |
| `crates/core` | Timer state machine, statistics, storage. No Tauri; the current time is passed in, so tests need no clock. |
| `src-tauri` | The shell: commands, the scheduler thread, window modes, tray, global shortcuts, idle detection. |
| `ui` | The window. ES modules loaded as they are; `js/mock.js` stands in for the backend so the page also opens in a browser. |
| `contract` | Default settings, menu values and remarks that both the Rust and the JavaScript tests are checked against, and data files as earlier versions wrote them. |
| `tests/e2e` | The smoke test, a sample-data writer and the script that takes the screenshots in `docs`. |

## License

The source is available under the [PolyForm Strict License 1.0.0](LICENSE): noncommercial use only, and no redistribution or modified versions.
