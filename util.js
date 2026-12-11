// Small helpers shared by the main-process modules.

/** A random element of `list`. */
const pick = (list) => list[Math.floor(Math.random() * list.length)];
/** Resolves after `ms` milliseconds. */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Local calendar date as YYYY-MM-DD. */
const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

module.exports = { pick, sleep, dateKey };
