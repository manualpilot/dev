import { treaty } from "@elysiajs/eden";
import { randomId } from "@mantine/hooks";
import type { Api } from "@manualpilot/mp-dev-server/api";

/** Tells the server which window it is dealing with. After a reload it is another one. */
export const WINDOW_ID = randomId();

/** Typed client for the Elysia API, e.g. `api.health.get()`. */
export const api = treaty<Api>(window.location.origin, {
  // What looks like a date can be a text in a database.
  parseDate: false,
  onResponse: ({ status }) => {
    // The login has ended. The same address has the page to log in now.
    if (status === 401) window.location.reload();
  },
}).api;
