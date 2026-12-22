// See scripts/motion-lab.js. Where the speech bubble is (window px) in every posture.
module.exports = async ({ run, step, shot, sheet, log }) => {
  const s = [], long = 'Aku lagi santai di sini, kamu mau nonton bareng nggak? Bentar lagi bagian serunya nih, jangan kemana-mana dulu ya!';
  const say = (t) => run(`petSay(${JSON.stringify(t)},{ms:0,typewriter:false});1`);
  const where = async (l) => { s.push(await shot(l)); log(l, await run(`(()=>{const b=document.getElementById('bubble').getBoundingClientRect();return JSON.stringify({l:Math.round(b.left),r:Math.round(b.right),t:Math.round(b.top),bot:Math.round(b.bottom),tail:document.getElementById('bubble').style.getPropertyValue('--tail')})})()`)); };
  await step(1.2); await say('Halo~'); await step(1); await where('stand short'); await say(long); await step(1); await where('stand long');
  await run(`lab.on.onActivity({id:1,activity:'watch_tv'});1`); await step(3.5); await where('tv long'); await say('Seru ya~'); await step(.8); await where('tv short');
  await run(`lab.on.onActivity({id:2,activity:'stop'});1`); await step(3);
  await run(`M.activities.startBed({});1`); await step(5); await where('bed short'); await say(long); await step(1); await where('bed long');
  await run(`lab.on.onActivity({id:3,activity:'stop'});1`); await step(1.6); await where('getting up'); await step(6);
  await run(`S.perched=true;1`); await step(1.5); await where('perch long'); await say('Enak di sini'); await step(.8); await where('perch short'); await run(`S.perched=false;1`); await step(1.2);
  await run(`M.state.gesture('beckon');1`); await step(1.6); await where('beckon'); await step(5);
  await sheet((process.env.PET_CHARACTER || 'female') + '-bubble.png', s);
};
