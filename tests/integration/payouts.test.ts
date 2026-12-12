import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { asStaff, db, isRlsViolation } from "@/lib/db";
import { appointments, artistCommissions, artistPayouts, bridalBookings, bridalInquiries, clients, quoteLines, quotes } from "@/db/schema";
import { loadPayoutWeeks } from "@/lib/payouts/service";
import { mondayOf } from "@/lib/payouts";
import { addDays, zonedDateTime } from "@/lib/time";
import { artistId, daysAhead, staffId } from "./helpers";

describe("artist payouts", () => {
  it("adds up a week from appointments and the artist's commission", async () => {
    const owner = await staffId("ines@example.com");
    const fernanda = await artistId("Fernanda");
    const week = mondayOf(daysAhead(400));
    const [client] = await db.insert(clients).values({ fullName: "Novia de prueba" }).returning();
    const [inq] = await db.insert(bridalInquiries).values({ clientId: client.id, weddingDate: addDays(week, 5), option: "team" }).returning();
    const [quote] = await db.insert(quotes).values({ inquiryId: inq.id, version: 1 }).returning();
    const [wedding] = await db.insert(bridalBookings).values({ inquiryId: inq.id, quoteId: quote.id, clientId: client.id, weddingDate: inq.weddingDate, option: "team" }).returning();
    // her part of the wedding: her socials line (an optional line counts only when selected); travel has no artist
    await db.insert(quoteLines).values([
      { quoteId: quote.id, kind: "socials", labelEs: "Maquillaje social adicional con Fernanda", qty: 5, unitCents: 150_000, artistId: fernanda },
      { quoteId: quote.id, kind: "hair", labelEs: "Opcional no elegido", qty: 1, unitCents: 999_000, optional: true, selected: false, artistId: fernanda },
      { quoteId: quote.id, kind: "travel", labelEs: "Traslado", qty: 1, unitCents: 300_000 },
    ]);
    const at = (day: number, time: string) => zonedDateTime(addDays(week, day), time);
    const appt = (day: number, time: string, v: Partial<typeof appointments.$inferInsert>) =>
      ({ artistId: fernanda, startsAt: at(day, time), endsAt: new Date(at(day, time).getTime() + 1_800_000), blockedUntil: new Date(at(day, time).getTime() + 1_800_000), ...v });
    await db.insert(appointments).values([
      appt(0, "10:00", { priceCents: 180_000, status: "completed" }),
      appt(2, "10:00", { priceCents: 60_000, status: "confirmed" }),
      appt(3, "10:00", { priceCents: 999_000, status: "cancelled" }), // does not count
      appt(4, "10:00", { priceCents: 999_000, status: "no_show" }), // does not count
      appt(5, "08:00", { bridalBookingId: wedding.id, status: "confirmed" }),
      appt(6, "23:30", { priceCents: 100_000, status: "completed" }), // Sunday night, studio time: still this week
      appt(7, "00:30", { priceCents: 500_000, status: "completed" }), // next Monday
    ]);
    await db.insert(artistCommissions).values({ artistId: fernanda, percentBp: 4000 })
      .onConflictDoUpdate({ target: artistCommissions.artistId, set: { percentBp: 4000 } });

    // appointments: 40% of 340,000; the wedding: 40% of her 750,000 of lines
    const [w] = await asStaff(owner, (tx) => loadPayoutWeeks(tx, week, week, fernanda));
    expect(w.totals).toMatchObject({ appointments: 3, weddings: 1, salesCents: 1_090_000, weddingSalesCents: 750_000, commissionCents: 136_000, weddingCents: 300_000, totalCents: 436_000 });
    expect(w.state).toBe("unpaid");

    await asStaff(owner, (tx) => tx.insert(artistPayouts).values({ artistId: fernanda, weekStart: week, amountCents: 436_000, paidBy: owner }));
    const [paid] = await asStaff(owner, (tx) => loadPayoutWeeks(tx, week, week, fernanda));
    expect(paid.state).toBe("paid");

    // a late change to the rate shows the week as changed, the paid snapshot stays
    await db.update(artistCommissions).set({ percentBp: 5000 }).where(eq(artistCommissions.artistId, fernanda));
    const [changed] = await asStaff(owner, (tx) => loadPayoutWeeks(tx, week, week, fernanda));
    expect(changed.state).toBe("changed");
    expect(changed.paid?.amountCents).toBe(436_000);
    await db.delete(artistPayouts).where(and(eq(artistPayouts.artistId, fernanda), eq(artistPayouts.weekStart, week)));
  });

  it("only the owner can see or change commissions and payouts", async () => {
    const fernanda = await artistId("Fernanda");
    await db.insert(artistCommissions).values({ artistId: fernanda, percentBp: 4000 }).onConflictDoNothing();
    for (const email of ["asistente@example.com", "camila@example.com", "carla@example.com"]) {
      const who = await staffId(email);
      expect(await asStaff(who, (tx) => tx.select().from(artistCommissions))).toHaveLength(0);
      expect(await asStaff(who, (tx) => tx.select().from(artistPayouts))).toHaveLength(0);
      const e = await asStaff(who, (tx) => tx.insert(artistPayouts).values({ artistId: fernanda, weekStart: "2030-01-07", amountCents: 1 })).catch((x) => x);
      expect(isRlsViolation(e)).toBe(true);
      const updated = await asStaff(who, (tx) => tx.update(artistCommissions).set({ percentBp: 10_000 }).returning());
      expect(updated).toHaveLength(0);
    }
    const owner = await staffId("ines@example.com");
    expect((await asStaff(owner, (tx) => tx.select().from(artistCommissions))).length).toBeGreaterThan(0);
  });

  it("refuses a week that does not start on Monday", async () => {
    const fernanda = await artistId("Fernanda");
    const e = await db.insert(artistPayouts).values({ artistId: fernanda, weekStart: "2030-01-08", amountCents: 1 }).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
  });
});
