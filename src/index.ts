#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import {
  type DotenvKey,
  ImportReadError,
  agentOrigin,
  dotenvImport,
  dotenvKeys,
  importSummary,
} from "./importers/import.js";
import { readFile } from "node:fs/promises";
import { createElement } from "react";
import { render } from "ink";
import { type Command, USAGE, parseCommand } from "./cli.js";
import { clearClipboardNow } from "./clipboard.js";
import { emergencyKit, shareSheets } from "./emergencyKit.js";
import {
  NotEnoughSharesError,
  type RecoveryShare,
  makeShares,
  parseShare,
  recoverPassword,
} from "./shamir.js";
import { PAGE_WARNING, paperHtml, readPaperInput, rebuildFromParts } from "./paperVault.js";
import { startFillServer } from "./fillSocket.js";
import { startSshAgent } from "./sshAgent.js";
import { acquireInstanceLock } from "./instanceLock.js";
import { defaultTranscriptDirs, scanForLeaks } from "./leakScan.js";
import { extensionDir, installBrowserFill, uninstallBrowserFill } from "./nativeHost.js";
import { RELAY_FINGERPRINT, runMcpServer } from "./mcp.js";
import { AGENT_TAG, MIN_SECRET_LENGTH } from "./agentBroker.js";
import { claudeAddArgs, findOnPath, mcpJson, mcpServer, shellLine } from "./agentSetup.js";
import { MASTER_PASSWORD_TOO_SHORT, MIN_MASTER_PASSWORD_LENGTH } from "./password.js";
import { App } from "./ui/App.js";
import { disableMouseTracking, installMouseStdin } from "./ui/mouse.js";
import { VaultController } from "./vaultController.js";
import {
  ExportExistsError,
  VaultExistsError,
  VaultLockedError,
  backupVault,
  defaultBackupPath,
  entriesWithVersions,
  exportAgentLog,
  exportVault,
  loadVault,
  VaultMissingError,
  getVaultPath,
  restoreVault,
  vaultFactors,
  vaultFingerprint,
  restoreVaultText,
  vaultExists,
  writeOutsideVault,
} from "./vault.js";

const command = parseCommand(process.argv.slice(2));

if (!command) {
  process.stderr.write(USAGE);
  process.exit(1);
} else if (command.kind === "tui") {
  void launchTui().catch(fail);
} else {
  void runCommand(command).then(() => {
    process.exit(0);
  }, fail);
}

function fail(err: unknown): never {
  const message = err instanceof Error ? err.message : "Command failed";
  process.stderr.write(`${message}\n`);
  if (err instanceof VaultExistsError || err instanceof ExportExistsError) {
    process.stderr.write("Use --force to overwrite.\n");
  }
  process.exit(1);
}

