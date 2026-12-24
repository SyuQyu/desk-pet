# Privacy

Desk Pet is an open-source app that each person runs for themselves, on their own computer and, if they want, their own
server. There is no Desk Pet service and no Desk Pet account: the authors receive no data from anyone who runs it.

## Google data

If you connect Google, with an OAuth client you made yourself, the app uses these permissions:

- **Calendar, read** (`calendar.readonly`): to answer questions about your schedule and remind you of events.
- **Calendar, events** (`calendar.events`): to add, change or delete an event, each time after you said Yes.
- **Gmail, read** (`gmail.readonly`): sender, subject and preview of mail, to tell you what is important. Mail that looks
  like codes, passwords, banking, payments, health or ID documents is skipped. Mail is not stored.
- **Gmail, compose** (`gmail.compose`): to save drafts, and to send a draft after you saw it and said Yes.

What you ask is answered by an AI model, reached through [OpenRouter](https://openrouter.ai/privacy) with your own key.
Every request tells OpenRouter to use only companies that do not collect the text to train on (`data_collection: deny`).
The calendar entries and the mail previews needed for that answer are part of the request. Google data is used for
nothing else: it is not sold, not used for advertising, and not used to train models by the authors of this app.

The Google login is kept in `data/google-token.json` on your computer and, if you use one, your own server. **Disconnect**
in Settings revokes it at Google and deletes the file. You can also remove the app at
<https://myaccount.google.com/permissions>.

## Everything else

Chats, memory, notes and settings are files on your computer and, if you use one, your own server. Delete them there.
Other services (Discord, WhatsApp, Spotify, GitHub, Slack, voice) are only contacted when you connect them, with your keys.

Questions: open an issue at <https://github.com/SyuQyu/desk-pet/issues>.
