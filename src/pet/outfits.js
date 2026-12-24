/**
 * Clothes: outfits painted onto the character's own model, so nothing has to be downloaded. Every texel of her top,
 * bottoms, shoes and skin knows where on her body it is (baked once from the mesh in its rest pose), so an outfit is a
 * function of a place on the body: stripes run around her, a print sits on the chest, sleeves reach to the wrist and
 * socks to the knee, whatever the texture layout of the model is. The folds and seams of the original stay.
 *
 * Works on VRoid-style models (materials named ..Tops.., ..Bottoms.., ..Shoes.., ..Body..). Others keep their clothes.
 */
import * as THREE from 'three';
import { cfg } from './config.js';

const male = cfg.characterKey === 'male';
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const C = Object.fromEntries(Object.entries({
  ink: '#33273d', plum: '#57405f', lavender: '#b9a2cf', lilac: '#dccbe8', blossom: '#e59ab5', rose: '#c4567c', cream: '#f4e8d8', paper: '#fbf6ee',
  teal: '#4f8a9c', mint: '#a9d2c4', navy: '#2f3b5c', sky: '#9dbbdc', red: '#b8323e', wine: '#7c2b3c', brown: '#7d5a4b', sand: '#d3b795', olive: '#6b7250', mustard: '#d3a13f', grey: '#8d8896', coal: '#2b2731',
}).map(([k, v]) => [k, rgb(v)]));

// ---------- small shapes, in body units (1 = her height) ----------
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const stripes = (v, size, part = 0.5) => { const f = v / size - Math.floor(v / size); return step(0, 0.08, f) * (1 - step(part, part + 0.08, f)); };
const heart = (x, y, r) => { const a = x / r, b = y / r + 0.1; const q = a * a + b * b - 0.55; return q * q * q - a * a * b * b * b * 1.3 < 0 ? 1 : 0; };
const star = (x, y, r) => { const a = Math.atan2(x, y), d = Math.hypot(x, y); const w = ((a / (Math.PI * 2)) * 5 + 5.5) % 1; return d < r * (0.42 + 0.58 * Math.abs(1 - 2 * w) ** 1.4) ? 1 : 0; };
const moon = (x, y, r) => (Math.hypot(x, y) < r && Math.hypot(x - r * 0.45, y - r * 0.25) > r * 0.8 ? 1 : 0);
// A little shape in every cell of a grid around the body, every other row shifted.
const sprinkle = (p, size, shape) => {
  const a = p.x + (p.front ? 0 : 0.5) * size, row = Math.floor(p.y / size), u = a / size + (row % 2 ? 0.5 : 0), col = Math.floor(u);
  return shape((u - col - 0.5) * size, (p.y / size - row - 0.5) * size, (row + col) % 2);
};
const plaid = (p, base, line, size) => { const a = stripes(p.x + 1, size, 0.28), b = stripes(p.y, size, 0.28); return mix(base, line, (a + b) * 0.5); };

/**
 * Each outfit paints { tops, bottoms, shoes, skin }: (p, m) -> [r, g, b] or null (leave as it was).
 *   p: x (0 = middle, + her left), y (height), ax = |x|, front; hem (how far above the garment's lower edge),
 *      cuff (how far from the end of the sleeve), light (0..1: on the pale panels of the original)
 *   m: her measures: neck, chest, hips, knee, ankle (heights), shoulder, elbow, wrist (distance from the middle)
 * sleeve / sock: skin painted as cloth is made this much thicker. hat, glasses: worn with it.
 */
