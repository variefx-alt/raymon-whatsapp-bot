# RAYMON BOT

A private-first, all-in-one WhatsApp multi-device bot built with JavaScript, Baileys, Google Gemini and an on-disk SQLite database. This is a real Node.js process; it is not a website or a WhatsApp Business API assistant.

## Requirements

- Bot-Hosting.net Node.js runtime set to **Node 20 or newer**. The provider currently lets deployments choose a Node runtime version.
- Persistent project files. Keep `data/` and `tmp/` on the deployment volume across restarts. Do not use an ephemeral scratch directory for `data/`.
- A separate WhatsApp account for RAYMON BOT. Pairing links that account as a companion device.
- A Google Gemini API key for AI features. Core commands work without it.
- Optional system `ffmpeg` for animated video stickers/audio conversion. These commands return a clear error if FFmpeg is unavailable.

The provider documents Node.js hosting, a configurable runtime version and persistent project storage/backups. Its current free plan lists 256 MB RAM, 512 MB storage and manual renewal every four days; that is not uninterrupted 24/7 hosting. Use a plan with enough resources and renewal behavior for your intended uptime. Confirm available Node versions and resources in your own deployment panel before starting.

## Upload and start on Bot-Hosting.net

1. Create a **Node.js** deployment and select Node **20 or newer** in its runtime/startup settings.
2. Upload `RAYMON_BOT.zip` using the file manager and unarchive it. Move the files inside the extracted `raymon-bot` folder into the deployment root so `index.js` and `package.json` are directly in `/home/container`.
3. In the startup settings, use entry file `index.js` and start command `npm start`. The host should install dependencies from `package.json`; if your panel uses a full shell start line, use `npm install && npm start`.
4. Copy `.env.example` to `.env` if the panel supports file uploads, or add the variables below in the panel's environment-variable settings. Never put real keys in a public file or send them in chat.
5. Start the deployment. If `PAIRING_NUMBER` is set, the console prints a pairing code; enter it on the **separate bot account's WhatsApp** under **Linked devices → Link a device → Link with phone number instead**. Or leave it blank and scan the QR code from **Linked devices → Link a device**.
6. Wait for the console to say `RAYMON BOT connected to WhatsApp`. Keep the `data/` folder intact so the session is restored after restarts.

### Required environment variables

| Variable | Value |
| --- | --- |
| `OWNER_NUMBER` | Owner's WhatsApp number with country code, digits only (for example `2348012345678`) |
| `PAIRING_NUMBER` | Separate bot account's WhatsApp number with country code, digits only |
| `GEMINI_API_KEY` | Google AI Studio/Gemini API key; optional if AI is not needed |

Optional: `GEMINI_MODEL`, `TMDB_API_KEY`, `GIPHY_API_KEY`, `GENIUS_ACCESS_TOKEN`, `AUDD_API_TOKEN`, `DATA_DIR`, `AUTH_DIR`, `TEMP_DIR`, and `LOG_LEVEL`. TMDB, GIPHY, and Genius credentials are only used for their corresponding searches. TMDB returns movie information, not movie files; Genius returns song-page search results, not MP3s. Arbitrary copyrighted media downloads are not implemented.

## First commands

- `.menu` or `.help` — categorized command list
- `.owner` and `.settings` — owner controls
- `.mode private` — default access mode; `.mode public` to allow command use by others
- `.statusreact on` — allow automatic status reactions; `.statusreact off` to disable
- `.ai What can you do?` — ask Gemini
- `.ping`, `.uptime`, `.botinfo` — basic diagnostics

In a group, address the bot by mentioning it, replying to it, or using its name. It does not answer every unrelated group message. Natural-language action requests are translated into a registered command and then pass through the same owner/group-admin checks as a prefix command.

## Feature behavior and limits

