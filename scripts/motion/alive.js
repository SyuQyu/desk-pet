// See scripts/motion-lab.js. How alive she is while she sits and while she talks: pictures, and how much moves.
// Prints, per activity, the average and largest speed of her head and hands (cm/s) and any sudden jump.
module.exports = async ({ run, step, shot, sheet, log }) => {
  const bone = (n) => `(()=>{const v=new M.stage.lookTarget.position.constructor();S_rig.point('${n}',v);return [v.x,v.y,v.z]})()`;
  await run(`import('./pet/model.js').then(m=>{window.S_rig=m.rig;1})`);
  const probe = `({head:${bone('head')},l:${bone('leftHand')},r:${bone('rightHand')}})`;
  const report = (name, got) => {
    const out = [];
    for (const k of ['head', 'l', 'r']) {
      const v = got.slice(1).map((g, i) => Math.hypot(...g[k].map((x, j) => x - got[i][k][j])) / Math.max(0.001, g.t - got[i].t) * 100);
      const a = v.slice(1).map((x, i) => Math.abs(x - v[i]));
      out.push(`${k} ${(v.reduce((x, y) => x + y, 0) / v.length).toFixed(1)}/${Math.max(...v).toFixed(0)} jump ${Math.max(...a).toFixed(0)}`);
    }
    log(name.padEnd(8), out.join('   '), `(${got.length} frames)`);
  };
  await run(`Object.assign(M.stage.perf(),{move:60,idle:60})`);
  const only = (process.env.LAB_ONLY || 'talk,phone,laptop,read,pc').split(','), pics = [];
  await step(1.2);
  for (const a of only) {
    if (a === 'talk') await run(`S.duo=true;S.talking=true;M.state.setEmotion('${process.env.LAB_EMOTION || 'happy'}',20)`);
    else { await run(`lab.on.onActivity({id:${pics.length + 1},activity:'${a}'});1`); await step(4.5); }
    let got = [];
    for (let i = 0; i < 6; i++) { got = got.concat(await step(0.75, probe)); pics.push(await shot(`${a} ${((i + 1) * 0.75).toFixed(2)}`)); }
    report(a, got);
    if (process.env.LAB_TRACE) { const v = got.slice(1).map((g, i) => Math.hypot(...g.l.map((x, j) => x - got[i].l[j]))), w = v.indexOf(Math.max(...v)); log('worst left hand at frame', w, got.slice(Math.max(0, w - 3), w + 5).map((g) => g.l.map((x) => x.toFixed(3)).join(',')).join(' | ')); }
    if (a === 'talk') { await run(`S.talking=false;S.duo=false`); await step(1); } else { if (a !== only.at(-1)) { await run(`lab.on.onActivity({id:${pics.length + 1},activity:'stop'});1`); await step(2.6); } }
  }
  await sheet(`${process.env.PET_CHARACTER || 'def'}-alive-${only.join('-')}.png`, pics);
};
