import "server-only";
/**
 * The website's own forms as assistant actions. A proposal holds the form fields; accepting it calls the
 * same server action the page's form calls, as the signed-in staff member, so permission checks, validation,
 * audit rows and messages are exactly the website's. Server actions end with a redirect carrying ?ok= or
 * ?error=; runWebsiteAction reads that to tell the chat what happened.
 *
 * Forms that save a whole record (a client, an inquiry, a quote's lines, an artist's hours) are pre-filled
 * from the record as it is now, so the model only sends what changes, and nothing else is blanked.
 */
import { and, asc, eq } from "drizzle-orm";
import { artistBridal, artists, bridalInquiries, clients, quoteLines, quotes, workingHours } from "@/db/schema";
import type { Tx } from "../db";
import { centsToInput } from "../format";
import type { Permission } from "../auth/permissions";
import { createAppt, setApptStatus, requestDeposit, collectBalance } from "@/app/(admin)/calendar/actions";
import { updateInquiry, assignArtists, setStage, createQuote, newVersion, saveQuote, sendQuoteAction, checkQuoteAction, createInquiryManual } from "@/app/(admin)/brides/actions";
import { saveClient, createClient } from "@/app/(admin)/clients/actions";
import { recordManualPayment, resendPaymentLink } from "@/app/(admin)/payments/actions";
import { saveCommission, markPayoutPaid, markWeekPaid, undoPayout } from "@/app/(admin)/payouts/actions";
import { saveHours, addTimeOff, deleteTimeOff, saveArtistPrices, saveArtistBridal, deleteEntity } from "@/app/(admin)/settings/actions";
import { sendMessage, saveNote, updateConversation } from "@/app/(admin)/inbox/actions";
import { doneTask } from "@/app/(admin)/today/actions";

export type FormFields = Record<string, string | string[]>;
type Field = { label: string; desc: string };

export type WebsiteAction = {
  title: string; description: string; perm: Permission | Permission[];
  fields: Record<string, Field>;
  /** sends something to the client (email, WhatsApp, payment link): the card says so */
  sendsToClient?: boolean;
  /** only adds an entry and never sends anything: its cards can be accepted several at once */
  batch?: boolean;
  /** the record as the form would show it now; the model's fields replace these */
  prefill?: (tx: Tx, f: FormFields) => Promise<FormFields>;
  run: (fd: FormData) => Promise<unknown>;
};

const one = (f: FormFields, k: string) => (Array.isArray(f[k]) ? (f[k] as string[])[0] : (f[k] as string | undefined)) ?? "";
const on = (b: boolean | null | undefined) => (b ? "on" : "");

