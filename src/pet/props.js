/**
 * Little 3D props for her activities: a tiny TV on a low table (its screen plays a looping cartoon drawn on a
 * 2D canvas), the pouf she sits on, and her bed. Plain boxes and cylinders with Lambert materials in the kamui
 * palette, built once and hidden until needed; showing one pops it in. The pouf stands right behind her, the bed
 * a step further back; its blanket is laid over whoever lies in it.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cfg } from './config.js';
import { scene, root } from './stage.js';
import { Spring } from './motion.js';
import { SEAT_Z, BED_Z, PHONE } from './poses.js';

const C = {
  ink: '#3b2a46', inkSoft: '#6a5677', lavender: '#c9a8d6', lavDeep: '#9d7fae', blossom: '#e8a0b8',
  blossomDeep: '#9c4467', cream: '#f6ecdf', paper: '#fbf5ec', teal: '#5f8fa8', wood: '#a98a8f',
};
const mat = (c) => new THREE.MeshLambertMaterial({ color: c });
function box(w, h, d, color, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z);
  return m;
}
function cyl(r, h, color, x = 0, y = 0, z = 0, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat(color));
  m.position.set(x, y, z);
  return m;
}

// ---------- the TV ----------
const SCREEN_W = 96, SCREEN_H = 72;
const screenCanvas = document.createElement('canvas');
screenCanvas.width = SCREEN_W; screenCanvas.height = SCREEN_H;
const sx = screenCanvas.getContext('2d');
const screenTex = new THREE.CanvasTexture(screenCanvas);
screenTex.colorSpace = THREE.SRGBColorSpace;
screenTex.magFilter = THREE.NearestFilter; // a chunky, low-res picture, like an old set

const tv = new THREE.Group();
tv.add(box(0.5, 0.2, 0.32, C.wood, 0, 0.1, 0));                 // low table
tv.add(box(0.46, 0.34, 0.3, C.lavender, 0, 0.37, 0));           // cabinet
tv.add(box(0.4, 0.28, 0.02, C.ink, 0, 0.37, 0.151));            // bezel
const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.24), new THREE.MeshBasicMaterial({ map: screenTex }));
screen.position.set(-0.01, 0.37, 0.163);
tv.add(screen);
tv.add(cyl(0.018, 0.012, C.blossom, 0.185, 0.42, 0.16, 12).rotateX(Math.PI / 2)); // knobs
tv.add(cyl(0.018, 0.012, C.teal, 0.185, 0.36, 0.16, 12).rotateX(Math.PI / 2));
for (const s of [-1, 1]) { // rabbit-ear antennas
  const a = cyl(0.006, 0.22, C.inkSoft, s * 0.06, 0.62, 0, 8);
  a.rotation.z = -s * 0.45;
  tv.add(a);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), mat(C.blossom));
  tip.position.set(s * 0.11, 0.72, 0);
  tv.add(tip);
}
tv.position.set(0.5, 0, -0.28);
tv.rotation.y = -1.05; // screen toward her (left) and a little toward the camera
/** Where she sits to watch it (x in world units) and which way she faces (S.facing units). */
export const TV_SEAT = { x: -0.26, facing: 0.7 };
/** The middle of the TV screen, in world units (what she looks at). */
export const TV_LOOK = new THREE.Vector3(0.48, 0.4, -0.28);

