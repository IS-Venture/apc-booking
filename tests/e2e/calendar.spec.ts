import { test, expect, type Page } from "@playwright/test";

/** A Wednesday at least `min` days ahead (all seeded artists work Wednesdays). */
function wednesday(min: number) {
  const d = new Date(Date.now() + min * 86_400_000);
  while (d.getUTCDay() !== 3) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function createAppt(page: Page, date: string, time: string, name: string) {
  await page.goto(`/calendar/new?date=${date}&time=${time}`);
  // Nueva cita: a free block, confirmed without a deposit, nothing sent to the client
  await page.getByText("Bloque libre (sin servicio)").click();
  await page.getByText("Confirmar sin anticipo").click();
  await page.locator("label", { hasText: "Mandarle la confirmación" }).click();
  await page.selectOption("select[name=artistId]", { label: "Itzel" });
  await page.locator("summary", { hasText: "Más opciones" }).click();
  await page.fill("input[name=durationMin]", "30");
  await page.fill("input[name=clientName]", name);
  await page.getByRole("button", { name: "Agendar" }).click();
  await page.waitForURL(/\/calendar\/[0-9a-f-]{36}\?ok=/);
}

test("quick view, move mode, client search and the cancelled toggle", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/api/dev/login?email=asistente@example.com");
  const date = wednesday(300 + Math.floor(Math.random() * 300));
  const name = `Vista E2E ${Date.now()}`;
  await createAppt(page, date, "10:00", name);

  await page.goto(`/calendar?date=${date}&artist=`);
  const appt = page.locator("[data-testid=appt]", { hasText: name });
  await appt.click();
  const quick = page.getByTestId("quick-view");
  await expect(quick).toContainText(name);
  await expect(page).toHaveURL(/\/calendar\?/); // a plain click no longer leaves the calendar

  // move mode: tap the new slot instead of dragging (what phones and tablets use)
  await quick.getByRole("button", { name: "Mover" }).click();
  await expect(page.getByTestId("move-mode")).toBeVisible();
  const col = page.getByTestId("col-Itzel");
  const box = (await col.boundingBox())!;
  const noon = (await page.getByText("12:00", { exact: true }).first().boundingBox())!; // the hour label in the time column
  await page.mouse.click(box.x + 20, noon.y + 4);
  const dialog = page.getByTestId("move-dialog");
  await expect(dialog).toContainText("12:00");
  await dialog.getByRole("button", { name: "Reprogramar" }).click();
  await expect(appt).toContainText("12:00");

  // search by client finds it on any date
  await page.goto(`/calendar?q=${encodeURIComponent(name)}`);
  await expect(page.getByTestId("client-search")).toContainText(name);

  // cancel from the quick view; it disappears unless "Mostrar canceladas" is on
  await page.goto(`/calendar?date=${date}`);
  await appt.click();
  await quick.getByRole("button", { name: "Cancelar cita" }).click();
  await quick.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(appt).toBeHidden();
  await page.goto(`/calendar?date=${date}&cancelled=1`);
  await expect(appt).toHaveAttribute("data-status", "cancelled");
  expect(errors).toEqual([]);
});

test("an open calendar shows changes made by another staff member", async ({ page, browser }) => {
  await page.goto("/api/dev/login?email=asistente@example.com");
  const date = wednesday(300 + Math.floor(Math.random() * 300));
  await page.goto(`/calendar?date=${date}`);
  await expect(page.getByTestId("col-Itzel")).toBeVisible();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto("/api/dev/login?email=ines@example.com");
  const name = `En vivo E2E ${Date.now()}`;
  await createAppt(p2, date, "15:00", name);
  await other.close();

  await expect(page.locator("[data-testid=appt]", { hasText: name })).toBeVisible({ timeout: 45_000 });
});
