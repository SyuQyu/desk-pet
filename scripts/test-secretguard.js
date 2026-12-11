// node scripts/test-secretguard.js — checks the screen-look secret guard (secretguard.js + screen.js
// request parsing) on fake OCR output. All keys below are made up.
const assert = require('assert');
const guard = require('../secretguard');
const screen = require('../screen');

const ok = (m) => console.log(`  ok  ${m}`);
// Fake OCR: one line per string, words split on spaces, 8 px per character, 18 px per line.
const ocr = (...rows) => rows.map((t, i) => {
  let x = 10; const w = [];
  for (const word of t.split(' ')) { if (word) w.push([word, x, 10 + i * 18, word.length * 8, 12]); x += (word.length + 1) * 8; }
  return { w };
});
const hex = (n) => Array.from({ length: n }, (_, i) => '0123456789abcdef'[(i * 7 + 3) % 16]).join('');

// 1) Window titles / apps that show secrets are refused before any capture.
{
  const yes = [
    ['Code', '● .env - desk-pet - Visual Studio Code'], ['notepad', '.env.local - Notepad'], ['notepad', 'id_rsa - Notepad'],
    ['Code', 'server.pem - certs'], ['chrome', 'API keys | OpenRouter - Google Chrome'], ['Bitwarden', 'Bitwarden'],
    ['WindowsTerminal', 'cat ~/.aws/credentials'], ['Code', 'secrets.yaml - infra'], ['KeePassXC', 'Passwords.kdbx - KeePassXC'],
    ['chrome', 'Personal access tokens - GitHub'],
  ];
  for (const [p, t] of yes) assert.ok(guard.windowLooksSecret(p, t), `should refuse: ${t}`);
  const no = [
    ['chrome', 'YouTube - Google Chrome'], ['Code', 'screen.js - desk-pet - Visual Studio Code'], ['notepad', '.env.example - Notepad'],
    ['explorer', 'Environment Variables'], ['chrome', 'Stack Overflow - Where Developers Learn'],
  ];
  for (const [p, t] of no) assert.strictEqual(guard.windowLooksSecret(p, t), null, `should allow: ${t}`);
  ok(`window titles: ${yes.length} refused, ${no.length} allowed`);
}

// 2) A secrets file is refused outright (even when OCR drops some values).
{
  const r = guard.scan(ocr(
    '# FAKE keys', `OPENROUTER API KEY=sk-or-v1-${hex(64)}`, 'GROQ_API', `GOOGLE API KEY=A1za${'Xy9'.repeat(12)}`,
    `GOOGLE CLIENT SECRET=GOCSPX-${'aB3'.repeat(9)}`, 'GITHUB', 'AWS ACCESS KEY ID=AKIAIOSFODNN7EXAMPL3', 'PORT=3000',
  ), 1280);
  assert.strictEqual(r.refuse, 'secrets file');
  ok(`secrets file refused (${r.hits.length} areas would be blacked out)`);
}

// 3) One key in normal text: only that value is blacked out, from the key to the line's end.
{
  const lines = ocr('Setup notes', '3. For the AI part, export your key:', `export OPENAI_API_KEY=sk-proj-${hex(48)}`, 'Then open http://localhost:3000');
  const r = guard.scan(lines, 1280);
  assert.strictEqual(r.refuse, null);
  assert.strictEqual(r.hits.length, 1);
  const h = r.hits[0].rect, startOfValue = 10 + 'export OPENAI_API_KEY='.length * 8;
  assert.ok(h.x > 10 + 7 * 8 && h.x <= startOfValue, `box starts at the value (x=${h.x})`);
  assert.strictEqual(h.x + h.w, 1280);
  ok('single key blacked out, the rest left readable');
}

// 4) Each token kind is found on its own.
{
  const toks = [`ghp_${'A1b2'.repeat(9)}`, `github_pat_${'A1b2'.repeat(10)}`, `gsk_${'q9W'.repeat(12)}`, `ya29.${'a0Ab'.repeat(8)}`,
    'AKIAIOSFODNN7EXAMPLE', `xoxb-1234-5678-${'abc'.repeat(6)}`, `hf_${'Zx9'.repeat(10)}`, `eyJhbGciOiJIUzI1NiJ9.${'eyJzdWIi'.repeat(3)}.sig`,
    `-----BEGIN OPENSSH PRIVATE KEY-----`];
  for (const t of toks) assert.ok(guard.scan(ocr(`see ${t} here`), 1280).hits.length || guard.scan(ocr(t), 1280).refuse, t);
  assert.strictEqual(guard.scan(ocr('-----BEGIN RSA PRIVATE KEY-----', 'MIIEow'), 1280).refuse, 'private key');
  ok(`${toks.length} token kinds found, private key refused`);
}

// 5) Normal pages are left alone.
{
  const r = guard.scan(ocr('How to cook rendang at home', 'Prep time: 30 minutes. Cook time: 3 hours.',
    'https://www.example.com/recipes/rendang-padang-asli?ref=home', 'Author: Siti, 12 December 2026', 'Grocery list: rice, eggs, tempeh'), 1280);
  assert.strictEqual(r.hits.length, 0, JSON.stringify(r.hits));
  assert.strictEqual(r.refuse, null);
  ok('normal page: nothing blacked out');
}

// 6) When she looks, and how much.
{
  for (const t of ['Hana, ini apa?', 'ini error apa?', 'what is this?', 'rangkumin halaman ini']) assert.ok(screen.wantsLook(t), t);
  for (const t of ['kamu suka apa?', 'ini apa sih maksudnya kalau aku pengen makan']) assert.ok(!screen.wantsLook(t), t);
  for (const t of ['apa di layarku?', 'ini error apa?', 'what is on my screen?']) assert.strictEqual(screen.scopeFor(t), 'window', t);
  for (const t of ['lihat seluruh layar dong', 'look at my whole screen', 'cek layar penuh']) assert.strictEqual(screen.scopeFor(t), 'screen', t);
  ok('requests: whole screen only when said in words');
}
console.log('secretguard: all passed');
