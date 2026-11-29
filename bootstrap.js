/* SPDX-License-Identifier: CC0-1.0 */
"use strict";

var CollectionMove = {
  active: false,
  blocked: false,
  transactions: null,
  windows: new Map(),

  report(error, window) {
    Zotero.logError(error);
    if (window && !window.closed) {
      Services.prompt.alert(window, "Move to Collection", String(error.message || error));
    }
  },

  writable(collection) {
    return collection && !collection.deleted
      && Zotero.Libraries.get(collection.libraryID)?.editable;
  },

  context(pane) {
    if (this.blocked) return null;
    const rows = pane.getCollectionTreeRows();
    if (rows.length !== 1 || !rows[0].isCollection() || !rows[0].editable) return null;
    const source = rows[0].ref;
    const items = Zotero.Items.keepTopLevel(pane.getSelectedItems());
    if (!this.validItems(source, items)) return null;
    return { sourceID: source.id, itemIDs: items.map(item => item.id) };
  },

  validItems(source, items) {
    return this.writable(source) && items.length > 0 && items.every(item =>
      item && !item.deleted && item.isTopLevelItem()
      && item.libraryID === source.libraryID && source.hasItem(item.id));
  },

  async reloadAfterFailure(context, destinationID) {
    // Only reload fields owned by this operation; do not overwrite other edits.
    for (const id of context.itemIDs) {
      const item = Zotero.Items.get(id);
      if (item) await item.reload(["primaryData", "collections"], true);
    }
    for (const id of [context.sourceID, destinationID]) {
      const collection = Zotero.Collections.get(id);
      if (collection) await collection.reload(["childItems"], true);
    }
  },

  async move(context, destinationID, copy = false) {
    if (!this.active || !context) throw new Error("Select items in one editable collection first.");
    if (this.blocked) throw new Error("Restart Zotero before moving more items.");
    // Re-resolve after the menu opens: selection, permissions or collections may change.
    let changed = false;
    try { await this.transactions.run(async () => {
      if (!this.active || this.blocked) throw new Error("Collection Move is unavailable.");
      const source = Zotero.Collections.get(context.sourceID);
      const destination = Zotero.Collections.get(destinationID);
      const items = await Zotero.Items.getAsync(context.itemIDs);
      if (!this.validItems(source, items) || !this.writable(destination)
          || source.libraryID !== destination.libraryID) {
        throw new Error("The items or collections changed. Select the items again in an editable collection.");
      }
      if (source.id === destination.id) return;
      if (items.some(item => item.hasChanged())) {
        throw new Error("An item has unsaved edits. Finish editing it and try again.");
      }
      changed = true;
      await destination.addItems(context.itemIDs);
      if (!copy) await source.removeItems(context.itemIDs);
      Zotero.UndoHistory.stageAction(copy ? "undo-action-add-to-collection" : "undo-action-move-to-collection", { count: items.length });
    }, async () => {
      if (changed) await this.reloadAfterFailure(context, destinationID);
    }); }
    catch (error) {
      if (error.requiresRestart) {
        this.blocked = true;
        // Session-only latch survives disable/re-enable, but not a Zotero restart.
        Zotero["collection-move@local.invalid:restartRequired"] = true;
      }
      throw error;
    }
    const destination = Zotero.Collections.get(destinationID);
    // A recent-menu preference failure must not be reported as a failed move.
    if (destination) {
      try { Zotero.Collections.addToRecent(destination); }
      catch (error) { Zotero.logError(error); }
    }
  },

  buildTargets(state) {
    const { popup, pane, window } = state;
    popup.replaceChildren();
    const context = this.context(pane);
    if (!context) return;
    const source = Zotero.Collections.get(context.sourceID);
    for (const collection of Zotero.Collections.getByLibrary(source.libraryID)) {
      Zotero.Utilities.Internal.createMenuForTarget(collection, popup, null,
        (event, destination) => {
          if (event.target.localName !== "menuitem") return;
          event.stopPropagation();
          this.move(context, destination.id).catch(error => this.report(error, window));
        },
        destination => destination.id === source.id || !this.writable(destination));
    }
  },

  refreshMenu(state) {
    state.add.setAttribute("label", "Move to Collection…");
    state.add.hidden = false;
    state.add.disabled = !this.context(state.pane);
    state.add.setAttribute("tooltiptext", state.add.disabled
      ? "Select top-level items in one editable collection to move them."
      : "Move from this collection; keep membership in other collections.");
    // The same native menu item also means Remove from Publications/Recently Read.
    // Hide only the collection action, preserving those other commands.
    const rows = state.pane.getCollectionTreeRows();
    if (rows.length && rows.every(row => row.isCollection())) state.remove.hidden = true;
  },

  dragContext(tree, index, dataTransfer, orientation) {
    if (orientation !== 0) return null;
    const target = tree.getRow(index);
    const source = Zotero.DragDrop.getDragSource(dataTransfer);
    if (!source?.isCollection() || !target?.isCollection()
        || !source.editable || !target.editable || source.id === target.id
        || source.ref.libraryID !== target.ref.libraryID || !this.writable(target.ref)) return null;
    const data = Zotero.DragDrop.getDataFromDataTransfer(dataTransfer);
    if (data?.dataType !== "zotero/item") return null;
    const items = Zotero.Items.keepTopLevel(Zotero.Items.get(data.data));
    if (!this.validItems(source.ref, items)) return null;
    // Keep native restrictions for standalone group attachments.
    if (target.isWithinGroup() && items.some(item => item.isAttachment()
        && (!target.filesEditable || item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_FILE))) return null;
    return { source, target, items };
  },

  copyRequested(event) {
    return Zotero.isMac ? event.altKey : event.ctrlKey;
  },

  wrap(state, object, name, makeWrapper) {
    const original = object[name];
    const own = Object.prototype.hasOwnProperty.call(object, name);
    const wrapper = makeWrapper(original);
    object[name] = wrapper;
    state.cleanup.push(() => {
      // Do not overwrite a later wrapper installed by another extension.
      if (object[name] !== wrapper) return;
      if (own) object[name] = original;
      else delete object[name];
    });
  },

  async attach(window) {
    await Zotero.uiReadyPromise;
    const pane = window.ZoteroPane;
    if (!this.active || window.closed || !pane || this.windows.has(window)) return;
    await pane.collectionsView?.waitForLoad?.();
    if (!this.active || window.closed || this.windows.has(window)) return;
    const menu = window.document.getElementById("zotero-itemmenu");
    const add = menu?.querySelector(".zotero-menuitem-add-to-collection");
    const remove = menu?.querySelector(".zotero-menuitem-remove-items");
    const popup = window.document.getElementById("zotero-add-to-collection-popup");
    const tree = pane.collectionsView;
    if (!add || !remove || !popup || !tree) throw new Error("Zotero Collection Move: unsupported library window");
    const state = { window, pane, menu, add, remove, popup, cleanup: [] };
    this.windows.set(window, state);
    const plugin = this;
    const oldTooltip = add.getAttribute("tooltiptext");
    state.cleanup.push(() => {
      popup.replaceChildren();
      if (oldTooltip === null) add.removeAttribute("tooltiptext");
      else add.setAttribute("tooltiptext", oldTooltip);
    });
    // Reuse the existing slot: Zotero indexes the built-in menu's childNodes.
    this.wrap(state, pane, "buildItemContextMenu", original => async function (...args) {
      const result = await original.apply(this, args);
      if (plugin.active && plugin.windows.has(window)) plugin.refreshMenu(state);
      return result;
    });
    const showTargets = event => {
      if (!plugin.active || event.target !== popup) return;
      event.stopImmediatePropagation(); // Replace the native Add submenu builder.
      try { plugin.buildTargets(state); }
      catch (error) { plugin.report(error, window); }
    };
    popup.addEventListener("popupshowing", showTargets, true);
    state.cleanup.push(() => popup.removeEventListener("popupshowing", showTargets, true));

    this.wrap(state, tree, "onDragOver", original => function (event, index) {
      const result = original.call(this, event, index);
      if (!plugin.active || !event.currentTarget.classList.contains("row")) return result;
      const effect = Zotero.DragDrop.currentDropEffect || event.dataTransfer.dropEffect;
      if (effect !== "copy" && effect !== "move") return result;
      const context = plugin.dragContext(this, index, event.dataTransfer, Zotero.DragDrop.currentOrientation);
      if (context) this.setDropEffect(event, plugin.blocked ? "none" : plugin.copyRequested(event) ? "copy" : "move");
      return result;
    });
    this.wrap(state, tree, "onDrop", original => async function (event, index) {
      if (!plugin.active) return original.call(this, event, index);
      const orientation = Zotero.DragDrop.currentOrientation;
      const context = plugin.dragContext(this, index, event.dataTransfer, orientation);
      // Unrelated drops retain the original result and error propagation.
      if (!context) return original.call(this, event, index);
      const effect = Zotero.DragDrop.currentDropEffect || event.dataTransfer.dropEffect;
      try {
        if (plugin.blocked || (effect !== "copy" && effect !== "move")) return false;
        if (!this.canDropCheck(index, orientation, event.dataTransfer)
            || !await this.canDropCheckAsync(index, orientation, event.dataTransfer)) return false;
        // The tree can change while asynchronous validation is running.
        if (this.getRow(index)?.ref?.id !== context.target.ref.id
            || !this.canDropCheck(index, orientation, event.dataTransfer)) return false;
        await plugin.move({ sourceID: context.source.ref.id,
          itemIDs: context.items.map(item => item.id)
        }, context.target.ref.id, plugin.copyRequested(event));
        return true;
      }
      catch (error) {
        plugin.report(error, window);
        throw error;
      }
      finally {
        // Mirror 10.0.8's visual cleanup without invoking a second data operation.
        Zotero.DragDrop.currentDropEffect = null;
        this._dropRow = null;
        this.tree.invalidate();
        window.clearTimeout(this._expandRowOnHoverTimer);
        this._expandRowOnHoverTimer = null;
        const flashing = this._flashingRow;
        this._flashingRow = null;
        this.tree.invalidateRow(flashing);
      }
    });
  },

  detach(window) {
    const state = this.windows.get(window);
    if (!state) return;
    this.windows.delete(window);
    for (const cleanup of state.cleanup.reverse()) cleanup();
    if (!window.closed) state.pane.buildItemContextMenu().catch(error => Zotero.logError(error));
  }
};

async function startup({ rootURI }) {
  const scope = { Zotero };
  Services.scriptloader.loadSubScript(rootURI + "transaction-compat.js", scope);
  CollectionMove.transactions = scope.CollectionMoveTransactions;
  if (!CollectionMove.transactions.supported()) throw new Error("Collection Move requires Zotero 10.0.8.");
  CollectionMove.blocked = !!Zotero["collection-move@local.invalid:restartRequired"];
  CollectionMove.active = true;
  await Zotero.initializationPromise;
  for (const window of Zotero.getMainWindows()) {
    await CollectionMove.attach(window).catch(error => Zotero.logError(error));
  }
}

function onMainWindowLoad({ window }) {
  CollectionMove.attach(window).catch(error => Zotero.logError(error));
}

function onMainWindowUnload({ window }) {
  CollectionMove.detach(window);
}

function shutdown() {
  CollectionMove.active = false;
  for (const window of CollectionMove.windows.keys()) CollectionMove.detach(window);
}

function install() {}
function uninstall() {}
