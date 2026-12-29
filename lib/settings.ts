/**
 * Every studio rule that is a number, a text or a policy lives here as a
 * setting with a default. Owners (and quoters for bridal/quote settings)
 * change them in Ajustes → Reglas; nothing below needs a code change.
 */
import { sql } from "drizzle-orm";
import { settings as settingsTable } from "@/db/schema";
import type { Executor } from "./db";
import { can, type HasPermissions } from "./auth/permissions";

export type SettingType = "string" | "text" | "number" | "boolean" | "time" | "list" | "number_list" | "deposit" | "select" | "money";
export type DepositSetting = { type: "fixed" | "percent"; value: number };

type Def = { label: string; help?: string; type: SettingType; default: unknown; options?: { value: string; label: string }[] };

export const SETTING_DEFS = {
  // Studio
  "studio.name": { label: "Nombre del estudio", type: "string", default: "APC Studio" },
  "studio.legal_name": { label: "Razón social o nombre legal", help: "La persona o empresa responsable. Aparece en las cotizaciones y en el aviso de privacidad.", type: "string", default: "" },
  "studio.whatsapp_e164": { label: "WhatsApp del estudio (+52…)", type: "string", default: "+523300000000" },
  "studio.instagram": { label: "Instagram del estudio", type: "string", default: "anapaulacelis" },
  "studio.address": { label: "Dirección del estudio", help: "Completa (calle, número, colonia, código postal, ciudad): también es el domicilio en el aviso de privacidad.", type: "text", default: "Guadalajara, Jalisco" },
  "studio.email_from": { label: "Remitente de correos", help: "Debe ser de un dominio verificado en Resend", type: "string", default: "APC Studio <hola@anapaulacelis.com>" },
  "studio.staff_alert_emails": { label: "Correos para alertas internas", help: "Nueva solicitud, pago recibido, pago vencido", type: "list", default: [] },
  "studio.privacy_email": { label: "Correo para asuntos de privacidad", help: "Aparece en el aviso de privacidad: ahí las clientas piden ver, corregir o borrar sus datos. Vacío = sólo WhatsApp.", type: "string", default: "" },
  "studio.privacy_officer": { label: "Quién atiende las solicitudes de privacidad", help: "Nombre o puesto que aparece en el aviso de privacidad. Vacío = el equipo del estudio.", type: "string", default: "" },
  // Brand
  "brand.primary_color": { label: "Color principal", type: "string", default: "#1f1a17" },
  "brand.accent_color": { label: "Color de acento", type: "string", default: "#a47e5b" },
  "brand.background_color": { label: "Color de fondo (páginas públicas)", type: "string", default: "#faf7f2" },
  "brand.logo_url": { label: "URL del logo", type: "string", default: "" },
  // Calendar
  "calendar.day_start": { label: "Calendario: hora inicial", type: "time", default: "07:00" },
  "calendar.day_end": { label: "Calendario: hora final", type: "time", default: "21:00" },
  "calendar.slot_min": { label: "Calendario: minutos por fila", type: "number", default: 30 },
  // Online booking
  "booking.enabled": { label: "Reservas en línea activas", type: "boolean", default: true },
  "booking.step_min": { label: "Intervalo entre horarios (min)", type: "number", default: 30 },
  "booking.min_notice_min": { label: "Anticipación mínima (min)", type: "number", default: 180 },
  "booking.max_days_ahead": { label: "Días máximos de anticipación", help: "Para los servicios sin \"Agenda abierta (meses)\" propia (Ajustes → Servicios).", type: "number", default: 90 },
  "booking.together_timing": {
    label: "Servicios juntos (p. ej. maquillaje y peinado)", help: "Cómo se acomodan varios servicios de una misma clienta. Uno después de otro: la primera artista termina y empieza la siguiente. Al mismo tiempo: todas las artistas empiezan a la misma hora.",
    type: "select", default: "after", options: [{ value: "after", label: "Uno después de otro" }, { value: "same_time", label: "Al mismo tiempo" }],
  },
  "booking.hold_minutes": { label: "Minutos de apartado mientras paga", type: "number", default: 20 },
  "booking.cancel_cutoff_hours": { label: "Límite para cambiar o cancelar (horas antes)", type: "number", default: 48 },
  "booking.reminder_hours_before": { label: "Recordatorio de cita (horas antes)", type: "number", default: 24 },
  "booking.cancellation_policy_es": { label: "Política de cancelación (texto)", type: "text", default: "Puedes cambiar o cancelar tu cita hasta 48 horas antes. El anticipo no es reembolsable después de ese plazo; escríbenos por WhatsApp." },
  "booking.cancellation_policy_en": { label: "Política de cancelación (inglés)", help: "Para clientas que usan la página en inglés. Vacío = se muestra el texto en español.", type: "text", default: "You can change or cancel your appointment up to 48 hours before. After that the deposit is non-refundable; message us on WhatsApp." },
  // Bridal
  "bridal.ana_paula_daily_limit": { label: "Máximo de novias de Ana Paula por día", type: "number", default: 1 },
  "bridal.ana_paula_yearly_limit": { label: "Máximo de novias de Ana Paula por año (0 = sin límite)", type: "number", default: 0 },
  "bridal.one_wedding_per_artist": { label: "Cada artista atiende una sola boda por día", type: "boolean", default: true },
  "bridal.default_window_start": { label: "Ventana nupcial por defecto: inicio", help: "Se usa cuando aún no se conoce la hora de estar lista", type: "time", default: "06:00" },
  "bridal.default_window_end": { label: "Ventana nupcial por defecto: fin", type: "time", default: "16:00" },
  "bridal.show_few_spots": { label: "Mostrar \"quedan pocos lugares\"", type: "boolean", default: true },
  "bridal.few_spots_threshold": { label: "Umbral de \"pocos lugares\" en \"Cualquier artista\" (artistas libres)", help: "Muestra \"quedan pocos lugares\" cuando quedan menos artistas libres que este número", type: "number", default: 2 },
  "bridal.offer_any_artist": { label: "Ofrecer \"Cualquier artista del equipo\" a las novias", help: "La novia no elige artista y paga el precio del paquete Equipo; antes de la cotización asignas a una artista libre.", type: "boolean", default: true },
  "bridal.social_artist_min": { label: "Sociales adicionales: mínimo por artista adicional", help: "Lo que no incluye el paquete lo hacen artistas adicionales que solo maquillan sociales. Cada una toma al menos este número.", type: "number", default: 5 },
  "bridal.social_artist_max": { label: "Sociales adicionales: máximo por artista adicional", help: "Con 5 y 6 la novia puede pedir 5–6 sociales adicionales (1 artista), 10–12 (2 artistas), 15–18 (3)…", type: "number", default: 6 },
  "bridal.extra_social_markup_pct": { label: "Sociales adicionales en bodas: recargo (%)", help: "Se suma al precio por social de la artista que los hace (Ajustes → la artista → Novias). Ej. 20 = su precio + 20 %.", type: "number", default: 20 },
  "bridal.hair_lead_max_socials": { label: "Peinado: sociales máximos de la peinadora de la novia", help: "Incluye los del paquete de peinado. Ej. 7 = los 4 del paquete y hasta 3 más; con más sociales viene otra peinadora.", type: "number", default: 7 },
  "bridal.hair_helper_min": { label: "Peinado: mínimo por peinadora adicional", help: "La peinadora adicional hace todos los peinados extra, al menos este número.", type: "number", default: 5 },
  "bridal.hair_helper_max": { label: "Peinado: máximo por peinadora adicional", type: "number", default: 7 },
  "bridal.studio_includes_es": { label: "Paquete en el estudio: qué incluye", help: "Debajo del paquete cuando la novia se arregla en el estudio.", type: "text", default: "Prueba de maquillaje y maquillaje de novia en el estudio. Los sociales se agendan aparte con los precios del estudio." },
  "bridal.studio_includes_en": { label: "Paquete en el estudio: qué incluye (inglés)", type: "text", default: "Makeup trial and bridal makeup in the studio. Guest makeup is booked separately at studio prices." },
  "bridal.max_extra_socials": { label: "Máximo de sociales en el formulario", type: "number", default: 20 },
  "bridal.max_months_ahead": { label: "Agenda de bodas abierta (meses hacia adelante)", help: "El formulario de novias acepta bodas hasta esta cantidad de meses desde hoy, p. ej. 12. 0 = sin límite.", type: "number", default: 0 },
  "bridal.how_found_options": { label: "Opciones de \"¿Cómo nos conociste?\"", type: "list", default: ["Instagram", "Recomendación", "Wedding planner", "Google", "TikTok", "Otro"] },
  "bridal.how_found_options_en": { label: "Opciones de \"¿Cómo nos conociste?\" (inglés)", help: "En el mismo orden que la lista en español; se guarda la opción en español para que los reportes no se mezclen.", type: "list", default: ["Instagram", "Recommendation", "Wedding planner", "Google", "TikTok", "Other"] },
  "bridal.inquiry_intro_es": { label: "Texto de bienvenida del formulario de novias", type: "text", default: "Cuéntanos de tu boda y te enviamos una cotización personalizada." },
  "bridal.inquiry_intro_en": { label: "Texto de bienvenida del formulario de novias (inglés)", type: "text", default: "Tell us about your wedding and we will send you a personalized quote." },
  // Quotes
  "quotes.validity_days": { label: "Vigencia de cotizaciones (días)", type: "number", default: 14 },
  "quotes.followup_days": { label: "Seguimiento a novias sin respuesta (días tras enviar)", type: "number_list", default: [3, 7] },
  "quotes.deposit_days": { label: "Días para pagar el anticipo después de aceptar", help: "Una cotización aceptada sin anticipo vence al terminar su vigencia o estos días después de aceptarla, lo que sea más tarde.", type: "number", default: 3 },
  "quotes.expire_to_lost": { label: "Cotizaciones vencidas pasan a Perdida", type: "boolean", default: true },
  "quotes.show_other_brides": { label: "Avisar a la novia si otra novia cotiza la misma fecha y artista", help: "En la página de su cotización, sin nombres. Sólo aparece cuando otra novia tiene una cotización vigente para ese día con esa artista.", type: "boolean", default: true },
  "quotes.terms_es": { label: "Términos de la cotización", type: "text", default: "La fecha se aparta únicamente con el pago del anticipo. El saldo se liquida 4 meses antes de la boda. Hospedaje estándar: hotel de 4 estrellas o superior, habitación individual por artista." },
  "quotes.terms_en": { label: "Términos de la cotización (inglés)", help: "Se usan en cotizaciones para novias que escriben en inglés.", type: "text", default: "The date is reserved only once the deposit is paid. The balance is due 4 months before the wedding. Standard lodging: 4-star hotel or better, one room per artist." },
  // Payments
  "payments.deposit_ana_paula": { label: "Anticipo: novia con Ana Paula", type: "deposit", default: { type: "percent", value: 50 } },
  "payments.deposit_team": { label: "Anticipo: novia con otra artista", type: "deposit", default: { type: "percent", value: 50 } },
  "payments.balance_months_before": { label: "Saldo: meses antes de la boda", type: "number", default: 4 },
  "payments.extra_installments": { label: "Pagos intermedios entre anticipo y saldo", type: "number", default: 0 },
  "payments.min_days_to_pay": { label: "Días mínimos para pagar el saldo (bodas cercanas)", type: "number", default: 7 },
  "payments.reminder_offsets": { label: "Recordatorios de pago (días respecto al vencimiento)", help: "Ej. -7, 0, 3 = una semana antes, el día y 3 días después", type: "number_list", default: [-7, 0, 3] },
  "payments.allow_msi": { label: "Ofrecer meses sin intereses (Stripe)", type: "boolean", default: true },
  "payments.allow_spei": { label: "Ofrecer transferencia SPEI (Stripe)", type: "boolean", default: true },
  "payments.bank_details_es": { label: "Datos para transferencia directa al estudio", type: "text", default: "" },
  "payments.bank_details_en": { label: "Datos para transferencia directa al estudio (inglés)", type: "text", default: "" },
  // Inbox
  "inbox.reply_threshold_min": { label: "Minutos sin respuesta para marcar atrasado", type: "number", default: 60 },
  "inbox.tags": { label: "Etiquetas de conversación", type: "list", default: ["novia", "social", "pregunta de precio", "otro"] },
  // Client notices (email or chat)
  "notifications.email_enabled": { label: "Enviar avisos a clientas por correo", help: "Apagado: la cotización, los enlaces de pago, los recibos y los recordatorios se envían por WhatsApp o Instagram. El enlace de acceso del equipo sigue llegando por correo.", type: "boolean", default: true },
  "notifications.chat_auto_send": { label: "Enviar los avisos por chat automáticamente cuando se pueda", help: "WhatsApp e Instagram solo permiten enviar desde la app hasta 24 horas después del último mensaje de la clienta. Fuera de ese plazo, o con esto apagado, el aviso queda en Hoy para enviarlo desde el teléfono.", type: "boolean", default: true },
  "notifications.handoff_text_es": { label: "Mensaje para pasar de Instagram a WhatsApp", help: "{{link}} es el enlace a WhatsApp con su código; al tocarlo, su chat de WhatsApp queda unido a su ficha.", type: "text", default: "¡Gracias! Para seguir por WhatsApp toca aquí y envía el mensaje que aparece: {{link}}" },
  "notifications.handoff_text_en": { label: "Mensaje para pasar a WhatsApp (inglés)", type: "text", default: "Thank you! To continue on WhatsApp, tap here and send the message that appears: {{link}}" },
  // AI
  "ai.enabled": { label: "Borradores con IA activos", type: "boolean", default: true },
  "ai.triage_model": { label: "Modelo para clasificar mensajes", type: "string", default: "claude-haiku-5-5" },
  "ai.draft_model": { label: "Modelo para redactar respuestas", type: "string", default: "claude-sonnet-5-5" },
  "ai.assistant_mode": { label: "Asistente (chat del equipo)", help: "Un chat con Claude para preguntar por citas, clientas y números. \"Puede proponer cambios\": también propone mover o cambiar citas y cambiar precios o reglas; nada se guarda hasta que la persona lo acepta. Cada quien solo ve y propone lo que su acceso permite.", type: "select", default: "off",
    options: [{ value: "off", label: "Apagado" }, { value: "read_only", label: "Solo consultas" }, { value: "on", label: "Puede proponer cambios" }] },
  "ai.assistant_model": { label: "Modelo del asistente", type: "string", default: "claude-opus-5-5" },
  "ai.tone_es": { label: "Tono del estudio (instrucciones para la IA)", type: "text", default: "Cálido, cercano y profesional. Tutea a la clienta, usa frases cortas y como máximo un emoji. Firma como \"Equipo APC\"." },
} satisfies Record<string, Def>;

