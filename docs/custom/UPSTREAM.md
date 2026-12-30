# Upstream tracking & license notes

## Baseline

- Fork of `RocketChat/Rocket.Chat`, default-upstream branch `develop`.
- Baseline commit: `37b6a4842804874d043fec9c7b9ac791feb0eb96` (2026-12-29, `feat: custom video player...`).
- Clone at baseline is shallow (`--depth 1`). Deepen before the first real sync:

```sh
git fetch --unshallow origin
git fetch upstream develop
```

## Sync runbook

```sh
git fetch upstream develop
git checkout main
git merge upstream/develop        # or rebase; merge keeps shared history simple
# resolve conflicts: upstream wins in core files; custom behavior stays behind flags
yarn lint && yarn testunit        # plus affected e2e specs
git push origin main
```

Rules:

- Upstream sync merges that touch `ee/` need `[allow-ee]` in the merge commit message (e.g. `git merge -m 'sync upstream [allow-ee]' upstream/develop`) so the push-on-main `verify:custom` boundary check passes.
- Never edit `ee/` or `apps/meteor/ee/` for CE features; conflicts there are resolved upstream-first.
- Custom core edits must be listed in the REQ so sync conflicts are easy to resolve.
- If `main` is behind `upstream/develop` by more than ~1 week, open a sync task (outer loop).

## License notes

- Code outside `ee/` and `apps/meteor/ee/` is MIT (see root `LICENSE`).
- `ee/` and `apps/meteor/ee/` are under the Enterprise Edition license (`apps/meteor/ee/LICENSE`):
  production use requires a Rocket.Chat EE subscription; CE builds should not depend on them.
- Review both licenses before commercial distribution or rebranding.
