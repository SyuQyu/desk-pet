/**
 * Things main.js asks her to say on her own: WhatsApp lines, Discord notes, reminders, the morning briefing,
 * habit nudges and focus-mode lines.
 */
import { S, setMode, setEmotion, gesture } from './state.js';
import { say, hideBubble } from './bubble.js';
import { speak } from './speech.js';
import { hopInPlace } from './loop.js';
import { asking } from './chat.js';
import { wait } from './util.js';

window.pet.onWaSay((text) => { setEmotion('happy', 4); if (S.speak) speak(text).catch(() => {}); else say(text); });
// Discord (discord.js): a quiet line so the user at the PC knows why she's busy. Never over a reply or the chat.
window.pet.onRemoteNote((text) => { if (!S.busy && !S.chatOpen && S.mode !== 'sleep') say(text, { ms: 5000 }); });
window.pet.onRemind(async (text) => {
  if (S.mode === 'sleep') setMode('idle');
  setEmotion('surprised', 3); hopInPlace();
  if (S.speak) await speak(`Hey! ${text}`); else say(`Hey! ${text}`, { ms: 12000 });
});
// Morning briefing (briefing.js): wake up, wave, and say it.
window.pet.onBriefing(async ({ emotion, text, lang }) => {
  if (S.mode === 'sleep') setMode('idle');
  hideBubble(); if (!gesture('greet')) setMode('wave', 2); setEmotion(emotion || 'happy', 10); hopInPlace();
  console.log('[briefing]', text);
  if (S.speak) await speak(text, lang, { ms: 15000 }).catch(() => say(text, { ms: 15000 })); else say(text, { ms: 15000 });
});
// Habit nudges (habits.js): a gentle line, no alarm-style hop.
window.pet.onNudge(async (text) => {
  if (S.mode === 'sleep') setMode('idle');
  setEmotion('shy', 4);
  if (S.speak) await speak(text).catch(() => say(text, { ms: 10000 })); else say(text, { ms: 10000 });
});
// Focus mode (focus.js): start / break / done lines.
window.pet.onFocusSay(async ({ text, emotion, cheer }) => {
  for (let i = 0; asking && i < 240; i++) await wait(500); // never talk over a Yes/No
  if (S.mode === 'sleep') setMode('idle');
  setEmotion(emotion || 'neutral', cheer ? 8 : 5);
  if (cheer) { hopInPlace(); if (!gesture('cheer')) setMode('wave', 2); }
  if (S.speak) await speak(text).catch(() => say(text)); else say(text, { ms: 12000 });
});