// What's on: a blob hopping over pastel hills under a moving sun, with a channel flick now and then.
let showT = 0, staticFor = 0;
function drawShow(dt) {
  showT += dt;
  if (staticFor > 0) {
    staticFor -= dt;
    const img = sx.createImageData(SCREEN_W, SCREEN_H);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 70 + Math.random() * 150;
      img.data[i] = v; img.data[i + 1] = v * 0.92; img.data[i + 2] = v * 1.02; img.data[i + 3] = 255;
    }
    sx.putImageData(img, 0, 0);
  } else {
    const sky = sx.createLinearGradient(0, 0, 0, SCREEN_H);
    sky.addColorStop(0, C.teal); sky.addColorStop(1, C.lavender);
    sx.fillStyle = sky; sx.fillRect(0, 0, SCREEN_W, SCREEN_H);
    sx.fillStyle = C.cream; // sun
    sx.beginPath(); sx.arc(20 + ((showT * 6) % 70), 18, 8, 0, Math.PI * 2); sx.fill();
    sx.fillStyle = C.blossom; // hills
    sx.beginPath(); sx.moveTo(0, SCREEN_H);
    for (let x = 0; x <= SCREEN_W; x += 8) sx.lineTo(x, 52 + Math.sin(x * 0.08 + showT * 0.8) * 5);
    sx.lineTo(SCREEN_W, SCREEN_H); sx.fill();
    const bx = (showT * 22) % (SCREEN_W + 20) - 10, by = 44 - Math.abs(Math.sin(showT * 4)) * 16;
    sx.fillStyle = C.paper; // the blob, with two eyes
    sx.beginPath(); sx.ellipse(bx, by, 8, 7, 0, 0, Math.PI * 2); sx.fill();
    sx.fillStyle = C.ink; sx.fillRect(bx - 3, by - 2, 2, 2); sx.fillRect(bx + 2, by - 2, 2, 2);
    if (Math.random() < 0.004) staticFor = 0.35;
  }
  sx.fillStyle = 'rgba(59, 42, 70, 0.18)'; // scanlines
  for (let y = 0; y < SCREEN_H; y += 3) sx.fillRect(0, y, SCREEN_W, 1);
  screenTex.needsUpdate = true;
}
/** A reaction-worthy moment on her TV: a channel flick. */
export function flickTv() { staticFor = 0.4; }

// ---------- the pouf she sits on ----------
const pouf = new THREE.Group();
pouf.add(cyl(0.15, 0.32, C.blossomDeep, 0, 0.16, 0));
pouf.add(cyl(0.165, 0.07, C.blossom, 0, 0.345, 0));
pouf.position.z = SEAT_Z; // under root: always right behind her
/** Top of the pouf (world units): her seat. */
export const POUF_TOP = 0.38;

// ---------- the bed (along x: head end at -x) ----------
const bed = new THREE.Group();
const BED_L = 1.46, BED_W = 0.56;
for (const x of [-1, 1]) for (const z of [-1, 1]) bed.add(box(0.06, 0.08, 0.06, C.wood, x * (BED_L / 2 - 0.05), 0.04, z * (BED_W / 2 - 0.05)));
bed.add(box(BED_L, 0.1, BED_W, C.lavDeep, 0, 0.13, 0));                       // frame
bed.add(box(BED_L - 0.04, 0.1, BED_W - 0.04, C.cream, 0, 0.23, 0));           // mattress
bed.add(box(0.07, 0.46, BED_W + 0.02, C.lavender, -BED_L / 2 - 0.02, 0.27, 0)); // headboard
bed.add(box(0.06, 0.3, BED_W + 0.02, C.lavender, BED_L / 2 + 0.02, 0.19, 0));  // footboard
const pillow = box(0.28, 0.1, 0.38, C.paper, -0.53, 0.32, 0);
pillow.scale.set(1, 1, 1);
bed.add(pillow);
/** Height of the mattress top under her (world units, before root's scale). */
export const BED_TOP = 0.28;

/** The bed stands turned this much, and so does she while she is on it (S.facing units). */
export const BED_FACING = 0.26;

