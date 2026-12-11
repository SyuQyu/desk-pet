// Downloads the two default characters (official VRM sample models, VRM Public License 1.0).
// Run: npm run get-models
const fs = require('fs');
const path = require('path');

const BASE = 'https://raw.githubusercontent.com/vrm-c/vrm-specification/master/samples';
const MODELS = [
  { to: 'models/female/hana.vrm', from: `${BASE}/VRM1_Constraint_Twist_Sample/vrm/VRM1_Constraint_Twist_Sample.vrm`, credit: '(c) 2022 pixiv Inc.' },
  { to: 'models/male/ren.vrm', from: `${BASE}/Seed-san/vrm/Seed-san.vrm`, credit: 'Seed-san by VirtualCast, Inc.' },
];

(async () => {
  for (const m of MODELS) {
    const dest = path.join(__dirname, '..', m.to);
    if (fs.existsSync(dest)) { console.log('have', m.to); continue; }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const res = await fetch(m.from);
    if (!res.ok) throw new Error(`${m.from}: HTTP ${res.status}`);
    fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    console.log('got', m.to, '-', m.credit);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
