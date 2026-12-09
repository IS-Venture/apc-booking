"use server";
import { createLoginToken } from "@/lib/auth/session";
import { sendTemplateEmail } from "@/lib/notifications/email";
import { appUrl, back, str } from "@/lib/actions";
import { normalizeEmail } from "@/lib/clients/normalize";
import { db } from "@/lib/db";
import { staffUsers } from "@/db/schema";
import { sql } from "drizzle-orm";

export async function requestLink(fd: FormData) {
  const email = normalizeEmail(str(fd, "email"));
  if (!email) back("/login", { error: "Escribe un correo válido." });
  const token = await createLoginToken(email);
  if (token) {
    const url = appUrl(`/auth/callback?token=${encodeURIComponent(token)}`);
    const [u] = await db.select({ name: staffUsers.name }).from(staffUsers).where(sql`lower(${staffUsers.email}) = ${email}`);
    await sendTemplateEmail("login_link", email, { name: u?.name ?? "", url });
    if (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production") {
      back(`/login?sent=1&dev_link=${encodeURIComponent(url)}`, {});
    }
  }
  // Same answer for unknown emails, so the form does not reveal who has an account.
  back("/login?sent=1", {});
}
