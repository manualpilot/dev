import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";
import { createApp } from "./app.ts";
import { openAuth } from "./auth.ts";
import { openDatabase } from "./database.ts";
import { createTemporaryDirectory } from "./test-repository.ts";
import { listen } from "./tls.ts";

const INTERVAL = 20;

let directory: string;
let stop: (() => Promise<void>) | undefined;

beforeEach(() => {
  directory = createTemporaryDirectory();
});

afterEach(async () => {
  await stop?.();
  stop = undefined;
  rmSync(directory, { recursive: true });
});

/** Makes name.crt and name.key, for a certificate with that name. */
function createCertificate(name: string) {
  const files = ["-keyout", join(directory, `${name}.key`), "-out", join(directory, `${name}.crt`)];
  const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  execFileSync("openssl", ["req", "-x509", ...key, ...files, "-subj", `/CN=${name}`], { stdio: "pipe" });
}

function install(name: string, file: "cert" | "key") {
  copyFileSync(join(directory, `${name}.${file === "cert" ? "crt" : "key"}`), join(directory, `${file}.pem`));
}

function start() {
  const db = openDatabase(":memory:");
  const app = createApp(db);
  stop = listen(app, 0, directory, { watchInterval: INTERVAL });
  return { app, db, port: app.server?.port ?? 0 };
}

/** The name in the certificate that a new connection gets. */
function getName(port: number) {
  return new Promise<unknown>((resolve, reject) => {
    const socket = connect({ port, host: "localhost", rejectUnauthorized: false }, () => {
      resolve(socket.getPeerCertificate().subject.CN);
      socket.end();
    });
    socket.on("error", reject);
  });
}

async function waitForName(port: number, name: string) {
  // The old server resets a connection that it has not heard from yet when it stops.
  const tryName = () =>
    getName(port).catch((error) => {
      if (error.code !== "ECONNRESET") throw error;
    });
  for (let i = 0; i < 100 && (await tryName()) !== name; i++) await Bun.sleep(INTERVAL);
  expect(await getName(port)).toBe(name);
}

/** Whether the server can be reached at the addresses that other computers use. */
async function isPublic(url: string) {
  const [address] = Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal);
  if (!address) throw new Error("this needs a network");
  const target = new URL(url);
  target.hostname = address.address;
  return fetch(target, { tls: { rejectUnauthorized: false } }).then(
    () => true,
    () => false,
  );
}

test("without both files, there is no TLS, and only this computer can connect", async () => {
  createCertificate("a");
  install("a", "cert");
  const { app, port } = start();
  expect(app.server?.url.protocol).toBe("http:");
  expect((await fetch(`http://localhost:${port}/`)).status).toBe(200);
  expect(await isPublic(`http://localhost:${port}/`)).toBe(false);
});

test("files that cannot be used stop the start", () => {
  createCertificate("a");
  createCertificate("b");
  install("a", "cert");
  install("b", "key");
  expect(start).toThrow();
  writeFileSync(join(directory, "key.pem"), "");
  expect(start).toThrow();
});

test("the page is there over TLS, also for other computers", async () => {
  createCertificate("a");
  install("a", "cert");
  install("a", "key");
  const { app, port } = start();
  expect(app.server?.url.protocol).toBe("https:");
  const response = await fetch(`https://localhost:${port}/`, { tls: { rejectUnauthorized: false } });
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("<html");
  expect(await isPublic(`https://localhost:${port}/`)).toBe(true);
});

test("a renewed certificate is for new connections, and open ones stay", async () => {
  createCertificate("a");
  createCertificate("b");
  install("a", "cert");
  install("a", "key");
  const { db, port } = start();
  const auth = openAuth(db);
  await auth.setPassword("secret");
  const cookie = (await auth.login("127.0.0.1", "secret"))?.split(";")[0] ?? "";
  const socket = new WebSocket(`wss://localhost:${port}/api/documents?window=a`, {
    headers: { cookie },
    tls: { rejectUnauthorized: false },
  } as never);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  // Until the key is there too, the old one stays.
  install("b", "cert");
  await Bun.sleep(INTERVAL * 5);
  expect(await getName(port)).toBe("a");
  install("b", "key");
  await waitForName(port, "b");
  expect(socket.readyState).toBe(WebSocket.OPEN);
  expect(await isPublic(`https://localhost:${port}/`)).toBe(true);

  // Stopping also closes what is still open from before.
  const closed = new Promise((resolve) => {
    socket.onclose = resolve;
  });
  await stop?.();
  stop = undefined;
  await closed;
});

test("a certificate behind a symbolic link is renewed", async () => {
  createCertificate("a");
  createCertificate("b");
  const link = (from: string, to: string) => {
    symlinkSync(from, join(directory, "new"));
    renameSync(join(directory, "new"), join(directory, to));
  };
  link("a.crt", "live.crt");
  link("a.key", "live.key");
  link("live.crt", "cert.pem");
  link("live.key", "key.pem");
  const { port } = start();
  expect(await getName(port)).toBe("a");
  link("b.crt", "live.crt");
  link("b.key", "live.key");
  await waitForName(port, "b");
});