async function runCommand(cmd: Exclude<Command, { kind: "tui" }>): Promise<void> {
  if (cmd.kind === "backup") {
    const written = await backupVault(cmd.dest || defaultBackupPath());
    process.stdout.write(`Wrote encrypted vault to ${written}\n`);
    process.stdout.write(
      "The master password is not in this file. A private GitHub repo is a valid place to keep the copy.\n",
    );
    return;
  }

  if (cmd.kind === "kit") {
    if (cmd.shares) await runKitShares(cmd.shares);
    else if (cmd.paper) await runKitPaper(cmd.paper, cmd.force === true);
    else process.stdout.write(emergencyKit());
    return;
  }

  if (cmd.kind === "recover") {
    await runRecover();
    return;
  }

  if (cmd.kind === "mcp") {
    if (process.platform === "win32") throw new Error("Agent Broker doesn't work on Windows yet");
    // No key, no vault, no instance lock: relays to the running TUI.
    // stderr, not stdout: stdout is the MCP channel. Matches the fingerprint in the TUI's Agent request prompt.
    process.stderr.write(`wardrune mcp: relay ${RELAY_FINGERPRINT}\n`);
    await runMcpServer();
    return;
  }

  if (cmd.kind === "browser") {
    if (cmd.action === "uninstall") {
      uninstallBrowserFill();
      process.stdout.write("Browser fill removed.\n");
      return;
    }
    for (const manifest of installBrowserFill()) process.stdout.write(`Wrote ${manifest}\n`);
    process.stdout.write(
      `Load ${extensionDir()} in chrome://extensions (Developer mode, Load unpacked), then restart wardrune.\n`,
    );
    return;
  }

  if (cmd.kind === "import") {
    await runImport(cmd.src);
    return;
  }

  if (cmd.kind === "agent-import") {
    await runAgentImport(cmd.src);
    return;
  }

  if (cmd.kind === "agent-setup") {
    await runAgentSetup(cmd.src);
    return;
  }

  if (cmd.kind === "export") {
    await runExport(cmd);
    return;
  }

  if (cmd.kind === "agent-log") {
    // ponytail: read-only, so no instance lock; the TUI's writes are atomic renames.
    const session = await loadVault(await readMasterPassword(), {
      keyfile: process.env.WARDRUNE_KEYFILE,
    });
    try {
      const written = await exportAgentLog(session, cmd.dest, cmd);
      const count = session.payload.agentLog?.length ?? 0;
      process.stdout.write(`Wrote ${count} agent log entries to ${written}\n`);
    } finally {
      session.key.fill(0);
      session.factor?.bytes.fill(0);
    }
    return;
  }

  if (cmd.kind === "leak-scan") {
    const session = await loadVault(await readMasterPassword(), {
      keyfile: process.env.WARDRUNE_KEYFILE,
    });
    let report: Awaited<ReturnType<typeof scanForLeaks>>;
    try {
      report = await scanForLeaks(entriesWithVersions(session.payload), [
        ...defaultTranscriptDirs(),
        ...cmd.dirs,
      ]);
    } finally {
      session.key.fill(0);
      session.factor?.bytes.fill(0);
    }
    for (const hit of report.hits) process.stdout.write(`${hit.name}\t${hit.file}:${hit.line}\n`);
    process.stdout.write(
      `${report.hits.length} found in ${report.files} files (${report.skipped} binary or unreadable skipped).\n`,
    );
    return;
  }

  if (cmd.kind === "key" || cmd.kind === "trust" || cmd.kind === "share") {
    await runShareCommand(cmd);
    return;
  }

  const release = acquireInstanceLock();
  try {
    if (cmd.paper) {
      const file = rebuildFromParts(await readPaperInput(cmd.src));
      await restoreVaultText(file.toString("utf8"), { force: cmd.force });
    } else {
      await restoreVault(cmd.src, { force: cmd.force });
    }
  } finally {
    release();
  }
  process.stdout.write(`Restored vault from ${cmd.src}\n`);
}

/** Printable QR copy of the encrypted vault file (TIM-188). Reads the file, never decrypts it. */
async function runKitPaper(dest: string, force: boolean): Promise<void> {
  const file = await readFile(getVaultPath()).catch(() => Promise.reject(new VaultMissingError()));
  const { html, pages, parts } = paperHtml(file, {
    fingerprint: vaultFingerprint(),
    factors: vaultFactors(),
  });
  const written = await writeOutsideVault(dest, html, force);
  process.stdout.write(
    `Wrote ${parts} QR parts on ${pages} pages (with the restore guide) to ${written}\nOpen it in a browser and print every page.\n`,
  );
  if (pages > PAGE_WARNING) {
    process.stderr.write(
      `That's ${pages} pages: a lot to print and scan back. A USB or cloud backup (wardrune backup) may suit this vault better; attachments take the most room.\n`,
    );
  }
}

async function runImport(src: string): Promise<void> {
  if (!process.stdin.isTTY)
    throw new Error("Import requires an interactive terminal for preview confirmation.");
  const release = acquireInstanceLock();
  const vault = new VaultController();
  try {
    await vault.unlock(await readMasterPassword(), { keyfile: process.env.WARDRUNE_KEYFILE });
    const preview = await vault.previewImport(src);
    process.stdout.write(`${importSummary(preview).join("\n")}\n`);
    if (!preview.total) return;
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    let answer: string;
    try {
      answer = await prompt.question("Add these entries? [y/N] ");
    } finally {
      prompt.close();
    }
    if (answer.trim().toLowerCase() !== "y") {
      process.stdout.write("Import canceled.\n");
      return;
    }
    await vault.importEntries(preview);
    process.stdout.write(`Imported ${preview.total} entries.\n`);
  } finally {
    vault.lock();
    release();
  }
}

