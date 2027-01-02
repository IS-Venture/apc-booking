"use server";
import { trStaff } from "@/lib/staff-i18n";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { asStaff } from "@/lib/db";
import { bridalInquiries, destinations, quoteLines, quotes, type LineKind, type Stage } from "@/db/schema";
import { back, friendlyError, isRedirect, str, int, bool } from "@/lib/actions";
import { parseMoneyToCents } from "@/lib/format";
import { generateQuote, duplicateQuote, markQuoteDrafted, recomputeQuote, inquiryDay, issueText, setAssignment, fitAssignment, loadBridalArtists } from "@/lib/bridal/service";
import { tierFor } from "@/lib/pricing/quote";
import { sendQuote, loadQuote } from "@/lib/bridal/quotes";
import { checkQuote } from "@/lib/ai/quote-check";
import { getSettings } from "@/lib/settings";
import { findOrCreateClient } from "@/lib/clients/match";
import { todayLocal } from "@/lib/time";
import { audit } from "@/lib/audit";
import { HAIR_FOR, type HairFor } from "@/lib/availability/bridal";

const inqPath = (id: string) => `/brides/${id}`;
const qPath = (inq: string, q: string) => `/brides/${inq}/quotes/${q}`;

export async function updateInquiry(fd: FormData) {
  const id = str(fd, "id");
  const staff = await requireStaff("brides");
  try {
    await asStaff(staff.id, async (tx) => {
      const [before] = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, id));
      const patch = {
        weddingDate: str(fd, "weddingDate") || before.weddingDate,
        destinationId: str(fd, "destinationId") || null,
        destinationOther: str(fd, "destinationOther") || null,
        venue: str(fd, "venue") || null,
        readyByTime: str(fd, "readyByTime") || null,
        extraSocials: Math.max(0, int(fd, "extraSocials", 0)),
        hairInterest: (str(fd, "hairInterest") || "no") as "yes" | "unsure" | "no",
        hairFor: (HAIR_FOR as string[]).includes(str(fd, "hairFor")) ? (str(fd, "hairFor") as HairFor) : before.hairFor,
        hairSocials: str(fd, "hairInterest") === "no" || str(fd, "hairFor") === "bride" ? 0 : Math.max(0, int(fd, "hairSocials", 0)),
        notes: str(fd, "notes") || null,
        // the box shows an automatic action in the reader's language: left as it was, the stored (Spanish) text stays
        nextAction: before.nextAction && str(fd, "nextAction") === trStaff(before.nextAction, "en") ? before.nextAction : str(fd, "nextAction") || null,
        nextActionAt: str(fd, "nextActionAt") ? new Date(`${str(fd, "nextActionAt")}T15:00:00Z`) : null,
        assignedTo: str(fd, "assignedTo") || null,
      };
      const [after] = await tx.update(bridalInquiries).set(patch).where(eq(bridalInquiries.id, id)).returning();
      // other socials → the additional artists share them again; no hair → no hairstylists; hair wanted → free ones are picked
      await fitAssignment(tx, after, await getSettings(tx));
      await audit(tx, staff.id, "inquiry.update", "bridal_inquiries", id, before, patch);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(inqPath(id), { error: friendlyError(e) });
  }
  back(inqPath(id), { ok: "Datos guardados" });
}

