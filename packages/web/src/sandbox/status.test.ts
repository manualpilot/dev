import { expect, test } from "bun:test";
import type { SandboxStatus } from "@manualpilot/mp-dev-server/sandboxes";
import { describeTarget, needsUser } from "./status.ts";

const QUIET: SandboxStatus = {
  requests: [],
  rules: [],
  asks: { version: "a", items: [] },
  hasApproved: false,
  variables: [],
  missing: ["TOKEN"],
  isOutdated: false,
  needsSetup: false,
  paths: ["~/.local/bin"],
  hasDefaultPaths: true,
};
const TARGET = { protocol: "tcp", host: "example.com", port: 443 } as const;

test("the user only has to look if there is something to decide or to fix", () => {
  expect(needsUser(QUIET)).toBe(false);
  expect(needsUser({ ...QUIET, rules: [{ ...TARGET, isAllowed: false }] })).toBe(false);
  expect(needsUser({ ...QUIET, requests: [TARGET] })).toBe(true);
  expect(needsUser({ ...QUIET, asks: { error: "wrong" } })).toBe(true);
  expect(needsUser({ ...QUIET, asks: { version: "a", items: [{ kind: "read", value: "~/a" }] } })).toBe(true);
  expect(needsUser({ ...QUIET, isOutdated: true })).toBe(true);
  expect(needsUser({ ...QUIET, error: "The sandbox could not start" })).toBe(true);
});

test("a target shows with its port, and with its protocol if that is not the usual one", () => {
  expect(describeTarget(TARGET)).toBe("example.com:443");
  expect(describeTarget({ protocol: "udp", host: "2001:db8::1", port: 53 })).toBe("[2001:db8::1]:53 (UDP)");
});
