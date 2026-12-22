// The user's own spending: "makan 35rb", or a photo of a receipt (brain.js reads it). Kept on the server with
// store.js; a recap per month, by category. Amounts are rupiah.
const path = require('path');
const store = require('./store');

const TZ = 'Asia/Jakarta';
let dir = null, live = false, items = [];
const file = () => path.join(dir, 'data', 'expenses.json');
const save = () => store.write(file(), items);
function init(userDir, on = false) { live = live || on; if (dir === userDir) return; dir = userDir; items = store.read(file()) || []; }

const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE', { timeZone: TZ });
const rp = (n) => `Rp${Math.round(n).toLocaleString('id-ID')}`;
// "35rb", "35 ribu", "35.000", "Rp35.000,00", "1,2jt", "50k", 35000 → rupiah, or null.
function amountOf(v) {
  if (typeof v === 'number') return v > 0 && v < 1e10 ? Math.round(v) : null;
  const m = /^\s*(?:rp|idr)?\.?\s*(\d[\d.,]*)\s*(rb|ribu|k|jt|juta)?\s*$/i.exec(String(v || ''));
  if (!m) return null;
  const grouped = /^\d{1,3}([.,]\d{3})+$/.test(m[1]);
  let n;
  if (m[2]) n = Number(grouped ? m[1].replace(/[.,]/g, '') : m[1].replace(',', '.')) * (/^j/i.test(m[2]) ? 1e6 : 1000);
  else n = Number((grouped ? m[1] : m[1].replace(/[.,]\d{1,2}$/, '')).replace(/[.,]/g, ''));
  return Number.isFinite(n) && n > 0 && n < 1e10 ? Math.round(n) : null;
}
const CATS = {
  makan: /\b(makan\w*|sarapan|kopi|ngopi|jajan|snack|cemilan|minum\w*|resto\w*|warung|warteg|bakso|ayam|nasi|mie|boba|gofood|grabfood|shopeefood|lunch|dinner|breakfast|food|coffee|cafe|kafe)\b/i,
  transport: /\b(bensin|pertamax|pertalite|parkir|tol|ojek|ojol|gojek|goride|gocar|grab|taksi|taxi|bus|kereta|krl|mrt|tiket|fuel|parking|transport)\b/i,
  tagihan: /\b(listrik|token|pln|air|pdam|internet|wifi|indihome|pulsa|kuota|paket data|kos|kost|sewa|kontrakan|cicilan|asuransi|bpjs|pajak|tagihan|bill|rent|langganan|subscription)\b/i,
  kesehatan: /\b(obat|dokter|apotek|apotik|klinik|rumah sakit|vitamin|gym|medicine)\b/i,
  hiburan: /\b(bioskop|film|nonton|game|steam|netflix|spotify|konser|futsal|badminton|karaoke|movie)\b/i,
  belanja: /\b(belanja\w*|indomaret|alfamart|supermarket|baju|celana|sepatu|sabun|shampoo|shopee|tokopedia|groceries|shopping|laundry)\b/i,
};
const NAMES = [...Object.keys(CATS), 'lainnya'];
const categoryOf = (what) => Object.keys(CATS).find((c) => CATS[c].test(what)) || 'lainnya';