export type SettingKey = keyof typeof SETTING_DEFS;
type ValueOf<K extends SettingKey> = (typeof SETTING_DEFS)[K]["default"] extends infer D
  ? D extends readonly string[] ? string[] : D extends readonly number[] ? number[] : D extends { type: string } ? DepositSetting : D extends boolean ? boolean : D extends number ? number : string
  : never;
export type Settings = { [K in SettingKey]: ValueOf<K> };

export function settingCategory(key: string): string {
  return key.split(".")[0];
}

export const SETTING_GROUPS: { prefix: string; title: string }[] = [
  { prefix: "studio", title: "Estudio" },
  { prefix: "brand", title: "Marca (páginas públicas)" },
  { prefix: "calendar", title: "Calendario" },
  { prefix: "booking", title: "Reservas en línea" },
  { prefix: "bridal", title: "Novias y disponibilidad" },
  { prefix: "quotes", title: "Cotizaciones" },
  { prefix: "payments", title: "Pagos" },
  { prefix: "inbox", title: "Inbox" },
  { prefix: "ai", title: "Asistente de IA" },
  { prefix: "notifications", title: "Avisos a clientas" },
];

export function defaults(): Settings {
  return Object.fromEntries(Object.entries(SETTING_DEFS).map(([k, d]) => [k, d.default])) as Settings;
}