- **Private mode:** ordinary bot commands are restricted to the verified owner. Anyone can read `.updates` or manage their own `.updatealerts` preference. All automated group moderation and welcome/goodbye actions are suspended in this mode. In public mode, a group admin can enable each group feature. The owner can still operate explicit settings and moderation commands.
- **Status reactions:** limited to 30 reactions per hour with a delay and duplicate tracking. Configure a fixed emoji, a random list, or excluded contacts with `.setemoji` and `.statusexclude`. WhatsApp/Baileys may reject or change status reaction behavior; successful support must be confirmed in a live linked account.
- **Status saving:** reply directly to a photo/video status with `.savestatus`. This works only if WhatsApp includes the media in the quoted message delivered to the bot. It cannot retrieve expired, hidden or otherwise unavailable status media. Files are temporary and removed after delivery.
- **Group moderation:** `.kick`, `.promote`, `.demote`, `.warn`, `.antilink`, `.antispam`, `.antiflood`, `.welcome`, `.goodbye`, `.setrules`, `.rules`, `.grouplock`, and `.groupunlock`. Manual moderation checks sender and bot admin rights. Automated message removal requires the bot to be a group admin. Flood and duplicate tracking is in memory, so it resets when the process restarts.
- **Games:** `.quiz [question-count] [seconds-per-question]`, `.quiz stop`, `.answer A|B|C|D`, `.guess start` / `.guess 1–20`, `.leaderboard`, `.trivia`, `.joke`, `.riddle`, `.fact`, and `.challenge`. Scores persist; an active round resets after restart.
- **Media:** `.sticker` and `.toimage` require replying to media. Still-image conversions use Sharp; animated video stickers and `.audioconvert` need system FFmpeg and may not be available on every plan/image. `.gif`, `.music`, and `.movie` require their optional API keys.
- **No economy:** there are no wallets, bank, currency, jobs, rewards or robbery features.

## Security and storage

- Never commit `.env`, `data/auth/`, or `data/raymon.sqlite`. The included `.gitignore` excludes them.
- Baileys auth state is saved locally by its multi-file auth helper with directory/file permissions restricted by the process. **It is still a sensitive linked-device credential and is not application-encrypted**; limit host account access, keep the deployment private, and never share its auth files or logs. Removing `data/auth/` logs the bot out and requires pairing again.
- Only `OWNER_NUMBER` can change owner settings. API keys are read from the host environment and are never sent into chat. Logs avoid message content and apply common secret-field redaction.
- Database writes use a small SQLite-compatible WASM database exported atomically to `data/raymon.sqlite`; no paid database service is required.
- Keep backups private because they contain linked-device credentials and bot settings.

## Checks

Run locally with Node 20+:

```sh
npm install
npm run check
npm test
npm start
```

Automated tests cover syntax, command registration, owner authorization, private/public mode changes, persistent database state, Gemini mock responses, and image sticker conversion. WhatsApp login/pairing, status reactions, group permissions, live Gemini credentials, host FFmpeg availability, and actual Bot-Hosting.net deployment require live configuration/testing.

## WhatsApp connection note

Baileys is an unofficial WhatsApp Web protocol library and is not affiliated with WhatsApp/Meta. Use the separate account and follow WhatsApp's terms. Avoid bulk messaging or spam. The account owner is responsible for protecting the linked-device session.

## Fix for hosting error EALLOWGIT

This release bundles the exact libsignal runtime source used by the pinned Baileys version in `vendor/libsignal-6.0.0.tgz`. An npm override installs that local archive, avoiding the Git fetch blocked by the host. Keep `vendor/`, `package.json`, and `package-lock.json` together when updating. The archive includes the upstream GPL-3.0 license and source; see `vendor/README.md`.

Stop the bot, upload the updated project files (including `vendor/`), and start again. Preserve your `.env` and `data/` directory. Do not enable unrestricted Git downloads or delete your authentication directory to resolve this install error.

## Menu, public access and status update

This owner-requested release switches an existing installation to public mode and enables status views/reactions **once** on its first start. Subsequent `.mode private`, `.statusview off` and `.statusreact off` choices persist. Owner-only controls and group admin checks remain enforced.

