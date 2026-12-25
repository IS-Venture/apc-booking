import { describe, expect, it } from "vitest";
import { depositDeadline, isLiveQuote, quoteRanOut } from "@/lib/bridal/interest";

const today = "2027-03-10";
const q = (version: number, status: "draft" | "sent" | "accepted" | "expired" | "superseded", validUntil: string | null = null) => ({ version, status, validUntil });

describe("deposit deadline of an accepted quote", () => {
  it("is the quote's validity, or the days to pay after accepting when that is later", () => {
    expect(depositDeadline({ validUntil: "2027-03-20", acceptedOn: "2027-03-08" }, 3)).toBe("2027-03-20");
    expect(depositDeadline({ validUntil: "2027-03-08", acceptedOn: "2027-03-08" }, 3)).toBe("2027-03-11");
    expect(depositDeadline({ validUntil: null, acceptedOn: "2027-03-08" }, 0)).toBe("2027-03-08");
  });
});

describe("who still counts as interested", () => {
  it("a sent quote counts through its last day; an accepted one until the job expires it", () => {
    expect(isLiveQuote(q(1, "sent", today), today)).toBe(true);
    expect(isLiveQuote(q(1, "sent", "2027-03-09"), today)).toBe(false);
    expect(isLiveQuote(q(1, "accepted", "2027-03-01"), today)).toBe(true);
    expect(isLiveQuote(q(1, "draft"), today)).toBe(false);
  });
  it("her newest quote decides; no quote yet or a newer draft keeps her in", () => {
    expect(quoteRanOut([], today)).toBe(false);
    expect(quoteRanOut([q(1, "expired")], today)).toBe(true);
    expect(quoteRanOut([q(1, "sent", "2027-03-01")], today)).toBe(true);
    expect(quoteRanOut([q(1, "expired"), q(2, "draft")], today)).toBe(false);
    expect(quoteRanOut([q(1, "superseded"), q(2, "sent", "2027-03-20")], today)).toBe(false);
  });
});
