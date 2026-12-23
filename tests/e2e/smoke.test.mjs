// One pass through the things only the real window can show: first run, a task,
// the timer, quiet focus, sounds, the study log, and data surviving a restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exePath, launch, launchAgain, removeDir, scratchDir } from './app.mjs';

test('the app from first run to restart', { skip: process.platform !== 'win32' && 'needs WebView2', timeout: 180_000 }, async (t) => {
  const options = { exe: exePath(), dataDir: scratchDir('data'), profileDir: scratchDir('profile') };
  let app = await launch(options);
  t.after(async () => {
    await app.close();
    removeDir(options.dataDir);
    removeDir(options.profileDir);
  });

  // Nothing below may run against real data, so this comes before any change.
  const fresh = await app.snapshot();
  assert.deepEqual([fresh.tasks, fresh.deadlines], [[], []], 'the app must start from the empty scratch folder');

  await t.test('a fresh install opens the setup over the board', async () => {
    assert.equal(fresh.settings.setup_done, false);
    assert.equal(await app.page(`return document.querySelector('#setup').hidden;`), false);
    assert.equal(await app.page(`return document.querySelector('#app').inert;`), true);
  });

  await t.test('skipping the setup reveals the board and is remembered', async () => {
    await app.click('#setup-skip');
    await app.until(`return document.querySelector('#setup').hidden;`, 'the setup to close');
    const { settings } = await app.snapshot();
    assert.equal(settings.setup_done, true);
    // The test sends no real input, so the idle check would step in on a computer nobody is using.
    await app.page(`await window.__TAURI__.core.invoke('settings_update', { settings: ${JSON.stringify({ ...settings, idle_check: false })} });`);
    assert.equal(existsSync(join(options.dataDir, 'state.json')), true);
  });

  await t.test('a task typed into the form lands in the list with its subject', async () => {
    await app.click('#btn-task-add');
    await app.type('Türev alıştırmaları @Matematik');
    await app.pressEnter();
    await app.until(`return document.querySelectorAll('#task-list li').length === 1;`, 'the task row');
    const [task] = (await app.snapshot()).tasks;
    assert.deepEqual([task.title, task.subject, task.done], ['Türev alıştırmaları', 'Matematik', false]);
  });

  await t.test('the main button starts and pauses, reset returns to rest', async () => {
    const status = async () => (await app.snapshot()).timer.status;
    await app.click('#task-list .pick');
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the timer to run');
    assert.equal(await app.page(`return document.documentElement.dataset.lists;`), 'off', 'lists step aside during focus');
    // Stretches under a second are not logged.
    await app.page(`await new Promise((r) => setTimeout(r, 1200));`);
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'paused';`, 'the timer to pause');
    assert.equal(await status(), 'paused');
    assert.equal((await app.snapshot()).today.spans.length, 1, 'a pause logs the stretch before it');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
    assert.equal(await status(), 'idle');
  });

  await t.test('nothing lies over a button, whatever the clock face, the list and the window size', async () => {
    const { settings } = await app.snapshot();
    const save = (over) => app.page(`await window.__TAURI__.core.invoke('settings_update', { settings: ${JSON.stringify({ ...settings, ...over })} });`);
    const coveredButtons = `
      await new Promise((r) => setTimeout(r, 250));
      const at = (b, share) => { const r = b.getBoundingClientRect(); return [r.x + r.width * share, r.y + r.height / 2]; };
      return [...document.querySelectorAll('#board button')]
        .filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && at(b, 0.5)[1] < innerHeight)
        .filter((b) => [0.1, 0.5, 0.9].some((share) => document.elementFromPoint(...at(b, share))?.closest('button') !== b))
        .map((b) => b.id || b.className);`;
    const covered = [];
    const added = [];
    // The size of the clock follows the room that the list leaves.
    for (const more of [0, 2, 4]) {
      added.push(...await app.page(`
        const invoke = window.__TAURI__.core.invoke;
        const ids = async () => (await invoke('get_snapshot')).tasks.map((t) => t.id);
        const before = await ids();
        for (let i = 0; i < ${more}; i++) await invoke('task_add', { title: 'Tekrar', subject: null });
        return (await ids()).filter((id) => !before.includes(id));`));
      for (const clock_face of ['plain', 'flip', 'roll', 'words']) {
        await save({ clock_face, sound: 'brown', volume: 0 });
        for (const [width, height] of [[1100, 720], [1600, 620], [640, 900]]) {
          await app.resize(width, height);
          const names = await app.page(coveredButtons);
          if (names.length) covered.push(`${clock_face}, ${width}x${height}, ${added.length + 1} tasks: ${names}`);
        }
      }
    }
    await app.resize();
    await save({});
    await app.page(`for (const id of ${JSON.stringify(added)}) await window.__TAURI__.core.invoke('task_remove', { id });`);
    assert.deepEqual(covered, []);
  });

  await t.test('quiet focus leaves only the clock, and the pointer brings the rest back', async () => {
    const shown = `[...document.querySelectorAll('#board > *, .hero > *')].filter((e) => !e.classList.contains('sr') && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().height > 0).map((e) => e.id || e.className)`;
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.quiet === 'on';`, 'the timer to run');
    await app.until(`return getComputedStyle(document.querySelector('.status')).visibility === 'hidden';`, 'the controls to fade');
    const left = await app.page(`await new Promise((r) => setTimeout(r, 400)); return ${shown};`);
    assert.deepEqual(left, ['hero', 'readout'], 'nothing but the clock while working');
    await app.move(200, 200);
    await app.move(210, 210);
    await app.until(`return getComputedStyle(document.querySelector('.status')).visibility === 'visible';`, 'the controls to return');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
  });

  await t.test('the idle question names the absence and stays until it is answered', async () => {
    const asked = `return !document.querySelector('#idle-prompt').hidden;`;
    // A real absence would take ten minutes, so the page is handed a snapshot that holds one.
    await app.page(`
      const snap = await window.__TAURI__.core.invoke('get_snapshot');
      const at = (h, m) => new Date().setHours(h, m, 0, 0);
      await window.__TAURI__.event.emit('snapshot', { ...snap, away: [{ from_ms: at(10, 18), to_ms: at(10, 31) }] });`);
    await app.until(asked, 'the question');
    assert.match(await app.page(`return document.querySelector('#idle-text').textContent;`), /10:18 ile 10:31 arasında/);
    await app.page(`
      document.querySelector('#idle-no').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
      await new Promise((r) => setTimeout(r, 300));`);
    assert.equal(await app.page(asked), true, 'a double click answers once');
    await app.click('#idle-yes');
    await app.until(`return document.querySelector('#idle-prompt').hidden;`, 'the question to close');
  });

  await t.test('an open hour menu keeps the arrow keys and Space', async () => {
    const hour = () => app.page(`return document.querySelector('.cal-time select').value;`);
    const before = await app.snapshot();
    await app.click('#btn-dl-add');
    await app.click('#dl-at');
    assert.equal(await hour(), '9');
    await app.click('.cal-time select');
    await app.until(`return document.querySelector('.cal-time select').matches(':open');`, 'the hour menu');
    await app.press('ArrowDown', 40);
    await app.press(' ', 32, ' ', 'Space');
    await app.until(`return document.querySelector('.cal-time select').value === '10';`, 'the next hour to be picked');
    const after = await app.snapshot();
    assert.deepEqual([after.timer.status, after.settings.volume], ['idle', before.settings.volume]);
    for (let i = 0; i < 3; i++) await app.press('Escape', 27);
    await app.until(`return document.querySelector('#dl-form').hidden;`, 'the form to close');
  });

  await t.test('a sound is picked from the panel, decodes, and the arrow keys change its level', async () => {
    await app.click('#btn-sound');
    await app.until(`return document.querySelector('#snd-panel').matches(':popover-open');`, 'the sound panel');
    await app.click('.snd-tile[data-value="fire"]');
    await app.until(`return document.querySelector('#snd-name').textContent.startsWith('Odun');`, 'the fire to be picked');
    assert.equal((await app.snapshot()).settings.sound, 'fire');
    const seconds = await app.page(`
      const data = await (await fetch('sounds/fire.mp3')).arrayBuffer();
      return (await new OfflineAudioContext(2, 48000, 48000).decodeAudioData(data)).duration;`);
    assert.ok(seconds > 76, `the recording is packed with the app (${seconds} s)`);

    await app.press('Escape', 27);
    const { volume } = (await app.snapshot()).settings;
    await app.press('ArrowUp', 38);
    await app.until(`return Math.abs((await window.__TAURI__.core.invoke('get_snapshot')).settings.volume - ${volume} - 0.05) < 0.001;`, 'the new level to be saved');
    await app.click('#btn-sound');
    await app.click('.snd-tile[data-value="off"]');
    await app.until(`return document.querySelector('#snd-name').textContent === 'Ortam sesi kapalı';`, 'the sound to stop');
    await app.press('Escape', 27);
  });

  await t.test('lists step aside while a break runs and come back when it is reset', async () => {
    const lists = () => app.page(`return document.documentElement.dataset.lists;`);
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the timer to run');
    // Ending a session by hand starts its break at once.
    await app.click('#btn-skip');
    await app.until(`const { phase, status } = document.documentElement.dataset; return phase === 'break' && status === 'running';`, 'the break to run');
    assert.equal(await lists(), 'off');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
    assert.equal(await lists(), 'on');
  });

  await t.test('a right click opens no browser menu', async () => {
    const blocked = await app.page(`const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented;`);
    assert.equal(blocked, true);
  });

  await t.test('the study log lists what was done and when', async () => {
    await app.click('#btn-week');
    await app.until(`return document.querySelectorAll('#day-entries li').length > 0;`, 'the study log');
    assert.match(await app.page(`return document.querySelector('#day-entries li').textContent;`), /^\d\d:\d\d–\d\d:\d\dTürev alıştırmalarıMatematik/);
    assert.equal(await app.page(`return document.querySelectorAll('.wk-col').length;`), 7);
    await app.press('Escape', 27);
  });

  await t.test('a second copy hands over to the first and leaves', async () => {
    assert.equal(await launchAgain(options), 0);
    assert.equal((await app.snapshot()).tasks.length, 1, 'the first copy goes on');
  });

  await t.test('closing the window during a session logs it', async () => {
    const before = (await app.snapshot()).today.spans.length;
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the timer to run');
    await app.page(`await new Promise((r) => setTimeout(r, 1500));`);
    assert.equal(await app.quit(), 0);
    app = await launch(options);
    const after = await app.snapshot();
    assert.equal(after.today.spans.length, before + 1);
    assert.equal(after.timer.status, 'paused', 'the rest of the session is still there');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
  });

  await t.test('tasks and settings survive a restart', async () => {
    // Pretend the task was finished yesterday: it has to move from the list to the log.
    await app.click('#task-list .check');
    await app.until(`return (await window.__TAURI__.core.invoke('get_snapshot')).tasks[0].done;`, 'the task to be done');
    await app.close();
    const file = join(options.dataDir, 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    state.tasks[0].done_at_ms -= 24 * 3600e3;
    state.tasks.push({ ...state.tasks[0], id: 900, title: 'İntegral özeti', done: false, done_at_ms: null });
    writeFileSync(file, JSON.stringify(state));
    app = await launch(options);
    const after = await app.snapshot();
    assert.equal(after.tasks.length, 1);
    assert.equal(after.tasks[0].title, 'İntegral özeti');
    const logged = await app.page(`
      const invoke = window.__TAURI__.core.invoke;
      const weeks = await Promise.all([0, 1].map((weeksBack) => invoke('get_history', { weeksBack })));
      return weeks.flatMap((w) => w.week.days).flatMap((d) => d.done);`);
    assert.deepEqual(logged, ['Türev alıştırmaları'], 'a finished task leaves the list but stays in the log');
    assert.equal(after.settings.setup_done, true);
    assert.equal(await app.page(`return document.querySelector('#setup').hidden;`), true);
  });

  await t.test('a question left open is asked again after a restart, and "no" takes the time out', async () => {
    const asked = `return !document.querySelector('#idle-prompt').hidden;`;
    const minutesAgo = (n) => Date.now() - n * 60_000;
    const [from, to] = [minutesAgo(50), minutesAgo(30)];
    const minutesInLog = () => app.page(`
      const invoke = window.__TAURI__.core.invoke;
      const weeks = await Promise.all([0, 1].map((weeksBack) => invoke('get_history', { weeksBack })));
      const entries = weeks.flatMap((w) => w.week.days).flatMap((d) => d.entries);
      const inside = entries.map((e) => Math.min(e.end_ms, ${to}) - Math.max(e.start_ms, ${from}));
      return Math.round(inside.filter((ms) => ms > 0).reduce((a, b) => a + b, 0) / 60000);`);

    await app.close();
    const file = join(options.dataDir, 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8'));
    state.settings.idle_check = true;
    state.idle = { since: null, pending: [{ from_ms: from, to_ms: to }] };
    writeFileSync(file, JSON.stringify(state));
    const session = { start_ms: minutesAgo(60), end_ms: minutesAgo(20), task_id: null, task: null, subject: null };
    appendFileSync(join(options.dataDir, 'sessions.jsonl'), `${JSON.stringify(session)}\n`);

    app = await launch(options);
    await app.until(asked, 'the question');
    assert.equal(await app.quit(), 0);
    app = await launch(options);
    await app.until(asked, 'the question after closing the window');
    assert.equal(await minutesInLog(), 20);
    await app.click('#idle-no');
    await app.until(`return document.querySelector('#idle-prompt').hidden;`, 'the question to close');
    assert.equal(await minutesInLog(), 0);
    await app.close();
    app = await launch(options);
    assert.equal(await minutesInLog(), 0, 'the answer is on disk');
  });
});
