/**
 * Renderer config: the active character's settings from main.js ('get-config'), fetched once at startup.
 * Every other renderer module imports `cfg` from here.
 */
export const cfg = await window.pet.getConfig();

/** document.getElementById shorthand. */
export const $ = (id) => document.getElementById(id);
