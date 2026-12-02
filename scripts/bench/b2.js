'use strict';
// B2: swarm bench N=1/5/10/20, 5 s settle after all joined, 20 s sample, one fresh manager process per N. Same protocol as PARITY.md.
const c = require('./common'), fs = require('fs');
(async () => {
  const N = +process.argv[2]; const call = await c.api(); await c.sleep(2000);
  const idle = c.tree(); const t0 = c.joinedCount('B2n' + N + '_');
  for (let i = 0; i < N; i++) { await c.addBot(call, `B2n${N}_${i}`); await c.sleep(1200); }
  for (let i = 0; i < 120 && c.joinedCount('B2n' + N + '_') - t0 < N; i++) await c.sleep(1000);
  const up = c.joinedCount('B2n' + N + '_') - t0; await c.sleep(5000);
  const a = c.tree(); await c.sleep(20000); const b = c.tree();
  const r = { test: 'B2', bots: N, joined: up, idle_manager_mb: +idle.rssMB.toFixed(1), rss_total_mb: +b.rssMB.toFixed(1), rss_per_bot_mb: +((b.rssMB - idle.rssMB) / N).toFixed(1), cpu_pct_of_one_core: +(((b.ticks - a.ticks) / c.HZ / 20) * 100).toFixed(1) };
  console.log(JSON.stringify(r)); fs.mkdirSync('bench-out', { recursive: true }); fs.appendFileSync('bench-out/b2.jsonl', JSON.stringify(r) + '\n'); process.exit(up === N ? 0 : 1);
})();
