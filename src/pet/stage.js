/**
 * The three.js stage: renderer, scene, camera, lights, the character's root/body groups,
 * performance profiles and what main.js says about the window's visibility.
 */
import * as THREE from 'three';
import { cfg } from './config.js';

// Performance profiles (Settings > Performance). fps: frames a second while she moves / stands still / sleeps.
// dpr caps the pixel ratio (a 4K screen at 2x draws 4x the pixels for little gain on a 320 px window).
const PERF = {
  smooth: { move: 60, idle: 60, sleep: 30, dpr: 2, aa: true },
  balanced: { move: 60, idle: 30, sleep: 20, dpr: 1.25, aa: true },
  battery: { move: 30, idle: 15, sleep: 8, dpr: 1, aa: false },
  guest: { move: 60, idle: 24, sleep: 8, dpr: 1, aa: true }, // the other character's window, on top of the pet's own
};
const perfSetting = PERF[cfg.performance] ? cfg.performance : 'balanced';
/** The window can't be seen / a fullscreen app is in front / running on battery (sent by main.js). */
export const view = { visible: true, covered: false, battery: false };
/** The active profile. Balanced turns into Battery saver while the laptop runs on battery. */
export const perf = () => PERF[perfSetting === 'balanced' && view.battery ? 'battery' : perfSetting];

// No preserveDrawingBuffer: keeping the picture costs a copy of it every frame. Whoever reads it (the click-through
// test, the glitch) does so right after drawing, in the same task.
export const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: PERF[perfSetting].aa });
renderer.setPixelRatio(Math.min(devicePixelRatio, perf().dpr));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(28, innerWidth / innerHeight, 0.05, 50);
scene.add(new THREE.HemisphereLight(0xfff4ea, 0x6a5a70, 1.6));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.8);
keyLight.position.set(1.2, 2.5, 2.5);
scene.add(keyLight);

export const root = new THREE.Group();   // position/hop/facing
export const body = new THREE.Group();   // sway/lean
root.add(body);
scene.add(root);
export const lookTarget = new THREE.Object3D();
scene.add(lookTarget);

/** Window pixels → world units (the character is framed 340 px tall at 1.6 units). */
export const PX = 1.6 / 340;
/** On a title bar she sits this many px above her usual feet line, so dangling legs stay inside the window. */
export const LEDGE_PX = 80;

/** Scales `obj` to `targetHeight`, stands it on the origin and points the camera at it. */
export function frameModel(obj, targetHeight = 1.6, anchor = null) {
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
  if (cfg.selftestZoom) { // PET_SELFTEST_ZOOM=height,times,turn: a close-up at that height (world units), seen from `turn` radians to the side and `up` above
    const [y, k, turn = 0, up = 0.05] = cfg.selftestZoom.split(',').map(Number), a = dist / k;
    camera.position.set(Math.sin(turn) * a, y + a * up, Math.cos(turn) * a); camera.lookAt(0, y, 0);
  }
}

/** Keeps the camera and canvas matched to the window size. */
export function watchResize() {
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}
