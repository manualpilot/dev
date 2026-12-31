import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import { join } from "node:path";
import { connect as connectTls } from "node:tls";
import { treaty } from "@elysiajs/eden";
import type { Server, ServerWebSocket } from "bun";
import type { Api } from "./api.ts";
import { LOGIN_COOKIE, LOGIN_COOKIES, openAuth } from "./auth.ts";
import { openDatabase } from "./database.ts";
import { type Forward, openForwards } from "./forwards.ts";
import { openSandboxes } from "./sandbox/sandboxes.ts";
import { createOpenApp } from "./test-app.ts";
import { createTemporaryDirectory } from "./test-repository.ts";
import { listen } from "./tls.ts";

const INTERVAL = 20;

/** For the certificates of the tests, which nobody signed. */
const tls = { rejectUnauthorized: false };

let directory: string;
let db: Database;
let local: Server<undefined>;
let forwards: ReturnType<typeof openForwards>;
let api: ReturnType<typeof treaty<Api>>["api"];
let ownPort: number;
/** What a browser sends once it is logged in. */
let cookie: string;
let stop: () => Promise<void>;

function serveLocal(port = 0, hostname = "127.0.0.1") {
  return Bun.serve({
    port,
    hostname,
    fetch: (request, server) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/socket") {
        const headers = { "Sec-WebSocket-Protocol": "test" };
        return server.upgrade(request, { headers }) ? undefined : new Response("no", { status: 400 });
      }
      if (pathname === "/stream") {
        const body = new ReadableStream({
          start: (controller) => controller.enqueue("first"),
        });
        return new Response(body);
      }
      if (pathname === "/cookies") {
        const logins = [...LOGIN_COOKIES].map((name) => `${name}=x; Path=/; Secure`);
        const cookies = ["a=1", ...logins, "b=2"];
        return new Response(null, { headers: cookies.map((cookie) => ["Set-Cookie", cookie]) });
      }
      if (pathname === "/headers") return Response.json(Object.fromEntries(request.headers));
      if (pathname === "/redirect") return Response.redirect("/other", 302);
      return new Response(request.body, { status: 201 });
    },
    websocket: {
      message: (socket: ServerWebSocket<undefined>, message) => void socket.send(`got ${message}`),
    },
  });
}

/** Starts the server with the same database, as after a restart. */
function start() {
  const sandboxes = openSandboxes(db, directory);
  forwards = openForwards(db, sandboxes, INTERVAL);
  const app = createOpenApp(db, { sandboxes, forwards });
  const stopServer = listen(app, 0, directory, { watchInterval: INTERVAL, onListen: forwards.start });
  ownPort = app.server?.port ?? 0;
  const url = `${app.server?.url.protocol}//localhost:${ownPort}`;
  api = treaty<Api>(url, { fetch: { tls: { rejectUnauthorized: false } } as RequestInit }).api;
  stop = async () => {
    await stopServer();
    await forwards.stop();
  };
}

beforeEach(async () => {
  directory = createTemporaryDirectory();
  db = openDatabase(":memory:");
  db.run(
    "INSERT INTO workspaces (id, name, directory, last_opened_at, sandbox) VALUES (1, 'one', '/', 0, 0)",
  );
  for (const name of ["a", "b"])
    db.run("INSERT INTO sessions (workspace_id, name, worktree) VALUES (1, ?, '/')", [name]);
  const auth = openAuth(db);
  await auth.setPassword("secret");
  cookie = (await auth.login("127.0.0.1", "secret"))?.split(";")[0] ?? "";
  local = serveLocal();
  start();
});

afterEach(async () => {
  await stop();
  await local.stop(true);
  rmSync(directory, { recursive: true });
});

/** Makes a certificate with that name, for the server to use. */
function installCertificate(name: string) {
  const files = ["-keyout", join(directory, `${name}.key`), "-out", join(directory, `${name}.crt`)];
  const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
  execFileSync("openssl", ["req", "-x509", ...key, ...files, "-subj", `/CN=${name}`], { stdio: "pipe" });
  copyFileSync(join(directory, `${name}.crt`), join(directory, "cert.pem"));
  copyFileSync(join(directory, `${name}.key`), join(directory, "key.pem"));
}