// The blanket: a sheet of cloth laid over the mattress and over her: every point rests on whatever part of her
// is under it. coverBed(1) pulls it up to her chest, coverBed(0) folds it back to the foot end.
const NX = 30, NZ = 20, HANG = 4, FOOT_X = BED_L / 2 + 0.01, THICK = 0.022;
const cloth = new THREE.BufferGeometry();
{
  const idx = [], col = new Float32Array((NX + 1) * (NZ + 1) * 3), pink = new THREE.Color(C.blossom), cuff = new THREE.Color(C.paper);
  for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
    const v = i * (NZ + 1) + j, c = i < 3 ? cuff : pink;
    col.set([c.r, c.g, c.b], v * 3);
    if (i < NX && j < NZ) idx.push(v, v + 1, v + NZ + 1, v + 1, v + NZ + 2, v + NZ + 1);
  }
  cloth.setIndex(idx);
  cloth.setAttribute('position', new THREE.BufferAttribute(new Float32Array((NX + 1) * (NZ + 1) * 3), 3));
  cloth.setAttribute('color', new THREE.BufferAttribute(col, 3));
}
const blanket = new THREE.Mesh(cloth, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
blanket.frustumCulled = false;
const cover = new Spring(); let coverTo = 0;
const LOOSE = cfg.characterKey === 'male' ? 0.03 : 0; // Ren's wide trousers: the blanket lies that much higher over him
export function coverBed(k) { coverTo = k; }
// The parts of her that hold the blanket up: [from, to, radius at each].
const PARTS = [['hips', 'chest', 0.135, 0.12], ['hips', 'leftLowerLeg', 0.13, 0.065], ['leftLowerLeg', 'leftFoot', 0.065, 0.05],
  ['hips', 'rightLowerLeg', 0.13, 0.065], ['rightLowerLeg', 'rightFoot', 0.065, 0.05],
  ['leftFoot', 'leftToes', 0.075, 0.06], ['rightFoot', 'rightToes', 0.075, 0.06]];
const pa = new THREE.Vector3(), pb = new THREE.Vector3(), H = new Float32Array((NX + 1) * (NZ + 1)), H2 = new Float32Array(H.length);
function drape(rig) {
  const parts = [];
  if (rig?.point) for (const [a, b, ra, rb] of PARTS) {
    if (!rig.point(a, pa) || !rig.point(b, pb)) continue;
    bed.worldToLocal(pa); bed.worldToLocal(pb);
    parts.push([pa.x, pa.y, pa.z, pb.x - pa.x, pb.y - pa.y, pb.z - pa.z, ra, rb]);
  }
  const x0 = FOOT_X - 0.2 + (-0.2 - FOOT_X + 0.2) * cover.x, half = BED_W / 2 - 0.005, at = cloth.attributes.position.array;
  const px = (i) => x0 + (FOOT_X - x0) * (i / NX), pz = (j) => -half + (2 * half * Math.min(j, NZ - HANG)) / (NZ - HANG);
  for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
    const x = px(i), z = pz(j);
    let y = BED_TOP + THICK * (1 + 1.6 * (1 - cover.x)); // folded up it is a thicker pile
    for (const [ax, ay, az, dx, dy, dz, ra, rb] of parts) {
      const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const r = ra + (rb - ra) * u + THICK + LOOSE, d = Math.hypot(x - ax - dx * u, z - az - dz * u), cy = ay + dy * u;
      if (cy > BED_TOP + 0.32) continue; // she is sitting up: not under it
      if (d < r) y = Math.max(y, cy + Math.sqrt(r * r - d * d));
      else if (d < r + 0.14) { const f = 1 - (d - r) / 0.14; y = Math.max(y, BED_TOP + THICK + (cy - BED_TOP) * f * f); }
    }
    H[i * (NZ + 1) + j] = y;
  }
  for (let pass = 0; pass < 3; pass++) { // cloth doesn't follow every hollow
    for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
      const g = (a, b) => H[Math.min(NX, Math.max(0, a)) * (NZ + 1) + Math.min(NZ, Math.max(0, b))];
      H2[i * (NZ + 1) + j] = Math.max(g(i, j) * 0.4 + (g(i - 1, j) + g(i + 1, j) + g(i, j - 1) + g(i, j + 1)) * 0.15, g(i, j) - 0.02);
    }
    H.set(H2);
  }
  for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
    const v = i * (NZ + 1) + j, over = Math.max(0, j - (NZ - HANG)); // the last rows hang down over the front
    at[v * 3] = px(i); at[v * 3 + 1] = H[v] + (BED_TOP - 0.11 - H[v]) * (over / HANG); at[v * 3 + 2] = pz(j) + (over ? 0.02 + Math.sin(px(i) * 21) * 0.006 * over : 0);
  }
  cloth.attributes.position.needsUpdate = true;
  cloth.computeVertexNormals();
}

