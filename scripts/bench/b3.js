'use strict';
// B3: 3 bots join, Paper is hard-killed and restarted, time until all 3 have rejoined (limit 60 s after server-up).
const c = require('./common'), fs = require('fs');
(async () => {
  const N = 3, call = await c.api();
  for (let i = 0; i < N; i++) await c.addBot(call, `B3n_${i}`);
  for (let i = 0; i < 90 && c.joinedCount('B3n_') < N; i++) await c.sleep(1000);
  if (c.joinedCount('B3n_') < N) { console.log(JSON.stringify({ test: 'B3', ok: false, why: 'initial join timeout' })); process.exit(1); }
  c.execSync('pkill -f "[p]aper.jar" || true'); await c.sleep(5000); const tKill = Date.now(); fs.rmSync(c.LOG, { force: true });
  c.execSync(`cd /tmp/mc && (setsid nohup bash -c 'tail -f in.fifo | java -Xmx1G -jar paper.jar --nogui > log.txt 2>&1' >/dev/null 2>&1 &)`);
  for (let i = 0; i < 120 && !/Done \(/.test(c.log()); i++) await c.sleep(1000);
  const tUp = Date.now(); for (let i = 0; i < 120 && c.joinedCount('B3n_') < N; i++) await c.sleep(1000);
  const rejoined = c.joinedCount('B3n_'), dt = (Date.now() - tUp) / 1000;
  const r = { test: 'B3', bots: N, rejoined, server_restart_s: +((tUp - tKill) / 1000).toFixed(1), rejoin_s_after_server_up: +dt.toFixed(1), ok: rejoined >= N && dt <= 60 };
  console.log(JSON.stringify(r)); fs.mkdirSync('bench-out', { recursive: true }); fs.writeFileSync('bench-out/b3.json', JSON.stringify(r)); process.exit(r.ok ? 0 : 1);
})();
