/**
 * VRM rig: plays the retargeted Mixamo clips (crossfaded by state), with corrections on top:
 * head follows the cursor, hands kept off the face, sitting on a ledge, dozing nod, expressions and lip-sync.
 * Without clips it poses the bones procedurally.
 *
 * Every rig (see also rig-glb.js, rig-placeholder.js) exposes the interface the behavior engine drives:
 *   pose(state, t, dt)  apply this frame's animation      (all rigs)
 *   hasClip(name)       has an animation clip of that name (VRM, GLB)
 *   clipDuration(name)  seconds, 0 if missing              (VRM)
 *   hopTiming(air)      { lead, dur } to time a hop        (VRM)
 *   moving()            needs the full frame rate          (VRM)
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { lerp } from './util.js';
import { body, lookTarget, PX, LEDGE_PX } from './stage.js';
import { rotateWorld } from './bones.js';

const WAVE_FIX = Number(cfg.waveFix ?? 0.6);
const EMOTION_CLIPS = new Set(['happy', 'annoyed', 'sad', 'shy', 'thinking', 'surprised']);
// Played once and held on the last frame until the behavior engine moves on.
const ONE_SHOT_CLIPS = new Set(['hop', 'land', 'stretch', 'lookaround', 'yawn']);
/** One-shot clips she plays now and then while standing around. */
export const IDLE_FIDGETS = ['stretch', 'lookaround', 'yawn'];

// Small per-clip corrections after retargeting, e.g. Mixamo's wave brings the hand across
// a slim anime face: swing the upper arm outward. Euler radians in the bone's parent space.
const CLIP_FIX = {
  wave: { rightUpperArm: [0, 0, WAVE_FIX] },
  // The jump and landing stare at the floor the whole time; lift her chin so her face stays visible.
  hop: { neck: [-0.12, 0, 0], head: [-0.18, 0, 0] },
  land: { neck: [-0.1, 0, 0], head: [-0.15, 0, 0] },
};

// Sitting on the pouf (s.seatLift): the ledge-sitting clip leans back on its hands with the legs out over
// the edge; on a pouf she sits up straight with her feet down instead.
const POUF_FIX = [
  ['spine', 0.32, 0, 0], ['chest', 0.1, 0, 0], ['leftUpperLeg', 0.55, 0, -0.1], ['rightUpperLeg', 0.55, 0, 0.1],
  ['leftLowerLeg', 0.75, 0, 0], ['rightLowerLeg', 0.75, 0, 0],
  ['leftUpperArm', 0, 0, -0.7], ['rightUpperArm', 0, 0, 0.7],
];

// Peeking past an edge (s.peekDir, s.peekK): her upper body bends sideways out from behind it and her head
// tilts, while her legs stay hidden. Euler z in each bone's space, for a bend toward +x (her left / screen right).
const PEEK_SIGN = -1; // these bones' z bends the other way in the retargeted rig
const PEEK_BEND = [['spine', 0.3], ['chest', 0.28], ['upperChest', 0.18], ['neck', 0.12], ['head', 0.32]];

// Lying on the bed (s.lie, activities.js): where her feet go and how high her side rests (world units, before
// root's scale), and the bend on top of the idle clip: knees drawn up, head resting toward the pillow.
const LIE_X = 0.62, LIE_Y = 0.49;
const LIE_BEND = [
  ['leftUpperLeg', -0.85, 0, -0.3], ['rightUpperLeg', -0.6, 0, 0],
  ['leftLowerLeg', 1.0, 0, 0], ['rightLowerLeg', 0.9, 0, 0],
  ['spine', 0.1, 0, 0],
];

// Walking: the Mixamo walk-in-place clip's planted foot travels ~1.1 body heights per second at normal speed,
// and she is 340 px tall on screen, so at timeScale 1 her feet move ~375 px/s.
// Configs saved before this change hold the old 45 px/s, which made her feet slide; treat that as unset.
/** px/s the window moves while she walks. */
export const WALK_SPEED = cfg.walkSpeed >= 80 ? cfg.walkSpeed : 140;
const WALK_CLIP_SPEED = Math.min(1, Math.max(0.4, WALK_SPEED / (1.1 * 340)));

// Which clip to play: walking/waving/sleeping win; otherwise talk while speaking,
// then the current emotion's body language, then idle.
// Emotion clips play a couple of times, then she settles back to idle (no endless head-shaking).
// Being carried beats everything, then one-shot moves (hop, landing, idle fidgets), then sitting on a ledge.
function chooseClip(s, actions, spent) {
  if (s.forceClip && actions[s.forceClip]) return s.forceClip;
  if ((s.dragging || s.hanging) && actions.drag) return 'drag';
  if (s.pose && actions[s.pose]) return s.pose; // an activity's pose: sitting, lying, hanging upside down
  if (s.oneShot && actions[s.oneShot]) return s.oneShot;
  if (s.perched && actions.perch) return 'perch';
  if (actions[s.mode] && s.mode !== 'listen' && s.mode !== 'idle') return s.mode;
  if (s.speaking && actions.talk) return 'talk';
  if (actions[s.emotion] && !spent.has(s.emotion)) return s.emotion;
  return 'idle';
}

/**
 * Some Mixamo clips start turned away (e.g. "Jump" faces the back): turn the whole clip so it starts facing
 * the camera. Turning within the clip (looking around, walking) is kept.
 */