The verified owner may send prefix commands from the linked account in self-chat, groups and ordinary DMs. Bot replies are excluded using persisted message IDs. Other users may use public commands. Group AI still requires a name/mention/reply, or `.ai`. Command reactions use ⚡; requests are limited to 12 commands per user per 30 seconds.

`.menu` uses compact category boxes; `.help command` shows descriptions, usage and permissions. `.vv` is owner-only and sends available quoted photos/videos to the configured owner DM. See the owner view-once test command section below.

`.statusstats` shows received events, view/reaction submissions and failures. The first eligible received status is processed without an artificial wait, followed by 1.5-second spacing and a persistent 30/hour cap. Status recipients are supplied explicitly and processing is recorded only after successful submission. WhatsApp delivery is not guaranteed by the send call: live validation with a contact is required. A zero received count means this linked device has not received a supported status event. No unrelated DM is sent to status owners.

## Additional linked accounts

The main owner can use `.pair 234…` in a DM or group. The pairing code is posted in that same chat; everyone there can see it. The number's account holder must enter it in their own WhatsApp Linked devices screen. Up to three additional accounts can run on this process; each has separate credentials, settings and database under `data/accounts/`. These accounts reconnect after restart. The added account's number is its owner. More accounts consume more memory; check host resources. Pairing attempts expire after three minutes.

The menu image is shipped in `assets/menu.jpg`; include the assets directory during updates. Status diagnostics distinguish unconfirmed requests, server acceptance and server rejection. A server acceptance is not proof that a reaction or view was visible to the contact. Read receipt privacy can prevent others seeing status views. Live delivery and group permissions still require validation on WhatsApp.

## Owner view-once test command

`.vv` is now owner-only and sends quoted image/video content (including view-once wrappers) to the configured owner's private chat when WhatsApp actually supplies the media key and download location. Reply to media with `.vv`; no recipient argument is accepted. It does not recover expired or inaccessible media, and downloads are held in memory rather than retained on disk. Only use with media the sender permits you to retain. `.disable .vv` and `.enable .vv` persist per account across restarts. Live WhatsApp support varies; an unavailable download is reported as a failure.

### Latest .vv access change

`.vv` is available to other users in public mode and sends only to the requesting user’s DM (including requests made in groups). Arbitrary recipient selection is disabled. `.disable .vv` and `.enable .vv` remain owner-only. Private mode still restricts ordinary commands to the owner; `.updates` and personal `.updatealerts` preferences remain available.

## Baileys compatibility update

Automatic private release notices are now **on by default** for registered users. This release announces the update-alert feature itself. `.updatealerts off` unsubscribes, `.updatealerts on` subscribes again, and `.updates` shows the current notice. Preferences and notice history survive restarts and are shared across linked accounts to avoid duplicate notices where identities can be verified. See [UPDATE_ALERTS.md](UPDATE_ALERTS.md) for recipient registration, safe retry behavior and deployment. Future announcements ship with a new release ID and accurate notes in `releases/current.json`.

Automatic fixed-heart status reactions now have `.statuslike on|off` controls, recipient normalization and explicit server acknowledgement tracking. See [STATUS_LIKES.md](STATUS_LIKES.md) for deployment, limits and the required live native-like check. Include the new `lib/status.js` when uploading this release. A submitted or server-accepted heart is not proof of a visible native green-heart like.

For the latest targeted message-resend repair and non-destructive deployment steps, see [DECRYPTION_FIX.md](DECRYPTION_FIX.md). The dependency stays pinned to the latest checked official release, `7.0.0-rc14`; existing linked sessions are preserved. Live WhatsApp decryption must still be verified after deployment.

Pinned to official `7.0.0-rc14`, a release candidate with revised media, encryption, retry and LID handling. This is a protocol compatibility change; actual WhatsApp delivery must still be tested live. Node 22.12+ is required by this CommonJS loader; the hosting runtime observed is Node 24.22.1. Installation and imports were tested with install scripts and Git downloads disabled. The previous libsignal override is no longer used; dependencies resolve from npm.

