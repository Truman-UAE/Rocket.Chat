# Custom requirements

Each custom requirement lives in `REQ-xxx.md`, created from `_TEMPLATE.md`.

## Flow

1. Copy `_TEMPLATE.md` to `REQ-<next>.md` and fill Intent, Done, Boundary, Door class.
2. Human approves it (Gate 1).
3. Implement with `/ecc:orch-add-feature`, `/ecc:orch-build-mvp`, or `/ecc:orch-fix-defect`.
4. Attach verification evidence; human opens the PR / takes it out of draft (Gate 2).
5. Merge. One-way doors need a human approver; two-way doors may auto-merge once trust exists.

## Index

| REQ | Title | Door | Status |
|---|---|---|---|
| — | (none yet) | — | — |
