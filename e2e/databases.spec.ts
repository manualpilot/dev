import { Database } from "bun:sqlite";
import { copyFileSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { mysql } from "../packages/server/src/databases/mysql.ts";
import { postgres } from "../packages/server/src/databases/postgres.ts";
import { redis } from "../packages/server/src/databases/redis.ts";
import { createMysql, MYSQL_SERVERS } from "../packages/server/src/test-mysql.ts";
import { createPostgres, hasPostgres, hasPostgresPort } from "../packages/server/src/test-postgres.ts";
import { createRedis, REDIS_SERVERS } from "../packages/server/src/test-redis.ts";
import { expect, holdAnswers, test, Workbench } from "./fixtures.ts";

const MAIN = "Main section";
const ENDLESS = "WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT max(i) FROM n";
const TABLES = ["app.db", "Tables", "posts", "users", "Indexes"];

/** Runs statements as another program would. */
function change(file: string, sql: string) {
  const db = new Database(file, { create: true });
  db.run(sql);
  db.close();
}

/** Drags the edge below the text of the query down by a number of pixels. */
async function resizeQuery(page: Page, distance: number) {
  const box = await page.getByRole("separator", { name: "Resize query" }).boundingBox();
  if (!box) throw new Error("the edge is not visible");
  await page.mouse.move(box.x + 100, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + distance, { steps: 5 });
  await page.mouse.up();
}

/** Finds and drives the data sources, and the query that shows in the main section. */
class Databases {
  constructor(
    private readonly page: Page,
    private readonly workbench: Workbench,
    /** The name of the data source, which is also that of its first tab. */
    private readonly name = "app.db",
  ) {}

  /** What shows in the tree, from top to bottom. */
  rows() {
    return this.page.getByRole("tree", { name: "Data sources" }).locator(".data-source-label");
  }

  row(name: string) {
    return this.rows().filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** Expects a data source to have this logo, and that to be there. */
  async expectLogo(source: string, name: string) {
    const logo = this.row(source).locator("img");
    await expect(logo).toHaveAttribute("src", `/api/icons/${name}`);
    await expect
      .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  }

  /** The text of the query that shows. */
  text(area: "Main section" | "Bottom panel" = MAIN) {
    return this.workbench.view(area).locator(".view-line");
  }

  editor(title = this.name) {
    return this.workbench.viewInput(MAIN, title);
  }

  results() {
    return this.page.getByRole("region", { name: "Results" });
  }

  cells() {
    return this.results().getByRole("cell");
  }

  suggestions() {
    return this.page.locator(".suggest-widget.visible .monaco-list-row .label-name");
  }

  runButton() {
    return this.results().getByRole("button", { name: "Run" });
  }

  addButton() {
    return this.page.getByRole("button", { name: "Add data source" });
  }

  /** The menu of that button. */
  kinds() {
    return this.page.getByRole("menu", { name: "Add data source" }).getByRole("menuitem");
  }

  /** Opens the modal to add a data source. */
  async add(kind: "SQLite" | "Postgres" | "MySQL / MariaDB" | "Redis / Valkey" = "SQLite") {
    await this.addButton().click();
    await this.kinds().filter({ hasText: kind }).click();
    const modal = this.page.getByRole("dialog", { name: "Add data source" });
    return {
      modal,
      pathInput: modal.getByRole("combobox", { name: "SQLite file" }),
      urlInput: modal.getByRole("textbox", { name: `${kind} URL` }),
    };
  }

  /** Shows the data sources, and opens the one that all tests have. */
  async open() {
    await this.page.getByRole("button", { name: "Data Sources", exact: true }).click();
    const { pathInput } = await this.add();
    await pathInput.fill("app.db");
    await pathInput.press("Enter");
    await expect(this.editor()).toBeFocused();
  }

  /** Puts another text in the place of the one that is there. */
  async write(text: string) {
    await this.editor().focus();
    await this.page.keyboard.press("Control+a");
    await this.page.keyboard.insertText(text);
    await this.page.keyboard.press("Escape");
  }

  async run(text: string) {
    await this.write(text);
    await this.page.keyboard.press("Control+Enter");
  }

  async pickFromMenu(source: string, item: string) {
    await this.row(source).click({ button: "right" });
    await this.page.getByRole("menu", { name: source }).getByRole("menuitem", { name: item }).click();
  }
}

let file: string;
let databases: Databases;

test.beforeEach(async ({ page, repository, workbench }) => {
  file = join(repository, "app.db");
  change(
    file,
    `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, joined TEXT);
     CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT, body TEXT);
     CREATE INDEX by_title ON posts (title);
     INSERT INTO users (name, joined) VALUES ('Ada', '2026-01-02T03:04:05Z'), ('Grace', NULL);`,
  );
  databases = new Databases(page, workbench);
  await workbench.open();
});

test("a click on a database in the worktree adds it to the data sources, once, and shows it", async ({
  page,
  repository,
  workbench,
}) => {
  writeFileSync(join(repository, "Thumbs.db"), "only the name is that of a database");
  const files = page.getByRole("tree", { name: "Files" });
  await files.getByText("app.db").click();
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db"]);
  await expect(databases.runButton()).toBeVisible();
  await expect(files.getByRole("treeitem", { name: "app.db" })).toHaveAttribute("aria-selected", "true");

  await files.getByText("Thumbs.db").click();
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "Thumbs.db"]);
  await expect(workbench.viewInput(MAIN, "Thumbs.db")).toBeAttached();
  await files.getByText("app.db").click();
  await expect(workbench.tabs(MAIN).nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(workbench.tabs(MAIN)).toHaveCount(2);

  await page.getByRole("button", { name: "Data Sources", exact: true }).click();
  await expect(databases.rows()).toHaveText(TABLES);
  // The tab can be closed, and opened from there.
  await workbench.tabs(MAIN).nth(0).click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveText(["Thumbs.db"]);
  await databases.row("app.db").click();
  await expect(workbench.tabs(MAIN)).toHaveText(["Thumbs.db", "app.db"]);
});

test("the data sources are on the right, above the forwarded ports, and can go to the other side", async ({
  page,
  workbench,
}) => {
  expect(await workbench.iconNames("left")).toEqual(["Worktree", "Search"]);
  expect(await workbench.iconNames("right")).toEqual(["Data Sources", "Port Forwarding"]);
  // It is what the panel has at first, also if it opens in another way.
  await workbench.handle("Right panel").press("Enter");
  await expect(workbench.panel("Right panel")).toContainText("Data Sources");
  await workbench.icons("right").first().click();
  await expect(workbench.panel("Right panel")).toHaveCount(0);
  await databases.open();

  await workbench.dragIcon(["right", 0], ["left", 0]);
  await page.mouse.up();
  await expect.poll(() => workbench.iconNames("left")).toEqual(["Data Sources", "Worktree", "Search"]);
  const panel = workbench.panel("Left panel");
  await expect(panel.getByRole("button", { name: "Add data source" })).toBeVisible();
  await expect(panel.getByRole("tree", { name: "Data sources" })).toBeVisible();
  await expect(databases.rows()).toHaveText(TABLES);
});

test("a data source is added by the path of its file, which is suggested", async ({
  page,
  root,
  workbench,
}) => {
  await page.getByRole("button", { name: "Data Sources", exact: true }).click();
  await expect(databases.rows()).toHaveCount(0);
  const { modal, pathInput } = await databases.add();
  await expect(pathInput).toBeFocused();
  await pathInput.fill("nope.db");
  await pathInput.press("Enter");
  await expect(modal).toContainText("There is no file");
  await pathInput.fill("ap");
  const options = page.getByRole("listbox", { name: "SQLite file" }).getByRole("option");
  await expect(options).toHaveText(["app.db"]);
  await options.click();
  await expect(pathInput).toHaveValue("app.db");
  await pathInput.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(databases.editor()).toBeFocused();
  await expect(databases.rows()).toHaveText(TABLES);
  await databases.expectLogo("app.db", "file_type_sqlite");

  change(join(root, "other.db"), "CREATE TABLE elsewhere (a)");
  const { pathInput: other } = await databases.add();
  await other.fill(join(root, "other.db"));
  await other.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "other.db"]);
  await expect(databases.rows()).toHaveText([...TABLES, "other.db", "Tables", "elsewhere"]);

  const { modal: cancelled } = await databases.add();
  await page.keyboard.press("Escape");
  await expect(cancelled).toHaveCount(0);
  await expect(databases.addButton()).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(databases.kinds()).toHaveText(["SQLite", "Postgres", "MySQL / MariaDB", "Redis / Valkey"]);
  await expect(page.getByRole("menu", { name: "Add data source" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(databases.kinds()).toHaveCount(0);
  await expect(databases.addButton()).toBeFocused();
});

test("the tree has what is in the database, as it is after a query or a refresh", async ({
  context,
  page,
}) => {
  await databases.open();
  await databases.row("users").click();
  const withColumns = [
    "app.db",
    "Tables",
    "posts",
    "users",
    "idINTEGER",
    "nameTEXT",
    "joinedTEXT",
    "Indexes",
  ];
  await expect(databases.rows()).toHaveText(withColumns);
  await databases.row("Indexes").click();
  await expect(databases.rows()).toHaveText([...withColumns, "by_titleposts"]);
  await databases.row("Tables").click();
  await expect(databases.rows()).toHaveText(["app.db", "Tables", "Indexes", "by_titleposts"]);

  const other = new Workbench(await context.newPage());
  await other.open();
  const others = new Databases(context.pages()[1] ?? page, other);
  // Both have the same session, so the panel shows the same.
  await expect(others.rows()).toHaveText(["app.db", "Tables", "Indexes", "by_titleposts"]);
  await databases.run("DROP INDEX by_title; CREATE VIEW names AS SELECT name FROM users");
  for (const window of [databases, others]) {
    await expect(window.rows()).toHaveText(["app.db", "Tables", "Views"]);
  }

  change(file, "DROP VIEW names");
  await databases.pickFromMenu("app.db", "Refresh");
  await expect(databases.rows()).toHaveText(["app.db", "Tables"]);
  rmSync(file);
  await databases.pickFromMenu("app.db", "Refresh");
  await expect(databases.rows()).toHaveText(["app.db", `There is no file '${file}'`]);
});

test("a data source that was not added in the page is closed at first, and stays open once it is opened", async ({
  page,
  root,
}) => {
  await databases.open();
  const other = join(root, "other.db");
  change(other, "CREATE TABLE elsewhere (a)");
  // As the justfile adds the test datasets.
  const db = new Database(join(root, "test.sqlite"));
  db.run(
    `INSERT INTO data_sources (workspace_id, kind, name, options)
     SELECT id, 'sqlite', 'other.db', json_object('file', ?) FROM workspaces`,
    [other],
  );
  db.close();
  await page.reload();
  await expect(databases.rows()).toHaveText([...TABLES, "other.db"]);
  await databases.row("other.db").click();
  const opened = [...TABLES, "other.db", "Tables", "elsewhere"];
  await expect(databases.rows()).toHaveText(opened);
  await page.reload();
  await expect(databases.rows()).toHaveText(opened);
});

test("the arrow keys go through the tree, and Enter shows a data source", async ({ page, workbench }) => {
  await databases.open();
  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  const tree = page.getByRole("tree", { name: "Data sources" });
  await tree.getByRole("treeitem").first().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(databases.rows()).toHaveText(["app.db"]);
  await page.keyboard.press("ArrowRight");
  await expect(databases.rows()).toHaveText(TABLES);
  await page.keyboard.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db"]);
  await expect(databases.rows()).toHaveText(TABLES);
});

test("the results of another query start from the top, and those of the same one stay where they are", async ({
  page,
}) => {
  const count = (from: number) =>
    `WITH RECURSIVE n (i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n LIMIT 200) SELECT i FROM n`;
  await databases.open();
  await databases.run(count(1));
  const first = databases.cells().first();
  await expect(first).toHaveText("1");
  await databases.cells().last().scrollIntoViewIfNeeded();
  await expect(first).not.toBeInViewport();
  const answer = page.waitForResponse(/\/query$/);
  await page.keyboard.press("Control+Enter");
  await answer;
  await expect(databases.cells().last()).toBeInViewport();
  await databases.run(count(2));
  await expect(first).toHaveText("2");
  await expect(first).toBeInViewport();
});

test("a double click on a table shows its rows, in the place of the query that was there", async ({
  page,
  workbench,
}) => {
  change(
    file,
    `CREATE TABLE "order" (number);
     WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 101) INSERT INTO "order" SELECT i FROM n;
     CREATE VIEW names AS SELECT name FROM users;`,
  );
  await databases.open();
  const rows = ["app.db", "Tables", "order", "posts", "users", "Views", "Indexes"];
  await expect(databases.rows()).toHaveText(rows);
  await databases.write("SELECT 'mine'");
  await databases.row("users").dblclick();
  await expect(databases.text()).toHaveText("SELECT * FROM users LIMIT 100");
  await expect(databases.cells()).toHaveText(["1", "Ada", "2026-01-02T03:04:05Z", "2", "Grace", "NULL"]);
  // The columns do not stay open because of it.
  await expect(databases.rows()).toHaveText(rows);

  await databases.row("order").dblclick();
  await expect(databases.text()).toHaveText('SELECT * FROM "order" LIMIT 100');
  await expect(databases.results().getByRole("status")).toHaveText(/^100 rows /);
  await databases.row("Views").click();
  await databases.row("names").dblclick();
  await expect(databases.text()).toHaveText("SELECT * FROM names LIMIT 100");
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);

  await databases.editor().focus();
  await page.keyboard.press("Control+z");
  await expect(databases.text()).not.toHaveText("SELECT * FROM names LIMIT 100");
  for (let i = 0; i < 5; i++) await page.keyboard.press("Control+z");
  await expect(databases.text()).toHaveText("");

  // One that still runs makes way for it.
  await databases.run(ENDLESS);
  await expect(databases.results().getByRole("button", { name: "Stop" })).toBeVisible();
  await databases.row("users").dblclick();
  await expect(databases.cells()).toHaveCount(6);
  await expect(databases.results().getByRole("alert")).toHaveCount(0);

  // Without a tab, it opens a new one. Nobody wrote what was in the other, so that closes without asking.
  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await databases.row("names").dblclick();
  await expect(databases.text()).toHaveText("SELECT * FROM names LIMIT 100");
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);
});

