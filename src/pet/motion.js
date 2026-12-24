/**
 * What makes her movement smooth:
 *   Spring    a value that eases toward its target and never starts, stops or turns abruptly
 *   Inertia   pose transitions by "inertialization" (as in Gears of War 4): the new pose plays right away, and
 *             the difference with the pose she was in, including how fast she was moving, dies out. Unlike a
 *             crossfade nothing starts with a jerk, and a change halfway through another change stays smooth.
 *             Head, arms and hands settle a little later than hips and legs, so she doesn't move like a board.
 *   plantLegs two-bone leg IK: feet stay flat on their spot on the floor while her hips go up and down
 */
import * as THREE from 'three';

const LN2x2 = 4 * 0.6931 / 2;
export class Spring {
  constructor(x = 0) { this.x = x; this.v = 0; }
  /** Moves toward `target`; about half of the way is left after `half` seconds (all but done after ~4x that). */
  to(target, half, dt) {
    const y = LN2x2 / Math.max(half, 1e-4), j0 = this.x - target, j1 = this.v + j0 * y, e = Math.exp(-y * dt);
    this.x = e * (j0 + j1 * dt) + target;
    this.v = e * (this.v - j1 * y * dt);
    if (Math.abs(this.x - target) < 1e-4 && Math.abs(this.v) < 1e-3) { this.x = target; this.v = 0; }
    return this.x;
  }
  set(x) { this.x = x; this.v = 0; return x; }
  /** How far it still is from settling. */
  busy(target, eps = 0.005) { return Math.abs(this.x - target) > eps || Math.abs(this.v) > eps * 4; }
}

const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
// Rotation vector (axis * angle) of a quaternion, the short way round.
function log(q, out) {
  const s = q.w < 0 ? -1 : 1, x = q.x * s, y = q.y * s, z = q.z * s, len = Math.hypot(x, y, z);
  const k = len < 1e-6 ? 2 : (2 * Math.atan2(len, q.w * s)) / len;
  return out.set(x * k, y * k, z * k);
}
function exp(v, out) {
  const a = v.length();
  if (a < 1e-7) return out.set(0, 0, 0, 1);
  const s = Math.sin(a / 2) / a;
  return out.set(v.x * s, v.y * s, v.z * s, Math.cos(a / 2));
}
function decay(x, v, y, dt) {
  const e = Math.exp(-y * dt);
  v1.copy(v).addScaledVector(x, y);              // j
  x.addScaledVector(v1, dt).multiplyScalar(e);
  v.addScaledVector(v1, -y * dt).multiplyScalar(e);
}

const LAG = [[/hips|UpperLeg|LowerLeg|Foot|Toes/, 1], [/spine/i, 1.05], [/chest/i, 1.12], [/neck/, 1.22], [/head/, 1.32],
  [/Shoulder|UpperArm/, 1.15], [/LowerArm/, 1.28], [/Hand/, 1.42]];
const lagOf = (name) => LAG.find(([re]) => re.test(name))?.[1] ?? 1.45; // fingers last

export class Inertia {
  /** bones: { humanoidName: Object3D }; `hips` also carries her position. */
  constructor(bones) {
    this.items = Object.entries(bones).map(([name, bone]) => ({ bone, lag: lagOf(name),
      out: bone.quaternion.clone(), last: bone.quaternion.clone(), x: new THREE.Vector3(), v: new THREE.Vector3(), half: 0 }));
    this.hips = bones.hips;
    this.p = { out: this.hips.position.clone(), last: this.hips.position.clone(), x: new THREE.Vector3(), v: new THREE.Vector3(), half: 0 };
    this.pending = 0; this.left = 0; this.dt = 1 / 60; this.fresh = true;
  }
  /** The next pose given to apply() is a new one: ease into it, half of the difference gone after `half` s. */
  change(half) { this.pending = half; }
  /** Still blending? */
  get busy() { return this.left > 0 || this.pending > 0; }
  /** The bones hold this frame's target pose; turns it into what she really shows. */
  apply(dt) {
    dt = Math.max(dt, 1e-3);
    const { p } = this, half = this.fresh ? 0 : this.pending, cap = 14; // rad/s: a glitchy frame must not fling a limb
    if (half) {
      this.left = half * 7;
      for (const it of this.items) {
        log(q1.copy(it.bone.quaternion).invert().premultiply(it.out), it.x);
        log(q1.copy(it.last).invert().premultiply(it.out), it.v).divideScalar(this.dt).clampLength(0, cap);
        it.half = half * it.lag;
      }
      p.x.copy(p.out).sub(this.hips.position);
      p.v.copy(p.out).sub(p.last).divideScalar(this.dt).clampLength(0, 4);
      p.half = half;
    }
    this.pending = 0;
    if (this.left > 0 && !this.fresh) {
      this.left -= dt;
      for (const it of this.items) {
        decay(it.x, it.v, LN2x2 / it.half, dt);
        it.bone.quaternion.premultiply(exp(it.x, q2));
      }
      decay(p.x, p.v, LN2x2 / p.half, dt);
      this.hips.position.add(p.x);
    }
    for (const it of this.items) { it.last.copy(it.out); it.out.copy(it.bone.quaternion); }
    p.last.copy(p.out); p.out.copy(this.hips.position);
    this.dt = dt; this.fresh = false;
  }
}

