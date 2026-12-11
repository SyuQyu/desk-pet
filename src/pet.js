// Desk Pet — renderer: 3D character (VRM, GLB, or a built-in placeholder chibi).
// Behaviors: idle, walk (along the taskbar), wave, sleep, talk, listen.
// Emotions: happy, annoyed, shy, sad, surprised, thinking, neutral.
// Also: look-at-cursor, blink, drag, poke, pixel-exact click-through, chat box.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadMixamoClip } from './mixamo-vrm.js';
import { afterName as wakeAfterName } from './wake.js';

const cfg = await window.pet.getConfig();
const $ = (id) => document.getElementById(id);
const bubbleEl = $('bubble'), chatEl = $('chat'), inputEl = $('chat-input'), sendEl = $('chat-send'), micEl = $('chat-mic');
const lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const textEl = $('text'), meterBars = [...$('meter').children];
$('who').textContent = cfg.name;
inputEl.placeholder = `Message ${cfg.name}…`;

// ---------- renderer / scene ----------
// Performance profiles (Settings > Performance). fps: frames a second while she moves / stands still / sleeps.
// dpr caps the pixel ratio (a 4K screen at 2x draws 4x the pixels for little gain on a 320 px window).
const PERF = {
  smooth: { move: 30, idle: 30, sleep: 15, dpr: 2, aa: true },
  balanced: { move: 30, idle: 15, sleep: 5, dpr: 1.25, aa: true },
  battery: { move: 24, idle: 10, sleep: 4, dpr: 1, aa: false },
};
const perfSetting = PERF[cfg.performance] ? cfg.performance : 'balanced';
// The window can't be seen / a fullscreen app is in front / running on battery (sent by main.js).
const view = { visible: true, covered: false, battery: false };
// Balanced turns into Battery saver while the laptop runs on battery.
const perf = () => PERF[perfSetting === 'balanced' && view.battery ? 'battery' : perfSetting];
let loopTimer = 0, loopRaf = 0, loopStarted = false, nextFrameAt = 0, lastFrameAt = 0; // see "loop" below
// preserveDrawingBuffer: the click-through test reads the pixel under the cursor between frames.
const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: PERF[perfSetting].aa, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, perf().dpr));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(28, innerWidth / innerHeight, 0.05, 50);
scene.add(new THREE.HemisphereLight(0xfff4ea, 0x6a5a70, 1.6));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(1.2, 2.5, 2.5);
scene.add(keyLight);

const root = new THREE.Group();   // position/hop/facing
const body = new THREE.Group();   // sway/lean
root.add(body);
scene.add(root);
const lookTarget = new THREE.Object3D();
scene.add(lookTarget);

// The active character exposes a small "rig" interface the behavior engine drives:
//   pose(state, t, dt)  — apply this frame's animation
let rig = null;

// ---------- helpers ----------
function frameModel(obj, targetHeight = 1.6, anchor = null) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  obj.scale.multiplyScalar(targetHeight / (size.y || 1));
  const box2 = new THREE.Box3().setFromObject(obj);
  const c = box2.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box2.min.y;
  // Centre on a body bone (e.g. hips) when given: props like wings or tails skew the bounding box.
  if (anchor) {
    obj.updateMatrixWorld(true);
    const p = anchor.getWorldPosition(new THREE.Vector3());
    obj.position.x -= p.x; obj.position.z -= p.z;
  }
  // Character is 340 px tall with feet 50 px above the window bottom; the rest above is room for the bubble.
  const H = innerHeight || 580, m = 50 / H;
  const h = targetHeight, visible = h / (340 / H);
  const dist = visible / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const cy = visible * (0.5 - m);
  camera.position.set(0, cy + h * 0.05, dist);
  camera.lookAt(0, cy, 0);
}

function findBone(obj, re, not = /(top|end|nub|_end|twist|roll)/i) {
  let found = null;
  obj.traverse((o) => { if (!found && (o.isBone || o.type === 'Object3D') && re.test(o.name) && !not.test(o.name)) found = o; });
  return found?.isBone ? found : null;
}

