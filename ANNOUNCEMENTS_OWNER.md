# Main-owner announcements

Only the verified number matching the deployment's main `OWNER_NUMBER` can use `.announce <message>`. A paired account owner is not a main owner. The command is hidden from menus and ordinary help, excluded from AI discovery, and cannot be triggered by AI command proposals. Use the explicit prefix command; no new environment variables are required.

Example: `.announce Maintenance tonight at 10 PM. Please reconnect afterward.`

The command queues the dedicated RAYMON BOT announcement picture and your message for all registered bot users in their personal DMs, even if automatic update alerts are off. The audience is a snapshot of known command users and registered owners, not a scan of every contact/group member. Users not previously recorded cannot be discovered retroactively. The sender receives a queued recipient count; this does not certify receipt or decryption.

Text must contain 1–3500 characters. Announcements begin with the assigned name-only image and up to 900 caption characters; longer text continues separately without truncation. Menus and dashboards use the other artwork. This command is not listed in public release notes.

The queue persists in the main SQLite database, with unique source command identity and per-user progress/message IDs. Replayed command events cannot create the same broadcast again. A new deliberate command creates a new announcement. Sends share the paced worker (one part per turn, two seconds apart). Recipients associated with a disconnected account wait for that account. Sending never resets another account or alters update preferences.

DNS/connection-refusal and explicit throttling can retry at most three times per part. Ambiguous failures and interrupted in-flight sends become unconfirmed and are not blindly resent. Pending parts resume after restart. A resolved Baileys send means submission, not confirmed device decryption. There is no claim of absolute exactly-once transport delivery.

## Bot-Hosting.net deployment

1. Stop the bot and pull the complete latest `main`, or upload the complete source ZIP, including all assets, commands, libraries and release notes.
2. Preserve `.env`, `data/raymon.sqlite`, `data/accounts/` and the configured authentication directory. Keep `AUTH_DIR=./data/auth-fresh` and `STARTUP_FILE=index.js`.
3. Start the bot. No new API keys, re-pairing, paid services or dependency upgrades are needed for this change.
4. From the main owner, test a short announcement with consenting registered test accounts. Check that a paired owner cannot initiate it, an opted-out registered recipient receives it, and ordinary menus do not expose it.
5. Test `.menu` twice and `.dashboard`, then restart to verify artwork selection and queued progress persist. Check the automatic release notice uses only the announcement image.

Automated tests cover authorization, hidden discovery, mocked AI, opt-out-independent manual delivery, private routing, persistence, duplicate commands, partial progress, ambiguous failures, rotation, text preservation and supplied media. Actual WhatsApp delivery, animation playback, recipient decryption and live multi-account behavior must be checked on the host; they have not been tested with a real account here.