test("a double click on a table takes the place of what another window wrote behind the tab", async ({
  context,
  page,
  workbench,
}) => {
  await databases.open();
  await databases.write("SELECT 1");
  await workbench.addBuffer();
  const other = new Workbench(await context.newPage());
  await other.open();
  await other.tabs(MAIN).first().click();
  const others = new Databases(context.pages()[1] ?? page, other);
  await expect(others.text()).toHaveText("SELECT 1");
  await others.editor().focus();
  await context.pages()[1]?.keyboard.press("Control+End");
  await context.pages()[1]?.keyboard.type(", 2, 3");
  await expect(others.text()).toHaveText("SELECT 1, 2, 3");

  await page.bringToFront();
  await workbench.tabs(MAIN).last().click();
  await databases.row("users").dblclick();
  for (const window of [databases, others]) {
    await expect(window.text()).toHaveText("SELECT * FROM users LIMIT 100");
  }
  // Only the window where it was has the rows.
  await expect(databases.cells()).toHaveCount(6);
  await expect(others.cells()).toHaveCount(0);
});

test("the menu of a data source opens a new query each time, with a text and results of its own", async ({
  page,
  workbench,
}) => {
  await databases.open();
  await databases.run("SELECT 'one'");
  await expect(databases.cells()).toHaveText(["one"]);
  await databases.row("app.db").click({ button: "right" });
  const items = page.getByRole("menu", { name: "app.db" }).getByRole("menuitem");
  await expect(items).toHaveText(["New Query", "Refresh", "Rename", "Remove"]);
  await items.first().click();
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "app.db 2"]);
  await expect(databases.editor("app.db 2")).toBeFocused();
  await expect(databases.text()).toHaveText("");
  await expect(databases.cells()).toHaveCount(0);
  await databases.pickFromMenu("app.db", "New Query");
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "app.db 2", "app.db 3"]);
  await expect(databases.editor("app.db 3")).toBeFocused();
  await page.keyboard.insertText("SELECT 'three'");
  await page.keyboard.press("Control+Enter");
  await expect(databases.cells()).toHaveText(["three"]);
  // Only this one gets more room.
  await resizeQuery(page, 60);
  const readHeight = async () =>
    (await workbench.view(MAIN).locator(".file-view").boundingBox())?.height ?? 0;
  await expect.poll(readHeight).toBeGreaterThan(80);

  await workbench.tabs(MAIN).first().click();
  await expect(databases.text()).toHaveText("SELECT 'one'");
  await expect(databases.cells()).toHaveText(["one"]);
  await expect.poll(readHeight).toBe(32);
  // The number is free again once its tab is gone.
  await workbench.tabs(MAIN).nth(1).click({ button: "middle" });
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "app.db 3"]);
  await databases.pickFromMenu("app.db", "New Query");
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db", "app.db 3", "app.db 2"]);
  await expect(databases.text()).toHaveText("");
});

