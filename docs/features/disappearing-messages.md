# Disappearing messages (REQ-001)

Per-room timed deletion of messages, distinct from the built-in retention policy.

## Model

- A room stores its TTL in `disappearing.ttlDays` (allowed values: 1, 3, 7, 14, 30, 180, 365 days; absent or `null` means Off). The setting is changed through `rooms.saveRoomSettings` with `disappearingTtlDays`, guarded by `edit-room`.
- A message sent while the room has a TTL gets `expiresAt` = send time + TTL. Messages sent before the TTL was enabled keep no `expiresAt` and are not touched when the TTL changes or is turned off.
- Messages are removed by an app-level worker (every 60 seconds; 2 seconds under `TEST_MODE=true`, overridable with `DISAPPEARING_MESSAGES_INTERVAL_MS`). It deletes expired messages through the model, so they enter the 30-day trash, broadcasts `notify.deleteMessageBulk`, clears read receipts, and updates the room's last message. Files and attachments are kept.

## Feature flag

`Custom_DisappearingMessages_Enabled` (default `true`) hides the edit-room control. While `false`, new messages do not get `expiresAt` and the worker does not run.

## Gaps

- The edit-room control is shown for public channels and private groups (`c`/`p`) only. The server-side behavior works for any room carrying `disappearing.ttlDays`.
- Expired messages stay in `rocketchat__trash` for 30 days; they are not purged early.
- If retention policy and disappearing messages are both active, whichever deletes a message first wins; retention's pinned/thread settings are unaffected.
- Expired message deletion does not update thread counts, refresh discussion metadata, or run `afterDeleteMessage` hooks.
- Uploaded files and attachments are intentionally kept per the REQ-001 decision.
- System messages (`MessageService.saveSystemMessage`) and imported messages (`insertMessage`) do not receive `expiresAt` and do not expire.
- `sendMessage` resolves the room TTL by loading the room only when the passed room object has no document fields; a partial room that includes `msgs` but not `disappearing` is treated as a full room and resolves to Off.
- The worker timer runs in every server process with only a process-local guard, so concurrent instances can overlap deletes and double-decrement room counters/last message.
- `expiresAt` appears in message response schemas; only `rooms.saveRoomSettings` has a changelog row (message-returning endpoints' changelogs are pending).
- The room TTL is typed as `number` in the room schema, model methods and REST props; only the edit form narrows to the allowed TTL union, and the REST enum validates HTTP callers.
- The worker's `api.broadcast` and `notifyOnRoomChangedById` calls are fire-and-forget (`void`), matching existing cleanup code; their rejections are not awaited.
- `DISAPPEARING_MESSAGES_INTERVAL_MS` accepts any truthy number, including negative or infinite values.
- The e2e spec does not delete the channel it creates.
