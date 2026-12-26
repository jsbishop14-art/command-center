import { test, expect } from "@playwright/test";
import { signIn, LOGINS, nav, openSettings } from "./util";

// Spec check 1: each login signs in and reaches Home and Settings from the menus (no direct URL).
for (const who of ["josh", "christine"] as const) {
  test(`${who} signs in and reaches Home and Settings from the menu`, async ({ page }) => {
    await signIn(page, who);

    // Reach Settings by clicking the menu item.
    await openSettings(page);
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();

    // The signed-in name shows at the foot of the menu (Christine sees everything — same menu).
    await expect(page.getByText(LOGINS[who].display, { exact: true }).first()).toBeVisible();
  });
}

// Inverted from CC1, where a menu item could lead to "Coming in a later build": since CC20 every entry opens
// a screen that is built, and there is no Calendar entry, because the calendars are the week on Home.
test("nothing in the menu is still to be built", async ({ page }) => {
  await signIn(page, "josh");
  await expect(nav(page).getByRole("link", { name: "Calendar" })).toHaveCount(0);
  await expect(nav(page).locator('a[href^="/soon"]')).toHaveCount(0);
  const labels = await nav(page).locator("a").evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
  expect(labels.length).toBeGreaterThan(10); // the control: there is a menu
  for (const href of labels.filter((h) => h !== "/touch")) {
    await nav(page).locator(`a[href="${href}"]`).click();
    await page.waitForURL(`**${href}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});
