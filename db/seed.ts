/* Seed data.
   pnpm db:seed                    → demo data with fake artists, clients and brides (development only)
   OWNER_EMAIL=x pnpm db:seed --production → only message templates, defaults and the first owner account */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, sql } from "drizzle-orm";
import * as s from "./schema";
import { loadEnv } from "./env";
import { zonedDateTime, addDays, todayLocal } from "../lib/time";

loadEnv();

export const TEMPLATES: (typeof s.messageTemplates.$inferInsert)[] = [
  { key: "login_link", channel: "email", name: "Enlace de acceso (staff)", subjectEs: "Tu enlace para entrar a {{studio}}", bodyEs: "Hola {{name}},\n\nEntra con este enlace (vence en 20 minutos):\n{{url}}\n\nSi no lo pediste, ignora este correo." },
  { key: "password_reset", channel: "email", name: "Restablecer contraseña (staff)", subjectEs: "Restablece tu contraseña de {{studio}}", bodyEs: "Hola {{name}},\n\nPara elegir una contraseña nueva abre este enlace (vence en 20 minutos):\n{{url}}\n\nSi no lo pediste, ignora este correo: tu contraseña no cambia." },
  { key: "inquiry_received", channel: "email", name: "Solicitud de novia recibida", subjectEs: "Recibimos tu solicitud, {{name}} 💍", bodyEs: "Hola {{name}},\n\nGracias por pensar en nosotras para tu boda del {{wedding_date}}. Ya tenemos tus datos y en breve te enviamos tu cotización personalizada.\n\nCualquier duda, escríbenos por WhatsApp: {{studio_whatsapp}}\n\nCon cariño,\n{{studio}}" },
  { key: "quote_sent", channel: "email", name: "Cotización enviada", subjectEs: "Tu cotización para el {{wedding_date}}", bodyEs: "Hola {{name}},\n\nAquí está tu cotización personalizada:\n{{quote_url}}\n\nEs válida hasta el {{valid_until}}. Recuerda que la fecha se aparta únicamente con el anticipo.\n\n{{studio}}" },
  { key: "payment_link", channel: "email", name: "Enlace de pago", subjectEs: "Tu {{label}}: {{amount}}", bodyEs: "Hola {{name}},\n\nPuedes pagar tu {{label}} de {{amount}} con tarjeta, meses sin intereses o transferencia SPEI aquí:\n{{pay_url}}\n\nFecha límite: {{due_date}}.\n\n{{studio}}" },
  { key: "payment_received", channel: "email", name: "Pago recibido", subjectEs: "Recibimos tu pago de {{amount}}", bodyEs: "Hola {{name}},\n\nRecibimos tu pago de {{amount}} ({{label}}). ¡Gracias!\n\n{{extra}}\n\n{{studio}}" },
  { key: "balance_reminder", channel: "email", name: "Recordatorio de pago", subjectEs: "Recordatorio: {{label}} de {{amount}} vence el {{due_date}}", bodyEs: "Hola {{name}},\n\nTe recordamos que tu {{label}} de {{amount}} vence el {{due_date}}. Saldo pendiente: {{remaining}}.\n\nPaga aquí: {{pay_url}}\n\n{{studio}}" },
  { key: "appointment_confirmation", channel: "email", name: "Cita confirmada", subjectEs: "Tu cita está confirmada: {{date}} {{time}}", bodyEs: "Hola {{name}},\n\nTu cita de {{service}} con {{artist}} quedó confirmada para el {{date}} a las {{time}}.\n\nDirección: {{address}}\n\nPara cambiar o cancelar: {{manage_url}}\n\n{{policy}}\n\n{{studio}}" },
  { key: "appointment_reminder", channel: "email", name: "Recordatorio de cita", subjectEs: "Te esperamos {{date}} a las {{time}}", bodyEs: "Hola {{name}},\n\nTe recordamos tu cita de {{service}} con {{artist}} el {{date}} a las {{time}}.\n\nPara cambiar o cancelar: {{manage_url}}\n\n{{studio}}" },
  { key: "appointment_rescheduled", channel: "email", name: "Cita reprogramada", subjectEs: "Cambiamos tu cita: {{date}} {{time}}", bodyEs: "Hola {{name}},\n\nTu cita de {{service}} del {{old_date}} a las {{old_time}} cambió al {{date}} a las {{time}}, con {{artist}}.\n\nDirección: {{address}}\n\nSi este horario no te queda, puedes cambiarlo o cancelar aquí: {{manage_url}}\n\n{{studio}}" },
  { key: "appointment_cancelled", channel: "email", name: "Cita cancelada", subjectEs: "Tu cita del {{date}} fue cancelada", bodyEs: "Hola {{name}},\n\nTu cita de {{service}} del {{date}} a las {{time}} fue cancelada. Si quieres reagendar: {{booking_url}}\n\n{{studio}}" },
  { key: "wa_quote_followup", channel: "whatsapp", name: "WhatsApp: seguimiento de cotización", bodyEs: "Hola {{name}} 🤍 ¿Pudiste revisar tu cotización para el {{wedding_date}}? Aquí la tienes de nuevo: {{quote_url}} Con gusto resolvemos cualquier duda." },
  { key: "wa_balance_reminder", channel: "whatsapp", name: "WhatsApp: recordatorio de saldo", bodyEs: "Hola {{name}}, te recordamos que tu {{label}} de {{amount}} vence el {{due_date}}. Puedes pagar aquí: {{pay_url}}" },
  { key: "wa_appointment_reminder", channel: "whatsapp", name: "WhatsApp: recordatorio de cita", bodyEs: "Hola {{name}}, te esperamos el {{date}} a las {{time}} para tu {{service}} con {{artist}} ✨" },
  { key: "wa_date_taken", channel: "whatsapp", name: "WhatsApp: fecha ocupada, ofrecer otra opción", bodyEs: "Hola {{name}}, te escribimos porque la fecha {{wedding_date}} con {{option}} acaba de apartarse con anticipo. Aún podemos atenderte con {{other_option}}. ¿Te gustaría que te enviemos la cotización?" },
];

