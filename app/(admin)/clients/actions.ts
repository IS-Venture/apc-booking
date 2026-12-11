"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { canMergeClients } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { clients } from "@/db/schema";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { normalizeEmail, normalizeHandle, normalizePhone } from "@/lib/clients/normalize";
import { findOrCreateClient, mergeClients } from "@/lib/clients/match";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";

export async function saveClient(fd: FormData) {
  const staff = await requireStaff("clients");
  const id = str(fd, "id");
  const ret = id ? `/clients/${id}` : "/clients";
  try {
    const phone = str(fd, "phone");
    const patch = {
      fullName: str(fd, "fullName") || "Sin nombre",
      phoneE164: phone ? normalizePhone(phone) : null,
      instagramHandle: normalizeHandle(str(fd, "instagram")),
      email: normalizeEmail(str(fd, "email")),
      notes: str(fd, "notes") || null,
      tags: str(fd, "tags").split(",").map((t) => t.trim()).filter(Boolean),
      language: str(fd, "language") === "en" ? ("en" as const) : ("es" as const),
    };
    if (phone && !patch.phoneE164) throw new Error("Teléfono inválido. Usa 10 dígitos o formato +52…");
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select().from(clients).where(eq(clients.id, id));
      await tx.update(clients).set(patch).where(eq(clients.id, id));
      await audit(tx, staff.id, "client.update", "clients", id, before, patch);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(ret, { error: friendlyError(e) });
  }
  revalidatePath(ret);
  back(ret, { ok: "Clienta guardada" });
}

export async function createClient(fd: FormData) {
  const staff = await requireStaff("clients");
  let id = "";
  try {
    const c = await asStaff(staff.id, (tx) => findOrCreateClient(tx, { fullName: str(fd, "fullName"), phone: str(fd, "phone"), instagram: str(fd, "instagram"), email: str(fd, "email"), source: "staff" }));
    id = c.id;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back("/clients", { error: friendlyError(e) });
  }
  redirect(`/clients/${id}?ok=${encodeURIComponent("Clienta lista (si ya existía se abrió su ficha)")}`);
}

export async function mergeClient(fd: FormData) {
  const staff = await requireStaff("clients");
  const into = str(fd, "into");
  const from = str(fd, "from");
  // merging moves appointments and payments, which only owner/admin may write
  if (!canMergeClients(staff)) back(`/clients/${into}`, { error: "Unir fichas requiere acceso a clientes, citas, mensajes y pagos." });
  try {
    await asStaff(staff.id, async (tx) => {
      await mergeClients(tx, into, from);
      await audit(tx, staff.id, "client.merge", "clients", into, { from }, { into });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(`/clients/${into}`, { error: friendlyError(e) });
  }
  back(`/clients/${into}`, { ok: "Clientas unidas: todo el historial quedó en esta ficha" });
}
