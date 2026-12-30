# App lock

Users can lock the web/desktop client with a password of their own after a period of inactivity (1, 5, 15 or 30 minutes), optionally when the tab or app becomes hidden. The lock is per device and per user; the password hash never leaves the browser.

## Model

- The feature is behind the admin setting `Custom_AppLock_Enabled` (settings group **App lock**, default off). When off, the account page, sidebar item, overlay, admin action and local storage reads/writes are all skipped.
- The password is hashed with WebCrypto PBKDF2-HMAC-SHA-256 (16-byte random salt, 310k iterations, 32-byte hash). The record lives in `localStorage` under `Custom_AppLock:<userId>` together with timeout, lock-on-hidden and the `resetAt` marker seen when saving; `Custom_AppLock_Locked:<userId>` holds the locked flag and `Custom_AppLock_Activity:<userId>` the shared last-activity timestamp. Logout keeps these keys, so the lock survives signing out and back in.
- Idle detection listens to `mousemove`, `mousedown`, `touchend`, `keydown` and window `focus`. It trusts elapsed wall-clock time on timer fire, `visibilitychange` and `focus`, so throttled hidden-tab timers do not delay locking. Lock state, record changes and activity synchronize across tabs through `storage` events.
- The overlay is a fixed, opaque, full-viewport dialog rendered in a portal; it only locks the UI (session, DDP and API are untouched).
- Forgot password: an admin uses **Reset app lock** in **Admin > Users**, which calls `POST /v1/users.resetAppLock` (permission `edit-other-user-info`). The server stores `users.appLockResetAt`; clients clear their local record when the marker is newer than the stored `resetAt`.
- Code lives in `apps/meteor/client/custom/appLock/`; the account page is `/account/app-lock`. The admin reset action is in `apps/meteor/client/views/admin/users/hooks/useResetAppLockAction.tsx`.

## Gaps

- Locking is UI-only: clearing `localStorage` or using devtools bypasses it, and it does not protect against someone with access to the machine.
- Multi-tab `storage` synchronization and the desktop webview are implemented but not covered by e2e tests; desktop multiple-window/multi-account behavior is unverified.
- No delay or limit on wrong password attempts.
- PBKDF2 uses 310k iterations and the minimum password length is 6, both below current OWASP guidance (600k / 8); kept per the Gate 1 decision, and the record stores `iterations` so the work factor can be raised without invalidating existing hashes.
- System sleep locks on return (wall-clock based); moving the system clock backwards can delay locking.
- Disabling `Custom_AppLock_Enabled` hides and ignores the lock without freeing the stored record; re-enabling the flag applies the stored record again.
- Logout keeps every user's `Custom_AppLock*` keys on the device, so on a shared browser a later user (or a script on the origin) can read earlier users' salt/hash records; the lock is UI-only and clearable.
- Only English strings are added; other locales fall back to `en`.
