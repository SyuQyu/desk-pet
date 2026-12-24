# Desk Pet

A 3D anime companion that lives on your Windows desktop. She walks along the taskbar, follows your
cursor with her eyes, falls asleep when you're away, chats in English and Indonesian with a cheerful
tsundere personality, talks out loud with lip-sync, listens through your mic, and can do things on
your PC (open apps and sites, search, media keys, timers, Pomodoro focus sessions) — asking first before anything risky.

Built with Electron, three.js and [@pixiv/three-vrm](https://github.com/pixiv/three-vrm).

## Setup
```
npm install
npm run get-models     # downloads the two default characters (official VRM samples)
npm start
```

### Windows installer
```
npm run dist           # personal: bundles your local models/ and animations/ → dist/Desk-Pet-Setup-<version>.exe
npm run dist:public    # public: no VRM, no FBX (what GitHub Releases ships)
```
The **personal** build bundles whatever is in `models/` and `animations/` on your machine, so keep it to
yourself (Mixamo clips can't be redistributed). The **public** build ships neither: on first run it downloads
the two default VRM samples into `%APPDATA%\Desk Pet\models`, and without clips she uses procedural motion
(Settings shows how to add Mixamo clips to `%APPDATA%\Desk Pet\animations`). Wake-word models
(`models/kws`, Apache 2.0) are in both.

The installed app keeps settings, keys, chat history, memory, habits, Google and Spotify tokens and the WhatsApp session in
`%APPDATA%\Desk Pet`, opens Settings on first run so you can paste your keys, and can start with Windows
(Settings or tray → Start with Windows). Your own models can go in `%APPDATA%\Desk Pet\models\female|male`.
A personal build copies its bundled models and clips there on first run, so later updates keep them.

### Updates
The installed app checks [GitHub Releases](https://github.com/SyuQyu/desk-pet/releases) at start and every
6 hours (Settings → Updates, or tray → Check for updates), downloads in the background, and then she asks
whether to restart now. Say no and it installs the next time you quit. Personal builds update from the same
public releases and keep their models and clips, since those live in `%APPDATA%\Desk Pet`.

Releasing: bump `version` in package.json, commit, then push a tag `v<version>`. The `Release` workflow builds
`dist:public`, fails if any `.vrm`/`.fbx`/`.glb` got in, and uploads the installer, blockmap and `latest.yml`
to a **draft** release. Publishing the draft is what makes installed apps see it. The app isn't code-signed,
so Windows SmartScreen warns on first install. To test an update locally, serve a folder with
`latest.yml` + installer and start the installed app with `PET_UPDATE_URL=http://127.0.0.1:8765/`.

### Keys (`.env`)
Copy `.env.example` to `.env` and fill in what you want to use. Keys stay on your machine.

| Key | What it's for | Cost |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | The brain: chat (Hermes 4), PC commands (DeepSeek) and reading your screen when asked (Gemini 2.5 Flash Lite) | Pay per use, cents per day |
| `GROQ_API_KEY` | The ears: speech-to-text (Whisper) | Free tier |
| `FISH_API_KEY` | Optional nicer voice (Fish Audio) — otherwise free Edge TTS is used | Free tier (`s3-pro-free`) |
| `SPOTIFY_CLIENT_ID` | Optional Spotify control, from your own Spotify developer app (see [Spotify](#spotify-spotifyjs-optional)); no secret needed | Free (playback control needs Premium) |
| `MONID_API_KEY` | Optional TikTok search, summaries, comments and profiles ([Monid](https://app.monid.ai/access/api-keys)) | Free tier (50 lookups/hour, 200/day) |
| `DISCORD_BOT_TOKEN` | Optional: chat with her from your phone through your own private Discord bot (see Discord below) | Free |

Without any key she still runs, reacts, and handles simple commands like "open chrome".

### Animations (Mixamo)
Motion-capture clips can't be redistributed, so download them yourself from [mixamo.com](https://www.mixamo.com)
(free Adobe account) on any character, **FBX Binary, 30 fps, Without Skin**, and save them as:

| File | Mixamo animation (search term → description) | Used for |
| --- | --- | --- |
| `animations/idle.fbx` | Breathing Idle | standing around |
| `animations/walk.fbx` | Walking (tick **In Place**) | walking along the taskbar |
| `animations/wave.fbx` | Waving | greetings |
| `animations/talk.fbx` | Talking | while she speaks |
| `animations/happy.fbx` | Happy Idle | happy |
| `animations/annoyed.fbx` | Annoyed Head Shake | annoyed |
| `animations/sleep.fbx` | Kneeling Idle ("Kneeling Idle") | dozing off (head nods on top) |
| `animations/perch.fbx` | Sitting ("Little Girl Sitting On A Bench Swinging Her Legs") | sitting on a window's title bar |
| `animations/hop.fbx` | Jump ("Jump In Place") | hopping onto / off a window |
| `animations/drag.fbx` | Falling Idle ("Mid-Air Falling Idle") | dangling while you drag her |
| `animations/land.fbx` | Falling To Landing | landing after you let go |
| `animations/stretch.fbx` | Arm Stretching | idle fidget |
| `animations/lookaround.fbx` | Looking Around ("Idle Stand Looking Around") | idle fidget |
| `animations/yawn.fbx` | Yawn | idle fidget (likelier when you've gone quiet) |
| `animations/thinking.fbx` | Thinking ("Thinking While Standing") | waiting for the AI's reply |

They're retargeted onto any VRM model at runtime (`src/mixamo-vrm.js`). Any other clip named after a mode
or emotion (`sad.fbx`, `shy.fbx` ...) is picked up too. Missing clips are skipped (she stands on the title bar
instead of sitting, hops procedurally, and so on); without any clips she uses simple procedural motion.

### More moves (Bandai Namco motion dataset)
Dances, waves, bows, cheers and so on come from the
[Bandai Namco Research Motiondataset](https://github.com/BandaiNamcoResearchInc/Bandai-Namco-Research-Motiondataset)
(dataset 1, CC BY-NC 4.0: personal, non-commercial use; not shipped here). Download its `.bvh` files into a folder and run:

```bash
python tools/bvh_to_clip.py <folder with the .bvh files> animations tools/clips.json   # needs numpy
```

`tools/clips.json` says which piece of which recording becomes which clip. `dance.female` / `dance.male` belong to one
character, a plain name (`shy`) to both, and `dance2`, `dance3` are other versions she picks from. She does them on
her own now and then, or when asked ("joget dong", "dance for me", "dadah").

## Using her
- Drag to move (she dangles, then drops onto the taskbar when you let go). Click to poke. **Double-click or Ctrl+Alt+H to chat**, Esc closes.
- On a shared (office) calendar she can stick to your own events: "di kalender CRHT aku cuma PD sama AIT, dan yang
  mulai setengah 9 aku wajib ikut". Answers, reminders, the briefing and clash warnings all follow it.
- When an answer takes more than a second she says so first ("Bentar, aku cek jadwal kamu dulu ya."), the real
  answer follows, and on long jobs she lets you hear from her every fifteen seconds (`ack.js`).
- She starts talking as soon as the first sentence of her reply is written: the reply streams in and
  each sentence is voiced while the next one is still being written and synthesized. **Esc** stops
  her mid-sentence (a second Esc closes the chat), a new message interrupts her, and turning
  "Speak replies out loud" off silences her at once and shows the rest as text.
- **Ctrl+Alt+Space** (or the mic button) to talk; she stops listening when you go quiet.
- **Ctrl+Alt+C** after copying some text: Translate / Summarize / Explain / Fix (see [Clipboard helper](#clipboard-helper-clipboardjs)).
- Empty space around her is click-through.
- **Call her by name** ("Hana, buka YouTube") — with the Groq key she listens for her name and stays quiet otherwise.
  Her name is spotted on this PC; only what you say with it goes to Groq (see [Wake word](#wake-word)).
- She climbs onto the window you're using, and now and then pulls a prank: switches your browser tab,
  tugs a window toward her, or borrows the mouse pointer. Never in fullscreen; turn it down in Settings.
- **Things she does on the desktop** (`src/pet/activities.js`, `main/activities.js`), on her own or when you ask:
  - *Watch TV* ("nonton tv yuk"): with a YouTube/Netflix/VLC… window open she hops beside it, sits on her pouf
    and watches it with you; otherwise she puts out her own tiny TV. Her reactions only show in the bubble,
    she never talks over the video. She joins in by herself when you've gone still in front of a video.
  - *Bed* ("tiduran dong", "tidur sana"): she lies down on her bed. When you're away she dozes off there and
    gets up when you come back.
  - *Peek* ("ngintip dong", "ngintip dari atas", "intip dari balik jendela"): from a bottom corner of the screen,
    upside down from the top edge, or from behind the side of a window (she moves with it). Move the mouse onto
    her and she's caught.
  - *Sit on a window* ("duduk di atas jendela"): she sits on its title bar and rides along when you drag it.
  - *Laptop, phone, PC* ("main laptop yuk", "main hp dong", "main game dong"): sits down and types on a laptop, scrolls on
    a phone, or puts on headphones and plays a little game at a desk. Also now and then without being asked.
  - *Book, coffee, popcorn, guitar, music* ("baca buku dong", "ngopi yuk", "ngemil yuk", "main gitar dong", "dengerin musik yuk"):
    she turns pages, sips, munches, strums (no sound), or puts her headphones on and sways.
  - *Joins in with you* (`main/around.js`, Settings → Behavior): you code, she opens her laptop too; a song on Spotify, she puts
    her headphones on; in a call she makes no sound and does nothing lively; after eleven she changes into pajamas and asks you to
    sleep. Only the kind of app is used, on this PC.
  - *The other one comes over* ("panggil Ren dong", "suruh Ren pulang", or the tray menu; `main/friend.js`, `src/pet/duo.js`): Hana and
    Ren side by side for a quarter of an hour. They talk and tease each other, sit down together and watch the same video. The
    talks are written out (`src/pet/duo-lines.js`), so no AI is used, but a second character is drawn: Settings → Behavior turns it off,
    or lets them drop by unasked.
  - *Clothes* ("ganti baju dong", "pake piyama", "pake baju santa"): seven outfits for each character, painted onto the
    model's own clothes (`src/pet/outfits.js`), so nothing is downloaded. Remembered per character; "auto" (or Settings →
    Character → Clothes) picks another one each day and pajamas at night. Works on VRoid-style models.
  - *Glitch* ("glitch dong"): a digital flicker, also now and then when she's flustered.
  - "bangun" / "udahan" stops whatever she's doing. A poke gets a reaction; picking her up ends it.
  - Nicer props: `scripts/make-props.py` builds a rounded TV, bed and pouf in Blender (headless, no downloads) into
    `models/props/`: `"C:/Program Files/Blender Foundation/Blender 5.0/blender.exe" -b --factory-startup --python
    scripts/make-props.py -- models/props`. Any `tv.glb`, `bed.glb` or `pouf.glb` there (yours, or e.g. a Sketchfab
    model; check its licence) is scaled to fit and replaces the built-in one; a mesh named `Screen` plays her cartoon.
    Not committed.
- **Tray → Settings…** for character, personality, voice (with a sample button), wake word, roaming,
  mischief, sleep time, performance, morning briefing, AI models and keys.
- **Light on your PC.** She is drawn at full speed (60 fps) only while she moves: walking, talking, a gesture,
  being dragged, turning to the cursor. Standing still she drops to 30 fps, asleep to 20, and nothing is drawn
  while she's hidden from the tray or a fullscreen game/video is in front (unless she's talking). Settings →
  **Performance**: *Smooth* (always 30 fps, full resolution), *Balanced* (default), *Battery saver* (24/10/4 fps,
  no anti-aliasing). On a laptop running on battery, Balanced switches to Battery saver by itself.
- **Every morning** she tells you the weather, reminders and unread WhatsApp ("briefing dong" for it any time).

### Wake word
Settings → Listening → **Hearing her name** picks how she notices you calling her:

- **Private (on this PC)**, the default: a small keyword-spotting model
  ([sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), streaming zipformer trained on GigaSpeech, 3.3M
  parameters, `models/kws/`) runs in its own background process and only ever sees speech (a level
  detector in the pet window passes it each bit of speech with half a second before it). When it hears a
  wake name, that one bit of speech goes to Groq to read the command; everything else stays on your PC and is
  thrown away. Just the name ("Hana?") isn't sent at all: she asks "Hm? Apa?" and listens for the command. In
  silence it uses no CPU; while someone talks it takes about 2% of one core (~150 MB of memory).
- **Accurate (cloud)**: every bit of speech goes to Groq and the transcript is searched for her name, as
  before. Catches more ways of saying the name, but uses Groq calls all day. Also used if the local model fails to load.

The log counts it: `[wake] speech segments 9, name heard on this PC 1, sent to Groq 1`.

**Adding names.** Put them in Settings → **Answers to** (or `wakeNames` in `config.json`), as plain text:
`hana, hanna, hannah`. The model is English and spells names into its own sound pieces (`kws.js`), so any
name in Latin letters works, and adding how it's commonly spelled helps (Hannah, Hanna). Names that only the
local model should listen for (a sound-alike you wouldn't want matched in a transcript) go in the
character's `wakeSounds`, e.g. `["ran"]` for Ren. Two-syllable names work much better than one: on test
audio it caught "Hana" 9 times out of 10 with no false alarms in ordinary Indonesian and English, but "Ren"
only about half the time; for a short name, use Accurate (cloud). `wake.kwsThreshold` (default 0.2, lower =
hears more) and `wake.kwsBoost` (1.5) tune it. Sound-alikes ("Hanukkah") can wake the model; the transcript
then has to contain the name, so they cost one Groq call and nothing happens.

### WhatsApp (optional)
Settings → WhatsApp → **Connect WhatsApp**, then scan the QR from your phone (Linked devices). Uses
[whatsapp-web.js](https://wwebjs.dev) with your installed Chrome/Edge — unofficial, so WhatsApp could restrict
a number that behaves like a bot. When a message comes in she tells you who wrote what and suggests a reply
written as you; it's sent only if you click Yes (90 s, else skipped). You can also say "ada WA masuk?" or
"WA mama bilang aku pulang jam 7" (asks first). Contacts you list under auto-reply get answered without asking.
The login session is stored in `wa-session/` (never commit it).

### Discord: chat from your phone (`discord.js`, optional)
Talk to her from anywhere through your own private Discord bot: same personality, memory and tools as typing
on the PC. She answers **only you**; anyone else who DMs the bot gets no reply at all.
**The bot runs inside Desk Pet, so it's offline while the app is closed** (or the PC is asleep/off).

Setup (once, about 3 minutes):
1. [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** (e.g. "Hana").
2. **Installation** → Install Link **None** → Save. **Bot** → turn **Public Bot** off. Leave the Privileged
   Gateway Intents off; she only reads DMs, which need none.
3. **Bot → Reset Token**, paste it in Settings → Discord → Bot token, click **Connect bot**
   (or put `DISCORD_BOT_TOKEN=` in `.env`). Keep the token secret; if it leaks, reset it.
4. **Add bot to my server** (in Settings) and pick a server you own: Discord only lets you DM a bot you share a
   server with. Make an empty server if you like; she ignores servers.
5. Click the bot in that server → **Message**, and send the pairing code Settings shows ("DM the bot this
   code", good for 30 minutes, 5 wrong tries and it's replaced). Settings then says *paired with @you*.
   **Unpair** in Settings to hand it to another account.

How it behaves:
- Your DM goes through `brain.chat` like typed chat; the reply comes back as a DM. On the PC she shows a small
  line ("Pandu chatted from Discord"), except during focus mode.
- Anything that would ask Yes/No on the PC (close app, lock, power, WhatsApp send, …) asks with **Yes / No
  buttons in Discord** instead. No answer within 60 s = no.
- **Let her control the PC from Discord** (on by default) turns apps, sites, media keys, close/lock/power on or
  off for Discord in one go. **Let her look at my screen from Discord** (also covers reading the PC clipboard) is off by default.
- A timer you set from Discord ("ingetin aku 2 menit lagi minum") rings on the PC **and** comes as a DM. With
  **DM me reminders while I'm away** on, timers set on the PC and meeting reminders also come as a DM once
  nobody has touched the PC for N minutes (default 10).
- The bot reconnects by itself after a drop (and retries with back-off when there's no internet at start).
  Only the `DirectMessages` intent is used. The owner's Discord user ID is saved in `config.json` → `discord`.

### Two brains, people and files
- **Hard questions** (several steps, planning, comparing) go to a stronger model (`ai.smartModel` in `config.json`, default
  `anthropic/claude-haiku-5.5`, `""` turns it off); everything else stays on the cheap ones. Once the daily cap is reached only
  the cheap ones are used.
- **People** (`people.js`): a short note per person from WhatsApp, mail and the calendar: who they are and what was promised.
  Ask "aku janji apa aja ke Rina?". Kept in `data/people.json`; "lupain catatan soal Rina" removes one.
- **Files from your phone** (`pcfiles.js`): "kirimin CV-ku yang terbaru" in Discord sends a file from the PC, or reads it to
  answer a question. Only from folders you add in Settings → Connections; key, password and settings files are always refused.
- **Exam**: `node scripts/exam.js` asks the real models about sixty things in a made-up world and scores what she does. It costs
  around $0.25 and is not part of `npm test`.

### Her on your Discord profile (`main/presence.js`, optional)
Turn on **Show her on my Discord profile** (tray, or Settings → Connections) and she becomes your Discord activity while the
Discord app is open on the PC: "Watching TV on a very tiny TV", "Competing in a staring contest with the Recycle Bin". It
follows what she is really doing (dancing, napping, being carried, guarding your focus session), counts how often she was
poked today and since the first day (she even has a level), and changes by itself every minute or so, with a moving picture of her. Her lines there are always
in English, whatever she speaks with you. It uses Discord's normal Rich Presence
on this PC (like games do), with your bot's application; your account is not logged in anywhere.

- "Pasang status discord: lagi mager" shows your own words for 6 hours (or as long as you say) with her comment under them;
  "hapus status discord-ku" takes them away, "ganti status discord-nya" brings another line, "matiin status discord" hides her.
- Something just happened? She says so: a focus session you finished, a meeting that is over, a long job she is done with, you
  coming back, a new poke record, a level up. The picture fits: her room is light by day and dark at night, and she codes, games,
  paints, reads or sits in a call there. A little face in the corner shows her mood.
- **New jokes every day** (on by default): once a day the AI writes about 25 new lines (`main/presence-daily.js`, about $0.004). It
  is told nothing about you, every line has to pass a word filter, and a second AI call throws out whatever is off.
- **Button to her page on GitHub** (off by default): "Meet Hana" under your status. Others see it, you don't: Discord hides it from you.
- Everyone who can see your profile can read it, so it only ever holds lines from `main/presence-lines.js`, those daily ones,
  counts and words you asked for. About you it knows at most a kind (coding, gaming, designing, in a meeting: from your calendar or
  while she records one, never which), and that can be turned off too.
- Nothing shows? In Discord: User Settings → Activity Privacy → share your activity.

### Memory (`memory.js`)
She remembers short facts about you across restarts: your name, likes and dislikes, allergies, people in your
life, projects, deadlines and routines. When something you say sounds personal (or every few turns) the cheap
tool model is asked for new, changed or contradicted facts as JSON, which are merged (duplicates folded,
changes updated in place, contradicted facts dropped, capped at `memory.maxFacts`, default 80). The ones that
matter for what you just said go into her prompt. You can also say **"inget ya, aku alergi udang"**,
**"lupain soal itu"** or **"kamu inget apa tentang aku?"**. Settings → Memory lists every fact with a delete
button, a *Forget everything* button and an on/off switch. Facts live only in `data/memory.json` on your
computer, shared by both characters (they're about you, not about her).

### Learning your habits (`habits.js`, opt-in, off by default)
Turn it on in Settings → Learning. Every 30 seconds she looks at the window in front and appends one line to
`data/habits/<day>.jsonl` (a day runs 04:00 to 04:00):

```json
{"t":"14:03:30","p":"code","c":"work"}
```

That is all that is stored: the clock time, the process name and a rough category (work, browsing, games, chat,
media, other). Window titles are read only to skip ignored windows and to tell YouTube from other browsing; they
are never written down. Nothing is recorded while you're away (5+ min without input), for her own window, or for
anything matching `learning.ignoreWindowsMatching` in `config.json` (bank, password managers, Incognito/InPrivate
by default; matched against process name and title). Files older than 30 days are deleted, nothing leaves your
computer, and Settings has **See my data** (opens the folder) and **Delete my data**.

From those files she builds a small profile: when you usually start and stop, your main apps in the morning,
afternoon, evening and after midnight, long sessions without a break, and the work app you open first on
weekday mornings. Ask **"kamu tau kebiasaan aku apa?"** to hear it. With *Let her nudge me* on she also says
something, in character, after 3 hours of gaming, after 2 hours at the screen without a break, late at night
(past 00:30, or later if you're usually up later), or when your usual work app isn't open yet in the morning
(she offers to open it and waits for your yes). At most one nudge per 45 minutes and four a day.

### Morning briefing (`briefing.js`)
The first time you're at the PC each day (any input, after 05:00 by default) she wakes up, waves and gives you a
short spoken summary: the date and a greeting for the time of day, the weather for your city, today's
reminders, unread WhatsApp (count and who from, when connected), and your habits if Learning is on. The chat
model turns those facts into 2-4 sentences in character, in the language you talk to her in (or the one you
pick); without an OpenRouter key she reads a plain template. Ask any time with **"Hana, briefing dong"**,
**"what's my day?"** or **"hari ini ada apa?"**. Settings → Morning briefing: on/off, the hour, the city and the
language, plus *Brief me now*. Weather comes from [Open-Meteo](https://open-meteo.com) (free, no account; only
the city name is sent). The last briefed date is kept in `data/briefing.json`.

Each part is a section, skipped quietly when it has nothing to say. Another module can add one without editing
`briefing.js`:

```js
require('./briefing').registerSection('calendar', async ({ lang, now }) => 'Calendar: 10:00 design review.');
```

A section returns a plain English fact (the AI rewords it) or `{ text, en, id }` with ready-made lines for the
template, or `null` to stay out. `calendar` is reserved for a Google Calendar module.

### Focus mode (`focus.js`)
A Pomodoro buddy. Say **"Hana, fokus 25 menit"**, **"mode fokus"** or **"focus for 50 min"** (works without an AI
key), or use **tray → Focus**. While you focus she stands still and quiet: no walking, climbing, pranks, habit
nudges or unprompted lines, and she only glances at the cursor. A small ring by her feet fills up and shows the
minutes left (blossom while focusing, teal on a break). WhatsApp messages are held and summarized when the break
starts ("pas kamu fokus ada WA dari Budi (2), Mama"), then go through the usual reply flow; contacts on the
*always get through* list reach you right away. If a distraction (Steam, Discord, YouTube … matched on the app or
window title) comes to the front she teases you, at most once every 3 minutes.

When a session ends she cheers, says how many you've done today ("udah 3 sesi hari ini, lumayan… bukan berarti
aku bangga ya") and suggests a break: 5 minutes, or 15 after every 4th session. When the break is over she asks
whether to go again, or starts the next one by herself if *auto-start* is on. "Udahan fokusnya" or tray → Stop
focus ends it early (not counted). Settings → Focus has the durations, auto-start, the distraction tease and its
list, and the let-through contacts. Today's count is kept in `data/focus.json`.

### Looking at your screen (`screen.js`)
Ask her about what you're looking at: **"Hana, ini error apa?"**, **"what am I looking at?"**, **"rangkumin
halaman ini"**, **"jelasin error ini"**, or just **"Hana, ini apa?"**. She grabs the window you were last in (her own chat box doesn't count),
shows *Looking…* in her bubble, and answers in character in a sentence or two. Press **Explain more** under the
answer (or say "explain more" / "jelasin lagi") for the longer version: what it means and how to fix it, or a
fuller summary. Only "lihat seluruh layar" / "my whole screen" / "layar penuh" captures the whole display; anything
else ("apa di layarku?") is just the window you're in, and the AI can't widen it by itself.

What is sent where, and what isn't:
- **Only on request.** She looks only when your message asks her to (phrases like the ones above); nothing is
  captured in the background, and the AI can't decide to look on its own.
- **Sent:** one JPEG (at most 1280 px on the long side) of that window or display, your question, the window's
  title and app name, to **OpenRouter**, which passes it to the vision model in Settings → AI →
  *Screen-reading model* (default `google/gemini-2.5-flash-lite`, so Google processes it). Use an OpenRouter
  model or provider you're comfortable with for that.
- **Never stored.** The screenshot only lives in memory for the request; it is never written to disk. Her answer
  goes into the chat history like any other reply, but not into long-term memory.
- **Her own windows** are hidden from the capture (Windows' exclude-from-capture flag), so she isn't in it.
- **Private windows are refused.** If the window, or for a whole-screen look any visible window, matches
  `learning.ignoreWindowsMatching` (bank, password managers, Incognito, InPrivate, Private Browsing, `.env`,
  `credentials`, `id_rsa`, `.pem` …) or the built-in secret list (`secretguard.js`: `.env*` files except
  `.env.example`, credentials files, SSH/PEM/PFX/KeePass key files, `secrets.*`, `.npmrc`/`.netrc`/`.aws/`,
  password managers and authenticators, "API keys" / "access tokens" pages), she says no and captures nothing.
  This also covers a terminal or editor whose title shows such a file. Chrome's Incognito windows don't say so
  in their title; close or minimize them before asking about the whole screen.
- **Keys are blacked out before anything leaves the PC.** The capture is read with Windows' built-in on-device OCR
  (`Windows.Media.Ocr`, no download, nothing sent) at full resolution, and anything that looks like a key or
  token is painted black in the image before it is encoded and sent: OpenAI/OpenRouter `sk-…`, Groq `gsk_…`,
  Google `AIza…` / `GOCSPX-…` / `ya29.…`, GitHub `ghp_…` / `github_pat_…`, AWS `AKIA…`, Slack, Hugging Face,
  Stripe, JWTs, any `…KEY=` / `TOKEN=` / `SECRET=` / `PASSWORD:` value, and long hex/base64 strings. Her
  answer then says she blacked something out. A whole secrets file (several keys at once) or a private key
  block is refused outright, not sent even redacted. If OCR isn't available she refuses instead of sending
  unchecked. It takes about 120–150 ms for a window and 200–300 ms for a full 1080p screen of text.
- **What it can't catch:** OCR reads screen text, not every pixel: a key in tiny or blurred text, rotated, in
  an image, or split over lines may be missed. The black-out is a safety net; still close secret files before
  asking about the whole screen.
- **Logged locally:** every refusal or black-out adds one line to `data/privacy.log` (time, why, what kind of
  secret, the app name), never the text, the title or the image, so you can see it worked.

### Clipboard helper (`clipboard.js`)
Copy some text, then say or type **"Hana, terjemahin"**, **"rangkumin ini"**, **"jelasin"**, **"benerin grammar-nya"**
or **"translate this to English"**, or press **Ctrl+Alt+C** (`clipboardHotkey` in `config.json`, also in the tray menu)
and pick **Translate / Summarize / Explain / Fix** in her bubble.
- **Read only when you ask.** The clipboard is read when you make one of those requests or press the hotkey, never
  polled. At most 6,000 characters are sent; longer text is cut at a sentence end and she says so.
- **Secrets stay on the PC.** The copied text goes through `secretguard.js`'s key patterns first (API keys, GitHub/AWS/
  Slack/Stripe tokens, JWTs, private keys, `password: …` lines, a lone password-looking word). If it matches she
  refuses in character, nothing is sent, and `data/privacy.log` gets one line (what kind, the length, never the text).
- **Translate** goes Indonesian ↔ English by the text's language; name another target ("ke bahasa Jepang",
  "to Korean"). **Fix** corrects grammar and spelling in the text's own language.
- **Short results** (one line, up to 140 characters) are said in the bubble. **Long ones** (a translated paragraph,
  fixed text) are copied back to the clipboard ("udah aku copy ya") after a Yes/No, since that replaces what you had;
  say "copy-in" / "and copy it" to skip the question. Summaries and explanations are always said, in character.
- One cheap call on the PC-control model (`ai.toolModel`), logged under **Clipboard** in Settings → AI cost.
  Requests about a page, the screen, a video, email or chat still go to those features ("rangkumin halaman ini" is a
  screen look); "jelasin kenapa langit biru" is a normal question.

### Google Calendar & Gmail (`google.js`, `gwrite.js`, optional)
Ask "besok ada meeting apa?", "jadwal hari Jumat?" or "ada email penting?", and she speaks up about 10 minutes
before each timed event (Settings → Google, also during focus mode: a meeting beats a Pomodoro). The morning
briefing gets today's calendar too. Besides reading, the login allows
`calendar.events` and `gmail.compose`: events are changed and mail is sent only after your Yes (see `gwrite.js` below);
an older read-only login keeps working for reading. Mail is read as sender, subject and Gmail's short preview, never stored.
**Private mail stays private** (on by default): mail that looks like OTP/verification codes, passwords and sign-in
alerts, banking and e-wallets, payments and bills, health results or ID documents is skipped before anything reaches
the AI; she only says how many were hidden. Numbers, email addresses and links in the rest are masked. Add your own
senders, mailing lists or words under Settings → "Also hide mail with" (e.g. `eesel.app` hides a whole work
Google Group); that list is checked against sender, recipient, list, subject and preview. Meeting links in calendar
locations (Zoom passwords included) are replaced by "Zoom"/"link" before the AI sees them.

You need your own OAuth client (free, once, about 5 minutes):
1. Open [console.cloud.google.com/projectcreate](https://console.cloud.google.com/projectcreate) and create a project, e.g. "Desk Pet".
2. In that project enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
   and the [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) (click **Enable** on each).
3. [Google Auth Platform](https://console.cloud.google.com/auth/overview) → **Get started**: app name "Desk Pet", your email as
   support email → Audience **External** → your email as contact → agree → **Create**.
4. **Audience** → Test users → **Add users** → your Gmail address → Save.
5. **Clients** → **Create client** → Application type **Desktop app** → Create. Copy the **Client ID** and **Client secret**.
6. Desk Pet: Settings → Google Calendar & Gmail → paste both → **Connect Google**. Your browser opens; pick your
   account, click **Continue** on "Google hasn't verified this app" (it's your own app) and allow the permissions.

The login is kept in `data/google-token.json` (in `%APPDATA%\Desk Pet` when installed; never commit it) and refreshed
by itself. While the app is in "Testing", Google ends the login after 7 days and she asks you to reconnect;
Audience → **Publish app**, then connecting once more, stops that. **Disconnect** revokes the login at Google and deletes the file.

### Spotify (`spotify.js`, optional)
"Puterin lagu yang santai", "play some lofi", "puterin playlist gym", "lagu apa ini?", "skip", "ulang yang tadi",
"kecilin volume", "volume 30", "simpan lagu ini". Mood words (santai, lofi, semangat, galau, fokus/kerja, tidur,
romantis, happy, jazz, anime) look for one of **your** playlists with a matching name first, then a Spotify
playlist; a song or artist name plays that song plus a few close matches. Short commands ("skip", "lagu apa ini",
"kecilin volume", "simpan lagu ini", "pause musiknya") work without the AI. If nothing is playing anywhere she
starts the desktop app (`spotify:`) and plays there; she prefers the device named after this PC.

**Without connecting, or on Spotify Free** (Spotify only lets apps control playback for Premium): skip, pause and
volume use the Windows media keys, "lagu apa ini?" is read from the Spotify window title, and a request to play
something opens it (or a `spotify:search:` for it) in the app for you to press play. She says so once per run.

Connect it once (about 3 minutes):
1. [Spotify developer dashboard](https://developer.spotify.com/dashboard) → log in (verify your email if it asks)
   → **Create app**: name "Desk Pet", any description, Redirect URI exactly `http://127.0.0.1:8974/callback`
   → **Add**, tick Web API if it asks, accept the terms → **Save**.
2. Copy the **Client ID** (the secret isn't used: login is PKCE).
3. Desk Pet: Settings → Spotify → paste it → **Connect Spotify** → **Agree** in the browser.

Permissions asked: read what's playing and your devices, control playback, read your private playlists, save
songs to Liked Songs. The login is kept in `data/spotify-token.json` (never commit it)
and refreshed by itself; Spotify's refresh tokens for personal apps last 180 days, then she asks you to
reconnect. **Disconnect** deletes the file (also remove the app at
[spotify.com/account/apps](https://www.spotify.com/account/apps/) if you like). Port 8974 busy? Set
`SPOTIFY_REDIRECT_PORT` in `.env` and register that redirect URI instead.

Settings → Spotify → **Offer music when a focus session starts**: when a Pomodoro starts she asks, then plays your
**Focus playlist** (one of yours, by name) or a focus playlist.

### TikTok (optional)
With a Monid key (Settings → Keys → Monid, or `MONID_API_KEY` in `.env`) she can look things up on TikTok:
"Hana, cariin video TikTok resep mie viral" (she names the top 3 by title, creator and views), then
"buka yang nomor 2", "rangkumin yang nomor 2" (summary of what's said in it), "komennya pada bilang apa?",
or "cek profil tiktok nasa". You can also paste a TikTok link. Code in `tiktok.js`.
This goes through [Monid](https://monid.ai)'s free TikTok endpoints (provider `sft`, `/free/tiktok/*`), **not an
official TikTok API**, so results are best effort. Only free calls are made (`maxCost: 0`); the free tier
allows 50 lookups an hour and 200 a day, and she tells you when it's used up.

### What her AI costs (`usage.js`)
Every OpenRouter call (chat, PC control, memory notes, WhatsApp drafts, briefing, screen look, TikTok, clipboard) goes
through `usage.js`, which records the model, tokens and cost in `data/usage/<date>.json`, grouped by feature.
The cost is the one OpenRouter reports for that call (`usage.cost`, the same number as `total_cost` on its
generation page); if a reply has none, for example a stream you cut off, it is estimated from OpenRouter's
price list (`/api/v1/models`, fetched once a day into `data/usage/prices.json`) and marked `est`.

Settings → **AI cost** shows today, this week (since Monday) and this month, a small per-feature table, and:
- **Daily cap** (US$, default 0.50, 0 = no cap). At 80% she mentions it once, in character. Past the cap,
  chat and the briefing switch to the **cheaper chat model** (default `google/gemini-2.5-flash-lite`,
  $0.10 / $0.40 per million tokens against $1 / $3 for Hermes 4 405B), and memory notes, WhatsApp reply drafts
  and screen looks pause until midnight; she says so when one is skipped (memory skips only show in the log).
  PC control keeps its own model, which is already cheap.

Ask her **"habis berapa hari ini?"**, **"kemarin habis berapa?"** or **"how much did you cost this week?"** and
the `get_ai_cost` tool answers from the logs.

### PC actions (`actions.js`)
Works without an AI key: "open chrome", "buka youtube", "buka folder downloads", "cari resep rendang",
"search lofi on youtube", "open github.com". With a key the AI also handles free-form requests
("putar lagu berikutnya", "ingetin aku 10 menit lagi minum", "kunci PC").
The AI can only use the tools defined in `actions.js` — never a shell. Closing apps, locking and
shutdown/restart show Yes/No in her speech bubble first (no answer in 30 s = no); from Discord, as buttons in the DM.

## An assistant that knows you (`agent.js`, `wapersona.js`)

In server mode she works for you, she doesn't only answer:

- **Jobs with several steps** in one sentence: "besok ada apa aja, ada email penting ga, sekalian fokus 50 menit".
- **She learns who you are.** Every night the day's notes become a short profile (work, people, what's going on, how
  you like things), facts and to-dos. "Kamu tau apa soal aku?" shows it, "lupain ..." removes a fact.
- **To-do list** for you and for her: "jumat depan aku bayar kos", "besok jam 9 cek berita AI terus rangkumin".
- **She speaks up by herself**, 08:00-22:00 and at most five times a day: a clash, a changed deadline, somebody waiting.
  Nothing new means no message and no AI call. "Jangan ganggu dulu" turns it off. `config.agent` =
  `{ enabled, from, to, maxPerDay, gapMinutes }`.
- **WhatsApp replies the way you type.** Your habits are measured from your own messages, the closest real answers you
  gave are the examples, and each contact gets a small profile. In Discord a draft has **Kirim / Ubah / Nggak**; what
  you change, or answer yourself instead, teaches her. "Balesin chat X", "kalo bales bos pake bahasa formal".
- **What only you know she doesn't make up** (where you are, whether you're coming, money): she stalls, tells you, and
  never sends that by herself, not even to people on the auto-reply list.

Mail and WhatsApp text can make her tell you something, never do something. The notes, profile and style samples are
kept in the server's database; what one reply needs is sent to the AI model through OpenRouter.

### In your own words (`intent.js`)

You don't have to know commands. What the keyword lists don't recognise is read by a small, fast model that decides
whether something has to be done and where; plain talk doesn't wait for it.

### Her own computer (`box.js`, `browse.js`, `jobs.js`, server mode)

She has a sandboxed Linux box on the server (`server/box/setup.sh`) and a browser that is signed in to nothing.
"Coba di vm kamu bikin program tebak angka" or "servermu sisa memorinya berapa": she writes the script herself, runs it
and fixes it when it fails. One Yes covers one request; after she has read your mail or chats in the same request, every
script is shown first. "Riset kompetitor hotel halal di Jepang terus jadiin dokumen" is a long job: she works on it in the
background (at most 45 steps or an hour, and never past the daily AI budget) and sends the result with its files to
Discord. "Udah sampe mana?", "batalin tugasnya" and "lanjutin tugasnya" work too. The box can't reach your files,
accounts or keys.

### Changing the calendar and writing mail (`gwrite.js`)

"Masukin futsal jumat jam 7", "pindahin ke jam 8", "bikinin email ke Pak Andi izin gak masuk besok". Events in your own
calendar are changed only after a Yes that shows exactly what will happen. A mail is first a draft in Gmail; it is sent
only after a Yes that shows the address, subject and text, and not if the draft was changed in the meantime.

### Voice notes, files, searching, rules, watching pages, minutes

- **Voice notes** (`voice.js`, `whatsapp.js`, `discord.js`): a voice message to her in Discord counts as typing. Voice notes
  in WhatsApp are written out when they matter (someone she tells you about, a chat you ask about, a reply she drafts);
  long ones come with the gist. The sound goes to Groq to be turned into text and isn't kept.
- **Files** (`files.js`, server mode): send a PDF, Word, Excel, PowerPoint, CSV, text or zip file in Discord, then "rangkum"
  or "benerin tabelnya". They are opened only inside her sandbox and removed after 14 days.
- **Search everywhere** (`lookup.js`): "Andi bilang apa soal invoice minggu lalu?" looks in WhatsApp, mail, the calendar,
  notes and minutes at once, and says so when one of them couldn't be searched.
- **Rules** (`rules.js`): correct her once ("jangan gitu lagi", "mulai sekarang jawabnya pendek aja") and it stays. "Aturanku
  apa aja?", "hapus aturan nomor 2", or Settings → Privacy & memory.
- **Closeness** (`bond.js`): from "just getting to know each other" to "partners in everything", slowly, by talking. It changes how
  open she is, never what she may do. Inside jokes and moments worth keeping are picked up along with memory. "Kita udah sedeket apa?",
  "inside joke kita apa aja", or Settings → Privacy & memory, where you can remove one or start over.
- **Long jobs** check their own result against the sources and files before sending it, and ask you (buttons in Discord)
  when something important is unclear. No answer in 30 minutes: they go on with the most sensible choice.
- **Watching pages** (`watches.js`, server mode): "kabarin kalau harga ini turun", "kalau tiketnya udah dibuka". Prices are
  compared by code, and what she reports has to be on the page word for word. Watches end after 60 days.
- **Minutes** (`main/meeting.js`, `meetings.js`): "rekam meeting ini" records your microphone and the PC's sound, always
  after a Yes that asks whether **the others know they are being recorded** (in many places you need their consent). A red
  mark shows while it runs; click it or say "stop rekam". Every five minutes the sound goes to Groq to become text and is
  then deleted from the PC. The points, decisions and to-dos come to Discord, and your own to-dos go on your list.

### Reports, meetings, promises, spending, work (server mode, in Discord)

- `reports.js`: a morning report at 07:00 (events, to-dos, who waits for an answer), an evening report at 18:00 (what got
  done, what is left, tomorrow), and a short preparation 20 minutes before a meeting when there is a description, mail or
  chat about it. "Laporan paginya jam 6 aja", "gak usah laporan sore".
- `promises.js`: "besok aku kirim ya" in one of your WhatsApp chats becomes a to-do; she asks about it when its time
  comes, unless the chat shows it was done.
- `money.js`: "makan 35rb" or a photo of a receipt is noted; "pengeluaran bulan ini?" gives a recap by category, and the
  report on the 1st has last month's.
- `work.js`: pull requests waiting for your review, failed builds and mentions on GitHub, and mentions on Slack. Read only.
  GitHub: a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with Pull requests, Issues and
  Actions set to read-only. Slack: a user token (`xoxp-`) with `search:read`. Both go in Settings → Connections.

### Standing orders, open questions, saved ways, practice (server mode)

- **"If X comes in, do Y"** (`triggers.js`): "kalau ada email invoice, catat jumlahnya terus ingetin aku", "kalo Andi nge-WA
  soal jadwal, cek kalenderku terus siapin balesannya", "setengah jam sebelum meeting sama client rangkumin email
  terakhirnya". Mail, WhatsApp and the calendar. A cheap model first decides whether something fits, and only then does the
  main model wake up. Your sentence is the only instruction: what came in is data, and from there she has a short list of
  tools (no web pages, no code, no rules or permissions). Anything that is sent still needs your Yes. Bills and bank mail
  are normally kept from the AI; an order about bills asks you first whether she may read those. Codes and passwords stay
  hidden either way. Ten runs a day per order.
- **Questions that wait for you** (`held.js`): a question you didn't answer in time is no longer lost. The button in Discord
  works for a day, also after a restart, and "apa aja yang nunggu aku" lists what is open. When things changed meanwhile
  (the draft was edited, the person wrote again) she asks again instead of sending.
- **A second look at WhatsApp replies** (`waflow.js`): when they write again, the open draft is taken back and written anew
  for all of it. For people on the auto-reply list a second reader checks every reply; anything that promises, confirms a
  time or says something about you comes to you first.
- **Saved ways** (`ways.js`): "simpen cara ini" after something went the way you like it. You see the whole text before it is
  saved, and it is used the next time such a task comes up. "Cara apa aja yang kamu simpen" lists them.
- **Tidy rules** (`rules.js`, `selfcheck.js`): when your rules changed she looks for two that clash. What a newer word plainly
  replaced goes, with before and after shown; when it isn't plain she asks. "Balikin aturan yang tadi" or "balikin aturan
  kemarin" undoes it.
- **Practice** (`practice.js`): "latihan bales WA" lets her answer old messages you already answered, without seeing yours,
  and shows both side by side in your Discord. Only the scores are kept. The messages go to the AI provider, like any draft.
- **Weekly look back** (`selfcheck.js`): Sunday evening, which mistakes came back? At most three proposals, each with a
  Yes/No. A week without a pattern is a week without a message.

## Your own character
Put a `.vrm` in `models/female/` or `models/male/` ([VRoid Studio](https://vroid.com/en/studio) makes them for free).
A `.vrm` wins over `.glb`. Name, personality, poke lines and voices per character are in `config.json`.

For an unrigged `.glb`, `tools/` has Blender scripts to auto-rig it with Mixamo and merge clips back in:
1. `blender -b --factory-startup --python tools/to_fbx.py -- in.glb build/x.fbx [decimate] [--join] [--height=1.6]`
2. Upload `build/x.fbx` to Mixamo, auto-rig, download **With Skin** → `build/mixamo/x/rigged.fbx`.
3. `blender -b --factory-startup --python tools/merge_mixamo.py -- in.glb rigged.fbx models/female/x.glb idle=animations/idle.fbx walk=...`

## Development / tests
`npm test` runs everything that needs no Electron, models or API keys: a syntax check of every main-process file and
renderer module, a check that the CSP hash in `src/index.html` still matches the importmap (edit the importmap and it
fails until you update `script-src`), the habits and focus fake-clock tests, and `node:test` unit tests for the quick
commands (`actions.quickCommand`), the wake-name matcher (`src/wake.js`), the screen-look secret guard and the clipboard
helper (`scripts/test-clipboard.js`: request wording, language guess, secret refusal, copy-back with a fake model). `npm run check` runs just the static part.
The same runs in GitHub Actions (`.github/workflows/ci.yml`) on every PR and push to `main`.

## Testing
`PET_SELFTEST=snap.png npm start` saves a snapshot and quits. Add `PET_SELFTEST_CHAT="hi"` to send a message,
`PET_CHARACTER=male`, `PET_NOWALK=1`, `PET_NOSLEEP=1` to pin things down. The log shows
`[timing] first-audio` (ms from send to her voice), `[tts]` per sentence and `[speech] gap` between
sentences. `PET_SELFTEST_CHAT="!esc 5000 text"` (or `!mute`, `!again`) sends a message and 5 s later presses
Esc, turns speech off, or sends another one, then logs whether the voice and the stream stopped. `PET_SELFTEST_SETTINGS=s.png`
snapshots Settings; `PET_SELFTEST_JS="…"` runs a line in it first (e.g. `tabs.show('ai')`, click a button), and
`PET_SELFTEST_TABS=1` also writes one snapshot per tab (`s-character.png`, `s-ai.png`, …).
`node scripts/test-habits.js` checks habits on a fake clock (off = nothing stored, ignore list, no titles,
30-day cleanup, every nudge, rate limits, the profile). `PET_SELFTEST_NUDGE=games|lateNight|stretch|morningApp`
plays one of those fake-clock runs on the real pet.
`node scripts/test-focus.js` runs focus mode on a fast clock (commands, tray, held WhatsApp, the distraction tease,
a full cycle with auto-start and a long break, today's count). On the real pet, `PET_FOCUS_SECS_PER_MIN=2` makes a
minute last 2 s, `PET_SELFTEST_FOCUS=6` starts a session on load and `PET_SELFTEST_WA_FAKE="Budi:hi|Mama:hey"` fakes
incoming WhatsApp messages.
`PET_SELFTEST_CHAT_MS=15000` waits that long before sending the chat, so you can click another window first
(for testing the screen look: focus a window with an error, then `PET_SELFTEST_CHAT="ini error apa?"`).
`PET_SELFTEST_LOOK_TITLE="fake-keys.txt"` makes a test look refuse any window whose title doesn't contain that
text (so a test never sends what you happen to have open), and `PET_REDACT_DUMP=out.jpg` saves the image exactly
as it would be sent, black-outs included (`out-refused.jpg` when refused). `node scripts/test-secretguard.js`
checks the title list, the key patterns and the whole-screen wording on fake OCR output.
`PET_SELFTEST_CLIP="text"` puts that text on the clipboard for the run and puts back what you had at quit (unless another
app copied something meanwhile; then it is left alone and not printed). Pair it with `PET_SELFTEST_CHAT="rangkumin ini"`,
or `PET_SELFTEST_CLIP_MENU=2500` (or press Ctrl+Alt+C) with `PET_SELFTEST_CLIP_PICK=translate|summarize|explain|fix`;
`PET_SELFTEST_CONFIRM=yes|no` answers the Yes/No bubble. The log ends with what she left on the clipboard.
`PET_SELFTEST_WAKE="a.wav;b.wav"` plays 16 kHz mono WAVs through the wake word instead of the microphone
(make them with Edge TTS and `ffmpeg -i x.mp3 -ar 16000 -ac 1 x.wav`) and logs what was heard and what went to Groq.
`PET_PERF_LOG=1` logs the frames drawn per second every 5 s; `PET_METRICS=cpu.csv` writes every process's CPU %
(`app.getAppMetrics()`, a share of all cores) each second, and `PET_METRICS_HIDE=4000` hides her after 4 s.
`PET_SELFTEST_MODE=talk` pins her talking.
`PET_SELFTEST_FRIEND=1|tv|move|bye|…` brings the other character over (and does that), `PET_SELFTEST_AROUND='{"work":"code","music":true}'` pretends
what you're doing, `PET_SELFTEST_HOUR=1` pretends the hour for her pajamas. `PET_SELFTEST_ZOOM=<height>,<times>,<turn>,<up>` takes a close-up. `PET_SELFTEST_ACT=tv|bed|bed:sleep|peek:left|peek:right|peek:top|peek:window|sit_window|laptop|phone|pc|read|coffee|snack|guitar|music|outfit:<name>|glitch|stop` asks her to do
that the way the `pet_activity` tool does and logs her answer; several with commas, `PET_SELFTEST_ACT_EVERY` ms apart
(default 4000). Random activities are off for that run.
`PET_SELFTEST_BRIEFING=1` lets the daily briefing fire during a self-test as if you were at the PC: write
`{"lastDate":"2000-01-01"}` to `data/briefing.json` first, and give it `PET_SELFTEST_MS=30000` to finish speaking.

## Roadmap
1. ✅ 3D pet window (transparent, drag, look-at-cursor, blink, poke, tray)
2. ✅ Behaviors: walk, wave, sleep/wake, emotions, talking mouth
3. ✅ Chat via OpenRouter (Hermes 4, DeepSeek fallback), female/male characters
4. ✅ Voice: Groq Whisper in, Edge TTS / Fish Audio out, lip-sync; Mixamo clips on VRM; streamed replies spoken sentence by sentence
5. ✅ PC actions with allowlisted tools and confirmations
6. ✅ Settings window, wake word (answers only when called by name, spotted offline on the PC), roaming onto windows, mischief
7. ✅ Long-term memory of facts about you (local, with a Settings list to delete them)
8. ✅ Learning from your habits (local, opt-in): profile, nudges, Settings to see or delete the data
9. ✅ Morning briefing: date, weather, reminders, WhatsApp, habits, pluggable sections (calendar from Google)
10. ✅ Focus mode: Pomodoro with a quiet pet, held WhatsApp, distraction teasing, today's sessions
11. ✅ Looking at your screen when asked (vision model, private windows refused, keys blacked out by on-device OCR, nothing stored)
12. ✅ Google Calendar & Gmail: "besok ada meeting apa?", "ada email penting?", spoken reminders before meetings
13. ✅ AI cost: every call logged with its cost, a daily cap with a cheaper fallback model, "habis berapa hari ini?"
14. ✅ Spotify: "puterin lagu yang santai", "lagu apa ini?", skip, volume, save songs; media keys without Premium

## Credits
- Hana: `VRM1_Constraint_Twist_Sample` © 2022 pixiv Inc., [VRM Public License 1.0](https://vrm.dev/licenses/1.0/)
- Pictures in `docs/presence/` (her Discord status): rendered from the two characters by `scripts/make-presence-pics.js`; the `*-dance.gif` ones use motion from the
  [Bandai Namco Research Motiondataset](https://github.com/BandaiNamcoResearchInc/Bandai-Namco-Research-Motiondataset) and are CC BY-NC 4.0 like it
- Ren: `AvatarSample_C`, a VRoid sample model by pixiv Inc., from [madjin/vrm-samples](https://github.com/madjin/vrm-samples); its own terms allow everyone to use it, also commercially
- Font: Zen Maru Gothic (SIL Open Font License)
- Wake word model: [sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01](https://github.com/k2-fsa/sherpa-onnx/releases/tag/kws-models) by the k2-fsa project, Apache 2.0
- Code: MIT, see `LICENSE`
