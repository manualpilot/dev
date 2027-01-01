import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type Service, type ServiceOptions, spawnService } from "../run.ts";
import { createTemporaryDirectory } from "../test-repository.ts";
import { findToolchain } from "./rust.ts";

setDefaultTimeout(20_000);

/** Makes directories with programs that act as if they were those of Rust. */
function createPrograms() {
  const root = createTemporaryDirectory();
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    chmodSync(join(root, path), 0o755);
  };
  const toolchain = "toolchains/stable-x/";
  for (const parent of ["single/", `rustup/${toolchain}`]) {
    write(`${parent}bin/cargo`, "#!/bin/sh\n");
    write(`${parent}bin/rustc`, `#!/bin/sh\necho '${join(root, parent)}'\n`);
    mkdirSync(join(root, parent, "lib/rustlib/src/rust"), { recursive: true });
  }
  write("rustup/settings.toml", 'version = "12"\ndefault_toolchain = "stable-x"\n');
  // As the programs of rustup do, this needs to know where the toolchains are.
  write("proxies/cargo", "#!/bin/sh\n");
  write("proxies/rustc", `#!/bin/sh\n[ -n "$RUSTUP_HOME" ] || exit 1\necho "$RUSTUP_HOME/${toolchain}"\n`);
  return { root, remove: () => rmSync(root, { recursive: true }) };
}

/** Starts services in an environment that has nothing of this computer. */
function createStart(path: string) {
  const directories: string[] = [];
  const start = async (command: readonly string[], { cwd, variables }: ServiceOptions): Promise<Service> => {
    directories.push(cwd);
    return spawnService(command, cwd, { PATH: path, ...variables });
  };
  return { start, directories };
}

test("the toolchain is where the user says, or else in PATH", async () => {
  const { root, remove } = createPrograms();
  const { PATH, HOME } = process.env;
  const { signal } = new AbortController();
  try {
    const system = "/usr/bin:/bin";
    const check = async (programs: string, picked: string) => {
      process.env.PATH = programs;
      const { start, directories } = createStart(programs);
      const found = await findToolchain(start, root, picked, signal);
      expect(directories.every((directory) => directory === root)).toBe(true);
      return found;
    };
    // A real one of the computer must not count.
    process.env.HOME = root;
    const withProxies = `${join(root, "proxies")}:${system}`;
    expect(await check(withProxies, "")).toBeUndefined();

    const single = await check(system, join(root, "single"));
    expect(single).toMatchObject({ hasSource: true });
    expect(single?.variables.PATH).toStartWith(join(root, "single/bin:"));

    const rustup = join(root, "rustup");
    expect(await check(withProxies, rustup)).toMatchObject({
      variables: { RUSTUP_HOME: rustup },
      hasSource: true,
    });
    // Without the programs of rustup, this is its default.
    const fallback = await check(system, rustup);
    expect(fallback?.variables.PATH).toStartWith(join(rustup, "toolchains/stable-x/bin:"));

    rmSync(join(root, "single/lib/rustlib/src"), { recursive: true });
    expect(await check(system, join(root, "single"))).toMatchObject({ hasSource: false });
    expect(await check(`${join(root, "single/bin")}:${system}`, "")).toMatchObject({ hasSource: false });
  } finally {
    Object.assign(process.env, { PATH, HOME });
    remove();
  }
});