test("a table shows its rows in the query that shows, or in the one that had the focus last", async ({
  page,
  workbench,
}) => {
  const users = "SELECT * FROM users LIMIT 100";
  const posts = "SELECT * FROM posts LIMIT 100";
  await databases.open();
  await databases.pickFromMenu("app.db", "New Query");
  await databases.pickFromMenu("app.db", "New Query");
  await expect(databases.editor("app.db 3")).toBeFocused();
  // The one that shows, although it is not the last one that opened.
  await workbench.tabs(MAIN).nth(1).click();
  await expect(databases.editor("app.db 2")).toBeFocused();
  await databases.row("users").dblclick();
  await expect(databases.text()).toHaveText(users);
  await expect(workbench.tabs(MAIN).nth(1)).toHaveAttribute("aria-selected", "true");

  // None of them shows, also after a reload.
  await workbench.addBuffer();
  await page.reload();
  await expect(workbench.tabs(MAIN).nth(3)).toHaveAttribute("aria-selected", "true");
  await databases.row("posts").dblclick();
  await expect(workbench.tabs(MAIN).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(databases.text()).toHaveText(posts);

  // Two of them show.
  await workbench.dragTabOver(MAIN, 0, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveText([/app\.db|bash/, /app\.db|bash/]);
  await expect(databases.text("Bottom panel")).toHaveText("");
  await databases.row("users").dblclick();
  await expect(databases.text("Bottom panel")).toHaveText(users);
  await expect(databases.text()).toHaveText(posts);
  // The results have nothing that takes the focus, but this is where the user is then.
  await workbench.view(MAIN).getByRole("region", { name: "Results" }).click();
  await databases.row("app.db").click();
  await expect(databases.text("Bottom panel")).toHaveText(users);
  await databases.row("users").dblclick();
  await expect(databases.text()).toHaveText(users);
  await databases.row("posts").dblclick();
  await expect(databases.text()).toHaveText(posts);
  await expect(databases.text("Bottom panel")).toHaveText(users);
  await expect(workbench.tabs(MAIN)).toHaveCount(3);
});

test("a query stays where its tab is when a table shows its rows there, and a closed panel opens", async ({
  page,
  workbench,
}) => {
  await databases.open();
  await workbench.dragTabOver(MAIN, 0, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
  await expect(databases.row("app.db")).toHaveAttribute("data-selected", "true");
  await workbench.closeButton("Bottom panel").click();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(0);
  await databases.row("users").dblclick();
  await expect(databases.text("Bottom panel")).toHaveText("SELECT * FROM users LIMIT 100");
  await expect(databases.cells()).toHaveCount(6);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);

  // On a side, it is an icon that looks like a query and not like the data sources.
  await databases.pickFromMenu("app.db", "New Query");
  await workbench.dragTabToIcon([MAIN, 0], ["left", 0]);
  await page.mouse.up();
  await expect.poll(() => workbench.iconNames("left")).toEqual(["app.db 2 (Query)", "Worktree", "Search"]);
  await expect(workbench.icons("left").first().locator("svg")).toHaveClass(/icon-database-search/);
  await expect(workbench.icons("right").first().locator("svg")).toHaveClass(/icon-database(?!-)/);
  const panel = workbench.panel("Left panel");
  await expect(panel.locator(".view-line")).toHaveText("");
  await workbench.icons("left").first().click();
  await expect(panel).toHaveCount(0);
  await workbench.closeButton("Bottom panel").click();
  await databases.row("posts").dblclick();
  await expect(panel.locator(".view-lines")).toHaveText("SELECT * FROM posts LIMIT 100");
  await expect(workbench.tabs("Bottom panel")).toHaveCount(0);
});

test("a query that someone wrote only closes once that is confirmed", async ({ page, workbench }) => {
  await databases.open();
  await databases.run("SELECT 1");
  await expect(databases.cells()).toHaveText(["1"]);
  const modal = workbench.closeTabModal("app.db");
  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await expect(modal).toContainText("Its query will be lost");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(databases.text()).toHaveText("SELECT 1");
  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await modal.getByRole("button", { name: "Close tab" }).click();
  await expect(workbench.tabs(MAIN)).toHaveCount(0);

  await databases.row("app.db").click();
  await expect(workbench.tabs(MAIN)).toHaveText(["app.db"]);
  await expect(databases.editor()).toBeAttached();
  await expect(databases.text()).toHaveText("");
  // This one is empty, and the next has only what a table puts there.
  for (const table of [undefined, "users"]) {
    if (table) await databases.row(table).dblclick();
    if (table) await expect(databases.cells()).toHaveCount(6);
    await workbench.tabs(MAIN).first().click({ button: "middle" });
    await expect(workbench.tabs(MAIN)).toHaveCount(0);
  }

  await databases.row("users").dblclick();
  await expect(databases.cells()).toHaveCount(6);
  await databases.editor().focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("-- ");
  await workbench.tabs(MAIN).first().click({ button: "middle" });
  await expect(modal).toBeVisible();
});

test("a query shows its rows, or how many it has changed", async ({ page }) => {
  await databases.open();
  await databases.run("SELECT id, name, joined FROM users");
  await expect(databases.results().getByRole("columnheader")).toHaveText(["id", "name", "joined"]);
  // What looks like a date is still the text that it is.
  await expect(databases.cells()).toHaveText(["1", "Ada", "2026-01-02T03:04:05Z", "2", "Grace", "NULL"]);
  await expect(databases.results().getByRole("status")).toHaveText(/^2 rows · \d+ ms$/);

  await databases.write("UPDATE users SET name = 'Joan'");
  await databases.runButton().click();
  await expect(databases.results().getByRole("status")).toHaveText(/^2 rows changed · \d+ ms$/);
  await expect(databases.cells()).toHaveCount(0);

  await databases.run("SELECT 1 AS a; SELECT 2 AS a, 3 AS a");
  await expect(databases.results().getByRole("table")).toHaveCount(2);
  await expect(databases.cells()).toHaveText(["1", "2", "3"]);

  // Only what is selected runs, if there is something.
  await databases.write("SELECT 4 AS a, nope");
  await page.keyboard.press("Home");
  for (const _ of "SELECT 4 AS a") await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Control+Enter");
  await expect(databases.cells()).toHaveText(["4"]);
});

test("a cell shows all of a long text once it is clicked", async () => {
  await databases.open();
  await databases.run(`SELECT '${"many words ".repeat(20)}', 'short'`);
  const cell = databases.cells().first();
  const readHeight = async () => (await cell.boundingBox())?.height ?? 0;
  const before = await readHeight();
  expect(before).toBeLessThan(30);
  await cell.click();
  await expect.poll(readHeight).toBeGreaterThan(before * 2);
  await databases.cells().last().click();
  await expect.poll(readHeight).toBe(before);
});

test("a query that fails says why, and one that takes long can be stopped", async () => {
  await databases.open();
  await databases.run("SELECT 1 AS a; SELECT * FORM users");
  const results = databases.results();
  await expect(results.getByRole("alert")).toHaveText('near "FORM": syntax error');
  await expect(databases.cells()).toHaveText(["1"]);

  await databases.run(ENDLESS);
  await results.getByRole("button", { name: "Stop" }).click();
  await expect(results.getByRole("alert")).toHaveText("The query was stopped");
  await databases.run("SELECT 2 AS a");
  await expect(databases.cells()).toHaveText(["2"]);
  await expect(results.getByRole("alert")).toHaveCount(0);
});

test("a query can be stopped while its answer arrives", async ({ page }) => {
  await holdAnswers(page, "/query");
  await page.reload();
  await databases.open();
  const answer = page.waitForResponse("**/query");
  await databases.run("SELECT 1 AS a");
  await answer;
  await databases.results().getByRole("button", { name: "Stop" }).click();
  await expect(databases.results().getByRole("alert")).toHaveText("The query was stopped");
});

test("the suggestions are what is in the database", async ({ page }) => {
  await databases.open();
  await page.keyboard.type("SELECT * FROM ");
  await expect(databases.suggestions()).toHaveText(["posts", "users", "sqlite_schema"]);
  await page.keyboard.type("us");
  await expect(databases.suggestions()).toHaveText(["users"]);
  await page.keyboard.press("Enter");
  await page.keyboard.type(" u WHERE u.");
  await expect(databases.suggestions()).toHaveText(["id", "name", "joined"]);
  await page.keyboard.type("na");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" = 'Ada'");
  await page.keyboard.press("Control+Enter");
  await expect(databases.cells()).toHaveText(["1", "Ada", "2026-01-02T03:04:05Z"]);

  await databases.run("CREATE TABLE later (a)");
  await expect(databases.row("later")).toBeVisible();
  await databases.write("");
  await page.keyboard.type("SELECT * FROM la");
  await expect(databases.suggestions()).toHaveText(["later"]);
});

test("the text of a query is the same in every window, and its results stay behind another tab", async ({
  context,
  page,
  workbench,
}) => {
  await databases.open();
  await databases.run("SELECT name FROM users");
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);
  await workbench.addBuffer();
  await expect(databases.results()).toHaveCount(0);
  await workbench.tabs(MAIN).first().click();
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);

  const other = new Workbench(await context.newPage());
  await other.open();
  await expect(other.view(MAIN).locator(".view-line")).toHaveText("SELECT name FROM users");
  await other.viewInput(MAIN, "app.db").focus();
  await context.pages()[1]?.keyboard.press("Control+End");
  await context.pages()[1]?.keyboard.type(" -- all");
  await expect(databases.text()).toHaveText("SELECT name FROM users -- all");
  await page.reload();
  await expect(databases.text()).toHaveText("SELECT name FROM users -- all");
});

