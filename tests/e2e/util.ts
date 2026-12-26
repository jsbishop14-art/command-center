import { expect, type Locator, type Page } from "@playwright/test";

export const LOGINS = {
  josh: { username: "josh", password: "josh-dev-password", display: "Josh" },
  christine: { username: "christine", password: "christine-dev-password", display: "Christine" },
};

// Sign in through the app's own sign-in page (no direct URL to protected pages).
export async function signIn(page: Page, who: keyof typeof LOGINS) {
  const login = LOGINS[who];
  await page.goto("/signin");
  await page.getByLabel("Username").fill(login.username);
  await page.getByLabel("Password").fill(login.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/home");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(new RegExp(`^Good (morning|afternoon|evening), ${login.display}`)); // CC20: Home greets
}

// The menu (CC20): some screens are tabs under one entry, which carries the tab's own name when it is the
// only one left. Both helpers go only by what is on the page: the menu, and then the tabs.
const UNDER: Record<string, string> = Object.fromEntries(
  Object.entries({
    "Schedule and permits": ["Schedule", "Permits"],
    "Deals and contacts": ["Deals", "Contacts"],
    "Money and receipts": ["Money", "Receipts", "Statement audit"],
    Inbox: ["Awaiting reply"],
    "Texts and calls": ["Texts", "Missed calls", "Summary", "Phone lookup"],
    "Lists and reminders": ["Lists", "Reminders", "Packages", "Trips", "Handed over"],
  }).flatMap(([entry, tabs]) => tabs.map((t) => [t, entry])),
);
export const nav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const named = (within: Locator, name: string) => within.getByRole("link", { name: new RegExp(`^${name}\\s*\\d*$`) }); // a count may follow the name
const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
async function menu(page: Page) {
  if (narrow(page) && !(await nav(page).isVisible())) await page.getByTestId("phone-menu").click();
  await expect(nav(page)).toBeVisible();
}
// Opens a screen by clicking, as its owner would.
export async function openScreen(page: Page, name: string) {
  await menu(page);
  const entry = UNDER[name];
  const own = named(nav(page), name);
  const joined = entry ? named(nav(page), entry) : own;
  await expect(own.or(joined).first()).toBeVisible();
  if (await own.count()) return own.click();
  await joined.click();
  await named(page.getByTestId("screen-tabs"), name).click();
}
// The screen is in the menu, or is a tab under the entry it belongs to.
export async function hasScreen(page: Page, name: string, has = true) {
  await menu(page);
  const entry = UNDER[name];
  await expect(named(nav(page), "Home")).toBeVisible(); // the menu is there to be looked at
  if (!entry || (await named(nav(page), name).count())) return expect(named(nav(page), name)).toHaveCount(has ? 1 : 0);
  if (!(await named(nav(page), entry).count())) return expect(has, `${name} is in the menu`).toBe(false);
  const from = page.url();
  await named(nav(page), entry).click();
  const tabs = page.getByTestId("screen-tabs");
  if (has || (await tabs.waitFor({ timeout: 5000 }).then(() => true, () => false))) await expect(named(tabs, name)).toHaveCount(has ? 1 : 0);
  if (page.url() !== from) {
    await page.goBack();
    await page.waitForURL(from);
  }
}
export const noScreen = (page: Page, name: string) => hasScreen(page, name, false);

// Settings (CC20): one category shows at a time. `at` opens the one that holds this field or button, by its
// button in the list, and gives it back.
export async function openSettings(page: Page) {
  await openScreen(page, "Settings");
  await page.waitForURL("**/settings**");
  await expect(page.getByTestId("settings")).toBeVisible();
}
export async function at(page: Page, id: string | RegExp): Promise<Locator> {
  const it = page.getByTestId(id);
  await it.first().waitFor({ state: "attached" });
  if (!(await it.first().isVisible())) {
    const cat = await it.first().evaluate((el) => el.closest<HTMLElement>("[data-cat]")?.dataset.cat);
    if (cat) await page.getByTestId(`cat-${cat}`).click();
    if (!(await it.first().isVisible())) await page.locator("details.set-more", { has: it }).locator("summary").click();
  }
  return it;
}
export async function flip(page: Page, key: string, to: "On" | "Off") {
  await (await at(page, `switch-${key}`)).click();
  await expect(page.getByTestId(`state-${key}`)).toHaveText(to);
}
// What the form around this field said when it was saved.
export const said = (page: Page, id: string) => page.locator("form").filter({ has: page.getByTestId(id) }).getByRole("status");