const arm = (p, m, to) => p.ax > m.shoulder * 0.75 && p.y > m.hips && p.ax < to;
const leg = (p, m, top) => p.y < top && p.ax < m.shoulder * 2;
const HERS = {
  pajamas: {
    tops: (p) => (p.cuff < 0.008 || p.hem < 0.008 ? C.paper : sprinkle(p, 0.05, (x, y, odd) => (odd ? star(x, y, 0.011) : moon(x, y, 0.011))) ? C.cream : C.lavender),
    bottoms: (p) => (p.hem < 0.01 ? C.paper : sprinkle(p, 0.05, (x, y, odd) => (odd ? star(x, y, 0.011) : moon(x, y, 0.011))) ? C.cream : C.lavender),
    shoes: (p) => (p.light > 0.5 ? C.paper : C.blossom) },
  sailor: { sock: 0.003,
    tops: (p, m) => {
      const d = m.neck - p.y, w = 0.062;
      if (p.front && p.ax < 0.034 && Math.abs(d - 0.088) < 0.006 + p.ax * 0.42 && p.ax > 0.002) return C.red;
      if (p.front && p.ax < 0.007 && d > 0.08 && d < 0.098) return C.wine;
      const inside = p.front ? d < 0.084 && p.ax < w && p.ax > Math.max(0, 0.05 - d * 0.62) - 0.004 && p.ax < 0.062 - Math.max(0, d - 0.03) * 0.9 : d < 0.088 && p.ax < w;
      const edge = p.front ? Math.abs(p.ax - (0.056 - Math.max(0, d - 0.03) * 0.9)) < 0.0018 : (d > 0.079 && d < 0.082) || (p.ax > w - 0.009 && p.ax < w - 0.006);
      if (inside) return edge ? C.paper : C.navy;
      return p.cuff < 0.014 ? (p.cuff > 0.006 && p.cuff < 0.009 ? C.paper : C.navy) : C.paper;
    },
    bottoms: () => C.navy, shoes: (p) => (p.light > 0.5 ? C.brown : mix(C.brown, C.ink, 0.35)),
    skin: (p, m) => (leg(p, m, m.knee + 0.012) ? (p.y > m.knee && p.y < m.knee + 0.007 ? C.paper : C.navy) : null) },
  cozy: { sleeve: 0.007, sock: 0.0015,
    tops: (p) => (p.hem < 0.012 ? C.rose : mix(C.cream, C.blossom, stripes(p.y, 0.042, 0.42))),
    bottoms: () => C.brown, shoes: (p) => (p.light > 0.5 ? C.sand : C.brown),
    skin: (p, m) => (arm(p, m, m.wrist * 0.99) ? (p.ax > m.wrist * 0.945 ? C.rose : mix(C.cream, C.blossom, stripes(p.ax, 0.042, 0.42))) : leg(p, m, m.hips) ? C.plum : null) },
  sporty: { sock: 0.001,
    tops: (p) => (p.ax > 0.052 && p.ax < 0.058 && p.y > 0 ? C.paper : p.cuff < 0.008 ? C.paper : p.front && star(p.x, p.y - 0.72, 0.017) ? C.mustard : C.teal),
    bottoms: (p) => (p.ax > 0.07 && !p.front ? C.teal : C.coal), shoes: (p) => (p.light > 0.5 ? C.paper : C.mustard),
    skin: (p, m) => (leg(p, m, m.hips) ? (p.y < m.ankle + 0.035 && p.y > m.ankle + 0.026 ? C.teal : C.coal) : null) },
  night: { sock: 0.003,
    tops: (p, m) => (p.front && heart(p.x, p.y - (m.chest + 0.028), 0.03) ? C.blossom : p.cuff < 0.007 ? C.blossom : C.coal),
    bottoms: () => C.plum, shoes: (p) => (p.light > 0.5 ? C.blossom : C.coal),
    skin: (p, m) => (leg(p, m, m.knee + 0.075) ? (p.y > m.knee + 0.066 ? C.blossom : mix(C.coal, C.lavender, stripes(p.y, 0.03, 0.42))) : null) },
  santa: { sock: 0.003, hat: true,
    tops: (p) => (p.hem < 0.018 || p.cuff < 0.016 ? C.paper : p.front && p.ax < 0.0075 ? C.paper : C.red),
    bottoms: (p) => (p.hem < 0.014 ? C.paper : C.red), shoes: (p) => (p.light > 0.5 ? C.paper : C.wine),
    skin: (p, m) => (leg(p, m, m.knee + 0.05) ? (p.y > m.knee + 0.036 ? C.paper : mix(C.red, C.paper, stripes(p.y, 0.034, 0.4))) : null) },
};
const HIS = {
  pajamas: {
    tops: (p) => plaid(p, C.navy, C.sky, 0.045), bottoms: (p) => plaid(p, C.navy, C.sky, 0.045), shoes: () => C.grey },
  varsity: {
    tops: (p, m) => (p.cuff < 0.03 || p.hem < 0.022 ? (stripes(p.cuff < 0.03 ? p.cuff : p.hem, 0.011, 0.4) ? C.mustard : C.navy) : p.ax > m.shoulder * 1.12 ? C.cream : p.light > 0.5 ? C.paper : C.navy),
    bottoms: () => C.sand, shoes: () => C.paper },
  casual: {
    tops: (p) => (p.light > 0.5 ? C.cream : C.olive), bottoms: () => C.navy, shoes: () => C.brown },
  sporty: {
    tops: (p) => (p.light > 0.5 ? C.teal : C.paper), bottoms: (p) => (p.ax > 0.085 && Math.abs(p.z) < 0.014 ? C.paper : C.teal), shoes: () => C.paper },
  night: {
    tops: (p) => (p.light > 0.5 ? C.wine : C.coal), bottoms: (p) => (stripes(p.y, 0.3, 0.02) ? C.wine : C.coal), shoes: () => C.wine },
  santa: { hat: true,
    tops: (p) => (p.cuff < 0.03 || p.hem < 0.024 || p.light > 0.5 ? C.paper : C.red), bottoms: (p) => (p.hem < 0.02 ? C.paper : C.red), shoes: () => C.coal },
};
export const OUTFITS = male ? HIS : HERS;

