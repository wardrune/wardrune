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

/**
 * Owns the unlocked session and every vault write so screens only route.
 * Writes run one at a time and always start from the latest session, so two
 * quick mutations (e.g. pin, pin) both land instead of the second clobbering
 * the first. A write that finishes after `lock()` persists but does not
 * re-open the session.
 */
export class VaultController {
  #session: VaultSession | null = null;
  #generation = 0;
  #queue: Promise<unknown> = Promise.resolve();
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

  getSession = (): VaultSession | null => this.#session;

  async create(masterPassword: string): Promise<void> {
    const session = await createVault(masterPassword);
    this.#set(session);
  }

  async unlock(masterPassword: string): Promise<void> {
    const session = await loadVault(masterPassword);
    this.#set(session);
  }

  add(fields: EntryFields): Promise<void> {
    return this.#commit((session) => addEntry(session, fields));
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
    return this.#enqueue(async () => {
      const generation = this.#generation;
      const next = await changeMasterPassword(this.#require(), currentPassword, newPassword);
      if (generation === this.#generation) {
        this.#set(next);
      }
    });
  }

  backup(destPath: string): Promise<string> {
    return backupVault(destPath);
  }

  /** Replace the vault file, then lock so the user unlocks with the backup's password. */
  async restore(srcPath: string, options: { force?: boolean } = {}): Promise<void> {
    await this.#enqueue(() => restoreVault(srcPath, options));
    this.lock();
  }

  /** Drop the session, clear any pending copied secret, and return the screen to show. */
  lock(): "unlock" {
    const next = lockSession();
    this.#generation += 1;
    this.#set(next.session);
    void this.#clearClipboard().catch(() => undefined);
    return next.screen;
  }

  #require(): VaultSession {
    if (!this.#session) {
      throw new SessionLockedError();
    }
    return this.#session;
  }

  #commit(mutate: (session: VaultSession) => VaultSession): Promise<void> {
    return this.#enqueue(async () => {
      const generation = this.#generation;
      const next = mutate(this.#require());
      await saveVault(next);
      if (generation === this.#generation) {
        this.#set(next);
      }
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  #set(session: VaultSession | null): void {
    this.#session = session;
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
