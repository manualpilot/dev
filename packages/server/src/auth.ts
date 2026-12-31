import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { Elysia, t } from "elysia";
import { isSameOrigin } from "./documents.ts";
import { createQueue } from "./queue.ts";

const DAY = 24 * 60 * 60 * 1000;
const LOGIN_LIFETIME = 14 * DAY;
/** A login that is older than this starts over when it is used. */
const RENEW_AFTER = 4 * DAY;
const MAX_FAILURES = 3;
export const MAX_PASSWORD_LENGTH = 1024;
/** In bytes. In JSON, a character of the password can take up to six. */
const MAX_LOGIN_SIZE = 6 * MAX_PASSWORD_LENGTH + 1024;

/** The prefix makes browsers refuse one that is not secure, or that is from another host. */
const INSTALLED_LOGIN_COOKIE = "__Host-mp-dev-login";
/**
 * Browsers have the same cookies for all ports of a host. In development, one with the same name would replace that of an
 * installed server.
 */
export const LOGIN_COOKIE =
  process.env.NODE_ENV === "production" ? INSTALLED_LOGIN_COOKIE : `${INSTALLED_LOGIN_COOKIE}-dev`;
/** What only a server like this one may see. In development, this has the login of an installed server too. */
export const LOGIN_COOKIES: ReadonlySet<string> = new Set([INSTALLED_LOGIN_COOKIE, LOGIN_COOKIE]);
const LOGIN_PATH = "/api/login";

export type Auth = ReturnType<typeof openAuth>;

/** Keeps the password, who is logged in with it, and who is banned, all in the database. */
export function openAuth(db: Database) {
  const findPassword = db.query<{ hash: string }, []>("SELECT hash FROM password");
  const savePassword = db.query<null, [{ hash: string }]>(
    "INSERT INTO password (id, hash) VALUES (1, $hash) ON CONFLICT (id) DO UPDATE SET hash = excluded.hash",
  );
  const findLogin = db.query<{ renewed_at: number }, [{ hash: string }]>(
    "SELECT renewed_at FROM logins WHERE token_hash = $hash",
  );
  // Only if the password is still the one that was checked.
  const addLogin = db.query<null, [{ hash: string; now: number; password: string }]>(
    `INSERT INTO logins (token_hash, renewed_at)
     SELECT $hash, $now FROM password WHERE password.hash = $password`,
  );
  const renewLogin = db.query<null, [{ hash: string; now: number }]>(
    "UPDATE logins SET renewed_at = $now WHERE token_hash = $hash",
  );
  const removeOldLogins = db.query<null, [{ before: number }]>(
    "DELETE FROM logins WHERE renewed_at <= $before",
  );
  const findFailures = db.query<{ count: number }, [{ range: string }]>(
    "SELECT count FROM failed_logins WHERE ip_range = $range",
  );
  const addFailure = db.query<null, [{ range: string }]>(
    `INSERT INTO failed_logins (ip_range, count) VALUES ($range, 1)
     ON CONFLICT (ip_range) DO UPDATE SET count = count + 1`,
  );
  const removeFailures = db.query<null, [{ range: string }]>(
    "DELETE FROM failed_logins WHERE ip_range = $range",
  );

  // One at a time, as otherwise many could be tried at once before the first one counts. Each also takes much memory.
  const inTurn = createQueue();
  let placeholder: Promise<string> | undefined;

  /** Returns the hash of the password if it is the right one. This takes as long when there is none in the database. */
  const verify = async (password: string) => {
    placeholder ??= Bun.password.hash(randomBytes(32));
    const other = await placeholder;
    const hash = findPassword.get()?.hash;
    try {
      if (hash?.startsWith("$argon2")) return (await Bun.password.verify(password, hash)) ? hash : undefined;
    } catch {
      // It was not a valid hash.
    }
    await Bun.password.verify(password, other);
  };

  const isBanned = (address: string) =>
    (findFailures.get({ range: getRange(address) })?.count ?? 0) >= MAX_FAILURES;

  return {
    isBanned,
    setPassword: async (password: string) =>
      void savePassword.run({ hash: await Bun.password.hash(password) }),
    /** Returns the cookie for a new login, or undefined if the password is wrong or the address is banned. */
    login: (address: string, password: string) =>
      inTurn(async () => {
        if (isBanned(address)) return;
        const range = getRange(address);
        const passwordHash = await verify(password);
        if (passwordHash === undefined) return void addFailure.run({ range });
        removeFailures.run({ range });
        const now = Date.now();
        removeOldLogins.run({ before: now - LOGIN_LIFETIME });
        const token = randomBytes(32).toString("base64url");
        addLogin.run({ hash: hashToken(token), now, password: passwordHash });
        return createCookie(token);
      }),
    /** Finds the login that a request comes with. If that was due to be renewed, this has the cookie to answer with. */
    authenticate: ({ headers }: Pick<Request, "headers">): { cookie?: string } | undefined => {
      const token = new Bun.CookieMap(headers.get("cookie") ?? "").get(LOGIN_COOKIE);
      if (!token) return;
      const hash = hashToken(token);
      const now = Date.now();
      const age = now - (findLogin.get({ hash })?.renewed_at ?? 0);
      if (age >= LOGIN_LIFETIME) return;
      // Browsers may not take a cookie from the answer to a WebSocket.
      if (age <= RENEW_AFTER || headers.has("upgrade")) return {};
      renewLogin.run({ hash, now });
      return { cookie: createCookie(token) };
    },
  };
}

