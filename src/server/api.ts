import { Elysia } from "elysia";

export const api = new Elysia({ prefix: "/api" })
  .get("/health", () => ({ status: "ok" as const }))
  .all("/*", ({ status }) => status(404, { error: "Not found" }));

export type Api = typeof api;
