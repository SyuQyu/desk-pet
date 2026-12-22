// Clips made by tools/bvh_to_clip.py from motion recordings: rotations for the normalized VRM bones, so they fit any
// character as they are. { fps, frames, loop, hips, bones: { name: base64 int16 quaternions } }
import * as THREE from 'three';

function unpack(b64) {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return Float32Array.from(new Int16Array(bytes.buffer), (x) => x / 16384);
}
// The recordings have 30 frames a second. Played as they are, a quick wave changes speed with a small jerk at each one:
// a curve through them (Catmull-Rom) gives twice as many. n: numbers per frame.
function between(v, n) {
  const N = v.length / n, out = new Float32Array((N * 2 - 1) * n), at = (i, c) => v[Math.max(0, Math.min(N - 1, i)) * n + c];
  for (let i = 0; i < N; i++) for (let c = 0; c < n; c++) {
    out[i * 2 * n + c] = v[i * n + c];
    if (i < N - 1) out[(i * 2 + 1) * n + c] = (9 * (at(i, c) + at(i + 1, c)) - at(i - 1, c) - at(i + 2, c)) / 16;
  }
  if (n === 4) for (let i = 0; i < out.length; i += 4) { const l = Math.hypot(out[i], out[i + 1], out[i + 2], out[i + 3]); for (let c = 0; c < 4; c++) out[i + c] /= l; }
  return out;
}
export async function loadJsonClip(url, vrm, name) {
  const c = await (await fetch(url)).json();
  const times = Float32Array.from({ length: c.frames * 2 - 1 }, (_, i) => i / c.fps / 2), sign = vrm.meta?.metaVersion === '0' ? -1 : 1;
  const tracks = [];
  for (const [bone, data] of Object.entries(c.bones)) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (node) tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, between(unpack(data), 4).map((x, i) => (i % 2 === 0 ? x * sign : x))));
  }
  const hips = vrm.humanoid.getNormalizedBoneNode('hips'), rest = hips.position; // the recording's hips are in hip heights
  tracks.push(new THREE.VectorKeyframeTrack(`${hips.name}.position`, times,
    between(unpack(c.hips), 3).map((x, i) => (i % 3 === 1 ? x * rest.y : rest.getComponent(i % 3) + x * rest.y * sign))));
  const clip = new THREE.AnimationClip(name, (c.frames - 1) / c.fps, tracks);
  clip.steps = true; // her hips may move about over her feet in this one
  clip.loop = !!c.loop;
  return clip;
}
/** Recordings without fingers: they rest as they do in `idle`, instead of standing out straight. */
export function relaxFingers(clips, vrm) {
  const idle = clips.find((c) => c.name === 'idle');
  if (!idle) return;
  const fingers = new Set(Object.keys(vrm.humanoid.normalizedHumanBones).filter((n) => /Thumb|Index|Middle|Ring|Little/.test(n)).map((n) => `${vrm.humanoid.getNormalizedBoneNode(n)?.name}.quaternion`));
  const still = idle.tracks.filter((t) => fingers.has(t.name)).map((t) => new THREE.QuaternionKeyframeTrack(t.name, [0], t.values.slice(0, 4)));
  for (const c of clips) if (c.steps) c.tracks.push(...still.filter((t) => !c.tracks.some((x) => x.name === t.name)).map((t) => t.clone()));
}
