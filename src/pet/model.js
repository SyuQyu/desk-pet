/**
 * Loads the character: a VRM (with the shared Mixamo clips retargeted onto it), a generic GLB,
 * or the built-in placeholder when there is no model or it fails. Exports the resulting `rig`.
 * Modules that import this one wait for the model, so nothing reacts to input before she is there.
 */
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadMixamoClip } from '../mixamo-vrm.js';
import { cfg } from './config.js';
import { body, frameModel } from './stage.js';
import { makeVrmRig, faceForward } from './rig-vrm.js';
import { makeGlbRig } from './rig-glb.js';
import { makePlaceholderRig } from './rig-placeholder.js';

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

async function load() {
  try {
    return cfg.modelUrl ? await loadModel(cfg.modelUrl) : makePlaceholderRig();
  } catch (err) {
    console.error('Model failed to load, using placeholder:', err);
    return makePlaceholderRig();
  }
}

/** The active character's rig (interface: see rig-vrm.js). */
export const rig = await load();
