// Retarget a Mixamo FBX animation onto a VRM humanoid (after pixiv's three-vrm "loadMixamoAnimation" example).
// Rotations are converted relative to each bone's rest pose, so clips downloaded for any Mixamo character work.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { cached } from './clip-cache.js';

const MAP = {
  mixamorigHips: 'hips', mixamorigSpine: 'spine', mixamorigSpine1: 'chest', mixamorigSpine2: 'upperChest',
  mixamorigNeck: 'neck', mixamorigHead: 'head',
  mixamorigLeftShoulder: 'leftShoulder', mixamorigLeftArm: 'leftUpperArm', mixamorigLeftForeArm: 'leftLowerArm', mixamorigLeftHand: 'leftHand',
  mixamorigRightShoulder: 'rightShoulder', mixamorigRightArm: 'rightUpperArm', mixamorigRightForeArm: 'rightLowerArm', mixamorigRightHand: 'rightHand',
  mixamorigLeftUpLeg: 'leftUpperLeg', mixamorigLeftLeg: 'leftLowerLeg', mixamorigLeftFoot: 'leftFoot', mixamorigLeftToeBase: 'leftToes',
  mixamorigRightUpLeg: 'rightUpperLeg', mixamorigRightLeg: 'rightLowerLeg', mixamorigRightFoot: 'rightFoot', mixamorigRightToeBase: 'rightToes',
  mixamorigLeftHandThumb1: 'leftThumbMetacarpal', mixamorigLeftHandThumb2: 'leftThumbProximal', mixamorigLeftHandThumb3: 'leftThumbDistal',
  mixamorigLeftHandIndex1: 'leftIndexProximal', mixamorigLeftHandIndex2: 'leftIndexIntermediate', mixamorigLeftHandIndex3: 'leftIndexDistal',
  mixamorigLeftHandMiddle1: 'leftMiddleProximal', mixamorigLeftHandMiddle2: 'leftMiddleIntermediate', mixamorigLeftHandMiddle3: 'leftMiddleDistal',
  mixamorigLeftHandRing1: 'leftRingProximal', mixamorigLeftHandRing2: 'leftRingIntermediate', mixamorigLeftHandRing3: 'leftRingDistal',
  mixamorigLeftHandPinky1: 'leftLittleProximal', mixamorigLeftHandPinky2: 'leftLittleIntermediate', mixamorigLeftHandPinky3: 'leftLittleDistal',
  mixamorigRightHandThumb1: 'rightThumbMetacarpal', mixamorigRightHandThumb2: 'rightThumbProximal', mixamorigRightHandThumb3: 'rightThumbDistal',
  mixamorigRightHandIndex1: 'rightIndexProximal', mixamorigRightHandIndex2: 'rightIndexIntermediate', mixamorigRightHandIndex3: 'rightIndexDistal',
  mixamorigRightHandMiddle1: 'rightMiddleProximal', mixamorigRightHandMiddle2: 'rightMiddleIntermediate', mixamorigRightHandMiddle3: 'rightMiddleDistal',
  mixamorigRightHandRing1: 'rightRingProximal', mixamorigRightHandRing2: 'rightRingIntermediate', mixamorigRightHandRing3: 'rightRingDistal',
  mixamorigRightHandPinky1: 'rightLittleProximal', mixamorigRightHandPinky2: 'rightLittleIntermediate', mixamorigRightHandPinky3: 'rightLittleDistal',
};

const loader = new FBXLoader();

export async function loadMixamoClip(url, vrm, name) {
  const v = new THREE.Vector3(), hips = vrm.humanoid.getNormalizedBoneNode('hips');
  // Scale hip translation from the Mixamo character's height to the VRM's.
  const vrmHipsY = hips.getWorldPosition(v).y - vrm.scene.getWorldPosition(new THREE.Vector3()).y;
  const vrm0 = vrm.meta?.metaVersion === '0';
  const bones = Object.values(MAP).map((b) => vrm.humanoid.getNormalizedBoneNode(b)?.name || '-').join();
  const bytes = await (await fetch(url)).arrayBuffer();
  const { duration, tracks } = await cached(bytes, `${vrmHipsY.toFixed(5)}|${vrm0}|${bones}`, () => retarget(loader.parse(bytes, ''), url, vrm, vrmHipsY, vrm0));
  return new THREE.AnimationClip(name, duration, tracks.map((t) => new (t.turn ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack)(t.name, t.times, t.values)));
}
function retarget(asset, url, vrm, vrmHipsY, vrm0) {
  const src = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com') || asset.animations[0];
  if (!src) throw new Error(`no animation in ${url}`);

  const restInv = new THREE.Quaternion(), parentRest = new THREE.Quaternion(), q = new THREE.Quaternion();
  const motionHipsY = asset.getObjectByName('mixamorigHips').position.y;
  const hipScale = Math.abs(vrmHipsY) / motionHipsY;

  const tracks = [];
  for (const track of src.tracks) {
    const [rigName, prop] = track.name.split('.');
    const node = vrm.humanoid.getNormalizedBoneNode(MAP[rigName]);
    const rigNode = asset.getObjectByName(rigName);
    if (!node || !rigNode) continue;
    rigNode.getWorldQuaternion(restInv).invert();
    rigNode.parent.getWorldQuaternion(parentRest);
    if (track instanceof THREE.QuaternionKeyframeTrack) {
      const vals = track.values.slice();
      for (let i = 0; i < vals.length; i += 4) {
        q.fromArray(vals, i).premultiply(parentRest).multiply(restInv).toArray(vals, i);
      }
      tracks.push({ turn: true, name: `${node.name}.${prop}`, times: track.times, values: vals.map((x, i) => (vrm0 && i % 2 === 0 ? -x : x)) });
    } else if (track instanceof THREE.VectorKeyframeTrack && MAP[rigName] === 'hips') {
      tracks.push({ turn: false, name: `${node.name}.${prop}`, times: track.times, values: track.values.map((x, i) => (vrm0 && i % 3 !== 1 ? -x : x) * hipScale) });
    }
  }
  return { duration: src.duration, tracks };
}
