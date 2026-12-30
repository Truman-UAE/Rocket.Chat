# Disappearing messages (REQ-001)

Per-room timed deletion of messages, distinct from the built-in retention policy. While a TTL
is enabled on a room, the room is emptied on a repeating schedule: every message in the room
is deleted at each clear point, then the next clear point is scheduled one TTL later.

## Model

- A room stores `disappearing.ttlDays` (allowed values: 1, 3, 7, 14, 30, 180, 365 days) and
  `disappearing.nextClearAt` (the next time the room is emptied). Absent `disappearing` means
  Off. The setting is changed through `rooms.saveRoomSettings` with `disappearingTtlDays`,
  guarded by `edit-room`.
- Enabling a TTL or changing it to another value sets `nextClearAt = now + ttlDays`; saving the
  same value keeps the existing `nextClearAt`, or schedules one if a legacy room has none.
  Turning the TTL off unsets `disappearing`, so remaining messages stay and no further clear is
  scheduled.
- An upgrade migration schedules a clear point for rooms that already carry a TTL but no
  `nextClearAt`, one TTL after the migration runs.
- Messages carry no per-message expiry; a message lives until the room's next clear point.
  This applies to messages sent before the TTL was enabled as well as messages sent after it.
- A worker runs every 60 seconds (2 seconds under `TEST_MODE=true`, overridable with
  `DISAPPEARING_MESSAGES_INTERVAL_MS`) and finds rooms with `disappearing.nextClearAt <= now`
  through a sparse index on `disappearing.nextClearAt`.
  For each due room it deletes every message through the model, so messages enter the 30-day
  trash, it broadcasts `notify.deleteMessageBulk`, clears read receipts, and resets the room's
  last message and message count. It then advances `nextClearAt` by whole TTL intervals until
  the value is after `now` (missed milestones are skipped with a single clear) and notifies the
  room change. Files and attachments are kept.
- A failure in one room is logged and does not stop the other due rooms; the failed room's
  `nextClearAt` is left unchanged so it is retried on the next tick.

## Feature flag

`Custom_DisappearingMessages_Enabled` (default `true`) hides the edit-room control and stops
the worker from running. While `false`, rooms keep their stored TTL and `nextClearAt`.

## Gaps

- Rooms saved before the room-clear behaviour that carry `disappearing.ttlDays` without
  `disappearing.nextClearAt` get their first clear one TTL after the upgrade migration runs,
  not one TTL after the TTL was originally set. Any legacy `expiresAt` values already stored
  on messages are ignored; those messages are deleted at the room's next clear.
- A clear deletes and broadcasts every message of the room in one pass rather than in batches;
  a very large room holds all deleted message ids in memory and sends them in one
  `notify.deleteMessageBulk` event.
- The worker timer runs in every server process with only a process-local guard, so concurrent
  instances can overlap clears and double-broadcast or double-decrement room counters. A clear
  update only applies when `nextClearAt` still holds the value the worker read, so it does not
  overwrite a TTL change that happened meanwhile.
- A message inserted while a room is being cleared can miss that clear and remain until the
  next cycle.
- Message deletion does not update thread counts, refresh discussion metadata, or run
  `afterDeleteMessage` hooks.
- Pinned messages are not excluded from a clear; messages stay in `rocketchat__trash` for 30
  days and are not purged early.
- If retention policy and disappearing messages are both active, whichever deletes a message
  first wins; retention's pinned/thread settings are unaffected.
- Uploaded files and attachments are intentionally kept per the REQ-001 decision.
- The edit-room control is shown for public channels and private groups (`c`/`p`) only. The
  server-side behavior works for any room carrying `disappearing.ttlDays`.
- `disappearing.nextClearAt` appears in room response/publish fields; only
  `rooms.saveRoomSettings` has a changelog row (room-returning endpoints' changelogs are
  pending).
- The room TTL is typed as `number` in the room schema, model methods and REST props; only the
  edit form narrows to the allowed TTL union, and the REST enum validates HTTP callers.
- The worker's `api.broadcast` and `notifyOnRoomChangedById` calls are fire-and-forget (`void`),
  matching existing cleanup code; their rejections are not awaited.
- `DISAPPEARING_MESSAGES_INTERVAL_MS` accepts any truthy number, including negative or infinite
  values.
- The e2e spec does not delete the channel it creates.
