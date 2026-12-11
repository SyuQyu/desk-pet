/**
 * Generic GLB rig for models that are not VRM: plays the model's own clips when it has some (picked by name),
 * otherwise relaxes the T-pose and animates procedurally (head look-at, wave arm, waddle, lean per emotion).
 * Faces come from blend shapes matched by name. Interface: see rig-vrm.js.
 */
import * as THREE from 'three';
import { lerp } from './util.js';
import { body } from './stage.js';
import { findBone, guessHeadBone, relaxTPose, rotateWorld } from './bones.js';

// Emotion → morph-target name patterns (for GLB models with blend shapes).
const MORPH_PATTERNS = {
  happy: /(happy|smile|joy|fcl_all_joy)/i,
  annoyed: /(angry|anger|annoy|fcl_all_angry)/i,
  shy: /(shy|blush|embarrass)/i,
  sad: /(sad|sorrow|fcl_all_sorrow)/i,
  surprised: /(surprise|shock|fcl_all_surprised)/i,
  talk: /(^aa$|vrc\.v_aa|mouth_?open|jawopen|mouth_a\b|fcl_mth_a)/i,
  blink: /(blink|eyes?_?close|fcl_eye_close)/i,
};

// Body language for models without face shapes: lean / turn per emotion.
const BODY = {
  annoyed: { y: 0.5, x: 0, z: 0 }, shy: { y: -0.2, x: 0.12, z: -0.05 }, sad: { y: 0, x: 0.15, z: 0 },
  thinking: { y: 0.15, x: 0, z: 0.07 }, surprised: { y: 0, x: -0.08, z: 0 },
};

export function makeGlbRig(model, animations) {
  const arms = animations.length ? {} : relaxTPose(model);
  const head = findBone(model, /head/i) || guessHeadBone(model);
  const headRest = head?.quaternion.clone();
  // Character's right arm is on the viewer's left (−x).
  const rArm = findBone(model, /(right.?arm|arm.?r\b|upperarm.?r|r.?upperarm|rightupperarm|arm_r)/i) || arms.right;
  const rArmRest = rArm?.quaternion.clone();
  const zAxis = new THREE.Vector3(0, 0, 1), xAxis = new THREE.Vector3(1, 0, 0);

  const morphMeshes = [];
  model.traverse((o) => { if (o.morphTargetDictionary) morphMeshes.push(o); });
  const morphIdx = {}; // key -> [{mesh, i}]
  for (const [key, re] of Object.entries(MORPH_PATTERNS)) {
    morphIdx[key] = [];
    for (const m of morphMeshes) {
      for (const [name, i] of Object.entries(m.morphTargetDictionary)) if (re.test(name)) morphIdx[key].push({ m, i });
    }
  }
  const setMorph = (key, v) => morphIdx[key]?.forEach(({ m, i }) => { m.morphTargetInfluences[i] = v; });
  const mw = {};

  let mixer = null; const actions = {};
  if (animations.length) {
    mixer = new THREE.AnimationMixer(model);
    const clipNamed = (re) => animations.find((a) => re.test(a.name));
    const clips = {
      idle: clipNamed(/idle|stand|breath/i) || animations[0],
      walk: clipNamed(/walk|run|move/i),
      wave: clipNamed(/wave|greet|hello|hi\b/i),
      sleep: clipNamed(/sleep|lay|lie|rest/i),
      talk: clipNamed(/talk|speak|chat/i),
      happy: clipNamed(/happy|joy|cheer/i),
      annoyed: clipNamed(/annoy|angry|mad|shake/i),
      sad: clipNamed(/sad|cry|upset/i),
      shy: clipNamed(/shy|embarrass|bashful/i),
      thinking: clipNamed(/think|ponder/i),
    };
    for (const [k, c] of Object.entries(clips)) if (c) actions[k] = mixer.clipAction(c);
    actions.idle.play();
  }
  let current = 'idle';
  const lookQ = new THREE.Quaternion(), e = new THREE.Euler(), waveQ = new THREE.Quaternion();
  const pw = new THREE.Quaternion(), pwInv = new THREE.Quaternion();
  const bl = { x: 0, y: 0, z: 0 };

  return {
    hasClip: (m) => !!actions[m],
    pose(s, t, dt) {
      // Which clip: walking/waving/sleeping win; otherwise talk while speaking,
      // then the current emotion's body language, then idle.
      let want = 'idle';
      if (actions[s.mode] && s.mode !== 'listen' && s.mode !== 'idle') want = s.mode;
      else if (s.mouthOpen > 0.05 && actions.talk) want = 'talk';
      else if (actions[s.emotion]) want = s.emotion;
      if (mixer && want !== current && actions[want]) {
        actions[want].reset().fadeIn(0.35).play();
        actions[current]?.fadeOut(0.35);
        current = want;
      }
      if (head) head.quaternion.copy(headRest);
      if (rArm) rArm.quaternion.copy(rArmRest);
      mixer?.update(dt);
      // No walk clip: waddle the whole body instead.
      if (s.mode === 'walk' && !actions.walk) {
        body.rotation.z = Math.sin(t * 9) * 0.06;
        body.position.y = Math.abs(Math.sin(t * 9)) * 0.025;
      }
      // No wave clip: rotate the right arm bone if we found one.
      if (s.mode === 'wave' && !actions.wave && rArm) {
        // World-space: swing the arm up beside the head and wiggle it.
        waveQ.setFromAxisAngle(zAxis, -(2.3 + Math.sin(t * 12) * 0.3));
        rotateWorld(rArm, waveQ);
      }
      if (head) {
        // Rotate in world space (works whatever the bone's local axes are): local = pw⁻¹·Δ·pw·local
        lookQ.setFromEuler(e.set(s.lookPitch * 0.5 + s.headPitch, s.lookYaw * 0.8 + s.headYaw, s.headRoll, 'YXZ'));
        head.parent.getWorldQuaternion(pw);
        pwInv.copy(pw).invert();
        head.quaternion.premultiply(pw).premultiply(lookQ).premultiply(pwInv);
      }
      // Procedural lean only when no clip covers this state.
      const none = { x: 0, y: 0, z: 0 };
      const target = s.mode === 'sleep' ? (actions.sleep ? none : { x: 0.2, y: 0, z: 0.1 })
        : actions[s.emotion] ? none : BODY[s.emotion] || none;
      const k = Math.min(1, dt * 5);
      bl.x = lerp(bl.x, target.x, k); bl.y = lerp(bl.y, target.y, k); bl.z = lerp(bl.z, target.z, k);
      body.rotation.x = bl.x;
      body.rotation.y = bl.y + (head ? 0 : s.lookYaw * 0.35); // no head bone: turn the whole body to look
      if (s.mode !== 'walk') body.rotation.z = bl.z;
      for (const k of ['happy', 'annoyed', 'shy', 'sad', 'surprised']) {
        mw[k] = lerp(mw[k] || 0, s.emotion === k ? 1 : 0, Math.min(1, dt * 8));
        setMorph(k, mw[k]);
      }
      setMorph('blink', s.mode === 'sleep' ? 1 : s.blink);
      setMorph('talk', s.mouthOpen);
      // No mouth shape on this model: a small nod with the voice so speech still reads.
      if (!morphIdx.talk.length && head && s.mouthOpen > 0) {
        waveQ.setFromAxisAngle(xAxis, s.mouthOpen * 0.12);
        rotateWorld(head, waveQ);
      }
    },
  };
}
