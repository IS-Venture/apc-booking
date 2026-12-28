import { test, expect } from "@playwright/test";

function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const phone = () => `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;

test("the language switch changes the page and is remembered", async ({ page }) => {
  await page.goto("/novias");
  await expect(page.getByRole("heading", { name: "Novias" })).toBeVisible();
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Brides" })).toBeVisible();
  await expect(page.locator("html div[lang=en]").first()).toBeVisible();
  await page.goto("/reservar"); // the choice is saved in a cookie
  await expect(page.getByRole("heading", { name: "Book your appointment" })).toBeVisible();
  await page.getByRole("button", { name: "Español" }).click();
  await expect(page.getByRole("heading", { name: "Reserva tu cita" })).toBeVisible();
});

test("English client books via /book, pays, reschedules and cancels in English", async ({ browser }) => {
  const ctx = await browser.newContext({ locale: "es-MX" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/book");
  await page.waitForURL("**/reservar?lang=en");
  await expect(page.getByRole("heading", { name: "Book your appointment" })).toBeVisible();
  await page.getByText("Brow design").click();
  await page.getByLabel("Date").fill(wednesday(10 + Math.floor(Math.random() * 40)));
  await page.getByRole("button", { name: "Continue" }).click();
  // artists free that day, each with her price; pick the first one with times
  const artist = page.locator("label:has(input[name=artistId]:not([disabled]))").first();
  await expect(artist).toBeVisible();
  await expect(artist).toContainText("$");
  await artist.click();
  const slot = page.locator("button.btn", { hasText: /^\d{1,2}:\d{2} (AM|PM)$/ }).first();
  await expect(slot).toBeVisible();
  await slot.click();
  await page.fill("input[name=fullName]", "English E2E");
  await page.fill("input[name=phone]", phone());
  await page.fill("input[name=email]", "not-an-email");
  await page.check("input[name=policy]");
  await page.check("input[name=privacy]");
  await page.locator("input[name=email]").evaluate((el: HTMLInputElement) => (el.type = "text")); // let the server validate
  await page.getByRole("button", { name: /Hold and pay/ }).click();
  await expect(page.locator("form [role=alert]")).toContainText("email");
  await page.fill("input[name=email]", `e2e.en.${Date.now()}@example.com`);
  await page.getByRole("button", { name: /Hold and pay/ }).click();

  await page.waitForURL("**/pay/**");
  await expect(page.getByText("Your time is held until")).toBeVisible();
  await expect(page.getByText("Appointment deposit")).toBeVisible();
  await page.getByRole("button", { name: "Simulate card" }).click();
  await page.waitForURL("**status=success**");
  await expect(page.getByText("Paid ✓")).toBeVisible();

  await page.getByRole("link", { name: /change or cancel/ }).click();
  await expect(page.getByRole("heading", { name: "Brow design" })).toBeVisible();
  await page.getByRole("button", { name: "Change date or time" }).click();
  const newSlot = page.locator("button.btn-sm", { hasText: /(AM|PM)$/ }).last();
  await expect(newSlot).toBeVisible();
  await newSlot.click();
  await page.getByRole("button", { name: "Confirm change" }).click();
  await page.waitForURL("**ok=moved**");
  await expect(page.getByText("We changed your appointment")).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel my appointment" }).click();
  await page.waitForURL("**ok=cancelled**");
  await expect(page.getByText("Your appointment was cancelled.")).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});

test("English bride: English form, English quote and PDF, English pay page", async ({ page, browser }) => {
  const bride = await (await browser.newContext({ locale: "en-US" })).newPage(); // browser language decides
  const errors: string[] = [];
  bride.on("pageerror", (e) => errors.push(e.message));
  const d = new Date(Date.now() + (200 + Math.floor(Math.random() * 300)) * 86_400_000).toISOString().slice(0, 10);
  const name = `Bride E2E ${Date.now().toString(36)}`;
  await bride.goto(`/novias?fecha=${d}`);
  await expect(bride.getByRole("heading", { name: "Brides" })).toBeVisible();
  await bride.locator("label:has-text('Carla')").first().click();
  await bride.selectOption("select[name=destinationId]", { index: 1 });
  await bride.locator("select[name^=social_]").first().selectOption("5");
  await bride.selectOption("select[name=hairInterest]", "yes");
  await bride.getByRole("button", { name: "Continue" }).click();
  await bride.fill("input[name=fullName]", name);
  await bride.fill("input[name=phone]", phone());
  await bride.fill("input[name=email]", `bride.${Date.now()}@example.com`);
  await expect(bride.locator("select[name=howFound] option", { hasText: "Recommendation" })).toHaveCount(1);
  await bride.check("input[name=privacy]");
  await bride.waitForTimeout(3_200);
  await bride.getByRole("button", { name: "Get my quote" }).click();
  await bride.waitForURL("**/novias/gracias");
  await expect(bride.getByRole("heading", { name: "Thank you!" })).toBeVisible();

  // staff (Spanish app) sees the language and sends the quote
  await page.goto("/api/dev/login?email=camila@example.com");
  await page.goto("/brides");
  await page.getByText(name).first().click();
  await expect(page.getByText("Inglés").first()).toBeVisible();
  await page.getByRole("button", { name: "Guardar artistas" }).click(); // her social artist and the hairstylist are prefilled
  const generate = page.getByRole("button", { name: /Generar cotización|Recalcular nueva versión/ });
  await expect(generate).toBeEnabled();
  // a bride whose artist is free gets a draft v1 at submission, so staff's click makes v2
  const version = /Recalcular/.test((await generate.textContent()) ?? "") ? 2 : 1;
  await generate.click(); // opens the new quote
  await expect(page.locator("input[value^='Additional guest makeup with ']")).toHaveCount(1);
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByRole("button", { name: "Reenviar" })).toBeVisible();
  // staff preview opens in the quote's language
  const preview = await page.getByRole("link", { name: "Vista de la novia" }).getAttribute("href");
  expect(preview).toMatch(/^\/quote\/\w+\?lang=en$/);
  const href = preview!.split("?")[0];

  await bride.goto(href!);
  await expect(bride.getByText("Deposit to reserve your date")).toBeVisible();
  await expect(bride.getByText("Additional guest makeup")).toBeVisible();
  await expect(bride.getByRole("heading", { name: "Services" })).toBeVisible(); // lines grouped by section, each with a subtotal
  const pdf = await bride.request.get(`${href}/pdf`);
  expect(pdf.headers()["content-disposition"]).toContain(`quote-v${version}.pdf`);
  await bride.getByRole("button", { name: /I accept/ }).click();
  await bride.waitForURL("**/pay/**");
  await expect(bride.getByText(/^Wedding on /)).toBeVisible();
  await bride.getByRole("button", { name: "Simulate card" }).click();
  await bride.waitForURL("**status=success**");
  await expect(bride.getByText("Paid ✓")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a staff member switches the staff app to English and back", async ({ browser }) => {
  // a user no other e2e test signs in as: the language is saved on the staff user
  const ctx = await browser.newContext({ locale: "es-MX" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/api/dev/login?email=asistente@example.com");
  await page.goto("/payments");
  const sidebar = page.getByRole("complementary");
  const nav = sidebar.getByRole("navigation");
  await sidebar.getByRole("button", { name: "Español" }).click(); // start in Spanish even if an earlier run stopped halfway
  await expect(nav.getByRole("link", { name: "Pagos" })).toBeVisible();
  await sidebar.getByRole("button", { name: "English" }).click();
  await expect(nav.getByRole("link", { name: "Payments" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Payments", exact: true })).toBeVisible();
  await expect(page.getByText("Collected this month")).toBeVisible();

  // saved on the user: other pages and a new session open in English
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.goto("/clients");
  await expect(page.getByLabel("Search by name, phone, @instagram or email")).toBeVisible();
  await page.goto("/calendar");
  await expect(page.getByRole("link", { name: "Previous" })).toBeVisible();

  await sidebar.getByRole("button", { name: "Español" }).click();
  await expect(nav.getByRole("link", { name: "Calendario" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Anterior" })).toBeVisible();
  expect(errors).toEqual([]);
  await ctx.close();
});
