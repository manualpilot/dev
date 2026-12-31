import { delimiter } from "node:path";
import { isScriptPath } from "./sandbox/paths.ts";

/** What is about the server, or about the terminal that it was started from, and not about the user. */
const NOT_INHERITED =
  /^(NODE_ENV|PORT|DATABASE_PATH|TRUST_PROXY|NODE|npm_.*|BUN_INTERNAL_.*|COLUMNS|LINES|SHLVL|TERM_PROGRAM.*|TMUX.*)$/;

/** What systemd tells the server when it runs as a service. */
const FROM_SYSTEMD =
  /^(NOTIFY_SOCKET|INVOCATION_ID|JOURNAL_STREAM|SYSTEMD_EXEC_PID|MANAGERPID.*|MEMORY_PRESSURE_.*)$/;

/** All that a sandbox gets to know about the environment of the server. Others can have secrets, or lead out of it. */
const SANDBOXED = /^(PATH|LANG|LANGUAGE|LC_\w+|TZ|USER|LOGNAME|EDITOR|VISUAL|PAGER)$/;

/** What systemd-run and systemctl need to find the systemd of the user. */
const FOR_SYSTEMD = /^(XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/;

/** The environment of the server, as it would be in a terminal of the user. */
export function getUserEnvironment() {
  return selectEnvironment((name) => !NOT_INHERITED.test(name) && !FROM_SYSTEMD.test(name));
}

export function getSandboxEnvironment() {
  return selectEnvironment((name) => SANDBOXED.test(name));
}

export function getSystemdEnvironment() {
  return selectEnvironment((name) => FOR_SYSTEMD.test(name));
}

function selectEnvironment(isSelected: (name: string) => boolean): Record<string, string> {
  const selected = Object.entries(process.env).flatMap(([name, value]) =>
    value !== undefined && isSelected(name) ? [[name, value]] : [],
  );
  const environment: Record<string, string> = Object.fromEntries(selected);
  if (environment.PATH !== undefined) {
    const entries = environment.PATH.split(delimiter);
    environment.PATH = entries.filter((entry) => !isScriptPath(entry)).join(delimiter);
  }
  return environment;
}
