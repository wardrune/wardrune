import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  describeSignData,
  parsePrivateKey,
  type SshKey,
  signWith,
  sshKeys,
  startSshAgent,
} from "./sshAgent.js";
import type { VaultEntry } from "./types.js";

const hasSsh = spawnSync("ssh-keygen", ["-?"]).error === undefined;

/** Run a command without blocking the event loop that serves the agent socket. */
function run(
  cmd: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: options.env, stdio: ["pipe", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout }));
    child.stdin.end(options.input ?? "");
  });
}

/** One raw request on a fresh connection; resolves to the reply's type byte and body. */
function ask(socket: string, message: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = connect(socket);
    let out = Buffer.alloc(0);
    client.on("data", (chunk: Buffer) => {
      out = Buffer.concat([out, chunk]);
      if (out.length >= 4 && out.length >= 4 + out.readUInt32BE(0)) {
        client.end();
        resolve(out.subarray(4));
      }
    });
    client.on("error", reject);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(message.length);
    client.write(Buffer.concat([length, message]));
  });
}

describe.skipIf(!hasSsh)("ssh agent with OpenSSH tools", () => {
  // Short path: a Unix socket path is capped near 104 bytes on macOS.
  const dir = mkdtempSync(path.join(tmpdir(), "wrs-"));
  const socket = path.join(dir, "a.sock");
  let entries: VaultEntry[] = [];
  let locked = false;
  const signed: string[] = [];
  let close: () => Promise<void>;
  const env = { ...process.env, SSH_AUTH_SOCK: socket };

  const keygen = (name: string, type: string) => {
    execFileSync("ssh-keygen", [
      "-q",
      "-t",
      type,
      "-N",
      "",
      "-C",
      name,
      "-f",
      path.join(dir, name),
    ]);
    return {
      id: name,
      name: `${name}.key`,
      size: 0,
      addedAt: "2026-01-01T00:00:00Z",
      data: readFileSync(path.join(dir, name)).toString("base64"),
    };
  };

  beforeAll(async () => {
    const make = (name: string, tags: string[], attachments: VaultEntry["attachments"]) =>
      ({
        id: name,
        type: "note",
        name,
        body: "",
        tags,
        attachments,
        createdAt: "2026-01-01T00:00:00Z",
      }) as VaultEntry;
    entries = [
      make("deploy", ["ssh-agent"], [keygen("ed", "ed25519")]),
      make("legacy", ["ssh-agent"], [keygen("rsa", "rsa")]),
      make("untagged", [], [keygen("other", "ed25519")]),
    ];
    close = await startSshAgent(
      {
        identities: () => (locked ? [] : sshKeys(entries)),
        sign: async (blob, data, flags) => {
          if (locked) return null;
          const key = sshKeys(entries).find((item: SshKey) => item.blob.equals(blob));
          if (!key) return null;
          signed.push(describeSignData(data));
          return signWith(key, data, flags);
        },
      },
      socket,
    );
  });

  afterAll(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("lists only tagged keys, as ssh-add -L prints them", async () => {
    const listed = (await run("ssh-add", ["-L"], { env })).stdout.trim().split("\n");
    const pub = (name: string) => readFileSync(path.join(dir, `${name}.pub`), "utf8").split(" ");
    expect(listed).toEqual([
      `${pub("ed")[0]} ${pub("ed")[1]} deploy`,
      `${pub("rsa")[0]} ${pub("rsa")[1]} legacy`,
    ]);
  });

  it.each(["ed", "rsa"])("signs for ssh-keygen -Y sign with the %s key", async (name) => {
    const file = path.join(dir, `msg-${name}`);
    writeFileSync(file, "commit body");
    // With a public key, ssh-keygen asks the agent for the signature.
    const pub = path.join(dir, `${name}.pub`);
    expect(
      (await run("ssh-keygen", ["-Y", "sign", "-n", "git", "-f", pub, file], { env })).status,
    ).toBe(0);
    const check = await run(
      "ssh-keygen",
      ["-Y", "check-novalidate", "-n", "git", "-s", `${file}.sig`],
      { input: "commit body" },
    );
    expect(check.status).toBe(0);
    expect(signed.at(-1)).toBe("sign git data");
  });

  it("refuses to add, remove or lock identities", async () => {
    // ADD_IDENTITY 17, REMOVE_ALL_IDENTITIES 19, LOCK 22, EXTENSION 27.
    for (const type of [17, 19, 22, 27]) {
      expect((await ask(socket, Buffer.from([type])))[0]).toBe(5);
    }
    expect((await run("ssh-add", ["-D"], { env })).status).not.toBe(0);
  });

  it("lists nothing and signs nothing while locked", async () => {
    locked = true;
    try {
      expect((await run("ssh-add", ["-L"], { env })).status).not.toBe(0);
      expect(await ask(socket, Buffer.from([11]))).toEqual(Buffer.from([12, 0, 0, 0, 0]));
    } finally {
      locked = false;
    }
  });
});

describe("ssh key parsing", () => {
  it("skips text that is not an unencrypted private key", () => {
    expect(parsePrivateKey("ssh-ed25519 AAAA comment")).toBeNull();
    expect(
      parsePrivateKey(
        "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----",
      ),
    ).toBeNull();
  });

  it("describes a login by user name, cleaned for the prompt", () => {
    const str = (text: string) => {
      const bytes = Buffer.from(text);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      return Buffer.concat([length, bytes]);
    };
    const data = Buffer.concat([
      str("session"),
      Buffer.from([50]),
      str("git\x1b[2J"),
      str("ssh-connection"),
    ]);
    expect(describeSignData(data)).toBe("log in as git?[2J");
    expect(describeSignData(Buffer.from("junk"))).toBe("sign unknown data");
  });
});
