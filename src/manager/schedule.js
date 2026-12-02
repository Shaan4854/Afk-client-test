'use strict';
// Daily online window per bot: {start:'HH:MM', end:'HH:MM', tz:'Asia/Kolkata'}.
// end < start means the window crosses midnight (e.g. 22:00-06:00).
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
function validate(s) {
  if (s === null || s === undefined || s === '') return null;
  if (typeof s !== 'object' || !HHMM.test(s.start) || !HHMM.test(s.end)) throw new Error('schedule needs start and end as HH:MM');
  if (s.start === s.end) throw new Error('schedule start and end must differ');
  const tz = s.tz || 'UTC';
  try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); } catch { throw new Error('invalid schedule timezone'); }
  return { start: s.start, end: s.end, tz };
}
function minutesNow(tz, date) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Number(p.find((x) => x.type === 'hour').value) * 60 + Number(p.find((x) => x.type === 'minute').value);
}
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function inWindow(s, date = new Date()) {
  const n = minutesNow(s.tz || 'UTC', date), a = toMin(s.start), b = toMin(s.end);
  return a < b ? n >= a && n < b : n >= a || n < b;
}
module.exports = { validate, inWindow };
