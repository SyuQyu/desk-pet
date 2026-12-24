/**
 * Hand-made key poses for what the clips don't cover: sitting down on something and getting up again, lying in
 * bed, propping herself up. S.pose names one; the rig eases from pose to pose (motion.js), so an activity only
 * has to name the next one at the right moment.
 *
 * Units: her own space in world units (she is 1.6 tall, +z is where she faces, +x her left), before root's scale.
 *   hips   where her hips are ('seat' = this far above S.seatLift); rot: which way they are turned (radians, XYZ)
 *   bones  rotation of each bone in the normalized T-pose skeleton: legs flex forward with -x, knees bend with +x,
 *          the left arm goes down with -z and the right one with +z
 *   feet   true: her feet stay planted on the floor (leg IK); footZ: how far in front of her
 *   hands  where her wrists go (arm IK): left / right [x, y above the seat, z], palm: 'type' (down, fingers forward) or
 *          'hold' (fingers round the back of a phone, thumbs over its screen; left / right are then measured from the
 *          phone: at [x, y above the seat, z], leaning back by tilt); tap: typing (how far her hands move);
 *          path(t, mouth): the same worked out for every moment, for a thing that moves (HOLD below)
 *   half   how slowly she eases into it (s)
 */
/** How far behind her standing spot she sits. */
export const SEAT_Z = -0.34;
/** The middle of the bed is this far behind her standing spot. */
export const BED_Z = -0.56;

/** Where she holds her phone (y above the seat) and how far it leans back (radians). */
export const PHONE = { at: [0, 0.36, -0.02], tilt: 0.8 };

const ease = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
/**
 * Things she holds while they move: t is seconds since she began, mouth where her mouth is [x, y above the seat, z].
 * Gives { at, tilt, left, right } like `hands`; palm may be one per hand, or [from, to, how far]. A hand that is
 * `free` is measured from the seat instead of from the thing. busy: moving now, so draw it at the full frame rate.
 */
export const HOLD = {
  // Her phone: closer for a moment when something is good, and never quite still.
  phone(t) {
    const p = (t + 5) % 7.5, k = ease(1, 1.7, p) * (1 - ease(3.4, 4.3, p));
    return { at: [PHONE.at[0] + Math.sin(t * 0.8) * 0.01, PHONE.at[1] + k * 0.035 + Math.sin(t * 0.61 + 1) * 0.008, PHONE.at[2] - k * 0.02], tilt: PHONE.tilt - k * 0.12 + Math.sin(t * 0.7) * 0.03, turn: Math.sin(t * 0.53) * 0.03,
      left: [0.093, -0.062, 0.002], right: [-0.093, -0.062, 0.002] };
  },
  read(t) {
    return { at: [Math.sin(t * 0.5) * 0.008, 0.33 + Math.sin(t * 0.43 + 1) * 0.012, -0.01], tilt: 0.85 + Math.sin(t * 0.37) * 0.05, turn: Math.sin(t * 0.41) * 0.03, left: [0.142, -0.055, -0.004], right: [-0.142, -0.055, -0.004] };
  },
  // A sip every quarter of a minute: up to her lips, a moment there, and down again.
  coffee(t, mouth) {
    const p = (t + 9) % 15, k = ease(10, 11.3, p) * (1 - ease(12.9, 14.2, p)), sip = ease(11.1, 11.6, p) * (1 - ease(12.5, 13, p));
    return { at: mix([0, 0.25, -0.05], [mouth[0], mouth[1] - 0.045 - sip * 0.004, mouth[2] + 0.062], k), tilt: -0.12 * k - sip * 0.5, busy: p > 9.9 && p < 14.3,
      left: [0.066, -0.035, -0.082], right: [-0.066, -0.035, -0.082], palm: 'cup', sip };
  },
  // Out of the bucket and into her mouth.
  snack(t, mouth) {
    const p = (t + 2) % 7, k = ease(2, 3, p) * (1 - ease(4, 5, p)), dip = 1 - ease(1.5, 2, p) + ease(5, 5.6, p), dig = Math.sin(t * 9) * 0.008 * dip;
    return { at: [0.03, 0.235, -0.075], tilt: -0.08, busy: true, left: [0.118, -0.03, -0.075], right: mix([-0.02 + dig, 0.43 - dip * 0.035, -0.155], [mouth[0] - 0.05, mouth[1] - 0.1, mouth[2] + 0.075], k),
      free: { right: true }, palm: { left: 'cup', right: ['pick', 'bite', k] }, bite: p > 1.9 && p < 3.4 };
  },
  // Left hand on the neck, changing chords; the right one strums.
  guitar(t) {
    const chord = [0, 0.045, 0.02, 0.07][Math.floor(t / 1.9) % 4], was = [0, 0.045, 0.02, 0.07][(Math.floor(t / 1.9) + 3) % 4], c = was + (chord - was) * ease(0, 0.3, t % 1.9);
    const beat = (t * 2.1) % 1, y = Math.cos(beat * Math.PI * 2) * 0.034 * (Math.floor(t * 2.1) % 4 === 3 ? 0.35 : 1);
    return { at: [-0.05, 0.31, -0.075], tilt: -0.1, turn: 0.32, busy: true, left: [0.3 - c, -0.085, 0.05], right: [-0.105, 0.055 + y, 0.088], palm: { left: 'fret', right: 'strum' } };
  },
};