On first start, each existing authentication directory is copied to a private sibling ending `.pre-v7` before v7 loads it. Keep those backups private. Existing sessions are reused; do not delete them or re-pair unless the connection reports logout. Old “Waiting for this message” placeholders are not proof of the new version’s behavior; test fresh messages. No delivery success has been claimed from unit tests.

### Hacker entertainment command

`.hack` sends the 100 scripted terminal lines one by one in the current chat, with a 250 ms pause between sends (roughly 25 seconds plus WhatsApp send time). It performs no network scanning, credential access, or account actions. The sequence text contains no sequence numbering, branding or emojis; the normal command reaction is still ⚡.

`.hack stop` cancels the sequence. The starter, verified owner, or group admin may stop it. Any member can start it in a public-mode group; group admin permission is not required to start. Private/public mode rules still apply. There is one run per chat, at most two concurrent runs per bot account, and a persistent five-minute chat/user cooldown. Delivery errors, shutdown, or loss of the current connection stop the sequence; it never resumes after restart. Gemini can request it through the same permission-checked command registry.

### Pairing reliability repair

See [PAIRING_FIX.md](PAIRING_FIX.md) for the `.pair` repair, preserved authentication layout, 401/515 handling, source-only deployment steps and live test checklist. Keep `AUTH_DIR=./data/auth-fresh` and existing persistent data when updating. No new environment variables or dependency upgrades are needed.

### Personal away replies

Each linked account now has separate, persistent away settings in its own SQLite database. Automatic activation is enabled by default: after 15 minutes without a fresh manual message sent from that account, away replies turn on. This estimates inactivity; it does not detect whether the phone is powered off or has mobile data enabled.

- `.away`: activate immediately (also enables away replies).
- `.back`: stop replies and restart the 15-minute inactivity countdown. Ordinary messages sent while already away do **not** turn away mode off.
- `.config offlinemsg`: show the saved reply and settings.
- `.config offlinemsg Your message here`: save a custom reply, up to 1000 characters.
- `.config offlinemsg reset`: restore the default reply.
- `.offlinereply on` / `.offlinereply off`: enable or disable the feature. Enabling starts a fresh inactivity countdown.
- `.offlinereply auto on` / `.offlinereply auto off`: control automatic activation; turning automatic activation off does not clear an existing away state—use `.back` for that.
- `.offlinereply test`: preview the reply without activating away mode.

The default message is: “I’m currently unavailable. This is an automatic reply from my bot. I’ll respond when I’m back.”

Only the account’s verified owner can change these settings, through the normal command dispatcher and its permissions. Gemini can request these registered commands through the same checks. The saved message, enabled toggle, automatic toggle, away state and last manual activity persist after restart. An inactive account can become away while the process is stopped; only fresh messages received after startup receive replies.

While away, **each new personal DM** receives the saved reply, with no per-contact cooldown. This includes supported photos, videos, documents, stickers and voice messages. Away replies take priority over ordinary AI conversation replies. This owner-controlled DM feature also operates in private command mode; other users still cannot run restricted commands.

Group messages, statuses, self-chat, prefix commands, protocol events, bot-generated outgoing messages, historical/offline messages and duplicate message IDs are excluded. Manual messages you send in either DMs or groups count as activity. Replies from other accounts managed by this process are excluded to prevent feedback loops. Arbitrary external automation cannot always be identified as a bot from a normal WhatsApp message.

No new variables or dependencies are required. Update the source files and restart once, preserving `data/`, all auth directories and `.env`. Test live with a second account: use `.away`, send two DMs to the linked account and confirm two replies; use `.back` and confirm replies stop; then leave the account without a manual message for 15 minutes and test again. Automated tests verify timing, per-message delivery, settings permissions, exclusions, SQLite persistence, account isolation and AI precedence with mocked WhatsApp transport; live delivery remains to be checked on the host.

### Restart only your account

