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
 *          phone: at [x, y above the seat, z], leaning back by tilt); tap: typing (how far her hands move)
 *   half   how slowly she eases into it (s)
 */
/** How far behind her standing spot she sits. */
export const SEAT_Z = -0.34;
/** The middle of the bed is this far behind her standing spot. */
export const BED_Z = -0.56;

/** Where she holds her phone (y above the seat) and how far it leans back (radians). */
export const PHONE = { at: [0, 0.36, -0.02], tilt: 0.8 };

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
  laptop: { hips: [0, 'seat', SEAT_Z], rot: [-0.06, 0, 0], feet: true, half: 0.2, hands: { left: [0.075, 0.235, 0.0], right: [-0.075, 0.235, 0.0], palm: 'type', tap: 0.007 },
    bones: { spine: [0.14, 0, 0], chest: [0.1, 0, 0], neck: [0.12, 0, 0], head: [0.16, 0, 0], ...armsOnLap } },
  phone: { hips: [0, 'seat', SEAT_Z], rot: [-0.1, 0, 0], feet: true, half: 0.2, hands: { ...PHONE, left: [0.093, -0.062, 0.002], right: [-0.093, -0.062, 0.002], palm: 'hold', tap: 0 },
    bones: { spine: [0.14, 0, 0], chest: [0.1, 0, 0], neck: [0.16, 0, 0], head: [0.2, 0, 0], ...armsOnLap } },
  desk: { hips: [0, 'seat', SEAT_Z], rot: [-0.02, 0, 0], feet: true, half: 0.2, hands: { left: [0.1, 0.295, 0.04], right: [-0.15, 0.295, 0.04], palm: 'type', tap: 0.008 },
    bones: { spine: [0.1, 0, 0], chest: [0.08, 0, 0], neck: [0.02, 0, 0], head: [-0.02, 0, 0], ...armsOnLap } },
  // Just woken up: slumped on the edge of the bed, rubbing an eye.
  drowsy: { hips: [0, 'seat', SEAT_Z], rot: [-0.02, 0, 0], feet: true, half: 0.24,
    bones: { ...armsOnLap, spine: [0.22, 0, 0.03], chest: [0.14, 0, 0.03], neck: [0.12, 0, 0.05], head: [0.16, 0.05, 0.1],
      rightUpperArm: [-1.0, -0.25, 1.1], rightLowerArm: [0, 2.15, 0.5], rightHand: [0, 0, 0] } },
  // Between sitting and lying: legs still over the edge, leaning over onto her right arm.
  prop: { hips: [0.05, 'seat', SEAT_Z - 0.05], rot: [-0.02, -0.15, 0.5], feet: true, half: 0.2,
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