/** `.env` keys to `agent` API keys (TIM-180). Reads the file, never changes it, never prints a value. */
async function runAgentImport(src: string): Promise<void> {
  if (!process.stdin.isTTY)
    throw new Error("Agent import requires an interactive terminal to ask each key's origin.");
  const keys = await readDotenv(src);
  if (!keys.length) throw new Error(`No keys found in ${src}`);
  const release = acquireInstanceLock();
  const vault = new VaultController();
  try {
    await vault.unlock(await readMasterPassword(), { keyfile: process.env.WARDRUNE_KEYFILE });
    if (!(await importDotenv(vault, src, keys))) return;
    process.stdout.write(
      `Register Wardrune with your agent (once):\n  wardrune agent setup\n  or: claude mcp add wardrune -- wardrune mcp\n`,
    );
  } finally {
    vault.lock();
    release();
  }
}

function readDotenv(src: string): Promise<DotenvKey[]> {
  return readFile(src, "utf8").then(dotenvKeys, () => Promise.reject(new ImportReadError()));
}

/** Asks each key's origin, previews, imports on `y`. Returns how many were imported. */
async function importDotenv(
  vault: VaultController,
  src: string,
  keys: DotenvKey[],
): Promise<number> {
  process.stdout.write(
    `${keys.length} keys in ${src}. Give each the one https origin it may be sent to; blank skips it.\n`,
  );
  const origins = new Map<string, string>();
  const taken = vault.agentCredentialNames();
  for (const { name, value } of keys) {
    // Skipped in the preview with its reason.
    if (value.length < MIN_SECRET_LENGTH || taken.has(name)) continue;
    for (;;) {
      const input = await ask(`${name} (${value.length} characters) origin: `);
      if (!input.trim()) break;
      const origin = agentOrigin(input);
      if (origin) {
        origins.set(name, origin);
        break;
      }
      process.stderr.write("Enter an https origin, e.g. https://api.github.com (no path).\n");
    }
  }
  const parsed = dotenvImport(keys, (name) => origins.get(name), taken);
  const preview = await vault.previewImport(parsed);
  process.stdout.write(`${importSummary(preview).join("\n")}\n`);
  if (!preview.total) return 0;
  if (!yes(await ask("Add these entries? [y/N] "), false)) {
    process.stdout.write("Import canceled.\n");
    return 0;
  }
  await vault.importEntries(preview);
  process.stdout.write(
    `Imported ${parsed.items.length} agent credentials. Use them in headers as:\n`,
  );
  for (const { fields } of parsed.items) {
    process.stdout.write(`  {{${fields.name}}}  ${fields.type === "apiKey" ? fields.url : ""}\n`);
  }
  process.stdout.write(
    `${src} was not changed. Delete it once your agent uses Wardrune, so agents can't read the keys from it.\n`,
  );
  return parsed.items.length;
}

/**
 * Install to first approved agent call (TIM-190): create or unlock the vault, import a
 * `.env` or add one key, register `wardrune mcp` with the agent, then start the TUI.
 */
