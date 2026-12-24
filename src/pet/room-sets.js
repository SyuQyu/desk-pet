/**
 * What she does in her room for the pictures (room.js, third word of PET_SELFTEST_ROOM): sits on her pouf and
 *   code | meet   types on a laptop, or is in a call with a headset     read   reads a book
 *   game          plays with a controller                               tea    drinks from a big mug
 *   paint         paints on an easel, beret on
 * Her hands are put on the things by a small two-bone IK that writes into a pose of its own (poses.js POSES.set).
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { S, setEmotion } from './state.js';
import { root } from './stage.js';
import { POSES } from './poses.js';
import { showProp, POUF_TOP } from './props.js';

const C = { ink: '#3b2a46', lavender: '#c9a8d6', lavDeep: '#9d7fae', blossom: '#e8a0b8', deep: '#9c4467', cream: '#f6ecdf', paper: '#fbf5ec', teal: '#5f8fa8', wood: '#a98a8f', woodDark: '#80646f' };
const lam = (c, o) => new THREE.MeshLambertMaterial({ color: c, ...o });
const mesh = (geo, c, x, y, z, to) => { const m = new THREE.Mesh(geo, c.isMaterial ? c : lam(c)); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; to.add(m); return m; };
const box = (w, h, d, c, x, y, z, to) => mesh(new THREE.BoxGeometry(w, h, d), c, x, y, z, to);
const cyl = (a, b, h, c, x, y, z, to) => mesh(new THREE.CylinderGeometry(a, b, h, 28), c, x, y, z, to);
const ball = (r, c, x, y, z, to) => mesh(new THREE.SphereGeometry(r, 20, 14), c, x, y, z, to);
const drawn = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { t, g }; };
const heart = (g, x, y, s) => { g.beginPath(); g.moveTo(x, y + s * 0.9); g.bezierCurveTo(x - s * 1.5, y - s * 0.2, x - s * 0.7, y - s * 1.2, x, y - s * 0.35); g.bezierCurveTo(x + s * 0.7, y - s * 1.2, x + s * 1.5, y - s * 0.2, x, y + s * 0.9); g.fill(); };
const cat = (g, x, y, s) => { g.beginPath(); g.ellipse(x, y, s, s * 0.86, 0, 0, 7); g.fill(); for (const d of [-1, 1]) { g.beginPath(); g.moveTo(x + d * s * 0.95, y - s * 0.2); g.lineTo(x + d * s * 0.82, y - s * 1.35); g.lineTo(x + d * s * 0.2, y - s * 0.75); g.fill(); } };

// ---------- on her head ----------
const bone = (n) => root.getObjectByName(`Normalized_J_Bip_${n}`); // three-vrm's own skeleton: every bone unturned in the T-pose
let head = null;
/** A group at the middle of her head, y up and z where she faces, in world size. */
function onHead(to) { head = new THREE.Group(); head.scale.setScalar(cfg.characterKey === 'male' ? 0.86 : 1); to.add(head); return head; }
function followHead() {
  const h = head && bone('C_Head');
  if (!h) return;
  h.getWorldQuaternion(head.quaternion); if (flip < 0) head.quaternion.multiply(q.setFromAxisAngle(d.set(0, 1, 0), Math.PI));
  h.getWorldPosition(head.position).add(d.set(0, 0.1 * head.scale.x, 0).applyQuaternion(head.quaternion));
}
function headset(to, { ears = false, mic = false } = {}) {
  const band = mesh(new THREE.TorusGeometry(0.13, 0.013, 12, 40, Math.PI), C.paper, 0, 0.01, -0.012, to); band.scale.y = 1.08;
  for (const s of [-1, 1]) {
    cyl(0.05, 0.05, 0.036, C.blossom, s * 0.124, 0, -0.01, to).rotation.z = Math.PI / 2; cyl(0.036, 0.036, 0.04, C.paper, s * 0.128, 0, -0.01, to).rotation.z = Math.PI / 2;
    if (ears) { const e = mesh(new THREE.ConeGeometry(0.042, 0.085, 4), C.paper, s * 0.073, 0.152, -0.012, to); e.rotation.set(0, Math.PI / 4, 0); e.scale.z = 0.5; e.rotation.z = -s * 0.42; const i = mesh(new THREE.ConeGeometry(0.026, 0.055, 4), C.blossom, s * 0.073, 0.147, 0.004, to); i.rotation.set(0, Math.PI / 4, -s * 0.42); i.scale.z = 0.5; }
  }
  if (mic) { const m = [[0.124, -0.03, 0.01], [0.112, -0.066, 0.06], [0.07, -0.082, 0.105]].map((x) => new THREE.Vector3(...x)); mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(m), 16, 0.005, 8), C.paper, 0, 0, 0, to); ball(0.013, C.ink, 0.066, -0.083, 0.107, to); }
}

