// See scripts/motion-lab.js
module.exports = async ({ run, step, shot, sheet, log }) => {
  await run(`(()=>{window.PT=(n)=>{const v=new M.stage.lookTarget.position.constructor();M.state.rig.point(n,v);return [v.x,v.y,v.z]};})()`);
  await run(`M.state.setMode('idle')`); await step(1.5);
  const idle = await step(3, `({m:S.mode})`); log('idle fps', (idle.length/3).toFixed(1));
  await run(`lab.x=0; lab.moves=[]; M.state.setMode('walk', 3.2)`);
  const shots=[]; let all=[];
  for (let i=0;i<18;i++){ all=all.concat(await step(0.23, `({x:lab.x,l:PT('leftFoot'),r:PT('rightFoot'),h:PT('hips'),f:S.facing,m:S.mode,v:S.walkV,hd:PT('leftHand')})`)); shots.push(await shot((0.23*(i+1)).toFixed(2)+'s')); }
  await sheet('walk.png', shots);
  log('walk fps', (all.length/(18*.23)).toFixed(1));
  const PX=1.6/340; let slide=0,n=0,vs=[];
  for(let i=1;i<all.length;i++){const a=all[i-1],b=all[i],dt=b.t-a.t; if(b.t-all[0].t<0.9||b.m!=='walk')continue;
    const k=b.l[1]<b.r[1]?'l':'r'; const v=((b[k][0]-a[k][0])/PX+b.v*dt)/dt; slide+=Math.abs(v);n++;}
  log('planted foot slide px/s', (slide/n).toFixed(0));
  for(let i=1;i<all.length;i+=6) vs.push(Math.round(all[i].v)); log('speed', vs.join(' '));
  let worst=0; for(let i=2;i<all.length;i++){const d=(j)=>all[i-j].hd.map((x,k)=>(x-all[i-j-1].hd[k])/(all[i-j].t-all[i-j-1].t)); const a=Math.hypot(...d(0).map((x,k)=>x-d(1)[k])); worst=Math.max(worst,a);} log('worst hand velocity jump', worst.toFixed(2));
};
