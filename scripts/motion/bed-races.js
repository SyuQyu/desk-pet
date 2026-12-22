// Going to bed right as something else is still ending: she must never lie down without the bed under her.
module.exports = async ({ run, step, shot, sheet, log }) => {
  await run(`import('./pet/pointer.js').then((m) => { window.cur = m.cursor; lab.over.peekStart = async () => ({ where: 'left', lean: 1, clip: null }); lab.over.peekEnd = () => new Promise((r) => setTimeout(() => r(null), 400)); })`);
  const shots = []; let bad = 0;
  const probe = `({p:S.pose, k:M.stage.scene.children.some((c) => c.visible && c.getObjectByName('leg')), sc:S.rootScale, tv:S.activity})`;
  const check = async (name, before, gap) => {
    await run(`cur.idle = 0; 1`); await step(1);
    await run(`${before}; 1`); await step(gap);
    await run(`cur.idle = 9999; M.activities.sleepInBed(); 1`);
    const got = await step(9, probe), wrong = got.filter((f) => (f.p === 'lie' || f.p === 'prop') && (!f.k || f.sc === 1)).length;
    if (wrong || got.at(-1).p !== 'lie') bad++;
    log(name, 'frames without a bed:', wrong, 'ends as:', got.at(-1).p);
    shots.push(await shot(name));
    await run(`cur.idle = 0; 1`); await step(12);
  };
  await run(`M.activities.petActivity || 1`);
  for (const gap of [0.1, 0.5, 0.9]) await check(`peek ending ${gap}`, `M.activities.autoActivity('peek'); setTimeout(() => M.activities.endActivity('done'), 3000); lab.w = 1`, 3 + gap);
  await check('tv ending', `M.activities.autoActivity('tv'); setTimeout(() => M.activities.endActivity('done'), 3000)`, 3.1);
  await check('waking up', `M.activities.sleepInBed(); setTimeout(() => M.activities.endActivity('wake'), 4000)`, 4.8);
  await sheet('bed-races.png', shots);
  if (bad) throw new Error(`${bad} ways to lie down without a bed`);
};
