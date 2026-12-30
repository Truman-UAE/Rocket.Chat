# Emergency wipe

An admin can set one workspace-wide emergency password. Entering it on the anonymous `/emergency-wipe`
screen wipes every message's content in the workspace immediately (no confirmation): message documents
stay for metadata (`rid`, `u`, `ts`, `_id`, thread/discussion links), their content fields are blanked and
unset, `_hidden` is set so history reads as empty, message trash is purged, and uploaded files (including
derived thumbnails) are deleted from storage. Room and subscription counters are reset to zero.

The password is stored as a bcrypt hash+salt in the hidden setting `Custom_EmergencyWipe_PasswordHash`;
`Custom_EmergencyWipe_Enabled` gates both the screen and the endpoint. Admin setup lives in
`/admin/settings/EmergencyWipe`. The trigger endpoint is unauthenticated (the password is the auth) and
records `emergency-wipe.performed` in `ServerEvents` with actor, ip, user-agent and counts. Every attempt
is recorded before verification, a global budget caps bcrypt verifications at 20 per rolling minute, and
wrong passwords are rate limited per IP and workspace-wide with exponential backoff; a locked-out caller
with the correct password can still wipe while the budget allows. Wipe is batched, idempotent and safe to
retry. Requirement and decisions: [`REQ-003.md`](../custom/requirements/REQ-003.md).

## Gaps

- Every attempt is recorded in `ServerEvents` before verification and a global budget rejects requests
  with 429 before bcrypt once more than 20 `emergency-wipe.attempt` events fall in the last minute; a
  rejected attempt is removed again so it does not extend the window, and `Retry-After` comes from the
  oldest counted attempt. This bounds guessing regardless of IP or header spoofing. A sustained stream
  of admitted attempts can keep the budget full and deny a correct caller until a slot frees (up to a
  60-second wait per window, repeatable). A correct password still bypasses the exponential lockout
  while the budget allows.
- The per-IP key comes from `requestIp`: with `HTTP_FORWARDED_COUNT=0` it uses the socket address, and
  with proxies configured it uses the trusted `X-Forwarded-For` hop (empty hops ignored) before falling
  back to `X-Real-IP`. A direct deployment that leaves `HTTP_FORWARDED_COUNT` at its default (1) still
  accepts client headers; the global verification budget caps guesses in that case.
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
- API coverage lives in the Playwright e2e and service unit tests; there is no dedicated
  `tests/end-to-end/api/emergency-wipe.ts` file yet.