test("the text of the query can be resized, also for other windows and after a reload", async ({
  context,
  page,
  workbench,
}) => {
  await databases.open();
  const readHeight = async (from: Workbench) => {
    const box = await from.view(MAIN).locator(".file-view").boundingBox();
    return Math.round(box?.height ?? 0);
  };
  // It has one line at first.
  await expect.poll(() => readHeight(workbench)).toBe(32);
  const other = new Workbench(await context.newPage());
  await other.open();
  await page.bringToFront();

  await resizeQuery(page, 68);
  await expect.poll(() => readHeight(workbench)).toBe(100);
  await expect.poll(() => readHeight(other)).toBe(100);
  await page.reload();
  await expect.poll(() => readHeight(workbench)).toBe(100);
  await page.getByRole("separator", { name: "Resize query" }).dblclick();
  await expect.poll(() => readHeight(workbench)).toBe(32);

  // With larger text, there still is one line.
  const { modal, fontSizeInput } = await workbench.openPreferences();
  await fontSizeInput("Editor").fill("28");
  await fontSizeInput("Editor").press("Enter");
  await expect.poll(() => readHeight(workbench)).toBe(52);
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("the results have room in the bottom panel too, where the text makes way", async ({
  page,
  workbench,
}) => {
  await databases.open();
  await databases.run("SELECT name FROM users");
  await resizeQuery(page, 168);
  await workbench.dragTabOver("Main section", 0, 0);
  await page.mouse.up();
  await expect(workbench.tabs("Bottom panel")).toHaveCount(2);
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);
  await expect.poll(async () => (await databases.results().boundingBox())?.height).toBe(80);
  await expect(databases.cells().first()).toBeInViewport({ ratio: 1 });
});

test("a data source can be renamed, and removed with its queries", async ({ page, workbench }) => {
  await databases.open();
  await databases.write("SELECT 1");
  await databases.pickFromMenu("app.db", "Rename");
  await page.getByRole("textbox", { name: "Data source name" }).fill("Main data");
  await page.keyboard.press("Enter");
  await expect(databases.rows().first()).toHaveText("Main data");
  await expect(workbench.tabs(MAIN)).toHaveText(["Main data"]);
  await expect(page.getByRole("treeitem", { name: "Main data" })).toBeFocused();
  // The name of a tab is only for its own query, until it is empty.
  await databases.pickFromMenu("Main data", "New Query");
  await expect(workbench.tabs(MAIN)).toHaveText(["Main data", "Main data 2"]);
  await workbench.renameTab(MAIN, 1, "Mine");
  await expect(workbench.tabs(MAIN)).toHaveText(["Main data", "Mine"]);
  await expect(databases.rows().first()).toHaveText("Main data");
  await databases.pickFromMenu("Main data", "Rename");
  await page.getByRole("textbox", { name: "Data source name" }).fill("Data");
  await page.keyboard.press("Enter");
  await expect(workbench.tabs(MAIN)).toHaveText(["Data", "Mine"]);
  await workbench.renameTab(MAIN, 1, "");
  await expect(workbench.tabs(MAIN)).toHaveText(["Data", "Data 2"]);

  const modal = page.getByRole("dialog", { name: "Remove Data?" });
  await databases.pickFromMenu("Data", "Remove");
  await modal.getByRole("button", { name: "Cancel" }).click();
  await expect(databases.rows().first()).toHaveText("Data");
  await databases.pickFromMenu("Data", "Remove");
  await modal.getByRole("button", { name: "Remove" }).click();
  await expect(databases.rows()).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);

  // It is another one now, and the database is still there.
  const { pathInput } = await databases.add();
  await pathInput.fill("app.db");
  await pathInput.press("Enter");
  await expect(databases.editor()).toBeFocused();
  await expect(workbench.view(MAIN).locator(".view-line")).toHaveText("");
  await expect(databases.rows()).toHaveText(TABLES);
});