const m4 = new THREE.Matrix4(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
// Rotation whose -Y points along `down` with +Z as close to `fwd` as that allows (a limb hanging from its joint).
function aim(down, fwd, out) {
  ay.copy(down).normalize().negate();
  ax.crossVectors(ay, fwd).normalize();
  az.crossVectors(ax, ay);
  return out.setFromRotationMatrix(m4.makeBasis(ax, ay, az));
}
const hip = new THREE.Vector3(), knee = new THREE.Vector3(), dir = new THREE.Vector3(), fwd = new THREE.Vector3(), side = new THREE.Vector3();
const pw = new THREE.Quaternion(), want = new THREE.Quaternion(), space = new THREE.Quaternion();
const S0 = new THREE.Vector3(), E0 = new THREE.Vector3(), W0 = new THREE.Vector3(), T0 = new THREE.Vector3(), rq = new THREE.Quaternion();
/** Turns a bone by a rotation given in the world. */
function turn(bone, q) {
  bone.parent.getWorldQuaternion(pw); want.copy(pw).invert().multiply(q).multiply(pw);
  bone.quaternion.premultiply(want); bone.updateMatrixWorld(true);
}
/**
 * Brings a hand to `target` (world), the elbow toward `bend` (world direction), by the shortest turn from where the arm
 * is, so it works whatever the arm was doing. k blends it in. arm: { upper, lower, hand } bones; `palm`: the hand's
 * rotation in the world, or null to leave it.
 */
export function reach(arm, target, bend, palm, k) {
  if (k < 0.002 || !arm.upper || !arm.lower || !arm.hand) return;
  arm.upper.getWorldPosition(S0); arm.lower.getWorldPosition(E0); arm.hand.getWorldPosition(W0);
  const a = S0.distanceTo(E0), b = E0.distanceTo(W0);
  T0.copy(W0).lerp(target, k);
  dir.copy(T0).sub(S0);
  const d = THREE.MathUtils.clamp(dir.length(), Math.abs(a - b) * 1.05, (a + b) * 0.999); dir.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), sin = Math.sqrt(1 - cosA * cosA);
  fwd.copy(E0).sub(S0).normalize().lerp(bend, k); fwd.addScaledVector(dir, -fwd.dot(dir)).normalize();
  knee.copy(dir).multiplyScalar(cosA).addScaledVector(fwd, sin); // the way to the elbow
  turn(arm.upper, rq.setFromUnitVectors(side.copy(E0).sub(S0).normalize(), knee));
  arm.lower.getWorldPosition(E0); arm.hand.getWorldPosition(W0);
  turn(arm.lower, rq.setFromUnitVectors(side.copy(W0).sub(E0).normalize(), knee.copy(S0).addScaledVector(dir, d).sub(E0).normalize()));
  if (!palm) return;
  arm.hand.parent.getWorldQuaternion(pw).invert();
  arm.hand.quaternion.slerp(want.copy(pw).multiply(palm), k); arm.hand.updateMatrixWorld(true);
}
/**
 * Bends one leg so its ankle is at `ankle` (world), the knee toward `forward` (world) and the foot flat. k blends
 * it in. leg: { upper, lower, foot } normalized bones; `frame` is the world rotation of her standing straight.
 */
export function plantLeg(leg, ankle, forward, frame, k) {
  if (k < 0.002) return;
  leg.upper.getWorldPosition(hip); leg.lower.getWorldPosition(knee); leg.foot.getWorldPosition(v2);
  const a = hip.distanceTo(knee), b = knee.distanceTo(v2);
  dir.copy(ankle).sub(hip);
  const d = Math.min(dir.length(), (a + b) * 0.9995); dir.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1), A = Math.acos(cosA);
  fwd.copy(forward).addScaledVector(dir, -forward.dot(dir)).normalize();
  knee.copy(hip).addScaledVector(dir, a * cosA).addScaledVector(fwd, a * Math.sin(A));
  const put = (bone, down, f) => {
    bone.parent.getWorldQuaternion(pw).invert();
    want.copy(pw).multiply(aim(down, f, q1));
    if (leg.turned) want.multiply(leg.turned); // VRM 0: the front of its bones is their -z
    bone.quaternion.slerp(want, k);
    bone.updateMatrixWorld(true);
  };
  put(leg.upper, side.copy(knee).sub(hip), fwd);
  v2.copy(hip).addScaledVector(dir, d);
  put(leg.lower, side.copy(v2).sub(knee), fwd);
  leg.foot.parent.getWorldQuaternion(pw).invert();
  leg.foot.quaternion.slerp(space.copy(pw).multiply(frame), k);
  leg.foot.updateMatrixWorld(true);
}
