/** The command that reads so many of the rows of a key, by the type of that, and what comes after the key in it. */
export const READS: Readonly<Record<string, (limit: number) => readonly [string, ...string[]]>> = {
  string: () => ["GET"],
  // Unlike others, these do not read all that there is if that is a lot.
  hash: (limit) => ["HSCAN", "0", "COUNT", String(limit)],
  set: (limit) => ["SSCAN", "0", "COUNT", String(limit)],
  list: (limit) => ["LRANGE", "0", String(limit - 1)],
  zset: (limit) => ["ZRANGE", "0", String(limit - 1), "WITHSCORES"],
  stream: (limit) => ["XRANGE", "-", "+", "COUNT", String(limit)],
  json: () => ["JSON.GET"],
  timeseries: (limit) => ["TS.RANGE", "-", "+", "COUNT", String(limit)],
  vectorset: (limit) => ["VRANDMEMBER", String(limit)],
};