// How bright the original cloth is, dark and light parts: [from, to] each, so its folds become shading on any colour.
const TONES = male
  ? { tops: { dark: [0.05, 0.27], light: [0.42, 0.72], split: 0.36 }, bottoms: { dark: [0.05, 0.2] }, shoes: { dark: [0.12, 0.34] }, skin: { dark: [0.6, 0.95] } }
  : { tops: { dark: [0.7, 1] }, bottoms: { dark: [0.02, 0.15] }, shoes: { dark: [0.02, 0.16], light: [0.75, 1], split: 0.45 }, skin: { dark: [0.62, 0.92] } };
const KIND = [['tops', /_Tops_|^Tops_/i], ['bottoms', /_Bottoms_|^Bottoms_/i], ['shoes', /_Shoes_|^Shoes_/i], ['skin', /_Body_|^Body_/i]];

let parts = null, m = null, head = null, worn = 'everyday';
/** Reads the model once, in its rest pose, before it is scaled or animated. */
export function readClothes(vrm) {
  const found = {};
  vrm.scene.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.uv) return;
    const mats = [].concat(o.material), kind = KIND.find(([, re]) => re.test(mats[0].name))?.[0];
    if (!kind || !mats[0].map?.image) return;
    (found[kind] ||= { meshes: [], mats: new Set(), tex: mats[0].map }).meshes.push(o);
    mats.forEach((x) => found[kind].mats.add(x));
  });
  if (!found.tops || !found.bottoms) return false;
  const inv = new THREE.Matrix4().copy(vrm.scene.matrixWorld).invert(), v = new THREE.Vector3();
  const at = (n) => { const b = vrm.humanoid.getRawBoneNode(n); return b ? b.getWorldPosition(v).applyMatrix4(inv).clone() : null; };
  const up = at('head').y + 0.2; // about the top of her head
  const y = (n) => at(n).y / up, x = (n) => Math.abs(at(n).x) / up;
  m = { up, front: vrm.meta?.metaVersion === '0' ? -1 : 1, neck: y('neck'), chest: y('chest'), hips: y('hips'), knee: y('leftLowerLeg'), ankle: y('leftFoot'), shoulder: x('leftUpperArm'), elbow: x('leftLowerArm'), wrist: x('leftHand') };
  // Things on her head are placed as she stands, facing +z, whatever way the bone itself is turned.
  head = new THREE.Group();
  const bone = vrm.humanoid.getRawBoneNode('head'), q = bone.getWorldQuaternion(new THREE.Quaternion());
  head.quaternion.copy(q.invert()).multiply(vrm.scene.getWorldQuaternion(new THREE.Quaternion())).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), m.front < 0 ? Math.PI : 0));
  head.scale.setScalar(up / 1.6); // the sizes below are for a body of 1.6
  bone.add(head);
  parts = found;
  layer();
  return true;
}
// Her shirt hangs over her shorts with hardly any room between them, so they cut through each other once she sits.
// Where they overlap the shirt goes out a little, more toward its hem, and what is under it goes in.
function layer() {
  const low = (part) => { let y = Infinity; for (const o of part.meshes) { const P = o.geometry.attributes.position, I = o.geometry.index; for (let i = 0; i < I.count; i++) y = Math.min(y, P.getY(I.getX(i))); } return y; };
  const hem = low(parts.tops);
  if (hem > m.hips * m.up || male) return; // tucked in, or a jacket with its own waistband
  const push = (part, by) => {
    for (const o of part.meshes) {
      const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, used = new Set(g.index.array);
      for (const i of used) { const d = by(P.getY(i)); if (d) P.setXYZ(i, P.getX(i) + N.getX(i) * d, P.getY(i) + N.getY(i) * d * 0.3, P.getZ(i) + N.getZ(i) * d); }
      P.needsUpdate = true;
    }
  };
  push(parts.tops, (y) => 0.016 * (1 - step(hem, hem + 0.16, y)));
  push(parts.bottoms, (y) => -0.012 * step(hem - 0.03, hem + 0.03, y));
}