function add({ amount, what, category, date, source }) {
  const n = amountOf(amount);
  if (!n) return null;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date || '') && date <= dayKey() && date > '2000' ? date : dayKey();
  const e = { id: Math.random().toString(36).slice(2, 6), at: Date.now(), day, amount: n, what: String(what || 'pengeluaran').replace(/\s+/g, ' ').trim().slice(0, 80), cat: NAMES.includes(category) ? category : categoryOf(what || ''), ...(source ? { source } : {}) };
  items.push(e); save();
  return e;
}
const sum = (l) => l.reduce((n, e) => n + e.amount, 0);
const between = (from, to) => items.filter((e) => e.day >= from && e.day <= to);
const monthOf = (m) => items.filter((e) => e.day.startsWith(m));
const before = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };
const byCat = (l) => NAMES.map((c) => [c, sum(l.filter((e) => e.cat === c))]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
const monthName = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric', timeZone: TZ });
function recap(month = dayKey().slice(0, 7)) {
  const l = monthOf(month);
  if (!l.length) return null;
  const total = sum(l), prev = sum(monthOf(before(month)));
  const top = [...l].sort((a, b) => b.amount - a.amount).slice(0, 3);
  return [`Pengeluaran ${monthName(month)}: ${rp(total)} dari ${l.length} catatan.`, ...byCat(l).map(([c, n]) => `- ${c}: ${rp(n)} (${Math.round((n / total) * 100)}%)`),
    `Paling gede: ${top.map((e) => `${e.what} ${rp(e.amount)}`).join(', ')}.`, ...(prev ? [`${monthName(before(month))}: ${rp(prev)}.`] : [])].join('\n');
}
const today = () => { const l = between(dayKey(), dayKey()); return l.length ? { total: rp(sum(l)), count: l.length } : null; };

// "makan 35rb", "beli kopi 25k", "bayar kos 1,5jt": the whole message is an expense, noted without the AI.
const NOT_SPENT = /\?|\b(harga\w*|berapa|kalo|kalau|mau|pengen|budget|murah|mahal|jual|dijual|gaji|dapet|dapat|dibayar|nanti|besok|ingetin|ingatkan|kirim|bilang|utang|hutang|followers?|if|how|price|remind)\b/i;
function quick(text) {
  const t = String(text || '').trim();
  if (NOT_SPENT.test(t)) return null;
  const m = /^(?:(?:tolong|catet|catat|catatin|catetin|tadi|barusan|abis|habis|aku|gw|gue|spent)\s+)*(.{2,40}?)\s+((?:rp\.?\s*)?\d[\d.,]*\s*(?:rb|ribu|k|jt|juta)|rp\.?\s*\d[\d.,]*)(?:\s+(?:ya|dong|tadi))*$/i.exec(t);
  if (!m || !amountOf(m[2]) || m[1].split(/\s+/).length > 5) return null;
  if (!/^(beli|bayar)\s/i.test(m[1]) && categoryOf(m[1]) === 'lainnya' && !/^(tolong\s+)?cat[ae]t/i.test(t)) return null;
  return { name: 'expense', args: { action: 'add', amount: m[2], what: m[1].replace(/^(beli|bayar)\s+/i, '') } };
}

const tools = {
  expense: {
    description: 'The user\'s own spending. add: "makan 35rb", "tadi bensin 50 ribu", "bayar kos 1,5jt" (several in one message: call it once for each). recap: totals of a month by category ("rekap bulan ini", "bulan lalu habis berapa buat makan"). list: the latest ones. remove: a wrong one, by id or words. Only what they really spent, not prices or plans. (What YOU cost is get_ai_cost.)',
    params: {
      action: { type: 'string', enum: ['add', 'recap', 'list', 'remove'] },
      amount: { type: 'string', description: 'As written: "35rb", "1,5jt", "35000"' }, what: { type: 'string', description: 'What it was for, short; for remove: its id or words' },
      category: { type: 'string', enum: NAMES }, date: { type: 'string', description: 'YYYY-MM-DD if not today' }, month: { type: 'string', description: 'recap: YYYY-MM, default this month' },
    },
    required: ['action'],
    async run({ action, amount, what, category, date, month }) {
      if (!live) return 'Failed: the spending notes live on the server, which can\'t be reached right now.';
      if (action === 'add') {
        const e = add({ amount, what, category, date });
        return e ? `Noted [id ${e.id}]: ${e.what} ${rp(e.amount)} (${e.cat}${e.day === dayKey() ? '' : `, ${e.day}`}). Today so far ${today()?.total || rp(0)}, this month ${rp(sum(monthOf(dayKey().slice(0, 7))))}.` : 'Failed: how much was it? Give an amount like 35rb.';
      }
      if (action === 'recap') { const m = /^\d{4}-\d{2}$/.test(month || '') ? month : undefined; return recap(m) || `Nothing noted for ${monthName(m || dayKey().slice(0, 7))}.`; }
      if (action === 'list') return items.length ? items.slice(-15).map((e) => `[${e.id}] ${e.day} ${e.what} ${rp(e.amount)} (${e.cat})`).join('\n') : 'No spending noted yet.';
      const q = String(what || '').toLowerCase().trim();
      const e = items.find((x) => x.id === q) || (q ? [...items].reverse().find((x) => x.what.toLowerCase().includes(q)) : null);
      if (!e) return 'Failed: no such expense.';
      items = items.filter((x) => x !== e); save();
      return `Removed: ${e.what} ${rp(e.amount)}.`;
    },
  },
};
module.exports = { init, tools, quick, amountOf, categoryOf, recap, today, add, before, dayKey, NAMES, _state: () => items };
