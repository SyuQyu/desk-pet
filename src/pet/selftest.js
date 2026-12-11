/**
 * PET_SELFTEST_CHAT (main.js): runs one chat message, a spoken line, or an interruption test, and logs the result.
 */
import { S } from './state.js';
import { textEl } from './bubble.js';
import { speak, utter, voiceActive } from './speech.js';
import { openChat, send, inputEl } from './chat.js';
import { wait } from './util.js';

window.pet.onSelftestChat(async (t) => {
  // "!esc 3000 text" / "!mute 3000 text" / "!again 3000 text": send, then after 3 s press Esc, turn
  // speech off, or send another message; logs whether the voice and the stream really stopped.
  const m = t.match(/^!(esc|mute|again) (\d+) (.+)$/);
  if (m) {
    openChat(); send(m[3]);
    let peak = 0; const iv = setInterval(() => (peak = Math.max(peak, S.mouthOpen)), 30);
    await wait(Number(m[2]));
    console.log('[selftest] before', m[1], JSON.stringify({ voice: voiceActive(), busy: S.busy, peak: +peak.toFixed(2), bubble: textEl.textContent }));
    if (m[1] === 'esc') inputEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (m[1] === 'mute') { S.speak = false; utter?.mute(); }
    if (m[1] === 'again') send('say just one word');
    setTimeout(() => { clearInterval(iv); console.log('[selftest] after', m[1], JSON.stringify({ voice: voiceActive(), busy: S.busy, chatOpen: S.chatOpen, bubble: textEl.textContent })); }, 1500);
    return;
  }
  // "!say text": speak it, no chat.
  if (!t.startsWith('!say ')) { openChat(); send(t); return; }
  let peak = 0; const iv = setInterval(() => (peak = Math.max(peak, S.mouthOpen)), 30);
  await speak(t.slice(5));
  clearInterval(iv); console.log('[selftest] spoke; peak mouth', peak.toFixed(2));
});
