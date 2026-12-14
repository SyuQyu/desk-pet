/**
 * Little 3D props for her activities: a tiny TV on a low table (its screen plays a looping cartoon drawn on a
 * 2D canvas), the pouf she sits on, and her bed. Plain boxes and cylinders with Lambert materials in the kamui
 * palette, built once and hidden until needed; showing one pops it in. The bed hangs under `root`, so it
 * turns with her; the TV and the pouf stand on the floor.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cfg } from './config.js';
import { scene, root } from './stage.js';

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
/** Top of the pouf (world units): her seat. */
export const POUF_TOP = 0.38;

// ---------- the bed (under root, along x: head end at -x) ----------
const bed = new THREE.Group();
const BED_L = 1.62, BED_W = 0.56;
for (const x of [-1, 1]) for (const z of [-1, 1]) bed.add(box(0.06, 0.08, 0.06, C.wood, x * (BED_L / 2 - 0.05), 0.04, z * (BED_W / 2 - 0.05)));
bed.add(box(BED_L, 0.1, BED_W, C.lavDeep, 0, 0.13, 0));                       // frame
bed.add(box(BED_L - 0.04, 0.1, BED_W - 0.04, C.cream, 0, 0.23, 0));           // mattress
bed.add(box(0.07, 0.46, BED_W + 0.02, C.lavender, -BED_L / 2 - 0.02, 0.27, 0)); // headboard
bed.add(box(0.06, 0.3, BED_W + 0.02, C.lavender, BED_L / 2 + 0.02, 0.19, 0));  // footboard
bed.add(box(0.62, 0.04, BED_W - 0.02, C.blossom, 0.46, 0.295, 0));             // quilt over the foot end
const pillow = box(0.28, 0.13, 0.38, C.paper, -0.62, 0.345, 0);
pillow.scale.set(1, 1, 1);
bed.add(pillow);
/** Height of the mattress top under her (world units, before root's scale). */
export const BED_TOP = 0.28;

// ---------- showing and hiding ----------
const all = { tv, pouf, bed };
const want = { tv: 0, pouf: 0, bed: 0 }, k = { tv: 0, pouf: 0, bed: 0 };
for (const [n, g] of Object.entries(all)) { g.visible = false; (n === 'bed' ? root : scene).add(g); }
/** Shows (pops in) or hides a prop: 'tv', 'pouf' or 'bed'. */
export function showProp(name, on = true) { if (all[name]) want[name] = on ? 1 : 0; }
/** Places the pouf (it stands wherever she sits). */
export function poufAt(x) { pouf.position.x = x; }
/** True while a prop is popping in or out (the render loop keeps the full frame rate for it). */
export const propsMoving = () => Object.keys(all).some((n) => Math.abs(k[n] - want[n]) > 0.01);

let screenAcc = 0;
/** Called every frame before drawing. */
export function updateProps(dt) {
  for (const [n, g] of Object.entries(all)) {
    k[n] += (want[n] - k[n]) * Math.min(1, dt * 9);
    if (Math.abs(k[n] - want[n]) < 0.01) k[n] = want[n];
    g.visible = k[n] > 0.01;
    // pop: a slight overshoot on the way in
    const s = k[n] <= 0 ? 0.001 : want[n] ? k[n] + Math.sin(k[n] * Math.PI) * 0.12 : k[n];
    g.scale.setScalar(Math.max(0.001, s));
  }
  if (tv.visible && (screenAcc += dt) > 0.12) { drawShow(screenAcc); screenAcc = 0; }
}
drawShow(0);

// ---------- your own prop models ----------
// models/props/tv.glb, bed.glb, pouf.glb (e.g. a free low-poly model from Sketchfab) replace the built-in ones,
// scaled to the same size and stood on the floor: the TV goes on her little table (its front should face +z
// in the file), the bed lies along its longest side with its head end at -x, the pouf is as tall as hers.
// A mesh or material named "Screen" in a TV model shows her cartoon. Materials become Lambert, like the
// built-in props: same light, and cheaper than PBR on a weak PC.
const FIT = { tv: { h: 0.56, base: 0.2 }, bed: { len: BED_L + 0.1, base: 0 }, pouf: { h: POUF_TOP, base: 0 } };
async function useOwnProp(name, url) {
  const g = all[name], fit = FIT[name];
  const m = (await new GLTFLoader().loadAsync(url)).scene;
  m.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.material;
    if (/screen/i.test(o.name) || /screen/i.test(src?.name || '')) o.material = screen.material;
    else o.material = new THREE.MeshLambertMaterial({ color: src.color, map: src.map || null });
    src.dispose?.();
  });
  let size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
  if (name === 'bed' && size.z > size.x) { m.rotation.y = Math.PI / 2; size = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3()); }
  m.scale.multiplyScalar(fit.len ? fit.len / size.x : fit.h / size.y);
  const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3());
  m.position.set(-c.x, fit.base - box.min.y, -c.z);
  const keep = name === 'tv' ? [g.children[0]] : []; // her table
  g.clear();
  g.add(...keep, m);
  console.log('[props] using your', name, 'model');
}
for (const [name, url] of Object.entries(cfg.props || {})) useOwnProp(name, url).catch((e) => console.error('[props]', name, e.message));
