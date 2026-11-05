# Automatic status heart reactions

This release implements a fixed-heart status-reaction mode using the installed official Baileys API. It improves recipient addressing and server acknowledgement handling. It does **not** claim that a real account has successfully displayed WhatsApp's native green-heart like: that still requires a live test with the status poster. There is no verified separate native-like API in the pinned library.

## Commands

Only this linked account's verified owner can change these settings. Settings stay in that account's existing SQLite database.

- `.statuslike on`: enable automatic views and fixed `❤️` status reactions.
- `.statuslike off`: disable automatic reactions. The separate status-view setting is retained.
- `.statusview on|off`: control automatic views separately.
- `.statusreact on|off`: existing general reaction toggle, using the currently selected style.
- `.setemoji fixed 🔥`, `.setemoji random`, `.setemoji list ❤️ 🔥`: select custom emoji mode instead of the fixed-heart style. Existing saved emoji choices remain available.
- `.statusstats`: distinguish requests, server acceptance, rejection, unanswered requests and failures. No counter claims a visible or delivered native like.
- `.statusexclude add|remove <number>`: existing contact exclusions, including statuses whose author is supplied as an LID when the phone alias can be verified.

The default style is now fixed heart. Existing reaction/view on/off choices remain unchanged on deployment. Use `.statuslike on` to explicitly enable both features. These owner-controlled status settings also work in private command mode; they do not enable public commands or automated group moderation.

## Implementation

`lib/status.js` owns the per-account queue, recipient resolver and acknowledgement waiters. `lib/bot.js` forwards received statuses and server acknowledgements and cancels waiters on socket closure. It uses only `sendMessage('status@broadcast', { react: ... }, { statusJidList: ... })`; it sends no fallback DM, text or promotional message to status owners.

When the sending account has an LID, recipients are resolved to LIDs before sending. The author's verified participant alternative is preferred; otherwise Baileys' own mapping store resolves the phone number. The sender's LID is included, aliases are deduplicated, and an unresolved phone recipient aborts the reaction rather than emitting a mixed PN/LID audience. PN-only sending accounts retain PN addressing. The original status-message reference is preserved in the reaction payload. No library files or authentication keys are patched/deleted.

Views are attempted before reactions; a failed view request does not prevent an otherwise valid reaction. Incoming content wrappers are normalized. Self statuses, unsupported messages, exclusions and duplicate submissions are skipped. Status events must actually be supplied by WhatsApp to this linked device; hidden or inaccessible statuses cannot be obtained.

Each reaction has a unique outgoing ID. Its acknowledgement waiter is registered **before** sending, so an early server response is not lost. A matching `status@broadcast` acknowledgement from the current socket is recorded as accepted or rejected, including safe numeric error codes such as 479. Missing acknowledgement after 12 seconds, disconnection, or an abandoned previous-process request is marked unconfirmed. A completed send promise does not override an earlier rejection. Shutdown clears waiters and drains the queue before the account database is closed.

The existing 30-attempt/hour cap, 1.5-second minimum spacing between attempts, and maximum queue of 100 pending statuses remain. The first eligible status has no artificial initial wait. Later statuses can wait for the previous request's acknowledgement. The bot cannot guarantee instant handling or notifications: rate limits, delivery of status events, network conditions, privacy settings and WhatsApp's server behavior apply.

The recipient correction addresses a concrete application problem described upstream in [issue 2794](https://github.com/WhiskeySockets/Baileys/issues/2794). A related [draft PR 2841](https://github.com/WhiskeySockets/Baileys/pull/2841) proposes similar recipient normalization but is not treated as a released or complete native-like fix. This project retains official `7.0.0-rc14` and does not install the draft branch or an unrelated fork.

## Deploy and test

1. Stop the hosting process once.
2. Upload the updated source project, including the **new `lib/status.js`**, updated `lib/bot.js`, `lib/database.js`, and `commands/` files. Keep all existing `data/`, `.env` and authentication directories. No new environment variable or pairing code is required for an authorized session.
3. Start with `STARTUP_FILE=index.js` and the existing `AUTH_DIR=./data/auth-fresh`.
4. As the verified account owner, send `.statuslike on`.
5. Ask a consenting contact whose statuses are visible to this account to post a fresh status. Check that the bot receives/views it and have the poster inspect the viewer list and notifications.
6. Run `.statusstats`. A server rejection or timeout means no like is confirmed. Even an accepted acknowledgement must be checked on the poster's phone. If the heart appears as an ordinary reaction rather than the native green-heart viewer-list like, report that distinction; do not describe it as a confirmed native-like implementation.
7. Test `.statuslike off`, contact exclusion, `.setemoji fixed 🔥`, and a second linked account with separate settings. Restart once and verify choices persist.

Automated tests mock the WhatsApp transport and validate heart payloads, PN/LID recipient resolution, early acknowledgements, rejection/timeout/disconnection handling, duplicate suppression, exclusion checks, rate limits, view failures, owner permissions, persistence and existing commands. These tests do not prove live status liking.