async function restartWithCertificate(name: string) {
  await stop();
  installCertificate(name);
  start();
}

/** An address of this computer that others can use. */
function getPublicAddress() {
  const [address] = Object.values(os.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === "IPv4" && !internal);
  if (!address) throw new Error("this needs a network");
  return address.address;
}

/** Makes a request as a browser that is logged in. */
function visit(url: string, { headers, ...options }: BunFetchRequestInit = {}) {
  return fetch(url, { ...options, headers: { cookie, ...(headers as Record<string, string>) } });
}

function openSocket(url: string, options: object = {}) {
  return new WebSocket(url, { headers: { cookie }, ...options } as never);
}

/** Finds a port that nothing uses. */
function findPort() {
  return new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

async function add(localPort: number, session = "session-1") {
  const publicPort = await findPort();
  const { data, error } = await api.forwards.post({ session, localPort, publicPort });
  if (!data) throw new Error(`the port was not forwarded: ${JSON.stringify(error?.value)}`);
  return data;
}

async function reject(localPort: number, publicPort: number, session = "session-1") {
  return (await api.forwards.post({ session, localPort, publicPort })).error;
}

async function until(condition: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 150 && !(await condition()); i++) await Bun.sleep(INTERVAL);
  expect(await condition()).toBe(true);
}

function isOpen(port: number, host = "localhost") {
  return fetch(`http://${host}:${port}/`).then(
    () => true,
    () => false,
  );
}

test("requests go to the local port, and the answers come back as they are", async () => {
  const { publicPort, ...others } = await add(local.port ?? 0);
  expect(others).toEqual({
    id: 1,
    localPort: local.port ?? 0,
    enabled: true,
    isLocalUp: true,
    isDirect: false,
  });
  const url = `http://localhost:${publicPort}`;
  const body = "x".repeat(3_000_000);
  const response = await visit(url, { method: "POST", body });
  expect(response.status).toBe(201);
  expect(await response.text()).toBe(body);
  const redirect = await visit(`${url}/redirect`, { redirect: "manual" });
  expect(redirect.headers.get("location")).toBe("/other");

  const streamed = await visit(`${url}/stream`);
  const { value } = (await streamed.body?.getReader().read()) ?? {};
  expect(new TextDecoder().decode(value)).toBe("first");
});

test("the login stays between the browser and this server", async () => {
  const { publicPort } = await add(local.port ?? 0);
  const url = `http://localhost:${publicPort}`;
  // The browser can have a login of an installed server too.
  const installed = "__Host-mp-dev-login=x";
  const headers = { cookie: `a=1; ${cookie}; ${installed}; b=2`, "x-forwarded-for": "192.0.2.1" };
  const received = (await (await visit(`${url}/headers`, { headers })).json()) as Record<string, string>;
  expect(received.cookie).toBe("a=1; b=2");
  expect(received.host).toBe(`localhost:${publicPort}`);
  expect(received["x-forwarded-host"]).toBe(`localhost:${publicPort}`);
  expect(received["x-forwarded-proto"]).toBe("http");
  expect(received["x-forwarded-for"]).not.toContain("192.0.2.1");
  const only = await visit(`${url}/headers`, { headers: { cookie } });
  expect(await only.json()).not.toHaveProperty("cookie");
  expect((await visit(`${url}/cookies`)).headers.getSetCookie()).toEqual(["a=1", "b=2"]);
});

test("WebSockets go through, and close when the port does", async () => {
  const { id, publicPort } = await add(local.port ?? 0);
  const socket = openSocket(`ws://localhost:${publicPort}/socket`, { protocols: ["test"] });
  const answer = await new Promise((resolve, reject) => {
    socket.onopen = () => socket.send("hello");
    socket.onmessage = ({ data }) => resolve(data);
    socket.onerror = reject;
  });
  expect(answer).toBe("got hello");
  expect(socket.protocol).toBe("test");

  const refused = openSocket(`ws://localhost:${publicPort}/other`);
  await new Promise((resolve) => {
    refused.onclose = resolve;
  });

  const closed = new Promise((resolve) => {
    socket.onclose = resolve;
  });
  await api.forwards({ id }).patch({ enabled: false });
  await closed;
});