// For every texel: where on the body it is (x, y, z in body units), NaN where the model doesn't use the texture.
function* bake(part, w, h) {
  if (part.where) return part.where;
  const out = new Float32Array(w * h * 3).fill(NaN);
  part.lo = Infinity; part.wide = 0;
  for (const mesh of part.meshes) {
    const g = mesh.geometry, P = g.attributes.position, U = g.attributes.uv, I = g.index, n = I ? I.count : P.count;
    const orig = g.userData.rest || P.array;
    for (let t = 0; t < n; t += 3) {
      if (t % 300 === 0) yield;
      const id = [0, 1, 2].map((k) => (I ? I.getX(t + k) : t + k));
      const q = id.map((i) => { const u = U.getX(i), v = U.getY(i); return [(u - Math.floor(u)) * w, (v - Math.floor(v)) * h, orig[i * 3] / m.up, orig[i * 3 + 1] / m.up, orig[i * 3 + 2] / m.up]; });
      const [a, b, c] = q, area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-6) continue;
      for (const r of q) { part.lo = Math.min(part.lo, r[3]); part.wide = Math.max(part.wide, Math.abs(r[2])); }
      const pad = 2, x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - pad)), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0]) + pad));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - pad)), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1]) + pad));
      // Two texels past each edge, so no old colour shines through at a seam.
      const e = [Math.hypot(c[0] - b[0], c[1] - b[1]), Math.hypot(a[0] - c[0], a[1] - c[1]), Math.hypot(b[0] - a[0], b[1] - a[1])].map((l) => (-pad * l) / Math.abs(area));
      for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const X = px + 0.5, Y = py + 0.5;
        const k0 = ((b[0] - X) * (c[1] - Y) - (c[0] - X) * (b[1] - Y)) / area, k1 = ((c[0] - X) * (a[1] - Y) - (a[0] - X) * (c[1] - Y)) / area, k2 = 1 - k0 - k1;
        if (k0 < e[0] || k1 < e[1] || k2 < e[2]) continue;
        const o = (py * w + px) * 3, inside = k0 >= 0 && k1 >= 0 && k2 >= 0;
        if (!inside && out[o] === out[o]) continue;
        out[o] = k0 * a[2] + k1 * b[2] + k2 * c[2]; out[o + 1] = k0 * a[3] + k1 * b[3] + k2 * c[3]; out[o + 2] = (k0 * a[4] + k1 * b[4] + k2 * c[4]) * m.front;
      }
    }
  }
  // The colour at every edge is carried on for 14 texels, or the old cloth shines through the seams when she is small.
  let edge = []; const seen = new Uint8Array(w * h), from = [];
  for (let i = 0; i < w * h; i++) if (out[i * 3] === out[i * 3]) seen[i] = 1;
  yield;
  const near = (i) => { const x = i % w; return [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < w * h ? i + w : -1]; };
  for (let i = 0; i < w * h; i++) {
    if (i % (w * 16) === 0) yield;
    const x = i % w; // near(i), without making a list for each of two million texels
    if (seen[i] && ((x && !seen[i - 1]) || (x < w - 1 && !seen[i + 1]) || (i >= w && !seen[i - w]) || (i + w < w * h && !seen[i + w]))) edge.push(i);
  }
  for (let r = 0; r < 14 && edge.length; r++) {
    const next = [];
    for (const i of edge) for (const j of near(i)) if (j >= 0 && !seen[j]) { seen[j] = 1; from.push(j, i); next.push(j); }
    edge = next; yield;
  }
  part.seam = from;
  return (part.where = out);
}
function setMap(part, tex) {
  for (const x of part.mats) for (const k of ['map', 'shadeMultiplyTexture']) if (x[k]) x[k] = tex;
}
// Paints one part a little at a time and returns what puts it on.
function* paint(kind, fn) {
  const part = parts[kind];
  if (!part) return () => {};
  if (!fn) return () => { setMap(part, part.tex); part.canvasTex?.dispose(); part.canvasTex = null; };
  const img = part.tex.image, k = Math.min(1, 1024 / img.width), w = Math.round(img.width * (kind === 'skin' ? 1 : k)), h = Math.round(img.height * (kind === 'skin' ? 1 : k));
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h), d = px.data, where = part.where || (yield* bake(part, w, h)), tone = TONES[kind], p = { x: 0, y: 0, z: 0, ax: 0, front: true, hem: 0, cuff: 0, light: 0 };
  for (let i = 0, o = 0; i < d.length; i += 4, o += 3) {
    if (i % (w * 64) === 0) yield;
    if (where[o] !== where[o]) continue;
    p.x = where[o]; p.y = where[o + 1]; p.z = where[o + 2]; p.ax = Math.abs(p.x); p.front = p.z > 0;
    p.hem = p.y - part.lo; p.cuff = kind === 'tops' ? part.wide - p.ax : 1;
    if (kind === 'tops' && p.ax > m.shoulder) p.hem = 1; // under the sleeves isn't the hem
    const v = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255, li = tone.light && v > tone.split;
    p.light = li ? 1 : 0;
    const c = fn(p, m);
    if (!c) continue;
    const [a, b] = li ? tone.light : tone.dark, s = 0.7 + 0.36 * Math.min(1.1, Math.max(0, (v - a) / (b - a)));
    d[i] = Math.min(255, c[0] * s); d[i + 1] = Math.min(255, c[1] * s); d[i + 2] = Math.min(255, c[2] * s);
  }
  for (let i = 0; i < part.seam.length; i += 2) { const to = part.seam[i] * 4, s = part.seam[i + 1] * 4; d[to] = d[s]; d[to + 1] = d[s + 1]; d[to + 2] = d[s + 2]; }
  g.putImageData(px, 0, 0);
  const tex = new THREE.CanvasTexture(canvas), t0 = part.tex;
  Object.assign(tex, { flipY: t0.flipY, colorSpace: t0.colorSpace, wrapS: t0.wrapS, wrapT: t0.wrapT, magFilter: t0.magFilter, minFilter: t0.minFilter, channel: t0.channel, anisotropy: 4 });
  return () => { setMap(part, tex); part.canvasTex?.dispose(); part.canvasTex = tex; };
}
// Skin that is painted as cloth stands out a little, so a sleeve or sock has an edge.
function thicken(o) {
  for (const mesh of parts.skin?.meshes || []) {
    const g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal;
    if (!N) continue;
    const rest = (g.userData.rest ||= P.array.slice()), q = {};
    for (let i = 0; i < P.count; i++) {
      q.x = rest[i * 3] / m.up; q.y = rest[i * 3 + 1] / m.up; q.z = (rest[i * 3 + 2] / m.up) * m.front; q.ax = Math.abs(q.x); q.front = q.z > 0; q.cuff = q.hem = 1; q.light = 0;
      const by = o?.skin && o.skin(q, m) ? (arm(q, m, m.wrist) ? o.sleeve || 0 : o.sock || 0) * m.up : 0;
      for (let k = 0; k < 3; k++) P.array[i * 3 + k] = rest[i * 3 + k] + N.array[i * 3 + k] * by;
    }
    P.needsUpdate = true;
  }
}

