/* Integration checks run inside a disposable Zotero installation. */
(async () => {
  const base = Services.dirsvc.get("ProfD", Ci.nsIFile).parent.path;
  const results = [];
  async function record(name, details = {}) {
    results.push({ name, ...details });
    await IOUtils.writeJSON(PathUtils.join(base, "results.json"), results);
  }
  function check(value, message) { if (!value) throw new Error(message); }
  async function until(fn, label) {
    for (let n = 0; n < 300; n++) {
      if (await fn()) return;
      await Zotero.Promise.delay(50);
    }
    throw new Error("Timed out: " + label);
  }
  try {
    await Zotero.uiReadyPromise;
    await record("ready", { version: Zotero.version, dataDir: Zotero.DataDirectory.dir });
    check(Zotero.DataDirectory.dir === PathUtils.join(base, "data"), "Unsafe data directory");
    const win = Zotero.getMainWindow(), pane = win.ZoteroPane;
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    let addon = await AddonManager.getAddonByID("collection-move@local.invalid");
    const restart = await IOUtils.exists(PathUtils.join(base, "restart.flag"))
      && (await IOUtils.readUTF8(PathUtils.join(base, "restart.flag"))).trim() === "restart";
    if (!restart) {
      if (addon) await addon.uninstall();
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(PathUtils.join(PathUtils.parent(base), "dist", "zotero-collection-move-1.1.0.xpi"));
      const install = await AddonManager.getInstallForFile(file);
      check(!install.error, "Installer rejected XPI: " + install.error);
      await install.install();
      addon = await AddonManager.getAddonByID("collection-move@local.invalid");
    }
    check(addon?.isActive && !addon.appDisabled, "Plugin inactive");
    await record(restart ? "restart-active" : "installer-pass", { version: addon.version });
    const libraryID = Zotero.Libraries.userLibraryID;
    async function collection(name, parentID) {
      const c = new Zotero.Collection();
      c.libraryID = libraryID; c.name = name;
      if (parentID) c.parentID = parentID;
      await c.saveTx(); return c;
    }
    const a = await collection("Source"), b = await collection("Destination");
    const other = await collection("Unrelated"), child = await collection("Nested destination", b.id);
    async function item(name, collections) {
      const i = new Zotero.Item("book"); i.libraryID = libraryID;
      i.setField("title", name); i.setCollections(collections); await i.saveTx(); return i;
    }
    const one = await item("First", [a.id, other.id]);
    const two = await item("Second", [a.id, b.id]);
    const note = new Zotero.Item("note"); note.parentID = one.id;
    note.setNote("Child remains attached"); await note.saveTx();
    const tree = pane.collectionsView;
    async function select(c, ids) {
      await tree.selectByID("C" + c.id);
      await pane.itemsView.waitForLoad();
      await pane.itemsView.selectItems(ids);
      await pane.buildItemContextMenu();
    }
    const menu = win.document.getElementById("zotero-itemmenu");
    const add = menu.querySelector(".zotero-menuitem-add-to-collection");
    const remove = menu.querySelector(".zotero-menuitem-remove-items");
    const popup = win.document.getElementById("zotero-add-to-collection-popup");
    await select(a, [one.id, two.id]);
    check(add.getAttribute("label") === "Move to Collection…" && !add.disabled, "Move menu missing");
    check(remove.hidden, "Remove collection menu still visible");
    const originalCount = menu.children.length;
    popup.dispatchEvent(new win.Event("popupshowing", { bubbles: true, cancelable: true }));
    const sourceEntry = popup.querySelector('menuitem[value="C' + a.id + '"]');
    check(sourceEntry.disabled, "Source not disabled");
    const targetEntry = popup.querySelector('menuitem[value="C' + b.id + '"]');
    check(targetEntry && !targetEntry.disabled, "Destination missing");
    check(popup.querySelector('menuitem[value="C' + child.id + '"]'), "Nested target missing");
    check(a.hasItem(one.id), "Opening menu modified data");
    targetEntry.dispatchEvent(new win.Event("command", { bubbles: true }));
    await until(() => b.hasItem(one.id) && !a.hasItem(two.id), "menu move");
    check(!a.hasItem(one.id) && other.hasItem(one.id) && b.hasItem(two.id), "Membership loss");
    check(note.parentID === one.id, "Child detached");
    check(menu.children.length === originalCount, "Native menu indexes changed");
    await record("menu-move-multiple-existing-target-nested-and-child-pass");
    await until(() => Zotero.UndoHistory.canUndo(), "undo availability");
    check(await Zotero.UndoHistory.undo(), "Undo declined");
    check(a.hasItem(one.id) && a.hasItem(two.id) && !b.hasItem(one.id)
      && b.hasItem(two.id) && other.hasItem(one.id), "Undo did not restore memberships");
    check(await Zotero.UndoHistory.redo(), "Redo declined");
    check(!a.hasItem(one.id) && b.hasItem(one.id), "Redo failed");
    await record("single-step-undo-redo-pass");

    async function reset() {
      await Zotero.DB.executeTransaction(async () => {
        await a.addItems([one.id]); await b.removeItems([one.id]);
      });
      await select(a, [one.id]);
    }
    async function drag({ ctrl = false, alt = false, target = b, source = a, expect = "move", existing = false } = {}) {
      await reset();
      if (existing) await Zotero.DB.executeTransaction(() => b.addItems([one.id]));
      const sourceRow = tree.getRow(tree._rowMap["C" + source.id]);
      const index = tree._rowMap["C" + target.id];
      tree.ensureRowIsVisible(index);
      await until(() => tree.tree.getRowElement(index), "target row render");
      const row = tree.tree.getRowElement(index);
      check(row, "Target row not rendered");
      const transfer = new win.DataTransfer();
      transfer.setData("zotero/item", String(one.id));
      Zotero.DragDrop.currentDragSource = sourceRow;
      const rect = row.getBoundingClientRect();
      const event = { dataTransfer: transfer, currentTarget: row, target: row,
        clientY: rect.top + rect.height / 2, clientX: rect.left + 30,
        ctrlKey: ctrl, altKey: alt, shiftKey: false, metaKey: false,
        preventDefault() {}, stopPropagation() {} };
      tree.onDragOver(event, index);
      check(Zotero.DragDrop.currentDropEffect === expect, "Wrong effect: " + Zotero.DragDrop.currentDropEffect);
      if (expect === "none") return;
      await tree.onDrop(event, index);
      check(b.hasItem(one.id), "Destination missing after drop");
      check(a.hasItem(one.id) === (expect === "copy"), "Wrong source membership after drop");
      check(other.hasItem(one.id), "Unrelated membership lost on drop");
    }
    await drag(); await record("default-drag-move-pass");
    await drag({ ctrl: true, expect: "copy" }); await record("ctrl-drag-copy-pass");
    await drag({ existing: true, expect: "none" }); await record("existing-destination-native-veto-preserved-pass");
    await drag({ target: a, expect: "none" }); await record("same-source-drop-refused-pass");
    await tree.selectByID("L" + libraryID);
    await pane.itemsView.waitForLoad(); await pane.itemsView.selectItems([one.id]);
    await pane.buildItemContextMenu(); check(add.disabled, "Ambiguous move enabled in library");
    await record("library-context-disabled-pass");
    await addon.disable();
    await select(a, [one.id]);
    check(add.getAttribute("label") !== "Move to Collection…" && !remove.hidden, "Disable did not restore menus");
    await drag({ expect: "copy" });
    await record("disable-restores-native-menu-and-drag-pass");
    await addon.enable();
    await until(async () => {
      await pane.buildItemContextMenu(); return add.getAttribute("label") === "Move to Collection…";
    }, "re-enable");
    await drag(); await record("re-enable-pass");

    // Exercise the same packaged move implementation against real database failures.
    // Do not attach this second scope to any UI.
    const scope = { Zotero, Services };
    const pluginFile = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    pluginFile.initWithPath(PathUtils.join(PathUtils.parent(base), "bootstrap.js"));
    Services.scriptloader.loadSubScript(Services.io.newFileURI(pluginFile).spec, scope);
    const core = scope.CollectionMove; core.active = true;
    pluginFile.initWithPath(PathUtils.join(PathUtils.parent(base), "transaction-compat.js"));
    Services.scriptloader.loadSubScript(Services.io.newFileURI(pluginFile).spec, scope);
    core.transactions = scope.CollectionMoveTransactions;
    await reset();
    const context = { sourceID: a.id, itemIDs: [one.id] };
    a.removeItems = async () => { throw new Error("Injected source-removal failure"); };
    let rejected = false;
    try { await core.move(context, b.id); } catch (error) { rejected = true; }
    finally { delete a.removeItems; }
    check(rejected, "Failed move did not reject");
    const stored = await Zotero.DB.columnQueryAsync("SELECT collectionID FROM collectionItems WHERE itemID=?", [one.id]);
    check(stored.includes(a.id) && stored.includes(other.id) && !stored.includes(b.id), "Database rollback failed");
    check(a.hasItem(one.id) && !b.hasItem(one.id), "Membership cache not rolled back");
    await record("transaction-rollback-pass");
    await core.move(context, a.id);
    check(a.hasItem(one.id), "Same-collection move removed membership");
    for (const bad of [
      { sourceID: b.id, itemIDs: [one.id] },
      { sourceID: a.id, itemIDs: [note.id] },
      { sourceID: a.id, itemIDs: [] }
    ]) {
      rejected = false;
      try { await core.move(bad, b.id); } catch (error) { rejected = true; }
      check(rejected, "Invalid selection accepted: " + JSON.stringify(bad)
        + " sourceHas=" + Zotero.Collections.get(bad.sourceID).hasItem(one.id));
    }
    const group = new Zotero.Group({ groupID: Date.now(), name: "Test group", description: "Isolated fixture", version: 0,
      editable: true, filesEditable: true });
    await group.saveTx();
    const ga = new Zotero.Collection(); ga.libraryID = group.libraryID; ga.name = "Group source"; await ga.saveTx();
    const gb = new Zotero.Collection(); gb.libraryID = group.libraryID; gb.name = "Group destination"; await gb.saveTx();
    const gi = new Zotero.Item("book"); gi.libraryID = group.libraryID;
    gi.setField("title", "Group item"); gi.setCollections([ga.id]); await gi.saveTx();
    rejected = false;
    try { await core.move(context, gb.id); } catch (error) { rejected = true; }
    check(rejected, "Cross-library move accepted");
    group.editable = false;
    try {
      rejected = false;
      try { await core.move({ sourceID: ga.id, itemIDs: [gi.id] }, gb.id); } catch (error) { rejected = true; }
      check(rejected, "Read-only library accepted");
    } finally { group.editable = true; }
    await record("invalid-child-stale-empty-cross-library-readonly-and-same-target-pass");

    await reset();
    one.setField("title", "Unsaved edit must survive");
    rejected = false;
    try { await core.move(context, b.id); } catch (error) { rejected = true; }
    check(rejected && one.getField("title") === "Unsaved edit must survive" && one.hasChanged(), "Unsaved edit was lost or committed");
    await one.saveTx();
    await record("pending-edits-preserved-pass");

    // Fail after the plugin's work resolves, but while the real database
    // transaction can still roll back. This exercises the commit-boundary path;
    // it does not simulate a failing disk or actual SQLite COMMIT corruption.
    await reset();
    const connection = await Zotero.DB._getConnectionAsync();
    const getConnection = Zotero.DB._getConnection;
    let injected = false;
    const proxy = new Proxy({}, { get(target, key) {
      if (key === "executeTransaction") return (work, ...args) => connection.executeTransaction(async (...inner) => {
          await work(...inner);
          injected = true;
          throw new Error("Injected commit-boundary failure");
        }, ...args);
      const value = connection[key];
      return typeof value === "function" ? value.bind(connection) : value;
    } });
    Zotero.DB._getConnection = () => proxy;
    let caught;
    try { await core.move(context, b.id); } catch (error) { caught = error; }
    finally { Zotero.DB._getConnection = getConnection; }
    check(injected, "Commit-boundary injection did not run");
    check(caught?.outcome === "rolled-back" && !caught.requiresRestart, "Commit-boundary outcome wrong: "
      + JSON.stringify({ message: caught?.message, outcome: caught?.outcome, restart: caught?.requiresRestart,
        recovery: String(caught?.recoveryError), cause: String(caught?.cause) }));
    check(a.hasItem(one.id) && !b.hasItem(one.id), "Commit-boundary cache recovery failed");
    await Zotero.DB.executeTransaction(async () => {});
    check(a.hasItem(one.id) && !b.hasItem(one.id), "Delayed callback revived rolled-back membership");
    await record("commit-boundary-rollback-and-later-transaction-pass");

    // Run the same source against the actual tree with error reporting captured.
    await addon.disable();
    core.report = error => Zotero.logError(error);
    await core.attach(win);
    a.removeItems = async () => { throw new Error("Injected drag-removal failure"); };
    caught = null;
    try { await drag(); } catch (error) { caught = error; }
    finally { delete a.removeItems; }
    check(caught?.outcome === "rolled-back" && a.hasItem(one.id) && !b.hasItem(one.id), "Drag failure not propagated/recovered");
    await Zotero.DB.executeTransaction(async () => {});
    check(a.hasItem(one.id) && !b.hasItem(one.id), "Drag callbacks leaked");
    await record("real-tree-drag-failure-recovered-and-propagated-pass");

    // A commit observer can fail after data is already saved. Never call this
    // a rollback or attempt a compensating write.
    await reset();
    const removeItems = a.removeItems;
    a.removeItems = async function (...args) {
      await removeItems.apply(this, args);
      Zotero.DB.addCurrentCallback("commit", () => { throw new Error("Injected post-commit observer failure"); });
    };
    caught = null;
    try { await core.move(context, b.id); } catch (error) { caught = error; }
    finally { delete a.removeItems; }
    check(caught?.outcome === "committed" && caught.requiresRestart && core.blocked, "Committed failure misreported");
    const committedIDs = await Zotero.DB.columnQueryAsync("SELECT collectionID FROM collectionItems WHERE itemID=?", [one.id]);
    check(!committedIDs.includes(a.id) && committedIDs.includes(b.id), "Post-commit data changed unexpectedly");
    rejected = false;
    try { await core.move({ sourceID: b.id, itemIDs: [one.id] }, a.id); } catch (error) { rejected = true; }
    check(rejected, "Further plugin writes allowed after uncertain state");
    core.detach(win);
    await addon.enable();
    await select(b, [one.id]);
    check(add.disabled, "Re-enable bypassed restart requirement");
    await record("post-commit-error-reported-and-session-blocked-pass");
    await record("PASS", { restart });
  }
  catch (error) { await record("FAIL", { error: String(error), stack: error.stack }); }
  Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit);
})();
