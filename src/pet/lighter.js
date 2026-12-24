/**
 * Makes a loaded character cheaper to draw without changing how it looks: pieces that move together and share
 * their material become one (Ren's hair came as 118 pieces, each drawn twice a frame), and pictures far bigger
 * than she ever is on screen are made smaller.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const materials = (o) => [].concat(o.material);

/** Joins the skinned pieces that share skeleton, parent, placement and materials. Returns how many went away. */
export function joinPieces(vrm) {
  const { scene } = vrm;
  const sets = new Map();
  scene.traverse((o) => {
    const g = o.geometry;
    if (!o.isSkinnedMesh || !g.index || Object.keys(g.morphAttributes).length || o.children.length) return;
    const whole = !g.groups.length || g.groups.every((r) => r.start === 0 && r.count >= g.index.count);
    if (!whole) return;
    const key = [o.parent.uuid, o.skeleton.uuid, o.bindMode, o.bindMatrix.elements, o.matrix.elements, o.visible, o.layers.mask, o.renderOrder,
      // The loader gives every piece its own copy of the outline, made from the same surface.
      materials(o).map((m) => (m.isOutline ? 'outline' : m.uuid)), g.groups.map((r) => r.materialIndex), Object.keys(g.attributes).sort()].join('|');
    if (!sets.has(key)) sets.set(key, []);
    sets.get(key).push(o);
  });
  let gone = 0;
  for (const all of sets.values()) {
    if (all.length < 2) continue;
    const merged = mergeGeometries(all.map((o) => o.geometry));
    if (!merged) continue; // they don't fit together: left as they are
    const [first, ...rest] = all, was = first.geometry;
    merged.clearGroups();
    for (const r of was.groups) merged.addGroup(0, Infinity, r.materialIndex);
    first.geometry = merged; was.dispose();
    for (const o of rest) { o.removeFromParent(); o.geometry.dispose(); }
    gone += rest.length;
  }
  const used = new Set();
  scene.traverse((o) => { if (o.isMesh) for (const m of materials(o)) used.add(m); });
  if (gone && vrm.materials) vrm.materials = vrm.materials.filter((m) => used.has(m)); // the rest needs no update every frame
  return gone;
}

/** Makes the model's pictures at most `max` px wide and high. */
export async function shrinkTextures(scene, max) {
  const sources = new Map();
  scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of materials(o)) {
      const all = [...Object.values(m), ...Object.values(m.uniforms || {}).map((u) => u?.value)];
      for (const t of all) {
        if (!t?.isTexture || !(t.image instanceof ImageBitmap) || Math.max(t.image.width, t.image.height) <= max) continue;
        if (!sources.has(t.source)) sources.set(t.source, new Set());
        sources.get(t.source).add(t);
      }
    }
  });
  await Promise.all([...sources].map(async ([source, textures]) => {
    const img = source.data, k = max / Math.max(img.width, img.height);
    source.data = await createImageBitmap(img, { resizeWidth: Math.round(img.width * k), resizeHeight: Math.round(img.height * k), resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    img.close();
    for (const t of textures) t.needsUpdate = true;
  }));
  return sources.size;
}