// ---------- worn on the head ----------
let hat = null, phones = null;
/** Headphones, while she plays on her PC. */
export function wearHeadphones(on) {
  if (phones) phones.visible = on;
  if (!on || phones || !head) return;
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c }), R = male ? 0.108 : 0.112;
  phones = new THREE.Group();
  const band = new THREE.Mesh(new THREE.TorusGeometry(R, 0.009, 10, 30, Math.PI), lam('#3b2a46'));
  phones.add(band);
  for (const side of [-1, 1]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.028, 20), lam('#e8a0b8')), pad = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 20), lam('#3b2a46'));
    cup.rotation.z = pad.rotation.z = Math.PI / 2; cup.position.set(side * (R + 0.006), -0.012, 0); pad.position.set(side * (R - 0.014), -0.012, 0);
    phones.add(cup, pad);
  }
  phones.position.set(0, 0.095, 0.008);
  head.add(phones);
}
function wearHat(on) {
  if (hat) hat.visible = on;
  if (!on || hat || !head) return;
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c }), R = 0.098;
  hat = new THREE.Group();
  // A cone that flops over to one side, a fur brim and a bobble.
  const cone = new THREE.ConeGeometry(R, 0.24, 28, 14, true), P = cone.attributes.position;
  for (let i = 0; i < P.count; i++) { const k = (P.getY(i) + 0.12) / 0.24, b = k * k; P.setX(i, P.getX(i) + b * 0.12); P.setY(i, P.getY(i) - b * 0.085); P.setZ(i, P.getZ(i) - b * 0.02); }
  cone.computeVertexNormals();
  const c = new THREE.Mesh(cone, lam('#b8323e')); c.material.side = THREE.DoubleSide; c.position.y = 0.12;
  const brim = new THREE.Mesh(new THREE.TorusGeometry(R + 0.004, 0.02, 12, 30), lam('#fbf6ee')); brim.rotation.x = Math.PI / 2;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 12), lam('#fbf6ee')); ball.position.set(0.122, 0.15, -0.02);
  hat.add(c, brim, ball);
  hat.position.set(0.008, male ? 0.168 : 0.172, -0.012); hat.rotation.set(-0.16, 0, -0.1);
  head.add(hat);
}

