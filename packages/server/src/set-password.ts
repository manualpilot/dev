import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { MAX_PASSWORD_LENGTH, openAuth } from "./auth.ts";
import { openDatabase } from "./database.ts";

/** Asks for a password and puts it in the database. Someone has to type it. Returns what went wrong, if anything. */
export async function runSetPassword(databasePath: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return "The password has to be typed in a terminal";
  console.log(`Database: ${resolve(databasePath)}`);
  const password = await readPassword();
  if (password === undefined) return "The passwords are not the same";
  if (password === "") return "The password cannot be empty";
  if (password.length > MAX_PASSWORD_LENGTH) return "The password is too long";
  const db = openDatabase(databasePath);
  await openAuth(db).setPassword(password);
  db.close();
}

async function readPassword() {
  const password = await askHidden("New password: ");
  return password === (await askHidden("Repeat password: ")) ? password : undefined;
}

/** Shows nothing of what is typed. */
async function askHidden(question: string) {
  const output = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({ input: process.stdin, output, terminal: true });
  input.on("SIGINT", () => {
    input.close();
    process.stdout.write("\n");
    process.exit(130);
  });
  process.stdout.write(question);
  const answer = await input.question("");
  input.close();
  process.stdout.write("\n");
  return answer;
}
