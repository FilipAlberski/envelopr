import { createHmac } from "node:crypto";
import { devices, expect, type Page, test } from "@playwright/test";
import { startAssistantMock } from "./assistant-mock";

const PASSWORD = "correct horse battery";
const shots = "e2e/.results/screenshots";

async function fillRegister(page: Page, name: string, email: string | null) {
  await page.getByLabel("Imię").fill(name);
  if (email) await page.getByLabel("Email").fill(email);
  await page.getByLabel("Hasło").fill(PASSWORD);
}

function totp(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let accumulator = 0;
  let bits = 0;
  const bytes: number[] = [];
  for (const character of secret.toUpperCase().replace(/=+$/, "")) {
    const value = alphabet.indexOf(character);
    if (value < 0) throw new Error("Unexpected TOTP secret encoding");
    accumulator = (accumulator << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >> bits) & 0xff);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const offset = digest.readUInt8(digest.length - 1) & 0x0f;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}

test("a couple sets up a shared budget with equal permissions", async ({ page, browser }) => {
  // One long scenario; GitHub runners need more than a minute for it.
  test.setTimeout(180_000);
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
  await page.screenshot({ path: `${shots}/03-budget-overview.png`, animations: "disabled" });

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
  await ola.screenshot({ path: `${shots}/07-mobile-budget.png`, animations: "disabled" });
  // "More" on a phone is a menu; each item opens its own screen.
  await ola.getByRole("link", { name: "Więcej" }).click();
  await ola.screenshot({ path: `${shots}/08-mobile-more.png` });
  await ola.getByRole("link", { name: /Osoby z dostępem/ }).click();
  await expect(ola.getByText("filip@example.com")).toBeVisible();
  await ola.screenshot({ path: `${shots}/08b-mobile-members.png`, fullPage: true });
  await ola.getByRole("link", { name: "Wróć do menu" }).click();
  await ola.getByRole("link", { name: /Ustawienia budżetu/ }).click();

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
  await page.getByRole("button", { name: "Zaloguj", exact: true }).click();
  await expect(page.getByText("Nieprawidłowy email lub hasło")).toBeVisible();
  await page.getByLabel("Hasło").fill(PASSWORD);
  await page.getByRole("button", { name: "Zaloguj", exact: true }).click();
  await expect(page).toHaveURL(budgetUrl);

  // 8. Phase 2: accounts, categories and transactions.
  await expect(page.getByText("Pierwsze kroki")).toBeVisible();
  await page.screenshot({ path: `${shots}/09-getting-started.png`, animations: "disabled" });
  await page.getByRole("button", { name: "Dodaj konto" }).first().click();
  await page.getByLabel("Nazwa konta").fill("mBank wspólne");
  await page.getByLabel("Obecne saldo").fill("5 000");
  await page.getByRole("dialog").getByRole("button", { name: "Dodaj konto" }).click();
  await expect(page).toHaveURL(/\/accounts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: /mBank wspólne/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Saldo początkowe" })).toBeVisible();

  await page.getByRole("button", { name: "Dodaj konto" }).first().click();
  await page.getByLabel("Nazwa konta").fill("Oszczędności");
  await page.getByLabel("Rodzaj").click();
  await page.getByRole("option", { name: "Oszczędnościowe" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Dodaj konto" }).click();
  await expect(page.getByRole("heading", { name: /Oszczędności/ })).toBeVisible();

  // Categories (the budget starts empty).
  await page.goto(budgetUrl);
  await page.getByRole("button", { name: "Dodaj grupę" }).click();
  await page.getByLabel("Nazwa grupy").fill("Codzienne");
  await page.getByRole("button", { name: "Zapisz" }).click();
  for (const name of ["Jedzenie", "Chemia"]) {
    await page.getByRole("button", { name: "Dodaj kategorię" }).click();
    await page.getByLabel("Nazwa kategorii").fill(name);
    await page.getByRole("button", { name: "Zapisz" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toBeVisible();
  }
  await expect(page.getByText("Pierwsze kroki")).toBeHidden();

  // Expense via the N shortcut, with calculator input and a new payee.
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog", { name: "Nowa transakcja" })).toBeVisible();
  await page.getByLabel("Kwota").fill("120+35,50");
  await page.getByLabel("Odbiorca").click();
  await page.getByPlaceholder("np. Biedronka").fill("Biedronka");
  await page.getByRole("option", { name: /Dodaj „Biedronka”/ }).click();
  await page.getByLabel("Kategoria").click();
  await page.getByRole("option", { name: "Jedzenie" }).click();
  await page.screenshot({ path: `${shots}/10-transaction-form.png` });
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("listitem").filter({ hasText: "Jedzenie" })).toContainText("-155,50");

  // 9. Ola adds an expense on her phone; the category is suggested from the payee.
  await ola.goto(budgetUrl);
  await ola.getByRole("link", { name: "Transakcje" }).click();
  await expect(ola.getByRole("button", { name: /Biedronka/ })).toBeVisible();
  await ola.getByRole("button", { name: "Dodaj transakcję" }).click();
  await ola.getByLabel("Kwota").fill("4000");
  await ola.getByLabel("Odbiorca").click();
  await ola.getByPlaceholder("np. Biedronka").fill("bied");
  await ola.getByRole("option", { name: "Biedronka", exact: true }).click();
  await expect(ola.getByLabel("Kategoria")).toHaveText("Jedzenie");
  await ola.screenshot({ path: `${shots}/11-mobile-transaction-form.png` });
  await ola.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(ola.getByText("Zapisano")).toBeVisible();
  await expect(ola.getByRole("button", { name: /Biedronka.*-40,00/ })).toBeVisible();
  await ola.screenshot({ path: `${shots}/12-mobile-register.png` });

  // Filip sees Ola's expense and the category total.
  await page.reload();
  await expect(page.getByRole("listitem").filter({ hasText: "Jedzenie" })).toContainText("-195,50");
  await page.screenshot({
    path: `${shots}/13-budget-categories.png`,
    animations: "disabled",
    fullPage: true,
  });

  // Assign money with the calculator and move it between categories.
  const foodAssignment = page.getByLabel("Jedzenie · Przydzielono");
  const cleaningAssignment = page.getByLabel("Chemia · Przydzielono");
  await foodAssignment.fill("200+100");
  await foodAssignment.press("Enter");
  await expect(cleaningAssignment).toBeFocused();
  await expect(foodAssignment).toHaveValue("300,00");
  await page.getByRole("button", { name: "Przenieś pieniądze · Jedzenie" }).click();
  const move = page.getByRole("dialog");
  await move.getByLabel("Kategoria docelowa").click();
  await page.getByRole("option", { name: "Chemia" }).click();
  await move.getByLabel("Kwota").fill("5000");
  await move.getByRole("button", { name: "Przenieś pieniądze", exact: true }).click();
  await expect(foodAssignment).toHaveValue("250,00");
  await expect(cleaningAssignment).toHaveValue("50,00");
  const summary = page.locator(".budget-summary");
  await expect(summary).toHaveCSS("animation-name", "budget-panel-in");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(summary).toHaveCSS("animation-name", "none");
  await expect(summary.getByRole("heading", { name: "Do przydzielenia" })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.screenshot({
    path: `${shots}/16-monthly-budget.png`,
    animations: "disabled",
    fullPage: true,
  });

  await ola.goto(budgetUrl);
  // On a phone a category row shows Available; tapping it reveals the amounts.
  const olaCleaning = ola.getByRole("button", { name: /^Chemia/ });
  await expect(olaCleaning).toContainText("50,00");
  await olaCleaning.click();
  await expect(ola.getByLabel("Chemia · Przydzielono")).toHaveValue("50,00");
  await ola.screenshot({
    path: `${shots}/17-mobile-monthly-budget.png`,
    animations: "disabled",
    fullPage: true,
  });
  await page.getByRole("heading", { name: "Do przydzielenia" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(summary).toHaveAttribute("data-direction", "next");
  await expect(foodAssignment).toHaveValue("0,00");
  await expect(page.getByRole("button", { name: "Przenieś pieniądze · Jedzenie" })).toContainText(
    "54,50",
  );
  await page.keyboard.press("ArrowLeft");
  await expect(summary).toHaveAttribute("data-direction", "previous");
  await expect(foodAssignment).toHaveValue("250,00");

  // + and − change the assignment by the typed amount, without mental arithmetic.
  await foodAssignment.click();
  await page.getByRole("button", { name: "Dodaj do przydziału" }).click();
  await expect(foodAssignment).toBeFocused();
  await expect(foodAssignment).toHaveValue("");
  await page.keyboard.type("5000");
  await expect(page.getByText("= 300,00")).toBeVisible();
  await foodAssignment.press("Enter");
  await expect(foodAssignment).toHaveValue("300,00");
  await foodAssignment.click();
  const subtract = page.getByRole("button", { name: "Odejmij od przydziału" });
  await expect(subtract).toHaveCount(1); // the next field's buttons fade out first
  await subtract.click();
  await page.keyboard.type("5000");
  await foodAssignment.press("Enter");
  await expect(foodAssignment).toHaveValue("250,00");

  // Funding a future month reduces the current amount available to assign.
  const futureAssigned = page.getByText("Zarezerwowano na przyszłe miesiące:", { exact: false });
  await expect(futureAssigned).toHaveCount(0);
  await page.getByRole("button", { name: "Następny miesiąc" }).click();
  await cleaningAssignment.fill("6000");
  await cleaningAssignment.press("Enter");
  await expect(cleaningAssignment).toHaveValue("60,00");
  await page.getByRole("button", { name: "Poprzedni miesiąc" }).click();
  await expect(futureAssigned).toContainText("60,00");
  await page.screenshot({
    path: `${shots}/24-future-assignments.png`,
    animations: "disabled",
    fullPage: true,
  });

  // 10. Transfer to savings: both balances change, no category needed.
  await page.keyboard.press("n");
  await page.getByRole("button", { name: "Przelew" }).click();
  await page.getByLabel("Kwota").fill("100000");
  await page.getByLabel("Na konto").click();
  await page.getByRole("option", { name: "Oszczędności" }).click();
  await expect(page.getByText("nie potrzebuje kategorii")).toBeVisible();
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("link", { name: "Transakcje" }).click();
  await expect(page.getByRole("cell", { name: "Przelew: Oszczędności" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Przelew: mBank wspólne" })).toBeVisible();
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByRole("link", { name: /Oszczędności/ })).toContainText("1000,00");
  await expect(sidebar.getByRole("link", { name: /mBank wspólne/ })).toContainText("3804,50");
  await page.screenshot({ path: `${shots}/14-register.png`, fullPage: true });

  // 11. Reconcile mBank against the bank's cleared balance (only the opening balance is cleared).
  // Uncleared transactions are listed and ticked by default; none of them is at the bank yet.
  await sidebar.getByRole("link", { name: /mBank wspólne/ }).click();
  await page.getByRole("button", { name: "Uzgodnij" }).click();
  const reconcile = page.getByRole("dialog");
  await expect(reconcile.getByText(/nierozliczon/).first()).toBeVisible();
  const ticked = reconcile.getByRole("checkbox", { checked: true });
  await expect(ticked.first()).toBeVisible();
  await page.screenshot({ path: `${shots}/15b-reconcile.png`, animations: "disabled" });
  while ((await ticked.count()) > 0) await ticked.first().click();
  await page.getByRole("button", { name: "Nie, podam saldo" }).click();
  await page.getByLabel("Saldo rozliczone w banku").fill("499000");
  await expect(page.getByText("Różnica -10,00")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Uzgodnij" }).click();
  await expect(page.getByRole("cell", { name: "Korekta salda (uzgodnienie)" })).toBeVisible();
  await page.screenshot({ path: `${shots}/15-account.png`, fullPage: true });

  // A funded card purchase reserves cash until the bank transfer pays the card.
  await page.goto(budgetUrl);
  await sidebar.getByRole("button", { name: "Dodaj konto" }).click();
  await page.getByLabel("Nazwa konta").fill("Visa wspólna");
  await page.getByLabel("Rodzaj").click();
  await page.getByRole("option", { name: "Karta kredytowa" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Dodaj konto" }).click();
  await expect(page.getByRole("heading", { name: /Visa wspólna/ })).toBeVisible();

  await page.goto(budgetUrl);
  await expect(page.getByRole("heading", { name: "Spłaty kart kredytowych" })).toBeVisible();
  await page.keyboard.press("n");
  await page.getByLabel("Konto", { exact: true }).click();
  await page.getByRole("option", { name: "Visa wspólna" }).click();
  await page.getByLabel("Kwota").fill("2000");
  await page.getByLabel("Kategoria").click();
  await expect(page.getByRole("option", { name: "Visa wspólna" })).toHaveCount(0);
  await page.getByRole("option", { name: "Chemia" }).click();
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();

  const reserve = page.getByRole("button", { name: "Przenieś pieniądze · Visa wspólna" });
  await expect(reserve).toContainText("20,00");
  await page.screenshot({
    path: `${shots}/18-credit-card-reserve.png`,
    animations: "disabled",
    fullPage: true,
  });
  await ola.goto(budgetUrl);
  await expect(ola.getByRole("button", { name: /^Visa wspólna/ })).toContainText("20,00");
  await ola.screenshot({
    path: `${shots}/19-mobile-credit-card-reserve.png`,
    animations: "disabled",
    fullPage: true,
  });

  await page.keyboard.press("n");
  await page.getByRole("button", { name: "Przelew" }).click();
  await page.getByLabel("Z konta").click();
  await page.getByRole("option", { name: "mBank wspólne" }).click();
  await page.getByLabel("Na konto").click();
  await page.getByRole("option", { name: "Visa wspólna" }).click();
  await page.getByLabel("Kwota").fill("2000");
  await page.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(reserve).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: /Visa wspólna/ })).toContainText("0,00");

  // Monthly goals and accessible reordering.
  await page.getByRole("button", { name: "Chemia", exact: true }).click();
  await page.getByRole("menuitem", { name: "Cel", exact: true }).click();
  await page.getByLabel("Kwota miesięczna").fill("10000");
  await page.getByRole("dialog").getByRole("button", { name: "Zapisz" }).click();
  await expect(page.getByRole("progressbar", { name: /Brakuje 50,00/ })).toBeVisible();
  const cleaning = page.getByRole("listitem").filter({ hasText: "Chemia" });
  const food = page.getByRole("listitem").filter({ hasText: "Jedzenie" });
  await cleaning.locator("[data-category-drag]").dragTo(food);
  const categories = page.getByRole("listitem").filter({ hasText: /Chemia|Jedzenie/ });
  await expect(categories.first()).toContainText("Chemia");
  await page.screenshot({
    path: `${shots}/20-goal-and-order.png`,
    animations: "disabled",
    fullPage: true,
  });

  // Events: a goal "amount by a month", then finish (archive), repeat and restore.
  const today = new Date();
  const inTwoMonths = new Date(today.getFullYear(), today.getMonth() + 2, 1);
  const goalMonth = `${inTwoMonths.getFullYear()}-${String(inTwoMonths.getMonth() + 1).padStart(2, "0")}`;
  await page.getByRole("button", { name: "Dodaj kategorię" }).click();
  await page.getByLabel("Nazwa kategorii").fill("Wigilia 2026");
  await page.getByRole("button", { name: "Zapisz" }).click();
  await page.getByRole("button", { name: "Wigilia 2026", exact: true }).click();
  await page.getByRole("menuitem", { name: "Cel", exact: true }).click();
  await page.getByRole("radio", { name: "Kwota na termin" }).click();
  await page.getByLabel("Potrzebna kwota").fill("120000");
  await page.getByLabel("Na kiedy (miesiąc)").fill(goalMonth);
  await expect(page.getByText("To ok. 400,00 miesięcznie przez 3 miesiące.")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Zapisz" }).click();
  await expect(
    page.getByRole("progressbar", { name: /Brakuje 400,00.*· cel 1.?200,00/ }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Wigilia 2026", exact: true }).click();
  await page.getByRole("menuitem", { name: "Zakończ i archiwizuj" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archiwizuj" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Wigilia 2026" })).toHaveCount(0);
  await page.goto(`${budgetUrl}/settings/archive`);
  const archivedEvent = page.getByRole("listitem").filter({ hasText: "Wigilia 2026" });
  await expect(archivedEvent).toContainText("0 transakcji");
  await archivedEvent.getByRole("button", { name: "Powtórz" }).click();
  await expect(page.getByLabel("Nazwa kategorii")).toHaveValue("Wigilia 2027");
  await page.getByRole("dialog").getByRole("button", { name: "Powtórz" }).click();
  await archivedEvent.getByRole("button", { name: "Przywróć" }).click();
  await expect(page.getByText("Archiwum jest puste.", { exact: false })).toBeVisible();
  await page.goto(budgetUrl);
  await expect(page.getByRole("listitem").filter({ hasText: "Wigilia 2026" })).toHaveCount(1);
  await expect(page.getByRole("listitem").filter({ hasText: "Wigilia 2027" })).toHaveCount(1);

  // Reports exclude internal transfers. Audit is available under mobile More.
  await page.getByRole("link", { name: "Raporty" }).click();
  await expect(page.getByText("Wydatki według kategorii")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Majątek netto" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Chemia" })).toContainText("20,00");
  await page.screenshot({ path: `${shots}/21-reports.png`, fullPage: true });
  await ola.goto(`${budgetUrl}/settings`);
  await expect(ola.getByText("Przeniesiono kategorię")).toBeVisible();
  await ola.getByRole("link", { name: "Raporty" }).click();
  // Phones get a list instead of a wide table.
  await expect(ola.getByText("Majątek netto").first()).toBeVisible();
  await expect(ola.getByRole("table")).toHaveCount(0);
  await ola.screenshot({ path: `${shots}/23-mobile-reports.png`, fullPage: true });

  const monthSwitcher = ola.getByRole("group", { name: "Ostatni miesiąc" });
  const now = new Date();
  const polishMonth = new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric" });
  await expect(monthSwitcher).toContainText(polishMonth.format(now));
  await monthSwitcher.getByRole("button", { name: "Poprzedni miesiąc" }).click();
  await expect(monthSwitcher).toContainText(
    polishMonth.format(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
  );
  await expect(ola.locator('input[type="month"]')).toHaveCount(0);
  await ola.goto(`${budgetUrl}/accounts`);
  await ola.screenshot({ path: `${shots}/23b-mobile-accounts.png` });
  await ola.getByRole("link", { name: /mBank wspólne/ }).click();
  await expect(ola.getByText("Rozliczone", { exact: true })).toBeVisible();
  await ola.screenshot({ path: `${shots}/23c-mobile-account.png` });

  // Bulk status changes in the register.
  await page.getByRole("link", { name: "Transakcje" }).click();
  await page.getByRole("button", { name: "Zaznacz transakcje" }).click();
  const checkboxes = page.getByRole("checkbox", { name: "Zaznacz: Biedronka" });
  await expect(checkboxes).toHaveCount(2);
  for (const checkbox of await checkboxes.all()) await checkbox.check();
  await page.getByRole("button", { name: "Oznacz jako rozliczone" }).click();
  await expect(page.getByRole("button", { name: "Zaznacz transakcje" })).toBeVisible();

  // Register a passkey on a virtual authenticator, then log in with it.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto("/settings");
  await page.getByRole("button", { name: "Dodaj klucz dostępu" }).click();
  const passkeyCard = page.locator("[data-slot=card]").filter({ hasText: "Klucze dostępu" });
  await expect(passkeyCard.getByRole("button", { name: "Usuń" })).toBeVisible();
  await page.getByRole("button", { name: "Wyloguj" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Zaloguj kluczem dostępu" }).click();
  await expect(page).toHaveURL(budgetUrl);

  // A password login with 2FA requires the second factor. Recovery codes work when the app is unavailable.
  await page.goto("/settings");
  const totpCard = page
    .locator("[data-slot=card]")
    .filter({ hasText: "Uwierzytelnianie dwuskładnikowe" });
  await totpCard.getByLabel("Obecne hasło").fill(PASSWORD);
  await totpCard.getByRole("button", { name: "Włącz uwierzytelnianie dwuskładnikowe" }).click();
  const secret = (await totpCard.locator("code").textContent()) ?? "";
  await totpCard.getByLabel("Kod z aplikacji").fill(totp(secret));
  await totpCard.getByRole("button", { name: "Zweryfikuj kod" }).click();
  await expect(totpCard.getByText("Kody zapasowe")).toBeVisible();
  const recovery = (await totpCard.getByRole("listitem").first().textContent()) ?? "";
  await totpCard.getByRole("button", { name: "Mam zapisane kody" }).click();
  await expect(totpCard.getByText("Włączone dla logowania hasłem.")).toBeVisible();
  await page.screenshot({ path: `${shots}/22-account-security.png`, fullPage: true });

  await page.getByRole("button", { name: "Wyloguj" }).click();
  await page.getByLabel("Email").fill("filip@example.com");
  await page.getByLabel("Hasło").fill(PASSWORD);
  await page.getByRole("button", { name: "Zaloguj", exact: true }).click();
  await page.getByRole("button", { name: "Użyj kodu zapasowego" }).click();
  expect((await page.request.get("/api/me")).status()).toBe(401);
  await page.getByLabel("Kod zapasowy").fill(recovery);
  await page.getByRole("button", { name: "Zweryfikuj kod" }).click();
  await expect(page).toHaveURL(budgetUrl);

  // An instance admin can disable their own 2FA after confirming.
  await page.goto("/admin");
  await page.getByRole("button", { name: "Wyłącz 2FA" }).click();
  const confirmDisable = page.getByRole("dialog", { name: "Wyłączyć 2FA dla Filip?" });
  await expect(confirmDisable).toBeVisible();
  await confirmDisable.getByRole("button", { name: "Wyłącz 2FA" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get("/api/me")).status()).toBe(401);
  await page.getByLabel("Email").fill("filip@example.com");
  await page.getByLabel("Hasło").fill(PASSWORD);
  await page.getByRole("button", { name: "Zaloguj", exact: true }).click();
  await expect(page).toHaveURL(budgetUrl);
  await page.goto("/admin");
  await expect(page.getByRole("button", { name: "Wyłącz 2FA" })).toHaveCount(0);

  // Passkey actions are omitted in an insecure context and on an unsupported browser.
  for (const missing of ["isSecureContext", "PublicKeyCredential"] as const) {
    const context = await browser.newContext({ storageState: await page.context().storageState() });
    try {
      await context.addInitScript((key) => {
        Object.defineProperty(window, key, {
          value: key === "isSecureContext" ? false : undefined,
        });
      }, missing);
      const unsupported = await context.newPage();
      await unsupported.goto("/settings");
      await expect(
        unsupported.getByText(
          "Klucze dostępu wymagają obsługiwanej przeglądarki i HTTPS lub localhost.",
        ),
      ).toBeVisible();
      await expect(unsupported.getByRole("button", { name: "Dodaj klucz dostępu" })).toHaveCount(0);
      await context.clearCookies();
      await unsupported.goto("/login");
      await expect(unsupported.getByRole("button", { name: "Zaloguj", exact: true })).toBeVisible();
      await expect(
        unsupported.getByRole("button", { name: "Zaloguj kluczem dostępu" }),
      ).toHaveCount(0);
    } finally {
      await context.close();
    }
  }

  await page.goto(budgetUrl);

  // Import a bank statement twice and download a versioned budget backup.
  await page.goto(`${budgetUrl}/settings`);
  await page.getByLabel("Konto docelowe").selectOption({ label: "mBank wspólne" });
  await page.getByLabel("Format wyciągu").selectOption("mbank");
  const nowIso = new Date().toISOString().slice(0, 10);
  await page.getByLabel("Wybierz plik CSV").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`#Data operacji;#Kwota;#Nadawca/Odbiorca\n${nowIso};-12,34;Sklep CSV`),
  });
  await expect(page.getByText("Sklep CSV", { exact: true })).toBeVisible();
  await page
    .locator("[data-slot=card]")
    .filter({ has: page.getByLabel("Wybierz plik CSV") })
    .screenshot({ path: `${shots}/25-statement-import.png` });
  const importButton = page.getByRole("button", { name: "Importuj CSV" });
  await importButton.click();
  await expect(
    page.getByText("Zaimportowano: 1. Dopasowano do istniejących: 0. Pominięto duplikaty: 0."),
  ).toBeVisible();
  await importButton.click();
  await expect(
    page.getByText("Zaimportowano: 0. Dopasowano do istniejących: 0. Pominięto duplikaty: 1."),
  ).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "Kopia budżetu JSON" }).click();
  expect((await downloaded).suggestedFilename()).toBe("envelopr-backup.json");
  await ola.goto(`${budgetUrl}/settings`);
  await expect(ola.getByRole("link", { name: "Transakcje CSV" })).toBeVisible();
  await ola.getByLabel("Wybierz plik CSV").setInputFiles({
    name: "statement.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`Data;Kwota;Odbiorca\n${nowIso};-12,34;Sklep CSV`),
  });
  await expect(ola.getByText("Sklep CSV", { exact: true })).toBeVisible();
  await ola
    .locator("[data-slot=card]")
    .filter({ has: ola.getByLabel("Wybierz plik CSV") })
    .screenshot({ path: `${shots}/26-mobile-budget-data.png` });
  // Create a schedule and pause it through the shared settings screen.
  await page.getByRole("button", { name: "Dodaj transakcję cykliczną" }).click();
  const schedule = page.getByRole("dialog", { name: "Dodaj transakcję cykliczną" });
  await schedule.getByLabel("Kwota").fill("-89,90");
  await schedule.getByLabel("Data pierwszej transakcji").fill("2030-01-31");
  await schedule.getByLabel("Odbiorca").fill("Abonament testowy");
  await schedule.getByRole("button", { name: "Zapisz" }).click();
  const rule = page.getByRole("listitem").filter({ hasText: "Abonament testowy" });
  await expect(rule).toContainText("Co miesiąc");
  await rule.getByRole("button", { name: "Edytuj harmonogram" }).click();
  await page.getByRole("dialog").getByLabel("Harmonogram aktywny").uncheck();
  await page.getByRole("dialog").getByRole("button", { name: "Zapisz" }).click();
  await expect(rule).toContainText("Wstrzymano");
  await page
    .locator("[data-slot=card]")
    .filter({ has: rule })
    .screenshot({ path: `${shots}/27-scheduled-transactions.png` });
  await ola.goto(`${budgetUrl}/settings`);
  await expect(ola.getByRole("listitem").filter({ hasText: "Abonament testowy" })).toContainText(
    "Wstrzymano",
  );
  await ola
    .locator("[data-slot=card]")
    .filter({ hasText: "Transakcje cykliczne" })
    .screenshot({ path: `${shots}/28-mobile-schedules.png` });

  await page.goto(budgetUrl);

  // "Budżetuj": a focused screen for assigning money, opened from Ready to Assign.
  await page.goto(budgetUrl);
  await page.getByRole("link", { name: "Budżetuj" }).last().click();
  await expect(page.getByRole("heading", { name: "Budżetuj" })).toBeVisible();
  await page.getByRole("button", { name: "Następny miesiąc" }).click();
  const decemberFood = page.getByLabel("Jedzenie · Przydzielono");
  await expect(decemberFood).toHaveValue("0,00");
  await page.getByRole("button", { name: /Jak w zeszłym miesiącu/ }).click();
  await expect(page.getByText(/^Przydzielono /)).toBeVisible();
  await expect(decemberFood).not.toHaveValue("0,00");
  await page.screenshot({ path: `${shots}/29-assign.png`, animations: "disabled", fullPage: true });
  await page.getByRole("button", { name: "Cofnij" }).first().click();
  await expect(page.getByText("Cofnięto przydział")).toBeVisible();
  await expect(decemberFood).toHaveValue("0,00");
  // Overspending is covered from another category, like in YNAB.
  const decemberCleaning = page.getByLabel("Chemia · Przydzielono");
  await decemberCleaning.fill("-4000");
  await decemberCleaning.press("Enter");
  await page.getByRole("button", { name: "Pokryj przekroczenie · Chemia" }).click();
  const cover = page.getByRole("dialog", { name: /Pokryj przekroczenie/ });
  await expect(cover.getByLabel("Kwota")).toHaveValue("10,00");
  await cover.getByLabel("Weź pieniądze z").click();
  await page.getByRole("option", { name: /^Jedzenie/ }).click();
  await page.screenshot({ path: `${shots}/30-cover-overspending.png`, animations: "disabled" });
  await cover.getByRole("button", { name: "Pokryj" }).click();
  await expect(decemberCleaning).toHaveValue("-30,00");
  await expect(decemberFood).toHaveValue("-10,00");
  // Assigning more than you have is fixed by tapping the category to take the money from.
  await decemberCleaning.fill("999999");
  await decemberCleaning.press("Enter");
  await expect(page.getByText("Przydzielono więcej, niż macie").first()).toBeAttached();
  await ola.goto(budgetUrl);
  await expect(ola.getByRole("button", { name: "Napraw" })).toBeVisible();
  await ola.screenshot({ path: `${shots}/30c-mobile-fix-strip.png`, animations: "disabled" });
  await page.getByRole("button", { name: "Napraw" }).click();
  const fix = page.getByRole("dialog", { name: "Skąd zabrać pieniądze?" });
  await expect(fix.getByRole("button", { name: /^Chemia/ })).toBeVisible();
  await page.screenshot({ path: `${shots}/30b-fix-ready-to-assign.png`, animations: "disabled" });
  await fix.getByRole("button", { name: /^Chemia/ }).click();
  await expect(fix).toBeHidden();
  await expect(page.getByText("Każda złotówka ma zadanie")).toBeVisible();
  await decemberCleaning.fill("-3000");
  await decemberCleaning.press("Enter");
  await expect(decemberCleaning).toHaveValue("-30,00");
  await ola.goto(`${budgetUrl}/assign`);
  await expect(ola.getByRole("heading", { name: "Budżetuj" })).toBeVisible();
  await ola.screenshot({ path: `${shots}/31-mobile-assign.png`, fullPage: true });
  // "More": a compact change history, and a manual update check for the installed app.
  await ola.getByRole("link", { name: "Więcej" }).click();
  await ola.getByRole("button", { name: /Sprawdź aktualizacje/ }).click();
  await expect(ola.getByText(/Masz najnowszą wersję|nie obsługuje aktualizacji/)).toBeVisible();
  await ola.getByRole("link", { name: "Historia zmian" }).click();
  await expect(ola.getByRole("heading", { name: "Dziś" })).toBeVisible();
  await ola.screenshot({ path: `${shots}/31b-mobile-history.png` });

  // Away from home: the installed app opens with saved data and queues new expenses.
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await ola.goto(`${budgetUrl}/transactions`);
  await expect(ola.getByRole("button", { name: /Biedronka/ }).first()).toBeVisible();
  await ola.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  // Wait until the service worker controls the page and the data is saved on the device.
  await expect
    .poll(() => ola.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await ola.waitForTimeout(1500);
  await phone.setOffline(true);
  await ola.reload();
  await expect(ola.getByRole("button", { name: /Biedronka/ }).first()).toBeVisible();
  await ola.getByRole("button", { name: "Dodaj transakcję" }).click();
  await ola.getByLabel("Kwota").fill("7,50");
  await ola.getByLabel("Odbiorca").click();
  await ola.getByPlaceholder("np. Biedronka").fill("Piekarnia offline");
  await ola.getByRole("option", { name: /Piekarnia offline/ }).click();
  await ola.getByRole("button", { name: "Zapisz", exact: true }).click();
  await expect(ola.getByText("Transakcja czeka na telefonie", { exact: false })).toBeVisible();
  await expect(ola.getByText("1 transakcja czeka na wysłanie.")).toBeVisible();
  await expect(
    ola.getByText("Widzisz dane z ostatniego połączenia.", { exact: false }),
  ).toBeVisible();
  await ola.screenshot({ path: `${shots}/32-mobile-offline-queue.png` });
  // Back home: the queue is sent once and the expense shows up for both.
  await phone.setOffline(false);
  await expect(ola.getByText("1 transakcja czeka na wysłanie.")).toHaveCount(0);
  await expect(ola.getByRole("button", { name: /Piekarnia offline.*-7,50/ })).toBeVisible();
  await page.goto(`${budgetUrl}/transactions`);
  await expect(page.getByRole("cell", { name: "Piekarnia offline" })).toHaveCount(1);

  // 9. AI assistant: the admin connects an OpenAI-compatible provider (a local mock in the
  // OpenCode Go format), the owner allows it for the budget, and a proposed expense is applied.
  const mock = await startAssistantMock(3199);
  try {
    await page.goto("/admin");
    await page.getByLabel("Asystent włączony").check();
    await page.getByLabel("Dostawca", { exact: true }).selectOption("openai");
    await page.getByLabel("Adres API", { exact: true }).fill("http://127.0.0.1:3199/v1");
    await page.getByLabel("Model", { exact: true }).fill("mock-model");
    await page.getByLabel("Klucz API", { exact: true }).fill("sk-e2e-key-0042");
    // Photos through the same service (like Kimi K3 on OpenCode Go): it borrows the chat key.
    await page.getByLabel("Dostawca modelu zdjęć").selectOption("openai");
    await page.getByLabel("Adres API modelu zdjęć").fill("http://127.0.0.1:3199/v1");
    await page.getByLabel("Model zdjęć").fill("mock-vision");
    await page.getByRole("button", { name: "Zapisz", exact: true }).click();
    await expect(page.getByText("Zapisany klucz kończy się na …0042")).toBeVisible();
    await page.getByRole("button", { name: "Testuj połączenie" }).click();
    await expect(page.getByText("Działa! Model odpowiedział: OK", { exact: true })).toBeVisible();
    await expect(page.getByText("Odczyt zdjęć działa! Model odpowiedział: OK")).toBeVisible();
    await page.screenshot({ path: `${shots}/33-admin-assistant.png`, fullPage: true });

    await page.goto(budgetUrl);
    await page.getByRole("link", { name: "Asystent" }).click();
    await expect(page.getByText("Asystent AI jest wyłączony")).toBeVisible();
    await page.getByRole("link", { name: "Otwórz ustawienia budżetu" }).click();
    await page.getByLabel("Pozwól asystentowi AI czytać ten budżet").check();
    await expect(page.getByText("Asystent włączony dla tego budżetu")).toBeVisible();

    await page.goto(`${budgetUrl}/assistant`);
    await page.getByRole("textbox", { name: "Asystent" }).fill("kino 30 zł");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Bilety do kina")).toBeVisible();
    await expect(page.getByText("Proponuję dodać wydatek 30 zł")).toBeVisible();
    await page.screenshot({ path: `${shots}/34-assistant-proposal.png` });
    await page.getByRole("button", { name: "Zastosuj" }).click();
    await expect(page.getByText("Zastosowano propozycję asystenta")).toBeVisible();
    await expect(page.getByText("Zastosowano", { exact: true })).toBeVisible();

    // A receipt photo: read by the photo model, then proposed by the chat model.
    await page.getByTestId("assistant-photo-input").setInputFiles({
      name: "paragon.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
    await expect(page.getByAltText("Podgląd zdjęcia")).toBeVisible();
    await page.getByRole("button", { name: "Wyślij" }).click();
    await expect(page.getByText("Odczytano paragon: BIEDRONKA · 45.97")).toBeVisible();
    await expect(page.getByText("Zakupy z paragonu", { exact: true })).toBeVisible();
    await page.screenshot({ path: `${shots}/36-assistant-receipt.png` });
    await page.getByRole("button", { name: "Zastosuj" }).click();
    await expect(page.getByText("Zastosowano", { exact: true })).toHaveCount(2);

    // Planning: a new category with a goal and money in two months, applied and undone.
    await page.getByRole("textbox", { name: "Asystent" }).fill("musimy kupić prezent za 700");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Nowa kategoria: Prezent dla mamy")).toBeVisible();
    await expect(page.getByText("Przydziały — 2027-01")).toBeVisible();
    await page.screenshot({ path: `${shots}/37-assistant-budget-plan.png` });
    await page.getByRole("button", { name: "Zastosuj" }).click();
    await expect(page.getByText("Zastosowano", { exact: true })).toHaveCount(3);
    await page.getByRole("button", { name: "Cofnij" }).first().click();
    await expect(page.getByText("Cofnięto", { exact: true })).toBeVisible();

    await page.goto(`${budgetUrl}/transactions`);
    await expect(page.getByRole("cell", { name: "Kino Asystent" })).toHaveCount(1);
    await expect(page.getByRole("cell", { name: "Biedronka Asystent" })).toHaveCount(1);

    // The partner finds the assistant in "More" on her phone.
    await ola.goto(`${budgetUrl}/more`);
    await ola.getByRole("link", { name: /Asystent/ }).click();
    await expect(ola.getByText("Jak stoimy w tym miesiącu?")).toBeVisible();
    await ola.screenshot({ path: `${shots}/35-mobile-assistant.png` });

    // With the assistant on, + opens it at once; typing by hand stays one tap away.
    await ola.goto(`${budgetUrl}/transactions`);
    await ola.getByRole("button", { name: "Przez asystenta AI" }).click();
    await expect(ola).toHaveURL(/\/assistant$/);
    await ola.getByRole("button", { name: "Wpisz ręcznie" }).click();
    await expect(ola.getByRole("dialog", { name: "Nowa transakcja" })).toBeVisible();
    await ola.keyboard.press("Escape");

    // Settings can make + open the manual form instead.
    await ola.goto("/settings");
    await ola.getByRole("radio", { name: "Wpisz ręcznie" }).click();
    await ola.goto(`${budgetUrl}/transactions`);
    await ola.getByRole("button", { name: "Wpisz ręcznie" }).click();
    await expect(ola.getByRole("dialog", { name: "Nowa transakcja" })).toBeVisible();
    await ola.keyboard.press("Escape");
  } finally {
    mock.close();
  }

  await phone.close();
});