/** What she is wearing now. */
export const wearing = () => worn;
// Everything an outfit needs, then a function that puts it on.
function* sew(name) {
  const o = OUTFITS[name], on = [];
  for (const kind of ['tops', 'bottoms', 'shoes', 'skin']) on.push(yield* paint(kind, o?.[kind]));
  return () => { thicken(o); on.forEach((f) => f()); wearHat(!!o?.hat); worn = name; console.log('[outfit]', name); };
}
const has = (name) => !!parts && (!!OUTFITS[name] || name === 'everyday');
/** Puts on an outfit at once ('everyday' = her own clothes). False when there is none of that name or the model can't. */
export function wear(name) {
  if (!has(name)) return false;
  const it = sew(name);
  let r; do r = it.next(); while (!r.done);
  r.value();
  return true;
}
/** The same while she is moving: a few ms per frame, so she never freezes. Gives the function that puts it on, or null. */
export async function prepare(name) {
  if (!has(name)) return null;
  const it = sew(name);
  for (;;) {
    const t = performance.now();
    let r; do r = it.next(); while (!r.done && performance.now() - t < 7);
    if (r.done) return r.value;
    await new Promise((go) => setTimeout(go, 9));
  }
}
/** By herself (Settings: she decides): pajamas late at night, red around Christmas, otherwise another one each day. */
export function outfitFor(d = new Date()) {
  const h = d.getHours(), day = d.getDate();
  if (h >= 22 || h < 6) return 'pajamas';
  if (d.getMonth() === 11 && day >= 23 && day <= 26) return 'santa';
  const l = ['everyday', ...Object.keys(OUTFITS).filter((n) => n !== 'pajamas' && n !== 'santa')];
  return l[Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000) % l.length];
}