// Unnamed skeletons (bone0, bone1…): the head is the parent of the highest bone near the centre line.
function guessHeadBone(model) {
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

// T-pose fix: find each arm by walking from the outermost bone back toward the spine; the bone
// just outside the shoulder is the upper arm. Rotates both arms down. Returns { left, right }.
function relaxTPose(model) {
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
function rotateWorld(bone, q) {
  bone.parent.getWorldQuaternion(_pw); _pwi.copy(_pw).invert();
  bone.quaternion.premultiply(_pw).premultiply(q).premultiply(_pwi);
  bone.updateMatrixWorld(true);
}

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

// Which clip to play: walking/waving/sleeping win; otherwise talk while speaking,
// then the current emotion's body language, then idle.
// Emotion clips play a couple of times, then she settles back to idle (no endless head-shaking).
// Being carried beats everything, then one-shot moves (hop, landing, idle fidgets), then sitting on a ledge.
function chooseClip(s, actions, spent) {
  if (s.forceClip && actions[s.forceClip]) return s.forceClip;
  if (s.dragging && actions.drag) return 'drag';
  if (s.oneShot && actions[s.oneShot]) return s.oneShot;
  if (s.perched && actions.perch) return 'perch';
  if (actions[s.mode] && s.mode !== 'listen' && s.mode !== 'idle') return s.mode;
  if (s.speaking && actions.talk) return 'talk';
  if (actions[s.emotion] && !spent.has(s.emotion)) return s.emotion;
  return 'idle';
}
const WAVE_FIX = Number(cfg.waveFix ?? 0.6);
const EMOTION_CLIPS = new Set(['happy', 'annoyed', 'sad', 'shy', 'thinking', 'surprised']);
// Played once and held on the last frame until the behavior engine moves on.
const ONE_SHOT_CLIPS = new Set(['hop', 'land', 'stretch', 'lookaround', 'yawn']);
const IDLE_FIDGETS = ['stretch', 'lookaround', 'yawn'];
// Window pixels → world units (the character is framed 340 px tall at 1.6 units).
const PX = 1.6 / 340;
// On a title bar she sits this many px above her usual feet line, so dangling legs stay inside the window.
const LEDGE_PX = 80;

// Small per-clip corrections after retargeting, e.g. Mixamo's wave brings the hand across
// a slim anime face: swing the upper arm outward. Euler radians in the bone's parent space.
const CLIP_FIX = {
  wave: { rightUpperArm: [0, 0, WAVE_FIX] },
  // The jump and landing stare at the floor the whole time; lift her chin so her face stays visible.
  hop: { neck: [-0.12, 0, 0], head: [-0.18, 0, 0] },
  land: { neck: [-0.1, 0, 0], head: [-0.15, 0, 0] },
};

// Walking: the Mixamo walk-in-place clip's planted foot travels ~1.1 body heights per second at normal speed,
// and she is 340 px tall on screen, so at timeScale 1 her feet move ~375 px/s.
// Configs saved before this change hold the old 45 px/s, which made her feet slide; treat that as unset.
const WALK_SPEED = cfg.walkSpeed >= 80 ? cfg.walkSpeed : 140; // px/s the window moves
const WALK_CLIP_SPEED = Math.min(1, Math.max(0.4, WALK_SPEED / (1.1 * 340)));

// ---------- rig: VRM ----------
function makeVrmRig(vrm, clips = []) {
  const h = vrm.humanoid;
  const B = (n) => h.getNormalizedBoneNode(n);
  const bones = {
    head: B('head'), neck: B('neck'), spine: B('spine'),
    lUA: B('leftUpperArm'), rUA: B('rightUpperArm'), lLA: B('leftLowerArm'), rLA: B('rightLowerArm'),
    lUL: B('leftUpperLeg'), rUL: B('rightUpperLeg'), lLL: B('leftLowerLeg'), rLL: B('rightLowerLeg'),
  };
  if (vrm.lookAt) vrm.lookAt.target = lookTarget;
  const EXP = { happy: 'happy', annoyed: 'angry', shy: 'relaxed', sad: 'sad', surprised: 'surprised' };
  const weights = {};
  let mixer = null, current = null; const actions = {};
  if (clips.length) {
    mixer = new THREE.AnimationMixer(vrm.scene);
    for (const c of clips) actions[c.name] = mixer.clipAction(c);
    // Match the stride to how fast the window really moves, so her feet don't slide (moonwalk).
    if (actions.walk) actions.walk.timeScale = WALK_CLIP_SPEED;
    current = actions.idle ? 'idle' : clips[0].name;
    actions[current].play();
    for (const n of Object.keys(actions)) {
      // Thinking keeps looping while she waits for the AI; other emotions play twice and settle.
      if (EMOTION_CLIPS.has(n) && n !== 'thinking') { actions[n].setLoop(THREE.LoopRepeat, 2); actions[n].clampWhenFinished = true; }
      if (ONE_SHOT_CLIPS.has(n)) { actions[n].setLoop(THREE.LoopOnce, 1); actions[n].clampWhenFinished = true; }
    }
    mixer.addEventListener('finished', (e) => { if (EMOTION_CLIPS.has(e.action.getClip().name)) spent.add(e.action.getClip().name); });
  }
  const spent = new Set(); let lastEmotion = 'neutral';
  // Crossfades: every clip eases toward its target weight, and the weights are normalized so they always add up
  // to 1 (anything less lets the VRM's T-pose leak in mid-transition, which lifts the arms).
  const blend = {};
  const FADE = { sleep: 0.45, walk: 0.14, talk: 0.22, wave: 0.2, perch: 0.2, drag: 0.08, land: 0.06, hop: 0.07,
    stretch: 0.3, lookaround: 0.3, yawn: 0.3, thinking: 0.3 }; // time constant in seconds (~3x = settled)
  if (current) blend[current] = 1;
  function blendWeights(dt) {
    const k = 1 - Math.exp(-dt / (FADE[current] ?? (EMOTION_CLIPS.has(current) ? 0.25 : 0.18)));
    let sum = 0;
    for (const n of Object.keys(actions)) {
      let w = blend[n] || 0;
      w += ((n === current ? 1 : 0) - w) * k;
      if (n !== current && w < 0.003) w = 0;
      blend[n] = w; sum += w;
    }
    for (const [n, a] of Object.entries(actions)) {
      const w = blend[n] / (sum || 1);
      if (w > 0) { if (!a.isScheduled()) a.play(); a.setEffectiveWeight(w); }
      else if (a.isScheduled()) a.stop();
    }
  }
  const hips = B('hips'), hipsRest = hips?.position.clone();
  const fixQ = new THREE.Quaternion(), fixE = new THREE.Euler();
  const lookQ = new THREE.Quaternion(), e = new THREE.Euler();
  const hv = new THREE.Vector3(), bv = new THREE.Vector3();
  // Hop timing: when the clip's hips rise above standing height (take-off) and come back (touch-down).
  // The window's own arc carries her through the air, so the clip is time-scaled to match it.
  let hop = null;
  const hopTrack = actions.hop?.getClip().tracks.find((tr) => tr.name === `${hips?.name}.position`);
  if (hopTrack && hipsRest) {
    const T = hopTrack.times, V = hopTrack.values, up = hipsRest.y * 1.03;
    let t1 = -1, t2 = -1;
    for (let i = 0; i < T.length; i++) if (V[i * 3 + 1] > up) { if (t1 < 0) t1 = T[i]; t2 = T[i]; }
    if (t1 > 0 && t2 > t1) hop = { takeoff: t1, air: t2 - t1, dur: actions.hop.getClip().duration };
  }
  let lift = 0, seat = 0;
  const ARMS = ['left', 'right'].map((side) => ({
    upper: B(`${side}UpperArm`), lower: B(`${side}LowerArm`), hand: B(`${side}Hand`), tip: B(`${side}MiddleProximal`) || B(`${side}Hand`),
  }));
  const hc = new THREE.Vector3(), pt = new THREE.Vector3(), sh = new THREE.Vector3(), aq = new THREE.Quaternion(),
    pq = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), lo = new THREE.Vector3();
  const HEAD_R = 0.14; // head radius + a hand's thickness, in world units (the character is 1.6 tall)
  const w = (n) => (actions[n]?.isRunning() ? actions[n].getEffectiveWeight() : 0);
  // Calm clips (standing, sleeping, sitting) look fine at a lower frame rate; anything else, or a crossfade
  // still in progress, needs the full rate.
  const CALM = new Set(['idle', 'sleep', 'perch']);
  return {
    moving: () => !mixer ? false : !CALM.has(current) || Object.entries(blend).some(([n, b]) => n !== current && b > 0),
    hasClip: (m) => !!actions[m],
    clipDuration: (m) => (actions[m] ? actions[m].getClip().duration / actions[m].timeScale : 0),
    // Start the hop clip so it leaves the ground `lead` seconds from now and spends `air` seconds airborne.
    hopTiming(air) {
      if (!hop) return null;
      const scale = hop.air / air;
      actions.hop.timeScale = scale;
      return { lead: hop.takeoff / scale, dur: hop.dur / scale };
    },
    pose(s, t, dt) {
      if (mixer) {
        if (s.emotion !== lastEmotion) { spent.delete(s.emotion); lastEmotion = s.emotion; }
        const want = chooseClip(s, actions, spent);
        if (want !== current && actions[want]) {
          // A clip that is still fading out keeps its place in time instead of snapping back to frame 0.
          const a = actions[want];
          if (!a.isScheduled() || a.paused || !a.enabled) { a.reset(); a.play(); }
          current = want;
        }
        blendWeights(dt);
        if (s.forceTime != null && actions[current]) { actions[current].time = s.forceTime; actions[current].weight = 1; }
        mixer.update(s.forceTime != null ? 0 : dt);
        // Keep her standing on the same spot: cancel the clip's sideways hip drift.
        if (hips && hipsRest) { hips.position.x = hipsRest.x; hips.position.z = hipsRest.z; }
        // The window's arc does the jumping: keep the crouch and landing squash, drop the clip's own rise.
        // Same while dangling from the cursor: the hanging clip hoists her up, which would push her hands out the top.
        for (const n of ['hop', 'drag']) {
          if (hips && hipsRest && w(n) > 0.01) hips.position.y = Math.min(hips.position.y, lerp(hips.position.y, hipsRest.y, w(n)));
        }
        // On a ledge: lift her so the title bar is her floor, and drop the sitting clip's chair height onto it.
        lift = lerp(lift, s.perched ? LEDGE_PX * PX : 0, Math.min(1, dt * 6));
        if (hips && w('perch') > 0.01) {
          vrm.scene.updateMatrixWorld(true);
          const hy = hips.getWorldPosition(hv).y - body.getWorldPosition(bv).y; // hip height above her floor
          seat = lerp(seat, (0.1 - hy) * w('perch'), Math.min(1, dt * 10)); // hip joint ~0.1 above the seat
        } else seat = lerp(seat, 0, Math.min(1, dt * 10));
        body.position.y = lift + seat;
        for (const [clip, fix] of Object.entries(CLIP_FIX)) {
          // An action that never played reports weight 1, so only count clips that are actually running.
          const w = actions[clip]?.isRunning() ? actions[clip].getEffectiveWeight() : 0;
          if (w < 0.01) continue;
          for (const [bone, [x, y, z]] of Object.entries(fix)) {
            B(bone)?.quaternion.premultiply(fixQ.setFromEuler(fixE.set(x * w, y * w, z * w)));
          }
        }
        // Turn the head toward the cursor on top of the clip.
        if (bones.head && s.mode !== 'sleep') {
          const g = s.lookGain ?? 1;
          bones.head.quaternion.multiply(lookQ.setFromEuler(e.set(s.lookPitch * 0.4 * g, s.lookYaw * 0.6 * g, 0)));
        }
        keepHandsOffFace();
        // Dozing: head drops forward and slowly nods.
        const sw = w('sleep');
        if (sw > 0.01) {
          const nod = sw * (0.42 + Math.sin(t * 0.9) * 0.06 + Math.max(0, Math.sin(t * 0.23)) ** 8 * 0.18);
          bones.neck?.quaternion.multiply(lookQ.setFromEuler(e.set(nod * 0.45, 0, sw * 0.08)));
          bones.head?.quaternion.multiply(lookQ.setFromEuler(e.set(nod * 0.55, 0, sw * 0.12)));
        }
      } else {
        poseProcedural(s, t);
      }
      faceAndUpdate(s, t, dt);
    },
  };
  // Retargeted clips were made for a man with a small head: a hand meant to sit at the mouth or chin can sink
  // into a big anime head. Swing the upper arm just far enough that the hand and forearm stay outside it.
  function keepHandsOffFace() {
    if (!bones.head) return;
    vrm.scene.updateMatrixWorld(true);
    bones.head.getWorldQuaternion(pq);
    for (const a of ARMS) {
      if (!a.upper || !a.hand) continue;
      for (let iter = 0; iter < 2; iter++) {
        hc.set(0, 0.085, 0.025).applyQuaternion(pq).add(bones.head.getWorldPosition(v1));
        // Deepest of: fingers, wrist, middle of the forearm.
        let worst = null, depth = 0;
        a.lower.getWorldPosition(lo);
        for (const p of [a.tip.getWorldPosition(new THREE.Vector3()), a.hand.getWorldPosition(new THREE.Vector3()),
          a.hand.getWorldPosition(new THREE.Vector3()).add(lo).multiplyScalar(0.5)]) {
          const d = HEAD_R - p.distanceTo(hc);
          if (d > depth) { depth = d; worst = p; }
        }
        if (!worst) break;
        a.upper.getWorldPosition(sh);
        pt.copy(worst).sub(hc).normalize().multiplyScalar(HEAD_R + 0.005).add(hc); // pushed out to the surface
        aq.setFromUnitVectors(v1.copy(worst).sub(sh).normalize(), v2.copy(pt).sub(sh).normalize());
        rotateWorld(a.upper, aq);
        a.upper.updateMatrixWorld(true);
      }
    }
  }
  function poseProcedural(s, t) {
      const walk = s.mode === 'walk' ? 1 : 0;
      const sw = Math.sin(t * 9) * 0.5 * walk;
      bones.lUL?.rotation.set(sw, 0, 0); bones.rUL?.rotation.set(-sw, 0, 0);
      bones.lLL?.rotation.set(Math.max(0, -sw), 0, 0); bones.rLL?.rotation.set(Math.max(0, sw), 0, 0);
      // Arms down (VRM rest is a T-pose). Right arm waves when greeting.
      bones.lUA?.rotation.set(-sw * 0.6, 0, -1.2);
      if (s.mode === 'wave') {
        bones.rUA?.rotation.set(0, 0, -2.5 + Math.sin(t * 12) * 0.25);
        bones.rLA?.rotation.set(0, 0, -0.4);
      } else {
        bones.rUA?.rotation.set(sw * 0.6, 0, 1.2);
        bones.rLA?.rotation.set(0, 0, 0);
      }
      bones.spine?.rotation.set(s.mode === 'sleep' ? 0.25 : 0, 0, 0);
  }
  function faceAndUpdate(s, t, dt) {
      lookTarget.position.set(s.lookYaw * 3, 1.4 - s.lookPitch * 3, 2);
      const em = vrm.expressionManager;
      if (em) {
        for (const [k, name] of Object.entries(EXP)) {
          weights[k] = lerp(weights[k] || 0, s.emotion === k ? 1 : 0, Math.min(1, dt * 8));
          em.setValue(name, weights[k]);
        }
        em.setValue('blink', s.mode === 'sleep' ? 1 : s.blink);
        em.setValue('aa', s.mouthOpen);
      }
      // Spring bones (hair, skirt) are stepped at least 20 times a second, so a slow frame rate
      // doesn't make them overshoot.
      const n = Math.ceil(dt / 0.05);
      for (let i = 0; i < n; i++) vrm.update(dt / n);
  }
}

// ---------- rig: generic GLB (clips if present, otherwise procedural) ----------
function makeGlbRig(model, animations) {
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
    const pick = (re) => animations.find((a) => re.test(a.name));
    const clips = {
      idle: pick(/idle|stand|breath/i) || animations[0],
      walk: pick(/walk|run|move/i),
      wave: pick(/wave|greet|hello|hi\b/i),
      sleep: pick(/sleep|lay|lie|rest/i),
      talk: pick(/talk|speak|chat/i),
      happy: pick(/happy|joy|cheer/i),
      annoyed: pick(/annoy|angry|mad|shake/i),
      sad: pick(/sad|cry|upset/i),
      shy: pick(/shy|embarrass|bashful/i),
      thinking: pick(/think|ponder/i),
    };
    for (const [k, c] of Object.entries(clips)) if (c) actions[k] = mixer.clipAction(c);
    actions.idle.play();
  }
  let current = 'idle';
  const lookQ = new THREE.Quaternion(), e = new THREE.Euler(), waveQ = new THREE.Quaternion();
  const pw = new THREE.Quaternion(), pwInv = new THREE.Quaternion();
  // Body language for models without face shapes: lean / turn per emotion.
  const BODY = {
    annoyed: { y: 0.5, x: 0, z: 0 }, shy: { y: -0.2, x: 0.12, z: -0.05 }, sad: { y: 0, x: 0.15, z: 0 },
    thinking: { y: 0.15, x: 0, z: 0.07 }, surprised: { y: 0, x: -0.08, z: 0 },
  };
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

// ---------- rig: built-in placeholder chibi ----------
function makePlaceholderRig() {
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

// Some Mixamo clips start turned away (e.g. "Jump" faces the back): turn the whole clip so it starts facing
// the camera. Turning within the clip (looking around, walking) is kept.
function faceForward(clip, hips) {
  const tr = clip.tracks.find((x) => x.name === `${hips?.name}.quaternion`);
  if (!tr) return;
  const q0 = new THREE.Quaternion().fromArray(tr.values, 0);
  const yaw = new THREE.Euler().setFromQuaternion(q0, 'YXZ').y;
  if (Math.abs(yaw) < 0.35) return;
  const fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw), q = new THREE.Quaternion();
  for (let i = 0; i < tr.values.length; i += 4) q.fromArray(tr.values, i).premultiply(fix).toArray(tr.values, i);
  console.log(`[vrm] ${clip.name}: turned ${Math.round((-yaw * 180) / Math.PI)} deg to face forward`);
}

// ---------- load ----------
async function loadModel(url) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  if (gltf.userData.vrm) {
    const vrm = gltf.userData.vrm;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons?.(gltf.scene);
    VRMUtils.rotateVRM0(vrm);
    // Retarget clips while the model is still at its original scale (hip motion is scaled to it).
    vrm.scene.updateMatrixWorld(true);
    const clips = (await Promise.all(Object.entries(cfg.animations || {}).map(([name, u]) =>
      loadMixamoClip(u, vrm, name).catch((err) => { console.error('clip failed', name, err); return null; })))).filter(Boolean);
    for (const c of clips) faceForward(c, vrm.humanoid.getNormalizedBoneNode('hips'));
    console.log('[vrm] clips:', clips.map((c) => c.name).join(', ') || 'none');
    body.add(vrm.scene);
    frameModel(vrm.scene, 1.6, vrm.humanoid.getNormalizedBoneNode('hips'));
    return makeVrmRig(vrm, clips);
  }
  body.add(gltf.scene);
  frameModel(gltf.scene);
  return makeGlbRig(gltf.scene, gltf.animations);
}