// ---------- her hands ----------
const v = () => new THREE.Vector3(), a = v(), b = v(), c = v(), t = v(), d = v(), pole = v(), el = v(), q = new THREE.Quaternion(), pq = new THREE.Quaternion(), e = new THREE.Euler();
let flip = 1; // -1: a VRM 0 model, which looks the other way
const m0 = new THREE.Matrix4(), m1 = new THREE.Matrix4(), fx = v(), fy = v(), fz = v();
const frame = (m, f, p) => { fx.copy(f).normalize(); fz.crossVectors(fx, p).normalize(); fy.crossVectors(fz, fx); return m.makeBasis(fx, fy, fz); };
/**
 * Bends the arm so the wrist gets to `at` (world), the elbow pointing to `out`, the fingers pointing along `f` with the
 * palm facing `p`; goes into the pose, so the next frame has it.
 */
function reach(side, at, out, f, p) {
  const N = side === 'left' ? 'L' : 'R', n = (x) => bone(`${N}_${x}`), up = n('UpperArm'), low = n('LowerArm'), hand = n('Hand');
  if (!up) return;
  up.getWorldPosition(a); low.getWorldPosition(b); hand.getWorldPosition(c);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c); t.copy(at).sub(a);
  const far = Math.min(t.length(), (l1 + l2) * 0.995); t.normalize();
  const x = (l1 * l1 - l2 * l2 + far * far) / (2 * far), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  pole.copy(out).addScaledVector(t, -out.dot(t)).normalize();
  el.copy(a).addScaledVector(t, x).addScaledVector(pole, h);
  const put = (node, child, from, to, parent) => {
    d.copy(to).sub(from).normalize().applyQuaternion(pq.copy(parent).invert());
    q.setFromUnitVectors(child.position.clone().normalize(), d); e.setFromQuaternion(q);
    POSES.set.bones[`${side}${node}`] = [e.x * flip, e.y, e.z * flip];
    return parent.clone().multiply(q);
  };
  const w = put('UpperArm', low, a, el, up.parent.getWorldQuaternion(new THREE.Quaternion()));
  const lw = put('LowerArm', hand, el, t.multiplyScalar(far).add(a), w);
  if (!f) return;
  // In the T-pose her fingers point sideways and her palms down.
  q.setFromRotationMatrix(frame(m1, f, p).multiply(frame(m0, d.set(side === 'left' ? flip : -flip, 0, 0), v().set(0, -1, 0)).invert()));
  e.setFromQuaternion(q.premultiply(lw.invert()));
  POSES.set.bones[`${side}Hand`] = [e.x * flip, e.y, e.z * flip];
}

