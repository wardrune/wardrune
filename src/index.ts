#!/usr/bin/env node
import { createElement } from "react";
import { render } from "ink";
import { App } from "./ui/App.js";
import { disableMouseTracking, installMouseStdin } from "./ui/mouse.js";
import {
  VaultExistsError,
  backupVault,
  defaultBackupPath,
  restoreVault,
} from "./vault.js";

const USAGE =
  "Usage: wardrune | wardrune backup [path] | wardrune restore [--force] <path>\n";

const args = process.argv.slice(2);

if (args[0] === "backup" || args[0] === "restore") {
  void runCommand(args).then(
    () => {
      process.exit(0);
    },
    (err: unknown) => {
      const message = err instanceof Error ? err.message : "Command failed";
      process.stderr.write(`${message}\n`);
      if (err instanceof VaultExistsError) {
        process.stderr.write("Use --force to overwrite.\n");
      }
      process.exit(1);
    },
  );
} else if (args.length > 0) {
  process.stderr.write(USAGE);
  process.exit(1);
} else {
  launchTui();
}

async function runCommand(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "backup") {
    const dest = rest[0] || defaultBackupPath();
    const written = await backupVault(dest);
    process.stdout.write(`Wrote encrypted vault to ${written}\n`);
    process.stdout.write(
      "The master password is not in this file. A private GitHub repo is a valid place to keep the copy.\n",
    );
    return;
  }

  const { force, src } = parseRestoreArgs(rest);
  if (!src) {
    process.stderr.write(USAGE);
    process.exit(1);
  }
  await restoreVault(src, { force });
  process.stdout.write(`Restored vault from ${src}\n`);
}

function parseRestoreArgs(argv: string[]): { force: boolean; src: string | undefined } {
  let force = false;
  const paths: string[] = [];
  for (const arg of argv) {
    if (arg === "--force") {
      force = true;
      continue;
    }
    paths.push(arg);
  }
  return { force, src: paths[0] };
}

function launchTui(): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("Wardrune needs an interactive terminal.\n");
    process.exit(1);
  }

  const stdin = installMouseStdin();
  process.on("exit", () => {
    disableMouseTracking();
  });

  render(createElement(App), {
    stdin,
    alternateScreen: true,
    exitOnCtrlC: true,
  });
}
