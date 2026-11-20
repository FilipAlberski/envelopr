import { devices, expect, type Page, test } from "@playwright/test";

const PASSWORD = "correct horse battery";
const shots = "e2e/.results/screenshots";

async function fillRegister(page: Page, name: string, email: string | null) {
  await page.getByLabel("Imię").fill(name);
  if (email) await page.getByLabel("Email").fill(email);
  await page.getByLabel("Hasło").fill(PASSWORD);
}

test("a couple sets up a shared budget with equal permissions", async ({ page, browser }) => {
  // 1. First run → setup screen → admin account.
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByText("Witaj w Envelopr")).toBeVisible();
  await page.screenshot({ path: `${shots}/01-setup.png` });
  await fillRegister(page, "Filip", "filip@example.com");
  await page.getByRole("button", { name: "Utwórz konto administratora" }).click();
  await expect(page).toHaveURL(/\/budgets$/);
  await expect(page.getByText("Nie masz jeszcze żadnego budżetu.")).toBeVisible();
  await page.screenshot({ path: `${shots}/02-empty-budgets.png` });

  // 2. Create the shared budget.
  await page.getByRole("button", { name: "Nowy budżet" }).click();
  await page.getByLabel("Nazwa").fill("Wspólny");
  await page.getByRole("button", { name: "Utwórz" }).click();
  await expect(page).toHaveURL(/\/budgets\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Wspólny" })).toBeVisible();
  const budgetUrl = page.url();
  await page.screenshot({ path: `${shots}/03-budget-overview.png` });

  // 3. Invite the partner (link locked to her email).
  await page.goto("/admin");
  await page.getByLabel(/Email \(opcjonalnie/).fill("ola@example.com");
  await page.getByRole("button", { name: "Utwórz zaproszenie" }).click();
  const linkText = page.locator(".font-mono").first();
  await expect(linkText).toContainText("/register?invite=");
  const inviteUrl = (await linkText.textContent()) ?? "";
  await page.screenshot({ path: `${shots}/04-admin.png` });

  // 4. Partner registers on her phone.
  const phone = await browser.newContext({ ...devices["iPhone 13"], locale: "pl-PL" });
  const ola = await phone.newPage();
  await ola.goto(inviteUrl);
  await expect(ola.getByLabel("Email")).toHaveValue("ola@example.com");
  await ola.screenshot({ path: `${shots}/05-mobile-register.png` });
  await fillRegister(ola, "Ola", null);
  await ola.getByRole("button", { name: "Utwórz konto" }).click();
  await expect(ola).toHaveURL(/\/budgets$/);
  await expect(ola.getByText("Nie masz jeszcze żadnego budżetu.")).toBeVisible();

  // The invite can't be reused.
  const anon = await browser.newPage();
  await anon.goto(inviteUrl);
  await expect(anon.getByText("To zaproszenie jest nieważne")).toBeVisible();
  await anon.close();

  // 5. Filip gives Ola owner access to the shared budget.
  await page.goto(`${budgetUrl}/settings`);
  await page.getByLabel("Dodaj osobę").fill("ola@example.com");
  await page.getByRole("button", { name: "Dodaj osobę" }).click();
  await expect(page.getByText("ola@example.com")).toBeVisible();
  await page.screenshot({ path: `${shots}/06-budget-settings.png`, fullPage: true });

  // 6. Ola opens the app: her only budget opens directly, and she is an owner too.
  await ola.goto("/");
  await expect(ola).toHaveURL(budgetUrl.replace(/^https?:\/\/[^/]+/, "http://localhost:3100"));
  await ola.screenshot({ path: `${shots}/07-mobile-budget.png` });
  await ola.getByRole("link", { name: "Więcej" }).click();
  await expect(ola.getByText("filip@example.com")).toBeVisible();
  await ola.screenshot({ path: `${shots}/08-mobile-settings.png`, fullPage: true });

  // Equal permissions: Ola can rename the budget, Filip sees the change.
  const nameInput = ola.getByLabel("Nazwa");
  await nameInput.fill("Nasz budżet");
  await ola.getByRole("button", { name: "Zapisz" }).click();
  await expect(ola.getByText("Nazwa zmieniona")).toBeVisible();
  await page.goto(budgetUrl);
  await expect(page.getByRole("heading", { name: "Nasz budżet" })).toBeVisible();

  // Ola is not an instance admin.
  await ola.goto("/admin");
  await expect(ola).not.toHaveURL(/\/admin$/);

  // 7. Logout and login again.
  await page.goto("/settings");
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill("filip@example.com");
  await page.getByLabel("Hasło").fill("wrong password!!");
  await page.getByRole("button", { name: "Zaloguj" }).click();
  await expect(page.getByText("Nieprawidłowy email lub hasło")).toBeVisible();
  await page.getByLabel("Hasło").fill(PASSWORD);
  await page.getByRole("button", { name: "Zaloguj" }).click();
  await expect(page).toHaveURL(budgetUrl);

  await phone.close();
});
