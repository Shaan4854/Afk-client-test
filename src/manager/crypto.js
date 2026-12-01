'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const DATA = process.env.AFK_DATA || path.join(__dirname, '..', '..', 'data');
fs.mkdirSync(DATA, { recursive: true });

function loadOrCreate(file, make) {
  const p = path.join(DATA, file);
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
  const v = make();
  fs.writeFileSync(p, v + '\n', { mode: 0o600 });
  return v;
}
const KEY = Buffer.from(loadOrCreate('secret.key', () => crypto.randomBytes(32).toString('hex')), 'hex');
const ADMIN_TOKEN = process.env.AFK_ADMIN_TOKEN || loadOrCreate('admin-token', () => crypto.randomBytes(18).toString('base64url'));

function encrypt(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(blob) {
  if (!blob) return '';
  if (!blob.startsWith('v1:')) throw new Error('stored password is corrupt or in an unknown format');
  const b = Buffer.from(blob.slice(3), 'base64');
  if (b.length < 29) throw new Error('stored password is corrupt');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  try { return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
  catch { throw new Error('cannot decrypt stored password (data/secret.key changed?) - re-enter it'); }
}
function tokenOk(t) {
  if (typeof t !== 'string' || !t || !ADMIN_TOKEN || ADMIN_TOKEN.length < 16) return false;
  const a = Buffer.from(String(t || '')), b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
module.exports = { DATA, encrypt, decrypt, tokenOk, ADMIN_TOKEN };
