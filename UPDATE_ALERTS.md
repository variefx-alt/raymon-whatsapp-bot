# Automatic private release announcements

Update alerts are **ON by default** for registered RAYMON BOT users. The current release announces the new menu and announcement artwork after the updated bot connects. No environment toggle is needed to enable it.

## User commands

- `.updatealerts`: show your saved preference.
- `.updatealerts off`: stop new automatic update announcements.
- `.updatealerts on`: enable them again. The current release is eligible if you have not already received its notice; old releases are not replayed.
- `.updates`: read the latest release notice on demand, even with automatic alerts off.

These commands affect only the authenticated sender. A user cannot specify another number or change someone else's preference. The two commands remain available in private mode so existing recipients can always unsubscribe. Other private-mode permissions remain unchanged. Automatic notices go only to personal chats, never groups. A manual `.updates` request is answered in its command chat.

## Who receives notices

Each connected account's configured owner is registered after connection. Successfully authorized command users are registered from their verified WhatsApp sender identity, including commands used in groups. Denied/unknown commands do not create registrations. Existing game participants identifiable in the account's score records are imported, up to 5000 leaderboard identities per account. Ordinary contacts, status posters and group member lists are not imported.

Older versions did not maintain a complete list of command users. Some previous users therefore become known only when they next use a command. They then become eligible for the latest notice. The bot cannot announce to identities it never recorded.

The recipient registry and delivery ledger are shared by this deployment's main SQLite database, `data/raymon.sqlite`. Each account keeps its own authentication and other settings. A user's update preference follows their verified identity across linked accounts. Verified phone-number/LID aliases are merged, preserving opt-outs and existing notice records. Without a verified alias mapping, the bot cannot conclusively identify two addresses as the same person.

## Startup, delivery and restart behavior

After a real WhatsApp connection opens, a shared worker starts after a five-second grace period. It submits one private notice per turn, with at least two seconds between turns. It uses a connected account associated with that user; an offline account's recipients wait for it to reconnect. Ordinary `.restart`, reconnects and hosting restarts do not change the release ID and do not create another notice for a previously submitted release.

A durable reservation is saved before sending, with a stable outgoing message ID. Known pre-send transient failures (DNS/connection refusal or explicit throttling) can retry up to three total attempts, with increasing delays and the same message ID. The preference is checked again after identity lookup so an opt-out can cancel a queued send.

Timeouts, ambiguous transport failures, or a crash while sending are marked **unconfirmed**, not blindly retried after a restart. This deliberately favors avoiding duplicate messages over automatically retrying every uncertain send. A send promise resolving means the notice was submitted; it does not prove that the recipient decrypted or read it. `.updates` remains available as manual access to the latest announcement. Absolute exactly-once delivery cannot be guaranteed across an external WhatsApp send and a local database crash.

Shutdown cancels the worker timer and drains any active bounded send before account databases close. Announcements do not block normal command handling. Logs use fixed messages and exclude recipient numbers, notice bodies and session keys.

## Preparing future releases

Release content ships with the source in `releases/current.json`; `lib/releases.js` validates and formats it into an announcement of at most 4000 characters. The included notice explains the new feature, default-on behavior, commands, permissions and limits. Every notice starts with `assets/announcements.jpg` and a caption of at most 900 characters. Longer text continues in separately tracked messages; a confirmed first part is not repeated after a restart.

For each future announced update, the maintainer must change the release ID and write accurate notes in that file. Include new features, usage examples, permissions and restrictions. The bot automatically delivers those supplied notes after deployment; it does not invent release descriptions by interpreting arbitrary code changes or asking an AI to guess what changed. Reusing an existing ID does not reannounce edited text. Merely committing code or restarting without a new release ID does not create a new notification.

## Deployment on Bot-Hosting.net

1. Stop the hosting process.
2. Pull the latest `main` from the existing repository, or upload the updated source ZIP. Include the complete `assets/` directory, `lib/presentation.js`, `commands/announcements.js`, `releases/current.json`, the new `lib/releases.js`, `lib/updates.js`, `commands/updates.js`, and the updated `index.js`, `lib/bot.js`, `lib/commands.js` and `lib/database.js`.
3. Preserve `.env`, `data/`, all account databases, authentication directories and backups. Keep `AUTH_DIR=./data/auth-fresh` and `STARTUP_FILE=index.js` unchanged. The additional SQLite tables initialize automatically; existing data is retained.
4. Start the bot. Once the linked accounts connect, known subscribed users become eligible for the current announcement automatically. No pairing code, API key or additional service is needed for this feature.
5. Check the owner's private WhatsApp chat, then test `.updatealerts`, `.updatealerts off`, `.updates`, and `.updatealerts on` with a consenting second account.
6. Restart without changing the release ID and confirm no repeat automatic notice. Confirm another paired account stays connected and settings remain saved.

Automated tests verify scheduling from the real connection handler with a mocked transport, message spacing, default-on registration, group-to-DM routing, authenticated preference control, private-mode opt-out, SQLite persistence, alias merging, multiple accounts, reconnects, retries, crash ambiguity, timeout handling and shutdown. Actual WhatsApp announcement delivery and recipient decryption still require live testing on the host.

Manual main-owner announcements are separate from automatic update subscriptions and reach registered users regardless of that preference. Menu/dashboard artwork is never used for release announcements.
