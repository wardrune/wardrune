import {
  type ImportPreview,
  ImportWriteError,
  type ParsedImport,
  readImport,
  previewImport,
} from "./importers/import.js";
import { clearClipboardNow } from "./clipboard.js";
import { lockSession } from "./session.js";
import type { EntryFields, VaultSession } from "./types.js";
import {
  EntryNotFoundError,
  addEntry,
  backupVault,
  changeMasterPassword,
  createVault,
  deleteEntry,
  exportVault,
  loadVault,
  restoreVault,
  saveVault,
  setEntryPinned,
  updateEntry,
} from "./vault.js";

export class SessionLockedError extends Error {
  constructor() {
    super("Vault is locked");
    this.name = "SessionLockedError";
  }
}

type Listener = () => void;

export type VaultControllerDeps = {
  /** Overwrite a still-pending copied secret; defaults to `clearClipboardNow`. */
  clearClipboard?: () => Promise<unknown>;
};

/** One unlock. Queued writes keep the context they were made in. */
type SessionContext = { session: VaultSession | null };

/**
 * Owns the unlocked session and every vault write so screens only route.
 * Writes, unlock, and create run one at a time in call order. Each write is
 * bound to the unlock it was made in: a write queued before `lock()` still
 * persists, but never re-opens the session or lands on a later unlock.
 */
export class VaultController {
  #context: SessionContext = { session: null };
  #queue: Promise<unknown> = Promise.resolve();
  readonly #imports = new WeakMap<
    ImportPreview,
    { parsed: ParsedImport; context: SessionContext; session: VaultSession }
  >();
  readonly #listeners = new Set<Listener>();
  readonly #clearClipboard: () => Promise<unknown>;

  constructor(deps: VaultControllerDeps = {}) {
    this.#clearClipboard = deps.clearClipboard ?? (() => clearClipboardNow());
  }

  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSession = (): VaultSession | null => this.#context.session;

  /** Resolves once every queued write has finished (successfully or not). */
  idle(): Promise<void> {
    return this.#queue.then(() => undefined);
  }

  create(masterPassword: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#open(await createVault(masterPassword));
    });
  }

  unlock(masterPassword: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#open(await loadVault(masterPassword));
    });
  }

  add(fields: EntryFields): Promise<void> {
    return this.#commit((session) => addEntry(session, fields));
  }

  previewImport(srcPath: string): Promise<ImportPreview> {
    const context = this.#context;
    return this.#enqueue(async () => {
      if (context !== this.#context) throw new SessionLockedError();
      this.#require(context);
      const parsed = await readImport(srcPath);
      if (context !== this.#context) throw new SessionLockedError();
      const session = this.#require(context);
      const preview = previewImport(parsed, session.payload.entries);
      this.#imports.set(preview, { parsed, context, session });
      return preview;
    });
  }

  importEntries(preview: ImportPreview): Promise<void> {
    return this.#enqueue(async () => {
      const plan = this.#imports.get(preview);
      this.#imports.delete(preview);
      if (!plan || plan.context !== this.#context) throw new SessionLockedError();
      const session = this.#require(plan.context);
      if (session !== plan.session) throw new Error("Vault changed. Preview the import again.");
      if (!plan.parsed.items.length) return;
      let next = session;
      for (const { fields, pinned } of plan.parsed.items) {
        next = addEntry(next, fields);
        if (pinned)
          next = setEntryPinned(
            next,
            next.payload.entries[next.payload.entries.length - 1].id,
            true,
          );
      }
      try {
        await saveVault(next);
      } catch {
        throw new ImportWriteError();
      }
      this.#update(plan.context, next);
    });
  }

  update(id: string, fields: EntryFields): Promise<void> {
    return this.#commit((session) => updateEntry(session, id, fields));
  }

  remove(id: string): Promise<void> {
    return this.#commit((session) => deleteEntry(session, id));
  }

  togglePin(id: string): Promise<void> {
    return this.#commit((session) => {
      const entry = session.payload.entries.find((item) => item.id === id);
      if (!entry) {
        throw new EntryNotFoundError();
      }
      return setEntryPinned(session, id, entry.pinned !== true);
    });
  }

  changeMaster(currentPassword: string, newPassword: string): Promise<void> {
    const context = this.#context;
    return this.#enqueue(async () => {
      const next = await changeMasterPassword(this.#require(context), currentPassword, newPassword);
      this.#update(context, next);
    });
  }

  backup(destPath: string): Promise<string> {
    return backupVault(destPath);
  }

  /** Plaintext export of the unlocked session. Re-checks the master password. */
  exportEntries(
    masterPassword: string,
    destPath: string,
    options: { force?: boolean } = {},
  ): Promise<string> {
    const context = this.#context;
    if (!context.session) {
      return Promise.reject(new SessionLockedError());
    }
    return this.#enqueue(() =>
      exportVault(this.#require(context), masterPassword, destPath, options),
    );
  }

  /** Replace the vault file, then lock so the user unlocks with the backup's password. */
  async restore(srcPath: string, options: { force?: boolean } = {}): Promise<void> {
    await this.#enqueue(() => restoreVault(srcPath, options));
    this.lock();
  }

  /** Drop the session, clear any pending copied secret, and return the screen to show. */
  lock(): "unlock" {
    const next = lockSession();
    this.#context = { session: next.session };
    this.#notify();
    void this.#clearClipboard().catch(() => undefined);
    return next.screen;
  }

  #open(session: VaultSession): void {
    this.#context = { session };
    this.#notify();
  }

  #require(context: SessionContext): VaultSession {
    if (!context.session) {
      throw new SessionLockedError();
    }
    return context.session;
  }

  /** Record a saved session on its context; only the live context re-renders. */
  #update(context: SessionContext, session: VaultSession): void {
    context.session = session;
    if (context === this.#context) {
      this.#notify();
    }
  }

  #commit(mutate: (session: VaultSession) => VaultSession): Promise<void> {
    const context = this.#context;
    if (!context.session) {
      return Promise.reject(new SessionLockedError());
    }
    return this.#enqueue(async () => {
      const next = mutate(this.#require(context));
      await saveVault(next);
      this.#update(context, next);
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
