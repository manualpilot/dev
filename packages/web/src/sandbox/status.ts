import type { SandboxStatus } from "@manualpilot/mp-dev-server/sandboxes";

/** The id of the view that shows the sandbox of the session. */
export const SANDBOX_VIEW = "sandbox";

/** Whether there is something that waits for the user. */
export function needsUser({ error, requests, asks, isOutdated }: SandboxStatus) {
  return error !== undefined || requests.length > 0 || "error" in asks || asks.items.length > 0 || isOutdated;
}

/** How a target shows. TCP goes without saying. */
export function describeTarget({ protocol, host, port }: SandboxStatus["requests"][number]) {
  const place = `${host.includes(":") ? `[${host}]` : host}:${port}`;
  return protocol === "tcp" ? place : `${place} (UDP)`;
}
