// What she may change in Google: events in the user's own calendar, and mail drafts. Every calendar change and
// every mail that leaves asks first and shows exactly what will happen; the mail that is sent is the draft as it
// is in Gmail at that moment, read back for the question. Built on google.js (login, reading).
const google = require('./google');

const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TZ = 'Asia/Jakarta';
const NEEDS = {
  calendar: 'https://www.googleapis.com/auth/calendar.events',
  mail: 'https://www.googleapis.com/auth/gmail.compose',
};
const refuse = (what) => {
  if (!google.isConnected()) return 'Failed: Google is not connected. The user connects it at the PC: Settings → Google → Connect.';
  return google.granted(NEEDS[what]) ? null : `Failed: the Google login may only read so far. To let you ${what === 'mail' ? 'prepare mail' : 'change the calendar'}, the user has to connect Google once more at the PC (Settings → Google → Connect) and allow it.`;
};

// ---------- calendar ----------
const when = (d) => new Date(d).toLocaleString('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false });
const clock = (d) => new Date(d).toLocaleTimeString('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
function parseTime(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2})[:.](\d{2})$/.exec(String(s || '').trim());
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate() || +m[4] > 23 || +m[5] > 59) return null;
  return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4].padStart(2, '0')}:${m[5]}:00+07:00`);
}
const isMail = (s) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;".]+$/.test(s);
const plain = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
// The one event of the user's own calendar that is meant, or a line saying why not.
async function findEvent(which, day) {
  const from = day ? new Date(`${day}T00:00:00+07:00`) : new Date(Date.now() - 3600000);
  if (Number.isNaN(+from)) return { error: 'Failed: day must be YYYY-MM-DD.' };
  const to = new Date(+from + (day ? 1 : 30) * 86400000);
  const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const all = ((await google.api(`${CAL}?${q}`)).items || []).filter((e) => e.status !== 'cancelled');
  const w = plain(which), words = w.split(' ').filter((x) => x.length > 1);
  const hits = all.filter((e) => { const t = plain(e.summary); return w && (t === w || words.every((x) => t.includes(x))); });
  const line = (e) => `"${e.summary}" ${when(e.start?.dateTime || `${e.start?.date}T00:00:00+07:00`)}`;
  if (!hits.length) return { error: `Failed: no event like "${which}" in the user's own calendar ${day ? `on ${day}` : 'in the next 30 days'}. Events of shared calendars can't be changed.` };
  const sameSeries = hits.every((e) => e.recurringEventId && e.recurringEventId === hits[0].recurringEventId);
  if (hits.length > 1 && !sameSeries) return { error: `Failed: more than one fits, ask which: ${hits.slice(0, 5).map(line).join('; ')}.` };
  return { event: hits[0], line: line(hits[0]) };
}
// Works out the change once; the question and the change itself use the same plan.
async function planChange(a) {
  const no = refuse('calendar');
  if (no) return { error: no };
  const guests = [...new Set((Array.isArray(a.guests) ? a.guests : []).map((g) => String(g).trim()).filter(Boolean))].slice(0, 20);
  const bad = guests.find((g) => !isMail(g));
  if (bad) return { error: `Failed: "${bad}" is not an email address; ask the user for it.` };
  const minutes = Math.min(1440, Math.max(5, Number(a.minutes) || 0));
  if (a.action === 'create') {
    const start = parseTime(a.start);
    if (!String(a.title || '').trim()) return { error: 'Failed: what is the event called?' };
    if (!start) return { error: 'Failed: start must be YYYY-MM-DD HH:MM (Jakarta time).' };
    const end = new Date(+start + (Number(a.minutes) ? minutes : 60) * 60000);
    const body = { summary: String(a.title).trim().slice(0, 200), start: { dateTime: start.toISOString(), timeZone: TZ }, end: { dateTime: end.toISOString(), timeZone: TZ },
      ...(a.location ? { location: String(a.location).slice(0, 300) } : {}), ...(a.notes ? { description: String(a.notes).slice(0, 2000) } : {}), ...(guests.length ? { attendees: guests.map((email) => ({ email })) } : {}) };
    return { method: 'POST', url: `${CAL}?sendUpdates=${guests.length ? 'all' : 'none'}`, body,
      ask: `Bikin acara "${body.summary}" ${when(start)}–${clock(end)}${body.location ? ` di ${body.location}` : ''}?${guests.length ? `\nUndangan dikirim ke: ${guests.join(', ')}` : ''}`, done: (r) => `Created "${body.summary}", ${when(start)} to ${clock(end)}${guests.length ? `, invited ${guests.join(', ')}` : ''}. ${r.htmlLink || ''}` };
  }
  const f = await findEvent(a.which || a.title, a.day);
  if (f.error) return f;
  const others = (f.event.attendees || []).filter((x) => !x.self && !x.resource).length;
  const told = others ? `\nIni ngabarin ${others} orang lain yang diundang.` : '';
  const url = `${CAL}/${encodeURIComponent(f.event.id)}?sendUpdates=${others || guests.length ? 'all' : 'none'}`;
  if (a.action === 'delete') return { method: 'DELETE', url, ask: `Hapus acara ${f.line} dari kalender kamu?${told}`, done: () => `Deleted ${f.line}.` };
  if (a.action !== 'change') return { error: 'Failed: action must be create, change or delete.' };
  const body = {}, says = [];
  if (a.new_title) { body.summary = String(a.new_title).slice(0, 200); says.push(`namanya jadi "${body.summary}"`); }
  if (a.start || Number(a.minutes)) {
    if (!f.event.start?.dateTime) return { error: 'Failed: that is an all-day event; its time can\'t be changed here.' };
    const start = a.start ? parseTime(a.start) : new Date(f.event.start.dateTime);
    if (!start) return { error: 'Failed: start must be YYYY-MM-DD HH:MM (Jakarta time).' };
    const end = new Date(+start + (Number(a.minutes) ? minutes * 60000 : new Date(f.event.end.dateTime) - new Date(f.event.start.dateTime)));
    body.start = { dateTime: start.toISOString(), timeZone: TZ }; body.end = { dateTime: end.toISOString(), timeZone: TZ };
    says.push(`jadi ${when(start)}–${clock(end)}`);
  }
  if (a.location) { body.location = String(a.location).slice(0, 300); says.push(`tempatnya ${body.location}`); }
  if (guests.length) { body.attendees = [...(f.event.attendees || []), ...guests.map((email) => ({ email }))]; says.push(`undang ${guests.join(', ')}`); }
  if (!says.length) return { error: 'Failed: what should change?' };
  return { method: 'PATCH', url, body, ask: `Ubah acara ${f.line}: ${says.join(', ')}?${told}`, done: () => `Changed ${f.line}: ${says.join(', ')}.` };
}

// ---------- mail ----------
const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const word = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
// Encoded words must not split a character: cut the text first, then encode each piece.
const subjectHeader = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : [...s].reduce((l, c) => { if (Buffer.byteLength(l[l.length - 1] + c) > 42) l.push(''); l[l.length - 1] += c; return l; }, ['']).map(word).join('\r\n '));
function mime({ to, subject, body, inReplyTo, references }) {
  return [`To: ${to}`, `Subject: ${subjectHeader(oneLine(subject))}`, ...(inReplyTo ? [`In-Reply-To: ${oneLine(inReplyTo)}`, `References: ${oneLine(`${references || ''} ${inReplyTo}`)}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(String(body)).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
}
const header = (m, n) => (m.payload?.headers || []).find((h) => h.name.toLowerCase() === n)?.value || '';
const address = (from) => (from.match(/<([^<>]+)>/) || [null, from])[1].trim();
const nameOf = (from) => (from.match(/^"?([^"<]+?)"?\s*</) || [null, address(from)])[1].trim();
async function latest(q, max = 10) {
  const ids = (await google.api(`${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(max) })}`)).messages || [];
  return Promise.all(ids.map((m) => google.api(`${GMAIL}/messages/${m.id}?format=metadata&${['From', 'To', 'Subject', 'Message-ID', 'References'].map((h) => `metadataHeaders=${h}`).join('&')}`)));
}
const quoted = (s) => `"${oneLine(s).replace(/["\\]/g, ' ')}"`;
// "Budi" → the address Budi really writes from. Several people: the user says which.
async function addressFor(to) {
  if (isMail(to)) return { email: to };
  const people = new Map();
  for (const m of await latest(`from:(${quoted(to)}) newer_than:2y`)) { const f = header(m, 'from'); if (isMail(address(f)) && !/no-?reply/i.test(f)) people.set(address(f).toLowerCase(), nameOf(f)); }
  if (!people.size) return { error: `Failed: no address known for "${to}" (they never wrote to the user). Ask for the email address.` };
  if (people.size > 1) return { error: `Failed: more than one person fits "${to}", ask which: ${[...people].slice(0, 4).map(([e, n]) => `${n} (${e})`).join(', ')}.` };
  return { email: [...people.keys()][0] };
}
function bodyText(p) {
  if (!p) return '';
  if (/^text\/plain/.test(p.mimeType || '') && p.body?.data) return Buffer.from(p.body.data, 'base64url').toString('utf8');
  for (const x of p.parts || []) { const t = bodyText(x); if (t) return t; }
  return '';
}
async function draftFor(id) {
  const list = (await google.api(`${GMAIL}/drafts?maxResults=20`)).drafts || [];
  const want = id ? list.find((d) => d.id === id) : list.find((d) => d.id === last?.id);
  if (!want) return null;
  const d = await google.api(`${GMAIL}/drafts/${want.id}?format=full`);
  const extra = JSON.stringify(d.message?.payload || {}).match(/"filename":"[^"]+"/g)?.length || 0;
  return { id: d.id, version: d.message?.id, to: [header(d.message, 'to'), header(d.message, 'cc'), header(d.message, 'bcc')].filter(Boolean).join(', '), subject: header(d.message, 'subject'), body: bodyText(d.message?.payload).trim(), extra };
}
let last = null; // the draft made last, so "kirim aja" needs no id
const plans = new WeakMap(); // the arguments of one call → what the user said Yes to

