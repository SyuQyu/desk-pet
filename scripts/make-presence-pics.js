// Makes the little animated pictures for her Discord status (main/presence.js): docs/presence/<who>-<scene>.gif.
//   node scripts/make-presence-pics.js [female|male] [scene,scene...]
// Starts the pet once per scene in self-test mode, takes a few seconds of frames and joins them with ffmpeg.
// Close Desk Pet first. Only the pet's own window is captured, never the screen.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'presence');
// Some come in more than one light (main/presence.js LIGHTS picks by the clock).
// scene: [what to pin or ask for, ms before the first frame, light and shot of her room (src/pet/room.js)]
const SCENES = {
  idle: ['clip:idle', 5000, 'dusk,near'], wave: ['wave', 4300, 'day,near'], walk: ['walk', 5600, 'day,full'], dance: ['clip:dance', 4300, 'party,full'],
  happy: ['emotion:happy', 4600, 'day,near'], annoyed: ['emotion:annoyed', 4600, 'dusk,near'], shy: ['emotion:shy', 4600, 'dusk,near'],
  think: ['busy', 5000, 'night,near'], talk: ['talk', 5000, 'day,near'], carried: ['drag', 5000, 'dusk,full'],
  tv: ['act:tv', 9000, 'dusk,full'], sleep: ['act:bed:sleep', 11000, 'night,full'],
  code: ['idle', 5500, 'day,sit,code'], 'code-night': ['idle', 5500, 'late,sit,code'], meet: ['idle', 5500, 'day,sit,meet'], game: ['idle', 5500, 'night,sit,game'],
  paint: ['idle', 5500, 'day,sit,paint'], read: ['idle', 5500, 'dusk,sit,read'], tea: ['idle', 5500, 'morning,sit,tea'],
  late: ['clip:yawn', 4600, 'night,near'], morning: ['clip:stretch', 4600, 'morning,full'],
  'idle-day': ['clip:idle', 5000, 'day,near'], 'idle-night': ['clip:idle', 5000, 'night,near'], 'walk-night': ['walk', 5600, 'night,full'], 'happy-night': ['emotion:happy', 4600, 'night,near'],
  'wave-night': ['wave', 4300, 'night,near'], 'talk-night': ['talk', 5000, 'night,near'], 'think-day': ['busy', 5000, 'day,near'],
};
const who = process.argv[2] === 'male' ? 'male' : 'female';
const only = (process.argv[3] || '').split(',').filter(Boolean);
const name = { female: 'hana', male: 'ren' }[who];
const FRAMES = 40, EVERY = 45;

fs.mkdirSync(OUT, { recursive: true });
for (const [scene, [what, ms, room]] of Object.entries(SCENES)) {
  if (only.length && !only.includes(scene)) continue;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-pics-'));
  const env = { ...process.env, PET_CHARACTER: who, PET_SELFTEST: path.join(dir, 'f.png'), PET_SELFTEST_FRAMES: String(FRAMES), PET_SELFTEST_EVERY: String(EVERY), PET_SELFTEST_MS: String(ms), PET_SELFTEST_ROOM: room, PET_NOSLEEP: '1' };
  if (what.startsWith('act:')) env.PET_SELFTEST_ACT = what.slice(4); else env.PET_SELFTEST_MODE = what;
  spawnSync(require('electron'), ['.'], { cwd: ROOT, env, stdio: 'ignore', timeout: ms + 40000 });
  const at = (i) => fs.statSync(path.join(dir, `f-${i}.png`)).mtimeMs;
  if (!fs.existsSync(path.join(dir, `f-${FRAMES - 1}.png`))) { console.error(scene, 'no frames'); continue; }
  const fps = ((FRAMES - 1) * 1000) / (at(FRAMES - 1) - at(0));
  // The room is drawn as a square as wide as the window, at the top of it.
  const filter = '[0:v]crop=iw:iw:0:0,scale=256:256:flags=lanczos,fps=12,format=rgb24,split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle';
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', fps.toFixed(2), '-i', path.join(dir, 'f-%d.png'),
    '-filter_complex', filter, path.join(OUT, `${name}-${scene}.gif`)], { encoding: 'utf8' });
  if (r.status) console.error(scene, r.stderr || r.error?.message);
  else console.log(scene, `${fps.toFixed(1)} fps in,`, Math.round(fs.statSync(path.join(OUT, `${name}-${scene}.gif`)).size / 1024), 'KB');
  fs.rmSync(dir, { recursive: true, force: true });
}
