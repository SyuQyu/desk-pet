/**
 * How likely she is to do each thing on her own, given what the user is doing (main/around.js) and the hour.
 * Plain numbers in, plain numbers out, so it can be tested.
 */
const CALM_ONES = new Set(['stand', 'read', 'coffee', 'laptop', 'phone', 'fidget']);
/** (company: the other character is over.) The weight of a choice with what's going on: [weight, cooldown], or null to leave it out. */
export function fits(name, wt, cd, a = {}, h = new Date().getHours(), company = false) {
  if (company) { // the other one is over: stay together, do things together
    if (['climb', 'peek', 'bed'].includes(name)) return null;
    if (name === 'walk') return [wt * 0.3, 30];
  }
  if (a.work === 'meet') return CALM_ONES.has(name) ? [wt, cd] : null;
  if (name === 'music') return a.music ? [60, cd] : null;
  if (a.work === 'code' || a.work === 'design') { if (name === 'laptop') return [34, 240]; if (name === 'coffee' || name === 'read') return [wt * 1.6, cd]; }
  if (a.work === 'game' && (name === 'pc' || name === 'snack')) return [wt * 3, 240];
  if (h >= 23 || h < 4) { if (name === 'bed') return [22, 200]; if (['dance', 'pc', 'guitar', 'gesture'].includes(name)) return [wt * 0.4, cd]; }
  return [wt, cd];
}
