# Testing

Most of what can go wrong in Rahle is arithmetic on time: when a phase ends, which day a session belongs to, how much is left before an exam. That logic lives in `crates/core`, which takes the current time as an argument, so nearly all of the tests are fast unit tests there.

## Layers

| Layer | Where | Run with | What it covers |
| --- | --- | --- | --- |
| Core unit tests | `crates/core/src/*.rs` | `cargo test -p rahle-core` | Timer phases, pause and resume, skipping, long breaks, flow mode, a phase that ended while the computer slept, a clock set backwards; day and week totals, sessions across midnight, streaks, exam pace; the study log by week; each remark's threshold from both sides; noticing an absence, also across sleep; reading and writing state, a damaged file, a file another program holds, out-of-range settings |
| Core tests across modules | `crates/core/tests/absences.rs`, `crates/core/tests/old_files.rs` | `cargo test -p rahle-core` | What an answer to the idle question does to the log and to the clock, after a pause, a change of task or a restart; the timer, the idle check and the log in random order, with rules that must always hold (sessions never overlap, no more time is logged than passed); data written by 0.1.1 and 0.1.2 loads whole |
| Contract tests | `crates/core/tests/contract.rs`, `ui/js/contract.test.js` | both commands on either side of this row | The default settings, every menu value and one example each of the snapshot, the study log and the remarks agree between Rust and JavaScript, through the files in `contract/` |
| UI unit tests | `ui/js/*.test.js` | `node --test "ui/js/*.test.js"` | Formatting of durations and dates, study plans, which sound a state change plays, how the timer is read, shortcut keys on a Turkish keyboard, the remarks in words, steps of the sound level, what the sound engine does with quick changes, how the mock backend ends a session, that every sound in the menu has a file longer than its loop and a credit, the day ruler's ticks and labels, colour contrast of the theme tokens |
| End-to-end smoke test | `tests/e2e/smoke.test.mjs` | `npm run test:e2e` | The debug build on a scratch data folder: first run opens the setup, skipping it is remembered, a task is added through the form, start, pause and reset, no button lies under the clock at any size, quiet focus leaves only the clock, the idle question waits for an answer and survives a restart, an open menu keeps its keys, a sound is picked and decoded, the study log names the task, a second copy hands over to the first, closing the window logs the session, and data survives a restart |

`npm test` runs all but the last, and so does CI on every push, along with clippy and a build of the shell on Windows. The end-to-end test is run by hand before a release. It drives the window through WebView2's debugging port, which WKWebView on macOS does not have, and which WebView2 on GitHub's hosted Windows runner never opened in five attempts (the app starts there, but the port file is not written).

The end-to-end test sets `RAHLE_DATA_DIR` and `WEBVIEW2_USER_DATA_FOLDER`, and its first assertion is that the app started empty, so it cannot touch real study data. The window is a real one on the screen: a mouse moved over it, or another window brought to the front, counts as input and can fail a step.

## Coverage

Measured on 23 December 2026 with `cargo llvm-cov -p rahle-core` and `node --test --experimental-test-coverage`:

| Part | Lines |
| --- | --- |
| `crates/core` | 99.9% |
| UI modules without a DOM (`coach`, `cue`, `format`, `keys`, `level`, `options`, `plans`, `ruler`, `timing`, `words`) | 100% |
| `mock`, the stand-in backend | 97% |
| `audio/engine` | 66%; what it sounds like is checked by ear |
| UI modules that build the page | none; the smoke test exercises them |
| `src-tauri` | none; kept thin, and exercised by the smoke test |

The target is 90% of lines for the core. There is no target for the shell or the DOM code: a number there would mostly measure how much of the page a test happened to touch.

## Checked by hand

- Sounds, by ear: the end chime and its pause, resume and reset variants, the generated noise, and each recording, including the point where it loops.
- The notification at the end of a phase, and the "Dene" button in the setup.
- Starting with the computer, the tray menu and the two global shortcuts.
- Window behaviour: mini mode, full screen, and remembering the position on each monitor.
- Coming back after a real absence, and after the computer slept.
- The installer.
- Everything on macOS beyond "it builds and starts": see the note in the README.

## Bugs the tests have found

Writing a test first and watching it fail, or trying a doubt from a code review in one, turned up bugs that had been in the app unnoticed. Among them:

- Pausing at the moment input stopped used `clamp`, which panics when the system clock has been set back. The panic would have poisoned the state lock.
- Changing the focus length before starting left the progress line at zero for most of the phase, because the phase total was cached.
- Page Down on the 31st in the date picker skipped a month.
- Settings read from `state.json` skipped the range checks that settings from the UI go through, so a hand-edited file could ask for a volume of 9.
- Answering "no, I took a break" more than 15 seconds after coming back logged the whole absence as study, because the time it began had already been dropped.
- Closing the app with the idle question open answered it: the hours away went into the log as study.
- "No" after a pause took the time out of the log but left it on the countdown, so the next phase was cut short.
- A second copy crashed instead of handing over to the first, because the window opened before the check for a running copy.
- A log file that a backup program held for a moment at the start counted as an empty log.
- A session was lost for good when the log could not be written at the moment it ended.
- İngilizce and ingilizce were counted as two subjects.
- In a window of the default size the large digits lay over the sound button, and a click on its middle did nothing.

Each has a test that fails without the fix.
