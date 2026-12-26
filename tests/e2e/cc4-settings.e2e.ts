import { test, expect } from "@playwright/test";
import { signIn, at, openSettings } from "./util";

// Settings → Inbox & email (handoff §2, §2.1, §8.7, spec §1): connect Gmail, set the intake
// address, edit template B, issue/revoke the iPhone Shortcut token. Runs last among the cc4 suite
// so re-issuing the Shortcut token here does not invalidate the token the route tests rely on.

test("josh: Inbox & email settings — intake address, template B, Gmail, Shortcut token", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);

  // Gmail was connected in global-setup.
  await expect(page.getByTestId("gmail-status")).toHaveText("Connected");

  // Intake address saves. Save is there only once something is changed.
  await at(page, "intake-input");
  await expect(page.getByTestId("intake-save")).toHaveCount(0);
  await (await at(page, "intake-input")).fill("josh+inbox@worthprop.com");
  await (await at(page, "intake-save")).click();
  await expect(page.getByTestId("intake-saved")).toBeVisible();
  await (await at(page, "intake-input")).fill("josh+notes@worthprop.com");
  await (await at(page, "intake-save")).click();
  await expect(page.getByTestId("intake-saved")).toBeVisible();

  // Template B must end at "Thanks," — an edit that does not is refused.
  await (await at(page, "template-input")).fill("Hi [first name], quick ping.");
  await (await at(page, "template-save")).click();
  await expect(page.locator("form").filter({ has: page.getByTestId("template-input") }).getByRole("alert")).toBeVisible();

  // A valid template saves.
  await (await at(page, "template-input")).fill("Hi [first name], just following up. Thanks,");
  await (await at(page, "template-save")).click();
  await expect(page.getByTestId("template-saved")).toBeVisible();

  // Re-issue the Shortcut token: the plaintext is shown once.
  await (await at(page, "shortcut-issue")).click();
  await expect(page.getByTestId("new-shortcut-token")).toBeVisible();
  await expect(page.getByTestId("shortcut-status")).toHaveText("Issued");

  // Revoke it: status drops to none.
  await (await at(page, "shortcut-revoke")).click();
  await expect(page.getByTestId("shortcut-status")).toHaveText("None");
});

test("josh: Gmail can be disconnected and reconnected", async ({ page }) => {
  await signIn(page, "josh");
  await openSettings(page);
  await expect(page.getByTestId("gmail-status")).toHaveText("Connected");
  await (await at(page, "gmail-disconnect")).click();
  await expect(page.getByTestId("gmail-status")).toHaveText("Not connected");
  // Restore the connection so later views that read Gmail state see it connected.
  await (await at(page, "gmail-connect")).click();
  await expect(page.getByTestId("gmail-status")).toHaveText("Connected");
});
