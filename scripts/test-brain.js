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
