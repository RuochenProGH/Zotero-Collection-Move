/* Run with run.cjs, or provide the same source loader in a JavaScript engine. */
async function runRegressionTests(load) {
  const passed = [];
  function check(value, label) { if (!value) throw new Error(label); }
  for (const mode of ["success", "work", "commit", "observer", "recovery", "foreign-callback", "preexisting"]) {
    let saved = false, recovered = 0, worked = false, error;
    const ownCallback = () => {};
    const foreignCallback = () => {};
    const Zotero = { version: "10.0.8", DB: {
      _callbacks: { current: { commit: mode === "preexisting" ? [foreignCallback] : [] } },
      addCurrentCallback(type, fn) { this._callbacks.current[type].push(fn); },
      async executeTransaction(work, options) {
        try {
          await work();
          if (["commit", "recovery", "foreign-callback"].includes(mode)) throw new Error("COMMIT failed");
          saved = true;
          while (this._callbacks.current.commit.length) await this._callbacks.current.commit.shift()();
        }
        catch (error) {
          if (mode === "foreign-callback") this._callbacks.current.commit.push(foreignCallback);
          await options.onRollback();
          throw error;
        }
      }
    } };
    const compat = load("transaction-compat.js", { Zotero }).CollectionMoveTransactions;
    try {
      await compat.run(async () => {
        worked = true;
        Zotero.DB.addCurrentCallback("commit", ownCallback);
        if (mode === "observer") Zotero.DB.addCurrentCallback("commit", () => { throw new Error("Observer failed"); });
        if (mode === "work") throw new Error("Save failed");
      }, async () => {
        recovered++;
        if (mode === "recovery") throw new Error("Reload failed");
      });
    }
    catch (caught) { error = caught; }
    if (mode === "success") check(saved && !error && !recovered, mode);
    else if (mode === "observer") check(saved && error.outcome === "committed" && error.requiresRestart && !recovered, mode);
    else {
      check(!saved && error.outcome === "rolled-back" && recovered === 1, mode);
      check(!Zotero.DB._callbacks.current.commit.includes(ownCallback), mode + " stale callback");
      if (mode === "recovery" || mode === "preexisting") check(error.requiresRestart, mode + " restart");
      else check(!error.requiresRestart, mode + " recovered");
      if (mode === "preexisting") check(!worked, "Unexpected callbacks must prevent writes");
      if (mode === "foreign-callback" || mode === "preexisting") {
        check(Zotero.DB._callbacks.current.commit.includes(foreignCallback), "Foreign callback removed");
      }
    }
    passed.push("transaction:" + mode);
  }
  {
    const Zotero = { version: "10.0.9", DB: { _callbacks: { current: { commit: [] } }, addCurrentCallback() {} } };
    check(!load("transaction-compat.js", { Zotero }).CollectionMoveTransactions.supported(), "Version guard");
    passed.push("exact-version-guard");
  }
  for (const mode of ["native-none", "sync-veto", "async-veto", "target-changed", "move", "copy", "unrelated-error", "move-error"]) {
    const Zotero = { uiReadyPromise: Promise.resolve(), isMac: false,
      DragDrop: { currentOrientation: 0, currentDropEffect: null }, logError() {} };
    let originalCalls = 0, moved = 0, copyValue, alerts = 0, failed = false;
    const plugin = load("bootstrap.js", { Zotero, Services: { prompt: { alert() { alerts++; } } } }).CollectionMove;
    const node = { getAttribute() { return null; }, addEventListener() {}, removeEventListener() {} };
    let currentTarget = 2;
    const tree = {
      getRow() { return { ref: { id: currentTarget } }; },
      canDropCheck() { return mode !== "sync-veto"; },
      async canDropCheckAsync() { if (mode === "target-changed") currentTarget = 9; return mode !== "async-veto"; },
      onDragOver() { Zotero.DragDrop.currentDropEffect = mode === "native-none" ? "none" : "copy"; },
      async onDrop() { originalCalls++; throw new Error("Native error"); },
      setDropEffect(event, effect) { Zotero.DragDrop.currentDropEffect = effect; },
      tree: { invalidate() {}, invalidateRow() {} }
    };
    const pane = { collectionsView: tree, async buildItemContextMenu() {} };
    const win = { closed: false, ZoteroPane: pane, clearTimeout() {},
      document: { getElementById(id) { return id === "zotero-itemmenu" ? { querySelector() { return node; } } : node; } } };
    plugin.active = true;
    plugin.dragContext = () => mode === "unrelated-error" ? null
      : { source: { ref: { id: 1 } }, target: { ref: { id: 2 } }, items: [{ id: 3 }] };
    plugin.move = async (context, destination, copy) => { moved++; copyValue = copy; if (mode === "move-error") throw new Error("Move error"); };
    await plugin.attach(win);
    const event = { currentTarget: { classList: { contains() { return true; } } }, dataTransfer: {}, ctrlKey: mode === "copy" };
    tree.onDragOver(event, 0);
    if (mode === "native-none") check(Zotero.DragDrop.currentDropEffect === "none", "Native effect overwritten");
    try { await tree.onDrop(event, 0); } catch (error) { failed = true; }
    if (mode === "unrelated-error") check(originalCalls === 1 && failed && !alerts && !moved, mode);
    else if (mode === "move-error") check(failed && alerts === 1 && moved === 1, mode);
    else if (mode === "move" || mode === "copy") check(moved === 1 && copyValue === (mode === "copy") && !failed, mode);
    else check(!moved && !originalCalls && !failed, mode);
    passed.push("drag:" + mode);
  }
  return passed;
}