`.restart` is restricted to the verified owner of the account handling the command. It reconnects only that account's WhatsApp socket inside the existing Node.js process. The hosting process, other linked accounts, authentication files, SQLite databases and saved settings remain running/intact. It never calls `process.exit()` or relies on Bot-Hosting.net restarting a stopped process.

The bot first acknowledges the request in the command's chat, then replaces that account's socket after draining credential writes and removing its old listeners. After WhatsApp reports that the replacement session is open, the account sends exactly `Connected to RAYMON BOT.` to the same chat. Duplicate restart requests are rejected while a restart is pending. A stale socket, a logged-out account or a shutdown cannot produce a success confirmation. A normal 515 restart continues through the same account's reconnect path; a 401 logout still requires fresh authorization.

After deploying this update, test `.restart` on one linked account while another account answers `.ping`. Confirm the hosting console keeps running, the first account sends the connected confirmation, and the second account stays connected. Automated tests cover this isolation using mocked WhatsApp sockets; live reconnection and delivery must be confirmed on the host.

### Custom command reactions, translation and detailed account dashboard

- `.setreaction 🔥` changes only this account's command reaction. `.setreaction off` disables it; `.setreaction` shows the saved choice. One complete emoji (including flag, skin-tone and family sequences) is supported. Only the verified account owner can change it. The command being processed uses the previous setting; subsequent commands use the new setting. Status reaction emojis remain separately configured by `.setemoji`.
- Reply to text with `.translate Portuguese`, `.translate Arabic`, `.translate English`, `.translate Yoruba`, or another identifiable language name/code. Gemini detects the source language. There is no short language whitelist; support and translation quality depend on Gemini. Unclear or unsupported targets produce an error rather than a claimed translation.
- Inline text: `.translate French Good morning`. For multiword targets use `.translate Brazilian Portuguese | Good morning` or `.translate "Brazilian Portuguese" Good morning`. When replying to text, `.translate Brazilian Portuguese` also works. Text and captions are supported, up to 6000 input characters; photos/voice notes are not OCR/transcribed by this command. Long output is split into messages without discarding the remaining translation. It uses the existing `GEMINI_API_KEY` and model, with a 30-second request timeout and structured output. Source text is sent to Gemini for translation, without adding it to the bot's conversation history. Input text is never executed as a command. Provider errors are reported safely.
- `.dashboard` now shows this account's name, number/owner, connection and account runtime, mode, reaction, away settings/message, AI and status configuration, exclusions, delivery diagnostics, group count, command counts/top commands, your persistent game points/wins, active games, registered command count, optional integration readiness and local FFmpeg availability. It never prints API keys or session credentials. Only the verified account owner can request it; requests in a group deliver the detailed dashboard to that owner's private chat. It shows only this linked account's database and settings, not another user's dashboard.

### Turn-based games with reply answers

Group games now share one registration and turn engine: quiz, trivia, guess, riddle and the new word scramble game. Jokes, facts and one-off challenges remain ordinary commands.

1. Open registration with `.quiz start`, `.trivia start`, `.guess start`, `.riddle start` or `.scramble start`. Optional values set rounds and turn duration: `.quiz start 3 30`. Defaults are three rounds and 30 seconds per turn. Limits are 1–10 rounds, 10–180 seconds, and 50 registered players. At most one group game runs per group across managed accounts, personal DM games stay per account, and 20 chats can have active games on each hosting account.
2. Each player sends `.join` to register. Registration order is turn order. The host is not automatically registered; the host can join too. `.leave` removes a player during registration. Registration expires after five minutes.
3. The host sends `.begin` once players have joined. The account owner or a group admin can also begin or stop a game. Registration needs at least one player, allowing solo testing.
4. The bot tags the current player and sends their question. That player replies **directly to that exact question** with the answer. Quiz/trivia accept the choice letter or answer text. Riddles and scramble compare normalized answer text. Guessing accepts whole numbers from 1 to 20, providing higher/lower hints and allowing more guesses within the same turn; reply to the original question for every guess.
5. A correct answer scores one point. An incorrect quiz/trivia/riddle/scramble answer ends that turn. A timeout reveals the answer and advances. After every player has taken a turn, the next round starts. Wrong-player replies, duplicate answers, unrelated messages and replies to an earlier question do not score or advance a turn. Wrong-player and stale-question replies are silently consumed rather than forwarded to AI.
6. Final results tag players in score order. Top scorers with a positive score receive a win (ties count for each tied winner). `.leaderboard` shows persistent points and wins in this account's SQLite database. `.gamestop` stops an active game or lobby; `.quiz stop` and the other game-specific `stop` forms also work. Only the host, account owner or group admin can stop it.