try {
  rig = cfg.modelUrl ? await loadModel(cfg.modelUrl) : makePlaceholderRig();
} catch (err) {
  console.error('Model failed to load, using placeholder:', err);
  rig = makePlaceholderRig();
}

// ---------- state ----------
const S = {
  mode: 'idle',          // idle | walk | wave | sleep | listen
  modeSince: 0,
  perched: false,        // sitting on another window's title bar
  dragging: false,       // being carried (or falling after being let go)
  oneShot: null, oneShotUntil: 0, // a clip that plays once: hop, land, idle fidgets
  forceClip: null,       // selftest only
  lookGain: 1,           // >1 while the user is typing: she watches the cursor more closely
  modeUntil: 0,
  emotion: 'neutral', emotionUntil: 0,
  talking: false,
  mouthOpen: 0,         // 0..1, from voice audio (or fake flapping while typing)
  speak: cfg.speak !== false,
  listening: false,
  blink: 0,
  lookYaw: 0, lookPitch: 0, headYaw: 0, headPitch: 0, headRoll: 0,
  facing: 0,             // -1 left, 1 right, 0 camera
  walkEnabled: cfg.walk !== false,
  chatOpen: false,
  busy: false,
};
const now = () => performance.now() / 1000;
function setMode(m, secs = 0) {
  if (m !== S.mode) S.modeSince = now();
  if (m !== 'idle' && IDLE_FIDGETS.includes(S.oneShot)) S.oneShot = null; // a fidget never holds up real moves
  S.mode = m; S.modeUntil = secs ? now() + secs : 0;
  kick();
}
// Play a one-shot clip (hop, land, stretch...). Returns its length in seconds, 0 if this rig doesn't have it.
function playOnce(name) {
  const d = rig?.clipDuration?.(name) || 0;
  if (!d) return 0;
  S.oneShot = name; S.oneShotUntil = now() + d - 0.12;
  kick();
  return d;
}
function setEmotion(e, secs = 6) { S.emotion = e; S.emotionUntil = now() + secs; kick(); }
window.pet.onSetWalk((on) => { S.walkEnabled = on; if (!on && S.mode === 'walk') setMode('idle'); });

// ---------- cursor: look-at + click-through + sleep ----------
const cursor = { x: innerWidth / 2, y: innerHeight / 2, idle: 0 };
let overPet = false, ignoring = true, dragging = false;
const px = new Uint8Array(4);

function alphaAt(x, y) {
  const gl = renderer.getContext();
  const r = renderer.getPixelRatio();
  const gx = Math.floor(x * r), gy = Math.floor((innerHeight - y) * r);
  if (gx < 0 || gy < 0 || gx >= gl.drawingBufferWidth || gy >= gl.drawingBufferHeight) return 0;
  gl.readPixels(gx, gy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px[3];
}
function setIgnore(v) { if (v !== ignoring) { ignoring = v; window.pet.setIgnoreMouse(v); } }

// Reading a pixel back makes the CPU wait for the GPU, so it is only done when the cursor moved or a new
// frame was drawn since the last read (main.js sends the cursor 20 times a second, moving or not).
let frameNo = 0, alphaKey = '', alphaHit = false;
window.pet.onCursor((c) => {
  const moved = c.x !== cursor.x || c.y !== cursor.y;
  if (moved) cursor.movedAt = now();
  cursor.x = c.x; cursor.y = c.y; cursor.idle = c.idle;
  if (dragging || S.chatOpen || asking || picking) return;
  const key = `${c.x},${c.y},${frameNo}`;
  if (key !== alphaKey) { alphaKey = key; alphaHit = alphaAt(c.x, c.y) > 10; }
  overPet = alphaHit || overMore(c.x, c.y);
  setIgnore(!overPet);
});

// ---------- drag / poke / double-click to chat ----------
let downAt = null, last = null, lastClick = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!overPet && !S.chatOpen) return;
  if (S.chatOpen && alphaAt(e.clientX, e.clientY) <= 10) return;
  dragging = true; downAt = { x: e.screenX, y: e.screenY }; last = { ...downAt }; kick();
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.screenX - last.x, dy = e.screenY - last.y;
  if (dx || dy) window.pet.drag(dx, dy);
  last = { x: e.screenX, y: e.screenY };
  // Picked up: legs dangle, and she's no longer sitting on whatever window she was on.
  if (!S.dragging && Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) >= 6) {
    S.dragging = true; S.oneShot = null; S.perched = false; perch = null;
    if (S.mode === 'sleep') hideBubble();
    if (S.mode !== 'listen') setMode('idle');
    setEmotion('surprised', 30);
  }
});
// Let go: drop to the taskbar, land, and complain about it.
const DROP_LINES = {
  en: ['Hey! Put me down gently next time!', 'Ow... warn me before you drop me!', 'I-I can walk by myself, you know!'],
  id: ['Ih! Turunin pelan-pelan dong!', 'Aduh... bilang dulu kalau mau dilepas!', 'A-aku bisa jalan sendiri tau!'],
};
async function letGo() {
  let fell = false;
  try { fell = await window.pet.fall(); } finally { S.dragging = false; }
  playOnce('land');
  if (!fell) { setEmotion('neutral', 1); return; }
  setEmotion('annoyed', 5);
  if (Math.random() < 0.5) {
    const langs = cfg.languages || ['en'];
    const lines = DROP_LINES[langs[Math.floor(Math.random() * langs.length)]] || DROP_LINES.en;
    say(lines[Math.floor(Math.random() * lines.length)]);
  }
}
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  if (S.dragging) { letGo(); return; }
  if (Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) >= 4) return;
  const t = now();
  if (t - lastClick < 0.35) openChat(); else poke();
  lastClick = t;
});

