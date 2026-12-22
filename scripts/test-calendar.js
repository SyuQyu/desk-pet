// google.js: on a shared calendar only the user's own events count.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-'));
fs.mkdirSync(path.join(dir, 'data'));
fs.writeFileSync(path.join(dir, 'data', 'google-token.json'), JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: Date.now() + 3600000 }));
const at = (h) => ({ dateTime: new Date(new Date().setHours(h, 0, 0, 0)).toISOString() });
const ev = (summary, h) => ({ id: summary, summary, start: at(h), end: at(h + 1) });
const office = ['Biweekly Testing (ND, PD)', 'AIT Weekly Review (FB, RZ, AIT)', 'Check-in: AITSC', 'PX-Decompress (PXD)', 'AS on Annual Leave', 'Update the pd list'].map((t, i) => ev(t, 9 + i));
office.push({ id: 'mc', summary: 'CRHT Weekly Review', start: { dateTime: '2026-12-23T08:30:00+07:00' }, end: { dateTime: '2026-12-23T09:00:00+07:00' } });
globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (/calendarList/.test(url)
  ? { items: [{ id: 'me', summary: 'me@x', primary: true }, { id: 'office', summary: 'CR-HT Calendar', selected: true }] }
  : { items: /office/.test(url) ? office : [ev('Futsal', 20)] }), text: async () => '' });
const google = require('../google');
google.init(dir);

test('without a rule every event shows; with one only the user\'s, plus their own calendar', async () => {
  assert.match(await google.calendarUpcoming('today'), /AS on Annual Leave/);
  assert.match(await google.setFilter('crht calendar', ['PD', 'AIT', 'AITSC']), /^From "CR-HT Calendar" only/);
  const t = await google.calendarUpcoming('today');
  for (const s of ['Biweekly Testing', 'AIT Weekly', 'Check-in: AITSC', 'Futsal']) assert.ok(t.includes(s), s);
  for (const s of ['Decompress', 'Annual Leave', 'pd list']) assert.ok(!t.includes(s), s);
});
test('briefing, reminders and clashes use the same list; everyone shows all', async () => {
  const day = [new Date(new Date().setHours(0, 0, 0, 0)), new Date(new Date().setHours(23, 59, 0, 0))];
  assert.equal((await google.events(...day)).length, 4);
  assert.match(await google.calendarUpcoming('today', { everyone: true }), /AS on Annual Leave/);
});
test('what starts at half past eight WIB counts too, whatever it is called', async () => {
  assert.doesNotMatch(await google.calendarUpcoming('today'), /Weekly Review \[|CRHT Weekly/);
  assert.match(await google.setFilter('CR-HT Calendar', undefined, ['8.30']), /PD, AIT, AITSC in the title or starting at 08:30 WIB/);
  assert.match(await google.calendarUpcoming('today'), /CRHT Weekly Review/);
  assert.match(await google.setFilter('CR-HT Calendar', undefined, ['pagi']), /^Failed/);
});
test('an unknown calendar is refused; an empty list takes the rule away', async () => {
  assert.match(await google.setFilter('sekolah', ['X']), /^Failed: no shared calendar/);
  assert.match(await google.setFilter('CR-HT Calendar', [], []), /All events/);
  assert.match(await google.calendarUpcoming('today'), /PX-Decompress/);
});
