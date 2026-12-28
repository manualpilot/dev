import { expect, test } from "bun:test";
import { constants } from "node:os";
import { StatusTracker, type TerminalStatus } from "./terminal-status.ts";

const START = "\x1b]7717;start\x07";
const end = (exitCode: number) => `\x1b]7717;end;${exitCode}\x07`;

/** A tracker that has read this, one chunk after the other. */
function track(...chunks: string[]) {
  const tracker = new StatusTracker();
  for (const chunk of chunks) tracker.read(Buffer.from(chunk));
  return tracker;
}

test("the status is that of the last command", () => {
  const cases: [string[], TerminalStatus][] = [
    [[], "idle"],
    [["profile\r\n", `${end(1)}$ `], "idle"],
    [[end(0), START], "running"],
    [[end(0), START, "output", end(0)], "succeeded"],
    [[end(0), START, end(0), START, end(127)], "failed"],
    [[end(0), START, end(1), START], "running"],
    [[`${end(0)}$ ls\r\n${START}a b\r\n${end(2)}$ `], "failed"],
  ];
  for (const [chunks, status] of cases) expect(track(...chunks).status).toBe(status);
});

test("a prompt without a command before it changes nothing", () => {
  expect(track(end(0), end(130)).status).toBe("idle");
  expect(track(end(0), START, end(0), end(130)).status).toBe("succeeded");
});

test("a command that is suspended has not failed", () => {
  expect(track(end(0), START, end(128 + constants.signals.SIGTSTP)).status).toBe("idle");
});

test("a mark can come in parts", () => {
  const output = `é${end(0)}$ false\r\n${START}é${end(1)}`;
  expect(track(...output).status).toBe("failed");
  for (let index = 0; index < output.length; index++) {
    expect(track(output.slice(0, index), output.slice(index)).status).toBe("failed");
  }
});

test("without the marks, it only shows whether a program runs", () => {
  const tracker = track("$ ");
  tracker.check({ isBusy: true, isAtPrompt: false });
  expect(tracker.status).toBe("running");
  tracker.check({ isBusy: false, isAtPrompt: true });
  expect(tracker.status).toBe("idle");
  // The user can type while the profile still runs.
  tracker.check({ isBusy: true, isAtPrompt: false });
  tracker.read(Buffer.from(end(0)));
  expect(tracker.status).toBe("idle");
});

test("the marks count for more than what the shell waits for, until there are none anymore", () => {
  const tracker = track(end(0), START);
  // This is a command of the shell itself.
  for (const _ of [1, 2, 3]) tracker.check({ isBusy: false, isAtPrompt: false });
  expect(tracker.status).toBe("running");
  for (const isBusy of [false, true, false]) tracker.check({ isBusy, isAtPrompt: true });
  expect(tracker.status).toBe("running");
  tracker.check({ isBusy: false, isAtPrompt: true });
  expect(tracker.status).toBe("idle");
  tracker.check({ isBusy: true, isAtPrompt: false });
  expect(tracker.status).toBe("running");
});
