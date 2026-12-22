// See scripts/motion-lab.js
module.exports = async ({ run, step, shot, sheet }) => {
  const s=[]; const go=async(l,js,n,dt)=>{ if(js) run(js); for(let i=0;i<n;i++){await step(dt); s.push(await shot(l+' '+((i+1)*dt).toFixed(1)));} };
  await step(1.2);
  run(`lab.on.onActivity({id:1,activity:'watch_tv'})`); await go('tv',null,6,0.4);
  run(`lab.on.onActivity({id:2,activity:'stop'})`); await go('stop',null,3,0.35); await step(1.5);
  await go('surprised',`M.state.setEmotion('surprised',2.5)`,3,0.3); await step(3);
  await go('wave',`M.state.setMode('wave',1.6)`,3,0.3); await step(2.5);
  await go('perch',`S.perched=true`,3,0.4); await go('unperch',`S.perched=false`,3,0.25);
  await go('drag',`S.dragging=true`,2,0.4); await go('land',`S.dragging=false;M.state.playOnce('land')`,4,0.25);
  await go('talk',`S.talking=true`,2,0.5); await run(`S.talking=false`);
  await step(1); run(`M.activities.startBed({sleep:true})`); await step(5); await go('sleep',null,1,1);
  await sheet((process.env.PET_CHARACTER||'def')+'-misc.png', s);
};