/** Staff pick the bride's artist, the artists for the additional socials and hair. */
export async function assignArtists(fd: FormData) {
  const id = str(fd, "id");
  const staff = await requireStaff("brides");
  let clashes: { artist: string; bride: string }[] = [];
  try {
    clashes = await asStaff(staff.id, async (tx) => {
      const before = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, id));
      // the hairstylist's row also says whose hair she does and for how many guests
      if (before[0] && before[0].hairInterest !== "no" && (HAIR_FOR as string[]).includes(str(fd, "hairFor"))) {
        const hairFor = str(fd, "hairFor") as HairFor;
        const hairSocials = hairFor === "bride" ? 0 : fd.has("hairSocials") ? Math.max(0, int(fd, "hairSocials", 0)) : before[0].hairSocials;
        if (hairFor !== before[0].hairFor || hairSocials !== before[0].hairSocials) {
          await tx.update(bridalInquiries).set({ hairFor, hairSocials }).where(eq(bridalInquiries.id, id));
          await audit(tx, staff.id, "inquiry.update", "bridal_inquiries", id, { hairFor: before[0].hairFor, hairSocials: before[0].hairSocials }, { hairFor, hairSocials });
        }
      }
      // each picker sends an artist and how many socials she does (same order); empty pickers are left out
      const ids = fd.getAll("socialId").map(String);
      const counts = fd.getAll("socialCount").map((x) => Math.max(0, Math.floor(Number(x) || 0)));
      const keep = ids.map((id, n) => ({ id, n: counts[n] ?? 0 })).filter((x) => x.id);
      const a = {
        leadId: str(fd, "leadId") || null, socialIds: keep.map((x) => x.id), socialCounts: counts.length === ids.length ? keep.map((x) => x.n) : undefined,
        hairId: str(fd, "hairId") || null, hairHelperIds: fd.getAll("hairHelperId").map(String).filter(Boolean),
      };
      const r = await setAssignment(tx, id, a);
      await audit(tx, staff.id, "inquiry.artists", "bridal_inquiries", id, { artistId: before[0]?.artistId ?? null }, a);
      return r.clashes;
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(inqPath(id), { error: friendlyError(e) });
  }
  revalidatePath("/brides");
  back(inqPath(id), { ok: clashes.length ? `Artistas guardadas. Ojo, cotización pendiente ese día: ${clashes.map((c) => `${c.artist} (${c.bride})`).join(", ")}` : "Artistas guardadas" });
}

