import { test, expect } from "@playwright/test";

/** Requires ALLOW_DEV_LOGIN=1 and no Stripe key. Two brides, one date, one artist: nobody is blocked until one pays. */
test("two brides on the same date: both on the calendar, a notice on the quote, and the second is never charged", async ({ page, browser }) => {
  const d = new Date(Date.now() + (520 + Math.floor(Math.random() * 200)) * 86_400_000).toISOString().slice(0, 10);
  const tag = Date.now().toString(36);
  const names = [`Primera ${tag}`, `Segunda ${tag}`];
  await page.goto("/api/dev/login?email=ines@example.com");

  const quotes: string[] = [];
  for (const [n, name] of names.entries()) {
    const visitor = await (await browser.newContext({ locale: "es-MX" })).newPage();
    await visitor.goto(`/novias?fecha=${d}`);
    await visitor.locator("label:has-text('Carla')").first().click();
    await visitor.selectOption("select[name=destinationId]", { index: 1 });
    await visitor.selectOption("select[name=readyByTime]", "14:30");
    await visitor.selectOption("select[name=hairInterest]", "no");
    await visitor.getByRole("button", { name: "Continuar" }).click();
    await visitor.fill("input[name=fullName]", name);
    await visitor.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
    await visitor.fill("input[name=email]", `doble${n}.${tag}@example.com`);
    await visitor.check("input[name=privacy]");
    await visitor.waitForTimeout(3_200); // bot check
    await visitor.getByRole("button", { name: "Quiero mi cotización" }).click();
    await visitor.waitForURL("**/novias/gracias");
    // both show under Carla, though neither has a quote yet; the box opens the bride
    await page.goto(`/calendar?view=day&date=${d}`);
    await page.getByTestId("maybe-Carla").getByText(name).click();
    await page.waitForURL("**/brides/*");
    await page.locator("a[href*='/quotes/']").first().click();
    quotes.push((await page.getByRole("link", { name: "Vista de la novia" }).getAttribute("href"))!);
    await page.getByRole("button", { name: "Marcar como enviada" }).click();
    await expect(page.getByText("Cotización enviada").first()).toBeVisible();
  }

  const bride = await (await browser.newContext({ locale: "es-MX" })).newPage();
  const pay: string[] = [];
  for (const q of quotes) {
    await bride.goto(q);
    await expect(bride.getByTestId("other-brides")).toContainText("Otra novia también está cotizando esta fecha con Carla");
    await expect(bride.getByTestId("other-brides")).not.toContainText(tag); // never a name
    await bride.getByRole("button", { name: /Acepto/ }).click();
    await bride.waitForURL("**/pay/**");
    pay.push(bride.url());
  }
  await bride.goto(pay[0]);
  await bride.getByRole("button", { name: "Simular tarjeta" }).click();
  await expect(bride.getByText("Pagado ✓")).toBeVisible();

  for (const url of [pay[1], quotes[1]]) {
    await bride.goto(url);
    await expect(bride.getByTestId("quote-closed")).toContainText("ya no está disponible");
    await expect(bride.getByRole("button", { name: /Simular|Acepto/ })).toHaveCount(0);
  }
  await page.goto(`/calendar?view=day&date=${d}`);
  await expect(page.getByTestId("appt").filter({ hasText: names[0] })).toHaveCount(1);
  await expect(page.getByTestId("maybe-brides")).toHaveCount(0);
});