test("the sessions have the same data sources, each with its own data, query and results", async ({
  page,
  root,
  workbench,
}) => {
  await databases.open();
  await databases.run("SELECT name FROM users");
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);

  await workbench.addSession("other");
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
  await page.getByRole("button", { name: "Data Sources", exact: true }).click();
  const otherFile = join(root, "config/mp-dev/worktrees/e2e-other/app.db");
  // It was added in the other one.
  await expect(databases.rows()).toHaveText(["app.db"]);
  await databases.row("app.db").locator(".data-source-chevron").click();
  await expect(databases.rows()).toHaveText(["app.db", `There is no file '${otherFile}'`]);
  copyFileSync(file, otherFile);
  change(otherFile, "DROP TABLE posts; UPDATE users SET name = 'Joan'");
  await databases.row("app.db").click();
  const others = ["app.db", "Tables", "users"];
  await expect(databases.rows()).toHaveText(others);
  await expect(databases.editor()).toBeAttached();
  await expect(databases.text()).toHaveText("");
  await databases.row("users").dblclick();
  await expect(databases.cells()).toHaveText(["1", "Joan", "2026-01-02T03:04:05Z", "2", "Joan", "NULL"]);

  await workbench.sessions().first().click();
  await expect(databases.rows()).toHaveText(TABLES);
  await expect(databases.text()).toHaveText("SELECT name FROM users");
  await expect(databases.cells()).toHaveText(["Ada", "Grace"]);
  await databases.pickFromMenu("app.db", "Rename");
  await page.getByRole("textbox", { name: "Data source name" }).fill("Main data");
  await page.keyboard.press("Enter");

  await workbench.sessions().last().click();
  await expect(databases.rows()).toHaveText(["Main data", ...others.slice(1)]);
  await expect(workbench.tabs(MAIN)).toHaveText(["Main data"]);
  await databases.pickFromMenu("Main data", "Remove");
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(databases.rows()).toHaveCount(0);
  await workbench.sessions().first().click();
  await expect(workbench.sessions().first()).toHaveAttribute("aria-pressed", "true");
  await expect(databases.rows()).toHaveCount(0);
  await expect(workbench.tabs(MAIN)).toHaveCount(0);
});