// ---------- her laptop, phone and PC (all in her own space: they turn with her) ----------
// One small picture for whichever is on: code scrolling by, a chat, or a little jumping game.
const work = document.createElement('canvas'); work.width = 96; work.height = 60;
const wx = work.getContext('2d'), workTex = new THREE.CanvasTexture(work);
workTex.colorSpace = THREE.SRGBColorSpace; workTex.magFilter = THREE.NearestFilter;
const lit = new THREE.MeshBasicMaterial({ map: workTex });
let workT = 0; const LINES = Array.from({ length: 24 }, (_, i) => [(i * 7) % 4, 0.25 + ((i * 37) % 60) / 100, [C.blossom, C.lavender, C.teal, C.cream][(i * 5) % 4]]);
function drawWork(dt) {
  workT += dt;
  wx.fillStyle = C.ink; wx.fillRect(0, 0, 96, 60);
  if (pc.visible) { // blocks come, the blob jumps, the score counts
    wx.fillStyle = C.teal; wx.fillRect(0, 0, 96, 46); wx.fillStyle = C.lavDeep; wx.fillRect(0, 46, 96, 14);
    const x = 96 - ((workT * 46) % 120), up = Math.max(0, 1 - ((x - 20) / 22) ** 2) * 20;
    wx.fillStyle = C.blossomDeep; wx.fillRect(x, 36, 8, 10);
    wx.fillStyle = C.paper; wx.beginPath(); wx.ellipse(22, 40 - up, 6, 5.5, 0, 0, Math.PI * 2); wx.fill();
    wx.fillStyle = C.ink; wx.fillRect(22, 38 - up, 1.6, 2); wx.fillRect(25, 38 - up, 1.6, 2);
    wx.fillStyle = C.cream; wx.fillRect(64, 5, 6 + ((workT * 2) % 24), 4);
  } else {
    const row = Math.floor(workT * 1.6);
    for (let i = 0; i < 8; i++) { const [ind, len, col] = LINES[(row + i) % LINES.length]; wx.fillStyle = col; wx.fillRect(6 + ind * 7, 5 + i * 6.6, len * 60 * (i === 7 ? (workT * 1.6) % 1 : 1), 3); }
  }
  workTex.needsUpdate = true;
}
const heartShape = new THREE.Shape(); heartShape.moveTo(0, -0.02); heartShape.bezierCurveTo(-0.04, 0.008, -0.02, 0.03, 0, 0.012); heartShape.bezierCurveTo(0.02, 0.03, 0.04, 0.008, 0, -0.02);
const laptop = new THREE.Group();
laptop.add(box(0.3, 0.014, 0.2, C.lavender, 0, 0, 0), box(0.25, 0.003, 0.09, C.ink, 0, 0.008, 0.03));
{
  const lid = new THREE.Group(); lid.position.set(0, 0.006, 0.1); lid.rotation.x = 0.32; // hinge at the far side, leaning away from her
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.276, 0.17), lit); face.position.set(0, 0.098, -0.0065); face.rotation.y = Math.PI;
  const logo = new THREE.Mesh(new THREE.ShapeGeometry(heartShape), new THREE.MeshBasicMaterial({ color: C.paper })); logo.position.set(0, 0.1, 0.0068);
  lid.add(box(0.3, 0.194, 0.011, C.lavender, 0, 0.097, 0), face, logo); laptop.add(lid);
}
const phone = new THREE.Group();
phone.add(box(0.082, 0.166, 0.009, C.blossom, 0, 0, 0), box(0.022, 0.032, 0.004, C.ink, -0.021, 0.058, 0.006));
{ const face = new THREE.Mesh(new THREE.PlaneGeometry(0.073, 0.153), lit); face.position.z = -0.0052; face.rotation.y = Math.PI; phone.add(face); }
const DESK_Y = POUF_TOP + 0.245, pc = new THREE.Group();
pc.add(box(0.74, 0.028, 0.44, C.wood, 0, DESK_Y, 0.24));
for (const x of [-0.33, 0.33]) for (const z of [0.06, 0.42]) pc.add(box(0.032, DESK_Y, 0.032, C.inkSoft, x, DESK_Y / 2, z));
pc.add(box(0.27, 0.014, 0.095, C.cream, 0.0, DESK_Y + 0.02, 0.1), box(0.25, 0.006, 0.075, C.lavender, 0.0, DESK_Y + 0.028, 0.1), box(0.04, 0.02, 0.06, C.blossom, -0.19, DESK_Y + 0.024, 0.1));
{
  const mon = new THREE.Group(); mon.position.set(0.05, DESK_Y + 0.014, 0.33); mon.rotation.y = 0.8; // turned a little to the camera, so the game can be seen
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.39, 0.235), lit); face.position.set(0, 0.2, -0.0135); face.rotation.y = Math.PI;
  mon.add(box(0.13, 0.01, 0.1, C.ink, 0, 0.005, 0), box(0.03, 0.12, 0.02, C.ink, 0, 0.06, 0.012), box(0.42, 0.265, 0.026, C.ink, 0, 0.2, 0), face);
  pc.add(mon);
}
laptop.position.set(0, POUF_TOP + 0.185, 0.03); phone.position.set(PHONE.at[0], POUF_TOP + PHONE.at[1], PHONE.at[2]); phone.rotation.x = PHONE.tilt;
// ---------- a book, coffee, popcorn, a small guitar ----------
const read = new THREE.Group(); let page = null;
for (const side of [-1, 1]) {
  const half = new THREE.Group(); half.rotation.y = side * 0.2;
  half.add(box(0.118, 0.17, 0.006, C.teal, side * 0.059, 0, 0.007), box(0.11, 0.16, 0.012, C.paper, side * 0.056, 0, -0.003));
  read.add(half);
}
read.add(box(0.014, 0.17, 0.008, C.teal, 0, 0, 0.009), box(0.062, 0.03, 0.003, C.cream, 0.062, 0.03, 0.026), box(0.04, 0.008, 0.003, C.blossom, 0.062, -0.012, 0.025));
page = new THREE.Group(); page.add(box(0.108, 0.156, 0.0015, C.cream, 0.054, 0, 0)); page.position.z = -0.011; read.add(page);
const coffee = new THREE.Group();
coffee.add(cyl(0.04, 0.088, C.blossom, 0, 0, 0, 28), cyl(0.035, 0.004, '#5b3a34', 0, 0.0435, 0));
{ const h = new THREE.Mesh(new THREE.ShapeGeometry(heartShape), new THREE.MeshBasicMaterial({ color: C.paper })); h.position.set(0, 0, 0.0425); coffee.add(h); }
const steam = [0, 1, 2].map((i) => { const s = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), new THREE.MeshBasicMaterial({ color: C.paper, transparent: true, opacity: 0, depthWrite: false })); s.userData.at = i / 3; coffee.add(s); return s; });
const snack = new THREE.Group(); let kernel = null;
{
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 8; const g = cv.getContext('2d');
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? C.paper : C.blossomDeep; g.fillRect(i * 8, 0, 8, 8); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.x = 2;
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.12, 28, 1, true), new THREE.MeshLambertMaterial({ map: t, side: THREE.DoubleSide })); snack.add(b);
  const pop = (x, y, z, r) => { const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat(Math.abs(x * 97) % 2 > 1 ? C.cream : C.paper)); m.position.set(x, y, z); return m; };
  for (let i = 0; i < 26; i++) { const a = i * 2.4, r = 0.012 * Math.sqrt(i); snack.add(pop(Math.cos(a) * r, 0.062 - r * 0.25 + (i % 3) * 0.004, Math.sin(a) * r, 0.013)); }
  kernel = pop(0, 0, 0, 0.012); kernel.visible = false;
}
const guitar = new THREE.Group();
{
  const s = new THREE.Shape(); s.moveTo(-0.125, 0); s.bezierCurveTo(-0.13, 0.105, -0.02, 0.105, 0.012, 0.058); s.bezierCurveTo(0.05, 0.085, 0.115, 0.07, 0.115, 0); s.bezierCurveTo(0.115, -0.07, 0.05, -0.085, 0.012, -0.058); s.bezierCurveTo(-0.02, -0.105, -0.13, -0.105, -0.125, 0);
  const wood = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 18 }), mat('#d49a62')); wood.position.z = -0.025;
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.03, 24), new THREE.MeshBasicMaterial({ color: C.ink })); hole.position.set(0.03, 0, 0.0305);
  guitar.add(wood, hole, box(0.3, 0.032, 0.016, '#6d4636', 0.22, 0, 0.03), box(0.07, 0.044, 0.014, '#8a5a40', 0.4, 0, 0.027), box(0.012, 0.055, 0.008, '#6d4636', -0.062, 0, 0.032));
  for (let i = 0; i < 4; i++) guitar.add(box(0.44, 0.0012, 0.0012, C.cream, 0.155, -0.009 + i * 0.006, 0.0405));
  for (const y of [-0.027, 0.027]) for (const x of [0.385, 0.415]) guitar.add(box(0.008, 0.012, 0.008, C.cream, x, y, 0.027));
}
// Notes that float up beside her head, with music.
const notes = new THREE.Group(), NOTE = [];
for (const ch of ['♪', '♫', '♪']) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'); g.font = 'bold 50px "Segoe UI Symbol", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 7; g.strokeStyle = C.paper; g.strokeText(ch, 32, 34); g.fillStyle = [C.blossomDeep, C.lavDeep, C.teal][NOTE.length]; g.fillText(ch, 32, 34);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false })); s.userData.note = true; NOTE.push(s); notes.add(s);
}
/** Where the notes come from: her head's height (standing or sitting). */
export function floatNotes(y) { notes.userData.y = y; }
const IN_HAND = { phone, read, coffee, snack, guitar };
let propT = 0;
function moveHeld(s, dt) {
  propT += dt;
  const h = s?.held, g = h && IN_HAND[s.activity];
  if (g) { g.position.set(h.at[0], h.at[1] + (s.seatLift || POUF_TOP), h.at[2]); g.rotation.set(h.tilt || 0, 0, h.turn || 0); }
  if (read.visible) { const p = propT % 9, k = Math.min(1, Math.max(0, p / 0.7)); page.visible = p < 0.7; page.rotation.y = 0.2 + (Math.PI - 0.4) * k; }
  if (coffee.visible) for (const m of steam) { const p = (m.userData.at + propT * 0.3) % 1; m.position.set(Math.sin(p * 6 + m.userData.at * 9) * 0.008, 0.055 + p * 0.1, 0); m.scale.setScalar(0.5 + p); m.material.opacity = Math.sin(p * Math.PI) * 0.26 * (h?.busy ? 0 : 1); }
  if (kernel.parent !== root) root.add(kernel);
  kernel.visible = snack.visible && !!h?.bite;
  if (kernel.visible) { const b = h.palm.right[2]; kernel.position.set(h.right[0] + 0.045, h.right[1] + (s.seatLift || POUF_TOP) - 0.045 + b * 0.14, h.right[2] + 0.06 - b * 0.11); }
  if (notes.visible) NOTE.forEach((n, i) => {
    const p = (propT * 0.28 + i / 3) % 1, side = i % 2 ? 1 : -1;
    n.position.set(side * (0.2 + p * 0.07 + Math.sin(p * 7 + i) * 0.02), (notes.userData.y || 1.35) + p * 0.28, 0.05); n.scale.setScalar(0.09 * Math.min(1, p * 5)); n.material.opacity = Math.min(1, (1 - p) * 2.2) * k.notes;
  });
}
/** What she looks at on each of them, in her own space. */
export const SCREENS = { read: new THREE.Vector3(0, POUF_TOP + 0.33, -0.01), guitar: new THREE.Vector3(0.2, POUF_TOP + 0.36, 0), laptop: new THREE.Vector3(0, POUF_TOP + 0.28, 0.13), phone: phone.position, pc: new THREE.Vector3(0.05, DESK_Y + 0.2, 0.3) };

