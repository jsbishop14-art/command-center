import { test, expect } from "@playwright/test";
import { signIn } from "./util";

// CC3 spec check 2: with stubbed calendars, events from all three calendars appear in the right
// person colours, plus a kanban card due today. Josh's board has a due-today card seeded in
// global-setup; the three calendars are connected and refreshed there.
test("Today shows events from all three calendars in their colours, plus a due card", async ({ page }) => {
  await signIn(page, "josh");
  await page.getByTestId("refresh").click(); // the tests before this one joined a calendar again
  await expect(page.getByTestId("today-card").locator(".src-dot.christine").first()).toBeVisible();

  const today = page.getByTestId("today-card");
  const from = await today.locator(".src-dot").evaluateAll((els) => els.map((e) => e.className.replace("src-dot ", "")));
  for (const k of ["josh_work", "josh_personal", "christine", "due"]) expect(from).toContain(k);
  const colours = await today.locator(".src-dot").evaluateAll((els) => els.map((e) => `${e.className} ${getComputedStyle(e).backgroundColor}`));
  expect(new Set(colours.map((c) => c.split(" ").slice(2).join(" "))).size).toBe(new Set(from).size); // one color each

  await expect(page.getByTestId("today-due").first()).toBeVisible();
  await expect(page.getByText("Call ES rep about pool order")).toBeVisible();
});
