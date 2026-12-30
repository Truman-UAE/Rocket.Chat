# Emergency wipe

An admin can set one workspace-wide emergency password. Entering it on the anonymous `/emergency-wipe`
screen wipes every message's content in the workspace immediately (no confirmation): message documents
stay for metadata (`rid`, `u`, `ts`, `_id`, thread/discussion links), their content fields are blanked and
unset, `_hidden` is set so history reads as empty, message trash is purged, and uploaded files (including
derived thumbnails) are deleted from storage. Room and subscription counters are reset to zero.

The password is stored as a bcrypt hash+salt in the hidden setting `Custom_EmergencyWipe_PasswordHash`;
`Custom_EmergencyWipe_Enabled` gates both the screen and the endpoint. Admin setup lives in
`/admin/settings/EmergencyWipe`. The trigger endpoint is unauthenticated (the password is the auth) and
records `emergency-wipe.performed` in `ServerEvents` with actor, ip, user-agent and counts; wrong
passwords are rate limited per IP and workspace-wide with exponential backoff. Wipe is batched, idempotent
and safe to retry. Requirement and decisions: [`REQ-003.md`](../custom/requirements/REQ-003.md).

## Gaps

- Lockout check and failure recording are not atomic: a concurrent burst of wrong passwords (especially
  across rotated `X-Real-IP` values) can pass the threshold in one window (mitigated by the 10/min route
  limiter, bcrypt cost, and the workspace-wide cap once failures are recorded).
- The per-IP key comes from `requestIp`, which trusts `X-Real-IP`/`X-Forwarded-For` per
  `HTTP_FORWARDED_COUNT` (default 1); a direct deployment without a trusted proxy can rotate the header.
  The workspace-wide failure cap bounds guessing but lets an attacker temporarily lock the screen (DoS),
  including callers with the correct password.
- The message cursor walks `_id` (a random id, not insertion order), so a message inserted during a wipe
  can be missed and remain visible after room counters were reset.
- Wipe is synchronous inside the HTTP request; very large workspaces can exceed client/HTTP timeouts.
  There is no cross-collection transaction; notifications are best-effort, and a crash between hiding and
  notifications can drop broadcasts even though room counters are reset idempotently before hiding.
- Upload deletion is best-effort: a failed storage/row delete is logged and the wipe continues; because
  the message's file refs are then unset/hidden (and trash purged), the failed file is not retried by a
  later wipe and can remain orphaned in storage.
- The emergency screen maps 401/429 by matching the server's English error text because
  `API.v1.unauthorized`/`tooManyRequests` carry no `errorType`.
- Hidden message metadata remains in the database and can affect message-based analytics; `lm` is kept.
- Password length limits (8–256) are duplicated in the request schema and the admin form; the e2e spec
  expects an unset password and needs a fresh DB (or cleared `Custom_EmergencyWipe_PasswordHash`) to rerun.
- The wiped content field list lives in one place in `Messages` (`messageContentFields`, including
  `channels` and omnichannel fields `navigation`, `transferData`, `requestData`, `comment`, `token`,
  constrained at compile time to known message keys), but there is no direct model test asserting the
  Mongo filter/`$unset`; service tests mock the model.
- Attachment deletion within a batch runs serially one file at a time, which can be slow for
  workspaces with many uploads; kept serial to avoid races on the shared dedupe set in the MVP.
- API coverage lives in the Playwright e2e and service unit tests; there is no dedicated
  `tests/end-to-end/api/emergency-wipe.ts` file yet.