// ---------- the sets ----------
const table = (to, w = 0.86, y = 0.6, z = 0.32, dd = 0.36) => {
  box(w, 0.035, dd, C.wood, 0, y, z, to);
  for (const x of [-1, 1]) for (const zz of [-1, 1]) cyl(0.018, 0.014, y, C.woodDark, x * (w / 2 - 0.05), y / 2, z + zz * (dd / 2 - 0.05), to);
  return y + 0.018;
};
const mug = (to, x, y, z, k = 1) => { const g = new THREE.Group(); g.position.set(x, y, z); g.scale.setScalar(k); to.add(g); cyl(0.04, 0.035, 0.08, C.blossom, 0, 0.04, 0, g); cyl(0.034, 0.034, 0.004, C.woodDark, 0, 0.079, 0, g); mesh(new THREE.TorusGeometry(0.024, 0.007, 8, 20), C.blossom, 0.045, 0.04, 0, g); return g; };
const wide = (s) => v().set(s * 0.55, -1, -0.15);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const KEYS = [V(-0.25, -0.25, 1), V(0.25, -0.25, 1), V(0, -1, -0.2)]; // typing: fingers ahead, palms down
/** Both hands, mirrored: fingers along f and palm to p, given for her left one. */
const both = (f, p) => { reach('left', L, wide(1), f, p); reach('right', R, wide(-1), v().copy(f).setX(-f.x), v().copy(p).setX(-p.x)); };
const L = v(), R = v();

function laptop(to, y) {
  const g = new THREE.Group(); g.position.set(0, y, 0.3); to.add(g);
  box(0.34, 0.014, 0.22, C.lavender, 0, 0.007, -0.02, g); box(0.3, 0.003, 0.11, C.ink, 0, 0.0155, -0.045, g);
  const lid = new THREE.Group(); lid.position.set(0, 0.012, 0.09); lid.rotation.x = 0.3; g.add(lid);
  box(0.34, 0.215, 0.01, C.lavender, 0, 0.107, 0, lid);
  mesh(new THREE.PlaneGeometry(0.31, 0.185), new THREE.MeshBasicMaterial({ color: '#cfeaf2' }), 0, 0.107, -0.006, lid).rotation.y = Math.PI;
  const back = drawn(256, 160, (x) => { x.clearRect(0, 0, 256, 160); x.fillStyle = C.paper; heart(x, 128, 84, 26); x.fillStyle = C.blossom; cat(x, 48, 116, 17); x.fillStyle = C.teal; x.beginPath(); x.arc(212, 42, 15, 0, 7); x.fill(); x.fillStyle = C.deep; x.fillRect(186, 116, 44, 14); });
  mesh(new THREE.PlaneGeometry(0.33, 0.206), lam('#ffffff', { map: back.t, transparent: true }), 0, 0.107, 0.0056, lid).castShadow = false;
}

