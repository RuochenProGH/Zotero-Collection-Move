# Changes

## 1.1.0

- Preserve native drop refusals and revalidate before moving.
- Use the same data operation and recovery for menu moves and eligible drags.
- Keep native behavior and error propagation for unrelated drops.
- Separate the Zotero 10.0.8 transaction workaround from UI code, and restrict
  installation and execution to that exact version.
- Clean up owned callbacks by identity after rollback; cover failures after
  the work resolves, and distinguish post-commit errors.
- Reload only affected data types, reject unsaved item edits, and require a
  restart when recovery cannot be confirmed or post-commit handling fails.
- Preserve the restart requirement across disable/re-enable.
- When Zotero rejects dragging items already present in the destination,
  use the Move menu instead.

## 1.0.0

- Initial menu replacement and move-by-default dragging.
- Superseded by 1.1.0 following design review.
