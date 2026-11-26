#!/usr/bin/env node
import { createElement } from "react";
import { render } from "ink";
import { type Command, USAGE, parseCommand } from "./cli.js";
import { clearClipboardNow } from "./clipboard.js";
import { acquireInstanceLock } from "./instanceLock.js";
import { App } from "./ui/App.js";
import { disableMouseTracking, installMouseStdin } from "./ui/mouse.js";
import { VaultController } from "./vaultController.js";
import {
  VaultExistsError,
  VaultLockedError,
  backupVault,
  defaultBackupPath,
  restoreVault,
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
  if (err instanceof VaultExistsError) {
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

  const release = acquireInstanceLock();
  try {
    await restoreVault(cmd.src, { force: cmd.force });
  } finally {
    release();
  }
  process.stdout.write(`Restored vault from ${cmd.src}\n`);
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
  // Let an in-flight save finish before the process goes away.
  await vault.idle();
  await clearClipboardNow().catch(() => undefined);
  release();
  if (crash !== undefined) {
    fail(crash);
  }
  process.exit(0);
}
