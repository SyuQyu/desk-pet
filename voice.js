// Voice — text-to-speech with Edge TTS (free) and speech-to-text with Groq Whisper (cheap).
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

let cfg;
function init(config) { cfg = config; }

// Rough language guess for the reply so we pick an Indonesian or English voice.
const ID_WORDS = new Set(('aku kamu yang dan ini itu tidak nggak gak ga udah sudah apa aja saja dong sih deh ya kok ' +
  'buat untuk dengan di ke dari bisa mau lagi juga banget kenapa gimana bukan tau tahu sama jangan ' +
  'kan nih tuh lho loh terus belum masih sekali hari kalau kalo ada mana siapa karena biar emang').split(' '));
function detectLang(text) {
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return 'en';
  const hits = words.filter((w) => ID_WORDS.has(w)).length;
  return hits / words.length >= 0.12 ? 'id' : 'en';
}

// Strip things that sound bad when read aloud (stutters like "W-what" are kept: they're cute).
function speakable(text) {
  return text.replace(/\*[^*]*\*/g, '').replace(/[~♪♡]/g, '').replace(/\.{3,}/g, '…').trim();
}

/** text → { audio: Buffer (mp3), lang, voice }. Fish Audio when it has a key and a voice id, else Edge TTS. */
async function tts(text, langHint) {
  const v = cfg.voice || {};
  const lang = langHint || detectLang(text);
  const fish = v.fish || {};
  const fishKey = process.env[fish.keyEnv || 'FISH_API_KEY'];
  if (fishKey && fish.referenceId) {
    try { return { ...(await fishTts(speakable(text), fish, fishKey)), lang }; }
    catch (err) { console.error('[voice] Fish Audio failed, using Edge TTS:', err.message); }
  }
  return edgeTts(text, lang, v);
}

// Fish Audio (fish.audio): community anime-style voices, $15 per million bytes on s3-pro.
async function fishTts(text, fish, key) {
  const res = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', model: fish.model || 's3-pro' },
    body: JSON.stringify({
      text, reference_id: fish.referenceId, format: 'mp3', mp3_bitrate: 128, latency: 'balanced',
      prosody: { speed: fish.speed || 1.0, volume: fish.volume || 0 },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length < 500) throw new Error('empty audio');
  return { audio, voice: `fish:${fish.referenceId.slice(0, 8)}` };
}

async function edgeTts(text, lang, v) {
  const voice = (v.voices || {})[lang] || (lang === 'id' ? 'id-ID-GadisNeural' : 'en-US-AvaNeural');
  const t = new MsEdgeTTS();
  await t.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = t.toStream(speakable(text), { pitch: v.pitch || '+0Hz', rate: v.rate || 1.0 });
  const chunks = [];
  await new Promise((resolve, reject) => {
    audioStream.on('data', (c) => chunks.push(c));
    audioStream.on('end', resolve);
    audioStream.on('error', reject);
    setTimeout(() => reject(new Error('TTS timeout')), 20000);
  });
  t.close();
  return { audio: Buffer.concat(chunks), lang, voice };
}

/** audio Buffer (webm/opus from the mic) → { text, lang } */
async function stt(buf, mime = 'audio/webm', hint = '') {
  const key = process.env[cfg.stt?.keyEnv || 'GROQ_API_KEY'];
  if (!key) throw Object.assign(new Error('no-stt-key'), { code: 'no-stt-key' });
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime }), mime.includes('wav') ? 'speech.wav' : 'speech.webm');
  form.append('model', cfg.stt?.model || 'whisper-large-v3-turbo');
  form.append('response_format', 'verbose_json');
  // Bias toward the two languages we speak; Whisper detects which one.
  form.append('prompt', `${hint ? `${hint}, ` : ''}halo, hello. Bahasa Indonesia atau English.`);
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`STT HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  const j = await res.json();
  const lang = /indonesian|^id$/i.test(j.language || '') ? 'id' : 'en';
  return { text: (j.text || '').trim(), lang };
}

module.exports = { init, tts, stt, detectLang };
