import { test, expect } from "@playwright/test";

/** A Wednesday at least `min` days ahead (all seeded artists work Wednesdays). */
function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

test("completing a service asks how the rest was paid; unpaid stays flagged until it is collected", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/api/dev/login?email=asistente@example.com");
  const date = wednesday(60 + Math.floor(Math.random() * 200));
  const minute = String(5 * Math.floor(Math.random() * 12)).padStart(2, "0");
  await page.goto(`/calendar/new?date=${date}&time=08:${minute}`);
  // Nueva cita: a free block, confirmed without a deposit, nothing sent to the client
  await page.getByText("Bloque libre (sin servicio)").click();
  await page.getByText("Confirmar sin anticipo").click();
  await page.locator("label", { hasText: "Mandarle la confirmación" }).click();
  await page.selectOption("select[name=artistId]", { label: "Itzel" });
  await page.locator("summary", { hasText: "Más opciones" }).click();
  await page.fill("input[name=durationMin]", "30");
  await page.fill("input[name=price]", "900");
  await page.fill("input[name=clientName]", `Cierre E2E ${Date.now()}`);
  await page.getByRole("button", { name: "Agendar" }).click();
  await page.waitForURL(/\/calendar\/[0-9a-f-]{36}\?ok=/);

  // every status change is confirmed in a dialog; "Volver" changes nothing
  await page.getByRole("button", { name: "No asistió" }).click();
  await expect(page.getByRole("dialog")).toContainText("¿Cambiar el estado a «No asistió»?");
  await page.getByRole("button", { name: "Volver" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("button", { name: "Completada" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Falta por cobrar: $900");
  await dialog.getByLabel("Aún no ha pagado").check();
  await dialog.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Cita completada; queda marcada con pago pendiente")).toBeVisible();
  await expect(page.getByText("Servicio completado; falta cobrar $900.")).toBeVisible();

  await page.goto(`/calendar?date=${date}&due=1`);
  await expect(page.locator("[data-testid=appt]", { hasText: "Cierre E2E" })).toContainText(/Falta pago/i);
  await page.locator("[data-testid=appt]", { hasText: "Cierre E2E" }).click();
  await page.getByTestId("quick-view").getByRole("link", { name: "Abrir cita" }).click();

  await page.getByRole("button", { name: "Cobrar saldo" }).click();
  await page.getByRole("dialog").getByLabel("Efectivo").check();
  await page.getByRole("dialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByText("Pago registrado")).toBeVisible();
  await expect(page.getByText(/falta cobrar/)).toBeHidden();
  expect(errors).toEqual([]);
});
