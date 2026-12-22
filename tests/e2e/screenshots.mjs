// Takes the pictures in docs/ from the debug build, with made-up data in a
// scratch folder. Windows only, like the smoke test:  npm run screenshots
import { join } from 'node:path';
import { exePath, launch, removeDir, scratchDir } from './app.mjs';
import { writeSampleData } from './sample-data.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const exe = exePath();

async function shoot(file, { settings, fresh = false, start = false }) {
  const dataDir = scratchDir('data');
  const profileDir = scratchDir('profile');
  if (!fresh) writeSampleData(dataDir, { settings });
  const app = await launch({ exe, dataDir, profileDir });
  try {
    await app.until(
      fresh ? `return !document.querySelector('#setup').hidden;` : `return Boolean(document.querySelector('#dayline .rl-bar'));`,
      fresh ? 'the setup to open' : 'the day ruler to draw',
    );
    if (start) await app.click('#btn-main');
    await sleep(1200);
    await app.screenshot(join('docs', file));
  } finally {
    await app.close();
    removeDir(dataDir);
    removeDir(profileDir);
  }
}

await shoot('pano.png', { settings: { theme: 'dark', accent: 'amber', clock_face: 'flip', lists: 'always', quiet_focus: false }, start: true });
await shoot('pano-acik.png', { settings: { theme: 'light', accent: 'amber', clock_face: 'plain', lists: 'always' } });
await shoot('kurulum.png', { fresh: true });
