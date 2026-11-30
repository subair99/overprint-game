// One-off: wires Step 5 into devvit.json and src/server/index.ts. Safe to run twice.
import { readFileSync, writeFileSync } from 'node:fs';

const cfgPath = 'devvit.json';
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
cfg.scheduler ??= {};
cfg.scheduler.tasks ??= {};
cfg.scheduler.tasks['daily-press'] = { endpoint: '/internal/scheduler/daily', cron: '0 0 * * *' };
cfg.menu ??= {};
cfg.menu.items ??= [];
if (!cfg.menu.items.some((i) => i.endpoint === '/internal/scheduler/run-now')) {
  cfg.menu.items.push({
    label: 'Run the daily job now',
    description: "Post today's proof if missing and add yesterday's Press Report",
    location: 'subreddit',
    forUserType: 'moderator',
    endpoint: '/internal/scheduler/run-now',
  });
}
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
console.log('devvit.json: scheduler and menu item set');

const idxPath = 'src/server/index.ts';
let idx = readFileSync(idxPath, 'utf8');
if (!idx.includes("from './routes/scheduler'")) {
  const imp = idx.match(/^import .*from '\.\/routes\/triggers';?\s*$/m);
  const mount = idx.match(/^(\s*)(\w+)\.route\('\/triggers',.*$/m);
  if (!imp || !mount) {
    console.error('index.ts: could not find the triggers import/route. Add these two lines by hand:');
    console.error("  import { scheduler } from './routes/scheduler';");
    console.error("  internal.route('/scheduler', scheduler);");
    process.exit(1);
  }
  idx = idx.replace(imp[0], `${imp[0]}\nimport { scheduler } from './routes/scheduler';`);
  idx = idx.replace(mount[0], `${mount[0]}\n${mount[1]}${mount[2]}.route('/scheduler', scheduler);`);
  writeFileSync(idxPath, idx);
  console.log('index.ts: scheduler route mounted');
} else {
  console.log('index.ts: already mounted');
}