export const WEBSITE_ACTIONS: Record<string, WebsiteAction> = {
  // ── calendar ──
  create_appointment: {
    title: "Crear cita", perm: "calendar.edit", run: createAppt, batch: true,
    description: "Create an appointment (Calendario → Nueva cita). Use an existing clientId, or clientName/clientPhone to find or create the client. A deposit she already paid goes in depositPaid, depositMethod and depositPaidOn (all three): it is recorded and nothing is sent to her.",
    fields: {
      artistId: { label: "Artista", desc: "artist id (required)" }, date: { label: "Fecha", desc: "YYYY-MM-DD local (required)" }, time: { label: "Hora", desc: "HH:MM local (required)" },
      serviceId: { label: "Servicio", desc: "service id; empty = free block" }, durationMin: { label: "Duración (min)", desc: "minutes; empty = the service's" },
      clientId: { label: "Clienta", desc: "existing client id" }, clientName: { label: "Nombre de la clienta", desc: "new client name" }, clientPhone: { label: "Teléfono", desc: "new client phone" },
      clientInstagram: { label: "Instagram", desc: "new client handle" }, clientEmail: { label: "Correo", desc: "new client email" },
      status: { label: "Estado", desc: "confirmed (default) or held" }, location: { label: "Lugar", desc: "studio (default) or on_site" }, address: { label: "Dirección", desc: "for on_site" },
      price: { label: "Precio", desc: "pesos; empty = the artist's price for the service" }, notes: { label: "Notas", desc: "" },
      requestDeposit: { label: "Pedir anticipo", desc: "true = create and send the deposit payment link to the client" },
      depositPaid: { label: "Anticipo ya recibido", desc: "pesos" }, depositMethod: { label: "Método del anticipo", desc: "cash | terminal | external_transfer | other" }, depositPaidOn: { label: "Fecha del anticipo", desc: "YYYY-MM-DD it was received" },
    },
  },
  complete_appointment: {
    title: "Cambiar estado de la cita", perm: "calendar.edit", run: setApptStatus,
    description: "Set an appointment's status, including completed. For completed with money owed, collect = cash | terminal | link | later, amount in pesos (empty = all that is owed), reference.",
    fields: { id: { label: "Cita", desc: "appointment id" }, status: { label: "Estado", desc: "confirmed | completed | no_show | cancelled" }, reason: { label: "Motivo", desc: "cancellation reason" },
      collect: { label: "Cobro", desc: "cash | terminal | link | later (only for completed)" }, amount: { label: "Monto", desc: "pesos" }, reference: { label: "Referencia", desc: "" } },
  },
  request_deposit: {
    title: "Pedir anticipo", perm: "calendar.edit", run: requestDeposit, sendsToClient: true,
    description: "Create the deposit payment link of an appointment and send it to the client.",
    fields: { id: { label: "Cita", desc: "appointment id" }, amount: { label: "Monto", desc: "pesos; empty = the service's deposit rule" } },
  },
  collect_balance: {
    title: "Cobrar saldo de la cita", perm: "payments.record", run: collectBalance,
    description: "Collect what is still owed on a completed appointment.",
    fields: { id: { label: "Cita", desc: "appointment id" }, collect: { label: "Cobro", desc: "cash | terminal | link" }, amount: { label: "Monto", desc: "pesos; empty = all owed" }, reference: { label: "Referencia", desc: "" } },
  },

  // ── brides and quotes ──
  create_inquiry: {
    title: "Nueva solicitud de novia", perm: "brides", run: createInquiryManual,
    description: "Enter a bridal inquiry that came by phone or in person.",
    fields: { fullName: { label: "Nombre", desc: "" }, phone: { label: "Teléfono", desc: "" }, instagram: { label: "Instagram", desc: "" }, email: { label: "Correo", desc: "" },
      weddingDate: { label: "Fecha de la boda", desc: "YYYY-MM-DD" }, destinationId: { label: "Destino", desc: "destination id; empty = Guadalajara/studio" },
      artistId: { label: "Artista", desc: "artist she asks for; empty = any artist" }, extraSocials: { label: "Sociales adicionales", desc: "number" }, howFound: { label: "Cómo nos conoció", desc: "" } },
  },
  update_inquiry: {
    title: "Actualizar solicitud de novia", perm: "brides", run: updateInquiry,
    description: "Change a bridal inquiry's details (date, destination, venue, ready-by time, socials, hair, notes, next action). Only send what changes.",
    fields: { id: { label: "Solicitud", desc: "inquiry id" }, weddingDate: { label: "Fecha de la boda", desc: "YYYY-MM-DD" }, destinationId: { label: "Destino", desc: "destination id" },
      destinationOther: { label: "Otro destino", desc: "" }, venue: { label: "Lugar", desc: "" }, readyByTime: { label: "Lista a las", desc: "HH:MM" }, extraSocials: { label: "Sociales adicionales", desc: "number" },
      hairInterest: { label: "Peinado", desc: "yes | unsure | no" }, hairFor: { label: "Hace el peinado de", desc: "both (bride + guests) | bride (only the bride) | guests (only guests)" }, hairSocials: { label: "Peinados de sociales", desc: "number" }, notes: { label: "Notas", desc: "" },
      nextAction: { label: "Siguiente paso", desc: "" }, nextActionAt: { label: "Fecha del siguiente paso", desc: "YYYY-MM-DD" }, assignedTo: { label: "Responsable", desc: "staff user id" } },
    prefill: async (tx, f) => {
      const [i] = await tx.select().from(bridalInquiries).where(eq(bridalInquiries.id, one(f, "id")));
      if (!i) throw new Error("Solicitud no encontrada");
      return { id: i.id, weddingDate: i.weddingDate, destinationId: i.destinationId ?? "", destinationOther: i.destinationOther ?? "", venue: i.venue ?? "", readyByTime: i.readyByTime?.slice(0, 5) ?? "",
        extraSocials: String(i.extraSocials), hairInterest: i.hairInterest, hairFor: i.hairFor, hairSocials: String(i.hairSocials), notes: i.notes ?? "", nextAction: i.nextAction ?? "",
        nextActionAt: i.nextActionAt ? i.nextActionAt.toISOString().slice(0, 10) : "", assignedTo: i.assignedTo ?? "" };
    },
  },
  assign_bridal_artists: {
    title: "Asignar artistas de la boda", perm: "brides", run: assignArtists,
    description: "Pick the bride's artist (leadId), the artists for the additional socials (socialId list with socialCount list in the same order), the hairstylist (hairId) and hair helpers (hairHelperId list).",
    fields: { id: { label: "Solicitud", desc: "inquiry id" }, leadId: { label: "Artista de la novia", desc: "artist id" }, socialId: { label: "Artistas de sociales", desc: "list of artist ids" },
      socialCount: { label: "Sociales por artista", desc: "list of numbers, same order" }, hairId: { label: "Peinadora", desc: "artist id" }, hairHelperId: { label: "Peinadoras adicionales", desc: "list of artist ids" } },
  },
  set_inquiry_stage: {
    title: "Cambiar etapa de la novia", perm: "brides", run: setStage,
    description: "Move a bridal inquiry to another stage (lost needs lostReason).",
    fields: { id: { label: "Solicitud", desc: "inquiry id" }, stage: { label: "Etapa", desc: "see the stage values in query_data bridal_inquiries" }, lostReason: { label: "Motivo", desc: "" } },
  },
  create_quote: {
    title: "Crear cotización", perm: "quotes", run: createQuote,
    description: "Generate a draft quote for a bridal inquiry from the studio's prices (packages, socials, hair, travel, hotel, extras). Nothing is sent to the bride. Assign artists first if needed.",
    fields: { id: { label: "Solicitud", desc: "inquiry id" } },
  },
  new_quote_version: {
    title: "Nueva versión de la cotización", perm: "quotes", run: newVersion,
    description: "Copy a quote into a new draft version.",
    fields: { inquiryId: { label: "Solicitud", desc: "inquiry id" }, quoteId: { label: "Cotización", desc: "quote id" } },
  },
  edit_quote: {
    title: "Editar cotización", perm: "quotes", run: saveQuote,
    description: "Edit a draft or sent quote's lines (a sent quote gets a new draft version). Keys per existing line id X: label_X, desc_X (Spanish), label_en_X, desc_en_X (English), qty_X, unit_X (pesos), kind_X, opt_X (optional true/false), sel_X (selected true/false), del_X (true = delete). A new line: new_label, new_desc, new_label_en, new_desc_en, new_qty, new_unit, new_kind (package|socials|hair|travel|hotel|travel_expense|extra|discount|other), new_opt, new_sel. Also notesEs, termsEs, validUntil (YYYY-MM-DD). Only send what changes.",
    fields: { inquiryId: { label: "Solicitud", desc: "inquiry id" }, quoteId: { label: "Cotización", desc: "quote id" }, notesEs: { label: "Notas", desc: "" }, termsEs: { label: "Términos", desc: "" }, notesEn: { label: "Notas (inglés)", desc: "" }, termsEn: { label: "Términos (inglés)", desc: "" }, validUntil: { label: "Vigencia", desc: "YYYY-MM-DD" } },
    prefill: async (tx, f) => {
      const [q] = await tx.select().from(quotes).where(eq(quotes.id, one(f, "quoteId")));
      if (!q) throw new Error("Cotización no encontrada");
      const lines = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)).orderBy(asc(quoteLines.sort));
      const out: FormFields = { inquiryId: q.inquiryId, quoteId: q.id, notesEs: q.notesEs ?? "", termsEs: q.termsEs ?? "", notesEn: q.notesEn ?? "", termsEn: q.termsEn ?? "", validUntil: q.validUntil ?? "", lineId: lines.map((l) => l.id) };
      for (const l of lines) Object.assign(out, { [`label_${l.id}`]: l.labelEs, [`desc_${l.id}`]: l.description ?? "", [`label_en_${l.id}`]: l.labelEn ?? "", [`desc_en_${l.id}`]: l.descriptionEn ?? "", [`qty_${l.id}`]: String(l.qty), [`unit_${l.id}`]: centsToInput(Math.abs(l.unitCents)),
        [`kind_${l.id}`]: l.kind, [`opt_${l.id}`]: on(l.optional), [`sel_${l.id}`]: on(l.selected) });
      return out;
    },
  },
  check_quote: {
    title: "Revisar cotización", perm: "quotes", run: checkQuoteAction,
    description: "Run the quote check (rules and AI) and save its findings on the quote.",
    fields: { inquiryId: { label: "Solicitud", desc: "inquiry id" }, quoteId: { label: "Cotización", desc: "quote id" } },
  },
  send_quote: {
    title: "Enviar cotización", perm: "quotes", run: sendQuoteAction, sendsToClient: true,
    description: "Mark a draft quote as sent and notify the bride with her link (email=true to email her).",
    fields: { inquiryId: { label: "Solicitud", desc: "inquiry id" }, quoteId: { label: "Cotización", desc: "quote id" }, email: { label: "Avisar a la clienta", desc: "true/false" } },
  },

  // ── clients ──
  create_client: {
    title: "Nueva clienta", perm: "clients", run: createClient,
    description: "Create a client (opens the existing one when the phone, Instagram or email matches).",
    fields: { fullName: { label: "Nombre", desc: "" }, phone: { label: "Teléfono", desc: "" }, instagram: { label: "Instagram", desc: "" }, email: { label: "Correo", desc: "" } },
  },
  update_client: {
    title: "Actualizar clienta", perm: "clients", run: saveClient,
    description: "Change a client's name, phone, Instagram, email, notes, tags (comma separated) or language (es|en). Only send what changes.",
    fields: { id: { label: "Clienta", desc: "client id" }, fullName: { label: "Nombre", desc: "" }, phone: { label: "Teléfono", desc: "" }, instagram: { label: "Instagram", desc: "" },
      email: { label: "Correo", desc: "" }, notes: { label: "Notas", desc: "" }, tags: { label: "Etiquetas", desc: "comma separated" }, language: { label: "Idioma", desc: "es | en" } },
    prefill: async (tx, f) => {
      const [c] = await tx.select().from(clients).where(eq(clients.id, one(f, "id")));
      if (!c) throw new Error("Clienta no encontrada");
      return { id: c.id, fullName: c.fullName, phone: c.phoneE164 ?? "", instagram: c.instagramHandle ?? "", email: c.email ?? "", notes: c.notes ?? "", tags: c.tags.join(", "), language: c.language };
    },
  },

  // ── payments ──
  record_payment: {
    title: "Registrar pago", perm: "payments.record", run: recordManualPayment,
    description: "Record a payment received outside Stripe (cash, terminal, external_transfer, other), optionally against an installment. The client gets a receipt notice.",
    fields: { installmentId: { label: "Pago pendiente", desc: "payment_installments id" }, amount: { label: "Monto", desc: "pesos" }, method: { label: "Método", desc: "cash | terminal | external_transfer | other" },
      receivedOn: { label: "Fecha", desc: "YYYY-MM-DD; empty = today" }, reference: { label: "Referencia", desc: "" } },
  },
  resend_payment_link: {
    title: "Reenviar enlace de pago", perm: "payments.record", run: resendPaymentLink, sendsToClient: true,
    description: "Send the payment link of an installment to the client again.",
    fields: { installmentId: { label: "Pago pendiente", desc: "payment_installments id" } },
  },

  // ── artist commissions and payouts ──
  set_commission: {
    title: "Cambiar comisión de la artista", perm: "payouts", run: saveCommission,
    description: "Set an artist's commission: the percent of the price of her appointments and of her lines on wedding quotes that she is paid.",
    fields: { artistId: { label: "Artista", desc: "artist id" }, percent: { label: "Comisión (%)", desc: "0-100" } },
  },
  mark_payout_paid: {
    title: "Marcar pago a artista", perm: "payouts", run: markPayoutPaid,
    description: "Mark one artist's week (week = its Monday, YYYY-MM-DD) as paid with the amounts as they are now.",
    fields: { artistId: { label: "Artista", desc: "artist id" }, week: { label: "Semana", desc: "Monday YYYY-MM-DD" } },
  },
  mark_week_paid: {
    title: "Marcar semana pagada", perm: "payouts", run: markWeekPaid,
    description: "Mark every artist's unpaid amount of a week (its Monday) as paid.",
    fields: { week: { label: "Semana", desc: "Monday YYYY-MM-DD" } },
  },
  undo_payout: {
    title: "Deshacer pago a artista", perm: "payouts", run: undoPayout,
    description: "Undo a recorded payout of one artist's week.",
    fields: { artistId: { label: "Artista", desc: "artist id" }, week: { label: "Semana", desc: "Monday YYYY-MM-DD" } },
  },

  // ── artists, hours, time off, prices ──
  set_working_hours: {
    title: "Cambiar horario de la artista", perm: "settings", run: saveHours,
    description: "Change an artist's weekly hours. Keys d{weekday}_{slot}_start / d{weekday}_{slot}_end (weekday 0 = Sunday, slot 0 or 1, HH:MM; empty both = not working). Only send the slots that change.",
    fields: { artistId: { label: "Artista", desc: "artist id" } },
    prefill: async (tx, f) => {
      const rows = await tx.select().from(workingHours).where(eq(workingHours.artistId, one(f, "artistId"))).orderBy(asc(workingHours.weekday), asc(workingHours.startTime));
      const out: FormFields = { artistId: one(f, "artistId") };
      const n: Record<number, number> = {};
      for (const r of rows) { const s = n[r.weekday] = (n[r.weekday] ?? -1) + 1; if (s > 1) continue; out[`d${r.weekday}_${s}_start`] = r.startTime.slice(0, 5); out[`d${r.weekday}_${s}_end`] = r.endTime.slice(0, 5); }
      return out;
    },
  },
  add_time_off: {
    title: "Agregar bloqueo", perm: ["settings", "timeoff.own"], run: addTimeOff, batch: true,
    description: "Block an artist's time (vacation, training, travel, block). A start_time without an end_time blocks the rest of the day.",
    fields: { artistId: { label: "Artista", desc: "artist id" }, start_date: { label: "Desde", desc: "YYYY-MM-DD" }, start_time: { label: "Hora inicio", desc: "HH:MM; empty = whole day" },
      end_date: { label: "Hasta", desc: "YYYY-MM-DD" }, end_time: { label: "Hora fin", desc: "HH:MM" }, kind: { label: "Tipo", desc: "time_off | training | travel | block" }, reason: { label: "Motivo", desc: "" } },
  },
  delete_time_off: {
    title: "Quitar bloqueo", perm: ["settings", "timeoff.own"], run: deleteTimeOff,
    description: "Delete a time_off row.", fields: { id: { label: "Bloqueo", desc: "time_off id" } },
  },
  set_artist_prices: {
    title: "Precios de la artista", perm: "settings", run: saveArtistPrices,
    description: "An artist's own price per service: keys price_{serviceId} in pesos (empty = use her level's or the base price).",
    fields: { artistId: { label: "Artista", desc: "artist id" } },
  },
  set_artist_bridal: {
    title: "Precios de novia de la artista", perm: "pricing", run: saveArtistBridal,
    description: "An artist's bridal offer: offered (true/false), priceCents (Guadalajara), studioPriceCents, travelPriceCents, socialPriceCents (all in pesos despite the names), includedSocials, includesEs, includesEn. Only send what changes.",
    fields: { artistId: { label: "Artista", desc: "artist id" }, offered: { label: "Ofrece novias", desc: "true/false" }, priceCents: { label: "Precio en Guadalajara", desc: "pesos" },
      studioPriceCents: { label: "Precio en el estudio", desc: "pesos" }, travelPriceCents: { label: "Precio en otra ciudad", desc: "pesos" }, socialPriceCents: { label: "Precio por social", desc: "pesos" },
      includedSocials: { label: "Sociales incluidos", desc: "number" }, includesEs: { label: "Qué incluye", desc: "" }, includesEn: { label: "Qué incluye (inglés)", desc: "" } },
    prefill: async (tx, f) => {
      const id = one(f, "artistId");
      const [a] = await tx.select({ id: artists.id }).from(artists).where(eq(artists.id, id));
      if (!a) throw new Error("Artista no encontrada");
      const [b] = await tx.select().from(artistBridal).where(eq(artistBridal.artistId, id));
      return { artistId: id, offered: on(b?.offered ?? false), priceCents: centsToInput(b?.priceCents), studioPriceCents: centsToInput(b?.studioPriceCents), travelPriceCents: centsToInput(b?.travelPriceCents),
        socialPriceCents: centsToInput(b?.socialPriceCents), includedSocials: b?.includedSocials === null || b?.includedSocials === undefined ? "" : String(b.includedSocials), includesEs: b?.includesEs ?? "", includesEn: b?.includesEn ?? "" };
    },
  },
  delete_record: {
    title: "Borrar registro de Ajustes", perm: ["settings", "pricing", "inbox.reply"], run: deleteEntity,
    description: "Delete a row of an Ajustes table (list_records shows them). Prefer setting active=false when the row is in use.",
    fields: { _entity: { label: "Tabla", desc: "table key" }, _id: { label: "Registro", desc: "row id" } },
  },

  // ── inbox and tasks ──
  send_message: {
    title: "Enviar mensaje a la clienta", perm: "inbox.reply", run: sendMessage, sendsToClient: true,
    description: "Send a WhatsApp/Instagram message in a conversation. Write the text the person approved.",
    fields: { id: { label: "Conversación", desc: "conversation id" }, body: { label: "Mensaje", desc: "" } },
  },
  add_conversation_note: {
    title: "Nota interna en la conversación", perm: "inbox", run: saveNote,
    description: "Add an internal note to a conversation (not sent to the client).",
    fields: { id: { label: "Conversación", desc: "conversation id" }, body: { label: "Nota", desc: "" } },
  },
  update_conversation: {
    title: "Actualizar conversación", perm: "inbox.reply", run: updateConversation,
    description: "Change a conversation's status (needs_reply | waiting_client | closed), assignee (staff user id) or tags (list). Only send what changes.",
    fields: { id: { label: "Conversación", desc: "conversation id" }, status: { label: "Estado", desc: "" }, assigneeId: { label: "Responsable", desc: "staff user id" }, tags: { label: "Etiquetas", desc: "list" } },
  },
  complete_task: {
    title: "Marcar tarea como hecha", perm: "today", run: doneTask,
    description: "Mark a task of Hoy as done.", fields: { id: { label: "Tarea", desc: "task id" } },
  },
};