// ---------- speech bubble ----------
let bubbleTimer, typeTimer, typeDone = null, typeTarget = '';
function stopTyping() {
  clearInterval(typeTimer); typeTimer = null; S.talking = false;
  if (typeTarget) { textEl.textContent = typeTarget; scrollBubble(); }
  const done = typeDone; typeDone = null; done?.();
}
// Types `text` after `base` (already in the bubble) at `cps` characters a second, by the clock so it
// keeps pace with the voice. Resolves when it's all there or when something else takes the bubble.
function typeInto(base, text, cps = 57) {
  stopTyping();
  typeTarget = base + text;
  textEl.textContent = base; S.talking = true;
  const start = performance.now();
  return new Promise((res) => {
    typeDone = res;
    typeTimer = setInterval(() => {
      const i = Math.ceil(((performance.now() - start) / 1000) * cps);
      textEl.textContent = base + text.slice(0, i);
      scrollBubble();
      if (i >= text.length) stopTyping();
    }, 30);
  });
}
// Long text: keep the newest line in view, with a soft fade over the older ones scrolled away.
function scrollBubble() { textEl.scrollTop = textEl.scrollHeight; textEl.classList.toggle('more', textEl.scrollTop > 0); }
function showBubble(thinking = false) {
  clearTimeout(bubbleTimer);
  bubbleEl.classList.toggle('thinking', thinking);
  bubbleEl.classList.remove('dots', 'listening', 'has-more', 'long');
  bubbleEl.classList.add('show');
}
function holdBubble(ms) {
  clearTimeout(bubbleTimer);
  if (ms > 0) bubbleTimer = setTimeout(() => bubbleEl.classList.remove('show'), ms);
}
function say(text, { ms, typewriter = true, thinking = false, cps } = {}) {
  showBubble(thinking);
  stopTyping();
  textEl.classList.remove('more');
  if (!typewriter) { typeTarget = text; textEl.textContent = text; requestAnimationFrame(scrollBubble); }
  else typeInto('', text, cps ?? 57);
  holdBubble(ms ?? 2500 + text.length * (cps ? 1000 / cps : 55));
}
// Adds one more sentence of a reply that is still being spoken.
function sayMore(text, { cps, first } = {}) {
  showBubble();
  return typeInto(first ? '' : `${typeTarget} `, text, cps);
}
// Bubble states: animated dots while thinking, a live level meter while listening.
function showDots(text = '') { say(text, { ms: 0, typewriter: false, thinking: true }); bubbleEl.classList.add('dots'); }
function showListening(text) { say(text, { ms: 0, typewriter: false, thinking: true }); bubbleEl.classList.add('listening'); }
function hideBubble() { clearTimeout(bubbleTimer); stopTyping(); bubbleEl.classList.remove('show'); }
window.petSay = say;

let hopT = 0, lineIdx = 0;
function poke() {
  if (S.mode === 'sleep') { setMode('idle'); setEmotion('surprised', 2); say('H-huh?! I wasn\'t sleeping!'); hopT = 1; return; }
  const langs = cfg.languages || ['en'];
  const lang = langs[lineIdx++ % langs.length];
  const lines = cfg.lines?.[lang] || ['...'];
  setEmotion(['annoyed', 'shy', 'happy'][Math.floor(Math.random() * 3)], 4);
  say(lines[Math.floor(Math.random() * lines.length)]);
  hopT = 1;
}

// ---------- chat ----------
function openChat() {
  S.chatOpen = true;
  setIgnore(false);
  window.pet.chatFocus(true);
  chatEl.classList.add('open');
  setMode('listen'); S.facing = 0;
  setEmotion('happy', 3);
  if (!bubbleEl.classList.contains('show')) say(cfg.hello || 'W-what do you want?', { ms: 0 });
  setTimeout(() => inputEl.focus(), 30);
}
function closeChat() {
  S.chatOpen = false;
  chatEl.classList.remove('open');
  inputEl.blur();
  if (S.mode === 'listen') setMode('idle');
  setIgnore(true);
  bubbleTimer = setTimeout(hideBubble, 4000);
}
window.pet.onOpenChat(openChat);
inputEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (utter || chatId) stopSpeech(); else closeChat();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== inputEl && !asking && (utter || chatId)) stopSpeech(); });
addEventListener('blur', () => { if (S.chatOpen && !S.busy && !S.listening && !inputEl.value) closeChat(); });

// The reply streams in (chat-delta) and is spoken sentence by sentence while the rest arrives.
// A new message, Esc or turning speech off interrupts it (stopSpeech / Utterance.mute).
let chatSeq = 0, chatId = null;
window.pet.onChatDelta((id, d) => { if (id === chatId && utter?.chatId === id) utter.feed(d); });
function stopSpeech() {
  if (chatId) { window.pet.chatCancel(chatId); chatId = null; }
  S.busy = false;
  utter?.cancel(); utter = null;
  holdBubble(S.chatOpen ? 0 : 2500);
}
// run(id) asks main for the reply; by default the streamed chat, the clipboard helper passes its own.
async function send(text, lang, run = (id) => window.pet.chatStream(id, text)) {
  text = text.trim();
  if (!text) return;
  stopSpeech();
  const id = chatId = ++chatSeq;
  S.busy = true; inputEl.value = '';
  setEmotion('thinking', 60);
  showDots();
  const u = utter = new Utterance({ lang, context: text, ms: S.chatOpen ? 0 : undefined });
  u.chatId = id;
  u.onEmotion = (e) => { setEmotion(e, 8); if (e === 'happy' && Math.random() < 0.4) hopT = 1; };
  try {
    const r = await run(id);
    if (chatId !== id) return; // interrupted
    chatId = null;
    console.log('[chat]', r.model || r.error, r.emotion, r.streamed ? 'streamed' : 'whole', r.text);
    if (r.error) { u.cancel(); setEmotion(r.emotion || 'sad', 8); say(r.text, { ms: S.chatOpen ? 0 : undefined }); return; }
    let v = u;
    if (u.cancelled) { // something else spoke meanwhile (e.g. a confirm question during a tool turn)
      utter?.cancel();
      v = utter = new Utterance({ lang, context: text, ms: S.chatOpen ? 0 : undefined });
      v.onEmotion = u.onEmotion;
    }
    if (!r.streamed || v !== u) v.feed(`[${r.emotion || 'neutral'}] ${r.text}`); // tool turns, quick commands, fallback
    await v.finish();
    if (r.more) offerMore(r.more);
    else if ((r.action === 'look_at_screen' && r.text.length > 160) || r.long) bubbleEl.classList.add('long');
  } catch (err) {
    if (chatId === id || utter === u) { u.cancel(); setEmotion('sad', 5); say(String(err)); }
  } finally {
    if (chatSeq === id) { chatId = null; S.busy = false; if (S.chatOpen) inputEl.focus(); }
  }
}
chatEl.addEventListener('submit', (e) => { e.preventDefault(); send(inputEl.value); });
// ---------- actions: ask before risky ones, speak reminders ----------
const askEl = document.getElementById('ask');
let asking = null;
window.pet.onConfirm(({ id, text }) => {
  if (asking) window.pet.confirmReply(asking, false);
  asking = id;
  setEmotion('surprised', 4);
  say(text, { ms: 0, typewriter: false });
  bubbleEl.classList.add('asking');
  setIgnore(false);
  if (S.speak) speak(text, undefined, { ms: 0 }).catch(() => {});
  document.getElementById('ask-yes').focus();
});
function answer(yes) {
  if (!asking) return;
  window.pet.confirmReply(asking, yes);
  asking = null;
  bubbleEl.classList.remove('asking');
  showDots();
  if (!S.chatOpen) setIgnore(true);
}
askEl.addEventListener('click', (e) => {
  if (e.target.id === 'ask-yes') answer(true);
  if (e.target.id === 'ask-no') answer(false);
});
addEventListener('keydown', (e) => { if (asking && e.key === 'Escape') answer(false); });
// ---------- clipboard helper (Ctrl+Alt+C): Translate / Summarize / Explain / Fix ----------
const pickEl = document.getElementById('pick');
let picking = false, pickTimer = 0;
function closePick(hide) {
  if (!picking) return;
  picking = false; clearTimeout(pickTimer);
  bubbleEl.classList.remove('picking');
  if (hide) hideBubble();
  if (!S.chatOpen) setIgnore(true);
}
window.pet.onClipMenu(({ lang }) => {
  if (asking) return; // a Yes/No question is up
  if (picking) { closePick(true); return; } // the hotkey again closes it
  if (S.mode === 'sleep') setMode('idle');
  stopSpeech();
  picking = true;
  setEmotion('thinking', 4); hopT = 1;
  say(lang === 'id' ? 'Teks yang kamu copy... mau aku apain?' : 'Your copied text... what should I do with it?', { ms: 0, typewriter: false });
  bubbleEl.classList.add('picking');
  setIgnore(false);
  pickTimer = setTimeout(() => closePick(true), 20000);
});
pickEl.addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act || !picking) return;
  closePick(false);
  send(act, undefined, () => window.pet.clipRun(act));
});
addEventListener('keydown', (e) => { if (picking && e.key === 'Escape') closePick(true); });
// ---------- screen look: "looking…" state and "Explain more" ----------
window.pet.onStatus((text) => { if (S.busy) showDots(text); });
const moreEl = document.getElementById('more');
let moreText = null;
function offerMore(text) {
  moreText = text;
  bubbleEl.classList.add('has-more');
  clearTimeout(bubbleTimer); // keep the bubble up while the button is there
  bubbleTimer = setTimeout(() => { bubbleEl.classList.remove('show', 'has-more'); moreText = null; }, S.chatOpen ? 120000 : 25000);
}
function overMore(x, y) {
  if (bubbleEl.classList.contains('long')) { const b = bubbleEl.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }
  if (!bubbleEl.classList.contains('has-more')) return false;
  const r = moreEl.getBoundingClientRect();
  return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4;
}
moreEl.addEventListener('click', () => {
  if (!moreText) return;
  const t = moreText; moreText = null;
  setEmotion('thinking', 6);
  say(t, { ms: S.chatOpen ? 0 : 4000 + t.length * 60, typewriter: true });
  bubbleEl.classList.add('long'); // taller, scrollable
});
window.pet.onWaSay((text) => { setEmotion('happy', 4); if (S.speak) speak(text).catch(() => {}); else say(text); });
// Discord (discord.js): a quiet line so the user at the PC knows why she's busy. Never over a reply or the chat.
window.pet.onRemoteNote?.((text) => { if (!S.busy && !S.chatOpen && S.mode !== 'sleep') say(text, { ms: 5000 }); });
window.pet.onRemind(async (text) => {
  if (S.mode === 'sleep') setMode('idle');
  setEmotion('surprised', 3); hopT = 1;
  if (S.speak) await speak(`Hey! ${text}`); else say(`Hey! ${text}`, { ms: 12000 });
});
// Morning briefing (briefing.js): wake up, wave, and say it.
window.pet.onBriefing?.(async ({ emotion, text, lang }) => {
  if (S.mode === 'sleep') setMode('idle');
  hideBubble(); setMode('wave', 2); setEmotion(emotion || 'happy', 10); hopT = 1;
  console.log('[briefing]', text);
  if (S.speak) await speak(text, lang, { ms: 15000 }).catch(() => say(text, { ms: 15000 })); else say(text, { ms: 15000 });
});

