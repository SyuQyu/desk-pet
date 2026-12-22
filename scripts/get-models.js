// Downloads the two default characters (sample models by pixiv / VRoid; see Credits in the README).
// Run: npm run get-models. The app also uses this on first run when it has no model for a character.
const fs = require('fs');
const path = require('path');

const BASE = 'https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples';
const MODELS = [
  { character: 'female', to: 'models/female/hana.vrm', from: `${BASE}/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm`, credit: '(c) 2022 pixiv Inc.' },
  { character: 'male', to: 'models/male/ren.vrm', from: 'https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_C.vrm', credit: 'AvatarSample_C by VRoid (pixiv Inc.)' },
];

// Fetches one model into root/<m.to>. Writes to a .part file first so a broken download never looks like a model.
async function download(m, root) {
  const dest = path.join(root, m.to);
  if (fs.existsSync(dest)) return { have: true, dest };
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(m.from);
  if (!res.ok) throw new Error(`${m.from}: HTTP ${res.status}`);
  const part = `${dest}.part`;
  fs.writeFileSync(part, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(part, dest);
  return { have: false, dest };
}

module.exports = { MODELS, download };

if (require.main === module) {
  (async () => {
    for (const m of MODELS) {
      const r = await download(m, path.join(__dirname, '..'));
      console.log(r.have ? 'have' : 'got', m.to, r.have ? '' : `- ${m.credit}`);
    }
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