test.describe("a Postgres database", () => {
  test.skip(!hasPostgres, "there is no TEST_POSTGRES_URL");

  let database: Awaited<ReturnType<typeof createPostgres>>;
  let tree: string[];
  test.beforeAll(async () => {
    database = await createPostgres();
    tree = [database.name, "public", "Tables", "users", "Views", "Indexes", "sales"];
    await database.sql
      .unsafe(
        `CREATE TABLE users (id serial PRIMARY KEY, "fullName" varchar(80), joined timestamptz);
         INSERT INTO users ("fullName") VALUES ('Ada'), ('Grace');
         CREATE VIEW names AS SELECT "fullName" FROM users;
         CREATE SCHEMA sales;
         CREATE TABLE sales."orderItems" (id bigint, price numeric(10, 2), paid boolean);
         INSERT INTO sales."orderItems" VALUES (1, 1.50, true);`,
      )
      .simple();
  });
  test.afterAll(() => database?.drop());

  test.beforeEach(({ page, workbench }) => {
    databases = new Databases(page, workbench, database.name);
  });

  /** Adds it with the modal, and waits until its query shows. */
  async function addPostgres(page: Page, url = database.url) {
    await page.getByRole("button", { name: "Data Sources", exact: true }).click();
    const { urlInput } = await databases.add("Postgres");
    await urlInput.fill(url);
    await urlInput.press("Enter");
    await expect(databases.editor()).toBeFocused();
  }

  test("is added by its URL, and shows its schemas", async ({ page, workbench }) => {
    await page.getByRole("button", { name: "Data Sources", exact: true }).click();
    const { modal, pathInput, urlInput } = await databases.add("Postgres");
    await expect(urlInput).toBeFocused();
    await expect(pathInput).toHaveCount(0);
    await urlInput.fill("localhost");
    await urlInput.press("Enter");
    await expect(modal).toContainText("Enter a URL like postgres://");
    await expect(urlInput).toBeFocused();
    await urlInput.fill(database.url.replace(database.name, "mp_dev_nope"));
    await urlInput.press("Enter");
    await expect(modal).toContainText('database "mp_dev_nope" does not exist');
    await urlInput.fill(database.url);
    await modal.getByRole("button", { name: "Add" }).click();
    await expect(modal).toHaveCount(0);
    await expect(workbench.tabs(MAIN)).toHaveText([database.name]);
    await expect(databases.rows()).toHaveText(tree);
    await databases.expectLogo(database.name, "file_type_pgsql");

    await databases.row("users").click();
    const columns = ["idinteger", "fullNamevarchar(80)", "joinedtimestamptz"];
    await expect(databases.rows()).toHaveText([...tree.slice(0, 4), ...columns, ...tree.slice(4)]);
    await databases.row(database.name).getByText(database.name).hover();
    await expect(page.getByRole("tooltip")).toHaveText(postgres.describe(database.options));
  });

  test("keeps what was in it while its server is offline", async ({ page }) => {
    test.skip(!hasPostgresPort, "the server has no port");
    const sockets = new Set<Socket>();
    const proxy = createServer((socket) => {
      const server = connect(database.options.port, database.options.host);
      for (const [from, to] of [
        [socket, server],
        [server, socket],
      ] as const) {
        sockets.add(from);
        from.on("error", () => {}).on("close", () => to.destroy());
        from.pipe(to);
      }
    });
    const listen = (port: number) =>
      new Promise<void>((resolve) => void proxy.listen(port, "127.0.0.1", resolve));
    const goOffline = async () => {
      const closed = new Promise((resolve) => proxy.close(resolve));
      for (const socket of sockets) socket.destroy();
      await closed;
    };
    await listen(0);
    const { port } = proxy.address() as AddressInfo;
    const url = new URL(database.url);
    url.host = `127.0.0.1:${port}`;
    await addPostgres(page, url.href);
    await expect(databases.rows()).toHaveText(tree);

    await goOffline();
    const problem = databases.row(database.name).getByRole("img", { name: /^Failed to connect to / });
    await databases.pickFromMenu(database.name, "Refresh");
    await expect(problem).toBeVisible();
    await expect(databases.rows()).toHaveText(tree);
    await databases.editor().focus();
    await page.keyboard.type("SELECT * FROM us");
    await expect(databases.suggestions().first()).toHaveText("users");
    await problem.hover();
    await expect(page.getByRole("tooltip")).toHaveText(/^Failed to connect to /);

    await listen(port);
    await databases.pickFromMenu(database.name, "Refresh");
    await expect(problem).toHaveCount(0);
    await expect(databases.rows()).toHaveText(tree);
    await goOffline();
  });

  test("runs queries, and suggests what is in it", async ({ page }) => {
    await addPostgres(page);
    await databases.row("users").dblclick();
    await expect(databases.text()).toHaveText("SELECT * FROM users LIMIT 100");
    await expect(databases.cells()).toHaveText(["1", "Ada", "NULL", "2", "Grace", "NULL"]);
    await databases.row("sales").click();
    await databases.row("Tables").last().click();
    await databases.row("orderItems").dblclick();
    await expect(databases.text()).toHaveText('SELECT * FROM sales."orderItems" LIMIT 100');
    await expect(databases.cells()).toHaveText(["1", "1.50", "true"]);

    await databases.editor().focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("SELECT * FROM sal");
    await expect(databases.suggestions().first()).toHaveText("sales.orderItems");
    await page.keyboard.press("Enter");
    await expect(databases.text()).toHaveText('SELECT * FROM sales."orderItems"');

    await databases.run("SELECT nope FROM users");
    await expect(databases.results().getByRole("alert")).toHaveText('column "nope" does not exist');
    await databases.run("SELECT pg_sleep(60)");
    await databases.results().getByRole("button", { name: "Stop" }).click();
    await expect(databases.results().getByRole("alert")).toHaveText("The query was stopped");
    // It also does not go on in the database.
    const countRunning = async () => {
      const [row] = await database.sql`SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND query LIKE '%pg_sleep(60)%' AND pid <> pg_backend_pid()`;
      return row.count;
    };
    await expect.poll(countRunning).toBe(0);
    await databases.run("CREATE TABLE later (id int)");
    await expect(databases.row("later")).toBeVisible();
    await databases.run("DROP TABLE later");
    await expect(databases.row("later")).toHaveCount(0);
  });
});