/** The API to log in, under /login. Everything else in the API needs that first. */
export function createAuthApi(auth: Auth) {
  return new Elysia()
    .onRequest(({ request, set, status }) => {
      // Browsers send the cookie from other ports and subdomains too, and any site could get the user banned.
      if (!isSameOrigin(request)) return status(403, { error: "Not allowed from another site" });
      if (new URL(request.url).pathname === LOGIN_PATH) return;
      const login = auth.authenticate(request);
      if (!login) return status(401, { error: "Not logged in" });
      if (login.cookie) set.headers["set-cookie"] = login.cookie;
    })
    .post(
      LOGIN_PATH,
      async ({ request, server, body, set, status }) => {
        const address = getAddress(request, server);
        const cookie = await auth.login(address, body.password);
        if (cookie) {
          set.headers["set-cookie"] = cookie;
          return { status: "ok" as const };
        }
        return auth.isBanned(address)
          ? status(403, { error: "Banned" })
          : status(401, { error: "Wrong password" });
      },
      {
        parse: ({ request }) => readLogin(request),
        body: t.Object({ password: t.String({ maxLength: MAX_PASSWORD_LENGTH }) }),
      },
    );
}

/** Reads the JSON of who is not logged in yet, who could send so much that the memory is full. */
async function readLogin({ body }: Request) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > MAX_LOGIN_SIZE) throw new Error("This is too large for a login");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

/**
 * Finds the address that a request comes from. Behind a proxy, that is the last one in the header, which the proxy has
 * added. Without one, anyone could put any address there, so it only counts with TRUST_PROXY=true.
 */
export function getAddress(
  request: Request,
  server: { requestIP(request: Request): { address: string } | null } | null,
) {
  const forwarded = process.env.TRUST_PROXY === "true" ? request.headers.get("x-forwarded-for") : null;
  return forwarded?.split(",").at(-1)?.trim() || (server?.requestIP(request)?.address ?? "unknown");
}

/** The range that is banned along with an address: /24 for IPv4, and /64 for IPv6. */
export function getRange(address: string) {
  // A server that listens on IPv6 gets IPv4 addresses in this form too.
  const [, network] = /^(?:::ffff:)?(\d+\.\d+\.\d+)\.\d+$/i.exec(address) ?? [];
  if (network !== undefined) return `${network}.0/24`;
  const full = normalizeIpv6(address.replace(/%.*$/, ""));
  if (full === undefined) return address;
  const [start = "", end] = full.split("::");
  const [first, last] = [start, end ?? ""].map((part) => part.split(":").filter(Boolean)) as [
    string[],
    string[],
  ];
  const zeros = Array<string>(8 - first.length - last.length).fill("0");
  const groups = [...first, ...zeros, ...last].slice(0, 4);
  return `${normalizeIpv6(`${groups.join(":")}::`)}/64`;
}

/** There are many ways to write the same address, of which a URL only has one. */
function normalizeIpv6(address: string) {
  return URL.parse(`http://[${address}]`)?.hostname.slice(1, -1);
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function createCookie(token: string) {
  return new Bun.Cookie(LOGIN_COOKIE, token, {
    path: "/",
    maxAge: LOGIN_LIFETIME / 1000,
    secure: true,
    httpOnly: true,
    sameSite: "lax",
  }).serialize();
}