// Habit nudges (habits.js): a gentle line, no alarm-style hop.
window.pet.onNudge(async (text) => {
  if (S.mode === 'sleep') setMode('idle');
  setEmotion('shy', 4);
  if (S.speak) await speak(text).catch(() => say(text, { ms: 10000 })); else say(text, { ms: 10000 });
});

window.pet.onSelftestChat(async (t) => {
  // "!esc 3000 text" / "!mute 3000 text" / "!again 3000 text": send, then after 3 s press Esc, turn
  // speech off, or send another message; logs whether the voice and the stream really stopped.
  const m = t.match(/^!(esc|mute|again) (\d+) (.+)$/);
  if (m) {
    openChat(); send(m[3]);
    let peak = 0; const iv = setInterval(() => (peak = Math.max(peak, S.mouthOpen)), 30);
    await new Promise((r) => setTimeout(r, Number(m[2])));
    console.log('[selftest] before', m[1], JSON.stringify({ voice: voiceActive(), busy: S.busy, peak: +peak.toFixed(2), bubble: textEl.textContent }));
    if (m[1] === 'esc') inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (m[1] === 'mute') { S.speak = false; utter?.mute(); }
    if (m[1] === 'again') send('say just one word');
    setTimeout(() => { clearInterval(iv); console.log('[selftest] after', m[1], JSON.stringify({ voice: voiceActive(), busy: S.busy, chatOpen: S.chatOpen, bubble: textEl.textContent })); }, 1500);
    return;
  }
  if (!t.startsWith('!say ')) { openChat(); send(t); return; }
  let peak = 0; const iv = setInterval(() => (peak = Math.max(peak, S.mouthOpen)), 30);
  await speak(t.slice(5));
  clearInterval(iv); console.log('[selftest] spoke; peak mouth', peak.toFixed(2));
});

// ---------- voice: speak (Edge TTS) with audio-driven lip-sync ----------
let audioCtx, analyser, voiceLevel = new Uint8Array(256), utter = null;
function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 512;
    analyser.connect(audioCtx.destination);
  }
  return audioCtx;
}
window.pet.onSetSpeak((on) => { S.speak = on; if (!on) utter?.mute(); });
const voiceActive = () => !!utter?.sources.size;

// One thing she says, voiced sentence by sentence. Text can arrive in pieces (feed) while she is
// already talking: each finished sentence gets its TTS fetched right away (one request at a time,
// so the next is ready while the current one plays), decoded, and scheduled on the AudioContext
// clock straight after the previous one: no gaps, no overlaps. The bubble types each sentence at
// the pace of its audio. Without audio (speech off, TTS failed) the text is just typed.
const EMOTION_TAGS = ['happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking', 'neutral'];
// A sentence ends at ! or ?, or a single full stop (not "..."), followed by a space; or a line break.
const SENTENCE_END = /(?:[!?]+|(?<![.\u2026])\.(?!\.))["')\]\u201d]*\s+|\n+/g;
// A long first sentence may also break at a comma, so the first TTS request is short and quick.
const CLAUSE_END = /[,;:]\s+/g;
class Utterance {
  constructor({ lang, context = '', ms } = {}) {
    Object.assign(this, { lang, context, ms });
    this.raw = ''; this.rest = ''; this.emotion = null; this.items = []; this.sources = new Set();
    this.done = false; this.cancelled = false; this.silent = !S.speak;
    this.fetching = Promise.resolve(); this.nextAt = 0; this.sleepers = new Set(); this.typing = null;
    this.interrupted = new Promise((r) => (this.interrupt = r)); // resolves on cancel or mute
    this.t0 = performance.now();
    this.finished = this.run();
  }
  // Raw reply text as it streams: "[happy] Hi! How are..." → emotion first, then sentences.
  feed(piece) {
    if (this.cancelled || this.done) return;
    this.raw += piece;
    if (this.emotion === null) {
      const r = this.raw.trimStart();
      const m = r.match(/^\[(\w+)\]\s*/);
      if (m) {
        this.emotion = EMOTION_TAGS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'neutral';
        this.rest = r.slice(m[0].length);
        this.onEmotion?.(this.emotion);
      } else if (r && (r[0] !== '[' || r.length > 16)) { this.emotion = 'neutral'; this.rest = r; }
      else return; // tag not complete yet
    } else this.rest += piece;
    this.cut(false);
  }
  finish() {
    if (!this.done) {
      if (this.emotion === null) { this.emotion = 'neutral'; this.rest = this.raw.trimStart(); }
      this.done = true;
      this.cut(true);
      this.wake();
    }
    return this.finished;
  }
  // Takes finished sentences off the front of `rest`. The first may be short ("Hmph.") so she starts
  // quickly; later ones are at least ~20 characters, fewer TTS requests and a more natural flow.
  cut(final) {
    for (;;) {
      const min = this.items.length ? 20 : 4;
      let end = -1;
      for (const m of this.rest.matchAll(SENTENCE_END)) {
        if (m.index + m[0].length >= min) { end = m.index + m[0].length; break; }
      }
      if (!this.items.length && (end < 0 || end > 70)) {
        for (const m of this.rest.matchAll(CLAUSE_END)) {
          const e = m.index + m[0].length;
          if (e >= 25 && (end < 0 || e < end)) { end = e; break; }
        }
      }
      if (end < 0) { if (!final || !this.rest.trim()) return; end = this.rest.length; }
      const text = this.rest.slice(0, end).replace(/\[\w+\]/g, '').replace(/\s+/g, ' ').trim();
      this.rest = this.rest.slice(end);
      if (text) this.push(text);
    }
  }
  push(text) {
    const item = { text };
    if (!this.silent) {
      const context = `${this.context} ${this.items.map((i) => i.text).join(' ')}`.slice(-400);
      item.audio = this.fetching
        .then(() => (this.cancelled || this.silent ? null : window.pet.tts(text, this.lang, context)))
        .then((r) => (r && !this.cancelled ? ensureAudio().decodeAudioData(r.audio) : null))
        .catch((err) => { console.error('TTS failed', err); return null; });
      this.fetching = item.audio;
    }
    this.items.push(item);
    this.wake();
  }
  async run() {
    let i = 0;
    while (!this.cancelled) {
      if (i < this.items.length) { await this.play(this.items[i++], i === 1); continue; }
      if (this.done) break;
      await new Promise((r) => (this.wakeFn = r));
    }
    await this.until(this.nextAt); // last sentence still playing
    await this.typing;
    if (this.cancelled) return;
    if (utter === this) utter = null;
    mutedUntil = performance.now() + 700; // let her own voice fade before listening again
    holdBubble(this.ms ?? 2500);
    console.log('[speech] done', Math.round(performance.now() - this.t0), 'ms,', this.items.length, 'parts');
  }
  async play(item, first) {
    const buf = item.audio ? await Promise.race([item.audio, this.interrupted]) : null;
    if (this.cancelled) return;
    if (!buf || this.silent) {
      await this.until(this.nextAt);
      if (this.cancelled) return;
      await (this.typing = sayMore(item.text, { first }));
      return;
    }
    const ctx = ensureAudio();
    if (ctx.state === 'suspended') await ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    const when = Math.max(ctx.currentTime + 0.02, this.nextAt);
    if (this.nextAt) console.log('[speech] gap', Math.round(Math.max(0, when - this.nextAt) * 1000), 'ms');
    src.start(when);
    this.nextAt = when + buf.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
    await this.until(when);
    if (this.cancelled) return;
    if (this.silent) { await (this.typing = sayMore(item.text, { first })); return; } // muted while waiting
    if (first) console.log('[timing] first-audio', Math.round(performance.now() - this.t0));
    this.typing = sayMore(item.text, { first, cps: item.text.length / Math.max(0.3, buf.duration) });
  }
  // Waits until the AudioContext clock reaches t (or she is stopped/muted).
  until(t) {
    const ms = audioCtx && !this.cancelled && !this.silent ? (t - audioCtx.currentTime) * 1000 : 0;
    if (ms <= 0) return Promise.resolve();
    return new Promise((res) => {
      const done = () => { clearTimeout(timer); this.sleepers.delete(done); res(); };
      const timer = setTimeout(done, ms);
      this.sleepers.add(done);
    });
  }
  wake() { const w = this.wakeFn; this.wakeFn = null; w?.(); for (const s of [...this.sleepers]) s(); }
  stopAudio() { for (const s of this.sources) { try { s.stop(); } catch {} } this.sources.clear(); this.nextAt = 0; }
  // Speech turned off: stop the voice now, show the rest as text only.
  mute() { if (this.silent) return; this.silent = true; this.stopAudio(); this.interrupt(); this.wake(); }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true; this.done = true;
    this.stopAudio(); this.interrupt(); this.wake(); stopTyping();
    if (utter === this) utter = null;
  }
}

