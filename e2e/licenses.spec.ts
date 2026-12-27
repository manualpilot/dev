import type { Page } from "@playwright/test";
import { expect, test, type Workbench } from "./fixtures.ts";

async function openLicenses(page: Page, workbench: Workbench) {
  await workbench.open();
  await workbench.menuButton("Help").click();
  await workbench.menuItems("Help").filter({ hasText: "Licenses" }).click();
  return page.getByRole("dialog", { name: "Licenses" });
}

test("the Help menu opens the licenses, which can be closed", async ({ page, workbench }) => {
  const modal = await openLicenses(page, workbench);
  const rows = modal.getByRole("heading", { level: 3 });
  await expect(rows.first()).toHaveText(/^Manualpilot Develop\s*MIT OR Apache-2\.0$/);
  await expect(rows.filter({ hasText: /^react \d/ })).toHaveCount(1);
  await expect(rows.filter({ hasText: /^Bun \d/ })).toHaveCount(1);

  await modal.getByRole("button", { name: "Close" }).click();
  await expect(modal).toHaveCount(0);
});

test("a license opens to show its text, and leaves the others open", async ({ page, workbench }) => {
  const modal = await openLicenses(page, workbench);
  const project = modal.getByRole("button", { name: /^Manualpilot Develop/ });
  const react = modal.getByRole("button", { name: /^react \d/ });
  await expect(project).toHaveAttribute("aria-expanded", "false");

  await project.click();
  await expect(modal).toContainText("Apache License");
  await expect(modal).toContainText("Copyright (c) 2026 Manualpilot");

  await react.click();
  await expect(modal).toContainText("Meta Platforms");
  await expect(project).toHaveAttribute("aria-expanded", "true");

  await project.click();
  await expect(modal).not.toContainText("Copyright (c) 2026 Manualpilot");
  await expect(react).toHaveAttribute("aria-expanded", "true");
});

test("the modal says so when the server does not send the licenses", async ({ page, workbench }) => {
  await page.route("**/api/licenses", (route) => route.abort());
  const modal = await openLicenses(page, workbench);
  await expect(modal.getByRole("alert")).toHaveText("The server did not send the licenses");
});
