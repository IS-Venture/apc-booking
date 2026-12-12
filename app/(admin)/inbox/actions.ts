"use server";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { canMergeClients } from "@/lib/auth/permissions";
import { asStaff, db } from "@/lib/db";
import { conversations, bridalInquiries } from "@/db/schema";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { addNote, markRepliedExternally, prepareDraft, sendReply } from "@/lib/inbox/service";
import { claimWebhookEvent, ingestMessageEvent } from "@/lib/inbox/ingest";
import { findOrCreateClient, mergeClients } from "@/lib/clients/match";
import { prepareHandoff } from "@/lib/clients/link";
import { audit } from "@/lib/audit";

const ret = (id: string) => `/inbox/${id}`;

export async function sendMessage(fd: FormData) {
  const staff = await requireStaff("inbox.reply");
  const id = str(fd, "id");
  let mock = false;
  try {
    const r = await asStaff(staff.id, (tx) => sendReply(tx, id, str(fd, "body"), staff.id));
    mock = r.mock;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  revalidatePath("/inbox");
  back(ret(id), { ok: mock ? "Guardado (modo prueba: Zernio no está configurado, no salió a la clienta)" : "Mensaje enviado" });
}

export async function markExternal(fd: FormData) {
  const staff = await requireStaff("inbox.reply");
  const id = str(fd, "id");
  try {
    await asStaff(staff.id, (tx) => markRepliedExternally(tx, id, str(fd, "body") || null, staff.id));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  back(ret(id), { ok: "Marcada como respondida" });
}

export async function saveNote(fd: FormData) {
  const staff = await requireStaff("inbox");
  const id = str(fd, "id");
  try {
    await asStaff(staff.id, (tx) => addNote(tx, id, str(fd, "body"), staff.id));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  back(ret(id), { ok: "Nota agregada" });
}

export async function updateConversation(fd: FormData) {
  const staff = await requireStaff("inbox.reply");
  const id = str(fd, "id");
  try {
    const patch: Partial<typeof conversations.$inferInsert> = {};
    if (fd.has("status")) patch.status = str(fd, "status") as "needs_reply" | "waiting_client" | "closed";
    if (fd.has("assigneeId")) patch.assigneeId = str(fd, "assigneeId") || null;
    if (fd.has("tags")) patch.tags = fd.getAll("tags").map(String).filter(Boolean);
    await asStaff(staff.id, (tx) => tx.update(conversations).set(patch).where(eq(conversations.id, id)));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  revalidatePath("/inbox");
  back(ret(id), { ok: "Guardado" });
}

export async function regenerateDraft(fd: FormData) {
  const staff = await requireStaff("inbox.reply");
  const id = str(fd, "id");
  try {
    await asStaff(staff.id, (tx) => prepareDraft(tx, id, { force: true }));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  back(ret(id), { ok: "Borrador actualizado" });
}

/** Creates a bridal inquiry from a conversation (the client fills the rest via the form link or staff completes it). */
export async function createInquiryFromConversation(fd: FormData) {
  const staff = await requireStaff("brides");
  const id = str(fd, "id");
  let inquiryId = "";
  try {
    inquiryId = await asStaff(staff.id, async (tx) => {
      const [c] = await tx.select().from(conversations).where(eq(conversations.id, id));
      if (!c?.clientId) throw new Error("La conversación no tiene clienta");
      const date = str(fd, "weddingDate");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Indica la fecha de la boda");
      const [inq] = await tx.insert(bridalInquiries).values({
        clientId: c.clientId, weddingDate: date, option: "team", sourceConversationId: c.id, howFound: c.channel === "instagram" ? "Instagram" : "WhatsApp",
      }).returning();
      await tx.update(conversations).set({ inquiryId: inq.id }).where(eq(conversations.id, id));
      return inq.id;
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  back(`/brides/${inquiryId}`, { ok: "Solicitud creada desde el Inbox" });
}

/** Dev/test helper: inject an inbound message as if Zernio had delivered it. */
export async function simulateInbound(fd: FormData) {
  await requireStaff("inbox.reply");
  if (process.env.NODE_ENV === "production" && process.env.ZERNIO_API_KEY) back("/inbox", { error: "Solo disponible en modo prueba" });
  const channel = str(fd, "channel") === "instagram" ? "instagram" : "whatsapp";
  const who = str(fd, "from") || (channel === "whatsapp" ? "+523312345678" : "clienta.demo");
  const name = str(fd, "name") || "Clienta Demo";
  const text = str(fd, "text") || "Hola, ¿tienen disponible para maquillaje?";
  const convKey = `sim_${channel}_${who.replace(/\W/g, "")}`;
  const evId = randomUUID();
  let convId = "";
  const r = await db.transaction(async (tx) => {
    await claimWebhookEvent(tx, "zernio", evId, "message.received");
    if (channel === "instagram") await findOrCreateClient(tx, { instagram: who, fullName: name, source: "instagram" });
    return ingestMessageEvent(tx, {
      id: evId, event: "message.received",
      message: { id: `m_${evId}`, platformMessageId: `pm_${evId}`, conversationId: convKey, platform: channel, direction: "incoming", text, attachments: [], sentAt: new Date().toISOString(),
        sender: channel === "whatsapp" ? { id: who.replace(/\D/g, ""), name, phoneNumber: who } : { id: `ig_${who}`, name, username: who.replace(/^@/, "") } },
      conversation: { participantName: name, participantUsername: channel === "instagram" ? who.replace(/^@/, "") : undefined },
      account: { accountId: "sim", platform: channel },
    });
  });
  convId = r?.conversationId ?? "";
  if (convId) await prepareDraft(db, convId);
  back(convId ? `/inbox/${convId}` : "/inbox", { ok: "Mensaje simulado recibido" });
}

/** "Pasar a WhatsApp": fills the reply box with her personal WhatsApp link (Instagram chats). */
export async function handoffToWhatsapp(fd: FormData) {
  const staff = await requireStaff("inbox.reply");
  const id = str(fd, "id");
  try {
    await asStaff(staff.id, (tx) => prepareHandoff(tx, id));
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  back(ret(id), { ok: "Mensaje listo en la respuesta: envíalo. Cuando escriba por WhatsApp, ese chat quedará en su ficha." });
}

/** Joins another record of the same person (e.g. her WhatsApp record) into this chat's client. */
export async function joinClient(fd: FormData) {
  const staff = await requireStaff("clients");
  const id = str(fd, "id");
  // merging moves appointments and payments, which only owner/admin may write
  if (!canMergeClients(staff)) back(ret(id), { error: "Unir fichas requiere acceso a clientes, citas, mensajes y pagos." });
  try {
    await asStaff(staff.id, async (tx) => {
      const [c] = await tx.select().from(conversations).where(eq(conversations.id, id));
      if (!c?.clientId) throw new Error("Esta conversación no tiene clienta");
      await mergeClients(tx, c.clientId, str(fd, "from"));
      await audit(tx, staff.id, "client.merge", "clients", c.clientId, { from: str(fd, "from") }, { into: c.clientId });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret(id), { error: friendlyError(e) });
  }
  revalidatePath("/inbox");
  back(ret(id), { ok: "Fichas unidas: sus chats de Instagram y WhatsApp quedaron en una sola ficha" });
}