for (const [name, server] of MYSQL_SERVERS) {
  test.describe(`a ${name} database`, () => {
    test.skip(!server, "there is no URL for one");

    let database: Awaited<ReturnType<typeof createMysql>>;
    let tree: string[];
    test.beforeAll(async () => {
      database = await createMysql(server);
      tree = [database.name, "Tables", "order", "users", "Views", "Indexes"];
      await database.sql
        .unsafe(
          `CREATE TABLE users (id int PRIMARY KEY, \`Full Name\` varchar(80), photo blob, KEY by_name (\`Full Name\`));
           INSERT INTO users VALUES (1, 'Ada', x'00ff'), (2, 'Grace', NULL);
           CREATE TABLE \`order\` (id int, price decimal(10, 2), KEY by_name (price));
           INSERT INTO \`order\` VALUES (1, 1.50);
           CREATE VIEW names AS SELECT \`Full Name\` FROM users;`,
        )
        .simple();
    });
    test.afterAll(() => database?.drop());

    test.beforeEach(({ page, workbench }) => {
      databases = new Databases(page, workbench, database.name);
    });

    test("is added by its URL, and runs queries", async ({ page, workbench }) => {
      await page.getByRole("button", { name: "Data Sources", exact: true }).click();
      const { modal, urlInput } = await databases.add("MySQL / MariaDB");
      await expect(urlInput).toBeFocused();
      await urlInput.fill("localhost");
      await urlInput.press("Enter");
      await expect(modal).toContainText("Enter a URL like mysql://");
      await urlInput.fill(database.url.replace(database.name, "mp_dev_nope"));
      await urlInput.press("Enter");
      await expect(modal).toContainText("Unknown database 'mp_dev_nope'");
      await urlInput.fill(database.url);
      await urlInput.press("Enter");
      await expect(databases.editor()).toBeFocused();
      await expect(workbench.tabs(MAIN)).toHaveText([database.name]);
      await expect(databases.rows()).toHaveText(tree);
      const logo = `file_type_${name.toLowerCase()}`;
      await databases.expectLogo(database.name, logo);
      // Nothing reads what is in it while it is closed.
      await databases.row(database.name).locator(".data-source-chevron").click();
      await expect(databases.rows()).toHaveText([database.name]);
      await page.reload();
      await databases.expectLogo(database.name, logo);
      await databases.row(database.name).locator(".data-source-chevron").click();
      await expect(databases.rows()).toHaveText(tree);
      await databases.row(database.name).getByText(database.name).hover();
      await expect(page.getByRole("tooltip")).toHaveText(mysql.describe(database.options));

      await databases.row("order").dblclick();
      await expect(databases.text()).toHaveText("SELECT * FROM `order` LIMIT 100");
      await expect(databases.cells()).toHaveText(["1", "1.50"]);
      await databases.row("users").dblclick();
      await expect(databases.cells()).toHaveText(["1", "Ada", "x'00ff'", "2", "Grace", "NULL"]);
      await databases.row("Indexes").click();
      await expect(databases.rows()).toHaveText([...tree, "by_nameorder", "by_nameusers"]);

      await databases.editor().focus();
      await page.keyboard.press("Control+a");
      await page.keyboard.type("SELECT * FROM users WHERE ful");
      await expect(databases.suggestions().first()).toHaveText("Full Name");
      await page.keyboard.press("Enter");
      await expect(databases.text()).toHaveText("SELECT * FROM users WHERE `Full Name`");

      await databases.run("SELECT nope FROM users");
      await expect(databases.results().getByRole("alert")).toContainText("Unknown column 'nope'");
      await databases.run("SELECT SLEEP(60)");
      await databases.results().getByRole("button", { name: "Stop" }).click();
      await expect(databases.results().getByRole("alert")).toHaveText("The query was stopped");
      // It also does not go on in the database.
      await expect.poll(() => database.countRunning("SELECT SLEEP(60)")).toBe(0);
      await databases.run("CREATE TABLE later (id int)");
      await expect(databases.row("later")).toBeVisible();
      await databases.run("DROP TABLE later");
      await expect(databases.row("later")).toHaveCount(0);
    });
  });
}

