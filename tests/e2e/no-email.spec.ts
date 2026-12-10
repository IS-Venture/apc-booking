import { test, expect, type Page } from "@playwright/test";

async function setEmail(page: Page, on: boolean) {
  await page.goto("/api/dev/login?email=ines@example.com");
  await page.goto("/settings?topic=messages");
  const sw = page.getByRole("switch", { name: "Avisos por correo" });
  if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
  await expect(page.getByRole("switch", { name: "Avisos por correo" })).toHaveAttribute("aria-checked", String(on));
}

/** Ajustes → "Avisos por correo" off: the bride form needs no email and the quote notice waits on Today for WhatsApp. */
test("a studio without email: bride form, quote notice on Today, sent from WhatsApp", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setEmail(page, false);
  try {
    const d = new Date(Date.now() + (200 + Math.floor(Math.random() * 300)) * 86_400_000).toISOString().slice(0, 10);
    const name = `Novia SinCorreo ${Date.now().toString(36)}`;
    const bride = await (await browser.newContext()).newPage();
    await bride.goto(`/novias?fecha=${d}`);
    await bride.locator("label:has-text('Daniela')").first().click();
    await bride.selectOption("select[name=destinationId]", { index: 1 });
    await bride.getByRole("button", { name: "Continuar" }).click();
    await expect(bride.getByText("Correo (opcional)")).toBeVisible();
    await bride.fill("input[name=fullName]", name);
    await bride.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
    await bride.check("input[name=privacy]");
    await bride.waitForTimeout(3_200); // bot check
    await bride.getByRole("button", { name: "Quiero mi cotización" }).click();
    await bride.waitForURL("**/novias/gracias");
    await expect(bride.getByText(/por WhatsApp muy pronto/)).toBeVisible();

    // the quote notice cannot go by email: it waits on Today with the WhatsApp text ready
    await page.goto("/brides");
    await page.getByText(name).first().click();
    await page.getByRole("link", { name: /v1/ }).first().click();
    await expect(page.getByText("por WhatsApp o Instagram")).toBeVisible();
    await page.getByRole("button", { name: "Marcar como enviada" }).click();
    await expect(page.getByText(/quedó en Hoy/)).toBeVisible();
    await page.goto("/today");
    const item = page.locator("li", { hasText: name }).filter({ hasText: "Cotización enviada" });
    await expect(item).toBeVisible();
    expect(await item.getByRole("link", { name: "Abrir WhatsApp con el texto" }).getAttribute("href")).toMatch(/^https:\/\/wa\.me\/52\d{10}\?text=.*quote/);
    await item.getByRole("button", { name: "Ya lo envié" }).click();
    await expect(page.getByText("Aviso marcado como enviado")).toBeVisible();
    await expect(page.locator("li", { hasText: name }).filter({ hasText: "Cotización enviada" })).toHaveCount(0);
    // the "request received" notice is not needed any more: dismiss it
    await page.locator("li", { hasText: name }).filter({ hasText: "Solicitud de novia recibida" }).getByRole("button", { name: "Descartar" }).click();
    await expect(page.locator("li", { hasText: name })).toHaveCount(0);
  } finally {
    await setEmail(page, true);
  }
  expect(errors).toEqual([]);
});
