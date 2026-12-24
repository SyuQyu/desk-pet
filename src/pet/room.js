/**
 * Her room, only for taking pictures (scripts/make-presence-pics.js; PET_SELFTEST_ROOM="day,near"): two walls and a
 * corner, a window with a sky, shelf, plant, lamp, rug, fairy lights, all in the kamui palette. The pet itself never loads this.
 * Light: morning | day | dusk | night | late | party. Shot: near (head and shoulders) | full | sit. A third word puts her to
 * something on her pouf ("night,sit,code": room-sets.js).
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { scene, camera, renderer, root } from './stage.js';
import { S } from './state.js';
import { build } from './room-sets.js';

const [light, shot, set] = cfg.selftestRoom.split(',');
const MOOD = {
  morning: { wall: '#f0d3d3', wallB: '#f7e0cf', floor: '#c9a08a', sky: ['#8fb7d6', '#ffd6bf', '#ffe9b8'], amb: 1.35, key: 2.3, tint: '#ffdcae', lamp: 0, fairy: 0.5 },
  late: { wall: '#3f3660', wallB: '#4a3f6c', floor: '#43324c', sky: ['#121029', '#231f47', '#3d3566'], amb: 0.62, key: 0.62, tint: '#a9b4f0', lamp: 0, fairy: 0.75 },
  day: { wall: '#ead8ea', wallB: '#f3e4e2', floor: '#c39a86', sky: ['#7fb4cf', '#cfe6ea', '#fbeedd'], amb: 1.5, key: 2.0, tint: '#fff3e4', lamp: 0, fairy: 0.55 },
  dusk: { wall: '#c7a6d0', wallB: '#dcb4c8', floor: '#a67a77', sky: ['#5b4a86', '#d886a8', '#ffc9a0'], amb: 1.15, key: 1.7, tint: '#ffd9c4', lamp: 2.2, fairy: 1 },
  night: { wall: '#6d5a86', wallB: '#7b628e', floor: '#6b4f62', sky: ['#1f1b3f', '#3a3268', '#6d568f'], amb: 0.85, key: 0.9, tint: '#cbbdf0', lamp: 3.2, fairy: 1 },
  party: { wall: '#7a5a93', wallB: '#94609a', floor: '#7a5168', sky: ['#241c4a', '#51336f', '#b0588f'], amb: 1.0, key: 1.3, tint: '#ffd2e6', lamp: 1.6, fairy: 1 },
}[light] || {};
const C = { ink: '#3b2a46', lavender: '#c9a8d6', lavDeep: '#9d7fae', blossom: '#e8a0b8', deep: '#9c4467', cream: '#f6ecdf', paper: '#fbf5ec', teal: '#5f8fa8', wood: '#a98a8f', leaf: '#6f9a83', leafDeep: '#537d6c' };

const room = new THREE.Group();
const lam = (color, o) => new THREE.MeshLambertMaterial({ color, ...o });
function add(geo, color, x, y, z, to = room, o) {
  const m = new THREE.Mesh(geo, color.isMaterial ? color : lam(color, o));
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
  to.add(m); return m;
}
const box = (w, h, d, c, x, y, z, to) => add(new THREE.BoxGeometry(w, h, d), c, x, y, z, to);
const cyl = (r1, r2, h, c, x, y, z, to) => add(new THREE.CylinderGeometry(r1, r2, h, 28), c, x, y, z, to);
const ball = (r, c, x, y, z, to) => add(new THREE.SphereGeometry(r, 20, 14), c, x, y, z, to);
const tex = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
};

// Local axes: the corner is at 0,0; wall A runs along +x, wall B along +z.
const HI = 2.9, LONG = 5;
const wood = tex(512, 512, (g, w, h) => {
  g.fillStyle = MOOD.floor; g.fillRect(0, 0, w, h);
  for (let r = 0; r < 8; r++) {
    for (let i = 0; i < 3; i++) { g.fillStyle = `rgba(${i % 2 ? '255,235,225' : '60,30,50'},${0.05 + ((r * 7 + i * 5) % 4) * 0.02})`; g.fillRect(((r * 190 + i * 171) % w), r * 64, 171, 64); }
    g.fillStyle = 'rgba(59,42,70,.28)'; g.fillRect(0, r * 64, w, 2);
  }
});
wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(1.6, 1.6);
box(LONG, 0.1, LONG, lam('#fbf5ec', { map: wood }), LONG / 2, -0.05, LONG / 2);
box(LONG, HI, 0.1, MOOD.wall, LONG / 2, HI / 2, -0.05);
box(0.1, HI, LONG, MOOD.wallB, -0.05, HI / 2, LONG / 2);
box(LONG, 0.12, 0.03, C.paper, LONG / 2, 0.06, 0.015); box(0.03, 0.12, LONG, C.paper, 0.015, 0.06, LONG / 2);

// The window: a sky, a frame, curtains, a sill with a little cactus.
const sky = tex(256, 256, (g, w, h) => {
  const s = g.createLinearGradient(0, 0, 0, h); MOOD.sky.forEach((c, i) => s.addColorStop(i / 2, c)); g.fillStyle = s; g.fillRect(0, 0, w, h);
  if (light === 'day' || light === 'morning') { g.fillStyle = 'rgba(251,245,236,.9)'; for (const [x, y, r] of [[60, 90, 20], [85, 80, 27], [112, 92, 19], [180, 140, 16], [200, 132, 21], [222, 142, 14]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); } }
  else {
    g.fillStyle = C.paper; for (let i = 0; i < 46; i++) g.fillRect((i * 97) % w, (i * 53) % 150, i % 5 ? 1.6 : 3, i % 5 ? 1.6 : 3);
    g.fillStyle = light === 'dusk' ? '#ffe3b8' : '#f6ecdf'; g.beginPath(); g.arc(172, light === 'dusk' ? 168 : 72, 26, 0, 7); g.fill();
  }
  g.fillStyle = light === 'day' || light === 'morning' ? '#8fb39c' : 'rgba(43,30,66,.85)'; // roofs far away
  for (let i = 0; i < 9; i++) { const x = i * 30, t = 22 + ((i * 37) % 34); g.fillRect(x, h - t, 28, t); }
  if (light !== 'day' && light !== 'morning') { g.fillStyle = '#ffd9a0'; for (let i = 0; i < 16; i++) g.fillRect(6 + (i * 43) % 246, h - 8 - (i * 11) % 22, 4, 4); }
});
const win = new THREE.Group(); win.position.set(1.2, 1.42, 0.01); room.add(win);
add(new THREE.PlaneGeometry(0.86, 0.86), new THREE.MeshBasicMaterial({ map: sky }), 0, 0, 0.005, win).castShadow = false;
for (const [w, h, x, y] of [[0.98, 0.06, 0, 0.46], [0.98, 0.06, 0, -0.46], [0.06, 0.98, -0.46, 0], [0.06, 0.98, 0.46, 0], [0.03, 0.86, 0, 0], [0.86, 0.03, 0, 0.08]]) box(w, h, 0.06, C.paper, x, y, 0.03, win);
box(1.1, 0.04, 0.16, C.paper, 0, -0.5, 0.08, win);
cyl(0.012, 0.012, 1.36, C.wood, 0, 0.6, 0.09, win).rotation.z = Math.PI / 2;
for (const s of [-1, 1]) for (let i = 0; i < 5; i++) cyl(0.036, 0.042, 1.2, i % 2 ? C.blossom : '#efb3c6', s * (0.44 + i * 0.05), 0.01, 0.1 + (i % 2) * 0.018, win);
cyl(0.045, 0.035, 0.08, C.deep, -0.24, -0.44, 0.09, win); ball(0.05, C.leaf, -0.24, -0.36, 0.09, win).scale.y = 1.4; ball(0.016, C.blossom, -0.24, -0.285, 0.09, win);

// Wall B: two shelves with books, a plush and a trophy; a picture of a hill under a moon.
const shelf = (y, z, len) => { box(0.22, 0.035, len, C.wood, 0.11, y, z); };
shelf(1.62, 1.0, 0.95); shelf(1.18, 1.0, 0.95);
const BOOKS = [C.deep, C.teal, C.blossom, C.lavDeep, C.cream, C.leafDeep, C.lavender, C.ink];
let bz = 0.58;
for (let i = 0; i < 9; i++) { const t = 0.03 + (i % 3) * 0.009, h = 0.17 + ((i * 5) % 4) * 0.018; box(0.13, h, t, BOOKS[i % 8], 0.11, 1.64 + h / 2, bz + t / 2); bz += t + 0.003; }
ball(0.075, C.paper, 0.12, 1.7, 1.18); ball(0.055, C.paper, 0.13, 1.81, 1.18); for (const s of [-1, 1]) ball(0.02, C.blossom, 0.13, 1.86, 1.18 + s * 0.035); // plush
cyl(0.028, 0.045, 0.05, C.wood, 0.12, 1.665, 1.37); cyl(0.05, 0.025, 0.09, '#e6bd7a', 0.12, 1.735, 1.37);
bz = 0.95;
for (let i = 0; i < 8; i++) { const t = 0.032 + (i % 2) * 0.01, h = 0.16 + ((i * 3) % 4) * 0.02; box(0.13, h, t, BOOKS[(i * 3 + 1) % 8], 0.11, 1.2 + h / 2, bz + t / 2); bz += t + 0.003; }
cyl(0.06, 0.045, 0.1, C.lavender, 0.12, 1.25, 0.68); for (let i = 0; i < 7; i++) { const l = ball(0.045, i % 2 ? C.leaf : C.leafDeep, 0.12 + Math.cos(i * 0.9) * 0.05, 1.33 - (i % 3) * 0.045, 0.68 + Math.sin(i * 0.9) * 0.08); l.scale.set(0.7, 1.2, 0.7); }
// Wall A, right of the window: a poster.
const poster = tex(128, 170, (g, w, h) => {
  g.fillStyle = C.teal; g.fillRect(0, 0, w, h); g.fillStyle = C.cream; g.beginPath(); g.arc(64, 62, 30, 0, 7); g.fill();
  g.fillStyle = C.blossom; g.beginPath(); g.moveTo(0, 170); g.lineTo(0, 120); g.quadraticCurveTo(40, 80, 80, 122); g.quadraticCurveTo(108, 142, 128, 112); g.lineTo(128, 170); g.fill();
  g.fillStyle = C.ink; g.beginPath(); g.ellipse(64, 106, 9, 12, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(56, 98); g.lineTo(57, 86); g.lineTo(64, 94); g.lineTo(71, 86); g.lineTo(72, 98); g.fill(); // a cat
});
box(0.42, 0.55, 0.02, C.paper, 2.25, 1.5, 0.012); add(new THREE.PlaneGeometry(0.37, 0.5), lam('#fbf5ec', { map: poster }), 2.25, 1.5, 0.024);

// Floor: a plant in the corner, a lamp, a low drawer, a round rug under her (placed below, in world space).
cyl(0.15, 0.11, 0.26, C.blossom, 0.42, 0.13, 0.42);
for (let i = 0; i < 9; i++) {
  const a = i * 0.7, leaf = ball(0.12, i % 2 ? C.leaf : C.leafDeep, 0.42 + Math.cos(a) * 0.17, 0.5 + (i % 4) * 0.13, 0.42 + Math.sin(a) * 0.17);
  leaf.scale.set(0.42, 1.5, 0.42); leaf.rotation.set(Math.sin(a) * 0.65, 0, -Math.cos(a) * 0.65);
}
box(0.8, 0.5, 0.36, C.wood, 1.25, 0.29, 0.24); for (const x of [-0.19, 0.19]) for (const y of [0.17, 0.4]) { box(0.35, 0.19, 0.02, C.cream, 1.25 + x, y, 0.425); ball(0.017, C.deep, 1.25 + x, y, 0.44); }
cyl(0.09, 0.09, 0.02, C.wood, 2.1, 0.01, 0.4); cyl(0.012, 0.012, 1.15, C.wood, 2.1, 0.58, 0.4);
const shade = cyl(0.1, 0.17, 0.2, MOOD.lamp ? new THREE.MeshBasicMaterial({ color: '#ffe2b4' }) : C.cream, 2.1, 1.2, 0.4); shade.castShadow = false;

// Fairy lights along both walls; at a party they change colour.
const bulbs = [];
const hang = (from, to, n) => { for (let i = 0; i <= n; i++) { const u = i / n, p = new THREE.Vector3().lerpVectors(from, to, u); p.y -= Math.abs(Math.sin(u * Math.PI * 3)) * 0.13; const b = ball(0.021, new THREE.MeshBasicMaterial({ color: '#ffe0b0' }), p.x, p.y, p.z); b.castShadow = b.receiveShadow = false; bulbs.push(b); } };
hang(new THREE.Vector3(0.04, 2.16, 0.12), new THREE.Vector3(3, 2.16, 0.16), 24); hang(new THREE.Vector3(0.04, 2.16, 0.12), new THREE.Vector3(0.04, 2.16, 2.6), 20);

room.rotation.y = -0.36; room.position.set(-0.5, -0.02, -2.05);
scene.add(room);
const rug = (r, c, y) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.012, 56), lam(c)); m.position.set(0.05, y, 0.05); m.receiveShadow = true; scene.add(m); };
rug(0.98, C.lavDeep, -0.014); rug(0.88, C.cream, -0.011); rug(0.6, C.blossom, -0.008);

// Light: the scene's own two, tinted, with her shadow on the floor; the lamp glows.
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
let key = null;
for (const l of scene.children) { if (l.isHemisphereLight) l.intensity = MOOD.amb; if (l.isDirectionalLight) key = l; }
key.intensity = MOOD.key; key.color.set(MOOD.tint); key.position.set(1.8, 3.4, 3); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 5; key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02;
Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 0.5, far: 10 });
if (MOOD.lamp) { const p = new THREE.PointLight('#ffcf94', MOOD.lamp, 3.2, 1.6); p.position.set(2.1, 1.15, 0.62); room.add(p); }
root.traverse((m) => { if (m.isMesh) m.castShadow = true; });

// A square picture in the top left of the window: the camera a little above, looking down into the room.
document.head.append(Object.assign(document.createElement('style'), { textContent: 'body > :not(canvas) { display: none !important }' }));
renderer.setSize(innerWidth, innerWidth); renderer.setClearColor(MOOD.wall, 1);
camera.fov = 30; camera.aspect = 1;
if (shot === 'sit') { if (set === 'paint') { camera.position.set(0.42, 1.2, 2.35); camera.lookAt(0.2, 0.88, 0); } else { camera.position.set(0.36, 1.2, 2.0); camera.lookAt(0.02, 0.86, 0); } } else if (shot === 'near') { camera.position.set(0.1, 1.5, 1.62); camera.lookAt(0.05, 1.36, 0); } else { camera.position.set(0.2, 1.6, 3.95); camera.lookAt(0.06, 0.86, 0); }
if (cfg.selftestMode === 'drag') { camera.position.set(0.2, 1.75, 4.5); camera.lookAt(0.06, 1.08, 0); } // arms up: a step back
camera.updateProjectionMatrix();

// Carried: off the floor. Walking: through the room, from one side to the other.
const holder = new THREE.Group(); scene.add(holder); holder.add(root);
const act = set && build(set, scene);
const PARTY = ['#ff9fc0', '#ffd98f', '#9fd6e8', '#c9a8ff'].map((c) => new THREE.Color(c)), t0 = performance.now();
(function step() {
  const t = (performance.now() - t0) / 1000;
  if (!S.activity) S.lookAt = { x: innerWidth / 2 + 14, y: innerHeight * 0.36 - 20 }; // into the camera, not at the mouse
  act?.(t);
  if (S.dragging) holder.position.y = 0.1 + Math.sin(t * 2.2) * 0.03;
  if (S.mode === 'walk') holder.position.x = ((t * 0.66) % 2.2) - 1.1;
  if (light === 'party') {
    bulbs.forEach((b, i) => b.material.color.copy(PARTY[(i + Math.floor(t * 3)) % 4]));
    key.color.copy(PARTY[Math.floor(t * 1.5) % 4]).lerp(PARTY[(Math.floor(t * 1.5) + 1) % 4], (t * 1.5) % 1).lerp(new THREE.Color('#fff3ea'), 0.5);
  } else bulbs.forEach((b, i) => b.material.color.set('#ffe0b0').multiplyScalar(MOOD.fairy * (0.86 + 0.14 * Math.sin(t * 2.4 + i * 1.7))));
  requestAnimationFrame(step);
})();
