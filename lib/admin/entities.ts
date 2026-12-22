/**
 * Registry of the editable tables in Ajustes. One generic editor renders
 * them; adding a field is a one-line change here (plus the column).
 */
import * as s from "@/db/schema";
import type { Permission } from "../auth/permissions";

export type FieldType = "text" | "textarea" | "int" | "money" | "bool" | "time" | "select" | "multiselect" | "color" | "ref" | "refs" | "ranges" | "tags";
export type FieldDef = {
  key: string; label: string; type: FieldType; required?: boolean; help?: string;
  options?: { value: string; label: string }[]; ref?: { entity: string; label: string }; nullable?: boolean; list?: boolean;
  /** a name the app itself created: the list shows it in the staff member's language */
  translated?: boolean;
};
export type EntityDef = {
  title: string; description?: string; table: unknown; perm: Permission; fields: FieldDef[];
  orderBy?: string[]; audit?: boolean; group: "equipo" | "precios" | "mensajes";
};

// price tier of the bride's artist: Ana Paula (level ana_paula) or everyone else / "any artist"
const OPTION = [{ value: "ana_paula", label: "Ana Paula" }, { value: "team", label: "Equipo (otras artistas)" }];
const LEVEL = [{ value: "ana_paula", label: "Ana Paula" }, { value: "senior", label: "Senior" }, { value: "team", label: "Equipo" }];

