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
| [REQ-001](REQ-001.md) | Tin nhắn tự xoá sau một khoảng thời gian | two-way | merged (PR #1; change PR #4) |
| [REQ-002](REQ-002.md) | Đặt password để tự động khoá màn hình app | two-way | merged (PR #2) |
| [REQ-003](REQ-003.md) | Mật khẩu xoá toàn bộ nội dung tin nhắn khẩn cấp | one-way | merged (PR #3) |