Trivia, guess, riddle and scramble can also be played in DMs: they start immediately with the requesting player and default to one round. Quiz remains group-only. Direct replies work for an owner playing from the bot's own linked account as well as other users in public mode; phone/LID aliases are matched. Former `.answer`, `.triviaanswer`, `.riddleanswer` and numeric `.guess` commands remain supported for the current player's turn, but prefix commands are no longer required to answer.

Valid game replies are treated as game actions before away/AI conversation replies, preventing double responses. Command permissions and private/public mode still apply. Switching to private mode stops further scoring by other users. Game prompts use the account's current socket when possible; a delivery failure cancels that game safely. Active games are held in memory and reset after a process restart; scores/wins remain. The most recent 1000 question IDs per chat are retained to ignore fresh replies to obsolete questions after a restart; no private incoming media is retained by the game engine.

The included bank currently contains 45 quiz/trivia questions, 19 riddles, and 40 scramble words. Questions are shuffled and cycle when a session has more turns than bank entries. Settings, scores and previous commands are preserved; no dependency upgrade, new API key type or database migration is required.

Automated tests cover emoji validation/account isolation, mocked Gemini translation, private dashboards and secret exclusion, SQLite persistence, lobby controls, PN/LID identity matching, exact reply routing, own-account replies, silent wrong/stale answers, concurrent duplicate submissions, timers, final scores/wins, guessing hints and account isolation. Test real WhatsApp message mentions, reply IDs, current group admin permissions and a live Gemini translation after deployment; unit tests do not prove live delivery.


### Announcement artwork and alternating menu media

Updates use the dedicated name-only RAYMON BOT image. Menus, help, account dashboards and list commands alternate between the supplied anime still and animation. The next selection persists per account, including across restarts. Group dashboard requests remain private to that account's verified owner. The complete menu or list is attached as one media caption, without splitting commands or sending a second text message. WhatsApp controls its own “Read more” display. If artwork is unavailable, the complete response is sent as one text message. Animation is bundled as an MP4 with GIF playback and its own thumbnail, so menu animation does not need FFmpeg installed on the host.

Deploy the entire `assets/` directory together with the updated commands and libraries. Stop the host, pull `main`, then start. Keep `.env`, `data/`, `AUTH_DIR` and all paired accounts unchanged. SQLite adds the announcement queue and multipart progress column without resetting settings or authentication. The current release is announced once to subscribed registered users; it does not list hidden controls.

Automatic update subscriptions remain user-controlled. Main-owner operational announcements are independent of automatic subscriptions. Maintainer instructions are in `ANNOUNCEMENTS_OWNER.md` and delivery details in `UPDATE_ALERTS.md`.


### Shared group game routing fix

A group game is now handled by the linked account that opened its registration. Other managed accounts in the same group actively forward verified `.join`, `.leave`, `.begin`, game controls and direct question replies to that host. They do not wait for WhatsApp to deliver another copy to the host. A paired user's own socket no longer answers “There is no open registration” when another managed account is hosting. AI-requested game actions use the same host and its permissions. The verified sender is preserved; being an owner of another paired account does not grant control of the host's game.

Shared persistent message claims prevent multiple sockets from opening duplicate lobbies or processing the same command/answer twice. One group game runs per group across this deployment; different groups and personal DM games remain separate. Scores, question history, turns and timers remain in the hosting account's game service/database. Account settings, authentication, group moderation and other commands remain isolated. The hosting account must be in public mode to accept other players. The game host, that account's owner, or a group admin can begin or stop the game. Wrong-player and old-question replies remain silent.