for (const [name, server] of REDIS_SERVERS) {
  test.describe(`a ${name} database`, () => {
    test.skip(!server, "there is no URL for one");

    let database: Awaited<ReturnType<typeof createRedis>>;
    let source: string;
    test.beforeAll(async () => {
      database = await createRedis(server);
      source = redis.name(database.options);
      const { client } = database;
      await client.send("HSET", ["user:1", "name", "Ada", "city", "London"]);
      await client.send("HSET", ["user:2", "name", "Grace"]);
      await client.send("SET", ["user:full name", "Ada Lovelace"]);
      await client.send("ZADD", ["scores", "1.5", "ada", "2", "grace"]);
    });
    test.afterAll(() => database?.drop());

    test.beforeEach(({ page, workbench }) => {
      databases = new Databases(page, workbench, source);
    });

    test("is added by its URL, and runs commands", async ({ page, workbench }) => {
      await page.getByRole("button", { name: "Data Sources", exact: true }).click();
      const { modal, urlInput } = await databases.add("Redis / Valkey");
      await expect(urlInput).toBeFocused();
      await urlInput.fill("localhost");
      await urlInput.press("Enter");
      await expect(modal).toContainText("Enter a URL like redis://");
      await urlInput.fill(database.url);
      await urlInput.press("Enter");
      await expect(databases.editor()).toBeFocused();
      await expect(workbench.tabs(MAIN)).toHaveText([source]);
      await expect(databases.rows()).toHaveText([source, "user:", "scoreszset"]);
      await databases.expectLogo(source, "file_type_redis");
      await databases.row(source).getByText(source).hover();
      await expect(page.getByRole("tooltip")).toHaveText(redis.describe(database.options));

      await databases.row("user:").dblclick();
      await expect(databases.text()).toHaveText("SCAN 0 MATCH user:* COUNT 1000000");
      await expect(databases.cells()).toHaveText([
        // A cell with a table, and then those in it.
        ...["user:1", /Ada.*London/, "name", "Ada", "city", "London"],
        ...["user:2", /Grace/, "name", "Grace"],
        ...["user:full name", "Ada Lovelace"],
      ]);
      await expect(databases.rows()).toHaveText([source, "user:", "scoreszset"]);
      await databases.row("scores").dblclick();
      await expect(databases.text()).toHaveText("ZRANGE scores 0 99 WITHSCORES");
      await expect(databases.cells()).toHaveText(["ada", "1.5", "grace", "2"]);

      await databases.run("GET scores");
      await expect(databases.results().getByRole("alert")).toContainText("WRONGTYPE");
      await databases.run("BLPOP nothing 0");
      await databases.results().getByRole("button", { name: "Stop" }).click();
      await expect(databases.results().getByRole("alert")).toHaveText("The query was stopped");
      await expect.poll(() => database.countRunning("BLPOP nothing 0")).toBe(0);
      await databases.run("SET later 1");
      await expect(databases.row("later")).toBeVisible();
      await databases.run("DEL later");
      await expect(databases.row("later")).toHaveCount(0);
    });

    test("suggests its commands and keys", async ({ page }) => {
      await page.getByRole("button", { name: "Data Sources", exact: true }).click();
      const { urlInput } = await databases.add("Redis / Valkey");
      await urlInput.fill(database.url);
      await urlInput.press("Enter");
      await expect(databases.row("scores")).toBeVisible();
      await databases.editor().focus();
      await page.keyboard.type("hgeta");
      await expect(databases.suggestions().first()).toHaveText("hgetall");
      await page.keyboard.press("Enter");
      await page.keyboard.type(" ");
      await expect(databases.suggestions()).toHaveText(["scores", "user:1", "user:2", "user:full name"]);
      await page.keyboard.type("user:2");
      await expect(databases.suggestions()).toHaveText(["user:2"]);
      await page.keyboard.press("Tab");
      await expect(databases.text()).toHaveText("hgetall user:2");
      await page.keyboard.press("Control+Enter");
      await expect(databases.cells()).toHaveText(["name", "Grace"]);

      await databases.write("GET ");
      await page.keyboard.type("ful");
      await expect(databases.suggestions()).toHaveText(["user:full name"]);
      await page.keyboard.press("Tab");
      await expect(databases.text()).toHaveText('GET "user:full name"');
    });
  });
}
