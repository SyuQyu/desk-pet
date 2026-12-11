/**
 * Skeleton helpers for generic (non-VRM) models: find bones by name or by shape, relax a T-pose,
 * and rotate a bone in world space whatever its local axes are.
 */
import * as THREE from 'three';

export function findBone(obj, re, not = /(top|end|nub|_end|twist|roll)/i) {
  let found = null;
  obj.traverse((o) => { if (!found && (o.isBone || o.type === 'Object3D') && re.test(o.name) && !not.test(o.name)) found = o; });
  return found?.isBone ? found : null;
}

/** Unnamed skeletons (bone0, bone1…): the head is the parent of the highest bone near the centre line. */
export function guessHeadBone(model) {
  const bones = [];
  model.updateMatrixWorld(true);
  model.traverse((o) => { if (o.isBone) bones.push(o); });
  if (bones.length < 10) return null;
  const box = new THREE.Box3().setFromObject(model);
  const h = box.max.y - box.min.y, cx = (box.max.x + box.min.x) / 2;
  const p = new THREE.Vector3();
  let best = null, bestY = -Infinity;
  for (const b of bones) {
    b.getWorldPosition(p);
    if (Math.abs(p.x - cx) < h * 0.05 && p.y > bestY) { bestY = p.y; best = b; }
  }
  if (!best) return null;
  // Walk down while the bone is a short "end" bone near the top of the head.
  let head = best;
  const hp = new THREE.Vector3();
  while (head.parent?.isBone) {
    head.parent.getWorldPosition(hp);
    if (bestY - hp.y > h * 0.06) break;
    head = head.parent;
  }
  head.getWorldPosition(hp);
  return (hp.y - box.min.y) / h > 0.75 ? head : null;
}

/**
 * T-pose fix: find each arm by walking from the outermost bone back toward the spine; the bone
 * just outside the shoulder is the upper arm. Rotates both arms down. Returns { left, right }.
 */
export function relaxTPose(model) {
  model.updateMatrixWorld(true);
  const bones = []; model.traverse((o) => { if (o.isBone) bones.push(o); });
  const box = new THREE.Box3().setFromObject(model);
  const h = box.max.y - box.min.y, w = box.max.x - box.min.x, cx = (box.max.x + box.min.x) / 2;
  if (bones.length < 10 || w < h * 0.75) return {}; // not a T-pose
  const p = new THREE.Vector3();
  const xOf = (b) => (b.getWorldPosition(p), p.x - cx);
  const arms = {};
  for (const side of [1, -1]) {
    let tip = null, best = 0;
    for (const b of bones) { const x = xOf(b) * side; if (x > best) { best = x; tip = b; } }
    if (!tip) continue;
    let upper = tip;
    while (upper.parent?.isBone && xOf(upper.parent) * side > h * 0.09) upper = upper.parent;
    arms[side > 0 ? 'left' : 'right'] = upper;
    rotateWorld(upper, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -side * 1.25));
  }
  model.updateMatrixWorld(true);
  return arms;
}

const _pw = new THREE.Quaternion(), _pwi = new THREE.Quaternion();
/** Applies world-space rotation `q` to `bone`: local = parent⁻¹ · q · parent · local. */
export function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pw); _pwi.copy(_pw).invert();
  bone.quaternion.premultiply(_pw).premultiply(q).premultiply(_pwi);
  bone.updateMatrixWorld(true);
}
