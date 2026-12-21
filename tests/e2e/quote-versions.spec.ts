import { test, expect } from "@playwright/test";

/** A sent quote is never edited in place; the bride's link opens the newest sent version. Needs ALLOW_DEV_LOGIN=1. */
test("editing a sent quote creates a new version; the old link follows it once sent", async ({ page, browser }) => {
  const d = new Date(Date.now() + (200 + Math.floor(Math.random() * 300)) * 86_400_000).toISOString().slice(0, 10);
  const name = `Novia Versiones ${Date.now().toString(36)}`;
  await page.goto(`/novias?fecha=${d}`);
  await page.locator("label:has-text('Daniela')").first().click();
  await page.selectOption("select[name=destinationId]", { index: 1 });
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.fill("input[name=fullName]", name);
  await page.fill("input[name=phone]", `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`);
  await page.fill("input[name=email]", `versiones.${Date.now()}@example.com`);
  await page.check("input[name=privacy]");
  await page.waitForTimeout(3_200);
  await page.getByRole("button", { name: "Quiero mi cotización" }).click();
  await page.waitForURL("**/novias/gracias");

  await page.goto("/api/dev/login?email=camila@example.com");
  await page.goto("/brides");
  await page.getByText(name).first().click();
  await page.getByRole("link", { name: /v1/ }).first().click();

  // a discount is typed as a plain amount and always stored and shown as negative
  await page.getByRole("region", { name: "Descuentos" }).getByRole("button", { name: "Agregar línea" }).click();
  await expect(page.locator("select[name^=new_kind_]")).toHaveValue("discount");
  await page.fill("input[name^=new_label_]", "Descuento prueba");
  await page.fill("input[name^=new_unit_]", "1500");
  await expect(page.getByText("1 cambio(s) sin guardar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Marcar como enviada" })).toBeDisabled(); // not sent with unsaved changes
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.locator("[data-line]", { hasText: "-$1,500" }).locator("input[name^=unit_]")).toHaveValue("-1500");

  // a draft: staff preview it from the editor (page and PDF); without a session it does not exist
  const draftLink = (await page.getByRole("link", { name: "Vista de la novia" }).getAttribute("href"))!;
  const pdfButton = page.getByRole("link", { name: "PDF en español" });
  await expect(page.getByRole("link", { name: "PDF en inglés" })).toHaveAttribute("href", /lang=en/);
  const draftPdf = (await pdfButton.getAttribute("href"))!;
  const staffTab = await page.context().newPage();
  await staffTab.goto(draftLink);
  await expect(staffTab.getByText(/Vista previa del equipo/)).toBeVisible();
  await expect(staffTab.getByText("−$1,500")).toBeVisible();
  await expect(staffTab.getByRole("button", { name: /Acepto/ })).toHaveCount(0);
  await staffTab.close();
  // the PDF is a download (opening it in a new tab did nothing in Safari)
  const download = page.waitForEvent("download");
  await pdfButton.click();
  expect((await download).suggestedFilename()).toBe("cotizacion-v1.pdf");
  const pdf = await page.request.get(draftPdf);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect(pdf.headers()["content-disposition"]).toContain("attachment");
  const anon = await browser.newContext();
  expect((await anon.request.get(draftLink)).status()).toBe(404);
  expect((await anon.request.get(draftPdf)).status()).toBe(404);
  await anon.close();

  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByRole("button", { name: "Reenviar" })).toBeVisible();
  const v1Link = (await page.getByRole("link", { name: "Vista de la novia" }).getAttribute("href"))!;
  const v1Url = page.url();

  // edit the sent v1: a v2 draft is created, v1 is untouched
  await page.locator("input[name^=unit_]").first().fill("99999");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText(/Se creó la versión 2/)).toBeVisible();
  expect(page.url()).not.toBe(v1Url);

  const bride = await (await browser.newContext()).newPage();
  await bride.goto(v1Link);
  await expect(bride.getByText("Versión 1")).toBeVisible();
  await expect(bride.getByText("99,999")).toHaveCount(0);

  // send v2: the old link now opens v2
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByRole("button", { name: "Reenviar" })).toBeVisible();
  await bride.goto(v1Link);
  await expect(bride.getByText("Versión 2")).toBeVisible();
  expect(bride.url()).not.toContain(v1Link);
});