const SETS = {
  code(to) {
    const y = table(to); laptop(to, y); mug(to, -0.31, y, 0.3);
    const duck = new THREE.Group(); duck.position.set(0.3, y, 0.34); duck.rotation.y = -0.4; to.add(duck);
    ball(0.034, '#f2cf7a', 0, 0.028, 0, duck).scale.set(1, 0.8, 1.2); ball(0.024, '#f2cf7a', 0, 0.066, 0.016, duck); ball(0.009, '#e08a5a', 0, 0.062, 0.04, duck); for (const s of [-1, 1]) ball(0.004, C.ink, s * 0.011, 0.073, 0.035, duck);
    const LIT = cfg.selftestRoom.startsWith('late') ? 0.28 : 0.03, glow = new THREE.PointLight('#a9dcf0', LIT, 1.2, 1.4); glow.position.set(0, y + 0.16, 0.2); to.add(glow);
    return (s) => {
      // Typing in bursts, a look at the result, on again.
      const on = (s % 3.4) < 2.5 ? 1 : 0.1;
      L.set(0.075 + Math.sin(s * 5) * 0.014 * on, y + 0.05 + Math.abs(Math.sin(s * 13)) * 0.016 * on, 0.13); R.set(-0.075 + Math.sin(s * 4.3) * 0.014 * on, y + 0.05 + Math.abs(Math.cos(s * 11)) * 0.016 * on, 0.13);
      both(KEYS[0], KEYS[2]);
      glow.intensity = LIT * (1 + Math.sin(s * 7) * 0.12); look(0.02, 0.2);
    };
  },
  meet(to) {
    const y = table(to); laptop(to, y); mug(to, -0.31, y, 0.3); headset(onHead(to), { mic: true });
        return (s) => {
      // One hand waves about while she talks, then she nods along.
      const talk = (s % 3.6) < 2.2; S.talking = talk;
      const k = talk ? 1 : 0;
      L.set(0.2 + Math.sin(s * 3.2) * 0.03 * k, y + 0.05 + (0.17 + Math.sin(s * 4.1) * 0.03) * (eased.meet || 0), 0.13); R.set(-0.09, y + 0.05, 0.13);
      const up = smooth('meet', k); reach('left', L, wide(1), fz.copy(KEYS[0]).lerp(V(0.25, 1, 0.25), up).clone(), KEYS[2].clone().lerp(V(-0.2, 0.15, 1), up)); reach('right', R, wide(-1), KEYS[1], KEYS[2]); look(0, 0.1 + (talk ? 0 : Math.sin(s * 5) * 0.06));
    };
  },
  game(to) {
    headset(onHead(to), { ears: true });
    const pad = new THREE.Group(); to.add(pad);
    box(0.13, 0.03, 0.065, C.paper, 0, 0, 0, pad); for (const x of [-1, 1]) { const h = mesh(new THREE.CapsuleGeometry(0.021, 0.05, 6, 14), C.paper, x * 0.068, -0.014, 0.012, pad); h.rotation.x = 1.1; h.rotation.z = x * 0.3; }
    for (const [x, z, k] of [[0.045, -0.012, C.deep], [0.058, 0.004, C.teal], [0.032, 0.004, '#f2cf7a'], [0.045, 0.018, C.blossom]]) ball(0.007, k, x, 0.017, z, pad);
    cyl(0.012, 0.012, 0.012, C.ink, -0.042, 0.02, -0.004, pad); cyl(0.011, 0.011, 0.012, C.ink, 0.014, 0.02, 0.02, pad);
    const screen = new THREE.PointLight('#ff9fc0', 0.5, 3, 1.3); screen.position.set(0.1, 0.8, 1.2); to.add(screen);
    const A = ['#ff9fc0', '#8fd0ff', '#ffd98f', '#b79bff'].map((x) => new THREE.Color(x));
    return (s) => {
      // She steers with her whole body.
      const w = Math.sin(s * 1.9) * 0.8 + Math.sin(s * 3.7) * 0.2;
      S.lean = -w * 0.07; pad.position.set(w * 0.045, 0.78 + Math.abs(Math.sin(s * 3.7)) * 0.012, 0.1); pad.rotation.set(0.5, 0, -w * 0.4);
      const y = Math.sin(pad.rotation.z) * 0.085;
      L.set(pad.position.x + 0.1, pad.position.y + y - 0.03, 0.035); R.set(pad.position.x - 0.1, pad.position.y - y - 0.03, 0.035);
      both(V(-0.3, 0.12, 1), V(-1, 0.35, 0));
      screen.color.copy(A[Math.floor(s * 2) % 4]).lerp(A[(Math.floor(s * 2) + 1) % 4], (s * 2) % 1); look(w * 0.08, 0.02);
    };
  },
  paint(to) {
    const hat = onHead(to), be = ball(0.125, C.deep, 0.018, 0.106, -0.03, hat); be.scale.set(1.12, 0.4, 1.12); be.rotation.set(-0.12, 0, -0.16); cyl(0.006, 0.008, 0.03, C.deep, 0.028, 0.162, -0.035, hat);
    const easel = new THREE.Group(); easel.position.set(0.5, 0, 0.16); easel.rotation.y = -0.62; to.add(easel);
    for (const s of [-1, 1]) cyl(0.013, 0.013, 1.28, C.wood, s * 0.16, 0.63, -0.03, easel).rotation.z = s * 0.1;
    box(0.46, 0.028, 0.07, C.wood, 0, 0.62, 0.012, easel); box(0.44, 0.44, 0.022, C.paper, 0, 0.86, 0, easel);
    const art = drawn(256, 256, (x) => { x.fillStyle = C.paper; x.fillRect(0, 0, 256, 256); x.fillStyle = '#7fa9bf'; x.fillRect(14, 14, 228, 228); x.fillStyle = '#ffe3b8'; x.beginPath(); x.arc(178, 78, 34, 0, 7); x.fill(); x.fillStyle = '#c99bb8'; x.beginPath(); x.moveTo(14, 242); x.lineTo(14, 180); x.quadraticCurveTo(80, 140, 150, 186); x.quadraticCurveTo(200, 212, 242, 172); x.lineTo(242, 242); x.fill(); x.fillStyle = C.ink; cat(x, 92, 150, 25); x.beginPath(); x.ellipse(92, 194, 28, 34, 0, 0, 7); x.fill(); });
    mesh(new THREE.PlaneGeometry(0.42, 0.42), lam('#ffffff', { map: art.t }), 0, 0.86, 0.0118, easel);
    const pal = new THREE.Group(); to.add(pal); cyl(0.095, 0.095, 0.01, C.wood, 0, 0, 0, pal).scale.z = 0.75;
    [C.deep, C.teal, '#f2cf7a', C.blossom, C.lavDeep].forEach((k, i) => { ball(0.015, k, Math.cos(i * 1.05 - 0.6) * 0.062, 0.008, Math.sin(i * 1.05 - 0.6) * 0.043, pal).scale.y = 0.5; });
    const brush = new THREE.Group(); to.add(brush); cyl(0.0055, 0.004, 0.17, C.woodDark, 0, 0.02, 0, brush); cyl(0.008, 0.007, 0.022, C.cream, 0, 0.112, 0, brush); mesh(new THREE.ConeGeometry(0.009, 0.03, 12), C.deep, 0, 0.137, 0, brush);
    const tip = v(), hand = v();
    S.actFacing = 0.42;
    return (s) => {
      tip.set(-0.1 + Math.sin(s * 2.1) * 0.07, 0.84 + Math.sin(s * 4.2) * 0.045, 0.03); easel.localToWorld(tip);
      hand.copy(tip).add(d.set(-0.115, -0.06, 0.05)); L.copy(hand).add(d.set(-0.085, -0.03, -0.02));
      reach('left', L, wide(1), V(1, 0.35, 0.1), V(0, -0.5, 0.8)); t.copy(tip).sub(hand).normalize(); brush.position.copy(hand).addScaledVector(t, -0.012); brush.quaternion.setFromUnitVectors(d.set(0, 1, 0), t);
      R.set(-0.1, 0.665, 0.09); reach('right', R, wide(-1), V(0.75, 0.1, 0.65), V(0, 1, 0)); pal.position.set(-0.03, 0.695, 0.15); pal.rotation.set(0.5, 0.3, 0.1);
      look(0.32, 0.03 + Math.sin(s * 2.1) * 0.02);
    };
  },
  read(to) {
    const book = new THREE.Group(); to.add(book);
    const page = drawn(128, 176, (x) => { x.fillStyle = C.paper; x.fillRect(0, 0, 128, 176); x.fillStyle = 'rgba(59,42,70,.35)'; for (let i = 0; i < 13; i++) x.fillRect(14, 16 + i * 11.5, i % 4 === 3 ? 60 : 100, 4); });
    const sheets = [];
    for (const s of [-1, 1]) { const h = new THREE.Group(); h.rotation.y = s * 0.3; book.add(h); box(0.135, 0.19, 0.008, C.deep, s * 0.0675, 0, 0, h); box(0.125, 0.178, 0.014, lam('#ffffff', { map: page.t }), s * 0.0635, 0, -0.01, h); if (s > 0) { const star = mesh(new THREE.CircleGeometry(0.026, 5), '#f2cf7a', 0.0675, 0.01, 0.0045, h); star.rotation.z = 0.3; } }
    const turn = new THREE.Group(); book.add(turn); sheets.push(mesh(new THREE.PlaneGeometry(0.12, 0.172), lam('#ffffff', { map: page.t, side: THREE.DoubleSide }), 0.06, 0, -0.019, turn));
    return (s) => {
      const k = Math.min(1, (s % 3.4) / 0.9), u = k * k * (3 - 2 * k); // a page every few seconds
      turn.rotation.y = 0.3 + u * (Math.PI - 0.6); turn.visible = k < 1;
      book.position.set(0, 0.8 + Math.sin(s * 1.1) * 0.004, 0.12); book.rotation.x = 0.42;
      L.set(0.15, 0.7, 0.13); R.set(-0.15, 0.7, 0.13); both(V(-0.4, 0.9, 0.12), V(-0.25, 0.1, -1));
      look(Math.sin(s * 1.85) * 0.05, 0.2);
    };
  },
  tea(to) {
    const m = mug(to, 0, 0, 0, 1.5), puffs = Array.from({ length: 5 }, () => { const p = mesh(new THREE.SphereGeometry(0.02, 14, 10), new THREE.MeshBasicMaterial({ color: '#fffaf2', transparent: true, depthWrite: false }), 0, 0, 0, to); p.castShadow = false; return p; });
    return (s) => {
      const sip = smooth('sip', (s % 4) < 1.5 ? 1 : 0), y = 0.8 + sip * 0.15, z = 0.09 - sip * 0.04;
      m.position.set(0, y, z); m.rotation.x = -sip * 0.42;
      L.set(0.085, y + 0.03, z - 0.065); R.set(-0.085, y + 0.03, z - 0.065); both(V(-0.12, 0.25, 1), V(-1, 0, 0));
      puffs.forEach((p, i) => { const u = (s * 0.45 + i / 5) % 1; p.position.set(Math.sin(u * 7 + i) * 0.018, y + 0.13 + u * 0.2, z + 0.02); p.scale.setScalar(0.5 + u * 1.1); p.material.opacity = 0.42 * Math.sin(u * Math.PI) * (1 - sip); });
      look(0, 0.1 - sip * 0.02);
    };
  },
};
// ---------- helpers for the sets ----------
const eased = {}; let dt = 0.016;
function smooth(name, to) { const x = eased[name] ?? to; return (eased[name] = x + (to - x) * Math.min(1, dt * 5)); }
/** Where she looks: right and down, as part of the window. */
const look = (x, y) => { S.lookAt = { x: innerWidth * (0.5 + x * 2) + 14, y: innerHeight * 0.36 + y * 1000 }; };

