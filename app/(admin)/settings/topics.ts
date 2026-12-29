/**
 * The Settings index (option B, "list and detail"): every setting grouped by topic, each row
 * with its current value and a link to the page that edits it. Pure, so it can be tested; the
 * page loads the data and passes `tr` for the staff member's language.
 */
import { can, ROLE_DEFAULTS, type Permission } from "@/lib/auth/permissions";
import type { Role } from "@/db/schema";
import { ENTITIES, type EntityKey } from "@/lib/admin/entities";
import type { DepositSetting, SettingKey, Settings } from "@/lib/settings";
import { money } from "@/lib/format";
import { clock } from "@/lib/clock";
import { privacyComplete } from "@/lib/privacy";
import type { Locale } from "@/lib/i18n";
import type { Vars } from "@/lib/staff-i18n";

export type TopicId = "studio" | "team" | "booking" | "bridal" | "payments" | "messages" | "logs" | "mine";

export type SettingRow = {
  label: string;
  hint?: string;
  value?: string;
  href?: string;
  /** a public link: shown with a Copy button instead of opening an editor */
  copy?: string;
  /** small color dots (brand colors, an artist's calendar color) */
  swatches?: string[];
  /** an on/off setting changed right here with a switch (href still opens its rules group) */
  toggle?: { key: SettingKey; on: boolean };
};

export type Topic = { id: TopicId; title: string; summary: string; description: string; rows: SettingRow[] };

export type TopicInput = {
  role: Role;
  /** the staff member's access; the role's defaults when left out */
  permissions?: readonly Permission[];
  locale: Locale;
  tr: (text: string, vars?: Vars) => string;
  /** the package tier's name ("Ana Paula", "Equipo (otras artistas)") in the staff member's language */
  optionLabel: (option: string) => string;
  settings: Settings;
  artists: { id: string; name: string; color: string; active: boolean }[];
  services: { active: boolean; bookableOnline: boolean }[];
  packages: { option: string; basePriceCents: number; active: boolean }[];
  staffActive: number;
  /** row counts of the entity tables the role can open */
  counts: Partial<Record<EntityKey, number>>;
  appUrl: (path: string) => string;
};

/** Which topic a rules group or entity editor belongs to, for the "← Ajustes" links. */
export const TOPIC_OF_GROUP: Record<string, TopicId> = {
  studio: "studio", brand: "studio", calendar: "team", booking: "booking",
  bridal: "bridal", quotes: "bridal", payments: "payments", inbox: "messages", ai: "messages", notifications: "messages",
};
export const TOPIC_OF_ENTITY: Record<EntityKey, TopicId> = {
  artists: "team", staff_users: "studio", services: "booking", service_combos: "booking", service_prices: "booking",
  packages: "bridal", artist_bridal: "bridal", destinations: "bridal", seasons: "bridal", travel_rates: "bridal", hotel_rules: "bridal",
  quote_extras: "bridal", faq_entries: "messages", message_templates: "messages", quick_replies: "messages",
};
export const settingsHref = (topic: TopicId | undefined) => (topic ? `/settings?topic=${topic}` : "/settings");

const rule = (group: string, key?: string) => `/settings/rules?group=${group}${key ? `#s-${key}` : ""}`;

