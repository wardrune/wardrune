import "reflect-metadata";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type TLSSocket } from "node:tls";
import type { Socket } from "node:net";
import {
  BasicConstraintsExtension,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  PemConverter,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
} from "@peculiar/x509";
import { isPrivateIPv4, RECEIVE_WINDOW_MS } from "./qrTransfer.js";

const MAGIC = Buffer.from("WRK2");
const MAX_ATTEMPTS = 5;
const SOCKET_TIMEOUT_MS = 10_000;
export type KeyReleaseResult = "received" | "expired" | "too-many-attempts" | "closed";

async function certificate() {
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 1;
  const cert = await X509CertificateGenerator.createSelfSigned({
    serialNumber: serial.toString("hex"),
    name: "CN=wardrune.local",
    notBefore: new Date(Date.now() - 60_000),
    notAfter: new Date(Date.now() + RECEIVE_WINDOW_MS + 60_000),
    signingAlgorithm: algorithm,
    keys,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
      new SubjectAlternativeNameExtension([{ type: "dns", value: "wardrune.local" }]),
    ],
  });
  const privateKey = await crypto.subtle.exportKey("pkcs8", keys.privateKey);
  return {
    cert: cert.toString("pem"),
    key: PemConverter.encode(privateKey, "PRIVATE KEY"),
    fingerprint: createHash("sha256").update(Buffer.from(cert.rawData)).digest(),
  };
}

/**
 * Release the QR's random content key once, through TLS authenticated by the scanned certificate.
 * `sealBody` (Send all) adds a sealed batch right after the key on the same socket.
 */
export async function openKeyRelease(
  code: string,
  signal: AbortSignal,
  sealBody?: (contentKey: Buffer, token: Buffer) => Buffer,
) {
  if (!/^\d{8}$/.test(code)) throw new Error("Invalid receive code");
  const credentials = await certificate();
  signal.throwIfAborted();
  const token = randomBytes(16);
  const contentKey = randomBytes(32);
  const body = sealBody?.(contentKey, token) ?? Buffer.alloc(0);
  const codeBytes = Buffer.from(code, "ascii");
  const prefix = Buffer.concat([MAGIC, token]);
  const requestSize = prefix.length + codeBytes.length;
  const sockets = new Set<Socket>();
  let timer: NodeJS.Timeout | undefined;
  let attempts = 0;
  let claimed = false;
  let settled = false;
  let resolve!: (result: KeyReleaseResult) => void;
  const done = new Promise<KeyReleaseResult>((complete) => {
    resolve = complete;
  });

  const server = createServer(
    {
      cert: credentials.cert,
      key: credentials.key,
      minVersion: "TLSv1.3",
      handshakeTimeout: SOCKET_TIMEOUT_MS,
    },
    (socket) => {
      const address = socket.remoteAddress ?? "";
      if (settled || claimed || (!isPrivateIPv4(address) && address !== "127.0.0.1")) {
        socket.destroy();
        return;
      }
      receive(socket);
    },
  );

  function finish(result: KeyReleaseResult): void {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    server.close();
    for (const socket of sockets) socket.destroy();
    contentKey.fill(0);
    body.fill(0);
    codeBytes.fill(0);
    resolve(result);
  }

  function abort(): void {
    finish("closed");
  }

  function receive(socket: TLSSocket): void {
    const request = Buffer.alloc(requestSize);
    let offset = 0;
    socket.on("error", () => socket.destroy());
    socket.on("close", () => request.fill(0));
    socket.setTimeout(SOCKET_TIMEOUT_MS, () => socket.destroy());
    socket.on("data", (data: Buffer) => {
      if (claimed || settled || data.length > requestSize - offset) {
        socket.destroy();
        return;
      }
      offset += data.copy(request, offset);
      if (offset < requestSize) return;
      const matchesToken = timingSafeEqual(request.subarray(0, prefix.length), prefix);
      const matchesCode = timingSafeEqual(request.subarray(prefix.length), codeBytes);
      request.fill(0);
      if (!matchesToken) {
        socket.destroy();
        return;
      }
      if (!matchesCode) {
        attempts += 1;
        socket.end();
        if (attempts >= MAX_ATTEMPTS) finish("too-many-attempts");
        return;
      }

      claimed = true;
      server.close();
      const key = Buffer.concat([contentKey, body]);
      let sent = false;
      socket.once("close", () => {
        key.fill(0);
        finish(sent ? "received" : "closed");
      });
      socket.end(key, () => {
        sent = true;
        key.fill(0);
      });
    });
  }

  server.maxConnections = 16;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });

  try {
    await new Promise<void>((ready, reject) => {
      server.once("error", reject);
      server.listen(0, "0.0.0.0", () => {
        server.removeListener("error", reject);
        ready();
      });
    });
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Local listener unavailable");
    server.on("error", abort);
    signal.addEventListener("abort", abort, { once: true });
    const expiresAt = Date.now() + RECEIVE_WINDOW_MS;
    timer = setTimeout(() => finish("expired"), RECEIVE_WINDOW_MS);
    return {
      token,
      contentKey,
      fingerprint: credentials.fingerprint,
      expiresAt,
      port: address.port,
      done,
      close: abort,
    };
  } catch (error) {
    finish("closed");
    throw error;
  }
}
