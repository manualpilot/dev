import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { spawnService } from "./run.ts";

/** Finds the processes with an argument. */
function findProcesses(argument: string) {
  return readdirSync("/proc").filter((id) => {
    try {
      return /^\d+$/.test(id) && readFileSync(`/proc/${id}/cmdline`, "utf8").split("\0").includes(argument);
    } catch {
      return false;
    }
  });
}

async function until(check: () => boolean) {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) throw new Error("it did not happen in time");
    await Bun.sleep(5);
  }
}

test("a service reads and writes, and tells what is wrong apart from that", async () => {
  const service = spawnService(["sh", "-c", 'read line; echo "$line $NAME"; echo bad >&2'], "/", {
    ...process.env,
    NAME: "x",
  });
  service.stdin.write("hello\n");
  service.stdin.flush();
  expect(await new Response(service.stdout).text()).toBe("hello x\n");
  expect(await new Response(service.stderr).text()).toBe("bad\n");
  expect(await service.exited).toBe(0);
  await service.stop();
});

test("what a service has started ends with it, also in a group of its own", async () => {
  // With job control, each of these has a group of its own. Neither of them ends when it is asked to.
  const script = `set -m; trap '' TERM; sh -c "trap '' TERM; sleep 61.25; :" & sleep 61.25; :`;
  const service = spawnService(["bash", "-c", script], "/", process.env);
  await until(() => findProcesses("61.25").length === 2);
  await service.stop();
  expect(findProcesses("61.25")).toEqual([]);
});

test("what it leaves behind ends as well", async () => {
  const service = spawnService(["bash", "-c", "set -m; sleep 61.75 & exit 4"], "/", process.env);
  expect(await service.exited).toBe(4);
  await until(() => findProcesses("61.75").length === 0);
  await service.stop();
});