// ---------- showing and hiding ----------
const all = { tv, pouf, bed, laptop, phone, pc, read, coffee, snack, guitar, notes }, HERS = new Set(['pouf', 'laptop', 'phone', 'pc', 'read', 'coffee', 'snack', 'guitar', 'notes']);
const want = Object.fromEntries(Object.keys(all).map((n) => [n, 0])), k = { ...want };
for (const [n, g] of Object.entries(all)) { g.visible = false; (HERS.has(n) ? root : scene).add(g); }
bed.add(blanket);
bed.rotation.y = BED_FACING * 1.1;
/** Shows (pops in) or hides a prop, by its name in `all`. */
export function showProp(name, on = true) { if (all[name]) want[name] = on ? 1 : 0; }
/** True while a prop is popping in or out (the render loop keeps the full frame rate for it). */
export const propsMoving = () => Object.keys(all).some((n) => Math.abs(k[n] - want[n]) > 0.01) || cover.busy(coverTo);

const faded = new Map();
function fade(g, o) {
  if (faded.get(g) === o) return;
  faded.set(g, o);
  g.traverse((m) => { if (m.isMesh && m.material !== lit && !steam.includes(m)) { const see = o < 1; if (m.material.transparent !== see) { m.material.transparent = see; m.material.needsUpdate = true; } m.material.opacity = o; } });
}

