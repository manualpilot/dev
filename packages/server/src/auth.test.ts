import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app.ts";
import { getAddress, getRange, LOGIN_COOKIE, openAuth } from "./auth.ts";
import { openDatabase } from "./database.ts";
import { getExpectedOrigin } from "./documents.ts";

const DAY = 24 * 60 * 60 * 1000;
const APP = '<div id="root">';

let db: Database;
let app: ReturnType<typeof createApp>;
let origin: string;

beforeEach(async () => {
  db = openDatabase(":memory:");
  await openAuth(db).setPassword("secret");
  app = createApp(db);
  app.listen(0);
  origin = `http://localhost:${app.server?.port}`;
});

afterEach(async () => {
  setSystemTime();
  delete process.env.TRUST_PROXY;
  delete process.env.ORIGIN;
  await app.stop(true);
});

function logIn(password: string, headers: Record<string, string> = {}) {
  return fetch(`${origin}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ password }),
  });
}

async function getCookie() {
  const response = await logIn("secret");
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}

function get(path: string, cookie = "") {
  return fetch(origin + path, { headers: { cookie } });
}

/** Whether the server lets a WebSocket connect. */
function canConnect(path: string, cookie = "", headers: Record<string, string> = {}) {
  const url = origin.replace("http", "ws") + path;
  const socket = new WebSocket(url, { headers: { cookie, ...headers } } as never);
  return new Promise<boolean>((resolve) => {
    socket.onopen = () => {
      resolve(true);
      socket.close();
    };
    socket.onerror = () => resolve(false);
  });
}

test("nothing of the API can be used without a login", async () => {
  const routes = app.routes.filter(({ path }) => path !== "/api/login");
  expect(routes.length).toBeGreaterThan(20);
  for (const { method, path } of routes) {
    if (method === "WS") continue;
    const response = await fetch(origin + path, { method: method === "ALL" ? "GET" : method });
    expect([method, path, response.status]).toEqual([method, path, 401]);
  }
  for (const path of ["/api/login/", "/api//login", "/api/login/../health", "/API/health"]) {
    expect((await get(path)).status).toBe(401);
  }
});

test("a WebSocket needs a login", async () => {
  const cookie = await getCookie();
  for (const path of ["/api/documents", "/api/terminals?name=session-1/terminal-1"]) {
    expect(await canConnect(path)).toBe(false);
    expect(await canConnect(path, `${LOGIN_COOKIE}=nope`)).toBe(false);
    expect(await canConnect(path, cookie)).toBe(true);
  }
});

test.each(["/", "/some-workspace"])("%s has the page to log in until there is a login", async (path) => {
  const before = await get(path);
  expect(before.status).toBe(200);
  expect(before.headers.get("cache-control")).toBe("no-store");
  const html = await before.text();
  expect(html).toContain('type="password"');
  expect(html).not.toContain(APP);
  expect(await (await get(path, await getCookie())).text()).toContain(APP);
});

test("outside of production, the cookie is not that of an installed server", async () => {
  const [name, token] = (await getCookie()).split("=");
  expect(name).toBe("__Host-develop-login-dev");
  expect((await get("/api/health", `${name}=${token}`)).status).toBe(200);
  expect((await get("/api/health", `__Host-develop-login=${token}`)).status).toBe(401);
});

test("the cookie is only for the server, and lasts 14 days", async () => {
  const parts = (await logIn("secret")).headers.get("set-cookie")?.split("; ").slice(1);
  expect(parts?.sort()).toEqual(["HttpOnly", "Max-Age=1209600", "Path=/", "SameSite=Lax", "Secure"]);
});

test("the database has neither the password nor the token", async () => {
  const token = (await getCookie()).split("=")[1] ?? "";
  expect(token.length).toBeGreaterThan(40);
  const stored = JSON.stringify([
    db.query("SELECT * FROM password").all(),
    db.query("SELECT * FROM logins").all(),
  ]);
  expect(stored).toContain("$argon2id$");
  expect(stored).not.toContain("secret");
  expect(stored).not.toContain(token);
});

test("a login is renewed once it is more than 4 days old, and ends 14 days after that", async () => {
  const start = Date.now();
  const cookie = await getCookie();
  const useAt = async (time: number, path = "/api/health") => {
    setSystemTime(time);
    const { status, headers } = await get(path, cookie);
    return [status, headers.get("set-cookie")?.split(";")[0]];
  };
  expect(await useAt(start + 3.9 * DAY)).toEqual([200, undefined]);
  expect(await useAt(start + 4.1 * DAY)).toEqual([200, cookie]);
  expect(await useAt(start + 4.2 * DAY)).toEqual([200, undefined]);
  // A page does it too.
  expect(await useAt(start + 17 * DAY, "/")).toEqual([200, cookie]);
  expect(await useAt(start + 30.9 * DAY, "/api/nope")).toEqual([404, cookie]);
  expect(await useAt(start + 45 * DAY)).toEqual([401, undefined]);
});

test("a WebSocket does not renew a login, as the browser would not get the cookie", async () => {
  const cookie = await getCookie();
  setSystemTime(Date.now() + 5 * DAY);
  expect(await canConnect("/api/documents", cookie)).toBe(true);
  expect((await get("/api/health", cookie)).headers.get("set-cookie")).toStartWith(cookie);
});

test("three wrong passwords in a row ban the address, but not who is logged in", async () => {
  const cookie = await getCookie();
  expect((await logIn("a")).status).toBe(401);
  expect((await logIn("b")).status).toBe(401);
  // This one starts the count again.
  expect((await logIn("secret")).status).toBe(200);
  expect((await logIn("a")).status).toBe(401);
  expect((await logIn("b")).status).toBe(401);
  expect((await logIn("c")).status).toBe(403);

  expect((await logIn("secret")).status).toBe(403);
  expect((await get("/")).status).toBe(403);
  expect(await (await get("/", cookie)).text()).toContain(APP);
  expect((await get("/api/health", cookie)).status).toBe(200);

  db.run("DELETE FROM failed_logins");
  expect((await logIn("secret")).status).toBe(200);
});

test("no more than three are tried when many come at once", async () => {
  // They can get there in any order, so the right one is not among them.
  const statuses = await Promise.all(
    [..."abcdefghi"].map(async (password) => (await logIn(password)).status),
  );
  expect(statuses).not.toContain(200);
  expect((await logIn("secret")).status).toBe(403);
  expect(db.query("SELECT count FROM failed_logins").values()).toEqual([[3]]);
});

test("a ban is for the whole range, and only for that", async () => {
  const auth = openAuth(db);
  for (const address of ["192.0.2.1", "192.0.2.77", "::ffff:192.0.2.255"]) await auth.login(address, "wrong");
  for (const address of ["2001:db8::1", "2001:db8::2", "2001:db8:0:0:9::3"])
    await auth.login(address, "wrong");
  expect(await auth.login("192.0.2.4", "secret")).toBeUndefined();
  expect(await auth.login("2001:db8::4", "secret")).toBeUndefined();
  expect(await auth.login("192.0.3.4", "secret")).toBeString();
  expect(await auth.login("2001:db8:0:1::4", "secret")).toBeString();
});

test.each([
  ["192.0.2.7", "192.0.2.0/24"],
  ["::ffff:192.0.2.7", "192.0.2.0/24"],
  ["::1", "::/64"],
  ["2001:db8::1", "2001:db8::/64"],
  ["2001:0DB8:0001:0002:0003:0004:0005:0006", "2001:db8:1:2::/64"],
  ["2001:db8:1:2::", "2001:db8:1:2::/64"],
  ["fe80::1%eth0", "fe80::/64"],
])("%s is in the range %s", (address, range) => {
  expect(getRange(address)).toBe(range);
});

test("a proxy only counts if it is trusted, and only for what it has added", () => {
  const request = new Request("http://localhost", { headers: { "X-Forwarded-For": "1.1.1.1, 2.2.2.2" } });
  const server = { requestIP: () => ({ address: "127.0.0.1" }) };
  expect(getAddress(request, server)).toBe("127.0.0.1");
  process.env.TRUST_PROXY = "true";
  expect(getAddress(request, server)).toBe("2.2.2.2");
  expect(getAddress(new Request("http://localhost"), server)).toBe("127.0.0.1");
});

test.each([
  ["no password", "DELETE FROM password"],
  ["something that is not a hash", "UPDATE password SET hash = 'secret'"],
  ["a broken hash", "UPDATE password SET hash = '$argon2id$nope'"],
])("with %s in the database, it looks the same as with a wrong password", async (_, sql) => {
  const describe = async () => {
    const page = await get("/");
    const answers = [[page.status, await page.text()]];
    for (const password of ["secret", "", "c", "d"]) {
      const response = await logIn(password);
      answers.push([response.status, await response.text()]);
    }
    return answers;
  };
  await openAuth(db).setPassword("other");
  const expected = await describe();
  db.run("DELETE FROM failed_logins");
  db.run(sql);
  expect(await describe()).toEqual(expected);
});

test("it takes as long to find out that there is no password", async () => {
  const auth = openAuth(db);
  const measure = async (network: number) => {
    const times: number[] = [];
    for (let index = 0; index < 10; index++) {
      const start = performance.now();
      await auth.login(`10.${network}.${index}.1`, "wrong");
      times.push(performance.now() - start);
    }
    return times.sort((a, b) => a - b)[5] ?? 0;
  };
  const withPassword = await measure(1);
  db.run("DELETE FROM password");
  const without = await measure(2);
  // The least that it takes to make a hash is far more than all the rest.
  expect(without).toBeGreaterThan(withPassword / 3);
  expect(without).toBeLessThan(withPassword * 3);
});

test("another password logs out everyone, also when it is changed by hand", async () => {
  let cookie = await getCookie();
  await openAuth(db).setPassword("other");
  expect((await get("/api/health", cookie)).status).toBe(401);
  await openAuth(db).setPassword("secret");
  cookie = await getCookie();
  db.query("UPDATE password SET hash = ?").run(await Bun.password.hash("by hand"));
  expect((await get("/api/health", cookie)).status).toBe(401);
  expect((await logIn("by hand")).status).toBe(200);
});

test("another site cannot try passwords", async () => {
  for (let count = 0; count < 4; count++) {
    expect((await logIn("wrong", { Origin: "http://example.com" })).status).toBe(403);
  }
  expect((await logIn("secret", { Origin: origin })).status).toBe(200);
});

test("nothing of the API can be used from another site, even with a login", async () => {
  const cookie = await getCookie();
  const { port } = new URL(origin);
  const others = ["http://example.com", `http://sub.localhost:${port}`, "http://localhost:1", "null"];
  for (const { method, path } of app.routes) {
    if (method === "WS") continue;
    for (const other of others) {
      const response = await fetch(origin + path, {
        method: method === "ALL" ? "GET" : method,
        headers: { cookie, Origin: other },
      });
      expect([method, path, other, response.status]).toEqual([method, path, other, 403]);
      expect(await response.json()).toEqual({ error: "Not allowed from another site" });
    }
  }
  expect((await fetch(`${origin}/api/health`, { headers: { cookie, Origin: origin } })).status).toBe(200);
});

