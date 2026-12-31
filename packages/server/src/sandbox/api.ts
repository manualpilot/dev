import { isIP } from "node:net";
import type { Hocuspocus } from "@hocuspocus/server";
import { Elysia, t } from "elysia";
import { announceChange, countWindows, type openDocuments, parseSessionName } from "../documents.ts";
import type { openForwards } from "../forwards.ts";
import type { CloseObstacles, querySessions } from "../sessions.ts";
import type { openTerminals } from "../terminals.ts";
import { ConfigError } from "./config.ts";
import type { openSandboxes } from "./sandboxes.ts";
import { isHostName, type Target } from "./targets.ts";

interface SandboxServices {
  sandboxes: ReturnType<typeof openSandboxes>;
  sessions: ReturnType<typeof querySessions>;
  documents: Hocuspocus;
  findLosses: ReturnType<typeof openDocuments>["findLosses"];
  terminals: ReturnType<typeof openTerminals>;
  forwards: ReturnType<typeof openForwards>;
  /** For when there can be other sessions. */
  followSessions: () => Promise<void>;
}

/** Starts another sandbox for a session, with new shells in its terminals. */
function restart({ sandboxes, terminals }: Pick<SandboxServices, "sandboxes" | "terminals">, id: number) {
  return terminals.restart(id, () => sandboxes.stopSession(id));
}

/** The API for the settings of the sandboxes of a workspace, under /workspaces/:name/sandbox. */
export function createSandboxSettingsApi(services: SandboxServices) {
  const { sandboxes, sessions, documents, findLosses, terminals, forwards, followSessions } = services;
  const notFound = { error: "Not found" };
  return (
    new Elysia({ prefix: "/workspaces/:name/sandbox" })
      .get("/", ({ params, status }) => sandboxes.getSettings(params.name) ?? status(404, notFound))
      // All sessions of the workspace make way for a new one. As with closing a session, that takes "force" while other
      // windows have one open, or something would be lost.
      .put(
        "/",
        async ({ params: { name }, body, status }) => {
          const settings = sandboxes.getSettings(name);
          if (!settings) return status(404, notFound);
          if (settings.isEnabled === body.isEnabled) return settings;
          const ids = (sessions.list(name) ?? []).map(({ id }) => id);
          const losses = ids.map(findLosses);
          const obstacles: CloseObstacles = {
            others: ids.reduce((total, id) => total + countWindows(documents, id, body.window), 0),
            terminals: losses.flatMap((loss) => loss.terminals),
            buffers: losses.flatMap((loss) => loss.buffers),
            queries: losses.flatMap((loss) => loss.queries),
          };
          const { others, ...lost } = obstacles;
          const isFree = others === 0 && Object.values(lost).every((names) => names.length === 0);
          if (!isFree && !body.force) return status(409, obstacles);
          const problem = await sessions.setSandbox(name, body.isEnabled);
          if (problem) return status(409, { error: problem.error });
          terminals.prune();
          await forwards.prune();
          await sandboxes.prune();
          await followSessions();
          announceChange(documents);
          return sandboxes.getSettings(name) ?? status(404, notFound);
        },
        { body: t.Object({ isEnabled: t.Boolean(), window: t.String(), force: t.Optional(t.Boolean()) }) },
      )
      // For the sandboxes that are outdated. That takes "force" while a program runs in one of their terminals.
      .post(
        "/restart",
        async ({ params: { name }, body, status }) => {
          const ids = (sessions.list(name) ?? []).map(({ id }) => id).filter(sandboxes.isOutdated);
          const busy = ids.flatMap((id) => findLosses(id).terminals);
          const obstacles: CloseObstacles = { others: 0, terminals: busy, buffers: [], queries: [] };
          if (busy.length > 0 && !body.force) return status(409, obstacles);
          await Promise.all(ids.map((id) => restart(services, id)));
          return sandboxes.getSettings(name) ?? status(404, notFound);
        },
        { body: t.Object({ force: t.Optional(t.Boolean()) }) },
      )
      // Null goes back to the ones that the server finds.
      .put(
        "/paths",
        async ({ params: { name }, body, status }) => {
          try {
            await sandboxes.setPaths(name, body.paths);
          } catch (error) {
            return status(400, { error: toMessage(error) });
          }
          return sandboxes.getSettings(name) ?? status(404, notFound);
        },
        { body: t.Object({ paths: t.Nullable(t.Array(t.String({ minLength: 1 }))) }) },
      )
      .put(
        "/variables/:variable",
        ({ params: { name, variable }, body, status }) => {
          try {
            sandboxes.setVariable({ workspace: name }, variable, body.value);
          } catch (error) {
            return status(400, { error: toMessage(error) });
          }
          return sandboxes.getSettings(name) ?? status(404, notFound);
        },
        { body: t.Object({ value: t.String() }) },
      )
      .delete("/variables/:variable", ({ params: { name, variable }, status }) => {
        sandboxes.setVariable({ workspace: name }, variable);
        return sandboxes.getSettings(name) ?? status(404, notFound);
      })
  );
}