async function runAgentSetup(src: string | undefined): Promise<void> {
  if (process.platform === "win32") throw new Error("Agent Broker doesn't work on Windows yet");
  if (!process.stdin.isTTY) throw new Error("Agent setup needs an interactive terminal.");
  const envFile = src ?? (existsSync(".env") ? ".env" : undefined);
  const keys = envFile ? await readDotenv(envFile) : [];
  if (src && !keys.length) throw new Error(`No keys found in ${src}`);
  const release = acquireInstanceLock();
  const vault = new VaultController();
  let credentials: string[];
  try {
    if (vaultExists()) {
      process.stderr.write(`Unlock your vault at ${getVaultPath()}.\n`);
      await vault.unlock(await readMasterPassword(), { keyfile: process.env.WARDRUNE_KEYFILE });
    } else {
      process.stderr.write(
        `No vault yet: making one at ${getVaultPath()}.\nChoose a master password of ${MIN_MASTER_PASSWORD_LENGTH} or more characters. Nobody can reset it, so write it down (or make recovery shares later with wardrune kit --shares 2/3).\n`,
      );
      await vault.create(await readNewMasterPassword());
    }
    const existing = vault.agentCredentialNames().size;
    let imported = 0;
    if (envFile && keys.length) {
      if (
        yes(
          await ask(`Import ${keys.length} keys from ${envFile} as agent credentials? [Y/n] `),
          true,
        )
      )
        imported = await importDotenv(vault, envFile, keys);
    }
    if (!imported) {
      // Default yes only when the agent would otherwise have nothing to use.
      const question = existing
        ? `You have ${existing} agent credentials. Add another API key? [y/N] `
        : "Add an API key for your agent now? [Y/n] ";
      if (yes(await ask(question), !existing)) await addAgentKey(vault);
    }
    credentials = [...vault.agentCredentialNames()];
  } finally {
    vault.lock();
    release();
  }

  const server = mcpServer();
  const claude = findOnPath("claude");
  let registered = false;
  if (claude) {
    const args = claudeAddArgs(server);
    if ((await run(claude, ["mcp", "get", "wardrune"], "ignore")) === 0) {
      registered = true;
      process.stdout.write(
        "Claude Code already has a wardrune MCP server: claude mcp get wardrune shows it, claude mcp remove wardrune clears it to register again.\n",
      );
    } else if (
      yes(
        await ask(
          `Register Wardrune with Claude Code?\n  ${shellLine(["claude", ...args])}\n[Y/n] `,
        ),
        true,
      )
    ) {
      registered = (await run(claude, args, "inherit")) === 0;
      if (!registered)
        process.stderr.write("claude mcp add failed; run the line above yourself.\n");
    } else {
      process.stdout.write(`Run it yourself when ready:\n  ${shellLine(["claude", ...args])}\n`);
    }
  } else {
    process.stdout.write(
      `For Claude Code:\n  ${shellLine(["claude", ...claudeAddArgs(server)])}\n`,
    );
  }
  process.stdout.write(
    `${registered ? "Other agents" : "Other agents (Cursor, Claude Desktop, Windsurf...)"}: add this to their MCP config:\n${mcpJson(server)}\n`,
  );

  process.stdout.write(
    `\n${credentials.length ? `Agent credentials: ${credentials.join(", ")}.` : "No agent credentials yet: give an API key entry the tag agent in the TUI."}\n` +
      "Next: keep Wardrune open and unlocked, restart your agent, and ask it to list its Wardrune\n" +
      "credentials and call your API with one. Approve the request in Wardrune with y.\n",
  );
  if (yes(await ask("Start Wardrune now? [Y/n] "), true)) await launchTui();
}

/** One API key by hand, tagged `agent`. The key is read without echo. */
async function addAgentKey(vault: VaultController): Promise<void> {
  const taken = vault.agentCredentialNames();
  let name = "";
  for (;;) {
    name = (await ask("Name, used as {{name}} in headers (e.g. github): ")).trim();
    if (!name) return;
    if (/[{}\s]/.test(name)) process.stderr.write("No spaces or braces in the name.\n");
    else if (taken.has(name)) process.stderr.write(`An agent credential named ${name} exists.\n`);
    else break;
  }
  let url: string | null = null;
  while (!url) {
    url = agentOrigin(await ask("The one https origin it may be sent to (e.g. api.github.com): "));
    if (!url)
      process.stderr.write("Enter an https origin, e.g. https://api.github.com (no path).\n");
  }
  let key = "";
  while (key.length < MIN_SECRET_LENGTH) {
    key = (await readMasterPassword("API key (hidden)")).trim();
    if (key.length < MIN_SECRET_LENGTH)
      process.stderr.write(
        `The broker only uses keys of ${MIN_SECRET_LENGTH} or more characters.\n`,
      );
  }
  await vault.add({ type: "apiKey", name, key, url, tags: [AGENT_TAG] });
  process.stdout.write(`Saved ${name} for ${url}. Use it in headers as {{${name}}}.\n`);
}

async function readNewMasterPassword(): Promise<string> {
  for (;;) {
    const password = await readMasterPassword("New master password");
    if ([...password].length < MIN_MASTER_PASSWORD_LENGTH) {
      process.stderr.write(`${MASTER_PASSWORD_TOO_SHORT}.\n`);
      continue;
    }
    if (password === (await readMasterPassword("Repeat master password"))) return password;
    process.stderr.write("Passwords do not match.\n");
  }
}

async function ask(question: string): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    // Raw mode: Ctrl+C reaches readline, not the process. Cancel like the password prompt does.
    return await new Promise<string>((resolve, reject) => {
      prompt.once("SIGINT", () => {
        process.stderr.write("\n");
        reject(new Error("Command canceled"));
      });
      prompt.question(question).then(resolve, reject);
    });
  } finally {
    prompt.close();
  }
}

function yes(answer: string, byDefault: boolean): boolean {
  const value = answer.trim().toLowerCase();
  return value ? value === "y" || value === "yes" : byDefault;
}

function run(command: string, args: string[], stdio: "ignore" | "inherit"): Promise<number> {
  return new Promise((resolve) => {
    spawn(command, args, { stdio: ["ignore", stdio, stdio] })
      .on("error", () => resolve(-1))
      .on("exit", (code) => resolve(code ?? -1));
  });
}

