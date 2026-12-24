// Desk Pet — renderer entry: a 3D character (VRM, GLB, or a built-in placeholder chibi) on a transparent window.
// Behaviors: idle, walk (along the taskbar), wave, sleep, talk, listen, roam onto windows, small pranks.
// Emotions: happy, annoyed, shy, sad, surprised, thinking, neutral.
// Also: look-at-cursor, blink, drag, poke, pixel-exact click-through, chat box, voice, wake word.
//
// The pieces live in ./pet/:
//   config.js   cfg from main.js          stage.js     renderer, scene, camera, perf profiles
//   model.js    loads the character       rig-*.js     VRM / GLB / placeholder rigs, bones.js helpers
//   state.js    S, setMode, setEmotion    loop.js      adaptive frame loop
//   behavior.js think, walk, roam, mischief, focus mode
//   bubble.js   speech bubble             speech.js    TTS voice + lip-sync
//   chat.js     chat box, confirm, clipboard menu, "Explain more"
//   pointer.js  cursor, click-through, drag, poke
//   listen.js   mic button + wake word    notices.js   lines main.js asks her to say
//   meeting.js  recording a meeting for the minutes
//   presence.js what she's doing, for her Discord status
//   duo.js      the other character is over: what the two do and say (duo-lines.js)
//   selftest.js PET_SELFTEST_CHAT       room.js     her room, only for taking pictures (room-sets.js: what she does there)
import { cfg } from './pet/config.js';
import { watchResize } from './pet/stage.js';
import { startLoop } from './pet/loop.js';
import { startWake } from './pet/listen.js';
import './pet/notices.js';
import './pet/meeting.js';
import './pet/presence.js';
import './pet/selftest.js';
import './pet/duo.js';

startLoop();
if (!cfg.friend) startWake();
watchResize();
if (cfg.selftestRoom) await import('./pet/room.js');
