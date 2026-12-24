/**
 * Loads the character: a VRM (with the shared Mixamo clips retargeted onto it), a generic GLB,
 * or the built-in placeholder when there is no model or it fails. Exports the resulting `rig`.
 * Modules that import this one wait for the model, so nothing reacts to input before she is there.
 */
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadMixamoClip } from '../mixamo-vrm.js';
import { loadJsonClip, relaxFingers } from '../clip-json.js';
import { cfg } from './config.js';
import { body, frameModel, perf } from './stage.js';
import { makeVrmRig, faceForward } from './rig-vrm.js';
import { readClothes, wear, outfitFor } from './outfits.js';
import { joinPieces, shrinkTextures } from './lighter.js';
import { makeGlbRig } from './rig-glb.js';
import { makePlaceholderRig } from './rig-placeholder.js';

// <name>.female and <name>.male belong to one of them; anything else is for both.
function ownClips(all = {}) {
  const who = cfg.characterKey === 'male' ? 'male' : 'female', out = {};
  for (const [name, url] of Object.entries(all)) if (!/\.(fe)?male$/.test(name)) out[name] = url;
  for (const [name, url] of Object.entries(all)) if (name.endsWith(`.${who}`)) out[name.slice(0, -who.length - 1)] = url;
  return out;
}
async function loadModel(url) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await loader.loadAsync(url);
  if (gltf.userData.vrm) {
    const vrm = gltf.userData.vrm;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons?.(gltf.scene);
    try { joinPieces(vrm); await shrinkTextures(gltf.scene, perf().dpr > 1.5 ? 2048 : 1024); } catch (e) { console.error('[lighter]', e); }
    // three.js decides what is in view by where a part was when she stood still: sitting, lying or peeking, her hair could be left out.
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) o.frustumCulled = false; });
    VRMUtils.rotateVRM0(vrm);
    // Retarget clips while the model is still at its original scale (hip motion is scaled to it).
    vrm.scene.updateMatrixWorld(true);
    try { // her clothes are never a reason not to appear
      const own = cfg.outfit?.[cfg.characterKey === 'male' ? 'male' : 'female'] || 'everyday', name = own === 'auto' ? outfitFor() : own;
      if (readClothes(vrm) && name !== 'everyday') wear(name);
    } catch (e) { console.error('[outfit]', e); }
    const clips = (await Promise.all(Object.entries(ownClips(cfg.animations)).map(([name, u]) =>
      (/\.json$/i.test(u) ? loadJsonClip : loadMixamoClip)(u, vrm, name).catch((err) => { console.error('clip failed', name, err); return null; })))).filter(Boolean);
    relaxFingers(clips, vrm);
    for (const c of clips) if (!c.steps) faceForward(c, vrm.humanoid.getNormalizedBoneNode('hips'));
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
