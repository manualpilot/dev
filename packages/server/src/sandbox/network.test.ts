import { afterEach, expect, mock, test } from "bun:test";
import dns from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { findAddresses } from "./network.ts";
import { isSameTarget, type Target } from "./targets.ts";

const original = { ...dns };
afterEach(() => void mock.module("node:dns/promises", () => original));

/** Finds the addresses of a name that has these, and what the user would be asked about. */
async function find(addresses: string[], allowed: Target[] = []) {
  mock.module("node:dns/promises", () => ({
    ...original,
    lookup: async () => addresses.map((address) => ({ address })),
  }));
  const asked: Target[] = [];
  const found = await findAddresses(
    { protocol: "tcp", host: "example.com", port: 80 },
    (target) => allowed.some((other) => isSameTarget(other, target)),
    (target) => asked.push(target),
  ).catch(() => []);
  return { found, asked: asked.map(({ host }) => host) };
}

test("a name leads to its public addresses", async () => {
  expect(await find(["93.184.215.14", "2606:4700::1"])).toEqual({
    found: ["93.184.215.14", "2606:4700::1"],
    asked: [],
  });
});

test("a name does not lead to this computer or its network, unless the user allowed that address", async () => {
  const own = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []);
  const addresses = [
    "10.1.2.3",
    "192.168.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "fd00::1",
    "fe80::1",
  ];
  for (const address of [...addresses, ...own.map(({ address }) => address)]) {
    if (address === "127.0.0.1" || address === "::1") continue;
    expect(await find([address])).toEqual({ found: [], asked: [address] });
  }
  for (const address of ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"])
    expect(await find([address])).toEqual({ found: [], asked: ["localhost"] });
  expect(await find(["10.1.2.3"], [{ protocol: "tcp", host: "10.1.2.3", port: 80 }])).toEqual({
    found: ["10.1.2.3"],
    asked: [],
  });
  expect(await find(["10.1.2.3"], [{ protocol: "tcp", host: "10.1.2.3", port: 443 }])).toMatchObject({
    found: [],
  });
  expect(await find(["93.184.215.14", "::1"])).toEqual({ found: ["93.184.215.14"], asked: ["localhost"] });
});