async function speak(text, lang, opts = {}) {
  utter?.cancel();
  const u = utter = new Utterance({ lang, ms: opts.ms });
  u.feed(text);
  await u.finish();
}
function voiceAmplitude() {
  if (!voiceActive()) return 0;
  analyser.getByteTimeDomainData(voiceLevel);
  let sum = 0;
  for (const v of voiceLevel) { const d = (v - 128) / 128; sum += d * d; }
  return clamp(Math.sqrt(sum / voiceLevel.length) * 5, 0, 1);
}

// ---------- voice: listen (mic → Groq Whisper) with auto-stop on silence ----------
let rec = null;
// ---------- wake word: always listening for her name, quiet otherwise ----------
// Speech segments are cut out locally (level detector with a short pre-roll). Only segments with her
// name in them are transcribed (see WAKE_LOCAL below); everything else is dropped.
const WAKE = cfg.wake || {};
const QUIET = WAKE.enabled !== false; // no unprompted greetings while she waits to be called
const WAKE_NAMES = (cfg.wakeNames?.length ? cfg.wakeNames : [cfg.name]).map((n) => n.toLowerCase());
const afterName = (text) => wakeAfterName(text, WAKE_NAMES);
function wavFromFloat(samples, rate) {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return out.buffer;
}
// Two ways to hear her name (Settings → Listening):
//  "local" (default): an offline keyword spotter (sherpa-onnx, kws-worker.js) checks each speech
//    segment on this PC; only segments where it heard a name go to Groq, to read the command.
//  "cloud": every speech segment goes to Groq and the transcript is searched for her name.
const WAKE_LOCAL = (WAKE.engine || 'local') !== 'cloud';
const wakeStats = { segments: 0, localHits: 0, groq: 0 };
let wakeOn = false, mutedUntil = 0, wakeLang = cfg.languages?.includes('id') ? 'id' : 'en';
async function startWake() {
  if (wakeOn || WAKE.enabled === false || !cfg.hasKeys?.groq) return;
  wakeOn = true;
  let local = WAKE_LOCAL;
  if (local) {
    const names = [...WAKE_NAMES, ...(cfg.wakeSounds || []).map((n) => n.toLowerCase())];
    const r = await window.pet.kwsStart(names, { threshold: WAKE.kwsThreshold, boost: WAKE.kwsBoost })
      .catch((err) => ({ type: 'error', message: String(err) }));
    if (r.type === 'ready') console.log('[wake] on this PC, listening for:', r.keywords.replace(/\n/g, ' | '));
    else { console.error('[wake] offline detector failed, falling back to Groq:', r.message); local = false; }
  } else window.pet.kwsStop();
  // She looks up the moment the detector hears her name, before the command is transcribed.
  if (local) window.pet.onKwsHit(() => { if (!S.speaking && !S.busy) { setEmotion('surprised', 1.5); hopT = 1; } });

  // PET_SELFTEST_WAKE: play WAV files through the same path instead of the microphone.
  const test = cfg.selftestWake ? await window.pet.selftestWakeAudio() : null;
  let stream = null;
  if (!test) {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { console.error('[wake] no microphone'); wakeOn = false; return; }
  }
  const RATE = 16000, PRE = Math.round(RATE * 0.5), MAX = RATE * 8;
  const threshold = WAKE.threshold ?? 0.03;
  let ring = [], ringLen = 0, seg = null, segLen = 0, loudFor = 0, quietFor = 0, sending = false;
  const block = (x) => {
    const blockSec = x.length / RATE;
    // Don't listen to herself, or while the normal mic button is recording.
    if (S.speaking || S.listening || performance.now() < mutedUntil || sending) { seg = null; ring = []; ringLen = 0; return; }
    let sum = 0; for (const v of x) sum += v * v;
    const level = Math.sqrt(sum / x.length);
    if (!seg) {
      ring.push(x); ringLen += x.length;
      while (ringLen - ring[0].length > PRE) ringLen -= ring.shift().length;
      loudFor = level > threshold ? loudFor + blockSec : 0;
      if (loudFor >= 0.12) {
        seg = [...ring]; segLen = ringLen; ring = []; ringLen = 0; quietFor = 0;
        if (local) for (const c of seg) window.pet.kwsAudio(c); // the spotter only ever sees speech
      }
      return;
    }
    seg.push(x); segLen += x.length;
    if (local) window.pet.kwsAudio(x);
    quietFor = level > threshold * 0.7 ? 0 : quietFor + blockSec;
    if (quietFor > 0.7 || segLen > MAX) {
      const pcm = new Float32Array(segLen); let o = 0;
      for (const c of seg) { pcm.set(c, o); o += c.length; }
      seg = null;
      if (segLen / RATE >= 0.6) handleWake(pcm, RATE);
      else if (local) window.pet.kwsEnd(); // too short to matter: just reset the spotter
    }
  };
  const called = async (rest, lang) => {
    if (S.mode === 'sleep') setMode('idle');
    setEmotion('surprised', 2); hopT = 1;
    if (rest.split(/\s+/).filter(Boolean).length >= 2) send(rest, lang);
    else {
      const line = lang === 'id' ? 'Hm? Apa?' : 'Hm? What?';
      if (S.speak) await speak(line, lang); else say(line);
      toggleListen();
    }
  };
  async function handleWake(pcm, rate) {
    sending = true;
    try {
      wakeStats.segments++;
      let hits = null;
      if (local) {
        hits = await window.pet.kwsEnd();
        if (hits.length) wakeStats.localHits++;
        console.log(hits.length ? `[wake] heard "${hits[0].name}" on this PC (${(pcm.length / rate).toFixed(1)} s)` : `[wake] no name in ${(pcm.length / rate).toFixed(1)} s of speech, dropped`);
        if (!hits.length) return;
        // Just the name ("Hana?"): nothing to transcribe, ask what she's wanted for. The segment ends
        // with 0.7 s of quiet, so less than ~0.4 s of sound after the name means there was no command.
        if (pcm.length / rate - 0.7 - hits[0].at < 0.4) return await called('', wakeLang);
      }
      wakeStats.groq++;
      const r = await window.pet.stt(wavFromFloat(pcm, rate), 'audio/wav', cfg.name);
      if (r.error || !r.text) { console.error('[wake] transcription failed:', r.error || 'empty'); return; }
      if (r.lang) wakeLang = r.lang;
      let rest = afterName(r.text);
      // The detector heard her name but the transcript spelled it some other way: if it's only a
      // word or two, treat it as the name alone. Longer, it isn't run, so a misheard name can't fire a command.
      if (rest === null && hits?.length && r.text.split(/\s+/).filter(Boolean).length <= 2) rest = '';
      console.log('[wake] transcript:', r.text, rest === null ? '(not called)' : '-> called');
      if (rest !== null) await called(rest, r.lang);
    } finally {
      sending = false;
      console.log(`[wake] speech segments ${wakeStats.segments}, ${local ? `name heard on this PC ${wakeStats.localHits}, ` : ""}sent to Groq ${wakeStats.groq}`);
    }
  }
  if (test) {
    // Real-time pace, one file after another, waiting until she's done with the last one.
    const gap = new Float32Array(RATE * 1.5);
    for (const { file, samples } of test) {
      while (S.speaking || S.busy || S.listening || sending || performance.now() < mutedUntil) await new Promise((r) => setTimeout(r, 200));
      console.log('[selftest] wake audio:', file);
      const all = new Float32Array(samples.length + gap.length); all.set(samples);
      for (let i = 0; i < all.length; i += 2048) { block(all.slice(i, i + 2048)); await new Promise((r) => setTimeout(r, 128)); }
    }
    while (sending) await new Promise((r) => setTimeout(r, 200));
    console.log('[selftest] wake done', JSON.stringify(wakeStats));
    return;
  }
  const ctx = new AudioContext({ sampleRate: RATE });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  proc.onaudioprocess = (e) => block(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(proc); proc.connect(ctx.destination);
}

async function toggleListen() {
  if (rec) { rec.stop(); return; }
  if (S.busy) return;
  if (!S.chatOpen) openChat();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (err) { setEmotion('sad', 4); say('I can\'t hear you... the microphone is blocked.'); return; }
  stopSpeech();
  ensureAudio();
  const src = audioCtx.createMediaStreamSource(stream);
  const micAn = audioCtx.createAnalyser(); micAn.fftSize = 512; src.connect(micAn);
  const buf = new Uint8Array(512), chunks = [];
  rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  S.listening = true; micEl.classList.add('rec'); setMode('listen');
  setEmotion('happy', 60);
  showListening(lineIdx % 2 ? 'Aku dengerin. Ngomong aja.' : 'I\'m listening. Go on.');

  const silenceMs = cfg.stt?.silenceMs ?? 1200, maxMs = (cfg.stt?.maxSeconds ?? 20) * 1000;
  const started = performance.now();
  let heard = false, quietSince = performance.now();
  const meter = setInterval(() => {
    micAn.getByteTimeDomainData(buf);
    let sum = 0; for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
    const level = Math.sqrt(sum / buf.length);
    const t = performance.now();
    if (level > 0.035) { heard = true; quietSince = t; }
    meterBars.forEach((b, i) => { b.style.height = `${4 + Math.min(14, level * 160 * (0.6 + 0.4 * Math.sin(t / 90 + i * 1.3) ** 2))}px`; });
    if ((heard && t - quietSince > silenceMs) || t - started > maxMs || (!heard && t - started > 7000)) rec?.stop();
  }, 60);

  rec.onstop = async () => {
    clearInterval(meter);
    stream.getTracks().forEach((tr) => tr.stop());
    src.disconnect();
    rec = null; S.listening = false; micEl.classList.remove('rec');
    if (!heard) { setEmotion('annoyed', 3); say('Hmph. You didn\'t say anything.'); return; }
    setEmotion('thinking', 30);
    showDots();
    const blob = new Blob(chunks, { type: 'audio/webm' });
    const r = await window.pet.stt(await blob.arrayBuffer(), 'audio/webm');
    if (r.error === 'no-stt-key') {
      setEmotion('annoyed', 5);
      say('I need ears too, baka! Put GROQ_API_KEY in the .env file (free at console.groq.com).'); return;
    }
    if (r.error || !r.text) { setEmotion('sad', 4); say(r.error ? 'I couldn\'t catch that... try again?' : 'Huh? I didn\'t catch that.'); console.error(r.error); return; }
    inputEl.value = r.text;
    send(r.text, r.lang);
  };
  rec.start(250);
}
micEl.addEventListener('click', toggleListen);
window.pet.onVoiceToggle(toggleListen);

// ---------- focus mode (Pomodoro): calm while focusing, a small ring shows time left ----------
S.focus = { phase: 'off' };
const focusEl = $('focus'), focusBar = focusEl.querySelector('.bar'), focusMin = $('focus-min');
function drawFocus() {
  const f = S.focus, on = f.phase !== 'off';
  focusEl.classList.toggle('on', on);
  focusEl.classList.toggle('break', f.phase === 'break');
  if (!on) return;
  const left = Math.max(0, f.endsAt - Date.now()), total = Math.max(1, f.endsAt - f.startedAt);
  focusBar.style.strokeDashoffset = String(100 - (100 * (total - left)) / total); // fills up as time passes
  focusMin.textContent = String(Math.ceil(left / (f.minMs || 60000)));
}
function setFocus(st) {
  const was = S.focus.phase;
  S.focus = st || { phase: 'off' };
  // After focusing, let her settle before any prank or climb.
  if (was === 'focus' && S.focus.phase !== 'focus') { nextMischief = Math.max(nextMischief, now() + mischiefGap()); nextDecision = now() + 20; }
  drawFocus();
}
window.pet.onFocusState(setFocus);
window.pet.focusState().then(setFocus);
setInterval(drawFocus, 1000);
window.pet.onFocusSay(async ({ text, emotion, cheer }) => {
  for (let i = 0; asking && i < 240; i++) await new Promise((r) => setTimeout(r, 500)); // never talk over a Yes/No
  if (S.mode === 'sleep') setMode('idle');
  setEmotion(emotion || 'neutral', cheer ? 8 : 5);
  if (cheer) { hopT = 1; setMode('wave', 2); }
  if (S.speak) await speak(text).catch(() => say(text)); else say(text, { ms: 12000 });
});

// ---------- behavior engine ----------
let nextDecision = now() + 3, walkDir = 1, walkPending = false, zzzShown = false;
const SLEEP_AFTER = cfg.sleepAfterSec ?? 120;

function think(t) {
  // PET_SELFTEST_MODE=walk | wave | sleep | emotion:annoyed — pin a state for snapshots.
  if (cfg.selftestMode) {
    const [k, v] = cfg.selftestMode.split(':');
    if (k === 'fg') { if (!S.fgLogged) { S.fgLogged = true; window.pet.foreground().then((f) => console.log('[selftest] fg', JSON.stringify(f))); } return; }
    if (k === 'emotion') setEmotion(v, 99);
    else if (k === 'clip') { const [c, at] = v.split('@'); S.forceClip = c; S.forceTime = at ? Number(at) : null; } // clip:yawn@1.5
    else if (k === 'perch') S.perched = true;          // sitting on a title bar
    else if (k === 'drag') S.dragging = true;          // being carried
    else if (k === 'busy') { S.busy = true; setEmotion('thinking', 99); } // waiting for the AI
    else if (k === 'talk') S.talking = true;           // mouth moving, talk clip
    else if (S.mode !== k) setMode(k);
    return;
  }
  // Focus mode: stay put and quiet. Reading counts as working, so no dozing off either.
  if (S.focus.phase === 'focus') {
    if (S.mode === 'sleep') { setMode('idle'); hideBubble(); }
    if (S.mode === 'walk' || S.mode === 'wave') setMode('idle');
    if (perch && !roamBusy) roamDown();
    if (S.emotion !== 'neutral' && t > S.emotionUntil && !S.busy) S.emotion = 'neutral';
    return;
  }
  // Sleep when the user has been away; wake when they come back.
  if (!S.chatOpen && cursor.idle >= SLEEP_AFTER && S.mode !== 'sleep') {
    if (perch) { if (!roamBusy) roamDown(); return; } // doze on the taskbar, not on a window's edge
    setMode('sleep'); S.facing = 0; if (!QUIET) say('Zzz...', { ms: 0, typewriter: false }); zzzShown = true;
  }
  if (S.mode === 'sleep') {
    if (cursor.idle < 2) {
      setMode('wave', 2); setEmotion('shy', 4); hideBubble();
      const id = (cfg.languages || [])[1] === 'id' && Math.random() < 0.5;
      if (!QUIET) say(id ? 'Oh, kamu balik! B-bukan berarti aku kangen ya.' : 'Oh, you\'re back! N-not that I missed you.');
      zzzShown = false;
    }
    return;
  }
  if (S.emotion !== 'neutral' && t > S.emotionUntil && !S.busy) S.emotion = 'neutral';
  if (S.modeUntil && t > S.modeUntil) setMode('idle');
  if (S.chatOpen || dragging || S.dragging || S.busy) return;
  if (view.covered) return; // a game or video is fullscreen: stand still, don't wander over it

  if (S.mode === 'idle' && t > nextDecision && !roamBusy) {
    if (t > nextMischief && cursor.idle < 90) { mischief(t); nextDecision = t + 6; return; }
    if (perch) {
      if (t > perch.until) roamDown(); else checkPerch();
      nextDecision = t + 5 + Math.random() * 8;
      return; // sitting on a window: no walking or waving off the edge
    }
    const r = Math.random();
    // Standing around for a while: stretch, look around, or yawn (more likely when you've gone quiet).
    if (!S.oneShot && t - S.modeSince > 12 && r > 0.6) {
      const tired = cursor.idle > 40;
      const pick = tired && Math.random() < 0.6 ? 'yawn' : IDLE_FIDGETS[Math.floor(Math.random() * IDLE_FIDGETS.length)];
      if (playOnce(pick)) { S.modeSince = t; nextDecision = t + rig.clipDuration(pick) + 3 + Math.random() * 5; return; }
    }
    if (cfg.roam !== false && !perch && r < 0.18) { roamUp(t); nextDecision = t + 8; return; }
    if (S.walkEnabled && r < 0.55) {
      walkDir = Math.random() < 0.5 ? -1 : 1;
      setMode('walk', 3 + Math.random() * 4);
    } else if (r < 0.7) {
      setMode('wave', 2);
    }
    nextDecision = t + 5 + Math.random() * 8;
  }
}

// ---------- roaming: hop onto the window you're using, sit on its title bar, hop back down ----------
let roamBusy = false, perch = null;
async function roamUp(t) {
  roamBusy = true;
  try {
    const f = await window.pet.foreground();
    // Only real, floating windows with room above them (not maximized/fullscreen, not ourselves).
    if (!f || f.own || f.maximized || f.fullscreen || f.w < 360 || f.y < 380) return;
    const fx = f.x + 80 + Math.random() * (f.w - 160);
    S.facing = 0; setEmotion('happy', 3);
    if (S.mode === 'walk') setMode('idle');
    await hop();
    // With a sitting clip she sits on the bar with her legs over the edge: the window goes lower so they fit.
    const sits = !!rig.hasClip?.('perch');
    S.perched = sits;
    await window.pet.hopTo(fx, f.y + 4 + (sits ? LEDGE_PX : 0), { minX: f.x + 40, maxX: f.x + f.w - 40 });
    perch = { hwnd: f.hwnd, y: f.y, x: f.x, until: t + 25 + Math.random() * 45 };
  } finally { roamBusy = false; }
}
async function roamDown() {
  roamBusy = true; perch = null;
  try { await hop(); S.perched = false; await window.pet.hopDown(); } finally { roamBusy = false; }
}
// Crouch and spring with the hop clip so she leaves the ground as the window starts its arc.
async function hop() {
  const tm = rig.hopTiming?.(0.68);
  if (!tm) { hopT = 1; return; }
  S.oneShot = 'hop'; S.oneShotUntil = now() + tm.dur - 0.1;
  await new Promise((r) => setTimeout(r, tm.lead * 1000));
}
// Window moved, closed or covered by another → get off it.
async function checkPerch() {
  const f = await window.pet.foreground();
  if (!perch) return;
  if (!f || f.own) return;
  if (f.hwnd !== perch.hwnd || Math.abs(f.y - perch.y) > 4 || Math.abs(f.x - perch.x) > 4) roamDown();
}

// ---------- mischief: small, harmless pranks every few minutes ----------
const MISCHIEF_GAP = { off: null, rare: [600, 1200], sometimes: [240, 600], often: [60, 180] };
function mischiefGap() {
  const g = MISCHIEF_GAP[cfg.mischief ?? 'sometimes'];
  return g ? g[0] + Math.random() * (g[1] - g[0]) : Infinity;
}
let nextMischief = now() + mischiefGap();
const MISCHIEF_LINES = {
  tab: { en: 'Oops, I switched your tab. Totally an accident.', id: 'Hehe, tab-nya aku pindahin~ Gak sengaja kok.' },
  nudge: { en: 'Your window was too far away. I pulled it closer.', id: 'Hmph, jendelanya kejauhan. Aku tarik dikit ya.' },
  cursor: { en: "Mine now! ...Fine, you can have it back.", id: 'Kursornya aku pinjem bentar! ...Nih, balikin.' },
};
async function mischief(t) {
  nextMischief = t + mischiefGap();
  if (S.focus.phase === 'focus' || S.chatOpen || S.busy || S.listening || S.mode === 'sleep') return;
  const f = await window.pet.foreground();
  if (!f || f.fullscreen || f.own) return; // never during games/videos in fullscreen
  const kinds = [];
  if (f.browser) kinds.push('tab');
  if (!f.maximized) kinds.push('nudge');
  if (cursor.idle > 3) kinds.push('cursor'); // only grab the pointer when you're not moving it
  if (!kinds.length) return;
  const k = kinds[Math.floor(Math.random() * kinds.length)];
  setEmotion('happy', 5); hopT = 1;
  if (!(await window.pet.mischief(k))) return;
  const langs = cfg.languages || ['en'];
  const line = MISCHIEF_LINES[k][langs[Math.floor(Math.random() * langs.length)]] || MISCHIEF_LINES[k].en;
  if (S.speak) speak(line).catch(() => {}); else say(line);
}

// The window can only move in whole pixels, so the sub-pixel remainder is carried over to the next frame
// (and frames that pass while a move is still in flight are not lost). Without this the walk stutters.
let walkCarry = 0;
async function walkStep(dt) {
  walkCarry += walkDir * WALK_SPEED * dt;
  const dx = Math.trunc(walkCarry);
  if (walkPending || !dx) return;
  walkPending = true; walkCarry -= dx;
  const edge = await window.pet.walk(dx);
  if (edge && edge === Math.sign(walkDir)) { walkDir = -edge; walkCarry = 0; } // turn around at screen edges
  walkPending = false;
}

// ---------- loop (adaptive frame rate) ----------
// Full rate (30 fps) only while something visibly moves: walking, talking, a clip or crossfade, a hop, being
// dragged, a blink, the head turning to the cursor. Standing still she is drawn at 15 fps, asleep at 5
// (Balanced; see PERF). Nothing at all is drawn while the window is hidden, or while a fullscreen app is in
// front and she's doing nothing. dt is the real time since the last frame, so motion keeps its speed at any rate.
const timer = new THREE.Timer();
let blinkIn = 2 + Math.random() * 3, blinkT = 0;

function busyMoving() {
  if (S.mode === 'walk' || S.mode === 'wave' || S.mode === 'listen') return true;
  if (S.speaking || S.talking || S.busy || dragging || S.dragging || roamBusy) return true;
  if (S.oneShot || hopT > 0 || blinkT > 0) return true;
  if (rig?.moving ? rig.moving() : S.emotion !== 'neutral') return true;
  // Still turning: toward where she walks, or her head toward the cursor.
  if (Math.abs(S.facing - (S.mode === 'walk' ? walkDir : 0)) > 0.02) return true;
  return Math.abs(S.lookYaw - (S.lookYawTo ?? S.lookYaw)) > 0.02 || Math.abs(S.lookPitch - (S.lookPitchTo ?? S.lookPitch)) > 0.02;
}
function frameRate() {
  if (!view.visible) return 0;
  const p = perf();
  if (busyMoving() || voiceActive()) return p.move;
  if (view.covered) return 0;
  return S.mode === 'sleep' ? p.sleep : p.idle;
}
// Queue the next frame `ms` from now, aligned to the display's refresh (requestAnimationFrame).
function scheduleFrame(ms) {
  clearTimeout(loopTimer); loopTimer = 0;
  if (loopRaf) return; // one is already waiting for the next refresh
  nextFrameAt = performance.now() + ms;
  const go = () => { loopTimer = 0; loopRaf = requestAnimationFrame(tick); };
  if (ms > 0) loopTimer = setTimeout(go, ms); else go();
}
// Something started moving: don't sit out a slow frame interval.
function kick() {
  if (!loopStarted || !view.visible) return;
  const ms = Math.max(0, 1000 / perf().move - (performance.now() - lastFrameAt) - 4);
  if (!loopRaf && nextFrameAt > performance.now() + ms) scheduleFrame(ms);
}
window.pet.onView?.((v) => {
  const wasVisible = view.visible;
  Object.assign(view, v);
  const dpr = Math.min(devicePixelRatio, perf().dpr);
  if (dpr !== renderer.getPixelRatio()) { renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight); }
  if (view.visible && !wasVisible) timer.update(); // shown again: start from now, not from when she was hidden
  kick();
});

