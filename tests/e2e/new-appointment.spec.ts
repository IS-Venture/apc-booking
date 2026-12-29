import { test, expect } from "@playwright/test";

/** A Wednesday at least `min` days ahead (all seeded artists work Wednesdays). */
function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test("Nueva cita: only the artist's services, a named new client, and the payment link copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/api/dev/login?email=asistente@example.com");
  await page.goto(`/calendar/new?date=${wednesday(60 + Math.floor(Math.random() * 500))}`);
  const services = page.locator("label", { has: page.locator("input[name=serviceId]") });
  const artist = page.getByRole("group", { name: "Artista" });
  await expect(services).toHaveCount(5); // everything the studio does, plus the free block
  await artist.getByRole("button", { name: "Itzel" }).click(); // hair only
  await expect(services).toHaveText(["Peinado", "Bloque libre (sin servicio)"]);
  await expect(services.first().locator("input")).toBeChecked();
  await artist.getByRole("button", { name: "Carla" }).click(); // makeup and brows
  await expect(services.filter({ hasText: "Peinado" })).toHaveCount(0);
  await expect(services.filter({ hasText: "Diseño de cejas" })).toHaveCount(1);
  await artist.getByRole("button", { name: "Itzel" }).click();

  // a new client needs a name; the rest is optional and survives an error
  const name = `Nueva E2E ${Date.now()}`;
  const book = page.getByRole("button", { name: "Agendar y copiar enlace de pago" });
  await page.fill("input[name=time]", "11:00");
  await page.getByRole("button", { name: "Crear clienta nueva" }).click();
  await page.fill("input[name=clientInstagram]", `e2e_${Date.now()}`);
  await book.click();
  await expect(page).toHaveURL(/\/calendar\/new/);
  await page.fill("input[name=clientName]", name);
  await page.locator("label", { hasText: "Mandarle el enlace de pago" }).click(); // off: only copied
  await book.click();
  await page.waitForURL(/\/calendar\/[0-9a-f-]{36}\?ok=/);
  await expect(page.getByText("Cita creada y enlace de pago copiado")).toBeVisible();

  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/pay\/[a-f0-9]{32,}/);
  await page.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await expect(page.getByTestId("pay-client")).toHaveText(name);
});
