import { treaty } from "@elysiajs/eden";
import { randomId } from "@mantine/hooks";
import type { Api } from "../server/api.ts";

/** Tells the server which window it is dealing with. After a reload it is another one. */
export const WINDOW_ID = randomId();

/** Typed client for the Elysia API, e.g. `api.health.get()`. */
export const api = treaty<Api>(window.location.origin).api;
