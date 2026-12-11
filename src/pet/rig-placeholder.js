/**
 * Built-in placeholder chibi, used when there is no model file or it fails to load.
 * Made of primitives; walks, waves, sleeps, and shows emotions with brows, eyes, blush and mouth.
 * Interface: see rig-vrm.js (pose only).
 */
import * as THREE from 'three';
import { lerp } from './util.js';
import { body, frameModel } from './stage.js';

// Per-emotion face settings.
const FACE = {
  neutral:   { mouth: 'smile', mScale: 0.6, brow: 0,     browY: 0,     blush: 0.35, eyeY: 1,   yaw: 0,    pitch: 0,    roll: 0 },
  happy:     { mouth: 'smile', mScale: 1.2, brow: 0,     browY: 0.01,  blush: 0.6,  eyeY: 0.45, yaw: 0,   pitch: -0.05, roll: 0.08 },
  annoyed:   { mouth: 'flat',  mScale: 0.8, brow: 0.35,  browY: -0.01, blush: 0.9,  eyeY: 0.5, yaw: 0.55, pitch: -0.1, roll: 0 },
  shy:       { mouth: 'flat',  mScale: 0.5, brow: -0.15, browY: 0,     blush: 1,    eyeY: 0.8, yaw: -0.3, pitch: 0.3,  roll: -0.1 },
  sad:       { mouth: 'frown', mScale: 1,   brow: -0.35, browY: 0,     blush: 0.2,  eyeY: 0.8, yaw: 0,    pitch: 0.25, roll: 0 },
  surprised: { mouth: 'o',     mScale: 1.2, brow: 0,     browY: 0.035, blush: 0.4,  eyeY: 1.25, yaw: 0,   pitch: -0.12, roll: 0 },
  thinking:  { mouth: 'flat',  mScale: 0.6, brow: -0.1,  browY: 0.015, blush: 0.3,  eyeY: 1,   yaw: 0.2,  pitch: -0.2, roll: 0.2 },
};

export function makePlaceholderRig() {
  const g = new THREE.Group();
  const toon = (c, extra = {}) => new THREE.MeshToonMaterial({ color: c, ...extra });
  const skin = toon(0xffe3d3), hair = toon(0x4a3550), cloth = toon(0xe86a7a), dark = toon(0x2b2330);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.28, 8, 16), cloth);
  torso.position.y = 0.42; g.add(torso);
  const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.3, 24, 1, true), cloth);
  skirt.position.y = 0.3; g.add(skirt);

  const limb = (r, len, mat, px, py, offY) => {
    const pivot = new THREE.Group(); pivot.position.set(px, py, 0);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 12), mat);
    m.position.y = offY; pivot.add(m); g.add(pivot); return pivot;
  };
  const legL = limb(0.055, 0.16, skin, 0.09, 0.2, -0.1);
  const legR = limb(0.055, 0.16, skin, -0.09, 0.2, -0.1);
  const armL = limb(0.05, 0.2, skin, 0.2, 0.58, -0.13);  // viewer's right
  const armR = limb(0.05, 0.2, skin, -0.2, 0.58, -0.13); // viewer's left (waves)

  const head = new THREE.Group(); head.position.y = 0.92; g.add(head);
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.33, 32, 24), skin));
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.35, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.55), hair);
  cap.rotation.x = -0.35; head.add(cap);
  for (const x of [-0.3, 0.3]) {
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.35, 6, 12), hair);
    tail.position.set(x, -0.15, -0.08); tail.rotation.z = x > 0 ? -0.25 : 0.25; head.add(tail);
  }
  const eyes = [-0.11, 0.11].map((x) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), dark);
    e.position.set(x, -0.02, 0.29); e.scale.z = 0.5; head.add(e); return e;
  });
  const brows = [-0.11, 0.11].map((x) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.016, 0.01), dark);
    b.position.set(x, 0.07, 0.315); head.add(b); return b;
  });
  const blushMat = toon(0xff8fa3, { transparent: true, opacity: 0.35 });
  [-0.19, 0.19].forEach((x) => {
    const b = new THREE.Mesh(new THREE.CircleGeometry(0.045, 16), blushMat);
    b.position.set(x, -0.09, 0.3); b.rotation.y = x * 1.2; head.add(b);
  });
  // Mouths: one visible at a time.
  const mouthAt = (m) => { m.position.set(0, -0.13, 0.305); head.add(m); return m; };
  const mouths = {
    smile: mouthAt(new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.01, 8, 20, Math.PI), dark)),
    frown: mouthAt(new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.01, 8, 20, Math.PI), dark)),
    o: mouthAt(new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.011, 8, 20), dark)),
    flat: mouthAt(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.01), dark)),
  };
  mouths.smile.rotation.z = Math.PI; mouths.smile.position.y = -0.1;
  mouths.frown.position.y = -0.15;

  body.add(g);
  frameModel(g, 1.3);

  const cur = { brow: 0, browY: 0, blush: 0.35, eyeY: 1, yaw: 0, pitch: 0, roll: 0 };

  return {
    pose(s, t, dt) {
      const f = FACE[s.mode === 'sleep' ? 'neutral' : s.emotion] || FACE.neutral;
      const k = Math.min(1, dt * 7);
      for (const key of Object.keys(cur)) cur[key] = lerp(cur[key], f[key], k);

      // Limbs.
      const walking = s.mode === 'walk';
      const sw = walking ? Math.sin(t * 10) * 0.55 : 0;
      legL.rotation.x = sw; legR.rotation.x = -sw;
      armL.rotation.set(-sw * 0.8, 0, 0.35);
      if (s.mode === 'wave') armR.rotation.set(0, 0, -2.6 + Math.sin(t * 12) * 0.3);
      else armR.rotation.set(sw * 0.8, 0, lerp(armR.rotation.z, -0.35, k));
      body.position.y = walking ? Math.abs(Math.sin(t * 10)) * 0.02 : 0;

      // Head: look-at + emotion pose + sleep droop.
      const sleep = s.mode === 'sleep';
      head.rotation.set(
        sleep ? 0.35 : s.lookPitch * 0.6 + cur.pitch,
        sleep ? 0 : s.lookYaw * 0.9 + cur.yaw,
        sleep ? 0.25 : Math.sin(t * 1.3) * 0.04 + cur.roll,
      );

      // Face.
      const eyeOpen = sleep ? 0.08 : cur.eyeY * (1 - s.blink * 0.9);
      eyes.forEach((e) => (e.scale.y = Math.max(0.06, eyeOpen)));
      brows.forEach((b, i) => {
        b.rotation.z = (i === 0 ? -1 : 1) * cur.brow;
        b.position.y = 0.07 + cur.browY;
      });
      blushMat.opacity = cur.blush;
      const mouthKey = s.mouthOpen > 0.12 ? 'o' : sleep ? 'o' : f.mouth;
      for (const [name, m] of Object.entries(mouths)) {
        m.visible = name === mouthKey;
        m.scale.setScalar(name === mouthKey ? (s.mouthOpen > 0.12 ? 0.6 + s.mouthOpen : sleep ? 0.5 : f.mScale) : 1);
      }
    },
  };
}
