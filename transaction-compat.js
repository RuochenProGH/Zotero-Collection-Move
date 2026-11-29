/* SPDX-License-Identifier: CC0-1.0 */
"use strict";

// Compatibility boundary for the transaction implementation shipped in 10.0.8.
// No SQL writes or replacement of Zotero's transaction implementation.
var CollectionMoveTransactions = {
  supported() {
    return Zotero.version === "10.0.8"
      && Array.isArray(Zotero.DB._callbacks?.current?.commit)
      && typeof Zotero.DB.addCurrentCallback === "function";
  },

  async run(work, recover) {
    if (!this.supported()) throw new Error("Collection Move requires Zotero 10.0.8.");
    let committed = false;
    let entered = false;
    let rolledBack = false;
    let recoveryError;
    let callbacks = [];
    const discardOwnCallbacks = () => {
      const pending = Zotero.DB._callbacks.current.commit;
      // Remove by identity, never truncate callbacks from a later transaction.
      for (const callback of callbacks) {
        const index = pending.indexOf(callback);
        if (index !== -1) pending.splice(index, 1);
      }
    };
    try {
      return await Zotero.DB.executeTransaction(async () => {
        entered = true;
        const pending = Zotero.DB._callbacks.current.commit;
        if (pending.length) {
          const error = new Error("Zotero already has pending transaction callbacks. Restart Zotero before moving items; another extension may be incompatible.");
          error.requiresRestart = true;
          throw error;
        }
        const before = new Set(pending);
        // This runs after SQL commits, before any callbacks added by our saves.
        Zotero.DB.addCurrentCallback("commit", () => { committed = true; });
        try {
          return await work();
        }
        catch (error) {
          callbacks = pending.filter(callback => !before.has(callback));
          discardOwnCallbacks();
          throw error;
        }
        finally {
          // Also retain identities when work succeeds but SQL COMMIT later fails.
          if (!callbacks.length) callbacks = pending.filter(callback => !before.has(callback));
        }
      }, {
        onRollback: async () => {
          // Zotero also calls this after a post-commit observer error.
          if (committed || !entered) return;
          discardOwnCallbacks();
          rolledBack = true;
          try { await recover(); }
          catch (error) { recoveryError = error; }
        }
      });
    }
    catch (cause) {
      const error = new Error(committed
        ? "The collection change was saved, but Zotero could not finish updating its state. Restart Zotero before moving more items."
        : recoveryError || (entered && !rolledBack)
          ? "Zotero could not confirm recovery. Restart Zotero before moving more items."
          : String(cause.message || cause));
      error.cause = cause;
      error.outcome = committed ? "committed" : rolledBack ? "rolled-back" : "unknown";
      error.requiresRestart = !!cause.requiresRestart || committed || !!recoveryError || (entered && !rolledBack);
      if (recoveryError) error.recoveryError = recoveryError;
      throw error;
    }
  }
};