async function runShareCommand(
  cmd: Extract<Command, { kind: "key" | "trust" | "share" }>,
): Promise<void> {
  const release = acquireInstanceLock();
  const vault = new VaultController();
  try {
    await vault.unlock(await readMasterPassword(), { keyfile: process.env.WARDRUNE_KEYFILE });
    if (cmd.kind === "key") {
      const { key, fingerprint } = await vault.shareKey();
      process.stdout.write(`${key}\nFingerprint: ${fingerprint}\n`);
    } else if (cmd.kind === "trust") {
      const fingerprint = await vault.trust(cmd.name, cmd.key);
      process.stdout.write(
        `Trusted ${cmd.name}. Fingerprint: ${fingerprint}\nCompare it with theirs (wardrune key) in person or on a call.\n`,
      );
    } else {
      const { expiresDays, ...options } = cmd;
      const { count, dest, dropped } = await vault.share({
        ...options,
        ...(expiresDays ? { expiresAt: new Date(Date.now() + expiresDays * 86_400_000) } : {}),
      });
      process.stdout.write(`Sealed ${count} entries for ${cmd.to} in ${dest}\n`);
      if (dropped) process.stdout.write(`Attachments on ${dropped} entries were not included.\n`);
    }
  } finally {
    vault.lock();
    release();
  }
}

async function runExport(cmd: { dest: string; force: boolean }): Promise<void> {
  process.stderr.write("Warning: this file will contain every secret in plain text.\n");
  const release = acquireInstanceLock();
  try {
    const password = await readMasterPassword();
    const session = await loadVault(password, { keyfile: process.env.WARDRUNE_KEYFILE });
    const written = await exportVault(session, password, cmd.dest, { force: cmd.force }).finally(
      () => {
        session.key.fill(0);
        session.factor?.bytes.fill(0);
      },
    );
    process.stdout.write(`Wrote plaintext export to ${written}\n`);
    process.stdout.write("This file contains every secret in plain text.\n");
  } finally {
    release();
  }
}

/** Split the master password into K-of-N share sheets on stdout (TIM-187). */
async function runKitShares({ k, n }: { k: number; n: number }): Promise<void> {
  const password = await readMasterPassword();
  const session = await loadVault(password, { keyfile: process.env.WARDRUNE_KEYFILE });
  try {
    const shares = makeShares(password, k, n, vaultFingerprint(session.salt));
    process.stdout.write(shareSheets(shares, { factors: session.factor?.names ?? [] }));
    process.stderr.write(
      `Printed ${n} shares; any ${k} rebuild the master password. Changing the master password retires them.\n`,
    );
  } finally {
    session.key.fill(0);
    session.factor?.bytes.fill(0);
  }
}

/** K shares in, new master password set. The recovered password is never shown (TIM-187). */
async function runRecover(): Promise<void> {
  if (!process.stdin.isTTY) throw new Error("Recover needs an interactive terminal.");
  const release = acquireInstanceLock();
  const vault = new VaultController();
  try {
    const fingerprint = vaultFingerprint();
    const factors = vaultFactors();
    const keyfile = factors.includes("keyfile") ? process.env.WARDRUNE_KEYFILE : undefined;
    if (factors.includes("keyfile") && !keyfile) {
      throw new Error("This vault needs its keyfile: set WARDRUNE_KEYFILE, then run recover.");
    }
    process.stderr.write(
      `Vault fingerprint ${fingerprint}. Enter shares one at a time (input is hidden).\n`,
    );
    const shares: RecoveryShare[] = [];
    let password: string | undefined;
    while (password === undefined) {
      try {
        // A share typed line by line from the sheet: read on until the 8-hex checksum is in.
        let text = await readMasterPassword(`Share ${shares.length + 1}`);
        while (text.trim() && !/^[^-]+(-[^-]+){6}-[0-9a-f]{8}$/i.test(text.replace(/\s+/g, ""))) {
          const more = await readMasterPassword("  rest of the share (blank line to stop)");
          if (!more.trim()) break;
          text += more;
        }
        const share = parseShare(text);
        if (shares.some(({ x }) => x === share.x)) {
          throw new Error(`Share ${share.x} was already entered`);
        }
        try {
          password = recoverPassword([...shares, share], fingerprint);
        } catch (err) {
          if (!(err instanceof NotEnoughSharesError)) throw err;
          shares.push(share);
          process.stderr.write(`Share ${share.x} of ${share.n} accepted.\n`);
        }
      } catch (err) {
        if (err instanceof Error && err.message === "Command canceled") throw err;
        process.stderr.write(`${err instanceof Error ? err.message : "Invalid share"}\n`);
      }
    }
    await vault.unlock(password, { keyfile });
    process.stderr.write("Shares accepted and the vault opened. Choose a new master password.\n");
    const next = await readMasterPassword("New master password");
    if (next !== (await readMasterPassword("Repeat new master password"))) {
      throw new Error("Passwords do not match. Nothing changed.");
    }
    await vault.changeMaster(password, next, { keyfile, yubikey: factors.includes("yubikey") });
    process.stdout.write(
      "Master password changed. The old shares no longer work: make new ones with wardrune kit --shares K/N.\n",
    );
  } finally {
    vault.lock();
    release();
  }
}

