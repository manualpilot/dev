import { app } from "./app.ts";

app.listen(Number(process.env.PORT ?? 3000));
console.log(`Listening on ${app.server?.url}`);
