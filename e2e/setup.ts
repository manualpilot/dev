import { execFileSync } from "node:child_process";

/** The tests run against the executable that ships, rebuilt on every run so it is never stale. */
export default function setup() {
  execFileSync("bun", ["run", "build"], { stdio: "inherit" });
}
