import { eq, or, sql } from "drizzle-orm";
import { isUniqueViolation, type Executor } from "../db";
import { appointments, bridalBookings, bridalInquiries, chatNotices, clients, conversations, paymentInstallments, payments } from "@/db/schema";
import { normalizeEmail, normalizeHandle, normalizePhone, sameName } from "./normalize";

export type ClientInput = { fullName?: string | null; phone?: string | null; instagram?: string | null; email?: string | null; whatsappBsuid?: string | null; source?: string | null; language?: "es" | "en" | null };

/** Find a client by phone, Instagram handle, WhatsApp id or email; fill in missing details. */
export async function findClient(ex: Executor, input: ClientInput) {
  const phone = normalizePhone(input.phone);
  const ig = normalizeHandle(input.instagram);
  const email = normalizeEmail(input.email);
  const conds = [
    phone ? eq(clients.phoneE164, phone) : undefined,
    ig ? eq(clients.instagramHandle, ig) : undefined,
    input.whatsappBsuid ? eq(clients.whatsappBsuid, input.whatsappBsuid) : undefined,
  ].filter(Boolean);
  if (conds.length) {
    const [hit] = await ex.select().from(clients).where(or(...conds)).limit(1);
    if (hit) return hit;
  }
  if (email) {
    const [hit] = await ex.select().from(clients).where(sql`lower(${clients.email}) = ${email}`).limit(1);
    // the same email with another phone and another name is another person (emails are not unique): her phone would be lost
    const other = !!hit && !!phone && !!hit.phoneE164 && hit.phoneE164 !== phone && !!input.fullName && !sameName(hit.fullName, input.fullName);
    if (hit && !other) return hit;
  }
  return null;
}

export async function findOrCreateClient(ex: Executor, input: ClientInput) {
  const phone = normalizePhone(input.phone);
  const ig = normalizeHandle(input.instagram);
  const email = normalizeEmail(input.email);
  const existing = await findClient(ex, input);
  if (existing) {
    const patch: Partial<typeof clients.$inferInsert> = {};
    if (!existing.phoneE164 && phone) patch.phoneE164 = phone;
    if (!existing.instagramHandle && ig) patch.instagramHandle = ig;
    if (!existing.email && email) patch.email = email;
    if (!existing.whatsappBsuid && input.whatsappBsuid) patch.whatsappBsuid = input.whatsappBsuid;
    if (input.language && existing.language !== input.language) patch.language = input.language; // last language the client used on a form
    if ((!existing.fullName || existing.fullName.startsWith("+") || existing.fullName.startsWith("@")) && input.fullName) patch.fullName = input.fullName;
    if (Object.keys(patch).length) {
      const save = (p: typeof patch) => ex.transaction(async (sp) => (await sp.update(clients).set(p).where(eq(clients.id, existing.id)).returning())[0]);
      try {
        // savepoint: a refused update must not abort the caller's transaction (the bride's inquiry would be lost)
        return await save(patch);
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        // another client already owns that phone/handle: leave those as they are, keep the rest
        const { phoneE164: _p, instagramHandle: _i, whatsappBsuid: _w, ...rest } = patch;
        return Object.keys(rest).length ? await save(rest) : existing;
      }
    }
    return existing;
  }
  const [created] = await ex.insert(clients).values({
    fullName: input.fullName?.trim() || (phone ?? (ig ? `@${ig}` : email ?? "Sin nombre")),
    phoneE164: phone, instagramHandle: ig, email, whatsappBsuid: input.whatsappBsuid ?? null, source: input.source ?? null,
    language: input.language ?? "es",
  }).returning();
  return created;
}

/** A name the app filled in from a phone, a handle or nothing: not one to show the client. */
export const isPlaceholderName = (n: string) => n.startsWith("@") || n.startsWith("+") || n === "Sin nombre";

/** Merge `fromId` into `intoId`: moves every record, fills empty fields, deletes the duplicate. */
export async function mergeClients(ex: Executor, intoId: string, fromId: string) {
  if (intoId === fromId) throw new Error("Es el mismo cliente");
  const [into] = await ex.select().from(clients).where(eq(clients.id, intoId));
  const [from] = await ex.select().from(clients).where(eq(clients.id, fromId));
  if (!into || !from) throw new Error("Cliente no encontrado");
  await ex.update(appointments).set({ clientId: intoId }).where(eq(appointments.clientId, fromId));
  await ex.update(bridalInquiries).set({ clientId: intoId }).where(eq(bridalInquiries.clientId, fromId));
  await ex.update(bridalBookings).set({ clientId: intoId }).where(eq(bridalBookings.clientId, fromId));
  await ex.update(conversations).set({ clientId: intoId }).where(eq(conversations.clientId, fromId));
  await ex.update(paymentInstallments).set({ clientId: intoId }).where(eq(paymentInstallments.clientId, fromId));
  await ex.update(payments).set({ clientId: intoId }).where(eq(payments.clientId, fromId));
  await ex.update(chatNotices).set({ clientId: intoId }).where(eq(chatNotices.clientId, fromId));
  await ex.delete(clients).where(eq(clients.id, fromId));
  await ex.update(clients).set({
    fullName: isPlaceholderName(into.fullName) && !isPlaceholderName(from.fullName) ? from.fullName : into.fullName,
    phoneE164: into.phoneE164 ?? from.phoneE164,
    instagramHandle: into.instagramHandle ?? from.instagramHandle,
    whatsappBsuid: into.whatsappBsuid ?? from.whatsappBsuid,
    email: into.email ?? from.email,
    handoffCode: into.handoffCode ?? from.handoffCode,
    notes: [into.notes, from.notes].filter(Boolean).join("\n---\n") || null,
    tags: [...new Set([...into.tags, ...from.tags])],
    stripeCustomerId: into.stripeCustomerId ?? from.stripeCustomerId,
  }).where(eq(clients.id, intoId));
}