test("behind a proxy that does not pass on the host, only the origin that is set can use the API", async () => {
  const cookie = await getCookie();
  process.env.ORIGIN = "https://dev.example.com/";
  for (const [other, allowed] of [
    ["https://dev.example.com", true],
    ["http://dev.example.com", false],
    ["https://dev.example.com:8443", false],
    ["https://example.com", false],
    ["null", false],
    [origin, false],
  ] as const) {
    const response = await fetch(`${origin}/api/health`, { headers: { cookie, Origin: other } });
    expect([other, response.status]).toEqual([other, allowed ? 200 : 403]);
    expect(await canConnect("/api/documents?window=a", cookie, { Origin: other })).toBe(allowed);
  }
  expect((await get("/api/health", cookie)).status).toBe(200);
});

test.each(["dev.example.com", "localhost:3000", "ftp://example.com"])("%s is not an origin", (value) => {
  process.env.ORIGIN = value;
  expect(getExpectedOrigin).toThrow("ORIGIN has to be like");
});

test("the command sets the password, which has to be typed", async () => {
  const directory = mkdtempSync(join(tmpdir(), "develop-"));
  try {
    const path = join(directory, "test.sqlite");
    const command = [process.execPath, join(import.meta.dir, "index.ts"), "set-password"];
    const env = { ...process.env, DATABASE_PATH: path };
    /** Types an answer to each question. */
    const type = async (...answers: string[]) => {
      let output = "";
      const child = Bun.spawn(command, {
        env,
        terminal: {
          data: (terminal, data) => {
            const text = new TextDecoder().decode(data);
            output += text;
            if (text.includes("password: ")) terminal.write(`${answers.shift()}\r`);
          },
        },
      });
      return { exitCode: await child.exited, output };
    };

    const typed = await type("from the command", "from the command");
    expect(typed.exitCode).toBe(0);
    expect(typed.output).not.toContain("from the command");
    expect(typed.output).toStartWith(`Database: ${path}\r\nNew password: `);
    const auth = openAuth(openDatabase(path));
    expect(await auth.login("127.0.0.1", "from the command")).toBeString();

    expect((await type("one", "two")).exitCode).toBe(1);
    expect((await type("", "")).exitCode).toBe(1);
    const piped = Bun.spawnSync(command, { env, stdin: Buffer.from("piped\npiped\n") });
    expect(piped.exitCode).toBe(1);
    expect(piped.stderr.toString()).toContain("The password has to be typed in a terminal");
    expect(await auth.login("127.0.0.1", "from the command")).toBeString();
  } finally {
    rmSync(directory, { recursive: true });
  }
}, 20_000);