test("without anything on the local port, the answer is an error until something is there", async () => {
  const localPort = await findPort();
  const { publicPort, isLocalUp } = await add(localPort);
  expect(isLocalUp).toBe(false);
  expect((await visit(`http://localhost:${publicPort}`)).status).toBe(502);
  for (const hostname of ["127.0.0.1", "::1"]) {
    const server = serveLocal(localPort, hostname);
    // The first one after the address has changed finds that out.
    await until(async () => (await visit(`http://localhost:${publicPort}`)).status === 201);
    await server.stop(true);
  }
});

test("a port that is in use cannot be public", async () => {
  const used = Bun.serve({ port: 0, fetch: () => new Response() });
  const localPort = local.port ?? 0;
  expect(await reject(localPort, used.port ?? 0)).toMatchObject({
    status: 409,
    value: { field: "publicPort", error: `Port ${used.port} is already in use` },
  });
  // Also if it is only for this computer.
  const other = serveLocal();
  expect((await reject(localPort, other.port ?? 0))?.status).toBe(409);
  expect(db.query("SELECT * FROM forwards").all()).toEqual([]);

  const { id, publicPort } = await add(localPort);
  await api.forwards({ id }).patch({ enabled: false });
  const taker = Bun.serve({ port: publicPort, fetch: () => new Response() });
  const { error } = await api.forwards({ id }).patch({ enabled: true });
  expect(error?.value).toEqual({ error: `Port ${publicPort} is already in use` });
  expect(db.query("SELECT enabled FROM forwards").values()).toEqual([[0]]);
  await Promise.all([used.stop(true), other.stop(true), taker.stop(true)]);
});

test("without a certificate, only this computer can use the public port", async () => {
  const address = getPublicAddress();
  const { publicPort } = await add(local.port ?? 0);
  expect(await isOpen(publicPort)).toBe(true);
  expect(await isOpen(publicPort, address)).toBe(false);

  const port = await findPort();
  const { data } = await api.forwards.post({ session: "session-2", localPort: port, publicPort: port });
  expect(data?.enabled).toBe(true);
  expect(await isOpen(port)).toBe(false);
  expect(await isOpen(port, address)).toBe(false);
});

test("the public port can be the same as the local one, which stays free for this computer", async () => {
  await restartWithCertificate("first");
  const port = local.port ?? 0;
  const { data } = await api.forwards.post({ session: "session-1", localPort: port, publicPort: port });
  expect(data).toEqual({
    id: 1,
    localPort: port,
    publicPort: port,
    enabled: true,
    isLocalUp: true,
    isDirect: true,
  });
  const url = `https://${getPublicAddress()}:${port}`;
  expect((await fetch(url, { tls })).status).toBe(401);
  expect((await visit(url, { tls })).status).toBe(201);
  expect((await fetch(`http://127.0.0.1:${port}`)).status).toBe(201);

  // It does not send requests to itself.
  await local.stop(true);
  expect((await visit(url, { tls })).status).toBe(502);
  local = serveLocal(port);
  await until(async () => (await visit(url, { tls })).status === 201);

  await api.forwards({ id: 1 }).patch({ enabled: false });
  expect(await fetch(url, { tls }).catch(() => "closed")).toBe("closed");
  // Now the session itself has all addresses.
  await local.stop(true);
  local = serveLocal(port, "0.0.0.0");
  const { error } = await api.forwards({ id: 1 }).patch({ enabled: true });
  expect(error?.value).toEqual({ error: `Port ${port} is already in use` });
});