export const ENTITIES = {
  artists: {
    title: "Artistas", group: "equipo", table: s.artists, perm: "settings", orderBy: ["sort", "name"], audit: true,
    description: "Nivel, habilidades y color en el calendario. Horario y ausencias en la ficha de cada artista.",
    fields: [
      { key: "name", label: "Nombre", type: "text", required: true, list: true },
      { key: "level", label: "Nivel", type: "select", options: LEVEL, list: true },
      { key: "skills", label: "Hace", type: "multiselect", options: [{ value: "makeup", label: "Maquillaje" }, { value: "hair", label: "Peinado" }, { value: "brows", label: "Cejas" }], list: true },
      { key: "color", label: "Color", type: "color", list: true },
      { key: "email", label: "Correo", type: "text", nullable: true },
      { key: "phoneE164", label: "Teléfono (+52…)", type: "text", nullable: true },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activa", type: "bool", list: true },
    ],
  },
  services: {
    title: "Servicios", group: "equipo", table: s.services, perm: "settings", orderBy: ["sort", "nameEs"], audit: true,
    description: "Catálogo de citas. Marca \"Reservable en línea\" para mostrarlo en la página pública.",
    fields: [
      { key: "nameEs", label: "Nombre", type: "text", required: true, list: true },
      { key: "nameEn", label: "Nombre (inglés)", type: "text", nullable: true, help: "Para la página de reservas en inglés. Vacío = se usa el texto en español." },
      { key: "category", label: "Categoría", type: "select", options: [{ value: "social", label: "Social" }, { value: "hair", label: "Peinado" }, { value: "brows", label: "Cejas" }, { value: "bridal", label: "Novia" }, { value: "other", label: "Otro" }], list: true },
      { key: "skillRequired", label: "Requiere artista de", type: "select", options: [{ value: "makeup", label: "Maquillaje" }, { value: "hair", label: "Peinado" }, { value: "brows", label: "Cejas" }] },
      { key: "durationMin", label: "Duración (min)", type: "int", required: true, list: true },
      { key: "bufferMin", label: "Margen después (min)", type: "int" },
      { key: "priceCents", label: "Precio base", type: "money", list: true },
      { key: "depositType", label: "Anticipo", type: "select", options: [{ value: "none", label: "Sin anticipo" }, { value: "fixed", label: "Monto fijo" }, { value: "percent", label: "Porcentaje" }], list: true },
      { key: "depositValue", label: "Valor del anticipo (pesos o %)", type: "int", help: "Monto fijo en pesos, o porcentaje" },
      { key: "bookableOnline", label: "Reservable en línea", type: "bool", list: true },
      { key: "maxMonthsAhead", label: "Agenda abierta (meses hacia adelante)", type: "int", nullable: true, list: true, help: "Hasta cuántos meses hacia adelante se puede reservar en línea, p. ej. 6. Vacío = los \"Días máximos de anticipación\" de Reservas en línea." },
      { key: "descriptionEs", label: "Descripción", type: "textarea", nullable: true },
      { key: "descriptionEn", label: "Descripción (inglés)", type: "textarea", nullable: true },
      { key: "suggestedServiceIds", label: "Sugerir también", type: "refs", ref: { entity: "services", label: "nameEs" }, help: "Servicios que se ofrecen antes de terminar la reserva en línea de este servicio, sólo si hay artista libre a esa hora. No se sugiere otro de la misma categoría. Los de un servicio conjunto se sugieren solos." },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activo", type: "bool" },
    ],
  },
  service_combos: {
    title: "Servicios conjuntos", group: "equipo", table: s.serviceCombos, perm: "settings", orderBy: ["sort", "nameEs"], audit: true,
    description: "Dos o tres servicios en una sola reserva, p. ej. maquillaje y peinado. En cada parte la clienta elige uno de los servicios marcados; sólo ve horarios con artista libre para cada parte. El precio es la suma de los servicios.",
    fields: [
      { key: "nameEs", label: "Nombre", type: "text", required: true, list: true },
      { key: "nameEn", label: "Nombre (inglés)", type: "text", nullable: true, help: "Para la página de reservas en inglés. Vacío = se usa el texto en español." },
      { key: "part1ServiceIds", label: "Primera parte: uno de estos", type: "refs", ref: { entity: "services", label: "nameEs" }, required: true, list: true, help: "Sólo se muestran a la clienta los que están activos y son reservables en línea." },
      { key: "part2ServiceIds", label: "Segunda parte: uno de estos", type: "refs", ref: { entity: "services", label: "nameEs" }, required: true, list: true },
      { key: "part3ServiceIds", label: "Tercera parte (opcional): uno de estos", type: "refs", ref: { entity: "services", label: "nameEs" }, list: true },
      { key: "descriptionEs", label: "Descripción", type: "textarea", nullable: true },
      { key: "descriptionEn", label: "Descripción (inglés)", type: "textarea", nullable: true },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activo", type: "bool", list: true },
    ],
  },
  service_prices: {
    title: "Precios por artista o nivel", group: "precios", table: s.servicePrices, perm: "settings", audit: true,
    description: "Precio de un servicio con una artista (o con todo un nivel). Elige artista o nivel, no ambos. Orden: precio de la artista, luego el de su nivel, luego el precio base. También se editan en la ficha de cada artista.",
    fields: [
      { key: "serviceId", label: "Servicio", type: "ref", ref: { entity: "services", label: "nameEs" }, required: true, list: true },
      { key: "artistId", label: "Artista", type: "ref", ref: { entity: "artists", label: "name" }, nullable: true, list: true },
      { key: "artistLevel", label: "Nivel", type: "select", options: LEVEL, nullable: true, list: true },
      { key: "priceCents", label: "Precio", type: "money", list: true },
    ],
  },
  packages: {
    title: "Paquetes de novia", group: "precios", table: s.packages, perm: "pricing", audit: true,
    description: "Precio general por nivel: \"Ana Paula\" para las artistas de nivel Ana Paula; \"Equipo\" para las demás y para \"Cualquier artista del equipo\". Cada artista puede tener su propio precio en \"Precios de novia por artista\".",
    fields: [
      { key: "option", label: "Opción", type: "select", options: OPTION, list: true },
      { key: "nameEs", label: "Nombre", type: "text", required: true, list: true },
      { key: "nameEn", label: "Nombre (inglés)", type: "text", nullable: true, help: "Para novias que usan la página en inglés; también es el concepto de su cotización. Vacío = se usa el texto en español." },
      { key: "studioPriceCents", label: "Precio en el estudio", type: "money", nullable: true, list: true, help: "Novia que se arregla en el estudio (no incluye sociales). Vacío = el precio en Guadalajara." },
      { key: "basePriceCents", label: "Precio en Guadalajara (fuera del estudio)", type: "money", list: true },
      { key: "travelPriceCents", label: "Precio en otra ciudad", type: "money", nullable: true, list: true, help: "Destinos con \"Requiere traslado\"; el traslado se suma aparte. Vacío = el precio en Guadalajara." },
      { key: "includedSocials", label: "Sociales incluidos (fuera del estudio)", type: "int", list: true, help: "Sociales que incluye el precio; los demás los hacen artistas adicionales. En el estudio no incluye sociales." },
      { key: "extraSocialPriceCents", label: "Precio por social adicional", type: "money", list: true, help: "Para la artista adicional sin precio propio (Ajustes → la artista → Novias). La cotización suma el recargo de bodas." },
      { key: "hairBridePriceCents", label: "Paquete de peinado de novia", type: "money" },
      { key: "hairIncludedSocials", label: "Sociales incluidos en el peinado", type: "int", help: "Peinados de sociales que incluye el paquete de peinado." },
      { key: "hairSocialPriceCents", label: "Peinado social adicional", type: "money" },
      { key: "hairIncludesEs", label: "Peinado: qué incluye", type: "textarea", nullable: true, help: "Aparece debajo de la línea de peinado en la cotización." },
      { key: "hairIncludesEn", label: "Peinado: qué incluye (inglés)", type: "textarea", nullable: true },
      { key: "brideDurationMin", label: "Duración novia (min)", type: "int" },
      { key: "socialDurationMin", label: "Duración por social (min)", type: "int" },
      { key: "includesEs", label: "Incluye (texto para la novia)", type: "textarea", nullable: true },
      { key: "includesEn", label: "Incluye (inglés)", type: "textarea", nullable: true },
      { key: "currency", label: "Moneda", type: "select", options: [{ value: "MXN", label: "MXN" }, { value: "USD", label: "USD" }] },
      { key: "active", label: "Activo", type: "bool", list: true },
    ],
  },
  artist_bridal: {
    title: "Precios de novia por artista", group: "precios", table: s.artistBridal, perm: "pricing", orderBy: ["createdAt"], audit: true,
    description: "Qué artistas ven las novias en el formulario y lo que cobra cada una. Vacío = el precio del paquete de su nivel. También se edita en la ficha de cada artista.",
    fields: [
      { key: "artistId", label: "Artista", type: "ref", ref: { entity: "artists", label: "name" }, required: true, list: true },
      { key: "offered", label: "Se ofrece a las novias", type: "bool", list: true, help: "Aparece con su foto y precio en el formulario de novias." },
      { key: "studioPriceCents", label: "Novia en el estudio", type: "money", nullable: true, list: true, help: "Vacío = su precio en Guadalajara, o el del paquete de su nivel." },
      { key: "priceCents", label: "Novia en Guadalajara", type: "money", nullable: true, list: true, help: "Fuera del estudio, sin traslado. Vacío = precio del paquete de su nivel." },
      { key: "travelPriceCents", label: "Novia en otra ciudad", type: "money", nullable: true, list: true, help: "Más el traslado. Vacío = su precio en Guadalajara, o el del paquete de su nivel." },
      { key: "includedSocials", label: "Sociales incluidos", type: "int", nullable: true, list: true, help: "Fuera del estudio. Vacío = los del paquete de su nivel." },
      { key: "socialPriceCents", label: "Su precio por social en bodas", type: "money", nullable: true, list: true, help: "Cuando hace sociales adicionales en una boda, antes del recargo de bodas. Vacío = el del paquete de su nivel." },
      { key: "includesEs", label: "Qué incluye", type: "textarea", nullable: true, help: "Aparece en letra más clara debajo de su paquete en la cotización y en su tarjeta del formulario. Vacío = el texto del paquete de su nivel." },
      { key: "includesEn", label: "Qué incluye (inglés)", type: "textarea", nullable: true, help: "Para cotizaciones en inglés. Vacío = se usa el texto en español." },
    ],
  },
  destinations: {
    title: "Destinos", group: "precios", table: s.destinations, perm: "pricing", orderBy: ["sort", "name"], audit: true,
    description: "Lista abierta. \"Es el estudio\" usa el precio de estudio; \"Requiere traslado\" usa el precio de otra ciudad y activa tarifas de viaje y extras; \"Requiere vuelo\" bloquea el día completo.",
    fields: [
      { key: "name", label: "Nombre", type: "text", required: true, list: true },
      { key: "zone", label: "Zona", type: "text", nullable: true, list: true },
      { key: "atStudio", label: "Es el estudio", type: "bool", list: true, help: "La novia se arregla en el estudio: precio de estudio y sin sociales incluidos (los sociales se agendan aparte)." },
      { key: "requiresTravel", label: "Requiere traslado", type: "bool", list: true },
      { key: "needsFlight", label: "Requiere vuelo", type: "bool", list: true },
      { key: "travelMin", label: "Tiempo de traslado (min, ida)", type: "int", list: true },
      { key: "airportTransferMin", label: "Traslado aeropuerto (min)", type: "int" },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activo", type: "bool" },
    ],
  },
  seasons: {
    title: "Temporadas", group: "precios", table: s.seasons, perm: "pricing", orderBy: ["priority"], audit: true,
    description: "Rangos que se repiten cada año, formato MM-DD:MM-DD separados por coma (ej. 11-01:01-15, 03-15:05-31). Gana la de mayor prioridad.",
    fields: [
      { key: "name", label: "Nombre", type: "text", required: true, list: true },
      { key: "ranges", label: "Rangos (MM-DD:MM-DD)", type: "ranges", list: true },
      { key: "priority", label: "Prioridad", type: "int", list: true },
    ],
  },
  travel_rates: {
    title: "Tarifas de traslado", group: "precios", table: s.travelRates, perm: "pricing", audit: true,
    description: "Tarifa fija por destino, opción y temporada. Sin temporada = aplica todo el año.",
    fields: [
      { key: "destinationId", label: "Destino", type: "ref", ref: { entity: "destinations", label: "name" }, required: true, list: true },
      { key: "option", label: "Opción", type: "select", options: OPTION, list: true },
      { key: "seasonId", label: "Temporada", type: "ref", ref: { entity: "seasons", label: "name" }, nullable: true, list: true },
      { key: "feeCents", label: "Tarifa", type: "money", list: true },
    ],
  },
  hotel_rules: {
    title: "Reglas de hospedaje", group: "precios", table: s.hotelRules, perm: "pricing", audit: true,
    description: "Noche previa si la novia debe estar lista antes de la hora indicada; noche posterior según el modo. Precio por noche por opción.",
    fields: [
      { key: "destinationId", label: "Destino", type: "ref", ref: { entity: "destinations", label: "name" }, required: true, list: true },
      { key: "nightBeforeIfReadyBefore", label: "Noche previa si lista antes de", type: "time", nullable: true, list: true },
      { key: "nightAfterMode", label: "Noche posterior", type: "select", options: [{ value: "never", label: "Nunca" }, { value: "always", label: "Siempre" }, { value: "if_ready_after", label: "Si lista después de…" }], list: true },
      { key: "nightAfterIfReadyAfter", label: "…lista después de", type: "time", nullable: true },
      { key: "hotelCentsAnaPaula", label: "Noche (Ana Paula)", type: "money", list: true },
      { key: "hotelCentsTeam", label: "Noche (Equipo)", type: "money", list: true },
    ],
  },
  quote_extras: {
    title: "Extras de cotización", group: "precios", table: s.quoteExtras, perm: "pricing", orderBy: ["sort"], audit: true,
    description: "Ej. viáticos de José, maleta documentada, alimentos. Se agregan solos cuando se cumple la condición. En la cotización aparecen dentro de \"Gastos de viaje\" o de \"Extras\", según el apartado.",
    fields: [
      { key: "nameEs", label: "Concepto", type: "text", required: true, list: true },
      { key: "nameEn", label: "Concepto (inglés)", type: "text", nullable: true, help: "Para cotizaciones en inglés. Vacío = se usa el texto en español." },
      { key: "option", label: "Para", type: "select", options: [...OPTION, { value: "any", label: "Todas" }], list: true },
      { key: "appliesWhen", label: "Cuándo", type: "select", options: [{ value: "always", label: "Siempre" }, { value: "requires_travel", label: "Destino con traslado" }, { value: "needs_flight", label: "Destino con vuelo" }, { value: "has_hotel", label: "Hay hospedaje" }], list: true },
      { key: "section", label: "Apartado en la cotización", type: "select", options: [{ value: "travel", label: "Gastos de viaje" }, { value: "extras", label: "Extras" }], list: true, help: "Gastos de viaje agrupa traslado, hospedaje y viáticos con su subtotal." },
      { key: "pricing", label: "Cobro", type: "select", options: [{ value: "fixed", label: "Fijo" }, { value: "per_night", label: "Por noche" }, { value: "per_social", label: "Por social" }], list: true },
      { key: "amountCents", label: "Monto", type: "money", list: true },
      { key: "optional", label: "Opcional (la novia lo elige)", type: "bool" },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activo", type: "bool", list: true },
    ],
  },
  faq_entries: {
    title: "Preguntas frecuentes (IA)", group: "mensajes", table: s.faqEntries, perm: "settings", orderBy: ["sort"],
    description: "La IA usa estas respuestas para redactar borradores.",
    fields: [
      { key: "questionEs", label: "Pregunta", type: "text", required: true, list: true },
      { key: "answerEs", label: "Respuesta", type: "textarea", required: true, list: true },
      { key: "tags", label: "Etiquetas", type: "tags" },
      { key: "sort", label: "Orden", type: "int" },
      { key: "active", label: "Activa", type: "bool", list: true },
    ],
  },
  message_templates: {
    title: "Plantillas de mensajes", group: "mensajes", table: s.messageTemplates, perm: "settings", orderBy: ["key"],
    description: "Correos y textos de WhatsApp. Usa {{name}}, {{date}}, {{amount}}, etc. No cambies la clave.",
    fields: [
      { key: "key", label: "Clave", type: "text", required: true, list: true },
      { key: "name", label: "Nombre", type: "text", required: true, list: true, translated: true },
      { key: "channel", label: "Canal", type: "select", options: [{ value: "email", label: "Correo" }, { value: "whatsapp", label: "WhatsApp" }], list: true },
      { key: "subjectEs", label: "Asunto", type: "text", nullable: true },
      { key: "bodyEs", label: "Texto", type: "textarea", required: true },
      { key: "subjectEn", label: "Asunto (inglés)", type: "text", nullable: true, help: "Para clientas con idioma inglés. Vacío = se usa el texto en español." },
      { key: "bodyEn", label: "Texto (inglés)", type: "textarea", nullable: true, help: "Vacío = las clientas con idioma inglés reciben este aviso completo en español (fechas incluidas)." },
      { key: "active", label: "Activa", type: "bool", list: true },
    ],
  },
  quick_replies: {
    title: "Respuestas rápidas", group: "mensajes", table: s.quickReplies, perm: "inbox.reply", orderBy: ["sort"],
    description: "Textos guardados para el inbox. {{booking_url}} y {{bridal_url}} se reemplazan solos.",
    fields: [
      { key: "title", label: "Título", type: "text", required: true, list: true },
      { key: "bodyEs", label: "Texto", type: "textarea", required: true, list: true },
      { key: "sort", label: "Orden", type: "int" },
    ],
  },
  staff_users: {
    title: "Usuarios y roles", group: "equipo", table: s.staffUsers, perm: "users", orderBy: ["name"], audit: true,
    description: "Entran con enlace al correo o con contraseña (cada quien la crea en Mi cuenta). Desactiva el usuario el día que alguien se va.",
    fields: [
      { key: "name", label: "Nombre", type: "text", required: true, list: true },
      { key: "email", label: "Correo", type: "text", required: true, list: true },
      { key: "role", label: "Rol", type: "select", options: [{ value: "owner", label: "Dueña" }, { value: "admin", label: "Administración" }, { value: "quoter", label: "Cotizaciones" }, { value: "artist", label: "Artista" }], list: true },
      { key: "artistId", label: "Artista vinculada", type: "ref", ref: { entity: "artists", label: "name" }, nullable: true, list: true },
      { key: "active", label: "Activo", type: "bool", list: true },
    ],
  },
} satisfies Record<string, EntityDef>;

