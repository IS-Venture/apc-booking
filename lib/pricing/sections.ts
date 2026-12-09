/**
 * Quote sections: how quote lines are grouped for the bride (quote page, PDF)
 * and in the staff editor. Pure, with no server imports, so client components can use it.
 *
 * Services: package, extra socials, hair. Travel fees: location fee, hotel and
 * travel expenses (extras set to "Gastos de viaje" in Ajustes). Extras: other
 * extras and free lines. Discounts last.
 */
import type { LineKind } from "@/db/schema";

export type QuoteSection = "services" | "travel" | "extras" | "discounts";
export const SECTION_ORDER: QuoteSection[] = ["services", "travel", "extras", "discounts"];

const SECTION_OF: Record<LineKind, QuoteSection> = {
  package: "services", socials: "services", hair: "services",
  travel: "travel", hotel: "travel", travel_expense: "travel",
  extra: "extras", other: "extras",
  discount: "discounts",
};

export function sectionOf(kind: LineKind): QuoteSection {
  return SECTION_OF[kind] ?? "extras";
}

type SectionLine = { kind: LineKind; qty: number; unitCents: number; optional: boolean; selected: boolean };

/**
 * Lines grouped by section, in section order; a section without lines is left out.
 * Lines keep their order inside a section. The subtotal adds the lines that count
 * (by default: not optional, or optional and selected); discounts are negative.
 */
export function quoteSections<T extends SectionLine>(
  lines: T[],
  counts: (l: T) => boolean = (l) => !l.optional || l.selected,
): { section: QuoteSection; lines: T[]; subtotalCents: number }[] {
  return SECTION_ORDER.map((section) => {
    const own = lines.filter((l) => sectionOf(l.kind) === section);
    const subtotalCents = own.reduce((sum, l) => {
      if (!counts(l)) return sum;
      const amount = l.qty * l.unitCents;
      return sum + (l.kind === "discount" ? -Math.abs(amount) : amount);
    }, 0);
    return { section, lines: own, subtotalCents };
  }).filter((s) => s.lines.length > 0);
}
