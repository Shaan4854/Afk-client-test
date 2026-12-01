'use strict';
// Phase 2: Microsoft device-code login. Needs internet (asks Microsoft for a device code; nobody approves it).
// Expects the bot log to show the code + link and the session status to carry msa.{code,uri}.
process.env.AFK_DATA = require('fs').mkdtempSync('/tmp/afkm-');
const db = require('../src/manager/db'), S = require('../src/manager/sessions');
const b = db.create({ host: '127.0.0.1', port: 25565, username: 'msa-test@example.com', version: '1.21.8', auth: 'microsoft' });
const s = S.get(b.id);
let line = null;
s.on('log', (l) => l.forEach((e) => { if (/\[MSA\] Open/.test(e.msg)) line = e.msg; }));
s.start();
const t = setInterval(async () => {
  const m = s.status && s.status.msa;
  if (line && m) {
    clearInterval(t);
    const ok = /microsoft\.com\/link|login\.live\.com|microsoft\.com/.test(m.uri) && /^[A-Z0-9]{6,12}$/.test(m.code);
    console.log(ok ? '[PASS] MSA device code surfaced: ' + m.uri : '[FAIL] bad msa payload ' + JSON.stringify(m));
    await S.stopAllAndWait(); process.exit(ok ? 0 : 1);
  }
}, 500);
setTimeout(async () => { console.error('[FAIL] no device code within 40s. log line: ' + line); await S.stopAllAndWait(); process.exit(1); }, 40000);
