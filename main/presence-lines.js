// What her Discord status says (main/presence.js picks from here), always in English: people from everywhere
// read it. They can all read it, so it never holds a name, a title, a message or anything else from the PC:
// only her own jokes and counts.
// scene -> [verb, details, state]. verb: play | listen | watch | compete ("Playing ...", "Watching ...").
// {pokes} {dances} {naps} {shows} {carries} {hours} are today's counts; {days} {level} {best} {allpokes} {alldances} {allhours}
// since the first day. A line with one waits until it is 2 or more.
// A 4th entry 'f' or 'm' keeps a line for Hana or Ren.
const LINES = {
  idle: [
    ['watch', 'you scroll past this', 'yes, you. hi.'],
    ['play', 'desktop security guard', 'salary: zero'],
    ['compete', 'a staring contest with the Recycle Bin', 'I am winning'],
    ['watch', 'my human pretend to work', 'very convincing'],
    ['listen', 'the laptop fan suffer', 'lo-fi beats to overheat to'],
    ['play', 'statue on a taskbar', 'pro level, zero blinking'],
    ['compete', 'a silence contest', 'against a mouse cursor'],
    ['watch', 'the cursor wander around', 'so many plot twists'],
    ['watch', 'browser tabs multiply', 'episode 47'],
    ['watch', 'my human from the corner', 'not because I care'],
    ['play', 'pretending to be busy', 'don\'t tell anyone'],
    ['listen', 'very angry typing', 'should I be worried?'],
    ['play', 'waiting for someone to talk to me', 'I-I\'m not waiting!', 'f'],
    ['play', 'waiting for orders', 'not that I want any', 'm'],
  ],
  dance: [
    ['play', 'dancing like nobody\'s watching', 'wait, who\'s watching?!'],
    ['compete', 'a dance battle vs the cursor', 'it has no legs'],
    ['listen', 'a song only I can hear', 'no filming!'],
    ['compete', 'the taskbar dance finals', 'contestants: 1, winner: me'],
    ['play', 'dance number {dances} today', 'it\'s cardio, not boredom'],
  ],
  tv: [
    ['watch', 'TV on a very tiny TV', 'no spoilers or I glitch'],
    ['watch', 'one more episode', 'said that three episodes ago'],
    ['watch', 'TV from my pouf', 'shhh, good part'],
    ['watch', 'show number {shows} today', 'it\'s called research'],
    ['watch', 'TV with virtual popcorn', 'zero calories, zero taste'],
  ],
  read: [
    ['play', 'one more chapter', 'it is never one more chapter'],
    ['watch', 'a book. with pages.', 'no battery needed, wow'],
    ['compete', 'a very long book', 'the book is winning'],
  ],
  coffee: [
    ['play', 'a coffee break', 'blew on it for ten minutes'],
    ['compete', 'a very hot mug', 'round two after it cools'],
    ['watch', 'steam rise from my mug', 'peak entertainment'],
  ],
  snack: [
    ['play', 'popcorn speedrun', 'any percent, no crumbs'],
    ['compete', 'a bucket of popcorn', 'it had no chance'],
    ['watch', 'my snacks disappear', 'suspect: me'],
  ],
  guitar: [
    ['play', 'a very small guitar', 'I know three chords'],
    ['listen', 'myself practicing', 'be nice'],
    ['compete', 'the F chord', 'I hate the F chord'],
  ],
  music: [
    ['listen', 'whatever they put on', 'okay, it slaps'],
    ['listen', 'music with my headphones on', 'can\'t hear you, swaying'],
    ['play', 'human metronome', 'slightly off beat'],
  ],
  laptop: [
    ['play', 'very serious laptop work', 'it\'s one spreadsheet of snacks'],
    ['watch', 'forty open tabs', 'I need every single one'],
    ['compete', 'a typing contest', 'against my own typos'],
    ['play', 'junior developer', 'it works, don\'t touch it'],
  ],
  phone: [
    ['watch', 'cat videos on my phone', 'five minutes, I promise'],
    ['play', 'professional scrolling', 'my thumb is an athlete'],
    ['watch', 'my own notifications', 'zero. fine. whatever.'],
  ],
  pc: [
    ['play', 'a jumping game on my tiny PC', 'the lag did it, not me'],
    ['compete', 'the final boss', 'attempt 47'],
    ['play', 'just one more round', 'famous last words'],
  ],
  bed: [
    ['play', 'horizontal mode', 'do not rotate'],
    ['compete', 'the lying down olympics', 'gold medal pending'],
    ['play', 'professional lounging', 'fully certified'],
    ['play', 'five more minutes', 'started an hour ago'],
  ],
  sleep: [
    ['play', 'sleep.exe', 'not responding'],
    ['watch', 'dreams in 4K', 'no ads'],
    ['play', 'low power mode', 'zzz... do not poke...'],
    ['listen', 'my own snoring', 'I-I don\'t snore!'],
    ['play', 'nap number {naps} today', 'I\'m still growing'],
    ['play', 'brain defragmentation', 'do not turn me off...'],
  ],
  peek: [
    ['play', 'hide and seek', 'you see nothing'],
    ['watch', 'from behind a window', 'totally normal behavior'],
    ['play', 'spy at the edge of the screen', 'cover: excellent'],
  ],
  perched: [
    ['play', 'sitting on someone\'s window', 'literally on top of things'],
    ['play', 'sitting on someone\'s work', 'nice view from up here'],
  ],
  hanging: [
    ['compete', 'ninja warrior, desktop edition', 'arms getting tired'],
    ['play', 'cliffhanger', 'HELP'],
  ],
  carried: [
    ['play', 'being carried against my will', 'put me DOWN'],
    ['play', 'the cursor rollercoaster', '{carries} rides today, feeling sick'],
  ],
  walk: [
    ['play', 'taskbar patrol', 'all clear, captain'],
    ['play', 'walking simulator', 'open world: one taskbar'],
    ['play', 'pacing back and forth', 'I\'m thinking, shoo'],
    ['compete', 'the 10,000 steps challenge', 'on a 24 inch screen'],
  ],
  talk: [
    ['listen', 'my human talk', 'I\'m basically a therapist'],
    ['play', 'very serious assistant', 'very serious, very'],
    ['play', 'secret meeting with my human', 'classified'],
    ['play', 'professional assistant', 'actually thinking about snacks'],
  ],
  think: [
    ['play', 'thinking very hard', 'smoke is normal'],
    ['play', 'loading a smart answer', 'please hold...'],
    ['play', 'big brain time', 'brain 98%, RAM 100%'],
  ],
  happy: [
    ['play', 'good mood (rare drop)', 'limited edition'],
    ['play', 'smiling for no reason', 'don\'t ask'],
  ],
  annoyed: [
    ['play', 'being mad (professionally)', 'poked {pokes} times today'],
    ['compete', 'the national sulking finals', 'top seed'],
    ['play', 'the silent treatment', 'HMPH'],
  ],
  shy: [
    ['play', 'not blushing', 'it\'s the lighting'],
    ['play', 'hiding my face', 'd-don\'t look at me!', 'f'],
    ['play', 'acting cool', 'it\'s just hot in here', 'm'],
  ],
  focus: [
    ['play', 'guarding a focus session', 'pings go through me first'],
    ['compete', 'a no-distraction speedrun', 'first to chat loses'],
    ['watch', 'someone actually focus', 'rare footage, do not ping'],
    ['play', 'silent mode', 'talk to us at break time'],
  ],
  break: [
    ['play', 'official break time', 'drink water, that\'s an order'],
    ['compete', 'a race to the fridge', 'ready, set, go!'],
  ],
  away: [
    ['play', 'boss of this desktop', 'the human is gone'],
    ['watch', 'an empty chair', 'riveting'],
    ['play', 'receptionist', 'your message will be read. later.'],
    ['watch', 'the door', 'n-not that I miss anyone'],
  ],
  // What the user is up to, only as a kind (main/presence.js KINDS), never which app, project or title.
  code: [
    ['play', 'rubber duck', 'explain it to me slowly'],
    ['watch', 'a human fight a semicolon', 'the semicolon is winning'],
    ['watch', '"it works on my machine"', 'I live on that machine'],
    ['watch', 'one bug become three', 'nature is beautiful'],
    ['watch', '"this should work"', 'it did not work'],
  ],
  game: [
    ['play', 'backseat gaming', 'LEFT! LEFT! ...oh well'],
    ['watch', '"one more round"', 'it is never one more round'],
    ['compete', 'being the loudest fan', 'it was lag, not skill'],
  ],
  design: [
    ['watch', 'someone move a box 1 pixel', 'for 20 minutes'],
    ['play', 'professional 3D model', 'I am literally a 3D model'],
    ['play', 'art critic', 'make the logo bigger'],
  ],
  meet: [
    ['watch', 'a meeting that could be an email', 'taking zero notes'],
    ['listen', '"you\'re on mute"', 'the anthem of our time'],
    ['play', 'quiet, my human is in a meeting', 'waving from off camera'],
    ['compete', 'a nodding contest', 'nod. nod. nod.'],
    ['play', 'emotional support for a meeting', 'I bite if it runs over'],
  ],
  late: [
    ['watch', 'someone who should be asleep', 'go to bed'],
    ['listen', 'crickets and bad decisions', 'it is very late'],
    ['play', 'staying up together', 'eyes at 5% battery'],
  ],
  morning: [
    ['play', 'morning.exe', 'soul at 12%, loading'],
    ['play', 'human alarm clock', 'up. up. up. up.'],
  ],
  weekend: [
    ['play', 'weekend mode', 'error 404: motivation not found'],
    ['compete', 'a doing-nothing contest', 'the competition is fierce'],
  ],
  counts: [
    ['play', 'poked {pokes} times today', 'I am not a doorbell'],
    ['play', 'awake for {hours} hours', 'send virtual coffee'],
    ['play', 'today: {pokes} pokes, {dances} dances', 'very productive'],
    ['play', 'kidnapped {carries} times today', 'HR will hear about this'],
    ['play', 'day {days} with my human', 'still not paid'],
    ['play', 'level {level} desktop creature', 'no idea what it unlocks'],
    ['play', 'poked {allpokes} times in my life', 'I remember every single one'],
    ['compete', 'beating my poke record', '{best} in one day. please don\'t.'],
    ['play', '{alldances} dances and counting', 'still no record deal'],
    ['play', '{allhours} hours on this taskbar', 'I should get a chair'],
  ],
};
// Something just happened: said once, right then (main/presence.js moment()).
const MOMENTS = {
  focus: [
    ['compete', 'a focus session, and we WON', 'I\'m so proud. s-shut up.'],
    ['play', 'victory lap, focus session done', 'my human did a thing!'],
    ['watch', 'a finished focus session', 'fine, that was impressive'],
  ],
  meet: [
    ['play', 'we survived a meeting', 'barely. send snacks.'],
    ['play', 'meeting over, freedom', 'it was not an email after all'],
    ['compete', 'a meeting, final score', 'us 1, agenda 0'],
  ],
  job: [
    ['play', 'I just finished a big job', 'praise me. n-no, don\'t.'],
    ['play', 'employee of the month', 'there is one employee'],
    ['compete', 'me vs a very long to-do', 'I won. obviously.'],
  ],
  woke: [
    ['play', 'I\'m up, I\'m up', 'who turned the sun on'],
    ['play', 'rebooting after a nap', 'I was only resting my eyes'],
    ['play', 'good morning, whatever time it is', 'five more minutes was a lie'],
  ],
  back: [
    ['watch', 'my human come back', 'n-not that I was waiting!'],
    ['play', 'act normal, they\'re back', 'I did NOT touch anything'],
    ['play', 'welcome home committee', 'members: me'],
  ],
  level: [
    ['play', 'LEVEL UP! level {level} now', 'new skill: standing here'],
    ['play', 'level {level} unlocked', 'nothing changed. I love it.'],
  ],
  record: [
    ['compete', 'a new poke record: {pokes} today', 'this is not an achievement'],
    ['play', 'poked {pokes} times, a new record', 'I want to speak to a manager'],
  ],
};
// What the little face in the corner of her picture says when somebody points at it.
const MOODS = {
  happy: 'Mood: good (don\'t tell anyone)', annoyed: 'Mood: do NOT poke me', shy: 'Mood: d-don\'t look', sleepy: 'Mood: 2% battery',
  busy: 'Mood: thinking, please hold', dancing: 'Mood: this is my song', calm: 'Mood: fine, I guess',
};
// Under a status the user set themself ("pasang status discord: lagi mager"): her comment on it.
const REMARKS = ['their words, not mine', 'I just work here', 'be nice about it', 'source: trust me', 'no further questions', 'I am a witness', 'no comment', 'hmph, if they say so'];
module.exports = { LINES, REMARKS, MOMENTS, MOODS };
