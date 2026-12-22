// See scripts/motion-lab.js. Per clip: how fast the planted (lower) foot slides, her sideways extent, and the change of speed at start and end.
module.exports = async ({ run, step, log, sheet, shot }) => {
  await step(1.5);
  await run(`window.PT=(n)=>{const v=new M.stage.root.position.constructor();M.state.rig.point(n,v);return [v.x,v.y,v.z]};1`);
  const names = JSON.parse(await run(`JSON.stringify([...['dance','greet','cheer','bow','invite','beckon','callout'].flatMap(k=>M.state.rig.clipsOf(k)),'shy','sad','talk','happy','annoyed','thinking','stretch','lookaround','yawn'].filter(n=>M.state.rig.hasClip(n)))`));
  const px = 340 / 1.6;
  for (const n of names) {
    const d = await run(`M.state.rig.clipDuration('${n}')`);
    await run(`S.forceClip='${n}';1`);
    const a = await step(Math.min(d, 12) + 0.05, `({l:PT('leftFoot'),r:PT('rightFoot'),lh:PT('leftHand'),rh:PT('rightHand'),h:PT('head')})`);
    await run(`S.forceClip=null;1`); const b = await step(1.2, `({l:PT('leftFoot'),r:PT('rightFoot'),lh:PT('leftHand'),rh:PT('rightHand'),h:PT('head')})`);
    const all = [...a, ...b], sl = []; let jerk = 0, ext = 0, when = '';
    for (let i = 1; i < all.length; i++) {
      const p = all[i - 1], c = all[i], dt = Math.max(c.t - p.t, 0.008), k = c.l[1] < c.r[1] ? 'l' : 'r';
      sl.push(Math.hypot(c[k][0] - p[k][0], c[k][2] - p[k][2]) * px / dt);
      ext = Math.max(ext, Math.abs(c.lh[0]) * px, Math.abs(c.rh[0]) * px);
      if (i > 1) { const o = all[i - 2], d0 = Math.max(p.t - o.t, 0.008); for (const j of ['lh', 'rh', 'h']) { const q = Math.hypot(...[0, 1, 2].map((x) => (c[j][x] - p[j][x]) / dt - (p[j][x] - o[j][x]) / d0)); if (q > jerk) { jerk = q; when = j + '@' + (c.t - all[0].t).toFixed(2); } } }
    }
    sl.sort((x, y) => x - y);
    log(n.padEnd(11), d.toFixed(1) + 's', 'foot slide px/s: median', sl[sl.length >> 1].toFixed(0), 'p90', sl[Math.floor(sl.length * 0.9)].toFixed(0), '| hands reach', ext.toFixed(0), 'px | biggest speed step', jerk.toFixed(2), when);
  }
};
