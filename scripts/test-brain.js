// Action detection (typo-tolerant) and the guard against claiming an action that never ran.
const test = require('node:test');
const assert = require('node:assert');
const { looksLikeAction, claimsAction } = require('../brain');

test('requests, including typos, count as actions', () => {
  for (const t of ['ingetin aku 2 menit lagi minum', 'ingetrin aku 5 menit lagi', 'bukaain notepad dong', 'remnd me in 10 minutes',
    'tolong lock PC aku sekarang', 'puterin lagu santai', 'set a timer for 3 minutes']) assert.ok(looksLikeAction(t), t);
});

test('plain chat is not an action', () => {
  for (const t of ['hai hana apa kabar', 'kamu suka warna apa?', 'I had a long day', 'lucu banget sih kamu']) assert.ok(!looksLikeAction(t), t);
});

test('claims of having done something are caught', () => {
  for (const t of ['Udah aku set timernya, jangan lupa minum!', 'Sudah kubuka kok.', 'Done! Aku pasang alarm jam 7.',
    "I've set a timer for you.", 'Aku udah kunci PC-nya.']) assert.ok(claimsAction(t), t);
});

test('honest or chatty replies are left alone', () => {
  for (const t of ['Hmph, aku nggak ngerti maksud kamu.', 'Kamu mau aku ingetin jam berapa?', 'I like blue, obviously.',
    'Capek ya? Istirahat dulu sana.']) assert.ok(!claimsAction(t), t);
});

test('claimsDone: a reply saying a failed action worked is caught', () => {
  const { claimsDone } = require('../brain');
  for (const t of ['Voice command udah mati kok.', 'Notepad sudah terbuka, Kamu.', 'Pesannya udah terkirim!', "Done, I've turned it off."]) assert.ok(claimsDone(t), t);
  for (const t of ['Maaf, aku belum bisa matiin voice command.', 'Gagal, WhatsApp-nya gak nyambung.', "I couldn't open it.", 'Mau aku matiin sekarang?']) assert.ok(!claimsDone(t), t);
});

test('soundsLikeRequest: requests without known keywords get a tool check; small talk does not', () => {
  const { soundsLikeRequest } = require('../brain');
  for (const t of ['tidurin dia dong', 'yuk rebahan', 'pelanin suaranya', 'istirahat dulu gih', 'duduk di pouf sana']) assert.ok(soundsLikeRequest(t), t);
  for (const t of ['hai apa kabar', 'aku lagi capek banget', 'kemarin aku makan bakso', 'kamu suka warna apa?', 'mungkin nanti aja']) assert.ok(!soundsLikeRequest(t), t);
});
