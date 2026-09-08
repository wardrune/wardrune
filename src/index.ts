#!/usr/bin/env node
import { createElement } from "react";
import { render } from "ink";
import { App } from "./ui/App.js";
import { disableMouseTracking, installMouseStdin } from "./ui/mouse.js";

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
