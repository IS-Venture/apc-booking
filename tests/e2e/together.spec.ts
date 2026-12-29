import { test, expect, type Page } from "@playwright/test";

/** A Wednesday at least `min` days ahead (all seeded artists work Wednesdays). */
function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const randomDay = () => wednesday(10 + Math.floor(Math.random() * 60));
const pesos = (text: string | null) => Number((text ?? "").replace(/[^\d]/g, ""));

async function pickDay(page: Page) {
  await page.getByLabel("Fecha").fill(randomDay());
  await page.getByRole("button", { name: "Continuar" }).click();
}
async function pickArtist(page: Page, field: string) {
  const artist = page.locator(`label:has(input[name=${field}]:not([disabled]))`).first();
  await expect(artist).toBeVisible();
  await artist.click();
}
/** The first time shown leaves room after it for a suggestion. */
async function pickTime(page: Page) {
  const slot = page.locator("button.btn", { hasText: /^\d{2}:\d{2}$/ }).first();
  await expect(slot).toBeVisible();
  await slot.click();
}
async function detailsAndPay(page: Page, name: string) {
  await page.fill("input[name=fullName]", name);
  await page.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
  await page.fill("input[name=email]", `e2e.${Date.now()}@example.com`);
  await page.check("input[name=policy]");
  await page.check("input[name=privacy]");
  const button = page.getByRole("button", { name: /Apartar y pagar/ });
  const deposit = pesos(await button.textContent());
  await button.click();
  await page.waitForURL("**/pay/**");
  expect(pesos(await page.getByRole("heading", { level: 1 }).textContent())).toBe(deposit);
  await page.getByRole("button", { name: "Simular tarjeta" }).click();
  await page.waitForURL("**status=success");
  await expect(page.getByText("Pagado ✓")).toBeVisible();
  await page.getByRole("link", { name: /cambiar o cancelar/ }).click();
  await page.waitForURL("**/manage/**");
}

test("makeup leads to makeup and hair: two artists, one time, one payment", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/reservar");
  await page.getByRole("button", { name: /^Maquillaje social/ }).click();
  await page.getByRole("button", { name: /^Maquillaje y peinado/ }).click();
  await pickDay(page);
  await pickArtist(page, "artistId");
  await pickArtist(page, "artistId1");
  await pickTime(page);
  await expect(page.getByTestId("visit")).toContainText("Maquillaje social");
  await expect(page.getByTestId("visit")).toContainText("Peinado");
  await detailsAndPay(page, "Conjunto E2E");

  await expect(page.getByRole("heading", { name: "Maquillaje social y Peinado" })).toBeVisible();
  // both services move together
  await page.getByRole("button", { name: "Cambiar fecha u hora" }).click();
  const newSlot = page.locator("button.btn-sm", { hasText: /^\d{2}:\d{2}$/ }).last();
  await expect(newSlot).toBeVisible();
  await newSlot.click();
  await page.getByRole("button", { name: "Confirmar cambio" }).click();
  await page.waitForURL("**ok=moved");
  // cancel only the hair, then the rest
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /^Cancelar/ }).nth(1).click();
  await expect(page.getByRole("heading", { name: "Maquillaje social", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar mi cita" }).click();
  await page.waitForURL("**ok=cancelled");
  expect(errors).toEqual([]);
});

test("a client who books only makeup is offered hair before paying and adds it", async ({ page }) => {
  await page.goto("/reservar");
  await page.getByRole("button", { name: /^Maquillaje social/ }).click();
  await page.getByRole("button", { name: /^Sólo Maquillaje social/ }).click();
  await pickDay(page);
  await pickArtist(page, "artistId");
  await pickTime(page);
  const offers = page.getByTestId("suggestions");
  await expect(offers).toContainText("Peinado");
  await offers.getByRole("button", { name: /Agregar Peinado/ }).click();
  const artist = offers.getByRole("button", { name: /Peinado.*\d{2}:\d{2}/ }).first();
  if (await artist.isVisible()) await artist.click(); // several stylists are free: pick one
  await expect(page.getByTestId("visit")).toContainText("Peinado");
  await detailsAndPay(page, "Sugerencia E2E");
  await expect(page.getByRole("heading", { name: "Maquillaje social y Peinado" })).toBeVisible();
});
