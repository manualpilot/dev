import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";

const UNIT = "mp-develop.service";

/**
 * The variables that the service keeps from where it is installed. All others are those of systemd, which does not
 * load the profile of the user. Without PATH, programs that Git needs for a repository can be missing.
 */
const KEPT_VARIABLES = [
  "PATH",
  "SHELL",
  "PORT",
  "DATABASE_PATH",
  "XDG_CONFIG_HOME",
  "ORIGIN",
  "TRUST_PROXY",
] as const;

interface ServiceOptions {
  /** The paths of the programs. The tests have others, as these are about the service of whoever runs them. */
  systemctl?: string | null;
  loginctl?: string | null;
  /** What the service runs. There is none in development. */
  executable?: string;
}

/** Manages the systemd service of the current user. Returns the exit code. */
export function runService(
  action: string | undefined,
  {
    systemctl = Bun.which("systemctl"),
    loginctl = Bun.which("loginctl"),
    executable = Bun.isStandaloneExecutable ? process.execPath : undefined,
  }: ServiceOptions = {},
) {
  if (!systemctl || !loginctl) return fail("The service needs systemd");
  /** Shows its output, which has the errors too. Returns the exit code. */
  const run = (...args: string[]) =>
    Bun.spawnSync([systemctl, "--user", ...args], { stdio: ["inherit", "inherit", "inherit"] }).exitCode;

  switch (action) {
    case "install": {
      if (!executable) return fail("Only the built executable can be installed as a service");
      if (!isLingering(loginctl))
        return fail('The service would stop when you log out. Run "loginctl enable-linger" first');
      const directory = findUnitDirectory(systemctl);
      if (directory === undefined) return 1;
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, UNIT), createUnit(executable, process.env));
      // One that runs already has to start again, for what is new in the unit.
      return run("daemon-reload") || run("enable", UNIT) || run("restart", UNIT);
    }
    case "uninstall": {
      const directory = findUnitDirectory(systemctl);
      if (directory === undefined) return 1;
      const path = join(directory, UNIT);
      if (!existsSync(path)) return fail("The service is not installed");
      const code = run("disable", "--now", UNIT);
      if (code) return code;
      rmSync(path);
      return run("daemon-reload");
    }
    case "start":
    case "stop":
    case "restart":
      return run(action, UNIT);
    case "status":
      return run("status", "--no-pager", UNIT);
    default:
      return fail("The service command needs install, uninstall, start, stop, restart or status");
  }
}

export function createUnit(executable: string, environment: NodeJS.ProcessEnv) {
  const variables = KEPT_VARIABLES.flatMap((name) => {
    const value = environment[name];
    if (!value) return [];
    // The service has another working directory.
    return `Environment=${quote(`${name}=${name === "DATABASE_PATH" ? resolve(value) : value}`)}`;
  });
  // Starting it waits for reportReady, and fails if the server does. By default, systemd would also stop the server
  // when a program in one of its terminals runs out of memory.
  return `[Unit]
Description=Manualpilot Develop

[Service]
Type=notify
NotifyAccess=all
ExecStart=${quote(executable)}
${variables.join("\n")}
Restart=on-failure
RestartSec=5
OOMPolicy=continue

[Install]
WantedBy=default.target
`;
}

/** Tells systemd that the server listens, if it runs as a service. */
export function reportReady() {
  if (process.env.NOTIFY_SOCKET && Bun.which("systemd-notify")) Bun.spawnSync(["systemd-notify", "--ready"]);
}

/**
 * Whether this process is the one that the service runs. A server that was started in a terminal of the service is not,
 * although systemd counts it as a part of that.
 */
export async function isServiceProcess(systemctl: string) {
  const { stdout } = Bun.spawn([systemctl, "--user", "show", "--property=MainPID", "--value", UNIT], {
    stderr: "ignore",
  });
  return Number(await new Response(stdout).text()) === process.pid;
}

/** Restarts the service from within. This only waits until systemd has the request, as this process ends with it. */
export async function restartService(systemctl: string) {
  const code = await Bun.spawn([systemctl, "--user", "--no-block", "restart", UNIT], {
    stdio: ["ignore", "inherit", "inherit"],
  }).exited;
  if (code) throw new Error(`systemctl stopped with code ${code}`);
}

/** The escapes of JSON are also those of systemd, where a "%" has a meaning too. */
function quote(value: string) {
  return JSON.stringify(value).replaceAll("%", "%%");
}

/** Whether the services of the user run without a login. For a user without either, loginctl only has an error. */
function isLingering(loginctl: string) {
  const { stdout } = Bun.spawnSync(
    [loginctl, "show-user", String(userInfo().uid), "--property=Linger", "--value"],
    { stderr: "ignore" },
  );
  return stdout.toString().trim() === "yes";
}

/** Asks systemd, as it may not have the same XDG_CONFIG_HOME. Returns undefined if it does not run for the user. */
function findUnitDirectory(systemctl: string) {
  const { stdout } = Bun.spawnSync([systemctl, "--user", "show", "--property=UnitPath", "--value"], {
    stderr: "inherit",
  });
  // The one in the configuration of the user comes before those of the system.
  return stdout
    .toString()
    .trim()
    .split(" ")
    .find((path) => path.endsWith("/systemd/user"));
}

function fail(error: string) {
  console.error(error);
  return 1;
}