test("a port that is the same on both sides follows the addresses of this computer", async () => {
  await restartWithCertificate("first");
  // These are local, but nothing listens on them.
  let addresses = ["127.0.0.2"];
  const networkInterfaces = () => ({
    test: addresses.map((address) => ({ address, family: "IPv4", internal: false })),
  });
  const original = { ...os };
  mock.module("node:os", () => ({ ...original, networkInterfaces }));
  const port = local.port ?? 0;
  await api.forwards.post({ session: "session-1", localPort: port, publicPort: port });
  const isUp = (address: string) =>
    visit(`https://${address}:${port}`, { tls }).then(
      ({ status }) => status === 201,
      () => false,
    );
  expect(await isUp("127.0.0.2")).toBe(true);
  expect(await isUp("127.0.0.3")).toBe(false);
  const socket = openSocket(`wss://127.0.0.2:${port}/socket`, { protocols: ["test"], tls });
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  addresses = ["127.0.0.3"];
  await until(() => isUp("127.0.0.3"));
  expect(await isUp("127.0.0.2")).toBe(false);
  addresses = ["127.0.0.2", "127.0.0.3"];
  await until(() => isUp("127.0.0.2"));
  await api.forwards({ id: 1 }).delete();
  for (const address of addresses) expect(await isUp(address)).toBe(false);
  mock.module("node:os", () => original);
});

test("a port of another session cannot be used, also while it is disabled", async () => {
  const { id, localPort, publicPort } = await add(local.port ?? 0);
  await api.forwards({ id }).patch({ enabled: false });
  const free = await findPort();
  const error = "The session a of one already uses this port";
  for (const port of [localPort, publicPort]) {
    expect((await reject(port, free, "session-2"))?.value).toEqual({ field: "localPort", error });
    expect((await reject(free, port, "session-2"))?.value).toEqual({ field: "publicPort", error });
  }
  expect((await reject(localPort, free))?.value).toMatchObject({
    error: "This session already uses this port",
  });
  await api.forwards({ id }).delete();
  await add(localPort, "session-2");
});

test("two that want the same port at the same time do not both get it", async () => {
  const publicPort = await findPort();
  const results = await Promise.all(
    [1, 2].map((id) => api.forwards.post({ session: `session-${id}`, localPort: 1000 + id, publicPort })),
  );
  expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
});

test("ports that make no sense are refused", async () => {
  const free = await findPort();
  for (const port of [0, -1, 1.5, 65536]) {
    expect((await reject(port, free))?.value).toMatchObject({ field: "localPort" });
    expect((await reject(free, port))?.value).toMatchObject({ field: "publicPort" });
  }
  expect((await reject(ownPort, free))?.value).toMatchObject({ error: "This server uses this port" });
  expect((await reject(free, ownPort))?.value).toMatchObject({ error: "This server uses this port" });
  for (const session of ["session-9", "layout", "session-1/file"])
    expect((await reject(free, free + 1, session))?.status).toBe(404);
});

test("a disabled port is closed, and opens again", async () => {
  const { id, publicPort } = await add(local.port ?? 0);
  expect(await isOpen(publicPort)).toBe(true);
  expect((await api.forwards({ id }).patch({ enabled: false })).data?.enabled).toBe(false);
  expect(await isOpen(publicPort)).toBe(false);
  expect((await api.forwards({ id }).patch({ enabled: true })).data?.enabled).toBe(true);
  expect(await isOpen(publicPort)).toBe(true);
  expect((await api.forwards({ id: 9 }).patch({ enabled: true })).status).toBe(404);
});

test("after a restart, the enabled ports open again, unless something else has them", async () => {
  const kept = await add(local.port ?? 0);
  const disabled = await add(1001);
  await api.forwards({ id: disabled.id }).patch({ enabled: false });
  const taken = await add(1002);
  await stop();
  expect(await isOpen(kept.publicPort)).toBe(false);
  const taker = Bun.serve({ port: taken.publicPort, fetch: () => new Response() });
  start();
  await until(() => isOpen(kept.publicPort));
  expect(await isOpen(disabled.publicPort)).toBe(false);

  let current: readonly Forward[] = [];
  const watcher = forwards.watch(1, (forwards) => {
    current = forwards;
  });
  await until(() => current[2]?.error === `Port ${taken.publicPort} is already in use`);
  watcher.stop();
  await taker.stop(true);
});

