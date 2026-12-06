import { execFile } from "node:child_process";

export class YubiKeyError extends Error {
  constructor() {
    super("YubiKey did not answer (is it plugged in, and is ykman installed?)");
    this.name = "YubiKeyError";
  }
}

/**
 * HMAC-SHA1 challenge-response over USB via `ykman`; no network.
 * ponytail: slot 2 only (the usual HMAC slot); store a slot in the envelope if someone needs 1.
 */
export function challengeResponse(challenge: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      "ykman",
      ["otp", "calculate", "2", challenge.toString("hex")],
      { timeout: 30_000 },
      (err, stdout) => {
        const hex = stdout.trim();
        if (err || !/^[0-9a-f]{40}$/i.test(hex)) {
          reject(new YubiKeyError());
          return;
        }
        resolve(Buffer.from(hex, "hex"));
      },
    );
  });
}
