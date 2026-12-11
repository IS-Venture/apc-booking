import { describe, expect, it } from "vitest";
import { commissionOn, computePayout, mondayOf, parsePercent, payoutState, percentText, weekBounds } from "@/lib/payouts";

const rate = { percentBp: 4000, currency: "MXN" };
const appt = (priceCents: number | null, currency = "MXN") => ({ priceCents, currency, wedding: false });
/** a wedding's price is the artist's own lines on the accepted quote (her package, her socials, her hair) */
const wedding = (priceCents: number | null) => ({ priceCents, currency: "MXN", wedding: true });

describe("artist payouts", () => {
  it("pays the commission percent of the week's appointment prices", () => {
    const t = computePayout(rate, [appt(180_000), appt(60_000)]);
    expect(t).toMatchObject({ appointments: 2, weddings: 0, salesCents: 240_000, commissionCents: 96_000, weddingCents: 0, totalCents: 96_000 });
  });

  it("pays the commission percent of her lines on each wedding", () => {
    const t = computePayout({ percentBp: 6000, currency: "MXN" }, [wedding(4_500_000), wedding(840_000), appt(300_000)]);
    expect(t).toMatchObject({ appointments: 1, weddings: 2, salesCents: 300_000 + 5_340_000, weddingSalesCents: 5_340_000 });
    expect(t.commissionCents).toBe(180_000);
    expect(t.weddingCents).toBe(3_204_000);
    expect(t.totalCents).toBe(3_384_000);
  });

  it("a wedding with none of her lines on the quote earns nothing", () => {
    expect(computePayout(rate, [wedding(null), wedding(0)])).toMatchObject({ weddings: 2, unpriced: 2, totalCents: 0 });
  });

  it("counts appointments without price but pays nothing for them", () => {
    const t = computePayout(rate, [appt(null), appt(0)]);
    expect(t).toMatchObject({ appointments: 2, unpriced: 2, totalCents: 0 });
  });

  it("leaves appointments in another currency out of the total", () => {
    const t = computePayout(rate, [appt(100_000, "USD"), appt(100_000)]);
    expect(t).toMatchObject({ appointments: 1, skipped: 1, salesCents: 100_000, totalCents: 40_000 });
  });

  it("earns nothing without a rate", () => {
    expect(computePayout({ percentBp: 0, currency: "MXN" }, [appt(500_000), wedding(1_000_000)]).totalCents).toBe(0);
  });

  it("rounds the commission to the cent once per week", () => {
    expect(commissionOn(33_333, 1250)).toBe(4167); // 4166.625
    expect(computePayout({ ...rate, percentBp: 3333 }, [appt(10_001), appt(10_001)]).commissionCents).toBe(6667); // 6666.6666
  });

  it("tells paid, unpaid, changed and nothing apart", () => {
    expect(payoutState({ totalCents: 0 }, null)).toBe("nothing");
    expect(payoutState({ totalCents: 500 }, null)).toBe("unpaid");
    expect(payoutState({ totalCents: 500 }, { amountCents: 500 })).toBe("paid");
    expect(payoutState({ totalCents: 700 }, { amountCents: 500 })).toBe("changed");
  });

  it("weeks start on Monday in studio time", () => {
    expect(mondayOf("2026-12-09")).toBe("2026-12-07"); // Wednesday
    expect(mondayOf("2026-12-07")).toBe("2026-12-07"); // Monday
    expect(mondayOf("2026-12-13")).toBe("2026-12-07"); // Sunday
    expect(mondayOf("2027-01-01")).toBe("2026-12-28"); // across the year
    const { start, end } = weekBounds("2026-12-07", "America/Mexico_City");
    expect(start.toISOString()).toBe("2026-12-07T06:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-14T06:00:00.000Z");
  });

  it("reads percents as typed", () => {
    expect(parsePercent("40")).toBe(4000);
    expect(parsePercent("12.5")).toBe(1250);
    expect(parsePercent("12,5 %")).toBe(1250);
    expect(parsePercent("0")).toBe(0);
    expect(parsePercent("100")).toBe(10_000);
    expect(parsePercent("101")).toBeNull();
    expect(parsePercent("-5")).toBeNull();
    expect(parsePercent("abc")).toBeNull();
    expect(parsePercent("")).toBeNull();
    expect(percentText(1250)).toBe("12.5");
  });
});
