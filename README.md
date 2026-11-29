# Zotero Collection Move

Replace **Add to Collection** and **Remove Item from Collection** in the item
right-click menu with **Move to Collection…**. Drag items between collections
to move them by default.

## Install

Version **1.1.0**, built specifically for Zotero **10.0.8**; tested on Windows.
Other Zotero versions are deliberately excluded until their internals are reviewed.

1. Download **zotero-collection-move-1.1.0.xpi** from the
   [latest release](https://github.com/RuochenProGH/Zotero-Collection-Move/releases/latest).
2. Open Zotero → **Tools → Plugins**.
3. Choose the gear menu → **Install Plugin From File…**, then select the XPI.

Download the XPI asset, not GitHub's source-code ZIP. If building from source,
the XPI is generated in `dist/`.

The plugin activates without restarting Zotero. Disable or remove it in Plugins
to restore the original menus and drag behaviour.

## Behaviour

- In a collection, select one or more items, right-click, and choose
  **Move to Collection… → destination**. Nested collections appear as submenus.
- A move adds the destination membership and removes the source membership.
  It preserves other collection memberships, child notes, attachments, and files.
- The menu can move to a collection that already contains the item, removing
  the source membership. The source itself is disabled in the destination menu.
- Dragging items from one collection onto another in the same library moves
  them by default. Hold **Ctrl** to copy membership instead (**Option** on macOS).
- Native drop refusals are preserved. Zotero refuses a drag when all selected
  items already belong to the destination; use the Move menu for that case.
- A move is one Zotero **Undo** operation; **Redo** reapplies it.
- The menu is disabled outside a single editable collection, or for an ineligible
  selection. It never guesses which memberships to remove from My Library,
  a search, or a combined collection view. Items shown only through recursive
  subcollection display must be moved from their actual source collection.
- Dragging from My Library/searches, across libraries, dropping external files,
  and dragging collection folders retains Zotero's native behaviour.
- “Remove from My Publications” and “Remove from Recently Read” are retained.
- Finish unsaved item edits before moving. A move will not save those edits
  as a side effect.

The plugin changes collection membership only when you choose a destination
or drop items. Installing it does not reorganize existing items.

## Development

No build dependencies beyond Python:

```sh
python build.py
```

The XPI contains only `manifest.json`, `bootstrap.js`, `transaction-compat.js`,
and the CC0 license.
Source and integration tests are provided in this directory. See
[TESTING.md](TESTING.md) for test coverage and how to reproduce it.

Zotero can check this repository's `updates.json` for compatible releases.
The update manifest includes the release XPI's SHA-256 checksum. Update checks
contact GitHub; the plugin does not upload library contents or collect telemetry.

Implementation follows Zotero's
[plugin lifecycle documentation](https://www.zotero.org/support/dev/zotero_7_for_developers)
and the installed 10.0.8 application's menu and collection-tree code.

License: **CC0-1.0**.

## Transaction handling and limits

Menu moves and eligible same-library item drags share one operation using
Zotero's collection methods and one transaction. There are no direct SQL writes.
Unrelated drags use Zotero's original handler and propagate its errors unchanged.

Zotero 10.0.8 can retain commit callbacks after a failed transaction. A separate,
version-checked compatibility module removes callbacks belonging to this
operation on rollback, including a failure after the operation's work finishes.
It still accesses a private callback list; this dependency has not been eliminated.
Unexpected callbacks already queued before the operation prevent plugin writes.

A first commit callback distinguishes a saved change from rollback. After a
rollback, recovery reloads collection membership and item bookkeeping, rather
than all loaded fields. A recovery failure, uncertain outcome, or error after
commit blocks further plugin moves until Zotero restarts, including across
disable/re-enable. This does not stop Zotero's own background operations.

These safeguards are tested with injected failures. They are not a guarantee
against disk corruption, every concurrent extension, or every possible host
failure. A Zotero-level fix remains preferable to this compatibility module.
