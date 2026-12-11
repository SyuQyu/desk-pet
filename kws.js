// Offline wake word: sherpa-onnx keyword spotting (open vocabulary, names given as plain text).
// The model is a 3.3M-parameter streaming zipformer trained on GigaSpeech (English, BPE units);
// names are spelled into its BPE pieces here, so any name made of Latin letters works.
const fs = require('fs');
const path = require('path');

const MODEL_DIR = path.join(__dirname, 'models', 'kws');

// Sentencepiece unigram segmentation (Viterbi over piece scores), same pieces the model was trained on.
let vocab = null;
function loadVocab(dir = MODEL_DIR) {
  if (vocab) return vocab;
  const tokens = new Set(fs.readFileSync(path.join(dir, 'tokens.txt'), 'utf8').split(/\r?\n/).map((l) => l.split(' ')[0]));
  vocab = new Map();
  for (const line of fs.readFileSync(path.join(dir, 'bpe.vocab'), 'utf8').split(/\r?\n/)) {
    const [piece, score] = line.split('\t');
    if (piece && !piece.startsWith('<') && tokens.has(piece)) vocab.set(piece, Number(score));
  }
  return vocab;
}
function segmentWord(word, v) {
  const s = '▁' + word; // ▁ marks a word start
  const best = [{ score: 0, prev: -1, piece: '' }];
  for (let i = 1; i <= s.length; i++) {
    best[i] = { score: -Infinity, prev: -1, piece: '' };
    for (let j = Math.max(0, i - 16); j < i; j++) {
      const p = s.slice(j, i);
      if (!v.has(p) || best[j].score === -Infinity) continue;
      const sc = best[j].score + v.get(p);
      if (sc > best[i].score) best[i] = { score: sc, prev: j, piece: p };
    }
  }
  if (best[s.length].score === -Infinity) return null;
  const out = [];
  for (let i = s.length; i > 0; i = best[i].prev) out.unshift(best[i].piece);
  return out;
}
// "hana" -> "▁HA NA". Letters only; accents are folded (é -> E). Returns null if it can't be spelled.
function tokenize(phrase, dir) {
  const v = loadVocab(dir);
  const words = phrase.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/[^A-Z' ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pieces = [];
  for (const w of words) { const p = segmentWord(w, v); if (!p) return null; pieces.push(...p); }
  return pieces.join(' ');
}

// One line per name: "<pieces> :<boost> #<threshold> @<name>".
function keywordsText(names, opts = {}) {
  const lines = [], seen = new Set();
  for (const raw of names) {
    const name = String(raw).trim().toLowerCase();
    const t = name && tokenize(name, opts.dir);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    lines.push(`${t} :${opts.boost ?? 1.5} #${opts.threshold ?? 0.2} @${name.replace(/\s+/g, '_')}`);
  }
  return lines.join('\n');
}

function createSpotter(names, opts = {}) {
  const sherpa = require('sherpa-onnx-node');
  const dir = opts.dir || MODEL_DIR;
  const keywords = keywordsText(names, opts);
  if (!keywords) throw new Error('no wake names could be spelled for the keyword model');
  const kws = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: path.join(dir, 'encoder.onnx'),
        decoder: path.join(dir, 'decoder.onnx'),
        joiner: path.join(dir, 'joiner.onnx'),
      },
      tokens: path.join(dir, 'tokens.txt'), numThreads: 1, provider: 'cpu', debug: 0,
    },
    maxActivePaths: 4, numTrailingBlanks: 1, keywordsScore: opts.boost ?? 1.5,
    keywordsThreshold: opts.threshold ?? 0.2,
    keywordsBuf: keywords, keywordsBufSize: Buffer.byteLength(keywords),
  });
  let stream = kws.createStream();
  return {
    keywords,
    // Feed 16 kHz mono samples; returns [{ name, at }] for names heard in them, `at` being roughly when
    // the name ended, in seconds since the last reset().
    accept(samples) {
      stream.acceptWaveform({ sampleRate: 16000, samples });
      const hits = [];
      while (kws.isReady(stream)) {
        kws.decode(stream);
        const r = kws.getResult(stream);
        if (r.keyword) { hits.push({ name: r.keyword.replace(/_/g, ' '), at: r.timestamps?.at(-1) ?? 0 }); kws.reset(stream); }
      }
      return hits;
    },
    // New utterance: drop decoder state so one segment can't bleed into the next.
    reset() { stream = kws.createStream(); },
  };
}

module.exports = { tokenize, keywordsText, createSpotter, MODEL_DIR };