export function settingsTopics(x: TopicInput): Topic[] {
  const { role, tr, settings: s } = x;
  const who = { permissions: x.permissions ?? ROLE_DEFAULTS[role] };
  const settingsOk = can(who, "settings");
  const pricingOk = settingsOk || can(who, "pricing");
  const entity = (k: EntityKey, row: Omit<SettingRow, "href" | "label"> & { label?: string; href?: string }): SettingRow[] =>
    can(who, ENTITIES[k].perm) ? [{ label: row.label ?? ENTITIES[k].title, href: `/settings/e/${k}`, ...row }] : [];
  const n = (k: EntityKey) => String(x.counts[k] ?? 0);
  const deposit = (d: DepositSetting) => (d.type === "percent" ? `${d.value}%` : money(d.value));
  const hm = (t: string) => clock(t.slice(0, 5), x.locale);
  const activeArtists = x.artists.filter((a) => a.active);
  const online = x.services.filter((v) => v.active && v.bookableOnline).length;
  const services = x.services.filter((v) => v.active).length;
  const pkgs = x.packages.filter((p) => p.active);

  const topics: Topic[] = [
    {
      id: "mine", title: "Mi agenda", summary: tr("Tiempo libre y calendario"),
      description: "Bloquea tu tiempo libre y suscríbete a tu calendario en el teléfono.",
      rows: can(who, "timeoff.own") ? [{ label: "Mis bloqueos", hint: "Días libres, vacaciones o compromisos", href: "/calendar/time-off" }, { label: "Ver mis citas en el teléfono", hint: "Enlace de calendario (iCal)", href: "/calendar/time-off" }] : [],
    },
    {
      id: "studio", title: "Estudio y marca", summary: tr("Contacto, colores y usuarios"),
      description: "Lo que ven las clientas y quién entra al sistema.",
      rows: [
        ...(settingsOk ? [
          { label: "Datos del estudio", hint: "Nombre, razón social, WhatsApp, dirección y correos", value: s["studio.name"], href: rule("studio") },
          { label: "Aviso de privacidad", hint: "Nombre legal, dirección completa y correo de contacto que aparecen en el aviso", value: tr(privacyComplete(s) ? "Completo" : "Faltan datos"), href: rule("studio", "studio.legal_name") },
          { label: "Marca de las páginas públicas", hint: "Colores y logo", swatches: [s["brand.primary_color"], s["brand.accent_color"], s["brand.background_color"]], href: rule("brand") },
        ] : []),
        ...entity("staff_users", { label: "Usuarios y accesos", hint: "Quién entra al sistema y qué puede ver o hacer cada quien", value: tr("{n} activos", { n: x.staffActive }), href: "/settings/users" }),
      ],
    },
    {
      id: "team", title: "Equipo y horarios", summary: tr("{n} artistas", { n: activeArtists.length }),
      description: "Quién atiende y cuándo.",
      rows: [
        ...entity("artists", { hint: "Nivel, habilidades y color en el calendario", value: String(activeArtists.length) }),
        ...(settingsOk ? activeArtists.map((a) => ({ label: a.name, hint: can(who, "payouts") ? "Horario semanal, ausencias y comisión" : "Horario semanal y ausencias", swatches: [a.color], href: `/settings/artists/${a.id}` })) : []),
        ...(can(who, "payouts") ? [{ label: "Pagos a artistas", hint: "Lo que gana cada artista por semana; marcar como pagado", href: "/payouts" }] : []),
        ...(settingsOk ? [{ label: "Calendario", hint: "Horas visibles y minutos por fila", value: `${hm(s["calendar.day_start"])}–${hm(s["calendar.day_end"])}`, href: rule("calendar") }] : []),
      ],
    },
    {
      id: "booking", title: "Citas y reservas", summary: tr("{n} servicios, {m} en línea", { n: services, m: online }),
      description: "El catálogo y las reglas de la página de reservas.",
      rows: [
        ...entity("services", { hint: "Duración, precio y anticipo", value: tr("{n} · {m} en línea", { n: services, m: online }) }),
        ...entity("service_combos", { hint: "Maquillaje y peinado en una sola reserva", value: n("service_combos") }),
        ...entity("service_prices", { hint: "Precio distinto según la artista o su nivel", value: n("service_prices") }),
        ...(settingsOk ? [
          { label: "Reservas en línea", hint: "Intervalos, anticipación, apartado y política de cancelación", value: tr(s["booking.enabled"] ? "Activas" : "Pausadas"), href: rule("booking") },
          { label: "Agenda abierta", hint: "Cada servicio puede tener sus propios meses (Servicios); los demás usan estos días", value: tr("{n} días", { n: s["booking.max_days_ahead"] }), href: rule("booking", "booking.max_days_ahead") },
          { label: "Horarios de servicios juntos", hint: "Una artista después de otra, o todas a la vez", value: tr(s["booking.together_timing"] === "same_time" ? "Al mismo tiempo" : "Uno después de otro"), href: rule("booking", "booking.together_timing") },
          { label: "Cambios y cancelaciones", hint: "Límite antes de la cita", value: tr("{n} h antes", { n: s["booking.cancel_cutoff_hours"] }), href: rule("booking", "booking.cancel_cutoff_hours") },
          { label: "Recordatorio de cita", hint: s["notifications.email_enabled"] ? "Se envía por correo" : "Se envía por WhatsApp o Instagram", value: tr("{n} h antes", { n: s["booking.reminder_hours_before"] }), href: rule("booking", "booking.reminder_hours_before") },
        ] : []),
      ],
    },
    {
      id: "bridal", title: "Novias y cotizaciones", summary: tr("{n} paquetes, {m} destinos", { n: pkgs.length, m: n("destinations") }),
      description: "Todo lo que calcula una cotización, en un solo lugar.",
      rows: [
        ...entity("artist_bridal", { hint: "Qué artistas ven las novias y el precio de cada una", value: n("artist_bridal") }),
        ...entity("packages", { hint: "Precio general por nivel, sociales incluidos y lo que incluye", value: pkgs.map((p) => `${x.optionLabel(p.option)} ${money(p.basePriceCents)}`).join(" · ") }),
        ...entity("destinations", { hint: "Traslado y vuelo", value: n("destinations") }),
        ...entity("seasons", { hint: "Rangos que se repiten cada año", value: n("seasons") }),
        ...entity("travel_rates", { hint: "Por destino, opción y temporada", value: n("travel_rates") }),
        ...entity("hotel_rules", { label: "Hospedaje", hint: "Noche previa y posterior", value: n("hotel_rules") }),
        ...entity("quote_extras", { hint: "Se agregan solos cuando se cumple la condición", value: n("quote_extras") }),
        ...(pricingOk ? [
          { label: "Sociales adicionales", hint: "Sociales por cada artista adicional (mínimo y máximo) y recargo de bodas", value: tr("{min}–{max} por artista · +{pct} %", { min: s["bridal.social_artist_min"], max: s["bridal.social_artist_max"], pct: s["bridal.extra_social_markup_pct"] }), href: rule("bridal", "bridal.social_artist_min") },
          { label: "Peinado de boda", hint: "Sociales de la peinadora de la novia y de cada peinadora adicional", value: tr("hasta {n} · adicional {min}–{max}", { n: s["bridal.hair_lead_max_socials"], min: s["bridal.hair_helper_min"], max: s["bridal.hair_helper_max"] }), href: rule("bridal", "bridal.hair_lead_max_socials") },
          { label: "Cualquier artista del equipo", hint: "Opción en el formulario de novias; asignas a la artista antes de cotizar", value: tr(s["bridal.offer_any_artist"] ? "Activa" : "Apagada"), href: rule("bridal", "bridal.offer_any_artist") },
          { label: "Agenda de bodas abierta", hint: "Hasta qué fecha se reciben solicitudes de novia", value: s["bridal.max_months_ahead"] > 0 ? tr("{n} meses", { n: s["bridal.max_months_ahead"] }) : tr("Sin límite"), href: rule("bridal", "bridal.max_months_ahead") },
          { label: "Disponibilidad", hint: "Límites de Ana Paula, ventana nupcial y formulario de novias", value: tr("Ana Paula: {n} por día", { n: s["bridal.ana_paula_daily_limit"] }), href: rule("bridal") },
          { label: "Vigencia y seguimiento", hint: "Días de vigencia, seguimiento y términos", value: tr("{n} días", { n: s["quotes.validity_days"] }), href: rule("quotes") },
        ] : []),
      ],
    },
    {
      id: "payments", title: "Pagos", summary: tr("Anticipo: {d}", { d: deposit(s["payments.deposit_ana_paula"]) }),
      description: "Cuánto se cobra, cuándo y cómo.",
      rows: settingsOk ? [
        { label: "Anticipo: novia con Ana Paula", value: deposit(s["payments.deposit_ana_paula"]), href: rule("payments", "payments.deposit_ana_paula") },
        { label: "Anticipo: novia con otra artista", value: deposit(s["payments.deposit_team"]), href: rule("payments", "payments.deposit_team") },
        { label: "Saldo", hint: "Meses antes de la boda", value: tr("{n} meses antes", { n: s["payments.balance_months_before"] }), href: rule("payments", "payments.balance_months_before") },
        { label: "Recordatorios de pago", hint: "Días respecto al vencimiento", value: s["payments.reminder_offsets"].join(", "), href: rule("payments", "payments.reminder_offsets") },
        {
          label: "Formas de pago", hint: "Meses sin intereses, SPEI y transferencia directa", href: rule("payments", "payments.allow_msi"),
          value: [s["payments.allow_msi"] && tr("MSI"), s["payments.allow_spei"] && "SPEI", s["payments.bank_details_es"].trim() && tr("Transferencia")].filter(Boolean).join(" · "),
        },
      ] : [],
    },
    {
      id: "messages", title: "Mensajes e IA", summary: settingsOk
        ? tr("{n} plantillas", { n: n("message_templates") })
        : tr("{n} respuestas rápidas", { n: n("quick_replies") }),
      description: "Correos, WhatsApp y los borradores del inbox.",
      rows: [
        ...(settingsOk ? [
          {
            label: "Avisos por correo",
            hint: s["notifications.email_enabled"] ? "Cotizaciones, pagos y recordatorios llegan por correo" : "Apagados: los avisos van por WhatsApp o Instagram",
            toggle: { key: "notifications.email_enabled" as const, on: s["notifications.email_enabled"] }, href: rule("notifications"),
          },
          {
            label: "Avisos por chat", hint: "Envío automático, pasar de Instagram a WhatsApp", href: rule("notifications"),
            value: tr(s["notifications.chat_auto_send"] ? "Automático" : "Desde el teléfono"),
          },
        ] : []),
        ...entity("message_templates", { hint: "Correos y textos de WhatsApp", value: n("message_templates") }),
        ...entity("quick_replies", { hint: "Textos guardados para el inbox", value: n("quick_replies") }),
        ...entity("faq_entries", { label: "Preguntas frecuentes", hint: "La IA las usa para redactar", value: n("faq_entries") }),
        ...(settingsOk ? [
          { label: "Inbox", hint: "Cuándo una conversación está atrasada, etiquetas", value: tr("{n} min", { n: s["inbox.reply_threshold_min"] }), href: rule("inbox") },
          { label: "Asistente de IA", hint: "Tono y modelos", value: tr(s["ai.enabled"] ? "Activo" : "Apagado"), href: rule("ai") },
          {
            label: "Asistente (chat del equipo)", hint: "Preguntas, números y cambios que la persona acepta", href: rule("ai", "ai.assistant_mode"),
            value: tr(({ off: "Apagado", read_only: "Solo consultas", on: "Puede proponer cambios" } as Record<string, string>)[s["ai.assistant_mode"]] ?? "Apagado"),
          },
        ] : []),
      ],
    },
    {
      id: "logs", title: "Registros y enlaces", summary: tr("Correos, bitácora y enlaces"),
      description: "Lo que pasó y los enlaces para compartir.",
      rows: role === "artist" ? [] : [
        ...(settingsOk ? [
          { label: "Correos enviados", href: "/settings/emails" },
          { label: "Bitácora de cambios", hint: "Precios, cotizaciones y pagos", href: "/settings/audit" },
        ] : []),
        { label: "Página de reservas", hint: x.appUrl("/reservar"), copy: x.appUrl("/reservar") },
        { label: "Formulario de novias", hint: x.appUrl("/novias"), copy: x.appUrl("/novias") },
      ],
    },
  ];
  return topics.filter((t) => t.rows.length);
}

/** Text search across every row, ignoring accents and case, in Spanish and the staff member's language. */
export function searchRows(topics: Topic[], query: string, tr: (t: string) => string): (SettingRow & { topic: string })[] {
  const norm = (v: string) => v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const q = norm(query.trim());
  if (!q) return [];
  return topics.flatMap((t) => t.rows
    .filter((r) => norm([r.label, tr(r.label), r.hint ?? "", r.hint ? tr(r.hint) : "", t.title, tr(t.title)].join(" ")).includes(q))
    .map((r) => ({ ...r, topic: t.title })));
}
