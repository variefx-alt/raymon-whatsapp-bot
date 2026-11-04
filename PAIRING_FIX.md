# RAYMON BOT pairing repair

## Scope and observed causes

The `.pair` registration is in `commands/owner.js`; session creation is in `lib/sessions.js`, and Baileys authentication/connection handling is in `lib/bot.js`. No separate `pair.js` is required.

Code inspection found these defects; without your live host logs and account approval, they cannot establish the exact trigger of every reported failure:

- `restore()` started unregistered additional sessions without a requesting chat. Their code callback silently discarded generated codes. Those sessions could then occupy an account slot and reject another `.pair` request.
- Pairing-code generation failures only produced a console warning, leaving the requester waiting. Restored attempts had no expiry timer.
- Notification callbacks captured the original command socket through `ctx.reply`, which could be closed after the main account reconnected.
- Duplicate requests could pass the account check before the first SQLite initialization completed and overwrite the in-memory session entry.
- Connection initialization could overlap. Old listeners were retained, and credential writes were not explicitly drained before replacing sockets or closing databases.
- An awaited pairing request could return after its socket had already closed and deliver an obsolete code. A delayed open event could also produce misleading status messages.

## Changes

- Main-owner verification is enforced by both the command dispatcher and session manager. Accept exactly one 8–15 digit international number.
- Reserve each additional account before asynchronous initialization. Retain the three-account cap.
- Keep each account's existing `data/accounts/<number>/raymon.sqlite` and isolated `auth` directory.
- Restore registered sessions only, using the existing account list. Unregistered records need a new explicit `.pair` request with a destination chat.
- Deliver codes to the original chat using the current primary connection; briefly retry delivery across a main-session reconnect. The number's account holder must approve linking in WhatsApp. Codes are not logged for additional accounts. As requested, everyone in the originating group can see a code posted there.
- Bound code generation to 20 seconds and interactive attempts to three minutes. Report errors or expiry when the requesting connection is reachable, release the slot, stop its socket and close its SQLite handle. No application can guarantee a chat notification while the sending connection itself is unavailable; delivery failure is recorded as `notificationFailed` in the main database.
- Serialize socket initialization and credential writes. Remove the bot's old socket listeners and reject stale events. Preserve the auth/key store across a 515 restart. Mark connected only on a current socket's open event. Connection logs identify the main session or an additional session using only its last four number digits.
- Treat 515 as an expected socket restart, not logout. Treat 401 as rejected authentication: stop automatic retries and retain credentials. A `.logged-out` marker preserves that decision after a process restart.
- On an **explicit new `.pair` request only**, incomplete or explicitly rejected additional-account auth is renamed to a unique private sibling backup. Registered, non-rejected auth is reused. Account databases, primary `AUTH_DIR`, and other accounts are untouched. Backups contain credentials: keep them private.

This fixes the identified application failure paths. It does not prevent WhatsApp from revoking a device or rejecting a linking request.

## Files changed

- `commands/owner.js`: validate `.pair` argument count.
- `lib/sessions.js`: account reservation, isolated lifecycle, reliable routing, timeouts, restoration and non-destructive retry handling.
- `lib/bot.js`: serialized socket creation, authentication persistence, stale-event guards, disconnect handling and shutdown.
- `test/pairing.test.js`: automated regressions using mocked WhatsApp sockets and real temporary SQLite/auth files.
- `README.md`: deployment pointer.
- `PAIRING_FIX.md`: this repair and deployment guide.

Dependencies and all unrelated commands remain unchanged.

## Bot-Hosting.net deployment

1. Stop the existing bot. Privately back up the complete `data` directory, your environment configuration and any custom auth path. Do not upload those backups to GitHub.
2. Replace the changed source files (or overlay the source-only ZIP at the project root). Preserve `data/raymon.sqlite`, `data/accounts`, `data/auth-fresh`, `.env`, and all other existing authentication directories. Do not use a reinstall option that wipes persistent files.
3. Keep the existing Node.js 24 image and dependencies. Keep `STARTUP_FILE=index.js`, `AUTH_DIR=./data/auth-fresh`, `OWNER_NUMBER`, `PAIRING_NUMBER` and `GEMINI_API_KEY` unchanged. `PAIRING_NUMBER` belongs to the main session; `.pair` supplies the additional account number itself. No new variable is required.
4. Run only one copy of this bot against these files. Start it once and check the console. Healthy registered sessions reconnect without a fresh pairing code.
5. From the verified main owner's WhatsApp account, send `.pair <international-digits>` for the authorized additional account. The returned code should appear in that same chat. On the additional account's phone, open WhatsApp → Linked devices → Link a device → Link with phone number instead, then enter the code and approve linking.
6. Wait for the connected confirmation. A brief 515 reconnect during linking is expected; no manual restart should be needed. A 401 rejection is a different condition and stops retries for that account.
7. Restart once after successful linking. Confirm the main account and each additional account reconnect without requesting another code. Test `.ping`, `.menu`, `.ai`, `.owner`, your group moderation, status features, `.vv`, `.savestatus` and `.hack` in their normal permission contexts.

### If a 401 rejection occurs

- **Additional account:** use `.pair <same-number>` again from the main owner after the failure notification. Only that rejected account's auth is privately archived before a new authorization attempt. Its SQLite settings remain.
- **Main account:** `.pair` cannot operate through a logged-out main connection. Stop the process and preserve the rejected primary auth as a private backup by renaming the actual folder on disk, then start with the same configured `AUTH_DIR` so a new folder can be created. Reauthorize on the main account's phone. Do this only after an explicit 401 rejection, not for a normal 515 restart. Never rename or delete `data/raymon.sqlite`.

## Validation and limits

Automated checks cover command registration and permissions, duplicate requests, concurrent account limits, code routing, notification failure, request and attempt timeouts, separate account databases/auth, credential persistence after a manager restart, 515 restarts, 401 suppression, listener cleanup, stale pairing results, and shutdown during authentication loading. Existing command/AI/media regression tests also run.

The integration test exercises `.pair` through real session-manager and bot classes, with genuine local Baileys auth persistence and SQLite, but **mocked WhatsApp transport**. It does not contact WhatsApp or generate a usable live pairing code.

Live tests still required on your host: main reconnection, a real code delivered to the requesting chat, account-holder approval, concurrent linked accounts, and persistence after a host restart. No live WhatsApp pairing success is claimed.
