import { test, expect } from "@playwright/test";
import { signIn, at, openScreen, openSettings } from "./util";

// CC3 spec check 3: changing the zip in Settings changes the weather source request (stubbed). The
// stub derives the reading from the zip, so a new zip produces a new request and a new reading.
// Zip 33472 -> 79°, zip 90210 -> 72° (sum-of-digits stub). Restores 33472 at the end.
test("changing the saved zip changes the weather the next Refresh pulls", async ({ page }) => {
  await signIn(page, "josh");

  // Seeded Refresh used the default zip 33472.
  await expect(page.getByTestId("weather-temp")).toHaveText("79°");

  // Change the zip in Settings.
  await openSettings(page);
  await (await at(page, "zip-input")).fill("90210");
  await page.getByTestId("zip-form").getByRole("button", { name: "Save zip" }).click();
  await expect(page.getByTestId("zip-saved")).toBeVisible();

  // Refresh pulls a new reading for the new zip.
  await openScreen(page, "Home");
  await page.waitForURL("**/home");
  await page.getByTestId("refresh").click();
  await expect(page.getByTestId("weather-temp")).toHaveText("72°");

  // Restore the default zip for later tests.
  await openSettings(page);
  await (await at(page, "zip-input")).fill("33472");
  await page.getByTestId("zip-form").getByRole("button", { name: "Save zip" }).click();
  await expect(page.getByTestId("zip-saved")).toBeVisible();
  await openScreen(page, "Home");
  await page.waitForURL("**/home");
  await page.getByTestId("refresh").click();
  await expect(page.getByTestId("weather-temp")).toHaveText("79°");
});
