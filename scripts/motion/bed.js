// See scripts/motion-lab.js
module.exports = async ({ run, step, shot, sheet, log }) => {
  await run(`M.state.setMode('idle')`); await step(1.5);
  const seq = async (name, from, n, dt) => { const s=[]; for(let i=0;i<n;i++){ await step(dt); s.push(await shot((from+(i+1)*dt).toFixed(2)+'s')); } await sheet(name, s); };
  run(`M.activities.startBed({sleep:true})`);
  await seq("bed-in.png",0,18,0.25);
  await step(4); await seq('bed-sleep.png', 7.6, 2, 1.5);
  await run(`M.activities.endActivity('wake'); 1`);
  await seq("bed-out.png",0,24,0.25);
};
