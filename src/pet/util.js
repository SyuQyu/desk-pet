/**
 * Small shared helpers for the renderer modules.
 */
import * as THREE from 'three';

export const lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
/** Seconds since the page loaded (the behavior engine's clock). */
export const now = () => performance.now() / 1000;
/** A random element of `list`. */
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
/** Resolves after `ms` milliseconds. */
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
