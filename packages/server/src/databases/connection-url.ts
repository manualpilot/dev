/** What the URL of a database on a server says, without what each kind of server has in its own way. */
export interface ConnectionUrl {
  /** In lowercase. */
  scheme: string;
  /** Empty if it has none. */
  host: string;
  port?: number;
  /** Empty if it has none. */
  user: string;
  password?: string;
  /** Empty if it has none. */
  database: string;
  parameters: URLSearchParams;
}

/** A password can have any character in it, also those that should be written in another way. */
const CONNECTION_URL =
  /^(?<scheme>[a-z+]+):\/\/(?:(?<user>[^:@/?]*)(?::(?<password>.*?))?@)?(?<host>\[[^\]@]*\]|[^:@/?,]*)(?::(?<port>\d{1,5}))?(?:\/(?<database>[^@/?]*))?(?:\?(?<parameters>.*))?$/is;

/** Reads the URL of a database. Returns undefined if it is not one, or if it does not start with one of these schemes. */
export function readConnectionUrl(url: string, schemes: readonly string[]): ConnectionUrl | undefined {
  const {
    scheme: written,
    user,
    password,
    host,
    port,
    database,
    parameters,
  } = CONNECTION_URL.exec(url)?.groups ?? {};
  const scheme = written?.toLowerCase();
  if (scheme === undefined || !schemes.includes(scheme)) return;
  return {
    scheme,
    host: decode(host).replace(/^\[(.*)\]$/, "$1"),
    ...(port !== undefined && { port: Number(port) }),
    user: decode(user),
    ...(password && { password: decode(password) }),
    database: decode(database),
    parameters: new URLSearchParams(parameters),
  };
}

function decode(text = "") {
  try {
    return decodeURIComponent(text);
  } catch {
    // It was not written for a URL.
    return text;
  }
}
