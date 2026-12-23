# Changelog

## [2026-12-22]

### Security
- All CRM routes under `questbook/v1` now require `manage_options`. They were public before.
- `/webhooks/twilio` checks `X-Twilio-Signature` when the Twilio Auth Token connector is set.
- `/webhooks/email` checks a shared secret when the new Questbook Email Webhook Secret connector is set.
- Until its credential is set, each webhook still accepts unverified deliveries and logs them.

### Fixed
- `GET /me` and `GET /me/client-data` work again. They need sign-in, return only the caller's own contact, and leave out staff notes, source and board stages.
- The quest progress write is back at `/contacts/{id}/quests/{quest_id}` (administrators only). It had been merged into `/me`, where it accepted any contact id.
