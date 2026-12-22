/**
 * Chat: the text box, sending a message and speaking the streamed reply, plus the bubble's own controls:
 * Yes/No for risky actions (confirm), the clipboard helper menu (Ctrl+Alt+C) and "Explain more".
 */
import { cfg, $ } from './config.js';
import { S, setMode, setEmotion } from './state.js';
import { bubbleEl, say, showDots, hideBubble, holdBubble, clearBubbleTimer, setBubbleTimer } from './bubble.js';
import { Utterance, utter, setUtter, speak } from './speech.js';
import { hopInPlace } from './loop.js';
import { setIgnore } from './pointer.js';

const chatEl = $('chat');
export const inputEl = $('chat-input');
$('who').textContent = cfg.name;
inputEl.placeholder = `Message ${cfg.name}…`;

// ---------- chat box ----------
export function openChat() {
  S.chatOpen = true;
  setIgnore(false);
  window.pet.chatFocus(true);
  chatEl.classList.add('open');
  setMode('listen');
  setEmotion('happy', 3);
  if (!bubbleEl.classList.contains('show')) say(cfg.hello || 'W-what do you want?', { ms: 0 });
  setTimeout(() => inputEl.focus(), 30);
}
export function closeChat() {
  S.chatOpen = false;
  chatEl.classList.remove('open');
  inputEl.blur();
  if (S.mode === 'listen') setMode('idle');
  setIgnore(true);
  setBubbleTimer(hideBubble, 4000);
}
window.pet.onOpenChat(openChat);
inputEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (utter || chatId) stopSpeech(); else closeChat();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target !== inputEl && !asking && (utter || chatId)) stopSpeech(); });
addEventListener('blur', () => { if (S.chatOpen && !S.busy && !S.listening && !inputEl.value) closeChat(); });

// ---------- sending ----------
// The reply streams in (chat-delta) and is spoken sentence by sentence while the rest arrives.
// A new message, Esc or turning speech off interrupts it (stopSpeech / Utterance.mute).
let chatSeq = 0, chatId = null;
window.pet.onChatDelta((id, d) => { if (id === chatId && utter?.chatId === id) utter.feed(d); });
window.pet.onChatAck?.((id, text) => { if (id === chatId && utter?.chatId === id && !asking) utter.ack(text); });
/** Cancels the reply in progress: the request and the voice. */
export function stopSpeech() {
  if (chatId) { window.pet.chatCancel(chatId); chatId = null; }
  S.busy = false;
  utter?.cancel(); setUtter(null);
  holdBubble(S.chatOpen ? 0 : 2500);
}
/** Sends `text` and speaks the reply. run(id) asks main for it; by default the streamed chat, the clipboard helper passes its own. */
export async function send(text, lang, run) {
  text = text.trim();
  const imgs = pics.splice(0);
  showPics();
  if (!text && imgs.length) text = 'Ini gambar apa?';
  if (!text) return;
  run ||= (id) => window.pet.chatStream(id, text, imgs);
  stopSpeech();
  const id = chatId = ++chatSeq;
  S.busy = true; inputEl.value = '';
  setEmotion('thinking', 60);
  showDots();
  const u = new Utterance({ lang, context: text, ms: S.chatOpen ? 0 : undefined });
  setUtter(u);
  u.chatId = id;
  u.onEmotion = (e) => { setEmotion(e, 8); if (e === 'happy' && Math.random() < 0.4) hopInPlace(); };
  try {
    const r = await run(id);
    if (chatId !== id) return; // interrupted
    chatId = null;
    console.log('[chat]', r.model || r.error, r.emotion, r.streamed ? 'streamed' : 'whole', r.text);
    if (r.error) { u.cancel(); setEmotion(r.emotion || 'sad', 8); say(r.text, { ms: S.chatOpen ? 0 : undefined }); return; }
    let v = u;
    if (u.cancelled) { // something else spoke meanwhile (e.g. a confirm question during a tool turn)
      utter?.cancel();
      v = new Utterance({ lang, context: text, ms: S.chatOpen ? 0 : undefined });
      setUtter(v);
      v.onEmotion = u.onEmotion;
    }
    if (!r.streamed || v !== u) v.feed(`[${r.emotion || 'neutral'}] ${r.text}`); // tool turns, quick commands, fallback
    await v.finish();
    if (r.more) offerMore(r.more);
    else if ((r.action === 'look_at_screen' && r.text.length > 160) || r.long) bubbleEl.classList.add('long');
  } catch (err) {
    if (chatId === id || utter === u) { u.cancel(); setEmotion('sad', 5); say(String(err)); }
  } finally {
    if (chatSeq === id) { chatId = null; S.busy = false; if (S.chatOpen) inputEl.focus(); }
  }
}
chatEl.addEventListener('submit', (e) => { e.preventDefault(); send(inputEl.value); });

