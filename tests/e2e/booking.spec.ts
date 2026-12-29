import { test, expect } from "@playwright/test";

/** A Wednesday at least `min` days ahead (all seeded artists work Wednesdays). */
function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test("client books online, pays the deposit, reschedules and cancels", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/reservar");
  await page.getByText("Diseño de cejas").click();
  await page.getByLabel("Fecha").fill(wednesday(10 + Math.floor(Math.random() * 40)));
  await page.getByRole("button", { name: "Continuar" }).click();
  // artists free that day, each with her price; pick the first one with times
  const artist = page.locator("label:has(input[name=artistId]:not([disabled]))").first();
  await expect(artist).toBeVisible();
  await expect(artist).toContainText("$");
  await artist.click();
  const slot = page.locator("button.btn", { hasText: /^\d{2}:\d{2}$/ }).first();
  await expect(slot).toBeVisible();
  await slot.click();
  await page.fill("input[name=fullName]", "Cliente E2E");
  await page.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
  await page.fill("input[name=email]", `e2e.${Date.now()}@example.com`);
  await page.check("input[name=policy]");
  await page.check("input[name=privacy]");
  await page.getByRole("button", { name: /Apartar y pagar/ }).click();

  await page.waitForURL("**/pay/**");
  await expect(page.getByText("apartado hasta")).toBeVisible();
  await page.getByRole("button", { name: "Simular tarjeta" }).click();
  await page.waitForURL("**status=success");
  await expect(page.getByText("Pagado ✓")).toBeVisible();

  await page.getByRole("link", { name: /cambiar o cancelar/ }).click();
  await page.getByRole("button", { name: "Cambiar fecha u hora" }).click();
  const newSlot = page.locator("button.btn-sm", { hasText: /^\d{2}:\d{2}$/ }).last();
  await expect(newSlot).toBeVisible();
  await newSlot.click();
  await page.getByRole("button", { name: "Confirmar cambio" }).click();
  await page.waitForURL("**ok=moved");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancelar mi cita" }).click();
  await page.waitForURL("**ok=cancelled");
  expect(errors).toEqual([]);
});

test("the landing page leads to both flows, one step at a time", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "¿Qué quieres reservar?" })).toBeVisible();
  await page.getByRole("link", { name: /Reservar una cita/ }).click();
  await page.waitForURL("**/reservar");
  await expect(page.getByText("Paso 1 de 5")).toBeVisible();
  await page.getByText("Diseño de cejas").click();
  await expect(page.getByText("Paso 2 de 5")).toBeVisible();
  await page.getByRole("button", { name: "Atrás" }).click();
  await expect(page.getByText("Paso 1 de 5")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: /Cotizar mi boda/ }).click();
  await page.waitForURL("**/novias");
  await expect(page.getByText("Paso 1 de 4")).toBeVisible();
});
