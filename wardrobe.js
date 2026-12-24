// What she and he can wear: names and how to describe them. The painting itself is in src/pet/outfits.js.
const WARDROBE = {
  female: { everyday: 'her usual white T-shirt and black shorts', pajamas: 'lavender pajamas with little moons and stars', sailor: 'a sailor uniform with a navy collar, a red ribbon and knee socks',
    cozy: 'a striped knit sweater with long sleeves, brown shorts and dark tights', sporty: 'a teal sports shirt with leggings and bright trainers', night: 'a black shirt with a pink heart and striped thigh-high socks', santa: 'a red Christmas outfit with a Santa hat' },
  male: { everyday: 'his usual black and grey jacket', pajamas: 'blue checked pajamas', varsity: 'a varsity jacket, navy with cream sleeves', casual: 'an olive jacket over a cream shirt with dark jeans',
    sporty: 'a white and teal tracksuit', night: 'black techwear with crimson panels', santa: 'a red Christmas outfit with a Santa hat' },
};
const NAMES = [...new Set(Object.values(WARDROBE).flatMap((w) => Object.keys(w)))];
const tools = {
  change_outfit: {
    description: `Change your own clothes on the desktop: "ganti baju dong", "pake piyama", "pake baju santa", "baju sekolah" (sailor). outfit = one of them, random for another one than now, auto to let you pick by yourself every day (pajamas at night), list to see what there is. Hana has: ${Object.keys(WARDROBE.female).join(', ')}. Ren has: ${Object.keys(WARDROBE.male).join(', ')}. For clothes that aren't in the list say so and offer the closest; never claim to wear something you don't.`,
    params: { outfit: { type: 'string', enum: [...NAMES, 'random', 'auto', 'list'] } },
    required: ['outfit'],
    async run({ outfit }, ctx) {
      if (!ctx?.petActivity) return 'Failed: that is done by the Desk Pet app on the PC, which isn\'t reachable right now.';
      const r = String(await ctx.petActivity('outfit', { outfit: String(outfit || 'random') }));
      const m = r.match(/^(wearing|list) (female|male) (\w+)( auto)?$/);
      if (!m) return r;
      const all = WARDROBE[m[2]], now = `${m[3]} (${all[m[3]] || 'own clothes'})`;
      if (m[1] === 'list') return `Wearing now: ${now}. In the wardrobe: ${Object.entries(all).map(([n, d]) => `${n}: ${d}`).join('; ')}.`;
      return `Changed clothes. Now wearing: ${now}.${m[4] ? ' From now on you pick by yourself: another one each day, pajamas late at night.' : ''}`;
    },
  },
};
// "ganti baju dong", "pake piyama": done at once, without a model.
const WORDS = [[/pi[yj]ama|baju tidur|pajamas?|pyjamas?/, 'pajamas'], [/santa|natal|christmas|xmas/, 'santa'], [/pelaut|sailor|seragam|sekolah|school/, 'sailor'], [/sweater|rajut|switer|cozy/, 'cozy'],
  [/olahraga|olah raga|sporty|sport|jersey|training/, 'sporty'], [/varsity/, 'varsity'], [/kasual|casual/, 'casual'], [/serba hitam|baju hitam|gothic|goth|techwear/, 'night'], [/biasa|normal|semula|everyday|usual|kaos putih/, 'everyday']];
function command(t) {
  const m = t.match(/^(?:(?:ayo|yuk|coba|tolong|sana|can you|please) )?(?:ganti|gantiin|ganti ke|pake|pakai|pakein|wear|put on|change(?: into| to)?)(?: (?:ke|jadi|your|the|a|an))?(?: (?:baju|bajunya|bajumu|baju kamu|pakaian|outfit|kostum|clothes|costume|kaos))?(?: (?:ke|jadi|into|to|yang))?(.*)$/);
  if (!m || !/\b(baju\w*|pakaian|outfit|kostum|clothes|costume|pi[yj]ama|pajamas|pyjamas|santa|sailor|seragam|sweater|varsity)\b/.test(t)) return null;
  const rest = m[1].replace(/\b(dong|yuk|ya|deh|aja|gih|please|pls|lagi|sekarang|now|dulu|kamu|mu|baju|bajunya|yang|ke|jadi|outfit|kostum|clothes|uniform|random|lain|terserah|lainnya|warna)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const hit = WORDS.find(([re]) => re.test(t));
  if (hit) return rest.split(' ').length <= 3 ? hit[1] : null;
  return rest ? null : 'random';
}
module.exports = { WARDROBE, NAMES, tools, command };
