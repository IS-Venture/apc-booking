import { test, expect } from "@playwright/test";

/** Requires ALLOW_DEV_LOGIN=1 (staff login without email) and no Stripe key (simulated payment). */
test("bride inquiry → quote → accept → deposit → booked", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const d = new Date(Date.now() + (200 + Math.floor(Math.random() * 300)) * 86_400_000).toISOString().slice(0, 10);
  const name = `Novia E2E ${Date.now().toString(36)}`;

  await page.goto(`/novias?fecha=${d}`);
  // one step at a time: artist, then the wedding, then her details
  await page.locator("label:has-text('Carla')").first().click();
  await page.selectOption("select[name=destinationId]", { index: 1 });
  await page.selectOption("select[name=readyByTime]", "14:30");
  await expect(page.getByText("mínimo de 5 maquillajes sociales")).toBeVisible();
  await page.locator("select[name^=social_]").first().selectOption("5"); // she picks an artist for 5 extra socials
  await page.selectOption("select[name=hairInterest]", "yes");
  await page.selectOption("select[name=hairFor]", "bride"); // hair for her only: no guests question
  await expect(page.locator("select[name=hairSocials]")).toHaveCount(0);
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.fill("input[name=fullName]", name);
  await page.fill("input[name=phone]", "123"); // invalid on purpose
  await page.fill("input[name=email]", `novia.${Date.now()}@example.com`);
  await page.check("input[name=privacy]");
  await page.waitForTimeout(3_200); // the form rejects submissions faster than 3 s (bot check)
  await page.getByRole("button", { name: "Quiero mi cotización" }).click();
  // a validation error keeps everything she typed
  await expect(page.locator("form [role=alert]")).toContainText("WhatsApp");
  await expect(page.locator("input[name=fullName]")).toHaveValue(name);
  await expect(page.locator("input[name=artistChoice]:checked")).toHaveCount(1);
  await page.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
  await page.getByRole("button", { name: "Quiero mi cotización" }).click();
  await page.waitForURL("**/novias/gracias");

  // staff: assign the social artist, generate the quote and send it
  await page.goto("/api/dev/login?email=camila@example.com");
  await page.goto("/brides");
  await page.getByText(name).first().click();
  await expect(page.locator("main")).toContainText("solo novia"); // whose hair, on her page
  await expect(page.locator("main")).toContainText("14:30"); // the time she must be ready
  await page.getByRole("button", { name: "Guardar artistas" }).click(); // her social artist and the hairstylist are prefilled
  // her artists were all free, so a draft already exists: make a new version from it
  const generate = page.getByRole("button", { name: /Generar cotización|Recalcular nueva versión/ });
  await expect(generate).toBeEnabled();
  await generate.click(); // opens the new quote
  await expect(page.locator("input[name^=label_]").first()).toBeVisible();
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  const href = await page.getByRole("link", { name: "Vista de la novia" }).getAttribute("href");
  expect(href).toMatch(/^\/quote\//);

  // bride: accept and pay
  const bride = await (await browser.newContext()).newPage();
  await bride.goto(href!);
  await bride.getByRole("button", { name: /Acepto/ }).click();
  await bride.waitForURL("**/pay/**");
  await bride.getByRole("button", { name: "Simular tarjeta" }).click();
  await bride.waitForURL("**status=success");
  await expect(bride.getByText("Pagado ✓")).toBeVisible();
  const pdf = await bride.request.get(`${href}/pdf`);
  expect(pdf.headers()["content-type"]).toContain("application/pdf");

  // staff sees the booking
  await page.goto("/brides?view=dates");
  await expect(page.getByText(name).first()).toBeVisible();
  expect(errors).toEqual([]);
});
