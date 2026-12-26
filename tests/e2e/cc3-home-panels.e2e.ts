import { test, expect } from "@playwright/test";
import { signIn } from "./util";

// Inverted from CC3, where Home was four panels each login could reorder and collapse. Since CC20 Home has one
// fixed order, the same for both logins and after a reload, and nothing on it to move or fold (docs/mockup/HomeNew).
for (const who of ["josh", "christine"] as const) {
  test(`${who}: Home has one fixed order, with nothing to move or collapse`, async ({ page }) => {
    await signIn(page, who);
    const order = () => page.locator('[data-testid="home"] .pills, [data-testid="today-card"], [data-testid="home"] .money-card, [data-testid="week-desktop"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.getAttribute("data-testid")));
    const drawn = ["Look at", "Today", "Money", "This week"];
    expect(await order()).toEqual(drawn);
    await expect(page.locator('[data-testid^="up-"], [data-testid^="down-"], [data-testid^="collapse-"]')).toHaveCount(0);
    await page.reload();
    expect(await order()).toEqual(drawn);
  });
}