let screenAcc = 0, workAcc = 0;
/** Called every frame before drawing, after the rig has posed her. */
export function updateProps(dt, rig, _root, s) {
  for (const [n, g] of Object.entries(all)) {
    k[n] = Math.max(0, Math.min(1, k[n] + (want[n] ? dt : -dt) / 0.32));
    g.visible = k[n] > 0.01;
    // Fades in while it settles to full size, and out the same way.
    fade(g, k[n]);
    g.scale.setScalar((0.9 + 0.1 * k[n]) * (n === 'bed' ? root.scale.x : 1));
  }
  moveHeld(s, dt);
  if (bed.visible) {
    // A step behind her standing spot, whatever size she is drawn at.
    bed.position.set(root.position.x + Math.sin(bed.rotation.y) * BED_Z * root.scale.x, 0, Math.cos(bed.rotation.y) * BED_Z * root.scale.x);
    cover.to(coverTo, 0.2, dt);
    bed.updateMatrixWorld(true);
    drape(rig);
  } else cover.set(coverTo = 0);
  if ((laptop.visible || phone.visible || pc.visible) && (workAcc += dt) > 0.1) { drawWork(workAcc); workAcc = 0; }
  if (tv.visible && (screenAcc += dt) > 0.12) { drawShow(screenAcc); screenAcc = 0; }
}
drawShow(0);