const tools = {
  calendar_change: {
    description: 'Create, change or delete an event in the user\'s own Google Calendar: "masukin meeting sama Budi besok jam 3", "pindahin futsal ke jumat", "hapus acara dentist". Work the date out yourself. The user sees exactly what will happen and says Yes first. Guests get a mail from Google, so add them only when the user asks. Reading the calendar is calendar_upcoming.',
    params: {
      action: { type: 'string', enum: ['create', 'change', 'delete'] },
      title: { type: 'string', description: 'create: the name of the event' },
      which: { type: 'string', description: 'change/delete: words from the name of the event meant' },
      day: { type: 'string', description: 'change/delete: YYYY-MM-DD it is on now, if known' },
      start: { type: 'string', description: 'The (new) start, "YYYY-MM-DD HH:MM", Jakarta time' },
      minutes: { type: 'number', description: 'Length; default 60, or as it was' },
      new_title: { type: 'string' }, location: { type: 'string' }, notes: { type: 'string' },
      guests: { type: 'array', items: { type: 'string' }, description: 'Email addresses to invite' },
    },
    required: ['action'],
    async confirm(a) { const p = await planChange(a); plans.set(a, p); return p.error ? null : p.ask; },
    async run(a) {
      const p = plans.get(a) || { error: 'Failed: nothing was planned.' };
      if (p.error) return p.error;
      return p.done(await google.api(p.url, { method: p.method, body: p.body }) || {});
    },
  },
  email_draft: {
    description: 'Write an email for the user and put it in their Gmail drafts; nothing is sent. For "siapin email ke X", "balesin email dari X", "draft an email". You write the whole mail in the user\'s voice, in the language of the person it goes to, without making up facts. Afterwards show them the text and offer to send it (email_send).',
    params: {
      to: { type: 'string', description: 'Email address, or the name of someone who has mailed them; leave out for a reply' },
      reply_to: { type: 'string', description: 'For a reply: who the mail came from, or words from its subject' },
      subject: { type: 'string', description: 'Leave out for a reply' }, body: { type: 'string', description: 'The whole text, plain, with greeting and name' },
    },
    required: ['body'],
    async run({ to, reply_to: replyTo, subject, body }) {
      const no = refuse('mail');
      if (no) return no;
      if (!String(body || '').trim()) return 'Failed: the mail has no text.';
      let m = { to: '', subject: oneLine(subject), body: String(body).trim() }, threadId;
      if (replyTo) {
        const t = quoted(replyTo), hit = (await latest(`in:inbox newer_than:60d {from:(${t}) subject:(${t})}`, 1))[0];
        if (!hit) return `Failed: no mail in the inbox from or about "${replyTo}" in the last 60 days.`;
        threadId = hit.threadId;
        const s = header(hit, 'subject');
        m = { ...m, to: address(header(hit, 'from')), subject: /^re:/i.test(s) ? s : `Re: ${s}`, inReplyTo: header(hit, 'message-id'), references: header(hit, 'references') };
        if (!isMail(m.to)) return 'Failed: that mail has no address to answer to.';
      } else {
        if (!to) return 'Failed: who is it for?';
        const a = await addressFor(oneLine(to));
        if (a.error) return a.error;
        m.to = a.email;
        if (!m.subject) return 'Failed: give it a subject.';
      }
      const d = await google.api(`${GMAIL}/drafts`, { method: 'POST', body: { message: { raw: Buffer.from(mime(m)).toString('base64url'), ...(threadId ? { threadId } : {}) } } });
      last = { id: d.id };
      return `Draft saved in Gmail [id ${d.id}], not sent. To: ${m.to}. Subject: ${m.subject}. Text:\n${m.body.slice(0, 1500)}`;
    },
  },
  email_send: {
    description: 'Send a mail draft made with email_draft ("kirim aja emailnya", "oke send"). The user sees address, subject and text and says Yes first. Never call it unless they asked to send.',
    params: { id: { type: 'string', description: 'Draft id; leave out for the last one you made' } },
    optional: ['id'],
    async confirm(a) {
      if (refuse('mail')) return null;
      const d = await draftFor(a.id);
      if (!d || !d.to) return null;
      plans.set(a, d); a.id = d.id; // a later Yes is about this draft, whatever was drafted since
      return `Kirim email ini?\nKe: ${d.to}\nSubjek: ${d.subject || '(kosong)'}\n\n${d.body.slice(0, 1300) || '(kosong)'}${d.body.length > 1300 ? '\n… (masih ada lanjutannya, lengkapnya di Draft Gmail)' : ''}${d.extra ? `\n(${d.extra} lampiran)` : ''}`;
    },
    mark: (a) => plans.get(a)?.version,
    async run(a) {
      const no = refuse('mail');
      if (no) return no;
      const said = plans.get(a);
      if (!said) return 'Failed: there is no draft to send (or it has no address). Make one first.';
      const now = await draftFor(said.id);
      if (!now || now.version !== said.version) return 'Failed: the draft was changed after the question, so nothing was sent. Ask again.';
      await google.api(`${GMAIL}/drafts/send`, { method: 'POST', body: { id: said.id } });
      if (last?.id === said.id) last = null;
      return `Sent to ${said.to}: "${said.subject}".`;
    },
  },
};
module.exports = { tools, mime, parseTime, planChange, isMail };
