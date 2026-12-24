// What her Discord status says (main/presence.js picks from here). Everybody on Discord can read these, so
// they never hold a name, a title, a message or anything else from the PC: only her own jokes and counts.
// scene -> [verb, details, state]. verb: play | listen | watch | compete ("Playing ...", "Watching ...").
// {pokes} {dances} {naps} {shows} {carries} {hours} are today's counts; a line with one waits until it is 2 or more.
// A 4th entry 'f' or 'm' keeps a line for Hana or Ren.
const LINES = {
  idle: {
    id: [
      ['watch', 'dia kerja dari pojok layar', 'bukan karena peduli ya'],
      ['play', 'patung di atas taskbar', 'udah pro, gak kedip'],
      ['compete', 'lomba diem-dieman', 'lawannya kursor mouse'],
      ['listen', 'suara kipas laptop', 'genre: ambient putus asa'],
      ['play', 'jaga taskbar', 'gaji: nol rupiah'],
      ['watch', 'kursor mondar-mandir', 'plot twist-nya banyak'],
      ['watch', 'tab browser beranak-pinak', 'episode 47'],
      ['play', 'jadi satpam desktop', 'tamu harap lapor'],
      ['compete', 'tatap-tatapan sama Recycle Bin', 'dia kedip duluan'],
      ['play', 'pura-pura sibuk', 'jangan bilang-bilang'],
      ['listen', 'suara keyboard diketik penuh emosi', 'dia lagi kenapa sih'],
      ['play', 'nunggu diajak ngobrol', 'e-eh, gak nunggu kok!', 'f'],
      ['play', 'nunggu disuruh', 'bukan berarti aku mau', 'm'],
    ],
    en: [
      ['watch', 'you scroll past this', 'yes, you. hi.'],
      ['play', 'desktop security guard', 'salary: zero'],
      ['compete', 'a staring contest with the Recycle Bin', 'I am winning'],
      ['watch', 'my human pretend to work', 'very convincing'],
      ['listen', 'the laptop fan suffer', 'lo-fi beats to overheat to'],
      ['play', 'statue on a taskbar', 'it\'s not like I\'m waiting for anyone'],
    ],
  },
  dance: {
    id: [
      ['listen', 'lagu yang cuma aku yang denger', 'jangan direkam!'],
      ['play', 'joget di atas taskbar', 'panggung kecil, bakat besar'],
      ['compete', 'lomba joget tingkat RT', 'peserta: 1, juara: aku'],
      ['play', 'joget ke-{dances} hari ini', 'ini olahraga, bukan gabut'],
    ],
    en: [['play', 'dancing like nobody\'s watching', 'wait, who\'s watching?!'], ['compete', 'a dance battle vs the cursor', 'it has no legs']],
  },
  tv: {
    id: [
      ['watch', 'TV mini dari atas pouf', 'ssst, lagi seru'],
      ['watch', 'nobar gratisan', 'popcorn-nya virtual'],
      ['watch', 'tontonan ke-{shows} hari ini', 'riset. ini namanya riset.'],
      ['watch', 'TV, jangan spoiler', 'yang spoiler aku glitch-in'],
    ],
    en: [['watch', 'TV on a very tiny TV', 'no spoilers or I glitch'], ['watch', 'one more episode', 'said that three episodes ago']],
  },
  bed: {
    id: [['play', 'rebahan profesional', 'bersertifikat'], ['compete', 'cabang olahraga rebahan', 'target: medali emas'], ['play', 'gegoleran di kasur mini', 'lima menit lagi']],
    en: [['play', 'horizontal mode', 'do not rotate'], ['compete', 'the lying down olympics', 'gold medal pending']],
  },
  sleep: {
    id: [
      ['play', 'tidur (mode hemat daya)', 'zzz... jangan di-ping...'],
      ['listen', 'dengkuran sendiri', 'a-aku gak ngorok!'],
      ['play', 'bobo ke-{naps} hari ini', 'namanya juga lagi tumbuh'],
      ['watch', 'mimpi 4K 60 fps', 'tanpa iklan'],
      ['play', 'defrag otak', 'jangan dimatikan...'],
    ],
    en: [['play', 'sleep.exe', 'not responding'], ['watch', 'dreams in 4K', 'no ads'], ['play', 'low power mode', 'zzz... do not poke...']],
  },
  peek: {
    id: [['play', 'petak umpet di pinggir layar', 'kamu gak liat aku'], ['watch', 'kamu dari balik jendela', 'santai, cuma ngintip']],
    en: [['play', 'hide and seek', 'you see nothing'], ['watch', 'from behind a window', 'totally normal behavior']],
  },
  perched: {
    id: [['play', 'nangkring di atas jendela', 'view-nya bagus dari sini'], ['play', 'duduk di atas kerjaan orang', 'literally']],
    en: [['play', 'sitting on someone\'s window', 'literally on top of things']],
  },
  hanging: {
    id: [['play', 'gelantungan di pinggir jendela', 'TOLONG'], ['compete', 'ninja warrior edisi desktop', 'tangan mulai pegel']],
    en: [['compete', 'ninja warrior, desktop edition', 'arms getting tired']],
  },
  carried: {
    id: [['play', 'diangkat-angkat tanpa izin', 'TURUNIN'], ['play', 'naik wahana kursor', 'udah {carries}x hari ini, mual']],
    en: [['play', 'being carried against my will', 'put me DOWN']],
  },
  walk: {
    id: [['play', 'jalan sore di taskbar', '10.000 langkah, layar 24 inci'], ['play', 'mondar-mandir', 'lagi mikir, jangan diganggu'], ['play', 'patroli taskbar', 'situasi aman terkendali']],
    en: [['play', 'taskbar patrol', 'all clear, captain'], ['play', 'walking simulator', 'open world: one taskbar']],
  },
  talk: {
    id: [['play', 'ngobrol sama majikan', 'rahasia dong'], ['listen', 'curhatan majikan', 'aku digaji buat ini? enggak.'], ['play', 'sok jadi asisten serius', 'padahal lagi mikir jajan']],
    en: [['listen', 'my human talk', 'I\'m basically a therapist'], ['play', 'very serious assistant', 'very serious, very']],
  },
  think: {
    id: [['play', 'mikir keras', 'otak 98%, RAM 100%'], ['play', 'loading jawaban pinter', 'mohon tunggu...']],
    en: [['play', 'thinking very hard', 'smoke is normal']],
  },
  happy: {
    id: [['play', 'lagi seneng', 'jangan tanya kenapa'], ['play', 'mode ceria', 'edisi terbatas']],
    en: [['play', 'good mood (rare drop)', 'limited edition']],
  },
  annoyed: {
    id: [['play', 'ngambek', 'dicolek mulu, emang aku bel?'], ['compete', 'kejuaraan ngambek nasional', 'unggulan pertama'], ['play', 'ngambek gara-gara dicolek {pokes}x', 'HMPH']],
    en: [['play', 'being mad (professionally)', 'poked {pokes} times today'], ['compete', 'the national sulking finals', 'top seed']],
  },
  shy: {
    id: [['play', 'salting', 'j-jangan liat ke sini!', 'f'], ['play', 'pura-pura gak salting', 'panas aja ruangannya', 'm']],
    en: [['play', 'not blushing', 'it\'s the lighting'],],
  },
  focus: {
    id: [
      ['compete', 'lomba fokus', 'yang nge-chat duluan kalah'],
      ['watch', 'dia fokus beneran, tumben', 'jangan di-ping dulu ya'],
      ['play', 'jaga orang lagi fokus', 'mau ganggu? lewatin aku dulu'],
      ['play', 'mode senyap', 'ngomongnya nanti pas istirahat'],
    ],
    en: [['play', 'guarding a focus session', 'pings go through me first'], ['compete', 'a no-distraction speedrun', 'first to chat loses']],
  },
  break: {
    id: [['play', 'istirahat resmi', 'minum air, itu perintah'], ['compete', 'adu cepet ke kulkas', 'siap, mulai!']],
    en: [['play', 'official break time', 'drink water, that\'s an order']],
  },
  away: {
    id: [
      ['play', 'jaga lapak, orangnya pergi', 'pesan diterima, dibaca nanti'],
      ['play', 'tuan rumah sementara', 'desktop ini milikku sekarang'],
      ['watch', 'layar kosong', 'dia ke mana sih. b-bukan kangen'],
    ],
    en: [['play', 'boss of this desktop', 'the human is gone'], ['watch', 'an empty chair', 'riveting']],
  },
  // What the user is up to, only as a kind (main/presence.js KINDS), never which app, project or title.
  code: {
    id: [
      ['watch', 'orang ngoding', 'bug-nya nambah, orangnya enggak'],
      ['play', 'bebek karet', 'jelasin kodenya pelan-pelan'],
      ['compete', 'manusia vs titik koma', 'titik koma unggul 3-0'],
      ['watch', '"harusnya jalan sih"', 'gak jalan'],
    ],
    en: [['play', 'rubber duck', 'explain it to me slowly'], ['watch', 'a human fight a semicolon', 'the semicolon is winning'], ['watch', '"it works on my machine"', 'I live on that machine']],
  },
  game: {
    id: [['watch', 'orang main game', 'katanya sih satu ronde lagi'], ['play', 'backseat gamer', 'KIRI! KIRI! ...yah'], ['compete', 'jadi suporter paling berisik', 'kalah gara-gara lag, bukan skill']],
    en: [['play', 'backseat gaming', 'LEFT! LEFT! ...oh well'], ['watch', '"one more round"', 'it is never one more round']],
  },
  design: {
    id: [['watch', 'orang geser objek 1 pixel', 'udah 20 menit'], ['play', 'kritikus seni', 'logonya gedein dikit'], ['play', 'model 3D profesional', 'aku kan emang 3D']],
    en: [['watch', 'someone move a box 1 pixel', 'for 20 minutes'], ['play', 'professional 3D model', 'I am literally a 3D model']],
  },
  late: {
    id: [['watch', 'orang yang harusnya udah tidur', 'aku laporin ya'], ['play', 'begadang bareng', 'mata tinggal 5 watt'], ['listen', 'suara jangkrik dan penyesalan', 'tidur woy']],
    en: [['watch', 'someone who should be asleep', 'go to bed'], ['listen', 'crickets and bad decisions', 'it is very late']],
  },
  morning: {
    id: [['play', 'loading pagi', 'nyawa baru kekumpul 12%'], ['play', 'alarm berjalan', 'bangun, bangun, bangun']],
    en: [['play', 'morning.exe', 'soul at 12%, loading']],
  },
  weekend: {
    id: [['play', 'mode libur', 'error 404: niat kerja'], ['compete', 'lomba gak ngapa-ngapain', 'persaingan ketat']],
    en: [['play', 'weekend mode', 'error 404: motivation not found']],
  },
  counts: {
    id: [
      ['play', 'dicolek {pokes}x hari ini', 'aku bukan bel rumah'],
      ['play', 'statistik: {pokes} colekan, {dances} joget', 'produktif banget kan'],
      ['play', 'hidup {hours} jam nonstop hari ini', 'butuh kopi virtual'],
      ['play', 'diangkat paksa {carries}x hari ini', 'aku laporin ke HRD'],
    ],
    en: [['play', 'poked {pokes} times today', 'I am not a doorbell'], ['play', 'awake for {hours} hours', 'send virtual coffee']],
  },
};
// Under a status the user set themself ("pasang status discord: lagi mager"): her comment on it.
const REMARKS = {
  id: ['kata dia sih gitu', 'aku cuma nyampein ya', 'jangan digangguin dulu', 'percaya aja deh', 'sumber: dia sendiri', 'aku saksinya', 'no comment', 'hmph, terserah dia'],
  en: ['their words, not mine', 'I just work here', 'be nice about it', 'source: trust me', 'no further questions', 'I am a witness'],
};
module.exports = { LINES, REMARKS };
