import {
  type ImportPreview,
  ImportWriteError,
  type ParsedImport,
  ImportReadError,
  readImport,
  previewImport,
} from "./importers/import.js";
import { autoBackupConfig, runAutoBackup, verifyAutoBackup } from "./autoBackup.js";
import { DEFAULT_SEQUENCE, sequenceProblem } from "./secretSequence.js";
import { clearClipboardNow } from "./clipboard.js";
import {
  type AgentRequest,
  type Credential,
  type CurlRunner,
  DERIVED_TTL_MS,
  listCredentials,
  requestWithCredential,
} from "./agentBroker.js";
import { AGENT_DENY_COOLDOWN_MS, type AgentUse, AgentGate } from "./agentGate.js";
import { FillBroker } from "./fillSocket.js";
import {
  describeSignData,
  signatureAlgorithm,
  type SshKey,
  signWith,
  sshKeys,
} from "./sshAgent.js";
import { readFile } from "node:fs/promises";
import { lockSession } from "./session.js";
import {
  ContactExistsError,
  ContactNameError,
  ContactNotFoundError,
  fingerprint,
  newIdentity,
  openShare,
  parsePublicKey,
  publicKeyText,
  publicKeys,
  sealShare,
} from "./share.js";
import type {
  AgentLogItem,
  EntryFields,
  EntryVersion,
  Identity,
  VaultEntry,
  VaultSession,
} from "./types.js";
import {
  EntryNotFoundError,
  AttachmentNotFoundError,
  InvalidMasterPasswordError,
  addAttachment,
  addEntry,
  backupVault,
  changeMasterPassword,
  createVault,
  deleteEntry,
  forgetVersions,
  restoreVersion,
  exportVault,
  type FactorInput,
  loadVault,
  isMasterPassword,
  openSecret as readSecret,
  readAttachment,
  removeAttachment,
  restoreVault,
  saveVault,
  sealSecret,
  type SealKey,
  setEntryPinned,
  updateEntry,
  writeAttachment,
  writeOutsideVault,
  AGENT_LOG_LIMIT,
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
  /** Clock for the once-a-day auto-backup; defaults to now. */
  now?: () => Date;
  /** Runs agent requests; defaults to curl. */
  agentCurl?: CurlRunner;
};

/** The opened inner vault: its derived key (never the passphrase) and decrypted entries. */
export type SecretSession = { sealKey: SealKey; entries: VaultEntry[]; plainLook: boolean };

/** One unlock. Queued writes keep the context they were made in. */
type SessionContext = { session: VaultSession | null; secret: SecretSession | null };

/** Entry types that may move into the inner vault (API keys stay put). */
const MOVABLE = new Set<VaultEntry["type"]>(["password", "note", "bookmark"]);

/**
 * Owns the unlocked session and every vault write so screens only route.
 * Writes, unlock, and create run one at a time in call order. Each write is
 * bound to the unlock it was made in: a write queued before `lock()` still
 * persists, but never re-opens the session or lands on a later unlock.
 */
