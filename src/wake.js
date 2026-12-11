// Wake-name matching, kept free of three.js / DOM so it can be unit-tested (scripts/test-wake.js).
export const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
// Returns the words after her name ("" if just the name), or null if she wasn't called.
export function afterName(text, WAKE_NAMES) {
  const words = text.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f ]/g, ' ').split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    // Fuzzy only for long names: one letter off "hana" is "hand", and off "hanna" is "hanya" ("only").
    const hit = WAKE_NAMES.some((n) => w === n || (n.length >= 6 && Math.abs(w.length - n.length) <= 1 && lev(w, n) <= 1));
    if (hit) {
      const orig = text.split(/\s+/).filter(Boolean);
      return orig.slice(i + 1).join(' ').replace(/^[,.!?\s]+/, '').trim();
    }
  }
  return null;
}