export async function setStage(fd: FormData) {
  const id = str(fd, "id");
  const staff = await requireStaff("brides");
  try {
    const stage = str(fd, "stage") as Stage;
    await asStaff(staff.id, async (tx) => {
      await tx.update(bridalInquiries).set({ stage, lostReason: stage === "lost" ? str(fd, "lostReason") || null : null }).where(eq(bridalInquiries.id, id));
      await audit(tx, staff.id, "inquiry.stage", "bridal_inquiries", id, null, { stage });
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(inqPath(id), { error: friendlyError(e) });
  }
  revalidatePath("/brides");
  back(inqPath(id), { ok: "Etapa actualizada" });
}

export async function createQuote(fd: FormData) {
  const id = str(fd, "id");
  const staff = await requireStaff("quotes");
  let qid = "";
  try {
    qid = (await asStaff(staff.id, (tx) => generateQuote(tx, id, staff.id))).id;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(inqPath(id), { error: friendlyError(e) });
  }
  redirect(qPath(id, qid));
}

export async function newVersion(fd: FormData) {
  const inq = str(fd, "inquiryId");
  const staff = await requireStaff("quotes");
  let qid = "";
  try {
    qid = (await asStaff(staff.id, (tx) => duplicateQuote(tx, str(fd, "quoteId"), staff.id))).id;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(inqPath(inq), { error: friendlyError(e) });
  }
  redirect(qPath(inq, qid));
}

/** Saves the whole line table of a draft quote (one form, one transaction). */
export async function saveQuote(fd: FormData) {
  const inq = str(fd, "inquiryId");
  const qid = str(fd, "quoteId");
  const staff = await requireStaff("quotes");
  let target = qid;
  let newVersionNo: number | null = null;
  try {
    await asStaff(staff.id, async (tx) => {
      const [q] = await tx.select().from(quotes).where(eq(quotes.id, qid));
      if (!q || !["draft", "sent"].includes(q.status)) throw new Error("Solo se pueden editar cotizaciones en borrador o enviadas.");
      // A sent quote is never edited in place: the changes go into a new draft version. The bride keeps
      // seeing the sent one until the new version is sent; then her old link opens the newest version.
      let map = (id: string) => id;
      if (q.status === "sent") {
        const copy = await duplicateQuote(tx, qid, staff.id);
        target = copy.id;
        newVersionNo = copy.version;
        map = (id: string) => copy.lineMap[id] ?? "";
      }
      const ids = fd.getAll("lineId").map(String);
      // the English texts: a field the form does not send (e.g. the assistant changing one line) is kept as it is
      const en = (k: string) => (fd.has(k) ? { v: str(fd, k).trim() || null } : null);
      for (const [n, oldId] of ids.entries()) {
        const lid = map(oldId);
        if (!lid) continue;
        if (bool(fd, `del_${oldId}`)) { await tx.delete(quoteLines).where(and(eq(quoteLines.id, lid), eq(quoteLines.quoteId, target))); continue; }
        let unit = parseMoneyToCents(str(fd, `unit_${oldId}`));
        const kind = str(fd, `kind_${oldId}`) as LineKind;
        if (kind === "discount") unit = -Math.abs(unit);
        const labelEn = en(`label_en_${oldId}`);
        const descEn = en(`desc_en_${oldId}`);
        await tx.update(quoteLines).set({
          sort: n, kind, labelEs: str(fd, `label_${oldId}`) || str(fd, `label_en_${oldId}`) || "Concepto", description: str(fd, `desc_${oldId}`).trim() || null, qty: Math.max(0, int(fd, `qty_${oldId}`, 1)), unitCents: unit,
          ...(labelEn ? { labelEn: labelEn.v } : {}), ...(descEn ? { descriptionEn: descEn.v } : {}),
          optional: bool(fd, `opt_${oldId}`), selected: bool(fd, `opt_${oldId}`) ? bool(fd, `sel_${oldId}`) : true,
        }).where(and(eq(quoteLines.id, lid), eq(quoteLines.quoteId, target)));
      }
      // new lines: any number of rows ("newRow" = each row's number; its fields end in _<number>),
      // plus the single unnumbered row the assistant sends (new_label, new_qty…). Rows without a concept are skipped.
      const added = [...fd.getAll("newRow").map((k) => `_${String(k).replace(/\D/g, "")}`), ""];
      for (const [n, sfx] of added.entries()) {
        // a line typed only in English gets the same text as its Spanish one
        const label = str(fd, `new_label${sfx}`) || str(fd, `new_label_en${sfx}`);
        if (!label) continue;
        const kind = (str(fd, `new_kind${sfx}`) || "other") as LineKind;
        let unit = parseMoneyToCents(str(fd, `new_unit${sfx}`));
        if (kind === "discount") unit = -Math.abs(unit);
        const optional = bool(fd, `new_opt${sfx}`);
        await tx.insert(quoteLines).values({ quoteId: target, sort: ids.length + n, kind, labelEs: label, description: str(fd, `new_desc${sfx}`).trim() || null, labelEn: str(fd, `new_label_en${sfx}`).trim() || null, descriptionEn: str(fd, `new_desc_en${sfx}`).trim() || null, qty: Math.max(1, int(fd, `new_qty${sfx}`, 1)), unitCents: unit, optional, selected: !optional || bool(fd, `new_sel${sfx}`) });
      }
      const notesEn = en("notesEn");
      const termsEn = en("termsEn");
      await tx.update(quotes).set({ notesEs: str(fd, "notesEs") || null, termsEs: str(fd, "termsEs") || null, ...(notesEn ? { notesEn: notesEn.v } : {}), ...(termsEn ? { termsEn: termsEn.v } : {}), validUntil: str(fd, "validUntil") || null, status: "draft", aiCheck: null }).where(eq(quotes.id, target));
      await recomputeQuote(tx, target);
      await markQuoteDrafted(tx, q.inquiryId);
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(qPath(inq, qid), { error: friendlyError(e) });
  }
  back(qPath(inq, target), { ok: newVersionNo ? `Se creó la versión ${newVersionNo} con tus cambios. Revísala y envíala; hasta entonces la novia ve la versión anterior.` : "Cotización guardada" });
}

export async function sendQuoteAction(fd: FormData) {
  const inq = str(fd, "inquiryId");
  const qid = str(fd, "quoteId");
  // the bride's page marks a quote as sent to share its PDF from there: back to her page
  const to = str(fd, "ret") === "bride" ? inqPath(inq) : qPath(inq, qid);
  const staff = await requireStaff("quotes");
  let via: string | null = null;
  try {
    via = (await asStaff(staff.id, (tx) => sendQuote(tx, qid, staff.id, { email: bool(fd, "email") }))).notice?.via ?? null;
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(to, { error: friendlyError(e) });
  }
  revalidatePath("/brides");
  back(to, {
    ok: via === "email" ? "Cotización enviada por correo. Comparte también el enlace por WhatsApp."
      : via === "chat_api" ? "Cotización enviada por WhatsApp/Instagram."
      : via === "pending" ? "Cotización lista. El mensaje para la clienta quedó en Hoy → Avisos por enviar (envíalo desde el teléfono)."
      : str(fd, "ret") === "bride" ? "Cotización marcada como enviada. Ya puedes compartir el PDF."
      : "Cotización marcada como enviada. Comparte el enlace.",
  });
}

export async function checkQuoteAction(fd: FormData) {
  const inq = str(fd, "inquiryId");
  const qid = str(fd, "quoteId");
  const staff = await requireStaff("quotes");
  try {
    await asStaff(staff.id, async (tx) => {
      const d = await loadQuote(tx, { id: qid });
      if (!d?.inq) throw new Error("Cotización no encontrada");
      const s = await getSettings(tx);
      const day = await inquiryDay(tx, d.inq, s);
      const name = (id: string | null) => day.artists.find((a) => a.id === id)?.name ?? null;
      const names = Object.fromEntries(day.artists.map((a) => [a.id, a.name]));
      const req = d.inq.requestedArtistId;
      const r = await checkQuote({
        inquiry: {
          artist: name(d.inq.artistId), requestedArtist: name(req), requestedArtistFree: req ? !!day.day.status[req]?.free : null,
          weddingDate: d.inq.weddingDate, extraSocials: d.inq.extraSocials, hairInterest: d.inq.hairInterest, readyByTime: d.inq.readyByTime, destination: d.dest?.name ?? d.inq.destinationOther, requiresTravel: !!d.dest?.requiresTravel, needsFlight: !!d.dest?.needsFlight,
        },
        quote: { totalCents: d.q.totalCents, validUntil: d.q.validUntil, flags: d.q.flags }, lines: d.lines, today: todayLocal(),
        dateAvailable: d.inq.artistId ? !!day.day.status[d.inq.artistId]?.free : null,
        teamIssues: day.issues.filter((i) => i.code !== "not_free" || i.role !== "lead").map((i) => issueText(i, names)),
        team: { socials: day.assignment.socialIds.map((x) => names[x] ?? ""), hair: day.assignment.hairId ? names[day.assignment.hairId] ?? null : null },
      }, s["ai.triage_model"]);
      await tx.update(quotes).set({ aiCheck: { issues: r.issues, checkedAt: new Date().toISOString() } }).where(eq(quotes.id, qid));
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back(qPath(inq, qid), { error: friendlyError(e) });
  }
  back(qPath(inq, qid), { ok: "Revisión lista" });
}

/** Staff enters an inquiry that came by phone or in person. */
export async function createInquiryManual(fd: FormData) {
  const staff = await requireStaff("brides");
  let id = "";
  try {
    id = await asStaff(staff.id, async (tx) => {
      const date = str(fd, "weddingDate");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Indica la fecha de la boda");
      const c = await findOrCreateClient(tx, { fullName: str(fd, "fullName"), phone: str(fd, "phone"), instagram: str(fd, "instagram"), email: str(fd, "email"), source: "bridal" });
      const destId = str(fd, "destinationId") || null;
      if (destId) {
        const [d] = await tx.select({ id: destinations.id }).from(destinations).where(eq(destinations.id, destId));
        if (!d) throw new Error("Destino inválido");
      }
      // the artist she asks for, or empty for "any artist" (assigned on her page)
      const artist = str(fd, "artistId") ? (await loadBridalArtists(tx)).find((a) => a.id === str(fd, "artistId") && a.active) : null;
      const [inq] = await tx.insert(bridalInquiries).values({
        clientId: c.id, weddingDate: date, option: tierFor(artist?.level), artistId: artist?.id ?? null, requestedArtistId: artist?.id ?? null,
        destinationId: destId, extraSocials: Math.max(0, int(fd, "extraSocials", 0)), howFound: str(fd, "howFound") || "Staff",
      }).returning();
      return inq.id;
    });
  } catch (e) {
    if (isRedirect(e)) throw e;
    back("/brides", { error: friendlyError(e) });
  }
  redirect(inqPath(id));
}