// ---------- pictures: paste (Ctrl+V) or drop one into the box, then ask about it ----------
const pics = [];
const MAX_PICS = 3, MAX_BYTES = 8 * 1024 * 1024;
const basePlaceholder = inputEl.placeholder;
function showPics() {
  chatEl.classList.toggle('has-pics', pics.length > 0);
  chatEl.dataset.pics = pics.length || '';
  inputEl.placeholder = pics.length ? `${pics.length} gambar siap. Tanya sesuatu, atau Enter aja` : basePlaceholder;
}
function addFiles(files) {
  for (const f of files) {
    if (!/^image\//.test(f.type) || f.size > MAX_BYTES || pics.length >= MAX_PICS) continue;
    const r = new FileReader();
    r.onload = () => { pics.push(String(r.result)); showPics(); };
    r.readAsDataURL(f);
  }
}
inputEl.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
  if (files.length) { e.preventDefault(); addFiles(files); }
});
chatEl.addEventListener('dragover', (e) => { e.preventDefault(); chatEl.classList.add('drop'); });
chatEl.addEventListener('dragleave', () => chatEl.classList.remove('drop'));
chatEl.addEventListener('drop', (e) => { e.preventDefault(); chatEl.classList.remove('drop'); addFiles([...(e.dataTransfer?.files || [])]); });
inputEl.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !inputEl.value && pics.length) { pics.pop(); showPics(); } });

// ---------- actions: ask before risky ones ----------
/** Id of the Yes/No question on screen, or null. */
export let asking = null;
window.pet.onConfirm(({ id, text }) => {
  if (asking) window.pet.confirmReply(asking, false);
  asking = id;
  setEmotion('surprised', 4);
  say(text, { ms: 0, typewriter: false });
  bubbleEl.classList.add('asking');
  setIgnore(false);
  if (S.speak) speak(text, undefined, { ms: 0 }).catch(() => {});
  $('ask-yes').focus();
});
function answer(yes) {
  if (!asking) return;
  window.pet.confirmReply(asking, yes);
  asking = null;
  bubbleEl.classList.remove('asking');
  showDots();
  if (!S.chatOpen) setIgnore(true);
}
$('ask').addEventListener('click', (e) => {
  if (e.target.id === 'ask-yes') answer(true);
  if (e.target.id === 'ask-no') answer(false);
});
addEventListener('keydown', (e) => { if (asking && e.key === 'Escape') answer(false); });

// ---------- clipboard helper (Ctrl+Alt+C): Translate / Summarize / Explain / Fix ----------
/** True while the clipboard menu is up. */
export let picking = false;
let pickTimer = 0;
function closePick(hide) {
  if (!picking) return;
  picking = false; clearTimeout(pickTimer);
  bubbleEl.classList.remove('picking');
  if (hide) hideBubble();
  if (!S.chatOpen) setIgnore(true);
}
window.pet.onClipMenu(({ lang }) => {
  if (asking) return; // a Yes/No question is up
  if (picking) { closePick(true); return; } // the hotkey again closes it
  if (S.mode === 'sleep') setMode('idle');
  stopSpeech();
  picking = true;
  setEmotion('thinking', 4); hopInPlace();
  say(lang === 'id' ? 'Teks yang kamu copy... mau aku apain?' : 'Your copied text... what should I do with it?', { ms: 0, typewriter: false });
  bubbleEl.classList.add('picking');
  setIgnore(false);
  pickTimer = setTimeout(() => closePick(true), 20000);
});
$('pick').addEventListener('click', (e) => {
  const act = e.target.closest('button')?.dataset.act;
  if (!act || !picking) return;
  closePick(false);
  send(act, undefined, () => window.pet.clipRun(act));
});
addEventListener('keydown', (e) => { if (picking && e.key === 'Escape') closePick(true); });

// ---------- screen look: "looking…" state and "Explain more" ----------
window.pet.onStatus((text) => { if (S.busy) showDots(text); });
const moreEl = $('more');
let moreText = null;
function offerMore(text) {
  moreText = text;
  bubbleEl.classList.add('has-more');
  clearBubbleTimer(); // keep the bubble up while the button is there
  setBubbleTimer(() => { bubbleEl.classList.remove('show', 'has-more'); moreText = null; }, S.chatOpen ? 120000 : 25000);
}
/** Is (x, y) over something that takes clicks: the recording mark, or a part of the bubble ("Explain more", a long scrollable reply)? */
export function overMore(x, y) {
  if (S.meeting) { const b = $('rec').getBoundingClientRect(); if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return true; }
  if (bubbleEl.classList.contains('long')) { const b = bubbleEl.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }
  if (!bubbleEl.classList.contains('has-more')) return false;
  const r = moreEl.getBoundingClientRect();
  return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4;
}
moreEl.addEventListener('click', () => {
  if (!moreText) return;
  const t = moreText; moreText = null;
  setEmotion('thinking', 6);
  say(t, { ms: S.chatOpen ? 0 : 4000 + t.length * 60, typewriter: true });
  bubbleEl.classList.add('long'); // taller, scrollable
});
