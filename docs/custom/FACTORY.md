# Custom Factory Kernel

This fork builds a custom product on top of Rocket.Chat. Upstream conventions still apply
(`CLAUDE.md`, `docs/*`); this file adds only the process layer for custom requirements.

## Repo & branches

- `origin` = `Truman-UAE/Rocket.Chat` (GitHub fork); `gitlab` = `uae-group4810253/Rocket-Chat` (GitLab chính sau khi chuyển dự án); `upstream` = `RocketChat/Rocket.Chat`.
- `main` = product branch. `develop` mirrors `upstream/develop`. Sync per `docs/custom/UPSTREAM.md`.
- Fork baseline is recorded in `docs/custom/UPSTREAM.md`.

## Where custom code lives

- Default: new `apps/custom-*` or `packages/custom-*` workspace; avoid editing core files.
- If core must change: wrap behind a feature flag and list the touched core files in the REQ.
- Do not depend on code under `ee/` or `apps/meteor/ee/` for a CE build (EE License — see `UPSTREAM.md`).

## Requirements (REQ)

- One custom requirement = one file `docs/custom/requirements/REQ-xxx.md` (copy `_TEMPLATE.md`).
- Door class: **two-way** (cheap to revert) or **one-way** (migration/schema, auth/SSO/permission,
  default settings, integrations/webhooks).
- Every REQ needs: machine-checkable Done, Boundary (what it must not do), Verification (command + evidence).

## Routing

| Work | Command / skill |
|---|---|
| Small feature / bug / refactor | `/ecc:orch-add-feature`, `/ecc:orch-fix-defect` (2 human gates) |
| MVP from a spec | `/ecc:orch-build-mvp <spec>` or `/ecc:gan-build --eval-mode playwright --skip-planner` |
| Review | `/ecc:orch-review` |
| Upstream sync | `docs/custom/UPSTREAM.md` |
| Skill evaluation | `eval-harness` |

## Verification (run before saying "done")

- Runbook + feature map + timings: `docs/custom/verify.md`; skill: `.claude/skills/rc-verify/SKILL.md`.
- Deterministic guardrails: `yarn verify:custom` (REQ docs + index, EE boundary, custom tests alongside code; `--base <ref>`, `--allow-ee` or `[allow-ee]` in commit/PR body, `--skip-test-check`). CI: `.github/workflows/ci-custom.yml`.
- Local CI gate: `yarn ci:local` (verify:custom, script tests, `format:check`, docs links, oxlint on changed files; add `--with-build` / `--with-e2e` / `--all-e2e`, `--base <ref>`, `--help`).
- Lint/format: `yarn lint`, `yarn format:check`
- Unit: `yarn testunit`; in `apps/meteor`: `.testunit:server`, `.testapi`
- E2E: start app with `TEST_MODE=true yarn dev`; in `apps/meteor`: `yarn test:e2e ./tests/e2e/<spec>.ts`
- Evidence: test output plus screenshot/video/trace. A bug fix needs a test that fails before and passes after.

## Gates & stop

- Gate 1: the REQ is approved by a human before code.
- Gate 2: evidence attached; a human opens the PR / takes it out of draft (upstream
  `docs/change-organization.md`), unless an override is written in the REQ.
- One-way doors: human approves merge. Two-way doors may auto-merge once trust exists (Stage 5).
- 3 consecutive failed retries: stop, record `blocked` and the reason in the REQ.
