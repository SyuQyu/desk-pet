/**
 * VRM rig: plays the retargeted Mixamo clips and the hand-made key poses (poses.js), eased into each other
 * (motion.js), with corrections on top: feet planted while she sits down, head follows the cursor, breathing,
 * hands kept off the face, sitting on a ledge, dozing nod, expressions and lip-sync.
 * Without clips it poses the bones procedurally.
 *
 * Every rig (see also rig-glb.js, rig-placeholder.js) exposes the interface the behavior engine drives:
 *   pose(state, t, dt)  apply this frame's animation      (all rigs)
 *   hasClip(name)       has an animation clip of that name (VRM, GLB)
 *   clipDuration(name)  seconds, 0 if missing              (VRM)
 *   clipsOf(kind)       the versions she has of a gesture  (VRM)
 *   headTop(out)        top of her head, in the world  (VRM)
 *   hopTiming(air)      { lead, dur } to time a hop        (VRM)
 *   moving()            needs the full frame rate          (VRM)
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { lerp } from './util.js';
import { body, lookTarget, PX, LEDGE_PX } from './stage.js';
import { rotateWorld } from './bones.js';
import { VRMSpringBoneCollider, VRMSpringBoneColliderShapeSphere, VRMSpringBoneColliderShapeCapsule } from '@pixiv/three-vrm';
import { Inertia, Spring, plantLeg, reach } from './motion.js';
import { POSES } from './poses.js';
import { makeAlive } from './alive.js';

const WAVE_FIX = Number(cfg.waveFix ?? 0.6);
const EMOTION_CLIPS = new Set(['happy', 'annoyed', 'sad', 'shy', 'thinking', 'surprised']);
// Played once and held on the last frame until the behavior engine moves on.
const ONE_SHOT_CLIPS = new Set(['hop', 'land', 'stretch', 'lookaround', 'yawn']);
/** One-shot clips she plays now and then while standing around. */
export const IDLE_FIDGETS = ['stretch', 'lookaround', 'yawn'];
/** Bigger moves, each with a few versions (dance, dance2 ...), her own and his own (tools/clips.json). */
const GESTURE = /^(dance|greet|cheer|bow|invite|beckon|callout)\d*$/;
/** Something she does for fun, that a real move (walking off, going to bed) may cut short. */
export const isFidget = (name) => IDLE_FIDGETS.includes(name) || GESTURE.test(name || '');

// Small per-clip corrections after retargeting, e.g. Mixamo's wave brings the hand across
// a slim anime face: swing the upper arm outward. Euler radians in the bone's parent space.
const CLIP_FIX = {
  wave: { rightUpperArm: [0, 0, WAVE_FIX] },
  // The jump and landing stare at the floor the whole time; lift her chin so her face stays visible.
  hop: { neck: [-0.12, 0, 0], head: [-0.18, 0, 0] },
  land: { neck: [-0.1, 0, 0], head: [-0.15, 0, 0] },
};

// Peeking past an edge (s.peekDir, s.peekK): her upper body bends sideways out from behind it and her head
// tilts, while her legs stay hidden. Euler z in each bone's space, for a bend toward +x (her left / screen right).
const PEEK_SIGN = -1; // these bones' z bends the other way in the retargeted rig
const PEEK_BEND = [['spine', 0.3], ['chest', 0.28], ['upperChest', 0.18], ['neck', 0.12], ['head', 0.32]];

// How slowly she eases from one thing into the next: half of the difference is gone after this many seconds.
const HALF = { sleep: 0.3, perch: 0.12, drag: 0.06, land: 0.045, hop: 0.05, wave: 0.15, talk: 0.17, walk: 0.13, idle: 0.17,
  stretch: 0.19, lookaround: 0.19, yawn: 0.19, thinking: 0.18, happy: 0.17, annoyed: 0.15, shy: 0.2, sad: 0.24 };
const HALF_GESTURE = 0.18;

// Walking. The clip's legs run on a treadmill; the window does the travelling. For her feet to stay put on the
// ground while they carry her, both have to agree: the rig measures how fast the clip's planted foot really moves
// and sets the clip's rate from the speed of the window. Slower than the clip's own pace she takes shorter steps
// at a natural tempo (the clip mixed with standing) rather than long steps in slow motion.
/** px/s the window moves while she walks. (140 was the old default, 45 the one before: treated as unset.) */
export const WALK_SPEED = cfg.walkSpeed >= 80 && cfg.walkSpeed !== 140 ? cfg.walkSpeed : 185;
/** Which way she faces while walking (S.facing units): nearly side on, so her steps go where she goes. */
export const WALK_FACING = 1.24;
const TEMPO = 0.94; // of the clip's own step rate, at full walking speed

// How she carries herself while walking, on top of the clip (a man's walk, as retargeted): her hips swing and tip over
// the leg she stands on, her shoulders answer the other way so her head stays level, her feet land nearly on one line,
// her elbows are softly bent with the hands turned a little out, and her chin is up. Radians and world units; null
// plays the clip as it is. config.json: characters.<who>.walkStyle = "plain" turns it off, "feminine" turns it on.
const STYLE = (cfg.walkStyle ? cfg.walkStyle === 'feminine' : cfg.characterKey === 'female')
  ? { tip: 0.1, turn: 0.17, shift: 0.017, line: 0.3, counter: 0.85, chin: 0.05, armIn: 0.07, armSwing: 0.62, elbow: 0.08, wrist: 0.22, tall: 0.012 } : null;