/** Prompt on a TTY without echo. A pipe supplies one line and is not printed. */
function readMasterPassword(label = "Master password"): Promise<string> {
  process.stderr.write(`${label}: `);
  if (!process.stdin.isTTY) {
    return readPipedPassword();
  }
  return readHiddenPassword();
}

function readPipedPassword(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const finish = () => {
      const line = Buffer.concat(chunks).toString("utf8").split(/\r?\n/, 1)[0] ?? "";
      if (!line) {
        reject(new Error("Master password required"));
        return;
      }
      resolve(line);
    };
    process.stdin.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", () => reject(new Error("Master password required")));
    process.stdin.resume();
  });
}

function readHiddenPassword(): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    const stop = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    const onData = (input: string) => {
      for (let i = 0; i < input.length; ) {
        if (input.startsWith("\u001b", i)) {
          return;
        }
        const code = input.charCodeAt(i);
        const width = code >= 0xd800 && code <= 0xdbff && input.charCodeAt(i + 1) >= 0xdc00 ? 2 : 1;
        const ch = input.slice(i, i + width);
        i += width;
        if (ch === "\u0003" || ch === "\u0004") {
          stop();
          process.stderr.write("\n");
          reject(new Error("Command canceled"));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          stop();
          process.stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\u0008") {
          const last = value.charCodeAt(value.length - 1);
          const drop = last >= 0xdc00 && last <= 0xdfff && value.length >= 2 ? 2 : 1;
          value = value.slice(0, Math.max(0, value.length - drop));
          continue;
        }
        if (ch < " ") {
          continue;
        }
        value += ch;
      }
    };

    stdin.on("data", onData);
  });
}

async function launchTui(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("Wardrune needs an interactive terminal.\n");
    process.exit(1);
  }

  let release: () => void;
  try {
    release = acquireInstanceLock();
  } catch (err) {
    if (err instanceof VaultLockedError) {
      fail(err);
    }
    throw err;
  }

  const stdin = installMouseStdin();
  process.on("exit", () => {
    disableMouseTracking();
    release();
  });

  const vault = new VaultController();
  // Serves Agent Broker and browser fill; only the instance-lock holder gets here.
  // A socket that can't start (path too long, odd permissions) only turns both off.
  // ponytail: Windows has no Unix sockets here, so fill, Agent Broker and SSH agent stay off;
  // named pipes would make them work, add if someone asks.
  const win = process.platform === "win32";
  const off = async () => {};
  const closeFill = win
    ? off
    : await startFillServer(vault.fill, vault.agentRequest).catch(() => off);
  // SSH agent (TIM-179): lists and signs only while unlocked, each signature approved in the TUI.
  const closeSsh = win
    ? off
    : await startSshAgent({
        identities: vault.sshIdentities,
        sign: vault.sshSign,
      }).catch(() => off);
  const app = render(createElement(App, { controller: vault }), {
    stdin,
    alternateScreen: true,
    exitOnCtrlC: true,
  });

  // Signals take the same path as q / Ctrl+C so the clipboard still clears.
  const stop = () => app.unmount();
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);

  let crash: unknown;
  try {
    await app.waitUntilExit();
  } catch (err) {
    crash = err ?? new Error("Wardrune exited with an error");
  }
  await closeFill();
  await closeSsh();
  // Let an in-flight save finish before the process goes away.
  await vault.idle();
  await clearClipboardNow().catch(() => undefined);
  release();
  if (crash !== undefined) {
    fail(crash);
  }
  process.exit(0);
}
