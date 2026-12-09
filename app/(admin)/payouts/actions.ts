"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth/session";
import { asStaff, type Tx } from "@/lib/db";
import { back, friendlyError, isRedirect, str } from "@/lib/actions";
import { audit } from "@/lib/audit";
import { artistCommissions, artistPayouts } from "@/db/schema";
import { mondayOf, parsePercent } from "@/lib/payouts";
import { loadPayoutWeeks, type ArtistWeek } from "@/lib/payouts/service";

const ret = (fd: FormData, def: string) => {
  const r = str(fd, "_return");
  return r.startsWith("/") && !r.startsWith("//") ? r : def;
};

function weekOf(fd: FormData): string | null {
  const w = str(fd, "week");
  return /^\d{4}-\d{2}-\d{2}$/.test(w) && mondayOf(w) === w ? w : null;
}

/** Owner sets an artist's commission (Ajustes → artist, or the payouts page). */
export async function saveCommission(fd: FormData) {
  const staff = await requireStaff("payouts");
  const artistId = str(fd, "artistId");
  const to = ret(fd, `/settings/artists/${artistId}`);
  const percentBp = parsePercent(str(fd, "percent") || "0");
  if (percentBp === null) back(to, { error: "Comisión inválida: escribe un porcentaje entre 0 y 100." });
  const feeRaw = str(fd, "weddingFee").replace(/[,$\s]/g, "");
  const fee = feeRaw === "" ? 0 : Number(feeRaw);
  if (!Number.isFinite(fee) || fee < 0) back(to, { error: "Pago por boda inválido." });
  const weddingFeeCents = Math.round(fee * 100);
  try {
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select().from(artistCommissions).where(eq(artistCommissions.artistId, artistId));
      await tx.insert(artistCommissions).values({ artistId, percentBp, weddingFeeCents })
        .onConflictDoUpdate({ target: artistCommissions.artistId, set: { percentBp, weddingFeeCents } });
      await audit(tx, staff.id, before ? "update" : "create", "artist_commissions", artistId, before ?? null, { percentBp, weddingFeeCents });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(to, { error: friendlyError(e) });
  }
  revalidatePath("/payouts");
  back(to, { ok: "Comisión guardada" });
}

/** Records the week as paid with the amounts as they are now (recomputed here, never taken from the form). */
async function recordPaid(tx: Tx, staffId: string, w: ArtistWeek) {
  const v = {
    appointments: w.totals.appointments, weddings: w.totals.weddings, salesCents: w.totals.salesCents,
    amountCents: w.totals.totalCents, currency: w.totals.currency, percentBp: w.rate.percentBp, weddingFeeCents: w.rate.weddingFeeCents,
    paidAt: new Date(), paidBy: staffId,
  };
  await tx.insert(artistPayouts).values({ artistId: w.artist.id, weekStart: w.weekStart, ...v })
    .onConflictDoUpdate({ target: [artistPayouts.artistId, artistPayouts.weekStart], set: v });
  await audit(tx, staffId, w.paid ? "update" : "create", "artist_payouts", `${w.artist.id}:${w.weekStart}`, w.paid ?? null, v);
}

export async function markPayoutPaid(fd: FormData) {
  const staff = await requireStaff("payouts");
  const week = weekOf(fd);
  const to = ret(fd, "/payouts");
  if (!week) back(to, { error: "Semana inválida" });
  const artistId = str(fd, "artistId");
  try {
    await asStaff(staff.id, async (tx) => {
      const [w] = await loadPayoutWeeks(tx, week, week, artistId);
      if (!w || w.totals.totalCents <= 0) throw new Error("No hay nada que pagar esa semana.");
      await recordPaid(tx, staff.id, w);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(to, { error: friendlyError(e) });
  }
  revalidatePath("/payouts");
  back(to, { ok: "Marcado como pagado" });
}

export async function markWeekPaid(fd: FormData) {
  const staff = await requireStaff("payouts");
  const week = weekOf(fd);
  const to = ret(fd, "/payouts");
  if (!week) back(to, { error: "Semana inválida" });
  try {
    await asStaff(staff.id, async (tx) => {
      const due = (await loadPayoutWeeks(tx, week, week)).filter((w) => w.state === "unpaid" || w.state === "changed");
      if (!due.length) throw new Error("No hay nada que pagar esa semana.");
      for (const w of due) await recordPaid(tx, staff.id, w);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(to, { error: friendlyError(e) });
  }
  revalidatePath("/payouts");
  back(to, { ok: "Semana marcada como pagada" });
}

export async function undoPayout(fd: FormData) {
  const staff = await requireStaff("payouts");
  const week = weekOf(fd);
  const to = ret(fd, "/payouts");
  if (!week) back(to, { error: "Semana inválida" });
  const artistId = str(fd, "artistId");
  try {
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.delete(artistPayouts).where(and(eq(artistPayouts.artistId, artistId), eq(artistPayouts.weekStart, week))).returning();
      if (before) await audit(tx, staff.id, "delete", "artist_payouts", `${artistId}:${week}`, before, null);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(to, { error: friendlyError(e) });
  }
  revalidatePath("/payouts");
  back(to, { ok: "Pago deshecho" });
}
