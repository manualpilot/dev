/** Somewhere that a program can connect to. */
export type Target = {
  protocol: "tcp" | "udp";
  /** A name in lower case, or an address. This computer, outside of the sandbox, is LOCALHOST. */
  host: string;
  port: number;
};

/** What the user has decided about a target. */
export type NetworkRule = Target & { isAllowed: boolean };

export const LOCALHOST = "localhost";

export function toTargetKey({ protocol, host, port }: Target) {
  return `${protocol} ${host} ${port}`;
}

export function isSameTarget(one: Target, other: Target) {
  return one.protocol === other.protocol && one.host === other.host && one.port === other.port;
}

/** Whether a target is one that a rule is for. That can have a host like "*.example.com", which leaves out "example.com". */
export function matchesTarget(rule: Target, target: Target) {
  if (rule.protocol !== target.protocol || rule.port !== target.port) return false;
  return matchesHost(rule.host, target.host);
}

export function matchesHost(pattern: string, host: string) {
  return pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern;
}

/** Whether this can be the name of a host. An address with only digits and dots is one too. */
export function isHostName(name: string) {
  return (
    name.length <= 253 &&
    /^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?)*$/.test(name)
  );
}
