import { treaty } from "@elysiajs/eden";
import type { Api } from "../server/api.ts";

/** Typed client for the Elysia API, e.g. `api.health.get()`. */
export const api = treaty<Api>(window.location.origin).api;
