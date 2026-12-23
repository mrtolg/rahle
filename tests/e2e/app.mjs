// Starts the debug build against a scratch data folder and drives its window
// over the WebView2 debugging port. Windows only: WKWebView has no such port.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function exePath() {
  const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--no-deps'], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  const exe = join(meta.target_directory, 'debug', 'rahle.exe');
  if (!existsSync(exe)) throw new Error(`${exe} is missing; run "cargo build -p rahle" first`);
  return exe;
}

// The temp folder can come back as a short 8.3 path (RUNNER~1 on CI), which Chromium
// does not accept as a profile folder; realpath gives the long one.
export const scratchDir = (name) => mkdtempSync(join(realpathSync.native(tmpdir()), `rahle-${name}-`));

export function removeDir(dir) {
  // WebView2 lets go of its files a moment after the app is gone.
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    // A leftover scratch folder is not worth failing a test over.
  }
}

/** Launches the app. `dataDir` holds its state; `profileDir` keeps its WebView2 apart from an installed copy. */
export async function launch({ exe, dataDir, profileDir }) {
  // Chromium writes the port it chose on the first line of this file; an old one would mislead.
  const portFile = join(profileDir, 'EBWebView', 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const child = spawn(exe, [], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      RAHLE_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: profileDir,
      // Port 0 lets Chromium pick a free one; a fixed port can be reserved on the machine.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=0',
    },
  });

  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  // WebView2's own processes inherit the pipe and outlive the app, so it has
  // to be closed by hand or Node never exits.
  const stop = () => {
    child.kill();
    child.stderr.destroy();
  };

  // A cold WebView2 on a CI machine can take most of a minute to open its port.
  let socket;
  let seen = 'WebView2 never wrote its debugging port';
  for (let attempt = 0; attempt < 300 && !socket && child.exitCode === null; attempt++) {
    await sleep(200);
    try {
      const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
      seen = `nothing answered on port ${port}`;
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((t) => t.type === 'page');
      seen = `debugging targets: ${JSON.stringify(targets.map((t) => t.type))}`;
      if (page) socket = new WebSocket(page.webSocketDebuggerUrl);
    } catch {
      // The port file isn't written or the port isn't open yet.
    }
  }
  if (!socket) {
    const state = child.exitCode === null ? 'still running' : `exited with code ${child.exitCode}`;
    // Whether WebView2 started at all shows in its profile folder and its processes.
    const profile = `profile folder holds [${readdirSync(profileDir).join(', ')}]`;
    let webviews = '';
    try {
      webviews = execFileSync('tasklist', ['/FI', 'IMAGENAME eq msedgewebview2.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).trim();
    } catch {
      // tasklist is only there to help read a failure.
    }
    stop();
    throw new Error(`the app window never appeared (app ${state}; ${seen}; ${profile})\n${webviews}\n${stderr.slice(-2000)}`);
  }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let lastId = 0;
  const waiting = new Map();
  socket.onmessage = (message) => {
    const reply = JSON.parse(message.data);
    waiting.get(reply.id)?.(reply);
    waiting.delete(reply.id);
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    waiting.set(++lastId, resolve);
    socket.send(JSON.stringify({ id: lastId, method, params }));
  });

  /** Runs the body of an async function in the page and returns its result. */
  async function page(body) {
    const { result } = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'the page threw');
    return result.result.value;
  }

  async function until(body, what) {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await page(body).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  const move = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });

  async function click(selector) {
    // Quiet focus hides the controls until the pointer moves.
    await move(5, 5);
    await move(8, 8);
    // The board glides when the lists come and go; a click aimed mid-move misses, so wait until the target rests.
    const at = await page(`
      const centre = () => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
      let at = centre();
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const now = centre();
        if (now.x === at.x && now.y === at.y) break;
        at = now;
      }
      return at;`);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    }
  }

  const type = (text) => send('Input.insertText', { text });
  const press = async (key, windowsVirtualKeyCode, text, code = key) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, text });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const pressEnter = () => press('Enter', 13, '\r');
  const snapshot = () => page(`return window.__TAURI__.core.invoke('get_snapshot');`);
  /** Lays the page out as in a window of this size; without one it follows the real window again. */
  const resize = (width, height) => (width
    ? send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    : send('Emulation.clearDeviceMetricsOverride'));
  const screenshot = async (file) => {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
  };

  await until(`return Boolean(window.__TAURI__) && document.querySelector('#face').childElementCount > 0;`, 'the board to draw');
  // Chromium drops input until the page has painted once, so a click sent before that vanishes.
  await until(`return performance.getEntriesByType('paint').some((p) => p.name === 'first-contentful-paint');`, 'the first paint');
  await page(`await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));`);

  const gone = new Promise((resolve) => child.once('exit', resolve));

  return {
    page, until, move, click, type, press, pressEnter, snapshot, resize, screenshot,
    /** Ends the process on the spot, as a crash would. */
    async close() {
      socket.close();
      stop();
      await gone;
    },
    /** Closes the window as its close button does, and returns the exit code. */
    async quit() {
      socket.close();
      execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).CloseMainWindow()`]);
      const code = await Promise.race([gone, sleep(15_000).then(() => 'still running')]);
      stop();
      return code;
    },
  };
}

/** Starts the app a second time on the same data folder and returns its exit code. */
export function launchAgain({ exe, dataDir, profileDir }) {
  const child = spawn(exe, [], {
    stdio: 'ignore',
    env: { ...process.env, RAHLE_DATA_DIR: dataDir, WEBVIEW2_USER_DATA_FOLDER: profileDir },
  });
  const gone = new Promise((resolve) => child.once('exit', resolve));
  return Promise.race([gone, sleep(15_000).then(() => { child.kill(); return 'still running'; })]);
}
