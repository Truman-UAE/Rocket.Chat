# Verification runbook (Phase 1)

Đo trên máy này (macOS arm64, 14 cores, 36 GB RAM), 2026-12-30, nhánh `main` commit `1681d36a`.

## Toolchain đã cài

- Node 26.15.1 (pinned `volta.node`) qua fnm: `/Users/trucemad/.local/share/fnm/node-versions/v26.15.1/installation/bin`
- Meteor 3.6.3: `~/.meteor`
- Yarn 4.18.1 (packageManager), Rust cargo 1.93.1 (rust-toolchain tự dùng 1.88.0), Docker 29.10.2
- PATH cho mọi lệnh:

```sh
export PATH="$HOME/.meteor:/Users/trucemad/.local/share/fnm/node-versions/v26.15.1/installation/bin:$PATH"
```

## Node mặc định của máy (sửa 2026-12-30)

Nguyên nhân Orca setup hook fail `node v22.22.3 does not satisfy >=26.15.0 <27`: `~/.hermes/node/bin/node` (v22) đứng đầu PATH trong `~/.zshrc`.
Đã sửa: `fnm default 26.15.1`; `~/.hermes/node/bin/node` -> symlink tới Node 26.15.1 (bản cũ giữ ở `node.v22.22.3.bak`); `~/.local/bin/node` trỏ theo cùng symlink.
Kiểm tra: `zsh -lic 'node -v; yarn -v'` -> `v26.15.1` + `4.18.1`. Nếu shell cũ vẫn thấy v22, mở shell mới hoặc export PATH `$HOME/.meteor:/Users/trucemad/.local/share/fnm/node-versions/v26.15.1/installation/bin:$PATH`.

## Thời gian đo được

| Bước | Lệnh | Thời gian |
|---|---|---|
| Cài dependencies | `yarn install` (root) | 312s (~5m11s) |
| Build workspace packages | `yarn build` (root) | 166s (~2m45s) |
| Dev server (cold, gồm turbo build) | `cd apps/meteor && TEST_MODE=true yarn dev` | 126s tới `/api/info` 200 |
| Dev server (warm, DB mới) | như trên | 35–36s |
| E2E 1 spec (gồm global-setup) | `MONGO_URL=... yarn test:e2e ./tests/e2e/account-login.spec.ts` | 17s (test 4.3s) |
| Cài Playwright chromium-1169 | `yarn playwright install chromium` | tải 125.8 MiB ~100s; installer treo sau khi tải → giải nén tay (xem dưới) |

Ghi chú: lần `yarn build` đầu tiên fail `@rocket.chat/cas-validate` (`TS2307: Cannot find module 'cheerio'`), chạy lại thì pass (flake lần đầu sau install).

## Chạy app + e2e local

1. Dev server (nền):

```sh
cd apps/meteor && TEST_MODE=true yarn dev
# chờ: curl -s http://localhost:3000/api/info  → HTTP 200
```

Ports: Vite 3000, Meteor 3100, Mongo bundled 127.0.0.1:3101 db `meteor`
(dữ liệu ở `apps/meteor/.meteor/local/db`).

2. E2E (trong `apps/meteor`):

```sh
MONGO_URL='mongodb://127.0.0.1:3101/meteor?retryWrites=false' \
  yarn test:e2e ./tests/e2e/<spec>.ts
```

- `tests/e2e/config/global-setup.ts` tự chèn user fixtures (admin + user1..), cài test app, cấu hình OAuth/omnichannel.
- **Chạy lại lần 2 trên cùng DB bị lỗi `App already has an associated runtime`** → reset: dừng dev, xoá `apps/meteor/.meteor/local/db`, bật lại dev (~36s), chạy lại.
- Playwright cần `chromium-1169`; nếu installer treo sau khi tải xong, giải nén tay zip trong `/var/folders/gn/_63wrd6j4hj_g_76xhbn6cf40000gn/T/playwright-download-chromium-mac15-arm64-1169.zip` vào `~/Library/Caches/ms-playwright/chromium-1169` rồi `touch INSTALLATION_COMPLETE DEPENDENCIES_VALIDATED`.

## Feature map v0 (vùng REQ-001/002/003)

- Auth/login: `tests/e2e/account-login.spec.ts`; fixtures `tests/e2e/fixtures/userStates.ts` (admin/user1), storageState.
- Tạo channel: API `POST /api/v1/channels.create` (mẫu trong `tests/e2e/retention-policy.spec.ts` `beforeAll`); mở chat: `poHomeChannel.navbar.openChat(name)`.
- Composer/gửi tin: page objects dưới `tests/e2e/page-objects/` (`poHomeChannel.content...`).
- Room info/edit: `poHomeChannel.roomToolbar.openRoomInfo()`, `poHomeChannel.tabs.room.btnEdit`, `poHomeChannel.tabs.editRoom.*` (`edit-room-flextab.ts`; retention: `pruneAccordion`, input `retentionMaxAge`).
- Admin settings: `setSettingValueById` / `getSettingValueById` (`tests/e2e/utils`).
- Unit/API: `yarn testunit` (jest + node:test; trong `apps/meteor`: `.testunit:server`, `.testapi`). Lint/format: `yarn lint`, `yarn format:check`.

## Lưu ý

- Không commit `apps/meteor/.meteor/local`.
- Port 3000/3100/3101 phải trống trước khi start dev.
