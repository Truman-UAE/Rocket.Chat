---
name: rc-verify
description: Run the local Rocket.Chat app and Playwright e2e/unit checks to verify a custom REQ. Use before claiming a custom change is done.
---

# rc-verify

Full runbook and timings: `docs/custom/verify.md`.

## Steps

1. PATH: `export PATH="$HOME/.meteor:/Users/trucemad/.local/share/fnm/node-versions/v26.15.1/installation/bin:$PATH"`
2. Start app (background): `cd apps/meteor && TEST_MODE=true yarn dev`; wait for `curl -s http://localhost:3000/api/info` → 200 (~36s warm, ~126s cold).
3. Run the focused e2e spec from `apps/meteor`:
   `MONGO_URL='mongodb://127.0.0.1:3101/meteor?retryWrites=false' yarn test:e2e ./tests/e2e/<spec>.ts`
4. If rerun fails with `App already has an associated runtime`: stop dev, remove `apps/meteor/.meteor/local/db`, restart dev, rerun.
5. Local CI gate: `yarn ci:local` (verify-custom, script tests, format:check, docs links, oxlint on changed files; `--with-build` / `--with-e2e` / `--all-e2e` for slower checks, `--help` lists flags). Fix every `FAIL` before continuing. EE changes need `--allow-ee` or `[allow-ee]` in the commit/PR body.
6. Also run: `yarn lint`, `yarn format:check`, focused unit/API tests (`yarn testunit`, `.testunit:server`, `.testapi` as applicable).
7. Evidence to report: command output, e2e result, screenshot/video/trace path (e.g. `tests/e2e/.playwright/...`).

## Feature map (v0)

- Login/users: `tests/e2e/fixtures/userStates.ts`, `account-login.spec.ts`.
- Create channel: `POST /api/v1/channels.create` (pattern in `tests/e2e/retention-policy.spec.ts`).
- Open chat: `poHomeChannel.navbar.openChat(name)`; composer via `poHomeChannel.content`.
- Room edit: `poHomeChannel.roomToolbar.openRoomInfo()` → `poHomeChannel.tabs.room.btnEdit` → `poHomeChannel.tabs.editRoom.*`.
- Admin settings: `setSettingValueById` / `getSettingValueById` in `tests/e2e/utils`.
