import type { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { getSandboxEnvironment, getSystemdEnvironment, getUserEnvironment } from "../environment.ts";
import { filesIn } from "../file-access.ts";
import { getConfigDirectory } from "../preferences.ts";
import { createQueue } from "../queue.ts";
import { type Run, runDirectly, type StartService, spawnCommand, spawnService } from "../run.ts";
import {
  createRuntimeDirectory,
  createServerName,
  removeOldSandboxes,
  SANDBOX_HOME,
  type Sandbox,
  SandboxError,
  startSandbox,
} from "./bubblewrap.ts";
import {
  type Approved,
  type Ask,
  approveConfig,
  CONFIG_PATH,
  ConfigError,
  EMPTY_CONFIG,
  findAsks,
  isVariableName,
  listTargets,
  parseConfig,
  restrictConfig,
  type SandboxConfig,
} from "./config.ts";
import { changeMounts } from "./live-mounts.ts";
import { type Network, openNetwork } from "./network.ts";
import type { NetworkReport } from "./network-process.ts";
import {
  findMountChange,
  hasCredentials,
  listLinkedPaths,
  listProgramPaths,
  listProjectMounts,
  listUserMounts,
  type Mount,
} from "./paths.ts";
import { isSameTarget, matchesTarget, type NetworkRule, type Target, toTargetKey } from "./targets.ts";

/** Something that the project asks for, with what the user should know about it. */
export interface PendingAsk extends Ask {
  /** That it has credentials in it, or that programs outside of the sandbox can use what a sandbox writes there. */
  warning?: "credentials" | "shared";
}

/** What there is to know about the sandbox of a session. */
export interface SandboxStatus {
  /** Why the last one did not start. */
  error?: string;
  /** Where its programs could not connect to, and the user has not decided about yet. */
  requests: readonly Target[];
  /** What the user has decided, for all sessions of the workspace. */
  rules: readonly NetworkRule[];
  /** What the project asks for and the user has not approved yet, or what is wrong with its sandbox.json. */
  asks: { version: string; items: readonly PendingAsk[] } | { error: string };
  /** Whether the user has approved anything before. */
  hasApproved: boolean;
  /** The names of the variables that the user added for this session only. */
  variables: readonly string[];
  /** The names of those that the project needs, and that the user has not added. */
  missing: readonly string[];
  /** Whether something only counts once the sandbox starts again. */
  isOutdated: boolean;
  /** Whether the project has a setup command that has not ended yet, or that waits for the user. */
  needsSetup: boolean;
  /** What of the user's own it can read, as all sandboxes of the workspace. */
  paths: readonly string[];
  /** Whether those are the ones that the server found. */
  hasDefaultPaths: boolean;
}

/** The settings of a workspace for its sandboxes. */
export interface SandboxSettings {
  isEnabled: boolean;
  /** What of the user's own they can read. They also have what the programs in there are links to. */
  paths: readonly string[];
  /** Whether those are the ones that the server found, as the user has not changed them. */
  isDefault: boolean;
  /** The names of the variables that all sessions have. */
  variables: readonly string[];
  /** Whether one of the sandboxes that run is still as it was before a change. */
  isOutdated: boolean;
}

/** What a terminal needs to know to start in a sandbox. */
export interface TerminalPlace {
  env: Record<string, string>;
  /** Where it finds the images that are pasted in it. */
  imageDirectory: string;
  /**
   * Returns the command that runs a shell in the sandbox, and how to end all that it leaves behind. If the setup command
   * of the project runs before the shell, there is something to call once that has ended.
   */
  enter: (command: readonly string[]) => { command: string[]; stop: () => void; finishSetup?: () => void };
}

interface SessionRow {
  id: number;
  worktree: string;
  workspaceId: number;
  directory: string;
  sandbox: number;
  home: string | null;
  paths: string | null;
  approved: string | null;
  isSetUp: number;
}

/** A sandbox that runs, or that is about to. */
interface Running {
  started: Promise<Sandbox>;
  /** In milliseconds since the server started. Undefined while it did not fail. */
  failedAt?: number;
  error?: string;
  network?: Network;
  report: NetworkReport;
  /** The addresses in the local network that a name has led to. */
  privateTargets: Map<string, Target>;
  /** What the project declares, without what is not approved. */
  config: SandboxConfig;
  /** Changes with all that a sandbox may not get while it runs. Undefined while that is not known yet. */
  version?: string;
  /** The paths of this computer that it has. Undefined if they cannot change anymore, as that went wrong. */
  mounts?: readonly Mount[];
  /** Changes one after the other. */
  inTurn: ReturnType<typeof createQueue>;
  /** How many terminals it has now, and whether it has had any. */
  terminals: number;
  hasHadTerminal: boolean;
  stop: () => Promise<void>;
}

interface Watcher {
  sessionId: number;
  onChange: (status: SandboxStatus | null) => void;
  /** The JSON of what it got last. */
  last: string;
}

/** In milliseconds. This is how long it can take until a change to a sandbox.json shows. */
const CHECK_INTERVAL = 2000;
/** In milliseconds. After a sandbox did not start, only a terminal tries again before this. */
const RETRY_DELAY = 10_000;
/** In bytes. */
const MAX_CONFIG_SIZE = 256 * 1024;
/** A program can make up as many as it likes. */
const MAX_REQUESTS = 50;

/** Those of the user that also count for what is not a terminal, as they tell where the tools for a language are. */
const TOOL_VARIABLES = /^(RUSTUP_HOME|RUSTUP_TOOLCHAIN|CARGO_HOME)$/;

/** These lead out of the sandbox, or are what it is about. The first kind would count for bwrap itself. */
const RESERVED_VARIABLES = /^(LD_.*|HOME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/;

/**
 * A session with a clone always has a sandbox, also in the moment in which that is turned off for the workspace. The
 * clone can have anything in it that a sandbox put there.
 */
const SELECT_SESSION = `SELECT sessions.id, worktree, workspace_id AS workspaceId, workspaces.directory,
    (sandbox = 1 OR EXISTS (SELECT 1 FROM clones WHERE clones.directory = worktree)) AS sandbox,
    sandbox_home AS home, sandbox_paths AS paths, sandbox_approved AS approved,
    coalesce((SELECT is_set_up FROM clones WHERE clones.directory = worktree), 1) AS isSetUp
  FROM sessions JOIN workspaces ON workspaces.id = workspace_id`;

/**
 * Keeps a sandbox for each session of a workspace that has them, which starts with the first command for the session.
 * All that runs for a session has to be started here. The directory is for what the server keeps for them.
 */
export function openSandboxes(
  db: Database,
  directory = getConfigDirectory(),
  checkInterval = CHECK_INTERVAL,
) {
  const findSession = db.query<SessionRow, [{ id: number }]>(`${SELECT_SESSION} WHERE sessions.id = $id`);
  const setHome = db.query<null, [{ id: number; home: string }]>(
    "UPDATE workspaces SET sandbox_home = $home WHERE id = $id",
  );
  const setApproved = db.query<null, [{ id: number; approved: string | null }]>(
    "UPDATE workspaces SET sandbox_approved = $approved WHERE id = $id",
  );
  const setSetUp = db.query<null, [{ worktree: string }]>(
    "UPDATE clones SET is_set_up = 1 WHERE directory = $worktree",
  );
  const listRules = db.query<Omit<NetworkRule, "isAllowed"> & { isAllowed: number }, [{ id: number }]>(
    `SELECT protocol, host, port, is_allowed AS isAllowed FROM network_rules WHERE workspace_id = $id
     ORDER BY host, port, protocol`,
  );
  const setRule = db.query<null, [Target & { id: number; isAllowed: number }]>(
    `INSERT INTO network_rules (workspace_id, protocol, host, port, is_allowed)
     VALUES ($id, $protocol, $host, $port, $isAllowed)
     ON CONFLICT (workspace_id, protocol, host, port) DO UPDATE SET is_allowed = excluded.is_allowed`,
  );
  const removeRule = db.query<null, [Target & { id: number }]>(
    `DELETE FROM network_rules
     WHERE workspace_id = $id AND protocol = $protocol AND host = $host AND port = $port`,
  );
  const findWorkspace = db.query<{ id: number; sandbox: number; paths: string | null }, [{ name: string }]>(
    "SELECT id, sandbox, sandbox_paths AS paths FROM workspaces WHERE name = $name",
  );
  const setPaths = db.query<null, [{ id: number; paths: string | null }]>(
    "UPDATE workspaces SET sandbox_paths = $paths WHERE id = $id",
  );
  const listVariables = db.query<
    { name: string; value: string; sessionId: number | null },
    [{ workspaceId: number; sessionId: number | null }]
  >(
    `SELECT name, value, session_id AS sessionId FROM variables
     WHERE workspace_id = $workspaceId AND (session_id IS NULL OR session_id = $sessionId)
     ORDER BY session_id IS NOT NULL, name`,
  );
  const removeVariable = db.query<null, [{ workspaceId: number; sessionId: number | null; name: string }]>(
    "DELETE FROM variables WHERE workspace_id = $workspaceId AND session_id IS $sessionId AND name = $name",
  );
  const findToolchain = db.query<{ path: string }, []>(
    "SELECT value AS path FROM preferences WHERE key = 'rust.toolchain' AND value != ''",
  );
  const addVariable = db.query<
    null,
    [{ workspaceId: number; sessionId: number | null; name: string; value: string }]
  >(
    `INSERT INTO variables (workspace_id, session_id, name, value)
     VALUES ($workspaceId, $sessionId, $name, $value)`,
  );

  /** No other server has the same, also not one of the same user. */
  const serverName = createServerName();
  let isClean = false;
  const running = new Map<number, Running>();
  /** The ids of the sessions with a setup command that runs now. */
  const settingUp = new Set<number>();
  const watchers = new Set<Watcher>();
  /** The last ones that were read, by the ids of the sessions. An error is that of the file. */
  const configs = new Map<number, SandboxConfig | ConfigError>();
  let count = 0;
  let timer: Timer | undefined;

  const parseApproved = ({ approved }: SessionRow): Approved | undefined =>
    approved === null ? undefined : JSON.parse(approved);
  const parsePaths = (paths: string | null): string[] =>
    paths === null ? listProgramPaths(process.env.PATH, directory) : JSON.parse(paths);

  /** Reads what the project declares now. Throws a ConfigError if there is something wrong with it. */
  const readConfig = async (session: SessionRow) => {
    const { read, stat } = filesIn(session.worktree);
    const path = join(session.worktree, CONFIG_PATH);
    let config: SandboxConfig | ConfigError;
    try {
      const stats = await stat(path).catch(() => undefined);
      if (stats && stats.size > MAX_CONFIG_SIZE) throw new ConfigError("It is too large");
      config = stats ? parseConfig((await read(path)).toString()) : EMPTY_CONFIG;
      // For what is not there, or what a sandbox can never have.
      listMounts(session, config);
    } catch (error) {
      config = error instanceof ConfigError ? error : new ConfigError("The server cannot read it");
    }
    configs.set(session.id, config);
    if (config instanceof ConfigError) throw config;
    return config;
  };
  /** All that a sandbox has besides the clone and its home directory. Throws a ConfigError if it cannot have it. */
  const listMounts = (session: SessionRow, config: SandboxConfig) => {
    const places = { workspace: session.directory, clone: session.worktree, configDirectory: directory };
    const paths = parsePaths(session.paths);
    const linked = listLinkedPaths(paths, process.env.PATH, directory);
    const own = listUserMounts([...new Set([...paths, ...linked, ...listToolchains()])], directory);
    return [...own, ...listProjectMounts(config, places, own)];
  };
  /** The one that the user picked, if it is there. Without that, a sandbox still has all of the others. */
  const listToolchains = () => {
    const path = findToolchain.get()?.path;
    return path !== undefined && existsSync(path) ? [path] : [];
  };
  const getVersion = (session: SessionRow, { read, write, devices, memory, processes }: SandboxConfig) =>
    JSON.stringify([session.paths, listToolchains(), read, write, devices, memory, processes]);

  const listAllowed = (session: Pick<SessionRow, "id" | "workspaceId">): Target[] => {
    const rules = listRules.all({ id: session.workspaceId }).filter(({ isAllowed }) => isAllowed);
    const declared = running.get(session.id)?.config ?? EMPTY_CONFIG;
    return [...rules.map(({ protocol, host, port }) => ({ protocol, host, port })), ...listTargets(declared)];
  };
  /** What the user has decided about a target counts for more than what the project declares. */
  const isAllowed = (session: Pick<SessionRow, "id" | "workspaceId">, target: Target) => {
    const rule = listRules.all({ id: session.workspaceId }).find((rule) => isSameTarget(rule, target));
    if (rule) return rule.isAllowed === 1;
    return listAllowed(session).some((allowed) => matchesTarget(allowed, target));
  };
  const updateNetwork = (session: Pick<SessionRow, "id" | "workspaceId">) => {
    running
      .get(session.id)
      ?.network?.update({ allowed: listAllowed(session), forwards: forwardsOf(session.id) });
  };
  /** The ports of a sandbox that the server connects to. */
  const forwardedPorts = new Map<number, Set<number>>();
  const forwardsOf = (id: number) => [...(forwardedPorts.get(id) ?? [])];

  const start = (session: SessionRow): Running => {
    const { id, worktree } = session;
    const name = `${serverName}s${++count}`;
    let isStopped = false;
    const undo: (() => Promise<unknown> | unknown)[] = [];
    const stop = async () => {
      isStopped = true;
      for (const task of undo.splice(0).reverse()) await task();
    };
    /** Adds how to undo what was just done. If the sandbox was stopped meanwhile, that happens right away. */
    const onStop = (task: (typeof undo)[number]) => {
      undo.push(task);
      if (isStopped) throw new SandboxError("The sandbox has stopped");
    };

    const entry: Running = {
      started: undefined as never,
      report: { refused: [], listening: [] },
      privateTargets: new Map(),
      config: EMPTY_CONFIG,
      inTurn: createQueue(),
      terminals: 0,
      hasHadTerminal: false,
      stop,
    };
    const run = async () => {
      const config = await readConfig(session).catch((error) => {
        throw new SandboxError(`${CONFIG_PATH}: ${error.message}`);
      });
      entry.config = restrictConfig(config, parseApproved(session));
      entry.version = getVersion(session, entry.config);
      const { memory, processes } = entry.config;
      const mounts = listMounts(session, entry.config);

      if (!isClean) {
        isClean = true;
        removeOldSandboxes().catch((error) => console.error(error));
      }
      const runtime = createRuntimeDirectory(name);
      onStop(() => rm(runtime, { recursive: true, force: true }));
      const home = prepareHome(session);
      const sandbox = await startSandbox({
        name,
        directory: runtime,
        clone: worktree,
        home,
        mounts,
        ownMounts: prepareOwnMounts(id),
        limits: { memory, processes },
      });
      entry.mounts = mounts;
      onStop(sandbox.stop);
      const network = await openNetwork(
        {
          directory: runtime,
          processId: sandbox.processId,
          isAllowed: (target) => isAllowed(session, target),
          onPrivate: (target) => {
            if (entry.privateTargets.size >= MAX_REQUESTS) return;
            entry.privateTargets.set(toTargetKey(target), target);
            tell(id);
          },
          onReport: (report) => {
            entry.report = report;
            tell(id);
          },
        },
        { allowed: listAllowed(session), forwards: forwardsOf(id) },
      );
      onStop(network.stop);
      entry.network = network;
      // Both are needed for as long as anything runs in it.
      const forget = () => {
        if (isStopped) return;
        if (running.get(id) === entry) running.delete(id);
        void stop();
        tell(id);
      };
      sandbox.exited.then(forget);
      network.exited.then(forget);
      // Something can have changed while it started.
      updateNetwork(session);
      return sandbox;
    };
    // The first part of it already needs to find this one.
    running.set(id, entry);
    entry.started = run().catch(async (error) => {
      await stop();
      entry.error =
        error instanceof SandboxError || error instanceof ConfigError
          ? error.message
          : "The server could not start the sandbox";
      if (entry.error !== error.message) console.error(error);
      entry.failedAt = performance.now();
      tell(id);
      throw new SandboxError(entry.error);
    });
    // Whoever needs the sandbox gets the error too.
    entry.started.catch(() => {});
    return entry;
  };
  /**
   * Gives a sandbox that runs the paths that it would have if it started now. If that is not possible while it runs, or if
   * something else is different too, it stays as it is, and is outdated.
   */
  const updateMounts = async (id: number) => {
    const entry = running.get(id);
    await entry?.inTurn(async () => {
      const sandbox = await entry.started.catch(() => undefined);
      const session = findSession.get({ id });
      if (!sandbox || !session || !entry.mounts || running.get(id) !== entry) return;
      const declared = await readConfig(session).catch(() => undefined);
      if (!declared) return;
      const config = restrictConfig(declared, parseApproved(session));
      const { memory, processes } = entry.config;
      if (config.memory !== memory || config.processes !== processes) return;
      let mounts: readonly Mount[];
      try {
        mounts = listMounts(session, config);
      } catch {
        // The next one could not start either, and says why.
        return;
      }
      const own = prepareOwnMounts(id).map(({ target }) => target);
      const change = findMountChange(entry.mounts, mounts, [session.worktree, ...own]);
      if (!change) return;
      try {
        if (change.remove.length + change.add.length > 0) await changeMounts(sandbox, change);
        await sandbox.link(mounts);
        entry.mounts = mounts;
        entry.version = getVersion(session, config);
      } catch (error) {
        console.error(error);
        entry.mounts = undefined;
      }
    });
  };
  /** Finds the sandbox of a session, or starts it. */
  const enter = async (session: SessionRow, isRetry = false) => {
    let entry = running.get(session.id);
    const canRetry = isRetry || (entry?.failedAt ?? 0) < performance.now() - RETRY_DELAY;
    if (!entry || (entry.failedAt !== undefined && canRetry)) entry = start(session);
    return entry.started;
  };

  const prepareHome = ({ workspaceId, home }: Pick<SessionRow, "workspaceId" | "home">) => {
    const name = home ?? crypto.randomUUID();
    if (home === null) setHome.run({ id: workspaceId, home: name });
    const path = getHomePath(name);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  };
  const getHomePath = (name: string) => join(directory, "sandbox-homes", name);
  const getImagePath = (id: number) => join(directory, "pasted-images", `session-${id}`);
  /** What of the server's own a sandbox can read. */
  const prepareOwnMounts = (id: number) =>
    [join(directory, "shell-hooks"), join(directory, "language-servers"), getImagePath(id)].map((path) => {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      return { source: path, target: path, access: "read" as const };
    });

  /** Whether the setup command of the project still has to run. It waits until all that the project needs is there. */
  const findSetup = (session: SessionRow) => {
    const config = configs.get(session.id);
    if (session.isSetUp || !config || config instanceof ConfigError) return;
    return findAsks(config, parseApproved(session)).length === 0 ? config.setup : undefined;
  };

  /** Also true while the server has not read yet what the project declares. */
  const needsSetup = (session: SessionRow) => {
    if (settingUp.has(session.id)) return true;
    if (session.isSetUp) return false;
    const config = configs.get(session.id);
    return config === undefined || (!(config instanceof ConfigError) && config.setup !== undefined);
  };

  const getStatus = (id: number): SandboxStatus | null => {
    const session = findSession.get({ id });
    if (!session?.sandbox) return null;
    const entry = running.get(id);
    const approved = parseApproved(session);
    const config = configs.get(id) ?? EMPTY_CONFIG;
    const rules = listRules
      .all({ id: session.workspaceId })
      .map((rule) => ({ ...rule, isAllowed: rule.isAllowed === 1 }));
    const refused = [...(entry?.report.refused ?? []), ...(entry?.privateTargets.values() ?? [])];
    const requests = refused.filter(
      (target) => !rules.some((rule) => isSameTarget(rule, target)) && !isAllowed(session, target),
    );
    const variables = listVariables.all({ workspaceId: session.workspaceId, sessionId: id });
    const common = {
      ...(entry?.error !== undefined && { error: entry.error }),
      requests: requests.slice(0, MAX_REQUESTS),
      rules,
      hasApproved: approved !== undefined,
      needsSetup: needsSetup(session),
      paths: parsePaths(session.paths).map(shorten),
      hasDefaultPaths: session.paths === null,
      variables: variables.filter(({ sessionId }) => sessionId !== null).map(({ name }) => name),
    };
    if (config instanceof ConfigError)
      return { ...common, asks: { error: config.message }, missing: [], isOutdated: false };
    const items = findAsks(config, approved).map(toPendingAsk);
    const version = getVersion(session, restrictConfig(config, approved));
    const isOld = entry?.version !== undefined && entry.version !== version;
    const missedSetup = entry?.hasHadTerminal === true && findSetup(session) !== undefined;
    return {
      ...common,
      asks: { version: Bun.hash(JSON.stringify(items)).toString(36), items },
      missing: config.pass.filter((name) => !variables.some((variable) => variable.name === name)),
      isOutdated: entry?.failedAt === undefined && (isOld || missedSetup),
    };
  };
  /** Tells the watchers of a session, or all of them, how things are now, if they do not know that yet. */
  const tell = (sessionId?: number) => {
    for (const watcher of watchers) {
      if (sessionId !== undefined && watcher.sessionId !== sessionId) continue;
      const status = getStatus(watcher.sessionId);
      const json = JSON.stringify(status);
      if (json === watcher.last) continue;
      watcher.last = json;
      watcher.onChange(status);
    }
  };
  const check = async () => {
    const ids = new Set([...watchers].map(({ sessionId }) => sessionId));
    for (const id of ids) {
      const session = findSession.get({ id });
      if (session?.sandbox) await readConfig(session).catch(() => {});
    }
    tell();
  };
  const checkLater = () => {
    timer = setTimeout(async () => {
      await check();
      if (watchers.size > 0) checkLater();
    }, checkInterval);
    timer.unref();
  };

  const stopSession = async (id: number) => {
    const entry = running.get(id);
    running.delete(id);
    await entry?.stop();
    // It can still be about to start.
    await entry?.started.catch(() => {});
  };
  /** The ids of the sessions of a workspace that have a sandbox now. */
  const listRunning = (workspaceId: number) =>
    [...running.keys()].filter((id) => findSession.get({ id })?.workspaceId === workspaceId);
  /** For when something changes that counts for all sessions of a workspace. */
  const updateWorkspace = (workspaceId: number) => {
    for (const id of running.keys()) {
      const session = findSession.get({ id });
      if (session?.workspaceId === workspaceId) updateNetwork(session);
    }
    tell();
  };

  return {
    /** Whether a session has a sandbox. One that does not exist has none either. */
    has: (id: number) => findSession.get({ id })?.sandbox === 1,
    /** Whether the setup command of the project has still to run or to end. Without a sandbox, there is none. */
    needsSetup: (id: number) => {
      const session = findSession.get({ id });
      return session?.sandbox === 1 && needsSetup(session);
    },
    /** Returns how to start commands for a session. */
    getRun: (id: number): Run => {
      return async (command, options) => {
        const session = findSession.get({ id });
        if (!session) throw new Error(`There is no session ${id}`);
        if (!session.sandbox) return runDirectly(command, options);
        const { enter: join } = await enter(session);
        // The variables of the user are only for terminals.
        const env = { ...getSandboxEnvironment(), HOME: SANDBOX_HOME };
        return spawnCommand(join(command, options.cwd), { ...options, cwd: "/" }, env);
      };
    },
    /** Returns how to start services for a session, which the limits of its sandbox count for. */
    getServiceStart: (id: number): StartService => {
      return async (command, { cwd, variables = {} }) => {
        const session = findSession.get({ id });
        if (!session) throw new Error(`There is no session ${id}`);
        if (!session.sandbox) return spawnService(command, cwd, { ...getUserEnvironment(), ...variables });
        const sandbox = await enter(session);
        const { set } = running.get(id)?.config ?? EMPTY_CONFIG;
        const own = listVariables
          .all({ workspaceId: session.workspaceId, sessionId: id })
          .map(({ name, value }) => [name, value] as const);
        const tools = [...Object.entries(set), ...own].filter(([name]) => TOOL_VARIABLES.test(name));
        const scope = sandbox.enterService(command, cwd, { ...Object.fromEntries(tools), ...variables });
        const env = { ...getSandboxEnvironment(), ...getSystemdEnvironment(), HOME: SANDBOX_HOME };
        const service = spawnService(scope.command, "/", env);
        // What is in the sandbox does not end with the command that brought it there.
        const ended = service.exited.then(scope.stop);
        const stop = async () => {
          await scope.stop();
          await service.stop();
          await ended;
        };
        return { ...service, stop };
      };
    },
    /**
     * Returns undefined for a session without a sandbox. Throws a SandboxError if it cannot start. One that is outdated
     * makes way for another one, unless there still is a terminal in it.
     */
    openTerminal: async (id: number): Promise<TerminalPlace | undefined> => {
      const before = findSession.get({ id });
      if (!before?.sandbox) return;
      if (running.get(id)?.terminals === 0 && getStatus(id)?.isOutdated) await stopSession(id);
      const sandbox = await enter(before, true);
      const session = findSession.get({ id }) ?? before;
      const own = Object.fromEntries(
        listVariables
          .all({ workspaceId: session.workspaceId, sessionId: id })
          .map(({ name, value }) => [name, value]),
      );
      const { set } = running.get(id)?.config ?? EMPTY_CONFIG;
      const declared = Object.fromEntries(
        // These only count in the sandbox, unlike those of the user.
        Object.entries(set).filter(([name]) => !(name in own) && name !== "HOME"),
      );
      return {
        env: { ...getSandboxEnvironment(), ...own, ...getSystemdEnvironment(), HOME: SANDBOX_HOME },
        imageDirectory: getImagePath(id),
        enter: (command) => {
          const setup = findSetup(session);
          const terminal = sandbox.enterTerminal(command, session.worktree, declared, setup);
          const finishSetup = () => {
            if (settingUp.delete(id)) tell(id);
          };
          if (setup !== undefined) {
            setSetUp.run({ worktree: session.worktree });
            settingUp.add(id);
          }
          const entry = running.get(id);
          if (entry) {
            entry.terminals++;
            entry.hasHadTerminal = true;
          }
          const stop = () => {
            if (entry) entry.terminals--;
            if (setup !== undefined) finishSetup();
            void terminal.stop();
          };
          return { command: terminal.command, stop, ...(setup !== undefined && { finishSetup }) };
        },
      };
    },
    /** Lets the server connect to a port of a sandbox. Returns the path of a socket for it, if the sandbox runs. */
    forward: (id: number, port: number) => {
      const ports = forwardedPorts.get(id) ?? new Set();
      forwardedPorts.set(id, ports.add(port));
      const session = findSession.get({ id });
      if (session) updateNetwork(session);
      return running.get(id)?.network?.getSocketPath(port);
    },
    isListening: (id: number, port: number) => running.get(id)?.report.listening.includes(port) ?? false,
    /** The ports that the project wants to be forwarded, and that the user has approved. */
    listForwards: async (id: number) => {
      const session = findSession.get({ id });
      if (!session?.sandbox) return [];
      const config = await readConfig(session).catch(() => EMPTY_CONFIG);
      return restrictConfig(config, parseApproved(session)).forwards;
    },

    /** Lets all sessions of the workspace connect to a target, or not. Without a decision, it is asked about again. */
    decide: (id: number, target: Target, isAllowed: boolean | undefined) => {
      const session = findSession.get({ id });
      if (!session) return;
      const { protocol, host, port } = target;
      const row = { id: session.workspaceId, protocol, host, port };
      if (isAllowed === undefined) removeRule.run(row);
      else setRule.run({ ...row, isAllowed: isAllowed ? 1 : 0 });
      updateWorkspace(session.workspaceId);
    },
    /**
     * Approves all that the project of a session asks for, for the whole workspace. The version is that of what the user
     * saw. Returns what was approved, or undefined if the project asks for something else by now.
     */
    approve: async (id: number, version: string): Promise<readonly Ask[] | undefined> => {
      const before = findSession.get({ id });
      if (!before?.sandbox) return;
      const config = await readConfig(before).catch(() => undefined);
      const status = getStatus(id);
      if (!config || !status || !("version" in status.asks) || status.asks.version !== version) return;
      const approved = approveConfig(config, parseApproved(before));
      setApproved.run({ id: before.workspaceId, approved: JSON.stringify(approved) });
      await refreshConfigs(before.workspaceId);
      return status.asks.items;
    },
    /** Forgets all that was approved, so that the user has to approve it again. */
    revoke: async (id: number) => {
      const session = findSession.get({ id });
      if (!session) return;
      setApproved.run({ id: session.workspaceId, approved: null });
      await refreshConfigs(session.workspaceId);
    },
    /** For when the user has picked another toolchain. The sandboxes that run have it after this, if that is possible. */
    updateToolchain: async () => {
      await Promise.all([...running.keys()].map(updateMounts));
      tell();
    },
    /** Whether the sandbox of a session is not as it would be if it started now. */
    isOutdated: (id: number) => getStatus(id)?.isOutdated ?? false,
    /** Ends all that runs in the sandbox of a session. The next command starts another one. */
    stopSession,
    /** Stops the sandboxes of sessions that are gone. */
    prune: async () => {
      const gone = [...running.keys()].filter((id) => !findSession.get({ id })?.sandbox);
      await Promise.all(gone.map(stopSession));
      for (const map of [configs, forwardedPorts])
        for (const id of map.keys()) if (!findSession.get({ id })) map.delete(id);
      tell();
    },
    /** Deletes the home directory of a workspace that is gone, with the logins in it. No sandbox may use it anymore. */
    removeHome: async (name: string) => {
      const path = getHomePath(name);
      const remove = () =>
        Bun.spawn(["rm", "-rf", "--", path], { stdio: ["ignore", "ignore", "ignore"] }).exited;
      if ((await remove()) === 0) return;
      // Some programs make directories that nobody can write to.
      await Bun.spawn(["chmod", "-R", "u+rwX", "--", path], { stdio: ["ignore", "ignore", "ignore"] }).exited;
      if (await remove()) console.error(`The server could not delete '${path}'`);
    },
    /** For when the server stops. */
    stopAll: async () => {
      clearTimeout(timer);
      watchers.clear();
      await Promise.all([...running.keys()].map(stopSession));
    },

    /** Returns undefined if there is no such workspace, which goes for all that follow. */
    getSettings: (name: string): SandboxSettings | undefined => {
      const workspace = findWorkspace.get({ name });
      if (!workspace) return;
      const { id, sandbox, paths } = workspace;
      return {
        isEnabled: sandbox === 1,
        paths: parsePaths(paths).map(shorten),
        isDefault: paths === null,
        variables: listVariables.all({ workspaceId: id, sessionId: null }).map(({ name }) => name),
        isOutdated: [...running.keys()].some(
          (sessionId) =>
            findSession.get({ id: sessionId })?.workspaceId === id && getStatus(sessionId)?.isOutdated,
        ),
      };
    },
    /**
     * Changes what of the user's own the sandboxes can read, or goes back to the default. Throws a ConfigError. Those that
     * run have it after this, unless they have to start again for that.
     */
    setPaths: async (name: string, paths: readonly string[] | null) => {
      const workspace = findWorkspace.get({ name });
      if (!workspace) return false;
      if (paths) listUserMounts(paths, directory);
      setPaths.run({ id: workspace.id, paths: paths && JSON.stringify(paths) });
      await Promise.all(listRunning(workspace.id).map(updateMounts));
      tell();
      return true;
    },
    /** Without a value, the variable goes. Throws a ConfigError if it cannot have the name. */
    setVariable: (place: { workspace: string } | { session: number }, name: string, value?: string) => {
      const session = "session" in place ? findSession.get({ id: place.session }) : undefined;
      const workspaceId =
        "session" in place ? session?.workspaceId : findWorkspace.get({ name: place.workspace })?.id;
      if (workspaceId === undefined) return false;
      if (!isVariableName(name))
        throw new ConfigError("Use only letters, digits and _, and no digit at the start");
      if (RESERVED_VARIABLES.test(name)) throw new ConfigError("This name is reserved");
      if (value?.includes("\0")) throw new ConfigError("A value cannot have this character");
      const key = { workspaceId, sessionId: session?.id ?? null, name };
      db.transaction(() => {
        removeVariable.run(key);
        if (value !== undefined) addVariable.run({ ...key, value });
      })();
      tell();
      return true;
    },

    /** Calls back with the status of the sandbox of a session each time that it changes. Without one, it is null. */
    watch: (sessionId: number, onChange: Watcher["onChange"]) => {
      const watcher: Watcher = { sessionId, onChange, last: JSON.stringify(getStatus(sessionId)) };
      watchers.add(watcher);
      if (watchers.size === 1) checkLater();
      check();
      return {
        current: () => getStatus(sessionId),
        stop: () => {
          watchers.delete(watcher);
          if (watchers.size === 0) clearTimeout(timer);
        },
      };
    },
  };

  /** For when there is another approval, which can change what the sandboxes that run may do. */
  async function refreshConfigs(workspaceId: number) {
    for (const [id, entry] of running) {
      const session = findSession.get({ id });
      if (session?.workspaceId !== workspaceId) continue;
      const config = await readConfig(session).catch(() => undefined);
      if (!config) continue;
      const { hosts, hostPorts, set } = restrictConfig(config, parseApproved(session));
      entry.config = { ...entry.config, hosts, hostPorts, set };
    }
    await Promise.all(listRunning(workspaceId).map(updateMounts));
    updateWorkspace(workspaceId);
  }
}

function toPendingAsk(ask: Ask): PendingAsk {
  if ((ask.kind === "read" || ask.kind === "write") && hasCredentials(ask.value))
    return { ...ask, warning: "credentials" };
  return ask.kind === "write" ? { ...ask, warning: "shared" } : ask;
}

function shorten(path: string) {
  const home = homedir();
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
