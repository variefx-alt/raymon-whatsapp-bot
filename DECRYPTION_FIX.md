# Message delivery recovery

This update keeps the official `@whiskeysockets/baileys@7.0.0-rc14` dependency. It was the latest published release checked on 5 November 2026. No session reset, database migration or new environment variable is required.

## Verified application gaps

- The old outgoing retry cache matched only one exact chat address. WhatsApp can request the same message using its verified phone-number/LID counterpart, causing an otherwise available message to be missed. Lookup now resolves the counterpart through this account's Baileys LID mapping. It never searches globally by message ID or across accounts.
- The cache was entirely in memory. A hosting process restart lost the original messages needed for later resend receipts. The cache now survives restarts, preserving the actual protobuf, including media references and binary fields.
- The `useUserDevicesCache: false` option supplied by the wrapper is not forwarded from `sendMessage()` to `relayMessage()` in rc14. The socket now receives the supported `userDevicesCache` implementation with a 30-second expiry and a bounded size. Device-change notifications can invalidate it normally. It is fresh for each connection; the bot does not repeatedly erase Signal keys or force session recreation on every send.
- The library's logger was entirely silent. Selected decryption/retry failures now produce fixed, rate-limited diagnostic events (`decrypt_failed`, `retry_failed`, `retry_session_failed`). Raw objects, message bodies, numbers and key material are discarded before logging. This makes persistent live failures distinguishable without exposing credentials.

These are verified weaknesses in recovery, not proof that every screenshot's placeholder had the same cause. WhatsApp protocol behavior, the recipient's linked devices and session state can still cause failures. The bot cannot promise that old placeholders will become readable. No successful live decryption or delivery is claimed from automated tests.

## Storage and authentication

Each account uses its existing authentication directory and unchanged credentials. A private `.outgoing-retry.json` file beside those credentials holds only outgoing protobufs for resend, not downloaded image/video files or incoming view-once media. It is a sensitive local cache, not encrypted at the application layer; keep it private like the rest of the authentication directory. File permissions are `0600`.

Entries expire after 15 minutes. Limits are 500 entries and 8 MiB of encoded protobuf payload per account (the JSON/base64 file is larger). Expired entries are removed on access, on startup, on clean shutdown, and once per minute while running. A stopped deployment cannot run cleanup; expired entries left on disk are discarded on the next startup. The migration backup excludes this transient cache. Do not upload runtime authentication folders, backups or this cache to GitHub.

The bot retains Baileys' authenticated retry and automatic session-recovery mechanisms. Authentication writes, 401 logout handling, 515 reconnects, per-account `.restart`, command permissions and incoming-message replay filtering remain intact.

## Deploy on Bot-Hosting.net

1. Stop the hosting process once before replacing source files.
2. Update `lib/delivery.js` and `lib/bot.js` from this release. The updated tests and this document can also be uploaded; all other existing source files remain compatible.
3. Preserve `.env`, `data/raymon.sqlite`, `data/accounts`, all authentication directories and backups. Keep `AUTH_DIR=./data/auth-fresh` and `STARTUP_FILE=index.js`. Node 24 is compatible with this project's loader. No dependency change is needed.
4. Start the process. Existing authorized accounts should reconnect using their saved credentials. Do not generate a fresh pairing code or rename authentication directories merely to deploy this update. A session explicitly rejected with 401 still requires the account holder's authorization.

## Verification

Automated tests use real Baileys protobuf encoding with mocked WhatsApp transports. They verify PN/LID lookup, peer/account isolation, restart persistence of text/media references, binary-field preservation, cache expiry/size limits, failed sends, device-cache invalidation, private file permissions, safe diagnostic logging and authentication-backup preservation. The full suite also exercises existing commands, pairing/reconnect state handling, moderation permissions, AI mocks, games and away replies.

Live WhatsApp checks still required:

1. With a separate consenting recipient, send fresh `.ping` and `.menu` requests. Verify the actual text/image appears on both accounts, including self-chat if the owner and bot are the same account.
2. Test ordinary photo/video delivery and an accessible status with `.savestatus`. Confirm the recipient can open the media; a completed send call alone is not proof of decryption.
3. Use account A's `.restart` while B answers `.ping`. Verify only A reconnects, and fresh messages remain readable afterward.
4. Restart the hosting process once and repeat with each saved account. Confirm there is only one running hosting instance for these authentication directories.
5. If fresh messages still fail, retain the timestamp, command, direction (received by bot or sent by bot), and any fixed recovery event/status code. Share those diagnostics without authentication files, message bodies, phone numbers or keys. Further fixes must follow the observed failure; do not repeatedly delete working sessions.

Native green-heart status likes are separate from message decryption and are not claimed as fixed by this update.