const armsOnLap = {
  leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0],
  leftUpperArm: [-0.42, 0.1, -1.24], rightUpperArm: [-0.42, -0.1, 1.24],
  leftLowerArm: [0, -0.95, -0.55], rightLowerArm: [0, 0.95, 0.55],
  leftHand: [0.1, 0, 0.1], rightHand: [0.1, 0, -0.1],
};
export const POSES = {
  // On her way down to a seat or up from it: leaning forward over her feet, hips back.
  crouch: { hips: [0, 0.62, -0.22], rot: [0.42, 0, 0], feet: true, half: 0.15,
    bones: { spine: [0.3, 0, 0], chest: [0.12, 0, 0], neck: [-0.18, 0, 0], head: [-0.26, 0, 0],
      leftUpperArm: [-0.55, 0.1, -1.15], rightUpperArm: [-0.55, -0.1, 1.15], leftLowerArm: [0, -0.7, 0], rightLowerArm: [0, 0.7, 0] } },
  sit: { hips: [0, 'seat', SEAT_Z], rot: [-0.08, 0, 0], feet: true, half: 0.17,
    bones: { spine: [0.1, 0, 0], chest: [0.05, 0, 0], neck: [-0.02, 0, 0], head: [-0.04, 0, 0], ...armsOnLap } },
  // With her laptop on her lap, on her phone, at her desk.
  laptop: { hips: [0, 'seat', SEAT_Z], rot: [-0.06, 0, 0], feet: true, half: 0.2, hands: { left: [0.075, 0.235, 0.0], right: [-0.075, 0.235, 0.0], palm: 'type', tap: 0.012 },
    bones: { spine: [0.14, 0, 0], chest: [0.1, 0, 0], neck: [0.12, 0, 0], head: [0.16, 0, 0], ...armsOnLap } },
  phone: { hips: [0, 'seat', SEAT_Z], rot: [-0.1, 0, 0], feet: true, half: 0.2, hands: { path: HOLD.phone, palm: 'hold', tap: 0 },
    bones: { spine: [0.14, 0, 0], chest: [0.1, 0, 0], neck: [0.16, 0, 0], head: [0.2, 0, 0], ...armsOnLap } },
  read: { hips: [0, 'seat', SEAT_Z], rot: [-0.1, 0, 0], feet: true, half: 0.2, hands: { path: HOLD.read, palm: 'hold', tap: 0 },
    bones: { spine: [0.12, 0, 0], chest: [0.1, 0, 0], neck: [0.16, 0, 0], head: [0.2, 0, 0], ...armsOnLap } },
  coffee: { hips: [0, 'seat', SEAT_Z], rot: [-0.06, 0, 0], feet: true, half: 0.2, hands: { path: HOLD.coffee, palm: 'cup', tap: 0 },
    bones: { spine: [0.1, 0, 0], chest: [0.06, 0, 0], neck: [0.02, 0, 0], head: [0.02, 0, 0], ...armsOnLap } },
  snack: { hips: [0, 'seat', SEAT_Z], rot: [-0.04, 0, 0], feet: true, half: 0.2, hands: { path: HOLD.snack, palm: 'cup', tap: 0 },
    bones: { spine: [0.08, 0, 0], chest: [0.05, 0, 0], neck: [0.02, 0, 0], head: [0.02, 0, 0], ...armsOnLap } },
  guitar: { hips: [0, 'seat', SEAT_Z], rot: [-0.04, 0, 0], feet: true, half: 0.2, hands: { path: HOLD.guitar, palm: 'strum', tap: 0 },
    bones: { spine: [0.1, 0, 0.02], chest: [0.06, 0, 0.02], neck: [0.06, 0.1, 0], head: [0.06, 0.12, -0.05], ...armsOnLap } },
  desk: { hips: [0, 'seat', SEAT_Z], rot: [-0.02, 0, 0], feet: true, half: 0.2, hands: { left: [0.1, 0.295, 0.04], right: [-0.15, 0.295, 0.04], palm: 'type', tap: 0.012 },
    bones: { spine: [0.1, 0, 0], chest: [0.08, 0, 0], neck: [0.02, 0, 0], head: [-0.02, 0, 0], ...armsOnLap } },
  // Just woken up: slumped on the edge of the bed, rubbing an eye.
  drowsy: { alive: false, hips: [0, 'seat', SEAT_Z], rot: [-0.02, 0, 0], feet: true, half: 0.24,
    bones: { ...armsOnLap, spine: [0.22, 0, 0.03], chest: [0.14, 0, 0.03], neck: [0.12, 0, 0.05], head: [0.16, 0.05, 0.1],
      rightUpperArm: [-1.0, -0.25, 1.1], rightLowerArm: [0, 2.15, 0.5], rightHand: [0, 0, 0] } },
  // Between sitting and lying: legs still over the edge, leaning over onto her right arm.
  prop: { alive: false, hips: [0.05, 'seat', SEAT_Z - 0.05], rot: [-0.02, -0.15, 0.5], feet: true, half: 0.2,
    bones: { spine: [0.12, 0, 0.16], chest: [0.08, 0, 0.1], neck: [0, 0, -0.18], head: [0.02, 0, -0.22],
      leftUpperLeg: [-1.45, 0, -0.25], rightUpperLeg: [-1.3, 0, -0.5], leftLowerLeg: [1.35, 0, 0], rightLowerLeg: [1.15, 0, 0],
      leftUpperArm: [-0.55, 0.1, -1.3], leftLowerArm: [0, -0.9, -0.5],
      rightUpperArm: [-0.1, 0.1, 0.3], rightLowerArm: [0, 0.2, 0], rightHand: [0, 0, -0.75] } },
  // Asleep on her right side, facing us, curled up a little, hands by her cheek.
  lie: { hips: [0.02, 0.375, BED_Z - 0.05], rot: [-0.12, 0, 1.52], half: 0.26,
    bones: { spine: [0.14, 0, 0.02], chest: [0.12, 0, 0], neck: [0.06, 0, -0.1], head: [0.06, 0.08, -0.06],
      leftUpperLeg: [-1.0, 0, -0.2], rightUpperLeg: [-0.75, 0, -0.04], leftLowerLeg: [1.58, 0, 0], rightLowerLeg: [1.4, 0, 0],
      leftFoot: [0.35, 0, 0], rightFoot: [0.35, 0, 0],
      leftUpperArm: [-0.8, 0.1, -1.15], leftLowerArm: [0, -1.35, -0.6],
      rightUpperArm: [0, 1.3, 0.5], rightLowerArm: [0, 1.6, 0.3], leftHand: [0, 0, 0], rightHand: [0, 0, 0] } },
};
