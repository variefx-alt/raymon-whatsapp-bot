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

- **Private mode:** only the verified owner can use bot commands. All automated group moderation and welcome/goodbye actions are suspended in this mode. In public mode, a group admin can enable each group feature. The owner can still operate explicit settings and moderation commands.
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

`.vv` is available to other users in public mode and sends only to the requesting user’s DM (including requests made in groups). Arbitrary recipient selection is disabled. `.disable .vv` and `.enable .vv` remain owner-only. Private mode still restricts all commands to the owner.

## Baileys compatibility update

Pinned to official `7.0.0-rc14`, a release candidate with revised media, encryption, retry and LID handling. This is a protocol compatibility change; actual WhatsApp delivery must still be tested live. Node 22.12+ is required by this CommonJS loader; the hosting runtime observed is Node 24.22.1. Installation and imports were tested with install scripts and Git downloads disabled. The previous libsignal override is no longer used; dependencies resolve from npm.

On first start, each existing authentication directory is copied to a private sibling ending `.pre-v7` before v7 loads it. Keep those backups private. Existing sessions are reused; do not delete them or re-pair unless the connection reports logout. Old “Waiting for this message” placeholders are not proof of the new version’s behavior; test fresh messages. No delivery success has been claimed from unit tests.

### Hacker entertainment command

`.hack` sends the 70 scripted terminal lines one by one in the current chat, with a 250 ms pause between sends (roughly 18 seconds plus WhatsApp send time). It performs no network scanning, credential access, or account actions. The sequence text contains no branding or emojis; the normal command reaction is still ⚡.

`.hack stop` cancels the sequence. The starter, verified owner, or group admin may stop it. Starting it in a group requires group admin permission. Private/public mode rules still apply. There is one run per chat, at most two concurrent runs per bot account, and a persistent five-minute chat/user cooldown. Delivery errors, shutdown, or loss of the current connection stop the sequence; it never resumes after restart. Gemini can request it through the same permission-checked command registry.

### Pairing reliability repair

See [PAIRING_FIX.md](PAIRING_FIX.md) for the `.pair` repair, preserved authentication layout, 401/515 handling, source-only deployment steps and live test checklist. Keep `AUTH_DIR=./data/auth-fresh` and existing persistent data when updating. No new environment variables or dependency upgrades are needed.