/** Builds a set into the scene, sits her down and returns the function to call every frame with the seconds since. */
export function build(name, scene) {
  const to = new THREE.Group(); scene.add(to);
  POSES.set = { ...POSES.sit, rot: [0, 0, 0], bones: { ...POSES.sit.bones, leftHand: [0, 0, 0], rightHand: [0, 0, 0], ...({ code: { spine: [0.14, 0, 0], chest: [0.08, 0, 0] }, game: { spine: [0.16, 0, 0], chest: [0.08, 0, 0] } }[name] || {}) } };
  const arm = bone('L_UpperArm'), other = bone('R_UpperArm'), hips = bone('C_Hips');
  if (arm) { const inv = hips.getWorldQuaternion(new THREE.Quaternion()).invert(); flip = arm.getWorldPosition(v()).sub(other.getWorldPosition(v())).applyQuaternion(inv).x < 0 ? -1 : 1; }
  S.activity = 'picture'; S.seatLift = POUF_TOP; S.pose = 'set'; showProp('pouf');
  setEmotion({ code: 'thinking', game: 'happy', paint: 'happy', tea: 'neutral', meet: 'neutral', read: 'neutral' }[name], 999);
  const step = SETS[name](to); let was = 0;
  return (s) => { dt = Math.min(0.1, s - was); was = s; step(s); followHead(); };
}
