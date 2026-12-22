// Writes an evening of made-up study data into a folder, for screenshots and for
// trying the app by hand:  node tests/e2e/sample-data.mjs <folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function writeSampleData(dir, { now = Date.now(), settings = {} } = {}) {
  mkdirSync(dir, { recursive: true });
  const tasks = [
    { id: 1, title: 'Lineer cebir, 3. bölüm', subject: 'Lineer cebir', done: false, done_at_ms: null },
    { id: 2, title: 'Fizik problemleri', subject: 'Fizik II', done: false, done_at_ms: null },
    { id: 3, title: 'Olasılık özeti', subject: 'Olasılık', done: true, done_at_ms: now - 3 * HOUR },
  ];
  const deadlines = [
    { id: 4, title: 'Fizik II', at_ms: now + 4 * DAY, target_hours: 12, created_at_ms: now - 6 * DAY },
    { id: 5, title: 'Olasılık', at_ms: now + 11 * DAY, target_hours: null, created_at_ms: now - 6 * DAY },
  ];
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    next_id: 10,
    settings: { setup_done: true, ...settings },
    tasks,
    deadlines,
  }));

  // Minutes before now: [start, end, task].
  const today = [[-170, -145, 1], [-138, -113, 1], [-100, -75, 2], [-66, -58, 2], [-50, -25, 1], [-15, -3, 2]];
  const earlier = [1, 2, 3, 5, 6].flatMap((days) => [[-days * 1440 - 200, -days * 1440 - 200 + 30 * days, 1 + (days % 2)]]);
  const lines = [...earlier, ...today].map(([start, end, task]) => JSON.stringify({
    start_ms: now + start * MIN,
    end_ms: now + end * MIN,
    task_id: task,
    task: tasks.find((t) => t.id === task).title,
    subject: tasks.find((t) => t.id === task).subject,
  }));
  writeFileSync(join(dir, 'sessions.jsonl'), `${lines.join('\n')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('usage: node tests/e2e/sample-data.mjs <folder>');
  writeSampleData(process.argv[2]);
}