/** English versions, used for clients (and staff, for the sign-in emails) whose language is English. */
const TEMPLATES_EN: Record<string, { subjectEn?: string; bodyEn: string }> = {
  login_link: { subjectEn: "Your link to sign in to {{studio}}", bodyEn: "Hi {{name}},\n\nSign in with this link (it expires in 20 minutes):\n{{url}}\n\nIf you did not ask for it, ignore this email." },
  password_reset: { subjectEn: "Reset your {{studio}} password", bodyEn: "Hi {{name}},\n\nTo choose a new password, open this link (it expires in 20 minutes):\n{{url}}\n\nIf you did not ask for this, ignore this email: your password stays the same." },
  inquiry_received: { subjectEn: "We received your request, {{name}} 💍", bodyEn: "Hi {{name}},\n\nThank you for thinking of us for your wedding on {{wedding_date}}. We have your details and will send you your personalized quote shortly.\n\nAny questions, message us on WhatsApp: {{studio_whatsapp}}\n\nWarmly,\n{{studio}}" },
  quote_sent: { subjectEn: "Your quote for {{wedding_date}}", bodyEn: "Hi {{name}},\n\nHere is your personalized quote:\n{{quote_url}}\n\nIt is valid until {{valid_until}}. Remember that the date is reserved only once the deposit is paid.\n\n{{studio}}" },
  payment_link: { subjectEn: "Your {{label}}: {{amount}}", bodyEn: "Hi {{name}},\n\nYou can pay your {{label}} of {{amount}} by card or SPEI bank transfer here:\n{{pay_url}}\n\nDue by: {{due_date}}.\n\n{{studio}}" },
  payment_received: { subjectEn: "We received your payment of {{amount}}", bodyEn: "Hi {{name}},\n\nWe received your payment of {{amount}} ({{label}}). Thank you!\n\n{{extra}}\n\n{{studio}}" },
  balance_reminder: { subjectEn: "Reminder: {{label}} of {{amount}} due {{due_date}}", bodyEn: "Hi {{name}},\n\nA friendly reminder that your {{label}} of {{amount}} is due on {{due_date}}. Amount still due: {{remaining}}.\n\nPay here: {{pay_url}}\n\n{{studio}}" },
  appointment_confirmation: { subjectEn: "Your appointment is confirmed: {{date}} {{time}}", bodyEn: "Hi {{name}},\n\nYour {{service}} appointment with {{artist}} is confirmed for {{date}} at {{time}}.\n\nAddress: {{address}}\n\nTo change or cancel: {{manage_url}}\n\n{{policy}}\n\n{{studio}}" },
  appointment_reminder: { subjectEn: "See you {{date}} at {{time}}", bodyEn: "Hi {{name}},\n\nA reminder of your {{service}} appointment with {{artist}} on {{date}} at {{time}}.\n\nTo change or cancel: {{manage_url}}\n\n{{studio}}" },
  appointment_rescheduled: { subjectEn: "Your appointment has moved: {{date}} {{time}}", bodyEn: "Hi {{name}},\n\nYour {{service}} appointment on {{old_date}} at {{old_time}} has moved to {{date}} at {{time}}, with {{artist}}.\n\nAddress: {{address}}\n\nIf this time does not work for you, you can change or cancel it here: {{manage_url}}\n\n{{studio}}" },
  appointment_cancelled: { subjectEn: "Your appointment on {{date}} was cancelled", bodyEn: "Hi {{name}},\n\nYour {{service}} appointment on {{date}} at {{time}} was cancelled. To book again: {{booking_url}}\n\n{{studio}}" },
  wa_quote_followup: { bodyEn: "Hi {{name}} 🤍 Did you get a chance to look at your quote for {{wedding_date}}? Here it is again: {{quote_url}} We are happy to answer any questions." },
  wa_balance_reminder: { bodyEn: "Hi {{name}}, a reminder that your {{label}} of {{amount}} is due on {{due_date}}. You can pay here: {{pay_url}}" },
  wa_appointment_reminder: { bodyEn: "Hi {{name}}, see you on {{date}} at {{time}} for your {{service}} with {{artist}} ✨" },
  wa_date_taken: { bodyEn: "Hi {{name}}, we are writing because {{wedding_date}} with {{option}} has just been reserved with a deposit. We can still do your wedding with {{other_option}}. Would you like us to send you that quote?" },
};
for (const t of TEMPLATES) Object.assign(t, TEMPLATES_EN[t.key] ?? {});

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema: s });
  const production = process.argv.includes("--production");

  await db.insert(s.messageTemplates).values(TEMPLATES).onConflictDoNothing();
  // databases seeded before the English version: add the English texts where none were written yet
  for (const [key, t] of Object.entries(TEMPLATES_EN)) {
    await db.execute(sql`update message_templates set subject_en = coalesce(subject_en, ${t.subjectEn ?? null}), body_en = ${t.bodyEn} where key = ${key} and body_en is null`);
  }

  if (production) {
    const email = process.env.OWNER_EMAIL;
    if (!email) throw new Error("Set OWNER_EMAIL to create the first owner account");
    await db.execute(sql`insert into staff_users (email, name, role) values (${email}, ${process.env.OWNER_NAME ?? "Dueña"}, 'owner')
      on conflict (lower(email)) do update set role = 'owner', active = true`);
    console.log(`production seed done; owner ${email} can log in with a magic link`);
    await client.end();
    return;
  }

  const existing = await db.select().from(s.artists).limit(1);
  if (existing.length) {
    console.log("demo data already present (run pnpm db:reset to start over)");
    await client.end();
    return;
  }

  // ── artists (fake names) ──
  const artistRows = await db.insert(s.artists).values(([
    { name: "Ana Paula", level: "ana_paula", skills: ["makeup"], color: "#af52de", sort: 0 },
    { name: "Carla", level: "senior", skills: ["makeup", "brows"], color: "#ff9500", sort: 1 },
    { name: "Daniela", level: "senior", skills: ["makeup"], color: "#00c7be", sort: 2 },
    { name: "Fernanda", level: "team", skills: ["makeup"], color: "#f0509f", sort: 3 },
    { name: "Gabriela", level: "team", skills: ["makeup", "brows"], color: "#32ade6", sort: 4 },
    { name: "Héctor", level: "team", skills: ["hair"], color: "#34c759", sort: 5 },
    { name: "Itzel", level: "team", skills: ["hair"], color: "#ffcc00", sort: 6 },
  ] satisfies (typeof s.artists.$inferInsert)[])).returning();
  const A = Object.fromEntries(artistRows.map((a) => [a.name, a]));

  const hours: (typeof s.workingHours.$inferInsert)[] = [];
  for (const a of artistRows) for (const wd of [2, 3, 4, 5, 6, 0]) hours.push({ artistId: a.id, weekday: wd, startTime: wd === 0 ? "08:00" : "09:00", endTime: wd === 0 ? "15:00" : "19:00" });
  await db.insert(s.workingHours).values(hours);

  await db.insert(s.staffUsers).values([
    { email: "ines@example.com", name: "Ines", role: "owner" },
    { email: "anapaula@example.com", name: "Ana Paula", role: "owner", artistId: A["Ana Paula"].id },
    { email: "asistente@example.com", name: "Asistente", role: "admin" },
    { email: "camila@example.com", name: "Camila", role: "quoter" },
    { email: "carla@example.com", name: "Carla", role: "artist", artistId: A["Carla"].id },
    { email: "hector@example.com", name: "Héctor", role: "artist", artistId: A["Héctor"].id },
  ]);

  const svc = await db.insert(s.services).values([
    { nameEs: "Maquillaje social", nameEn: "Event makeup", descriptionEn: "Makeup for your event, lashes included.", category: "social", skillRequired: "makeup", durationMin: 75, bufferMin: 15, priceCents: 180_000, depositType: "percent", depositValue: 50, bookableOnline: true, sort: 1, descriptionEs: "Maquillaje para evento, incluye pestañas." },
    { nameEs: "Peinado", nameEn: "Hair styling", descriptionEn: "Hair styling for your event.", category: "hair", skillRequired: "hair", durationMin: 60, bufferMin: 15, priceCents: 120_000, depositType: "percent", depositValue: 50, bookableOnline: true, sort: 2, descriptionEs: "Peinado para evento." },
    { nameEs: "Diseño de cejas", nameEn: "Brow design", category: "brows", skillRequired: "brows", durationMin: 45, bufferMin: 0, priceCents: 60_000, depositType: "fixed", depositValue: 200, bookableOnline: true, sort: 3 },
    { nameEs: "Prueba de maquillaje novia", nameEn: "Bridal makeup trial", category: "bridal", skillRequired: "makeup", durationMin: 120, bufferMin: 15, priceCents: 250_000, depositType: "none", bookableOnline: false, sort: 4 },
  ]).returning();
  await db.insert(s.serviceCombos).values({ nameEs: "Maquillaje y peinado", nameEn: "Makeup and hair", part1ServiceIds: [svc[0].id], part2ServiceIds: [svc[1].id] });
  await db.update(s.services).set({ suggestedServiceIds: [svc[2].id] }).where(eq(s.services.id, svc[0].id)); // makeup → brows
  await db.insert(s.servicePrices).values([
    { serviceId: svc[0].id, artistLevel: "ana_paula", priceCents: 450_000 },
    { serviceId: svc[0].id, artistLevel: "senior", priceCents: 220_000 },
    // each artist can have her own price (Ajustes → the artist → Precios); EXAMPLE prices
    { serviceId: svc[0].id, artistId: A["Carla"].id, priceCents: 250_000 },
    { serviceId: svc[0].id, artistId: A["Fernanda"].id, priceCents: 150_000 },
    { serviceId: svc[1].id, artistId: A["Itzel"].id, priceCents: 100_000 },
    { serviceId: svc[2].id, artistId: A["Carla"].id, priceCents: 70_000 },
  ]);

  // ── pricing tables (EXAMPLE prices: replace in Ajustes) ──
  await db.insert(s.packages).values([
    { option: "ana_paula", nameEs: "Maquillaje de novia", nameEn: "Bridal makeup", includesEn: "Bridal makeup by Ana Paula, trial, lashes and touch-up.", basePriceCents: 4_500_000, includesEs: "Maquillaje de novia por Ana Paula, prueba previa, pestañas y retoque.", extraSocialPriceCents: 250_000, hairBridePriceCents: 350_000, hairSocialPriceCents: 150_000, brideDurationMin: 120, socialDurationMin: 45 },
    { option: "team", nameEs: "Maquillaje de novia", nameEn: "Bridal makeup", includesEn: "Bridal makeup, trial and lashes.", basePriceCents: 1_800_000, includesEs: "Maquillaje de novia, prueba previa y pestañas.", extraSocialPriceCents: 180_000, hairBridePriceCents: 300_000, hairSocialPriceCents: 120_000, brideDurationMin: 120, socialDurationMin: 45 },
  ]);
  // who brides can choose on /novias and her own price (empty = her level's package); EXAMPLE prices
  await db.insert(s.artistBridal).values([
    { artistId: A["Ana Paula"].id, offered: true },
    {
      artistId: A["Carla"].id, offered: true, priceCents: 2_200_000, includedSocials: 2, socialPriceCents: 200_000,
      includesEs: "Maquillaje de novia con prueba previa, pestañas de visón y retoque durante la fiesta.",
      includesEn: "Bridal makeup with a trial, mink lashes and touch-ups during the party.",
    },
    { artistId: A["Daniela"].id, offered: true },
    { artistId: A["Fernanda"].id, offered: true, priceCents: 1_500_000 },
    { artistId: A["Gabriela"].id, offered: false }, // does additional socials only
  ]);
  const dest = await db.insert(s.destinations).values([
    { name: "Guadalajara", zone: "Local", sort: 1 },
    { name: "Zapopan", zone: "Local", sort: 2 },
    { name: "Chapala", zone: "Jalisco", requiresTravel: true, travelMin: 60, sort: 3 },
    { name: "Tequila", zone: "Jalisco", requiresTravel: true, travelMin: 75, sort: 4 },
    { name: "Puerto Vallarta", zone: "Playa", requiresTravel: true, needsFlight: true, airportTransferMin: 45, sort: 5 },
    { name: "CDMX", zone: "Nacional", requiresTravel: true, needsFlight: true, airportTransferMin: 60, sort: 6 },
    { name: "Mérida", zone: "Nacional", requiresTravel: true, needsFlight: true, airportTransferMin: 45, sort: 7 },
    { name: "Monterrey", zone: "Nacional", requiresTravel: true, needsFlight: true, airportTransferMin: 45, sort: 8 },
  ]).returning();
  const D = Object.fromEntries(dest.map((d) => [d.name, d]));
  const seasons = await db.insert(s.seasons).values([
    { name: "Temporada alta", ranges: [{ start: "11-01", end: "01-15" }, { start: "03-15", end: "05-31" }], priority: 10 },
    { name: "Temporada baja", ranges: [{ start: "01-01", end: "12-31" }], priority: 0 },
  ]).returning();
  const rates: (typeof s.travelRates.$inferInsert)[] = [];
  const fee: Record<string, [number, number]> = { Chapala: [300_000, 150_000], Tequila: [400_000, 200_000], "Puerto Vallarta": [1_200_000, 700_000], CDMX: [1_000_000, 600_000], "Mérida": [1_500_000, 900_000], Monterrey: [1_200_000, 700_000] };
  for (const [name, [ap, team]] of Object.entries(fee)) {
    rates.push({ destinationId: D[name].id, option: "ana_paula", seasonId: null, feeCents: ap });
    rates.push({ destinationId: D[name].id, option: "team", seasonId: null, feeCents: team });
    if (D[name].needsFlight) rates.push({ destinationId: D[name].id, option: "ana_paula", seasonId: seasons[0].id, feeCents: Math.round(ap * 1.2) });
  }
  await db.insert(s.travelRates).values(rates);
  await db.insert(s.hotelRules).values(
    ["Puerto Vallarta", "CDMX", "Mérida", "Monterrey"].map((n) => ({ destinationId: D[n].id, nightBeforeIfReadyBefore: "12:00", nightAfterMode: "if_ready_after" as const, nightAfterIfReadyAfter: "16:00", hotelCentsAnaPaula: 450_000, hotelCentsTeam: 300_000 })),
  );
  await db.insert(s.quoteExtras).values([
    { nameEs: "Viáticos de asistente (José)", nameEn: "Assistant travel expenses (José)", option: "ana_paula", appliesWhen: "requires_travel", pricing: "fixed", amountCents: 350_000, sort: 1, section: "travel" },
    { nameEs: "Maleta documentada", nameEn: "Checked bag", option: "ana_paula", appliesWhen: "needs_flight", pricing: "fixed", amountCents: 90_000, sort: 2, section: "travel" },
    { nameEs: "Alimentos (por noche)", nameEn: "Meals (per night)", option: "ana_paula", appliesWhen: "has_hotel", pricing: "per_night", amountCents: 80_000, sort: 3, section: "travel" },
  ]);

  await db.insert(s.faqEntries).values([
    { questionEs: "¿Cómo aparto mi fecha?", answerEs: "La fecha se aparta únicamente con el pago del anticipo. Mientras tanto la cotización no bloquea la fecha.", tags: ["novia"], sort: 1 },
    { questionEs: "¿Hacen prueba de maquillaje?", answerEs: "Sí, la prueba está incluida en los paquetes de novia y se agenda en el estudio.", tags: ["novia"], sort: 2 },
    { questionEs: "¿Dónde está el estudio?", answerEs: "Estamos en Guadalajara; te compartimos la ubicación exacta al confirmar tu cita.", tags: ["social"], sort: 3 },
    { questionEs: "¿Aceptan meses sin intereses?", answerEs: "Sí, con tarjetas de crédito mexicanas participantes a 3, 6, 9 o 12 meses según el monto. También transferencia SPEI.", tags: ["pagos"], sort: 4 },
    { questionEs: "¿Viajan fuera de Guadalajara?", answerEs: "Sí, viajamos a toda la República. El traslado y hospedaje se cotizan según el destino.", tags: ["novia"], sort: 5 },
  ]);
  await db.insert(s.quickReplies).values([
    { title: "Saludo", bodyEs: "¡Hola! Gracias por escribirnos 🤍 ¿En qué te podemos ayudar?", sort: 1 },
    { title: "Link de novias", bodyEs: "Para cotizar tu boda llena este formulario (2 minutos) y te enviamos tu cotización: {{bridal_url}}", sort: 2 },
    { title: "Link de citas", bodyEs: "Puedes agendar tu maquillaje o peinado aquí: {{booking_url}}", sort: 3 },
  ]);

  // ── demo clients, appointments, chats, brides ──
  const clientRows = await db.insert(s.clients).values([
    { fullName: "María López", phoneE164: "+523311110001", email: "maria@example.com", source: "Instagram" },
    { fullName: "Sofía Hernández", phoneE164: "+523311110002", instagramHandle: "sofi.hdz", email: "sofia@example.com", source: "Instagram" },
    { fullName: "Valeria Ruiz", phoneE164: "+523311110003", email: "valeria@example.com", source: "Recomendación" },
    { fullName: "Lucía Torres", instagramHandle: "lucia.torres", source: "Instagram" },
  ]).returning();
  const today = todayLocal();
  const tomorrow = addDays(today, 1);
  const appt = (artist: string, svcIdx: number, date: string, time: string, clientIdx: number, status: s.AppointmentStatus = "confirmed"): typeof s.appointments.$inferInsert => {
    const start = zonedDateTime(date, time);
    const end = new Date(+start + svc[svcIdx].durationMin * 60_000);
    return { artistId: A[artist].id, serviceId: svc[svcIdx].id, clientId: clientRows[clientIdx].id, startsAt: start, endsAt: end, blockedUntil: new Date(+end + svc[svcIdx].bufferMin * 60_000), status, priceCents: svc[svcIdx].priceCents };
  };
  await db.insert(s.appointments).values([
    appt("Carla", 0, today, "10:00", 0),
    appt("Daniela", 0, today, "12:00", 1),
    appt("Héctor", 1, today, "12:00", 1),
    appt("Gabriela", 2, tomorrow, "11:00", 2),
    appt("Carla", 0, tomorrow, "16:00", 3),
  ]);

  const now = Date.now();
  const convs = await db.insert(s.conversations).values([
    { clientId: clientRows[1].id, channel: "instagram", participantUsername: "sofi.hdz", participantName: "Sofía Hernández", status: "needs_reply", lastInboundAt: new Date(now - 95 * 60_000), lastMessagePreview: "Hola! Me caso el 14 de noviembre en Tequila, ¿tienen fecha con Ana Paula?", tags: ["novia"] },
    { clientId: clientRows[0].id, channel: "whatsapp", participantName: "María López", status: "waiting_client", lastInboundAt: new Date(now - 30 * 3_600_000), lastOutboundAt: new Date(now - 29 * 3_600_000), lastMessagePreview: "¡Perfecto, gracias!", tags: ["social"] },
    { channel: "whatsapp", participantName: "+52 33 2222 0003", participantId: "523322220003", status: "needs_reply", lastInboundAt: new Date(now - 10 * 60_000), lastMessagePreview: "¿Cuánto cuesta un maquillaje social?" },
  ]).returning();
  await db.insert(s.messages).values([
    { conversationId: convs[0].id, direction: "in", body: "Hola! Me caso el 14 de noviembre en Tequila, ¿tienen fecha con Ana Paula?", createdAt: new Date(now - 95 * 60_000) },
    { conversationId: convs[1].id, direction: "in", body: "Hola, quiero agendar maquillaje para una graduación", createdAt: new Date(now - 31 * 3_600_000) },
    { conversationId: convs[1].id, direction: "out", body: "¡Hola María! Puedes agendar aquí: https://… ", sentVia: "app", createdAt: new Date(now - 29.5 * 3_600_000) },
    { conversationId: convs[1].id, direction: "in", body: "¡Perfecto, gracias!", createdAt: new Date(now - 30 * 3_600_000) },
    { conversationId: convs[2].id, direction: "in", body: "¿Cuánto cuesta un maquillaje social?", createdAt: new Date(now - 10 * 60_000) },
  ]);

  const year = Number(today.slice(0, 4)) + 1;
  await db.insert(s.bridalInquiries).values(([
    // asked for Ana Paula, with 5 additional socials: staff still pick the artist for the socials
    { clientId: clientRows[1].id, weddingDate: `${year}-11-14`, option: "ana_paula", artistId: A["Ana Paula"].id, requestedArtistId: A["Ana Paula"].id, destinationId: D["Tequila"].id, readyByTime: "15:00", extraSocials: 5, hairInterest: "unsure", howFound: "Instagram", stage: "new_inquiry", sourceConversationId: convs[0].id },
    // "any artist of the team": staff pick her artist before the quote
    { clientId: clientRows[2].id, weddingDate: `${year}-04-24`, option: "team", destinationId: D["Guadalajara"].id, readyByTime: "17:00", extraSocials: 0, hairInterest: "yes", howFound: "Recomendación", stage: "new_inquiry" },
  ] satisfies (typeof s.bridalInquiries.$inferInsert)[]));

  console.log("demo seed done. Staff logins (dev): ines@example.com (owner), asistente@example.com (admin), camila@example.com (quoter), carla@example.com (artist)");
  await client.end();
}

if (process.argv[1]?.endsWith("seed.ts")) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
