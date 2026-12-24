/**
 * What keeps her from being a statue, on top of the pose or clip she is in:
 *   sit(...)   seated she shifts her weight, leans, tilts her head, looks up at you, taps a foot
 *   talk(...)  speaking she uses her hands, a gesture for every bit she says, and nods on the stressed parts
 *   mouth(...) a different mouth shape for every syllable instead of one that only opens and shuts
 * Everything goes through springs (motion.js), so nothing starts or stops with a jerk.
 * Units and signs as in poses.js: +x leans forward, y turns to her left, +z tips to her right.
 */
import * as THREE from 'three';
import { Spring, reach } from './motion.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (l) => l[Math.floor(Math.random() * l.length)];
const springs = (...names) => Object.fromEntries(names.map((n) => [n, new Spring()]));

/** A hand's rotation: fingers along `f`, the back of the hand toward `back`, in her own space (T-pose: fingers out, palm down). */
export function palmOf(side, f, back) {
  const x = new THREE.Vector3(...f).normalize().multiplyScalar(side === 'left' ? 1 : -1), b = new THREE.Vector3(...back), y = b.addScaledVector(x, -b.dot(x)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
}

// Where a hand goes, for the right one (the left is its mirror image): at, fingers, back of the hand, elbow toward.
const SPOTS = {
  open: { at: [-0.27, 0.99, 0.2], f: [-0.5, 0.18, 0.85], back: [0.15, -1, 0.25], elbow: [-0.45, -1, -0.45] },   // palm up, to the side: "so..."
  give: { at: [-0.16, 1.02, 0.27], f: [-0.1, 0.2, 1], back: [-0.25, -1, 0.2], elbow: [-0.5, -1, -0.35] },       // palm up, toward you: "look"
  chest: { at: [-0.075, 1.115, 0.19], f: [0.93, 0.3, -0.2], back: [0.2, 0.1, 1], elbow: [-0.9, -0.8, 0.25] },     // "me"
  hip: { at: [-0.175, 0.93, 0.03], f: [0.45, -0.4, 0.8], back: [-1, 0.15, 0.35], elbow: [-1, -0.1, -0.6] },     // hand on her hip
  meet: { at: [-0.035, 0.9, 0.19], f: [0.75, -0.55, 0.3], back: [-0.35, 0.3, 1], elbow: [-0.8, -0.9, -0.2] },   // both together in front: shy
};
const SETS = {
  neutral: [['open', null], ['give', null], [null, 'open'], ['open', 'open'], ['give', 'hip'], ['chest', null], [null, 'give']],
  happy: [['open', 'open'], ['give', null], ['give', 'hip'], [null, 'open'], ['chest', null], ['give', 'give']],
  annoyed: [['hip', 'hip'], ['give', 'hip'], ['hip', 'open'], ['open', 'hip']],
  shy: [['meet', 'meet'], ['chest', null], ['meet', 'meet'], ['open', null]],
};

export function makeAlive({ B, euler, body, arms, turned, vrmZero }) {
  const S1 = springs('lean', 'side', 'turn', 'tilt', 'nod', 'up', 'tap', 'shrug'), to = { lean: 0, side: 0, turn: 0, tilt: 0, nod: 0, up: 0, tap: 0, shrug: 0 };
  const seated = new Spring();
  let clock = Math.random() * 50, next = 0, upUntil = 0, tapUntil = 0, shrugUntil = 0, foot = 1;
  const add = (n, x, y, z) => B(n)?.quaternion.multiply(euler(x, y, z));

  /** Call with on = she sits. hold: 0..1, how much her head has to stay with what she is doing. */
  function sit(on, dt, s, hold = 0.5) {
    const k = seated.to(on ? 1 : 0, 0.25, dt);
    if (k < 0.002) { next = 0; tapUntil = 0; return; }
    clock += dt;
    if (clock > next) {
      next = clock + rnd(1, 2.6);
      const r = Math.random();
      if (r < 0.62) { to.lean = rnd(-0.07, 0.15); to.side = rnd(0.5, 1) * 0.15 * -Math.sign(to.side || rnd(-1, 1)); to.turn = rnd(-0.17, 0.17); }
      if (r > 0.4) { to.tilt = rnd(0.4, 1) * 0.24 * -Math.sign(to.tilt || rnd(-1, 1)); to.nod = rnd(-0.1, 0.12); }
      if (Math.random() < 0.3) upUntil = clock + rnd(0.9, 1.7);
      if (clock > tapUntil && Math.random() < 0.38) { tapUntil = clock + rnd(1.6, 3.6); foot = Math.random() < 0.5 ? 0 : 1; }
      if (Math.random() < 0.13) shrugUntil = clock + 0.55;
    }
    if (s.speaking && clock % 4.6 < 3.3) upUntil = clock + 0.35; // talking to you, she mostly looks at you
    to.up = clock < upUntil ? 1 : 0; to.tap = clock < tapUntil ? 1 : 0; to.shrug = clock < shrugUntil ? 1 : 0;
    const v = {}; for (const n in S1) v[n] = S1[n].to(to[n], n === 'up' ? 0.13 : n === 'shrug' ? 0.12 : n === 'tilt' || n === 'nod' ? 0.2 : 0.3, dt) * k;
    const slow = Math.sin(clock * 0.83) * 0.6 + Math.sin(clock * 0.47 + 1) * 0.4, slow2 = Math.sin(clock * 0.69 + 2);
    B('hips')?.quaternion.premultiply(euler(v.lean * 0.35 + slow * 0.02 * k, v.turn * 0.35, v.side * 0.4));
    add('spine', v.lean * 0.35, v.turn * 0.3, v.side * 0.45 + slow2 * 0.024 * k);
    add('chest', v.lean * 0.2 - v.shrug * 0.06, v.turn * 0.35, -v.side * 0.35);
    add('upperChest', slow * 0.012 * k, v.turn * 0.2, -v.side * 0.3);
    add('leftShoulder', 0, 0, v.shrug * 0.16); add('rightShoulder', 0, 0, -v.shrug * 0.16);
    // Looking up from her screen she turns to you, also when she sits sideways.
    const away = -(s.facing || 0) * 1.1;
    add('neck', v.nod * 0.4 - v.up * 0.16 - v.lean * 0.4, v.up * away * 0.3 - v.turn * 0.3, v.tilt * 0.4 - v.side * 0.1);
    add('head', v.nod * 0.6 * (1 - hold * 0.5) - v.up * 0.24 + slow * 0.04 * k, v.up * away * 0.42 + slow2 * 0.06 * k, v.tilt * 0.6);
  }
  /** The foot she taps while she sits: { i: 0 left / 1 right, up: 0..1 } */
  const tap = () => ({ i: foot, up: Math.max(0, Math.sin(clock * 10.5)) * S1.tap.x * Math.min(1, seated.x) });

  // ---------- talking ----------
  const T1 = springs('beat', 'turn', 'lean', 'tilt', 'on'), hands = arms.map((a, i) => ({ a, i, side: i ? 'right' : 'left', k: new Spring(), p: [new Spring(), new Spring(), new Spring()], spot: null, last: null, q: new THREE.Quaternion(), qTo: new THREE.Quaternion(), bend: new THREE.Vector3(0, -1, 0) }));
  const palms = {};
  for (const [n, d] of Object.entries(SPOTS)) palms[n] = [palmOf('left', [-d.f[0], d.f[1], d.f[2]], [-d.back[0], d.back[1], d.back[2]]), palmOf('right', d.f, d.back)];
  let fast = 0, slowL = 0, change = 0, quiet = 9, tclock = 0, set = null, stress = 0, turnTo = 0, tiltTo = 0, leanTo = 0;
  const at = new THREE.Vector3(), bend = new THREE.Vector3(), bodyQ = new THREE.Quaternion(), pq = new THREE.Quaternion();
  /** on: she may use her hands now (standing, nothing else going on). Head and shoulders go along either way. */
  function talk(on, dt, s) {
    tclock += dt;
    const lvl = s.speaking ? s.mouthOpen : 0;
    fast += (lvl - fast) * Math.min(1, dt * 14); slowL += (lvl - slowL) * Math.min(1, dt * 2.2);
    quiet = s.speaking && lvl > 0.06 ? 0 : quiet + dt;
    const live = s.speaking && quiet < 0.7;
    if (live && fast - slowL > 0.1) stress = 1; else stress = Math.max(0, stress - dt * 5);
    if (live && tclock > change) { // the next thing she says gets the next gesture
      change = tclock + rnd(0.95, 1.9);
      const list = SETS[s.emotion] || SETS.neutral, was = set;
      do set = pick(list); while (set === was && list.length > 1);
      turnTo = rnd(0.03, 0.1) * (set[0] && !set[1] ? 1 : set[1] && !set[0] ? -1 : rnd(-1, 1)); tiltTo = rnd(-0.12, 0.12); leanTo = rnd(-0.03, 0.07);
    }
    if (!live) { set = null; change = Math.min(change, tclock); turnTo = tiltTo = leanTo = 0; }
    const k = T1.on.to(live ? 1 : 0, 0.18, dt), b = T1.beat.to(stress, 0.055, dt) * k, y = T1.turn.to(turnTo, 0.24, dt), x = T1.lean.to(leanTo, 0.24, dt), z = T1.tilt.to(tiltTo, 0.2, dt);
    if (k > 0.002) {
      add('spine', x * 0.5 + b * 0.012, y * 0.4, 0); add('chest', x * 0.5 + b * 0.015, y * 0.6, -z * 0.12);
      add('neck', b * 0.05 - x * 0.4, -y * 0.3, z * 0.35); add('head', b * 0.085 - x * 0.4, -y * 0.3 + Math.sin(tclock * 1.7) * 0.03 * k, z * 0.65);
    }
    let any = false;
    for (const h of hands) {
      const name = on && set ? set[h.i ? 0 : 1] : null, m = h.i ? 1 : -1;
      if (name && name !== h.spot) { h.qTo.copy(palms[name][h.i]); if (h.k.x < 0.02) { h.q.copy(h.qTo); SPOTS[name].at.forEach((v, j) => h.p[j].set(j ? v : v * m)); } h.last = name; }
      h.spot = name;
      const kk = h.k.to(name ? 1 : 0, name ? 0.19 : 0.24, dt);
      if (!h.last || kk < 0.003) continue;
      if (!any) { any = true; body.updateWorldMatrix(true, true); body.getWorldQuaternion(bodyQ); }
      const d = SPOTS[h.last], still = h.last === 'hip' || h.last === 'chest';
      h.q.slerp(h.qTo, 1 - Math.exp(-dt / 0.17));
      d.at.forEach((v, j) => h.p[j].to((j ? v : v * m), 0.17, dt));
      // Small beats on the stressed parts, and a slow drift: a held hand is never frozen.
      const w = still ? 0.15 : 1;
      at.set(h.p[0].x + m * -b * 0.018 * w + Math.sin(tclock * 1.9 + h.i * 2) * 0.008 * w, h.p[1].x + b * 0.038 * w + Math.sin(tclock * 1.4 + h.i) * 0.008 * w, h.p[2].x + b * 0.02 * w);
      h.bend.lerp(bend.set(d.elbow[0] * m, d.elbow[1], d.elbow[2]).normalize(), 1 - Math.exp(-dt / 0.17)).normalize();
      pq.copy(bodyQ).multiply(h.q); if (vrmZero) pq.multiply(turned);
      reach(h.a, body.localToWorld(at), bend.copy(h.bend).applyQuaternion(bodyQ), pq, Math.min(1, kk));
    }
  }

  // ---------- mouth ----------
  const SHAPES = [{ aa: 1 }, { aa: 0.4, oh: 0.65 }, { ih: 0.75, aa: 0.25 }, { ee: 0.65, aa: 0.25 }, { ou: 0.8, aa: 0.1 }, { aa: 0.8, ee: 0.2 }], NAMES = ['aa', 'ih', 'ou', 'ee', 'oh'], w = { aa: 1, ih: 0, ou: 0, ee: 0, oh: 0 };
  let shape = SHAPES[0], prev = 0, low = 1, held = 0;
  /** Sets the mouth from how open it is. A dip and a rise is a new syllable, with a shape of its own. */
  function mouth(open, dt, setValue) {
    held += dt; low = Math.min(low, open);
    if ((open > low + 0.12 && open > prev && held > 0.09) || held > 0.24) { let n; do n = pick(SHAPES); while (n === shape); shape = n; held = 0; low = open; }
    prev = open;
    const e = 1 - Math.exp(-dt / 0.035);
    for (const n of NAMES) { w[n] += ((shape[n] || 0) - w[n]) * e; setValue(n, w[n] * open); }
  }
  return { sit, tap, talk, mouth, busy: () => T1.on.x > 0.01 || hands.some((h) => h.k.x > 0.01) || S1.tap.x > 0.05 };
}