// ---------- your own prop models ----------
// models/props/tv.glb, bed.glb, pouf.glb (e.g. a free low-poly model from Sketchfab) replace the built-in ones,
// scaled to the same size and stood on the floor: the TV goes on her little table (its front should face +z
// in the file), the bed lies along its longest side with its head end at -x, the pouf is as tall as hers.
// A mesh or material named "Screen" in a TV model shows her cartoon. Materials become Lambert, like the
// built-in props: same light, and cheaper than PBR on a weak PC.
const FIT = { tv: { h: 0.56, base: 0.2 }, bed: { len: BED_L + 0.26, x: (BED_L + 0.1) / (BED_L + 0.26), base: 0 }, pouf: { h: POUF_TOP, base: 0 } };
async function useOwnProp(name, url) {
  const g = all[name], fit = FIT[name];
  const m = (await new GLTFLoader().loadAsync(url)).scene;
  m.traverse((o) => {
    if (name === 'bed' && /quilt|blanket|cuff/i.test(o.name)) o.visible = false; // she has her own (above)
    if (!o.isMesh) return;
    const src = o.material;
    if (/screen/i.test(o.name) || /screen/i.test(src?.name || '')) o.material = screen.material;
    else o.material = new THREE.MeshLambertMaterial({ color: src.color, map: src.map || null });
    src.dispose?.();
  });
  let size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
  if (name === 'bed' && size.z > size.x) { m.rotation.y = Math.PI / 2; size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()); }
  m.scale.multiplyScalar(fit.len ? fit.len / size.x : fit.h / size.y);
  if (fit.x) m.scale[m.rotation.y ? 'z' : 'x'] *= fit.x; // a little shorter, not lower
  const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3());
  m.position.set(-c.x, fit.base - box.min.y, -c.z);
  const keep = name === 'tv' ? [g.children[0]] : []; // her table
  g.clear();
  g.add(...keep, m);
  if (name === 'bed') g.add(blanket);
  console.log('[props] using your', name, 'model');
}
// The one who comes over is there sooner when these wait until after.
setTimeout(() => {
  for (const [name, url] of Object.entries(cfg.props || {})) useOwnProp(name, url).catch((e) => console.error('[props]', name, e.message));
}, cfg.friend ? 5000 : 0);