Stop the host, pull the complete latest `main`, then start. Include updated `lib/bot.js`, `lib/commands.js`, `lib/games.js`, `lib/sessions.js` and `releases/current.json`. Preserve `.env`, `data/` and all authentication directories; no new variables, dependency upgrades or re-pairing are required. Active games are in memory, so start a fresh game after the process restarts: `.scramble start 10 30`, each player sends `.join`, then the host sends `.begin`. Ordinary messages need WhatsApp's own permission to send in the group.

Automated tests exercise the actual receive path with two isolated account databases and mocked WhatsApp sockets: all five game types, single-socket-only delivery, late duplicate copies, reversed delivery order, phone/LID identities, third-party participants, exact player turns, score ownership, stale/duplicate replies, main/child hosting, admin controls, private-mode restrictions, simultaneous starts, natural-language command dispatch, disconnected hosts, DM/group isolation and persistent event deduplication. Live group delivery still needs verification after deployment; no real WhatsApp pairing or live game was tested here.


#### Correction for silent cross-account joins

The first routing repair assumed the hosting socket would receive its own copy of each group message. If only another linked account received the event, `.join` was dropped. The receiving account now forwards fresh verified game commands and replies immediately into the hosting account's command/game handlers. Shared message claims still prevent duplicate actions when another copy arrives later. Sender identity and host permissions are preserved; a private receiving account can forward an ordinary player's game action only when the host's own permissions allow it. A disconnected host produces a clear command error. No old messages, settings, credentials or existing scores are reset.

The regression tests first reproduced the failure on the old code, then verified the corrected route with only one socket receiving the command. Test after Stop → Pull → Start by starting a fresh game on one account and sending `.join` from the other. `.join` is the registration command; `.begin` starts the registered turns. A hosting process restart ends in-memory games, so replying to an old registration does not restore it.

### Tag every group member

`.tagall` loads current group membership, sends a neatly numbered list and includes the real WhatsApp mention identifiers for every member. All current group members can use it by default in public mode; the bot does not need to be a group admin to submit a normal mention message. WhatsApp's group sending restrictions still apply. Group metadata must provide usable member identities; an unavailable or incomplete list produces a clear error instead of pretending to tag everyone. Current PN/LID aliases are deduplicated, using the actual supplied member identifier, without inventing phone numbers or scanning contacts.

The verified owner of **this linked bot account** controls access with `.tagallaccess everyone` or `.tagallaccess admins`. `.tagallaccess` shows the current setting. Configuration also works in the owner's DM, persists in that account's SQLite settings, and applies to its groups. Group admins and other users cannot change this setting unless they are also the verified bot account owner. Admins mode requires the caller to be a current group admin; the account owner can restore everyone mode. Private/public mode continues to apply. Gemini can request the same permission-checked handlers.

Small groups receive one list with the alternating menu picture/GIF. Large groups use pages of 100 members, with continuing numbers and explicit page counts; every page includes only its own mention identifiers. A 60-second cooldown per group on this bot account and an in-flight guard prevent overlapping roll calls. Duplicate copies of one command across managed accounts share a persistent event claim, so only one member list is submitted. A partial/ambiguous send is reported without automatic replay; submission does not prove notification delivery or that members read it.

Deploy with Stop → Pull → Start, preserving `.env`, `data/`, authentication directories and existing paired accounts. Include `commands/tagall.js`, the updated `commands/hack.js`, `lib/commands.js`, assets and release notes. No new keys or dependencies are required. Verify `.hack` as a non-admin, `.hack stop`, `.tagall`, owner `.tagallaccess admins`, and `.tagallaccess everyone` in a consenting live test group. Automated tests check message count/speed/format, start/stop permissions, private mode, roster completeness, real mention encoding using mocked uploads, pagination, duplicates, cooldowns, metadata failures, SQLite persistence and per-account settings. Live mention notifications still require WhatsApp testing.