/**
 * The API for the sandboxes of the sessions, under /sandboxes. A session is given by the name of its document. Those that
 * have it open hear of every change.
 */
export function createSandboxesApi(services: SandboxServices) {
  const { sandboxes, sessions, terminals, forwards } = services;
  const target = {
    protocol: t.Union([t.Literal("tcp"), t.Literal("udp")]),
    host: t.String(),
    port: t.Integer({ minimum: 1, maximum: 0xffff }),
  };
  return (
    new Elysia({ prefix: "/sandboxes/:session" })
      .resolve(({ params, status }) => {
        const { id, path } = parseSessionName(params.session) ?? {};
        if (id === undefined || path !== undefined || !sandboxes.has(id))
          return status(404, { error: "Not found" });
        return { id };
      })
      .put(
        "/rules",
        ({ id, body: { isAllowed, ...target }, status }) => {
          if (!isTarget(target)) return status(400, { error: "This is not a host" });
          sandboxes.decide(id, target, isAllowed);
          return target;
        },
        { body: t.Object({ ...target, isAllowed: t.Boolean() }) },
      )
      .delete(
        "/rules",
        ({ id, body }) => {
          sandboxes.decide(id, body, undefined);
          return body;
        },
        { body: t.Object(target) },
      )
      // The version is that of what the user saw. The sandbox starts again if it has to, and nothing is lost with that.
      .post(
        "/approve",
        async ({ id, body, status }) => {
          const approved = await sandboxes.approve(id, body.version);
          if (!approved) return status(409, { error: "The project asks for something else now" });
          // Not those from before, as the user can have removed one.
          const ports = approved.flatMap(({ kind, value }) => (kind === "forwards" ? [Number(value)] : []));
          for (const other of sessions.listNeighbors(id)) {
            const declared = await sandboxes.listForwards(other);
            await forwards.addDeclared(
              other,
              declared.filter((port) => ports.includes(port)),
            );
          }
          if (sandboxes.isOutdated(id) && terminals.listBusy(id).length === 0) await restart(services, id);
          return { id };
        },
        { body: t.Object({ version: t.String() }) },
      )
      .post("/revoke", async ({ id }) => {
        await sandboxes.revoke(id);
        return { id };
      })
      .post("/restart", async ({ id }) => {
        await restart(services, id);
        return { id };
      })
      .put(
        "/variables/:variable",
        ({ id, params, body, status }) => {
          try {
            sandboxes.setVariable({ session: id }, params.variable, body.value);
            return { id };
          } catch (error) {
            return status(400, { error: toMessage(error) });
          }
        },
        { body: t.Object({ value: t.String() }) },
      )
      .delete("/variables/:variable", ({ id, params }) => {
        sandboxes.setVariable({ session: id }, params.variable);
        return { id };
      })
  );
}

function isTarget({ host }: Target) {
  return isIP(host) !== 0 || (isHostName(host) && host === host.toLowerCase());
}

function toMessage(error: unknown) {
  if (error instanceof ConfigError) return error.message;
  throw error;
}