function tick() {
  loopRaf = 0;
  const fps = frameRate();
  // Not drawing: check again now and then (a hidden window gets no animation frames at all; onView wakes it).
  if (!fps) { scheduleFrame(250); return; }
  const start = performance.now();
  lastFrameAt = start;
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.25);
  const t = timer.getElapsed();

  think(now());

  // Facing direction: turn toward walking direction, otherwise face the camera.
  const targetFacing = S.mode === 'walk' ? walkDir : 0;
  S.facing = lerp(S.facing, targetFacing, Math.min(1, dt * 6));
  root.rotation.y = S.facing * 1.1 + (S.mode === 'idle' ? Math.sin(t * 0.5) * 0.04 : 0);
  if (S.mode === 'walk') walkStep(dt);

  // Look at the cursor (not while walking or sleeping).
  const looking = S.mode !== 'walk' && S.mode !== 'sleep';
  const calm = S.focus.phase === 'focus' ? 0.35 : 1; // focusing: only glances, slowly
  const yaw = looking ? clamp((cursor.x - innerWidth / 2) / 600, -0.7, 0.7) * calm : 0;
  const pitch = looking ? clamp((cursor.y - innerHeight * 0.36) / 600, -0.4, 0.4) * calm : 0;
  S.lookYawTo = yaw; S.lookPitchTo = pitch;
  // Typing (keys keep the system awake while the mouse sits still): she watches the cursor more closely.
  const typing = looking && cursor.idle < 1.5 && now() - (cursor.movedAt || 0) > 2;
  S.lookGain = lerp(S.lookGain, typing ? 1.5 : 1, Math.min(1, dt * 2));
  S.lookYaw = lerp(S.lookYaw, yaw, Math.min(1, dt * 8 * calm));
  S.lookPitch = lerp(S.lookPitch, pitch, Math.min(1, dt * 8 * calm));

  // Blink.
  blinkIn -= dt;
  if (blinkIn <= 0) { blinkT = 0.15; blinkIn = 2 + Math.random() * 4; }
  S.blink = blinkT > 0 ? Math.max(0, Math.sin((1 - (blinkT -= dt) / 0.15) * Math.PI)) : 0;

  // Hop (poke / happy) + breathing.
  if (hopT > 0) hopT = Math.max(0, hopT - dt * 2.5);
  const breathe = S.mode === 'sleep' ? Math.sin(t * 1.2) * 0.012 : Math.sin(t * 2) * 0.008;
  root.position.y = breathe + (hopT > 0 ? Math.sin((1 - hopT) * Math.PI) * 0.12 : 0);
  if (S.mode !== 'walk') { body.rotation.z = lerp(body.rotation.z, 0, dt * 6); }
  if (S.oneShot && now() > S.oneShotUntil) S.oneShot = null;

  const amp = voiceAmplitude();
  S.mouthOpen = voiceActive() ? lerp(S.mouthOpen, amp, Math.min(1, dt * 18))
    : S.talking ? Math.abs(Math.sin(t * 16)) * 0.7 : lerp(S.mouthOpen, 0, Math.min(1, dt * 12));
  S.speaking = voiceActive() || S.talking;
  rig.pose(S, t, dt);
  renderer.render(scene, camera);
  frameNo++;
  const next = frameRate();
  scheduleFrame(next ? Math.max(0, 1000 / next - (performance.now() - start) - 4) : 250);
}
loopStarted = true;
tick();
// PET_PERF_LOG=1: frames drawn per second, every 5 s.
if (cfg.perfLog) { let n0 = 0; setInterval(() => { console.log('[perf] fps', ((frameNo - n0) / 5).toFixed(1), S.mode, JSON.stringify(view)); n0 = frameNo; }, 5000); }
startWake();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
