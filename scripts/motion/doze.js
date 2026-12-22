// The user goes away: she must end up asleep in her bed every time, and get up when they come back.
module.exports = async ({ run, step, shot, sheet, log }) => {
  await run(`import('./pet/pointer.js').then((m) => { window.cur = m.cursor; })`);
  const s = [];
  for (const [i, r] of [0.05, 0.3, 0.9].entries()) {
    await run(`Math.random = () => ${r}; cur.idle = 0; 1`); await step(1);
    await run(`cur.idle = 9999; 1`); await step(9);
    log(`random ${r}: mode ${await run('S.mode')}, activity ${await run('S.activity')}, pose ${await run('S.pose')}`);
    s.push(await shot(`asleep ${i + 1}`));
    await run(`cur.idle = 0; 1`); await step(14);
    log(`   back: mode ${await run('S.mode')}, activity ${await run('S.activity')}, pose ${await run('S.pose')}`);
  }
  await sheet('doze.png', s);
};
