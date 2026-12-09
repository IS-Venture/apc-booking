import "server-only";
import { Resend } from "resend";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { emailLog, messageTemplates } from "@/db/schema";
import { renderTemplate } from "../templates";
import { getSettings } from "../settings";
import { pick, type Locale } from "../i18n";

export type EmailInput = { to: string; subject: string; text: string; templateKey?: string };

/**
 * Sends through Resend when RESEND_API_KEY is set; otherwise only logs the
 * email (Ajustes → Correos enviados shows the log, handy in development).
 */
export async function sendEmail(e: EmailInput): Promise<{ ok: boolean; id?: string; error?: string }> {
  const [log] = await db.insert(emailLog).values({ toEmail: e.to, subject: e.subject, templateKey: e.templateKey, bodyText: e.text, status: "queued" }).returning();
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    await db.update(emailLog).set({ status: "logged" }).where(eq(emailLog.id, log.id));
    if (process.env.NODE_ENV !== "test") console.info(`[email:logged] to=${e.to} subject="${e.subject}"\n${e.text}`);
    return { ok: true, id: log.id };
  }
  try {
    const s = await getSettings(db);
    const resend = new Resend(key);
    const { data, error } = await resend.emails.send({
      from: s["studio.email_from"],
      to: e.to,
      subject: e.subject,
      text: e.text,
      html: toHtml(e.text, s["brand.primary_color"], s["studio.name"]),
    });
    if (error) throw new Error(error.message);
    await db.update(emailLog).set({ status: "sent", providerId: data?.id }).where(eq(emailLog.id, log.id));
    return { ok: true, id: data?.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.update(emailLog).set({ status: "failed", error: msg }).where(eq(emailLog.id, log.id));
    console.error("[email] failed", msg);
    return { ok: false, error: msg };
  }
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function toHtml(text: string, color: string, studio: string) {
  const body = esc(text)
    .replace(/(https?:\/\/[^\s]+)/g, `<a href="$1" style="color:${color}">$1</a>`)
    .split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#faf7f2;font-family:Georgia,serif;color:#1f1a17">
<div style="max-width:560px;margin:0 auto;padding:32px 24px"><div style="font-size:20px;letter-spacing:.08em;margin-bottom:24px">${esc(studio)}</div>
<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55">${body}</div></div></body></html>`;
}

/** Renders a message template (Ajustes → Plantillas) and emails it. Missing/inactive templates are skipped. */
export async function sendTemplateEmail(key: string, to: string | null | undefined, vars: Record<string, string | number | null | undefined>, locale: Locale = "es") {
  if (!to) return { ok: false, error: "no_email" };
  const [tpl] = await db.select().from(messageTemplates).where(eq(messageTemplates.key, key));
  if (!tpl || !tpl.active) return { ok: false, error: "template_missing" };
  const s = await getSettings(db);
  const all = { studio: s["studio.name"], studio_whatsapp: s["studio.whatsapp_e164"], ...vars };
  // English clients get the English text when one was written in Ajustes → Plantillas; otherwise Spanish.
  const subject = pick(locale, tpl.subjectEs ?? tpl.name, tpl.subjectEn);
  return sendEmail({ to, subject: renderTemplate(subject, all), text: renderTemplate(pick(locale, tpl.bodyEs, tpl.bodyEn), all), templateKey: key });
}

export async function alertStaff(subject: string, text: string) {
  const s = await getSettings(db);
  for (const to of s["studio.staff_alert_emails"]) await sendEmail({ to, subject: `[APC] ${subject}`, text, templateKey: "staff_alert" });
}