export type EntityKey = keyof typeof ENTITIES;
export const ENTITY_KEYS = Object.keys(ENTITIES) as EntityKey[];

export function parseRanges(input: string): { start: string; end: string }[] {
  return input.split(",").map((x) => x.trim()).filter(Boolean).map((r) => {
    const m = r.match(/^(\d{2}-\d{2})\s*[:→-]{1,2}\s*(\d{2}-\d{2})$/) ?? r.match(/^(\d{2}-\d{2})\s*:\s*(\d{2}-\d{2})$/);
    if (!m) throw new Error(`Rango inválido "${r}". Usa MM-DD:MM-DD`);
    return { start: m[1], end: m[2] };
  });
}

export function formatRanges(v: unknown): string {
  return Array.isArray(v) ? v.map((r: { start: string; end: string }) => `${r.start}:${r.end}`).join(", ") : "";
}

/** Turn submitted form values into a row for the table. */
export function coerceEntity(def: EntityDef, fd: FormData): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const f of def.fields) {
    const raw = fd.get(f.key);
    const v = typeof raw === "string" ? raw.trim() : "";
    switch (f.type) {
      case "bool": row[f.key] = fd.get(f.key) === "on"; break;
      case "int":
        if (v === "") { if (f.required) throw new Error(`${f.label} es obligatorio`); row[f.key] = f.nullable ? null : 0; }
        else if (!Number.isFinite(Number(v))) throw new Error(`${f.label}: número inválido`);
        else row[f.key] = Math.round(Number(v));
        break;
      case "money":
        if (v === "") row[f.key] = f.nullable ? null : 0;
        else {
          const n = Number(v.replace(/[,$\s]/g, ""));
          if (!Number.isFinite(n)) throw new Error(`${f.label}: monto inválido`);
          row[f.key] = Math.round(n * 100);
        }
        break;
      case "multiselect": row[f.key] = fd.getAll(f.key).map(String); break;
      case "refs": {
        const ids = fd.getAll(f.key).map(String).filter(Boolean);
        if (f.required && !ids.length) throw new Error(`${f.label} es obligatorio`);
        if (ids.some((x) => !/^[0-9a-f-]{36}$/i.test(x))) throw new Error(`${f.label}: opción no válida`);
        row[f.key] = [...new Set(ids)];
        break;
      }
      case "tags": row[f.key] = v.split(",").map((x) => x.trim()).filter(Boolean); break;
      case "ranges": row[f.key] = parseRanges(v); break;
      case "ref": case "time": case "text": case "textarea": case "select": case "color":
        if (v === "") {
          if (f.required) throw new Error(`${f.label} es obligatorio`);
          row[f.key] = f.nullable || f.type === "ref" || f.type === "time" ? null : "";
        } else row[f.key] = v;
        break;
    }
  }
  return row;
}
