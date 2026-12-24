// What the user is doing right now, as she may notice it: a kind of work (never a title or a file name), whether a
// song is playing, whether they're in a meeting. src/pet/behavior.js asks every now and then and joins in.
const { ipcMain } = require('electron');
const { config } = require('./context');
const win32 = require('../win32');

const CALL_TITLE = /^(?:meet\s*[-–—:]\s*\S|google meet\b|zoom meeting\b)|\|\s*microsoft teams\b.*\bmeeting\b|\bhuddle\b.*\bslack\b/i;
// "Artist - Song" while it plays; "Spotify Premium" and the like when it doesn't.
const songIn = (title) => (/ - /.test(title || '') && !SPOTIFY_IDLE.test(title) ? title : null);
const SPOTIFY_IDLE = /^spotify( free| premium)?$/i;
/** Out of the visible windows: is there a call, and which song is Spotify playing (its title while it plays is "Artist - Song")? */
function fromWindows(windows) {
  const out = { call: false, song: null };
  for (const w of windows) {
    if (CALL_TITLE.test(w.title || '')) out.call = true;
    if (/^spotify(\.exe)?$/i.test(w.proc || '')) out.song = songIn(w.title) || out.song;
  }
  return out;
}
// Spotify in the tray has no window to read: its own API says it, when it's connected.
let asked = { at: 0, song: null };
async function songFromApi() {
  const spotify = require('../spotify');
  if (!spotify.isConnected?.() || Date.now() - asked.at < 90000) return asked.song;
  asked = { at: Date.now(), song: asked.song };
  try { const s = await spotify.nowPlaying(); asked.song = /^Now playing/.test(s) ? 'yes' : null; } catch { asked.song = null; }
  return asked.song;
}
async function around() {
  if (process.env.PET_SELFTEST_AROUND) { try { return JSON.parse(process.env.PET_SELFTEST_AROUND); } catch { return {}; } }
  if (config.followUser === false) return {};
  const { kindOf, inMeeting } = require('./presence');
  const fg = await require('./windows').foregroundShared().catch(() => null);
  const seen = fromWindows((await win32.visibleWindows().catch(() => null))?.windows || []);
  const work = kindOf(fg?.proc), meet = seen.call || work === 'meet' || (await inMeeting());
  return { bond: require('../bond').view().stage, work: meet ? 'meet' : work, music: !!(seen.song || songIn(await win32.spotifyTitle().catch(() => '')) || (await songFromApi())) }; // minimized, it isn't among the visible windows
}
ipcMain.handle('around', () => around().catch((e) => { console.error('[around]', e.message); return {}; }));

module.exports = { around, fromWindows, songIn };
