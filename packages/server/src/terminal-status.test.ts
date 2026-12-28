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

/** What a program prints to report how it goes. */
const report = (pairs: string) => `\x1b]7501;${pairs}\x07`;

test("a command that runs can report how it goes", () => {
  const cases: [string[], TerminalStatus][] = [
    [["state=idle:app=claude-code"], "idle"],
    [["state=working:progress=40"], "running"],
    [["state=blocked:kind=permission:msg=T2s/Cg=="], "blocked"],
    [["state=done"], "succeeded"],
    [["state=error"], "failed"],
    [["state=blocked", "app=a : state = idle "], "idle"],
    [["state=blocked", "state=clear"], "running"],
    // These are not right.
    [
      ["state=idle", "app=a", "state=other", "blocked", "", "state=blocked:id=", "state=blocked:id=a//b"],
      "idle",
    ],
    [["state=idle", `state=blocked:id=${"a".repeat(33)}`, `state=blocked:msg=${"a".repeat(4096)}`], "idle"],
    [["state=idle", "state=blocked:nonsense:Zoë=1"], "blocked"],
  ];
  for (const [reports, status] of cases) {
    expect(track(end(0), START, ...reports.map(report)).status).toBe(status);
  }
  expect(track(end(0), START, "\x1b]7501;state=blocked\x1b\\").status).toBe("blocked");
});

test("the exit code counts for more than what the command has reported", () => {
  const blocked = report("state=blocked");
  expect(track(end(0), START, report("state=error"), end(0)).status).toBe("succeeded");
  expect(track(end(0), START, report("state=done"), end(1)).status).toBe("failed");
  expect(track(end(0), START, blocked, end(0), START).status).toBe("running");
  expect(track(end(0), START, blocked, "\x1bc").status).toBe("running");
  // This can be from the profile, or from a program in the background.
  expect(track(blocked, end(0), blocked).status).toBe("idle");
  expect(track(end(0), blocked, START).status).toBe("running");
});

test("a program can also report how its tasks go", () => {
  const cases: [string[], TerminalStatus][] = [
    [["state=working", "state=blocked:id=a/b"], "blocked"],
    [["state=working", "state=working:id=a"], "running"],
    [["state=working:id=a", "state=done:id=b"], "running"],
    [["state=idle", "state=working:id=a"], "running"],
    [["state=idle", "state=error:id=a"], "idle"],
    // The result is there already, and the task can be a server that never ends.
    [["state=done", "state=working:id=a"], "succeeded"],
    [["state=error", "state=working:id=a"], "failed"],
    [["state=done", "state=error:id=a"], "succeeded"],
    [["state=done:id=a", "state=error:id=b"], "failed"],
    [["state=blocked:id=a", "state=working:id=a"], "running"],
    [["state=idle", "state=blocked:id=a", "state=blocked:id=a/b", "state=clear:id=a"], "idle"],
    [["state=idle", "state=blocked:id=ab", "state=clear:id=a"], "blocked"],
    [["state=idle", "state=blocked:id=a", "state=clear"], "running"],
  ];
  for (const [reports, status] of cases) {
    expect(track(end(0), START, ...reports.map(report)).status).toBe(status);
  }
  // It only keeps the latest ones.
  const tasks = Array.from({ length: 256 }, (_, index) => report(`state=idle:id=${index}`));
  expect(track(end(0), START, report("state=blocked:id=a"), ...tasks).status).toBe("idle");
});

test("a report can come in parts", () => {
  const output = `é${end(0)}${START}é${report("state=blocked:msg=T2s=")}`;
  expect(track(...output).status).toBe("blocked");
});

test("a program that asks whether it can report gets an answer, once", () => {
  const tracker = track(end(0), START);
  expect(tracker.read(Buffer.from("\x1b]7501;"))).toBe("");
  expect(tracker.read(Buffer.from("?\x07\x1b[c"))).toBe("\x1b]7501;?\x1b\\");
  expect(tracker.read(Buffer.from(report("state=idle")))).toBe("");
});

test("without the marks, a program can report too, until it ends", () => {
  const tracker = track("$ ");
  tracker.check({ isBusy: true, isAtPrompt: false });
  tracker.read(Buffer.from(report("state=blocked")));
  tracker.check({ isBusy: true, isAtPrompt: true });
  expect(tracker.status).toBe("blocked");
  tracker.check({ isBusy: false, isAtPrompt: true });
  expect(tracker.status).toBe("idle");
  tracker.check({ isBusy: true, isAtPrompt: false });
  expect(tracker.status).toBe("running");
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