// Standing, she is never quite still: her weight goes from one leg to the other every few seconds, her shoulders and
// head answer it, her arms drift. Radians and world units. feet: how close together they are, of the clip's distance.
const STAND = cfg.characterKey === 'male'
  ? { shift: 0.02, tip: 0.032, turn: 0.05, counter: 1, head: 0.035, arms: 0.035, feet: 0.95, every: [5, 11] }
  : { shift: 0.03, tip: 0.062, turn: 0.07, counter: 0.9, head: 0.06, arms: 0.05, feet: 0.4, every: [4, 9] };

// Which clip to play: walking/waving/sleeping win; otherwise talk while speaking,
// then the current emotion's body language, then idle.
// Emotion clips play a couple of times, then she settles back to idle (no endless head-shaking).
// Being carried beats everything, then one-shot moves (hop, landing, idle fidgets), then sitting on a ledge.
function chooseClip(s, actions, spent) {
  if (s.forceClip && actions[s.forceClip]) return s.forceClip;
  if ((s.dragging || s.hanging) && actions.drag) return 'drag';
  if (s.pose && (POSES[s.pose] || actions[s.pose])) return s.pose; // an activity's pose: sitting, lying, hanging upside down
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
  // VRM 0 has no preset for surprise; models name their own, usually "Surprised".
  for (const k in EXP) { const own = Object.keys(vrm.expressionManager?.expressionMap || {}).find((n) => n.toLowerCase() === EXP[k]); if (own) EXP[k] = own; }
  const weights = {};
  let mixer = null, current = null; const actions = {};
  const spent = new Set(); let lastEmotion = 'neutral';
  if (clips.length) {
    mixer = new THREE.AnimationMixer(vrm.scene);
    for (const c of clips) actions[c.name] = mixer.clipAction(c);
    for (const n of Object.keys(actions)) {
      // Thinking keeps looping while she waits for the AI; other emotions play twice and settle.
      const once = ONE_SHOT_CLIPS.has(n) || isFidget(n) || (EMOTION_CLIPS.has(n) && n !== 'thinking' && actions[n].getClip().steps);
      if (EMOTION_CLIPS.has(n) && n !== 'thinking' && !once) { actions[n].setLoop(THREE.LoopRepeat, 2); actions[n].clampWhenFinished = true; }
      if (once) { actions[n].setLoop(THREE.LoopOnce, 1); actions[n].clampWhenFinished = true; }
    }
    mixer.addEventListener('finished', (e) => { if (EMOTION_CLIPS.has(e.action.getClip().name)) spent.add(e.action.getClip().name); });
  }
  const all = {};
  for (const n of Object.keys(h.normalizedHumanBones)) { const b = B(n); if (b && !/Eye|jaw/i.test(n)) all[n] = b; }
  const list = Object.values(all);
  const hips = B('hips'), hipsRest = hips?.position.clone();
  // The clips' own pose of last frame. The mixer only writes a bone when its clip moves it, so each frame starts
  // from this and not from the finished pose; otherwise what is added on top would pile up.
  const raw = list.map((b) => b.quaternion.clone()), rawHips = hipsRest?.clone();
  const inertia = hips ? new Inertia(all) : null;
  // A VRM 0 model is built facing the other way and turned round: mirror x and z for it.
  const flip = vrm.meta?.metaVersion === '0' ? -1 : 1, turned = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), flip < 0 ? Math.PI : 0);
  const sc = vrm.scene.scale.y, sp = vrm.scene.position;
  const hipY = (y) => (y - sp.y) / sc; // height in her own space -> the hips bone's own units
  const fixQ = new THREE.Quaternion(), fixE = new THREE.Euler();
  const lookQ = new THREE.Quaternion(), e = new THREE.Euler();
  const euler = (x, y, z) => fixQ.setFromEuler(fixE.set(x * flip, y, z * flip));

  // Clips that stay on the spot: her hips move around the middle of where the clip has them, so her feet hold still.
  // One that travels (walk, hop, landing) has its hips held in place instead: the window does the travelling.
  const middle = {};
  for (const [n, a] of Object.entries(actions)) {
    const tr = a.getClip().tracks.find((x) => x.name === `${hips?.name}.position`);
    if (!tr || a.getClip().steps || /^(walk|hop|land|drag|sleep|perch|idle)$/.test(n)) continue;
    const mid = [0, 2].map((c) => { const v = tr.values.filter((_, i) => i % 3 === c); return [(Math.min(...v) + Math.max(...v)) / 2, Math.max(...v) - Math.min(...v)]; });
    if (Math.max(mid[0][1], mid[1][1]) < hipsRest.y * 0.3) middle[n] = { x: mid[0][0], z: mid[1][0] };
  }

  // One clip plays at a time (standing and walking are mixed): what eases her from one into the next is `inertia`.
  const isPose = (n) => !!POSES[n];
  let walkK = 0; // how much of the walk is in it, 0 standing .. full steps
  function playing(dt, s) {
    const loco = current === 'idle' || current === 'walk' || isPose(current);
    walkK = 0;
    if (actions.walk && gait && !isPose(current)) {
      const v = Math.min(1.2, Math.abs(s.walkV || 0) / WALK_SPEED);
      walkK = v < 0.02 ? 0 : gait.stride * Math.sqrt(Math.min(1, v));
      actions.walk.timeScale = walkK ? (Math.abs(s.walkV) / (gait.speed(walkK))) : 0;
    }
    for (const [n, a] of Object.entries(actions)) {
      const w = loco ? (n === 'idle' ? 1 - walkK : n === 'walk' ? walkK : 0) : n === current ? 1 : 0;
      if (w > 0 || n === 'idle' || (n === 'walk' && loco)) { if (!a.isScheduled()) a.play(); a.setEffectiveWeight(w); }
      else if (a.isScheduled()) a.stop();
    }
  }
  let phase0 = 0; // where in the walk clip her left foot is furthest ahead (0..1)
  // How fast the planted foot travels under her in the walk clip (px/s at normal rate), at a given mix with standing.
  let gait = null;
  if (actions.walk && actions.idle && hips) {
    const clip = actions.walk.getClip(), N = 60, foot = ['leftFoot', 'rightFoot'].map(B), p = new THREE.Vector3();
    const measure = (k) => {
      actions.idle.reset().play(); actions.walk.reset().play();
      actions.idle.setEffectiveWeight(1 - k); actions.walk.setEffectiveWeight(k);
      const at = [];
      for (let i = 0; i <= N; i++) {
        actions.walk.time = (clip.duration * (i % N)) / N; mixer.update(0);
        hips.position.x = hipsRest.x; hips.position.z = hipsRest.z;
        vrm.scene.updateMatrixWorld(true);
        at.push(foot.map((f) => { body.worldToLocal(f.getWorldPosition(p)); return [p.y, p.z]; }));
      }
      if (k === 1) { // the swing of her legs as one wave: its peak is the left foot's landing
        let c = 0, s1 = 0;
        for (let i = 0; i < N; i++) { const d = at[i][0][1] - at[i][1][1], a = (i / N) * 2 * Math.PI; c += d * Math.cos(a); s1 += d * Math.sin(a); }
        phase0 = Math.atan2(s1, c) / (2 * Math.PI);
      }
      const speeds = [];
      for (let i = 1; i <= N; i++) {
        const f = at[i][0][0] < at[i][1][0] ? 0 : 1; // the lower foot carries her
        speeds.push((at[i - 1][f][1] - at[i][f][1]) / (clip.duration / N) / PX);
      }
      speeds.sort((x, y) => x - y);
      return speeds[N >> 1]; // median: the moments where the feet swap don't count
    };
    const full = measure(1), half = measure(0.5), sin = Math.sin(WALK_FACING * 1.1);
    // Between the two measured mixes, and down to standing still, in a straight line.
    const speed = (k) => Math.max(20, (k >= 0.5 ? half + (full - half) * (k - 0.5) * 2 : half * k * 2) * sin);
    let stride = 1;
    while (stride > 0.35 && speed(stride) * TEMPO > WALK_SPEED) stride -= 0.01;
    gait = { speed, stride };
    mixer.stopAllAction();
    console.log(`[vrm] walk: planted foot ${Math.round(full)} px/s, steps at ${Math.round(stride * 100)}%, tempo ${(WALK_SPEED / speed(stride)).toFixed(2)}`);
  }
  const hv = new THREE.Vector3();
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
  const lift = new Spring(), standK = new Spring(1), weight = new Spring(), feetK = new Spring(), sleepK = new Spring(), lead = new Spring();
  const watch = new Spring(1);
  let breath = 0;
  // What keeps hair out of her head. In some exports the head's ball sits beside the head (its offset points along x
  // instead of up), so a lock could swing in front of her neck and through her chin: put back, plus a ball for the jaw.
  {
    const headNode = h.getRawBoneNode('head'), groups = new Set((vrm.springBoneManager ? [...vrm.springBoneManager.joints] : []).flatMap((j) => j.colliderGroups || []));
    for (const g of groups) for (const c of [...g.colliders]) {
      const o = c.shape.offset;
      if (c.parent !== headNode || !o || Math.abs(o.x) < 0.05 || Math.abs(o.x) < Math.abs(o.y)) continue;
      const up = Math.abs(o.x); o.set(0, up, 0);
      const jaw = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeSphere({ offset: new THREE.Vector3(0, up * 0.28, up * 0.42 * flip), radius: up * 0.76 }));
      headNode.add(jaw); g.colliders.push(jaw);
      // Her body's own guards stop at the skin, and her shirt hangs well in front of it: three bars across, as far out as the cloth.
      for (const [bone, y] of [['upperChest', -0.035], ['chest', -0.03], ['spine', -0.01]]) {
        const n = h.getRawBoneNode(bone); if (!n) continue;
        const bar = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeCapsule({ offset: new THREE.Vector3(0.07, y, 0.044 * flip), tail: new THREE.Vector3(-0.07, y, 0.044 * flip), radius: y === -0.035 ? 0.088 : 0.078 }));
        n.add(bar); g.colliders.push(bar);
      }
    }
  }
  // Lying down her hair falls onto the bed: its springs are tuned for standing and would hold it out in the air.
  const flat = new Spring(), hair = [...(vrm.springBoneManager?.joints || [])].map((j) => ({ j, g: j.settings.gravityPower, stiff: j.settings.stiffness, dir: j.settings.gravityDir.clone() }));
  const DOWN_BED = new THREE.Vector3(0.75, -0.22, -0.62).normalize(); // back over the pillow and along her, not through the mattress
  let flatWas = 0;
  function hairDown(k) {
    if (Math.abs(k - flatWas) < 0.01) return;
    flatWas = k;
    for (const { j, g, stiff, dir } of hair) { j.settings.gravityDir.copy(dir).lerp(DOWN_BED, k).normalize(); j.settings.gravityPower = lerp(g, Math.max(g, stiff * 0.8 + 0.4), k); j.settings.stiffness = lerp(stiff, stiff * 0.25, k); }
  }
  // Where her ankles are when she stands straight, in her own space.
  vrm.scene.updateMatrixWorld(true);
  const LEGS = ['left', 'right'].map((side) => {
    const leg = { upper: B(`${side}UpperLeg`), lower: B(`${side}LowerLeg`), foot: B(`${side}Foot`), turned: flip < 0 ? turned : null };
    return { ...leg, rest: leg.foot ? body.worldToLocal(leg.foot.getWorldPosition(new THREE.Vector3())) : null };
  }).filter((l) => l.upper && l.lower && l.foot);
  const ankle = new THREE.Vector3(), ahead = new THREE.Vector3(), frame = new THREE.Quaternion();
  const heelQ = new THREE.Quaternion();
  function plantFeet(k) {
    if (k < 0.002) return;
    vrm.scene.updateMatrixWorld(true);
    body.getWorldQuaternion(frame);
    ahead.set(0, 0, 1).applyQuaternion(frame);
    frame.multiply(turned);
    for (const l of LEGS) {
      ankle.copy(l.rest); ankle.x *= 0.95; ankle.y -= body.position.y; ankle.z += 0.03;
      const tap = alive.tap(), up = l === LEGS[tap.i] ? tap.up : 0; // tapping: her heel comes up, her toes stay
      ankle.y += up * 0.032; ankle.z += up * 0.008;
      plantLeg(l, body.localToWorld(ankle), ahead, up ? heelQ.copy(frame).multiply(euler(up * 0.3, 0, 0)) : frame, k);
    }
  }
  const footQ = [new THREE.Quaternion(), new THREE.Quaternion()], footAt = [new THREE.Vector3(), new THREE.Vector3()], unswing = new THREE.Quaternion();
  // STYLE, by where she is in her step: th 0 = left foot lands in front, a quarter on = standing on it, half = the right lands.
  function stylizeWalk(k) {
    if (!STYLE || k < 0.01) return;
    const c = actions.walk.getClip().duration, th = (actions.walk.time / c - phase0) * 2 * Math.PI, st = STYLE;
    const over = Math.sin(th) * k, fore = Math.cos(th) * k; // over the left (+) or right (-) leg; left (+) or right (-) leg in front
    vrm.scene.updateMatrixWorld(true);
    // Where the clip puts her feet: they stay on the ground there, only closer to one line.
    LEGS.forEach((l, i) => {
      l.foot.getWorldQuaternion(footQ[i]);
      body.worldToLocal(l.foot.getWorldPosition(footAt[i]));
      footAt[i].x *= 1 - (1 - st.line) * k;
    });
    hips.position.x += (st.shift * over * flip) / sc;
    hips.position.y += (st.tall * k) / sc; // up on her legs, not sunk into her knees
    hips.quaternion.premultiply(euler(0, -st.turn * fore, st.tip * over));
    // Chest and shoulders turn back the other way, a bit at each joint.
    for (const [n, w] of [['spine', 0.45], ['chest', 0.35], ['upperChest', 0.2]]) B(n)?.quaternion.multiply(euler(0, st.turn * fore * st.counter * w * 1.5, -st.tip * over * st.counter * w));
    bones.neck?.quaternion.multiply(euler(-st.chin * k, -st.turn * fore * 0.25, 0));
    for (const [n, side] of [['left', 1], ['right', -1]]) {
      const up = B(`${n}UpperArm`), low = B(`${n}LowerArm`), hand = B(`${n}Hand`);
      // Closer to her sides, a smaller swing, the elbow giving a little as the arm comes forward, wrist turned out.
      if (up) { unswing.copy(up.quaternion).slerp(REST_ARM[n], (1 - st.armSwing) * k); up.quaternion.copy(unswing).premultiply(euler(0, 0, -st.armIn * side * k)); }
      low?.quaternion.multiply(euler(0, -side * (st.elbow + Math.max(0, -side * fore) * 0.06) * k, 0));
      hand?.quaternion.multiply(euler(0, 0, side * st.wrist * k));
    }
    vrm.scene.updateMatrixWorld(true);
    body.getWorldQuaternion(frame); ahead.set(0, 0, 1).applyQuaternion(frame);
    LEGS.forEach((l, i) => plantLeg(l, body.localToWorld(footAt[i]), ahead, footQ[i], 1));
  }
  // Standing, her feet stay where they are on average and her hips go where the recording takes them (elsewhere the
  // hips are held in place, which would make her feet slide about under her).
  let home = null;
  if (actions.idle && hips && LEGS.length === 2) {
    const clip = actions.idle.getClip(), N = 48, p = new THREE.Vector3();
    home = { hips: new THREE.Vector3(), feet: [new THREE.Vector3(), new THREE.Vector3()] };
    actions.idle.reset().play(); actions.idle.setEffectiveWeight(1);
    for (let i = 0; i < N; i++) {
      actions.idle.time = (clip.duration * i) / N; mixer.update(0);
      home.hips.addScaledVector(hips.position, 1 / N);
      hips.position.x = hipsRest.x; hips.position.z = hipsRest.z;
      vrm.scene.updateMatrixWorld(true);
      LEGS.forEach((l, f) => home.feet[f].addScaledVector(body.worldToLocal(l.foot.getWorldPosition(p)), 1 / N));
    }
    mixer.stopAllAction();
    home.feet.forEach((f, i) => { f.x *= STAND.feet; f.y = (home.feet[0].y + home.feet[1].y) / 2; if (i) home.feet[0].y = f.y; });
  }
  let sway = 0, swayK = 0; // the music's part of it (below)
  let weightTo = 0.6, weightAt = 0, life = Math.random() * 100;
  function standAlive(k, dt) {
    life += dt;
    if (life > weightAt) { // onto the other leg, sometimes only halfway
      weightTo = -Math.sign(weightTo || 1) * (0.45 + Math.random() * 0.55);
      weightAt = life + STAND.every[0] + Math.random() * (STAND.every[1] - STAND.every[0]);
    }
    const w = lerp(weight.to(weightTo, 0.42, dt), sway, swayK) * k; // + over her left leg
    if (k < 0.01 || !home) return;
    const st = STAND, slow = Math.sin(life * 0.63) * 0.6 + Math.sin(life * 0.37 + 1) * 0.4;
    vrm.scene.updateMatrixWorld(true);
    LEGS.forEach((l, i) => {
      l.foot.getWorldQuaternion(footQ[i]);
      body.worldToLocal(l.foot.getWorldPosition(footAt[i])).lerp(home.feet[i], k);
    });
    hips.position.x += (rawHips.x - home.hips.x) * k + (st.shift * w * flip) / sc;
    hips.position.z += (rawHips.z - home.hips.z) * k;
    hips.position.y -= (0.006 * k + 0.004 * Math.abs(w)) / sc;
    hips.quaternion.premultiply(euler(0, st.turn * w * 0.5, st.tip * w));
    for (const [n, p] of [['spine', 0.45], ['chest', 0.35], ['upperChest', 0.2]]) B(n)?.quaternion.multiply(euler(slow * 0.008 * k, -st.turn * w * p, -st.tip * w * st.counter * p));
    bones.neck?.quaternion.multiply(euler(0, 0, st.head * w * 0.4));
    bones.head?.quaternion.multiply(euler(slow * 0.012 * k, 0, st.head * w * 0.6 + slow * 0.012 * k));
    bones.lUA?.quaternion.premultiply(euler(Math.sin(life * 0.71) * st.arms * k, 0, 0.02 * w));
    bones.rUA?.quaternion.premultiply(euler(Math.sin(life * 0.59 + 2) * st.arms * k, 0, 0.02 * w));
    bones.lLA?.quaternion.multiply(euler(0, Math.sin(life * 0.47 + 1) * st.arms * k, 0));
    bones.rLA?.quaternion.multiply(euler(0, Math.sin(life * 0.53 + 4) * st.arms * k, 0));
    vrm.scene.updateMatrixWorld(true);
    body.getWorldQuaternion(frame); ahead.set(0, 0, 1).applyQuaternion(frame);
    LEGS.forEach((l, i) => plantLeg(l, body.localToWorld(footAt[i]), ahead, footQ[i], 1));
  }
  // Her upper arms in the middle of their swing.
  const REST_ARM = {};
  if (actions.walk) {
    const clip = actions.walk.getClip();
    actions.walk.reset().play(); actions.walk.setEffectiveWeight(1);
    for (const n of ['left', 'right']) REST_ARM[n] = new THREE.Quaternion(0, 0, 0, 0);
    for (let i = 0; i < 24; i++) {
      actions.walk.time = (clip.duration * i) / 24; mixer.update(0);
      for (const n of ['left', 'right']) { const q = B(`${n}UpperArm`)?.quaternion, r = REST_ARM[n]; if (!q) continue; const s = r.dot(q) < 0 ? -1 : 1; r.set(r.x + q.x * s, r.y + q.y * s, r.z + q.z * s, r.w + q.w * s); }
    }
    for (const n of ['left', 'right']) REST_ARM[n].normalize();
    mixer.stopAllAction();
  }
  // A key pose replaces the clip's body; fingers and small sways stay the idle clip's.
  function strike(name, s) {
    const P = POSES[name], [x, y, z] = P.hips;
    hips.position.set((x * flip) / sc - (sp.x * flip) / sc, hipY(y === 'seat' ? (s.seatLift || 0) + 0.105 : y), ((z - sp.z) * flip) / sc);
    hips.quaternion.copy(euler(...P.rot));
    for (const [n, b] of Object.entries(all)) {
      if (n === 'hips' || /Thumb|Index|Middle|Ring|Little/.test(n)) continue;
      const r = P.bones[n];
      if (r) b.quaternion.copy(euler(...r)); else if (!/UpperArm|LowerArm|Hand$/.test(n)) b.quaternion.identity();
    }
  }
  const ARMS = ['left', 'right'].map((side) => ({
    upper: B(`${side}UpperArm`), lower: B(`${side}LowerArm`), hand: B(`${side}Hand`), tip: B(`${side}MiddleProximal`) || B(`${side}Hand`), push: new THREE.Quaternion(),
  }));
  const alive = makeAlive({ B, euler, body, arms: ARMS, turned, vrmZero: flip < 0 });
  const hc = new THREE.Vector3(), pt = new THREE.Vector3(), sh = new THREE.Vector3(), aq = new THREE.Quaternion(),
    pq = new THREE.Quaternion(), free = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), lo = new THREE.Vector3();
  const HEAD_R = 0.14; // head radius + a hand's thickness, in world units (the character is 1.6 tall)
  // The top of her head: her skull is a ball around a point above the head bone, so this holds lying down as well.
  const SKULL = 0.1, crown = bones.head ? 1.6 - body.worldToLocal(bones.head.getWorldPosition(new THREE.Vector3())).y - SKULL : 0, hq = new THREE.Quaternion(), up = new THREE.Vector3();
  // Hands on a keyboard or round a phone (POSES[..].hands). She types in bursts, with little pauses to think.
  const handsK = new Spring(), PALMS = {}; let hands = null, tapT = 0, burst = 1;
  {
    const X = (a, b, c) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...a), new THREE.Vector3(...b), new THREE.Vector3(...c)));
    // Fingers pointing along `f`, the back of the hand toward `back` (T-pose: fingers out to the side, palm down).
    const palm = (side, f, back) => {
      const x = new THREE.Vector3(...f).normalize().multiplyScalar(side === 'left' ? 1 : -1), y = new THREE.Vector3(...back).addScaledVector(x, -new THREE.Vector3(...back).dot(x)).normalize();
      return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
    };
    // Typing: fingers forward and a little down. Holding: across the back of the phone, thumbs up (in the phone's own space).
    const down = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.22);
    PALMS.type = { left: down.clone().multiply(X([0, 0, 1], [0, 1, 0], [-1, 0, 0])), right: down.clone().multiply(X([0, 0, -1], [0, 1, 0], [1, 0, 0])) };
    PALMS.cup = { left: palm('left', [-0.42, 0.12, 0.9], [1, 0, 0.42]), right: palm('right', [0.42, 0.12, 0.9], [-1, 0, 0.42]) }; // round a mug, thumbs up
    PALMS.pick = { right: palm('right', [0.25, -0.75, 0.6], [-0.25, 0.6, 0.75]) }; PALMS.bite = { right: palm('right', [0.38, 0.8, -0.42], [-0.3, 0.45, 0.85]) };
    PALMS.fret = { left: palm('left', [-0.25, 0.9, -0.12], [0.1, 0.1, 1]) }; PALMS.strum = { right: palm('right', [0.8, -0.55, -0.05], [0, 0.1, 1]) };
    PALMS.hold = { left: palm('left', [-0.8, 0.4, 0.36], [0.35, 0, 1]), right: palm('right', [0.8, 0.4, 0.36], [-0.35, 0, 1]) };
  }
  // Fingers for each: how far they curl (near, middle, end joint), and the thumb: [toward the palm, toward the fingers].
  const GRIPS = { type: { curl: [0.22, 0.32, 0.2], thumb: [0.15, 0.1], end: 0.1 }, hold: { curl: [0.12, 0.42, 0.3], thumb: [0.42, 0.55], end: 0.3 },
    cup: { curl: [0.35, 0.6, 0.35], thumb: [0.3, 0.35], end: 0.3 }, pick: { curl: [0.45, 0.6, 0.3], thumb: [0.6, 0.6], end: 0.35 }, bite: { curl: [0.45, 0.6, 0.3], thumb: [0.6, 0.6], end: 0.35 },
    fret: { curl: [0.5, 0.95, 0.6], thumb: [0.2, 0.2], end: 0.2 }, strum: { curl: [0.4, 0.6, 0.4], thumb: [0.35, 0.5], end: 0.2 } };
  const FINGERS = [];
  for (const side of ['left', 'right']) {
    for (const [n, f] of ['Index', 'Middle', 'Ring', 'Little'].entries()) ['Proximal', 'Intermediate', 'Distal'].forEach((j, i) => { const b = B(side + f + j); if (b) FINGERS.push({ b, side, n, joint: i, clip: new THREE.Quaternion() }); });
    ['ThumbMetacarpal', 'ThumbProximal', 'ThumbDistal'].forEach((j, i) => { const b = B(side + j); if (b) FINGERS.push({ b, side, joint: i, thumb: true, clip: new THREE.Quaternion() }); });
  }
  let gripping = false; const thumbAxis = new THREE.Vector3(), gripQ = new THREE.Quaternion(), tiltQ = new THREE.Quaternion(), SIDEWAYS = new THREE.Vector3(1, 0, 0);
  /** The clip gets her fingers back before it moves them again. */
  function letGo() { if (gripping) for (const f of FINGERS) f.b.quaternion.copy(f.clip); gripping = false; }
  function grip(kinds, k) {
    gripping = true;
    for (const f of FINGERS) {
      const kind = kinds[f.side], G = GRIPS[kind];
      f.clip.copy(f.b.quaternion);
      const d = f.side === 'left' ? 1 : -1;
      // Typing, every finger goes its own way.
      const key = kind === 'type' && f.joint === 0 ? (Math.max(0, Math.sin(tapT * (9 + f.n * 1.7) + f.n * 2.3 + d)) - 0.25) * 0.42 * burst : 0;
      if (!f.thumb) gripQ.copy(euler(0, 0, -d * (G.curl[f.joint] + key)));
      else {
        // A swipe with the right thumb now and then; both rest over the screen.
        const swipe = kind === 'hold' && f.side === 'right' && f.joint === 0 ? Math.max(0, Math.sin(tapT * 4.2)) ** 2 * 0.5 * burst : 0;
        thumbAxis.set(0.7 * flip, 0, -0.7 * d * flip); // turns the thumb toward the palm
        gripQ.setFromAxisAngle(thumbAxis.normalize(), f.joint === 0 ? G.thumb[0] : G.end);
        if (f.joint === 0) gripQ.premultiply(euler(0, d * (G.thumb[1] + swipe), 0));
      }
      f.b.quaternion.slerp(gripQ, k);
    }
  }
  const handAt = new THREE.Vector3(), bendTo = new THREE.Vector3(), palmQ = new THREE.Quaternion(), bodyQ = new THREE.Quaternion();
  let holdT = 0, handsBusy = false; const mouthAt = new THREE.Vector3(), turnQ = new THREE.Quaternion(), pairQ = new THREE.Quaternion(), FORWARD = new THREE.Vector3(0, 0, 1);
  function useHands(s, dt) {
    const want = isPose(current) ? POSES[current].hands : null;
    if (want && want !== hands) { hands = want; holdT = 0; }
    const k = handsK.to(want ? 1 : 0, 0.13, dt);
    if (!hands || k < 0.002) { hands = null; s.held = null; handsBusy = false; return; }
    tapT += dt;
    burst = lerp(burst, Math.sin(tapT * 0.9) + Math.sin(tapT * 0.37 + 1) * 0.8 > -0.35 ? 1 : 0, Math.min(1, dt * 6));
    vrm.scene.updateMatrixWorld(true);
    body.getWorldQuaternion(bodyQ);
    // Where the thing is now: fixed, or on its way to her mouth. s.held tells the prop.
    if (want) holdT += dt;
    let H = hands;
    if (hands.path) {
      body.worldToLocal(bones.head.localToWorld(mouthAt.set(0, 0.018, 0.088 * flip)));
      H = hands.path(holdT, [mouthAt.x, mouthAt.y - (s.seatLift || 0), mouthAt.z]);
    }
    handsBusy = !!H.busy; s.held = H.at ? H : null;
    const palms = { left: hands.palm, right: hands.palm };
    ARMS.forEach((a, i) => {
      const side = i ? 'right' : 'left', [x, y, z] = H[side], P = typeof H.palm === 'object' ? H.palm[side] : H.palm || hands.palm, loose = H.free?.[side],
        [pa, pb, pk] = Array.isArray(P) ? P : [P, P, 0], at = !loose && H.at;
      palms[side] = pk > 0.5 ? pb : pa;
      const tap = Math.max(0, Math.sin(tapT * (i ? 15.3 : 13.1) + i * 2)) * hands.tap * burst;
      if (at) tiltQ.setFromAxisAngle(SIDEWAYS, H.tilt || 0).multiply(turnQ.setFromAxisAngle(FORWARD, H.turn || 0));
      handAt.set(x, y, z);
      if (at) { handAt.applyQuaternion(tiltQ); handAt.x += at[0]; handAt.y += at[1]; handAt.z += at[2]; } // she holds it: still
      else if (!loose) { handAt.x += Math.sin(tapT * (1.1 + i * 0.3) + i) * 0.006 * burst; handAt.y += tap; }
      handAt.y += s.seatLift || 0; body.localToWorld(handAt);
      bendTo.set(i ? -0.55 : 0.55, -1, -0.35).normalize().applyQuaternion(bodyQ);
      palmQ.copy(bodyQ); if (at) palmQ.multiply(tiltQ);
      palmQ.multiply(pk ? pairQ.copy(PALMS[pa][side]).slerp(PALMS[pb][side], pk) : PALMS[pa][side]); if (flip < 0) palmQ.multiply(turned);
      reach(a, handAt, bendTo, palmQ, Math.min(1, k));
    });
    grip(palms, Math.min(1, k));
  }
  const CALM = new Set(['idle', 'sleep', 'perch', 'sit', 'lie', 'laptop', 'phone', 'desk', 'read', 'coffee', 'snack', 'guitar']);
  // Music: her weight goes from leg to leg on the beat and she nods along (S.groove = beats per second).
  const grooveK = new Spring(); let beat = 0;
  return {
    // Calm poses look fine at a lower frame rate; anything else, or easing from one into another, needs the full one.
    moving: () => (!mixer ? false : !CALM.has(current) || walkK > 0 || handsBusy || alive.busy() || grooveK.x > 0.05 || inertia?.busy || feetK.busy(isPose(current) && POSES[current].feet ? 1 : 0) || handsK.busy(isPose(current) && POSES[current].hands ? 1 : 0)),
    hasClip: (m) => !!actions[m],
    /** Has the hand-made poses (sitting, lying in bed)? */
    hasPoses: !!(mixer && hips && actions.idle),
    clipDuration: (m) => (actions[m] ? actions[m].getClip().duration / (actions[m].timeScale || 1) : 0),
    clipsOf: (kind) => Object.keys(actions).filter((n) => n.replace(/\d+$/, '') === kind),
    headTop(out) {
      if (!bones.head) return null;
      const k = body.getWorldScale(up).y;
      up.set(0, 1, 0).applyQuaternion(bones.head.getWorldQuaternion(hq));
      const lying = 1 - Math.abs(up.y); // on her side it is the side of her head, with all her hair, that is on top
      bones.head.getWorldPosition(out).addScaledVector(up, SKULL * k);
      out.y += lerp(crown, Math.max(crown, 0.19), lying) * k;
      return out;
    },
    /** World position of a humanoid bone (the blanket is laid over her with these). */
    point: (name, out) => B(name)?.getWorldPosition(out) || null,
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
        if (want !== current && (actions[want] || isPose(want))) {
          const loco = (n) => n === 'idle' || n === 'walk';
          if (actions[want] && !loco(want)) actions[want].reset();
          if (want === 'talk') actions.talk.time = Math.random() * actions.talk.getClip().duration; // not the same gesture first every time
          // Standing <-> walking is a matter of speed (playing), not a change of pose.
          if (current && !(loco(want) && loco(current))) inertia?.change(POSES[want]?.half ?? HALF[want] ?? HALF_GESTURE);
          current = want;
        }
        playing(dt, s);
        list.forEach((b, i) => b.quaternion.copy(raw[i])); if (hips) hips.position.copy(rawHips);
        if (s.forceTime != null && actions[current]) actions[current].time = s.forceTime;
        letGo();
        mixer.update(s.forceTime != null ? 0 : dt);
        list.forEach((b, i) => raw[i].copy(b.quaternion)); if (hips) rawHips.copy(hips.position);

        if (hips) {
          // Keep her standing on the same spot: cancel the clip's sideways hip drift.
          const mid = middle[current];
          if (mid) { hips.position.x += hipsRest.x - mid.x; hips.position.z += hipsRest.z - mid.z; } else if (!actions[current]?.getClip().steps) { hips.position.x = hipsRest.x; hips.position.z = hipsRest.z; }
          // The window's arc does the jumping: keep the crouch and landing squash, drop the clip's own rise.
          // Same while dangling from the cursor: the hanging clip hoists her up, which would push her hands out the top.
          if (current === 'hop' || current === 'drag') hips.position.y = Math.min(hips.position.y, hipsRest.y);
          // On a ledge the clip's chair height goes: her hips rest on the edge itself (hip joint ~0.1 above it).
          if (current === 'perch') hips.position.y = hipY(0.1);
          if (isPose(current)) strike(current, s);
          alive.sit(isPose(current) && POSES[current].alive !== false && POSES[current].hips[1] === 'seat', dt, s, POSES[current]?.hands ? 1 : 0.3);
          if (walkK > 0) stylizeWalk(Math.min(1, walkK / (gait?.stride || 1)));
          if (s.groove) beat += dt * s.groove;
          swayK = grooveK.to(s.groove ? 1 : 0, 0.35, dt); sway = Math.sin(beat * Math.PI) * 1.15;
          standAlive(standK.to((current === 'idle' || current === 'walk') && !s.perched && (!s.activity || s.groove) ? 1 : 0, 0.2, dt) * (current === 'idle' || current === 'walk' ? 1 - Math.min(1, walkK / (gait?.stride || 1)) : 0), dt);
        }
        for (const [bone, r] of Object.entries(CLIP_FIX[current] || {})) B(bone)?.quaternion.premultiply(euler(...r));
        inertia?.apply(dt);

        // On a title bar: lifted so the bar is her floor.
        body.position.y = lift.to(s.perched && !isPose(current) ? LEDGE_PX * PX : 0, 0.1, dt);
        plantFeet(feetK.to(isPose(current) && POSES[current].feet ? 1 : 0, 0.09, dt));

        hairDown(flat.to(current === 'lie' ? 1 : 0, 0.2, dt));
        // Breathing: chest and shoulders, slower and deeper asleep. Not her whole body: her feet stay on the ground.
        const asleep = sleepK.to(s.mode === 'sleep' ? 1 : 0, 0.5, dt);
        breath += dt * lerp(2.1, 1.25, asleep);
        const br = Math.sin(breath) * lerp(0.014, 0.034, asleep);
        B('chest')?.quaternion.multiply(euler(-br, 0, 0));
        bones.neck?.quaternion.multiply(euler(br * 0.8, 0, 0));
        for (const [n, d] of [['leftShoulder', 1], ['rightShoulder', -1]]) B(n)?.quaternion.multiply(euler(0, 0, br * 0.7 * d));

        if (swayK > 0.01) {
          const nod = Math.pow(Math.abs(Math.cos(beat * Math.PI)), 3) * swayK;
          bones.neck?.quaternion.multiply(euler(nod * 0.09, 0, sway * 0.03 * swayK)); bones.head?.quaternion.multiply(euler(nod * 0.13, sway * 0.05 * swayK, sway * 0.06 * swayK));
          for (const [n, d] of [['leftShoulder', 1], ['rightShoulder', -1]]) B(n)?.quaternion.multiply(euler(0, 0, d * nod * 0.06));
        }
        // Turning round she looks where she is going first, and her body follows.
        const ld = lead.to(s.headLead || 0, 0.07, dt);
        if (Math.abs(ld) > 0.001) { bones.neck?.quaternion.multiply(euler(0, ld * 0.4, 0)); bones.head?.quaternion.multiply(euler(0, ld * 0.6, 0)); }
        // Turn the head toward the cursor on top of the clip.
        if (bones.head) {
          const g = (s.lookGain ?? 1) * (1 - asleep) * watch.to(isFidget(current) ? 0.35 : 1, 0.2, dt); // busy dancing: only glances at the cursor
          bones.neck?.quaternion.multiply(euler(s.lookPitch * 0.12 * g, s.lookYaw * 0.2 * g, 0));
          bones.head.quaternion.multiply(lookQ.setFromEuler(e.set(s.lookPitch * 0.3 * g, s.lookYaw * 0.45 * g, 0)));
        }
        if (s.peekK > 0.01 && s.peekDir) {
          const k = s.peekK * s.peekDir * PEEK_SIGN * (1 + Math.sin(t * 1.3) * 0.07); // a little curious sway
          for (const [bone, z] of PEEK_BEND) B(bone)?.quaternion.multiply(fixQ.setFromEuler(fixE.set(0, 0, z * k)));
        }
        alive.talk((current === 'talk' || current === 'idle' || EMOTION_CLIPS.has(current)) && walkK === 0 && !s.activity && !s.perched, dt, s);
        keepHandsOffFace(dt);
        useHands(s, dt);
        // Dozing on her feet: head drops forward and slowly nods.
        const sw = current === 'sleep' ? asleep : 0;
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
  // The push comes and goes gradually: a hand crossing in front of her face would otherwise be flicked aside.
  function keepHandsOffFace(dt) {
    if (!bones.head) return;
    vrm.scene.updateMatrixWorld(true);
    bones.head.getWorldQuaternion(pq);
    for (const a of ARMS) {
      if (!a.upper || !a.hand) continue;
      free.copy(a.upper.quaternion);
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
      aq.copy(free).invert().premultiply(a.upper.quaternion);
      a.push.slerp(aq, 1 - Math.exp(-dt / 0.09));
      a.upper.quaternion.copy(free).premultiply(a.push);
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
      alive.mouth(s.mouthOpen, dt, (n, v) => em.setValue(n, v));
    }
    // Spring bones (hair, skirt) are stepped at least 20 times a second, so a slow frame rate
    // doesn't make them overshoot.
    const n = Math.ceil(dt / 0.05);
    for (let i = 0; i < n; i++) vrm.update(dt / n);
  }
}
