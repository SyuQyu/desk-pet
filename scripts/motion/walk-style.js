// One full step cycle, seen from the side she walks and from the front.
module.exports = async ({ run, step, shot, sheet, log }) => {
  await run(`M.state.setMode('walk', 60); 1`); await step(1.6);
  const side = []; for (let i = 0; i < 12; i++) { await step(0.1); side.push(await shot('side ' + (i / 10).toFixed(1))); }
  await sheet('walk-side.png', side);
  // Front: turn the camera round to where she faces.
  await run(`(() => { const c = M.stage.camera, r = Math.hypot(c.position.x, c.position.z), y = c.position.y, up = c.lookAt; const a = M.stage.root.rotation.y; c.position.set(Math.sin(a) * r, y, Math.cos(a) * r); c.lookAt(0, y - 0.08, 0); })()`);
  const front = []; for (let i = 0; i < 12; i++) { await step(0.1); front.push(await shot('front ' + (i / 10).toFixed(1))); }
  await sheet('walk-front.png', front);
};