export class VaultController {
  #context: SessionContext = { session: null, secret: null };
  #queue: Promise<unknown> = Promise.resolve();
  readonly #imports = new WeakMap<
    ImportPreview,
    { parsed: ParsedImport; context: SessionContext; session: VaultSession }
  >();
  readonly #listeners = new Set<Listener>();
  readonly #clearClipboard: () => Promise<unknown>;
  readonly #now: () => Date;
  #backupNotice: string | null = null;
  /** Browser fill requests; answered `locked` while there is no session. */
  readonly fill = new FillBroker(() => this.#context.session?.payload.entries ?? null);

  /** Approval prompts and leases for agent requests; cancelled on lock. */
  readonly agentGate = new AgentGate();
  /** Aborted on lock, which kills the running agent request's curl. */
  #agentAbort = new AbortController();
  /** Approved agent requests run one at a time, in order; each waits for the previous one. */
  #agentQueue: Promise<void> = Promise.resolve();
  #agentCurl: CurlRunner | undefined;
  /** Per entry id: when its next out-of-limits request may be logged again (TIM-177). */
  readonly #blockedLogUntil = new Map<string, number>();
  /** Tokens kept from agent replies (TIM-181), by `<entry id>#<field>`. Memory only; dropped on lock or expiry. */
  readonly #derived = new Map<string, Credential>();

  #liveDerived(): Credential[] {
    const now = this.#now().getTime();
    for (const [id, item] of this.#derived)
      if ((item.expires ?? 0) <= now) this.#derived.delete(id);
    return [...this.#derived.values()];
  }

  /** Names the broker already answers to; a second entry with one would break both (TIM-180). */
  agentCredentialNames(): Set<string> {
    return new Set(
      listCredentials(this.#context.session?.payload.entries ?? []).map((c) => c.name),
    );
  }

  /** Agent Broker requests (TIM-157), against the main vault only, one at a time. */
  agentRequest = async (request: AgentRequest): Promise<unknown> => {
    const entries = this.#context.session?.payload.entries;
    if (!entries) return { ok: false, error: "Wardrune is locked" };
    if (request.type === "agent-list") {
      return { ok: true, credentials: listCredentials(entries, this.#liveDerived()) };
    }
    // Queued only once approved (TIM-168): a prompt open for one client mustn't block a leased one.
    let release: (() => void) | undefined;
    let logged: (AgentUse & { via: AgentLogItem["via"] }) | null = null;
    try {
      const reply = await requestWithCredential(entries, request, this.#agentCurl, {
        signal: this.#agentAbort.signal,
        derived: () => this.#liveDerived(),
        keep: (credential) => {
          // Never called once the request was aborted by a lock (requestWithCredential returns first).
          this.#derived.set(credential.id, {
            ...credential,
            expires: this.#now().getTime() + DERIVED_TTL_MS,
          });
        },
        approve: async (use) => {
          const approval = await this.agentGate.approve(use, request.client);
          if (approval.ok) {
            const previous = this.#agentQueue;
            this.#agentQueue = new Promise((resolve) => {
              release = resolve;
            });
            // ponytail: no queue cap; every queued request needed an approval or a lease.
            await previous;
            logged = { ...use, via: approval.via };
            return approval;
          }
          // Busy and cooldown refusals aren't logged, so a retrying agent can't flood the log.
          if (approval.refused) logged = { ...use, via: approval.refused };
          return { ok: false, error: approval.error };
        },
        blocked: (use) => {
          // At most one blocked entry per cooldown, so a looping agent can't push older entries out.
          const now = this.#now().getTime();
          if (now < (this.#blockedLogUntil.get(use.entryId) ?? 0)) return;
          this.#blockedLogUntil.set(use.entryId, now + AGENT_DENY_COOLDOWN_MS);
          logged = { ...use, via: "blocked" };
        },
      });
      const used = logged as (AgentUse & { via: AgentLogItem["via"] }) | null;
      if (used && this.#context.session) {
        // Spelled out so nothing else in AgentUse (the query, entry id) reaches the log.
        const item: AgentLogItem = {
          at: this.#now().toISOString(),
          name: used.name,
          origin: used.origin,
          method: used.method,
          path: used.path,
          via: used.via,
          status: reply.ok ? reply.status : null,
        };
        await this.#logAgent(item);
      }
      return reply;
    } finally {
      release?.();
    }
  };

  /** ponytail: a failed log write doesn't fail the request that already ran. */
  #logAgent(item: AgentLogItem): Promise<void> {
    return this.#commit((session) => ({
      ...session,
      payload: {
        ...session.payload,
        agentLog: [...(session.payload.agentLog ?? []), item].slice(-AGENT_LOG_LIMIT),
      },
    })).catch(() => {});
  }

  /** SSH agent keys (TIM-179) from the main vault; none while locked. */
  sshIdentities = (): SshKey[] => sshKeys(this.#context.session?.payload.entries ?? []);

  /** Sign for the SSH agent after an approval (or an SSH lease); null refuses. Logged like agent uses. */
  sshSign = async (blob: Buffer, data: Buffer, flags: number): Promise<Buffer | null> => {
    const context = this.#context;
    const key = this.sshIdentities().find((item) => item.blob.equals(blob));
    // Refuse what we couldn't sign before asking, so a SHA-1 RSA request never prompts.
    if (!key || !signatureAlgorithm(key, flags)) return null;
    const use: AgentUse = {
      ssh: true,
      entryId: key.id,
      name: key.name,
      origin: "ssh-agent",
      method: "SSH",
      path: describeSignData(data),
      query: "",
    };
    const approval = await this.agentGate.approve(use);
    // A lock during the prompt answers it, but check the unlock is still the one we asked in.
    const via = approval.ok ? approval.via : approval.refused;
    if (via) {
      await this.#logAgent({
        at: this.#now().toISOString(),
        name: use.name,
        origin: use.origin,
        method: use.method,
        path: use.path,
        status: null,
        via,
      });
    }
    // Checked after the log write too: a lock during it must still refuse.
    return approval.ok && this.#context === context ? signWith(key, data, flags) : null;
  };

  /** Agent uses recorded in the main vault, newest last. */
  agentLog(): readonly AgentLogItem[] {
    return this.#context.session?.payload.agentLog ?? [];
  }

  constructor(deps: VaultControllerDeps = {}) {
    this.#clearClipboard = deps.clearClipboard ?? (() => clearClipboardNow());
    this.#now = deps.now ?? (() => new Date());
    this.#agentCurl = deps.agentCurl;
  }

  /** Short status when the last auto-backup was skipped or failed, or its check warns; null when fine or off. */
  getBackupNotice = (): string | null => this.#backupNotice;

  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSession = (): VaultSession | null => this.#context.session;

  getSecret = (): SecretSession | null => this.#context.secret;

  /** True once an inner vault has been sealed into this vault. */
  hasSecret(): boolean {
    return this.#context.session?.payload.secret !== undefined;
  }

  /** Open (or, the first time, create and save) the inner vault. Wrong passphrase rejects. */
  openSecret(passphrase: string): Promise<void> {
    const context = this.#context;
    return this.#enqueue(async () => {
      if (!passphrase) throw new InvalidMasterPasswordError();
      let session = this.#require(context);
      // The master password would open both, so it can never be the inner passphrase.
      if (!session.payload.secret && (await isMasterPassword(session, passphrase))) {
        throw new InvalidMasterPasswordError();
      }
      const { entries, plainLook, sealKey, stale } = await readSecret(session.payload, passphrase);
      // Create it the first time; re-seal an older one so it moves to the current format.
      if (stale) {
        session = { ...session, payload: sealSecret(session.payload, entries, sealKey, plainLook) };
        try {
          await this.#save(session);
        } catch (err) {
          sealKey.key.fill(0);
          throw err;
        }
      }
      context.secret = { sealKey, entries, plainLook };
      this.#update(context, session);
    });
  }

  closeSecret(): void {
    this.#zeroSecretKeyWhenIdle(this.#context.secret);
    this.#context.secret = null;
    this.#notify();
  }

  /** Keys that open the inner vault's passphrase prompt from the entry list. */
  secretSequence(): readonly string[] {
    return this.#context.session?.payload.sequence ?? DEFAULT_SEQUENCE;
  }

  /** True until a sequence is recorded or the offer to record one is skipped. */
  usesDefaultSequence(): boolean {
    return this.#context.session?.payload.sequence === undefined;
  }

  /** Replace the sequence; only from inside the open inner vault. */
  setSecretSequence(keys: readonly string[]): Promise<void> {
    const problem = sequenceProblem(keys);
    if (problem) return Promise.reject(new Error(problem));
    if (!this.#context.secret) return Promise.reject(new SessionLockedError());
    return this.#commit((session) => ({
      ...session,
      payload: { ...session.payload, sequence: [...keys] },
    }));
  }

  /** Keep the built-in sequence and stop offering a private one; only from inside the inner vault. */
  skipSequenceOffer(): Promise<void> {
    if (!this.#context.secret) return Promise.reject(new SessionLockedError());
    if (!this.usesDefaultSequence()) return Promise.resolve();
    return this.#commit((session) => ({
      ...session,
      payload: { ...session.payload, sequence: [...DEFAULT_SEQUENCE] },
    }));
  }

  /** Open the existing inner vault when `passphrase` is its passphrase. Never creates one. */
  async tryOpenSecret(passphrase: string): Promise<boolean> {
    const session = this.#context.session;
    if (!passphrase || !session || !this.hasSecret()) return false;
    // Older vaults may share it with the master; Change master password must still work.
    if (await isMasterPassword(session, passphrase)) return false;
    try {
      await this.openSecret(passphrase);
      return true;
    } catch {
      return false;
    }
  }

  /** Writes queued while it was open still seal with this key, so zero it once they finish. */
  #zeroSecretKeyWhenIdle(secret: SecretSession | null): void {
    if (secret) void this.#queue.then(() => secret.sealKey.key.fill(0));
  }

  secretAdd(fields: EntryFields): Promise<void> {
    return this.#commitSecret((secret) => ({ secret: addEntry(secret, fields) }));
  }

  secretUpdate(id: string, fields: EntryFields): Promise<void> {
    return this.#commitSecret((secret) => ({ secret: updateEntry(secret, id, fields) }));
  }

  secretRemove(id: string): Promise<void> {
    return this.#commitSecret((secret) => ({ secret: deleteEntry(secret, id) }));
  }

  secretTogglePin(id: string): Promise<void> {
    return this.#commitSecret((secret) => {
      const entry = secret.payload.entries.find((item) => item.id === id);
      if (!entry) throw new EntryNotFoundError();
      return { secret: setEntryPinned(secret, id, entry.pinned !== true) };
    });
  }

  /** Inner vault only: keep the main vault's colors so its look gives nothing away. */
  setSecretPlainLook(plainLook: boolean): Promise<void> {
    return this.#commitSecret((secret) => ({ secret, plainLook }));
  }

  /** One way: the entry leaves the main vault and joins the inner one in a single save. */
  moveToSecret(id: string): Promise<void> {
    return this.#commitSecret((secret, main) => {
      const entry = main.payload.entries.find((item) => item.id === id);
      if (!entry || !MOVABLE.has(entry.type)) throw new EntryNotFoundError();
      return {
        secret: { ...secret, payload: { entries: [...secret.payload.entries, entry] } },
        // Its history would show the main vault an entry that left without a delete.
        main: forgetVersions(deleteEntry(main, id), id),
      };
    });
  }

  /** Resolves once every queued write has finished (successfully or not). */
  idle(): Promise<void> {
    return this.#queue.then(() => undefined);
  }

  create(masterPassword: string): Promise<void> {
    return this.#enqueue(async () => {
      this.#open(await createVault(masterPassword));
    });
  }

  /** `keyfile` is only read when the vault file says it needs one. */
  unlock(masterPassword: string, options: { keyfile?: string } = {}): Promise<void> {
    return this.#enqueue(async () => {
      const { legacy, ...session } = await loadVault(masterPassword, options);
      this.#open(session);
      // ponytail: a failed upgrade leaves the v1 file as-is; the next unlock retries.
      if (legacy) await this.#save(session).catch(() => undefined);
    });
  }

  add(fields: EntryFields): Promise<void> {
    return this.#commit((session) => addEntry(session, fields));
  }

  /** A file path, or entries already parsed (the `.env` import builds its own). */
  previewImport(src: string | ParsedImport): Promise<ImportPreview> {
    const context = this.#context;
    return this.#enqueue(async () => {
      if (context !== this.#context) throw new SessionLockedError();
      const share =
        typeof src === "string" && /\.wrs$/i.test(src)
          ? await readShare(src, this.#require(context))
          : undefined;
      const parsed = typeof src === "string" ? (share?.parsed ?? (await readImport(src))) : src;
      if (context !== this.#context) throw new SessionLockedError();
      const session = this.#require(context);
      const preview: ImportPreview = {
        ...previewImport(parsed, session.payload.entries),
        ...(share ? { from: share.from } : {}),
      };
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
      await this.#autoBackup(next);
      this.#update(plan.context, next);
    });
  }

  /** This vault's public key line and fingerprint; makes the identity on first use. */
  shareKey(): Promise<{ key: string; fingerprint: string }> {
    const context = this.#context;
    return this.#enqueue(async () => {
      const keys = publicKeys(await this.#identity(context));
      return { key: publicKeyText(keys), fingerprint: fingerprint(keys) };
    });
  }

  /** Remember someone's public key under `name`. Returns its fingerprint to compare out of band. */
  async trust(name: string, keyText: string): Promise<string> {
    const keys = parsePublicKey(keyText);
    const label = name.trim();
    if (!label) throw new ContactNameError();
    await this.#commit((session) => {
      const contacts = session.payload.contacts ?? [];
      if (contacts.some((c) => c.name === label)) throw new ContactExistsError(label);
      return {
        ...session,
        payload: { ...session.payload, contacts: [...contacts, { name: label, ...keys }] },
      };
    });
    return fingerprint(keys);
  }

  /** Seal entries named `entry`, or tagged `tag`, to contact `to` and write a `.wrs` file. */
  share(options: {
    entry?: string;
    tag?: string;
    to: string;
    dest: string;
    expiresAt?: Date;
    force?: boolean;
  }): Promise<{ count: number; dest: string; dropped: number }> {
    const context = this.#context;
    return this.#enqueue(async () => {
      const session = this.#require(context);
      const contact = session.payload.contacts?.find((c) => c.name === options.to);
      if (!contact) throw new ContactNotFoundError(options.to);
      const entries = session.payload.entries.filter((e) =>
        options.tag !== undefined
          ? e.tags?.includes(options.tag.toLowerCase())
          : e.name === options.entry,
      );
      if (!entries.length) throw new EntryNotFoundError();
      const identity = await this.#identity(context);
      const text = sealShare(identity, contact, entries, options.expiresAt);
      const dest = await writeOutsideVault(options.dest, text, options.force);
      const dropped = entries.filter((e) => e.attachments?.length).length;
      return { count: entries.length, dest, dropped };
    });
  }

  /** Inside the write queue: the stored identity, or a new one saved now. */
  async #identity(context: SessionContext): Promise<Identity> {
    const session = this.#require(context);
    if (session.payload.identity) return session.payload.identity;
    const identity = newIdentity();
    const next = { ...session, payload: { ...session.payload, identity } };
    await this.#save(next);
    this.#update(context, next);
    return identity;
  }

  update(id: string, fields: EntryFields): Promise<void> {
    return this.#commit((session) => updateEntry(session, id, fields));
  }

  remove(id: string): Promise<void> {
    return this.#commit((session) => deleteEntry(session, id));
  }

  /** Bring back a saved version of an entry, edited or deleted (TIM-176). */
  restoreVersion(version: EntryVersion): Promise<void> {
    return this.#commit((session) => restoreVersion(session, version));
  }

  /** Read a file from disk and seal it into the entry. */
  attach(id: string, srcPath: string): Promise<void> {
    const context = this.#context;
    if (!context.session) {
      return Promise.reject(new SessionLockedError());
    }
    return this.#enqueue(async () => {
      const attachment = await readAttachment(srcPath);
      const next = addAttachment(this.#require(context), id, attachment);
      await this.#save(next);
      this.#update(context, next);
    });
  }

  removeAttachment(id: string, attachmentId: string): Promise<void> {
    return this.#commit((session) => removeAttachment(session, id, attachmentId));
  }

  /** Write an attachment out in plaintext (0600, never overwrites). */
  saveAttachment(id: string, attachmentId: string, destPath: string): Promise<string> {
    const session = this.#context.session;
    if (!session) {
      return Promise.reject(new SessionLockedError());
    }
    const entry = session.payload.entries.find((item) => item.id === id);
    const attachment = entry?.attachments?.find((item) => item.id === attachmentId);
    if (!attachment) {
      return Promise.reject(new AttachmentNotFoundError());
    }
    return writeAttachment(attachment, destPath);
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

  /** `factors` is the full new set of second factors; empty means password only. */
  changeMaster(
    currentPassword: string,
    newPassword: string,
    factors: FactorInput = {},
  ): Promise<void> {
    const context = this.#context;
    return this.#enqueue(async () => {
      const previous = this.#require(context);
      const next = await changeMasterPassword(previous, currentPassword, newPassword, factors);
      await this.#autoBackup(next);
      this.#update(context, next);
      // Later tasks read the session when they run, so the old key has no users left.
      previous.key.fill(0);
      previous.factor?.bytes.fill(0);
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
    this.fill.cancel();
    this.agentGate.cancel();
    this.#derived.clear();
    this.#agentAbort.abort();
    this.#agentAbort = new AbortController();
    const key = this.#context.session?.key;
    const factor = this.#context.session?.factor?.bytes;
    this.#zeroSecretKeyWhenIdle(this.#context.secret);
    this.#context = { session: next.session, secret: null };
    // Writes queued before lock still save with this key, so zero it once they finish.
    if (key) void this.#queue.then(() => key.fill(0));
    if (factor) void this.#queue.then(() => factor.fill(0));
    this.#notify();
    void this.#clearClipboard().catch(() => undefined);
    return next.screen;
  }

  #open(session: VaultSession): void {
    this.#context = { session, secret: null };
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
      await this.#save(next);
      this.#update(context, next);
    });
  }

  #commitSecret(
    mutate: (
      secret: VaultSession,
      main: VaultSession,
    ) => { secret: VaultSession; main?: VaultSession; plainLook?: boolean },
  ): Promise<void> {
    const context = this.#context;
    if (!context.session || !context.secret) {
      return Promise.reject(new SessionLockedError());
    }
    return this.#enqueue(async () => {
      const main = this.#require(context);
      const open = context.secret;
      if (!open) throw new SessionLockedError();
      // Reuse the entry helpers by giving them a session-shaped view of the inner vault.
      const result = mutate({ ...main, payload: { entries: open.entries } }, main);
      const base = result.main ?? main;
      const entries = result.secret.payload.entries;
      const plainLook = result.plainLook ?? open.plainLook;
      const next = {
        ...base,
        payload: sealSecret(base.payload, entries, open.sealKey, plainLook),
      };
      await this.#save(next);
      if (context.secret) context.secret = { sealKey: open.sealKey, entries, plainLook };
      this.#update(context, next);
    });
  }

  async #save(session: VaultSession): Promise<void> {
    await saveVault(session);
    await this.#autoBackup(session);
  }

  /** Runs inside the write queue so the copy matches the file just saved. Never throws. */
  async #autoBackup(session: VaultSession): Promise<void> {
    const config = autoBackupConfig();
    if (!config) return;
    const now = this.#now();
    const notices = [
      await runAutoBackup(config, now),
      await verifyAutoBackup(config, session, now),
    ].filter(Boolean);
    this.#backupNotice = notices.join("; ") || null;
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

async function readShare(
  srcPath: string,
  session: VaultSession,
): Promise<{ parsed: ParsedImport; from: string }> {
  let raw: string;
  try {
    raw = await readFile(srcPath, "utf8");
  } catch {
    throw new ImportReadError();
  }
  const { identity, contacts = [] } = session.payload;
  const { from, entries } = openShare(raw, identity, contacts);
  return {
    parsed: { items: entries.map((fields, i) => ({ row: i + 1, fields })), skipped: [] },
    from: `${from.name} (${fingerprint(from)})`,
  };
}
