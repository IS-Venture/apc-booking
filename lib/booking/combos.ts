/** Joint services ("Maquillaje y peinado") and what to suggest with a service. Pure. */

/** Most services one online booking can hold. */
export const MAX_TOGETHER = 4;

export type ComboParts = { part1ServiceIds: string[]; part2ServiceIds: string[]; part3ServiceIds: string[] };
type Svc = { id: string; category: string; suggestedServiceIds: string[] };

/**
 * The parts of a joint service: in each one the client picks one of the listed services. Services
 * not offered online are left out; null when a part has nothing left to pick (or there is only one part).
 */
export function comboParts(c: ComboParts, online: Set<string>): string[][] | null {
  const parts = [c.part1ServiceIds, c.part2ServiceIds, c.part3ServiceIds].filter((p) => p.length).map((p) => p.filter((id) => online.has(id)));
  return parts.length > 1 && parts.every((p) => p.length) ? parts : null;
}

/**
 * Services to suggest with the ones already chosen: the other parts of joint services they belong
 * to, then each service's own "Sugerir también" list. Never one of a category already in the booking
 * (someone who has an updo does not need waves).
 */
export function suggestedServices(chosenIds: string[], services: Svc[], combos: ComboParts[]): string[] {
  if (!chosenIds.length || chosenIds.length >= MAX_TOGETHER) return [];
  const byId = new Map(services.map((s) => [s.id, s]));
  const chosen = chosenIds.map((id) => byId.get(id)).filter((s): s is Svc => !!s);
  const taken = new Set(chosen.map((s) => s.category));
  const ids = [
    ...combos.flatMap((c) => {
      const parts = comboParts(c, new Set(byId.keys())) ?? [];
      return parts.some((p) => p.some((id) => chosenIds.includes(id))) ? parts.filter((p) => !p.some((id) => chosenIds.includes(id))).flat() : [];
    }),
    ...chosen.flatMap((s) => s.suggestedServiceIds),
  ];
  return [...new Set(ids)].filter((id) => byId.has(id) && !taken.has(byId.get(id)!.category));
}

/** The services chosen on the booking page, as its form and the suggestions request send them. Null when malformed. */
export function parseItems(raw: string | null | undefined): { serviceId: string; artistId: string; time: string }[] | null {
  let list: unknown;
  try { list = JSON.parse(raw || "null"); } catch { return null; }
  if (!Array.isArray(list) || !list.length || list.length > MAX_TOGETHER) return null;
  const uuid = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
  const ok = list.every((x) => x && uuid(x.serviceId) && uuid(x.artistId) && typeof x.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time));
  return ok ? list.map(({ serviceId, artistId, time }) => ({ serviceId, artistId, time })) : null;
}
