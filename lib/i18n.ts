import es from "@/messages/es.json";

type Dict = typeof es;
/** Label for an enum value, e.g. t("stage", "quote_sent"). Falls back to the raw value. */
export function t<G extends keyof Dict>(group: G, key: string | null | undefined): string {
  if (!key) return "";
  return (es[group] as Record<string, string>)[key] ?? key;
}
export { es };