/** A "¿Cómo nos conociste?" answer (saved in Spanish) in the reader's language, via the English list in the same order. */
export function howFoundLabel(s: Settings, value: string, locale: "es" | "en"): string {
  if (locale !== "en") return value;
  const i = s["bridal.how_found_options"].indexOf(value);
  return (i >= 0 && s["bridal.how_found_options_en"][i]?.trim()) || value;
}

export async function getSettings(ex: Executor): Promise<Settings> {
  const rows = await ex.select({ key: settingsTable.key, value: settingsTable.value }).from(settingsTable);
  const s = defaults() as Record<string, unknown>;
  for (const r of rows) if (r.key in s) s[r.key] = r.value;
  return s as Settings;
}

/** Coerce a form value to the setting's type; throws on invalid input. */
export function coerceSetting(key: SettingKey, raw: unknown): unknown {
  const def = SETTING_DEFS[key] as Def;
  const str = typeof raw === "string" ? raw.trim() : raw;
  switch (def.type) {
    case "number": {
      const n = Number(str);
      if (!Number.isFinite(n)) throw new Error(`${def.label}: número inválido`);
      return n;
    }
    case "money": return Math.round(Number(str) * 100);
    case "boolean": return str === true || str === "true" || str === "on" || str === "1";
    case "time": {
      if (typeof str !== "string" || !/^\d{1,2}:\d{2}$/.test(str)) throw new Error(`${def.label}: usa HH:MM`);
      return str.padStart(5, "0");
    }
    case "list": return String(str ?? "").split(/\n|,/).map((x) => x.trim()).filter(Boolean);
    case "number_list": return String(str ?? "").split(/[\s,]+/).filter(Boolean).map((x) => {
      const n = Number(x);
      if (!Number.isFinite(n)) throw new Error(`${def.label}: lista de números inválida`);
      return n;
    });
    case "deposit": {
      const v = raw as { type?: string; value?: string | number };
      const type = v?.type === "fixed" ? "fixed" : "percent";
      const n = Number(v?.value);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${def.label}: valor inválido`);
      return { type, value: type === "fixed" ? Math.round(n * 100) : Math.min(100, n) };
    }
    case "select": {
      const v = String(str ?? "");
      if (!def.options?.some((o) => o.value === v)) throw new Error(`${def.label}: opción no válida`);
      return v;
    }
    default: return String(str ?? "");
  }
}

/** Groups of Ajustes → Reglas a staff member may change: all with "settings", bridal and quotes with "pricing". */
export function canEditSettingGroup(who: HasPermissions | null | undefined, group: string): boolean {
  return can(who, "settings") || (can(who, "pricing") && ["bridal", "quotes"].includes(group));
}

/** Saves one already coerced value (coerceSetting). The caller writes the audit row. */
export async function writeSetting(ex: Executor, key: SettingKey, value: unknown) {
  await ex.execute(sql`insert into settings (key, value, category) values (${key}, ${JSON.stringify(value)}::jsonb, ${settingCategory(key)})
    on conflict (key) do update set value = excluded.value`);
}
