// One pass through the things only the real window can show: first run,
// a task, the timer, and data surviving a restart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { exePath, launch, removeDir, scratchDir } from './app.mjs';

test('first run, a task, the timer, and a restart', { skip: process.platform !== 'win32' && 'needs WebView2', timeout: 180_000 }, async (t) => {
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
    assert.equal((await app.snapshot()).settings.setup_done, true);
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
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the timer to run');
    assert.equal(await app.page(`return document.documentElement.dataset.lists;`), 'off', 'lists step aside during focus');
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'paused';`, 'the timer to pause');
    assert.equal(await status(), 'paused');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
    assert.equal(await status(), 'idle');
  });

  await t.test('lists step aside while a break runs and come back when it is reset', async () => {
    const lists = () => app.page(`return document.documentElement.dataset.lists;`);
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the timer to run');
    await app.click('#btn-skip');
    await app.until(`return document.documentElement.dataset.phase !== 'focus';`, 'the break to come up');
    await app.click('#btn-main');
    await app.until(`return document.documentElement.dataset.status === 'running';`, 'the break to run');
    assert.equal(await lists(), 'off');
    // The controls move while the lists slide away; a click aimed mid-move misses.
    await app.until(`const top = () => document.querySelector('#btn-reset').getBoundingClientRect().y; const before = top(); await new Promise((r) => setTimeout(r, 150)); return before === top();`, 'the board to settle');
    await app.click('#btn-reset');
    await app.until(`return document.documentElement.dataset.status === 'idle';`, 'the timer to reset');
    assert.equal(await lists(), 'on');
  });

  await t.test('tasks and settings survive a restart', async () => {
    await app.close();
    app = await launch(options);
    const after = await app.snapshot();
    assert.equal(after.tasks.length, 1);
    assert.equal(after.tasks[0].title, 'Türev alıştırmaları');
    assert.equal(after.settings.setup_done, true);
    assert.equal(await app.page(`return document.querySelector('#setup').hidden;`), true);
  });
});