test("those who watch a session hear of its ports, and of what listens on them", async () => {
  const seen: (readonly Forward[])[] = [];
  const watcher = forwards.watch(1, (forwards) => seen.push(forwards));
  await until(() => seen.length === 1);
  expect(seen[0]).toEqual([]);
  const { id, localPort } = await add(local.port ?? 0);
  await add(1001, "session-2");
  expect(watcher.current()).toMatchObject([{ id, isLocalUp: true }]);
  await local.stop(true);
  await until(() => watcher.current()?.[0]?.isLocalUp === false);
  local = serveLocal(localPort);
  await until(() => watcher.current()?.[0]?.isLocalUp === true);
  await api.forwards({ id }).delete();
  expect(watcher.current()).toEqual([]);
  expect(seen).toHaveLength(5);
  watcher.stop();
});

test("the ports of a session or workspace that is gone are closed", async () => {
  const [first, second] = [await add(1001), await add(1002, "session-2")];
  const sessions = api.workspaces({ name: "one" }).sessions;
  await sessions({ id: 1 }).delete(null, { query: { window: "me" } });
  expect(await isOpen(first.publicPort)).toBe(false);
  expect(await isOpen(second.publicPort)).toBe(true);
  await api.workspaces({ name: "one" }).delete();
  expect(await isOpen(second.publicPort)).toBe(false);
});

test("with a certificate, the public port is over TLS, also with a renewed one", async () => {
  await restartWithCertificate("first");
  const { publicPort } = await add(local.port ?? 0);
  const response = await visit(`https://localhost:${publicPort}/headers`, { tls });
  expect(await response.json()).toMatchObject({ "x-forwarded-proto": "https" });

  const socket = openSocket(`wss://localhost:${publicPort}/socket`, { protocols: ["test"], tls });
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const getName = () =>
    new Promise((resolve, reject) => {
      const socket = connectTls({ port: publicPort, host: "localhost", ...tls }, () => {
        resolve(socket.getPeerCertificate().subject.CN);
        socket.end();
      });
      socket.on("error", reject);
    });
  expect(await getName()).toBe("first");
  installCertificate("second");
  await until(async () => (await getName()) === "second");
  expect(socket.readyState).toBe(WebSocket.OPEN);
});

test("a visitor that leaves halfway does not stop the server", async () => {
  const { publicPort } = await add(local.port ?? 0);
  for (const path of ["/stream", "/socket"]) {
    const controller = new AbortController();
    const headers = path === "/socket" ? { connection: "upgrade", upgrade: "websocket" } : undefined;
    const request = visit(`http://localhost:${publicPort}${path}`, { headers, signal: controller.signal });
    await Bun.sleep(INTERVAL);
    controller.abort();
    await request.catch(() => {});
  }
  expect(await isOpen(publicPort)).toBe(true);
});

test("without a login, nothing gets to the local port", async () => {
  let count = 0;
  const counter = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => {
      count++;
      return new Response();
    },
  });
  const { publicPort } = await add(counter.port ?? 0);
  const url = `localhost:${publicPort}`;
  const attempts = [undefined, "a=1", `${LOGIN_COOKIE}=`, `${LOGIN_COOKIE}=wrong`, `x${cookie}`];
  for (const attempt of attempts) {
    const headers: Record<string, string> = attempt === undefined ? {} : { cookie: attempt };
    for (const method of ["GET", "POST", "OPTIONS"])
      expect((await fetch(`http://${url}`, { method, headers })).status).toBe(401);
    const upgrade = { ...headers, connection: "upgrade", upgrade: "websocket" };
    expect((await fetch(`http://${url}`, { headers: upgrade })).status).toBe(401);
  }
  expect(count).toBe(0);
  expect((await visit(`http://${url}`)).status).toBe(200);
  // Another password ends the login.
  await openAuth(db).setPassword("other");
  expect((await visit(`http://${url}`)).status).toBe(401);
  expect(count).toBe(1);
  await counter.stop(true);
});

test("a login that is due to be renewed gets its cookie again", async () => {
  const { publicPort } = await add(local.port ?? 0);
  const url = `http://localhost:${publicPort}/cookies`;
  db.run("UPDATE logins SET renewed_at = renewed_at - 5 * 24 * 60 * 60 * 1000");
  const [, , renewed] = (await visit(url)).headers.getSetCookie();
  expect(renewed).toStartWith(`${cookie};`);
  expect((await visit(url)).headers.getSetCookie()).toEqual(["a=1", "b=2"]);
});