/** The model's value as a form value: true/false → checkbox, numbers → text, arrays stay lists. */
export function toFormValue(v: unknown): string | string[] {
  if (v === null || v === undefined || v === false) return "";
  if (v === true) return "on";
  if (Array.isArray(v)) return v.map((x) => String(x ?? ""));
  return String(v);
}

export function toFormData(f: FormFields): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(f)) for (const x of Array.isArray(v) ? v : [v]) if (x !== "" || k === "_return") fd.append(k, x);
  return fd;
}

/** Calls the form's server action and reads its outcome from the redirect it ends with. */
export async function runWebsiteAction(a: WebsiteAction, f: FormFields): Promise<{ ok: boolean; message: string | null; url: string | null }> {
  try {
    await a.run(toFormData(f));
    return { ok: true, message: null, url: null };
  } catch (e) {
    const digest = (e as { digest?: string })?.digest;
    if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw e;
    const url = digest.split(";")[2] ?? "";
    if (url.startsWith("/forbidden") || url.startsWith("/login")) return { ok: false, message: "Tu rol no tiene permiso para hacer este cambio.", url };
    const q = new URL(url, "http://x").searchParams;
    if (q.get("error")) return { ok: false, message: q.get("error"), url };
    return { ok: true, message: q.get("ok"), url };
  }
}

/** Inquiry ids in quote forms: keep the link between quote and inquiry consistent. */
export async function inquiryOfQuote(tx: Tx, quoteId: string): Promise<string | null> {
  const [q] = await tx.select({ inquiryId: quotes.inquiryId }).from(quotes).where(and(eq(quotes.id, quoteId)));
  return q?.inquiryId ?? null;
}