export function faceForward(clip, hips) {
  const tr = clip.tracks.find((x) => x.name === `${hips?.name}.quaternion`);
  if (!tr) return;
  const q0 = new THREE.Quaternion().fromArray(tr.values, 0);
  const yaw = new THREE.Euler().setFromQuaternion(q0, 'YXZ').y;
  if (Math.abs(yaw) < 0.35) return;
  const fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw), q = new THREE.Quaternion();
  for (let i = 0; i < tr.values.length; i += 4) q.fromArray(tr.values, i).premultiply(fix).toArray(tr.values, i);
  console.log(`[vrm] ${clip.name}: turned ${Math.round((-yaw * 180) / Math.PI)} deg to face forward`);
}

export function makeVrmRig(vrm, clips = []) {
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
  // Bones some clip moves. A bone no clip moves keeps whatever it was given last frame, so before a bend is
  // added on top it goes back to rest; otherwise the bend would pile up frame after frame.
  const animated = new Set(clips.flatMap((c) => c.tracks.map((tr) => tr.name.split('.')[0])));
  const BENT = [...new Set([...POUF_FIX, ...LIE_BEND].map(([b]) => b))].map(B).filter((b) => b && !animated.has(b.name));
  function bend(list, k) {
    if (k <= 0.01) return;
    for (const [bone, x, y, z] of list) B(bone)?.quaternion.multiply(fixQ.setFromEuler(fixE.set(x * k, y * k, z * k)));
  }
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
  let lift = 0, seat = 0, poufK = 0;
  const ARMS = ['left', 'right'].map((side) => ({
    upper: B(`${side}UpperArm`), lower: B(`${side}LowerArm`), hand: B(`${side}Hand`), tip: B(`${side}MiddleProximal`) || B(`${side}Hand`),
  }));
  const hc = new THREE.Vector3(), pt = new THREE.Vector3(), sh = new THREE.Vector3(), aq = new THREE.Quaternion(),
    pq = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), lo = new THREE.Vector3();
  const HEAD_R = 0.14; // head radius + a hand's thickness, in world units (the character is 1.6 tall)
  // Weight of a clip that is playing. An action that never played reports weight 1, so only running ones count.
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
        lift = lerp(lift, s.perched ? LEDGE_PX * PX : s.seatLift || 0, Math.min(1, dt * 6));
        // Her hips in her own frame (above her feet, whichever way she is turned).
        let hl = null;
        if (hips && (w('perch') > 0.01 || s.lie > 0.001)) { vrm.scene.updateMatrixWorld(true); hl = body.worldToLocal(hips.getWorldPosition(hv)); }
        if (hl && w('perch') > 0.01) seat = lerp(seat, (0.1 - hl.y) * w('perch'), Math.min(1, dt * 10)); // hip joint ~0.1 above the seat
        else seat = lerp(seat, 0, Math.min(1, dt * 10));
        body.position.y = lift + seat;
        // Sitting up straight on a seat fades in and out with it, so standing up doesn't snap.
        poufK = lerp(poufK, s.seatLift && !s.perched ? 1 : 0, Math.min(1, dt * 5));
        const pw = poufK * w('perch');
        for (const b of BENT) b.quaternion.identity();
        bend(POUF_FIX, pw);
        // On the bed: tipped over onto her right side, facing the camera, knees drawn up a little.
        // Turning about her feet, so she is moved over to lie centred on the mattress.
        if (s.lie > 0.001) {
          const L = s.lie, e2 = L * L * (3 - 2 * L);
          const th = e2 * Math.PI / 2, c = Math.cos(th), sn = Math.sin(th);
          // She turns about her hips, not her feet: the hips go in a straight line from where they are sitting
          // (or standing) to where they lie, and the rest of her turns around them. Hips in her own frame:
          if (!hl) hl = bv.set(0, 0.9, 0);
          const base = body.position.y;
          const tx = lerp(hl.x, LIE_X - hl.y, e2), ty = lerp(base + hl.y, LIE_Y + hl.x, e2);
          body.rotation.z = th;
          body.position.x = tx - (hl.x * c - hl.y * sn);
          body.position.y = ty - (hl.x * sn + hl.y * c);
          bend(LIE_BEND, e2);
        } else body.position.x = 0;
        for (const [clip, fix] of Object.entries(CLIP_FIX)) {
          const cw = w(clip);
          if (cw < 0.01) continue;
          for (const [bone, [x, y, z]] of Object.entries(fix)) {
            B(bone)?.quaternion.premultiply(fixQ.setFromEuler(fixE.set(x * cw, y * cw, z * cw)));
          }
        }
        // Turn the head toward the cursor on top of the clip.
        if (bones.head && s.mode !== 'sleep') {
          const g = s.lookGain ?? 1;
          bones.head.quaternion.multiply(lookQ.setFromEuler(e.set(s.lookPitch * 0.4 * g, s.lookYaw * 0.6 * g, 0)));
        }
        if (s.peekK > 0.01 && s.peekDir) {
          const k = s.peekK * s.peekDir * PEEK_SIGN * (1 + Math.sin(t * 1.3) * 0.07); // a little curious sway
          for (const [bone, z] of PEEK_BEND) B(bone)?.quaternion.multiply(fixQ.setFromEuler(fixE.set(0, 0, z * k)));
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
  // No clips: legs swing while walking, arms down (VRM rest is a T-pose), right arm waves when greeting.
  function poseProcedural(s, t) {
    const walk = s.mode === 'walk' ? 1 : 0;
    const sw = Math.sin(t * 9) * 0.5 * walk;
    bones.lUL?.rotation.set(sw, 0, 0); bones.rUL?.rotation.set(-sw, 0, 0);
    bones.lLL?.rotation.set(Math.max(0, -sw), 0, 0); bones.rLL?.rotation.set(Math.max(0, sw), 0, 0);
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
