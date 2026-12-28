import type { TerminalStatus } from "@manualpilot/mp-dev-server/terminal-status";
import "./StatusMark.css";

const LABELS: Record<TerminalStatus, string> = {
  idle: "Idle",
  running: "In progress",
  blocked: "Waiting for you",
  succeeded: "Succeeded",
  failed: "Failed",
};

/** The circle on the tab of a terminal. The class gives it its place and size. */
export function StatusMark({ status, className }: { status: TerminalStatus; className: string }) {
  return (
    <span
      className={`${className} status-mark`}
      data-status={status}
      role="img"
      aria-label={LABELS[status]}
    />
  );
}
