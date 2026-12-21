import { describe, it, expect } from "vitest";
import {
  assignmentIssues, bridalDay, bridalWindow, extraSocialsAllowed, extraSocialsOptions, hairGuests, hairPlan, hairRuleFor, hairSocialsAllowed, hairSocialsOptions, onSiteMinutes, pickHairArtist,
  socialArtistsNeeded, socialCountAllowed, splitEvenly, suggestHairHelpers, suggestSocialArtists, type BridalArtist, type BridalDayInput,
} from "@/lib/availability/bridal";
import { zonedDateTime } from "@/lib/time";

const TZ = "America/Mexico_City";
const date = "2027-05-15";
const rule = { min: 5, max: 6 };
const artists: BridalArtist[] = [
  { id: "ap", level: "ana_paula", skills: ["makeup"], active: true, offered: true },
  { id: "t1", level: "senior", skills: ["makeup"], active: true, offered: true },
  { id: "t2", level: "team", skills: ["makeup"], active: true, offered: true },
  { id: "t3", level: "team", skills: ["makeup"], active: true, offered: false },
  { id: "h1", level: "team", skills: ["hair"], active: true, offered: false },
  { id: "h2", level: "team", skills: ["hair"], active: true, offered: false },
];
const window = { start: zonedDateTime(date, "06:00", TZ), end: zonedDateTime(date, "14:00", TZ) };
const base: BridalDayInput = {
  window, artists, bookingsOnDate: [], busyByArtist: {}, pending: [], anaPaulaDailyLimit: 1,
  oneWeddingPerArtistPerDay: true, fewSpotsThreshold: 2,
};

describe("additional socials: artists of 5–6 socials each", () => {
  it("one additional artist per 6 socials", () => {
    expect(socialArtistsNeeded(0, rule)).toBe(0);
    expect(socialArtistsNeeded(5, rule)).toBe(1);
    expect(socialArtistsNeeded(6, rule)).toBe(1);
    expect(socialArtistsNeeded(7, rule)).toBe(2);
    expect(socialArtistsNeeded(12, rule)).toBe(2);
    expect(socialArtistsNeeded(13, rule)).toBe(3);
  });
  it("each additional artist takes at least the minimum", () => {
    expect([0, 1, 4, 5, 6, 7, 9, 10, 12, 13, 15].map((n) => extraSocialsAllowed(n, rule))).toEqual([true, false, false, true, true, false, false, true, true, false, true]);
    expect(extraSocialsAllowed(-1, rule)).toBe(false);
  });
  it("lists the numbers a bride can choose, up to the form maximum and the free artists", () => {
    expect(extraSocialsOptions(rule, 20).map((o) => o.value)).toEqual([0, 5, 6, 10, 11, 12, 15, 16, 17, 18, 20]);
    expect(extraSocialsOptions(rule, 20, 1)).toEqual([{ value: 0, artists: 0 }, { value: 5, artists: 1 }, { value: 6, artists: 1 }]);
    expect(extraSocialsOptions(rule, 20, 0)).toEqual([{ value: 0, artists: 0 }]);
  });
  it("a minimum above the maximum is read as min = max", () => {
    expect(extraSocialsOptions({ min: 5, max: 3 }, 12).map((o) => o.value)).toEqual([0, 5, 10]);
  });
});

describe("bridal window", () => {
  it("ready-by minus service and travel, plus travel back", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: "13:00", serviceMin: 180, travelMin: 60, needsFlight: false, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime(date, "09:00", TZ).toISOString());
    expect(w.end.toISOString()).toBe(zonedDateTime(date, "14:00", TZ).toISOString());
  });
  it("flights block the whole day, hotel nights extend it", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: "13:00", serviceMin: 180, travelMin: 0, needsFlight: true, nightBefore: true, nightAfter: true, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime("2027-05-14", "14:00", TZ).toISOString());
    expect(w.end.toISOString()).toBe(zonedDateTime("2027-05-16", "12:00", TZ).toISOString());
  });
  it("uses the default window when ready-by is unknown", () => {
    const w = bridalWindow({ weddingDate: date, readyBy: null, serviceMin: 0, travelMin: 0, needsFlight: false, defaultWindow: { start: "06:00", end: "16:00" }, tz: TZ });
    expect(w.start.toISOString()).toBe(zonedDateTime(date, "06:00", TZ).toISOString());
  });
  it("on site: the bride's artist does the bride and the included socials; additional artists share the rest", () => {
    expect(onSiteMinutes({ brideMin: 120, socialMin: 45, includedSocials: 2, extraSocials: 0, socialArtists: 0 })).toBe(120 + 2 * 45);
    expect(onSiteMinutes({ brideMin: 120, socialMin: 45, includedSocials: 0, extraSocials: 12, socialArtists: 2 })).toBe(6 * 45);
    expect(onSiteMinutes({ brideMin: 120, socialMin: 45, includedSocials: 0, extraSocials: 5, socialArtists: 1 })).toBe(5 * 45);
  });
});

describe("artists free on the date", () => {
  it("everything free on an empty day", () => {
    const d = bridalDay(base);
    expect(d.leads).toEqual(["ap", "t1", "t2"]); // t3 is not offered to brides
    expect(d.any).toEqual({ available: true, fewSpots: false, freeArtistIds: ["t1", "t2"] });
    expect(d.social.freeArtistIds).toEqual(["t1", "t2", "t3"]); // Ana Paula does not do additional socials
    expect(d.hair.freeArtistIds).toEqual(["h1", "h2"]);
  });

  it("an artist on another wedding that day is not free", () => {
    const d = bridalDay({ ...base, bookingsOnDate: [{ id: "b1", artistIds: ["t1", "h1"] }] });
    expect(d.status.t1).toMatchObject({ free: false, reason: "booked" });
    expect(d.leads).toEqual(["ap", "t2"]);
    expect(d.any).toMatchObject({ available: true, fewSpots: true, freeArtistIds: ["t2"] });
    expect(d.hair.freeArtistIds).toEqual(["h2"]);
  });

  it("Ana Paula follows her daily limit and yearly limit", () => {
    const one = [{ id: "b1", artistIds: ["ap"] }];
    expect(bridalDay({ ...base, bookingsOnDate: one }).status.ap).toMatchObject({ free: false, reason: "daily_limit" });
    expect(bridalDay({ ...base, anaPaulaDailyLimit: 2, bookingsOnDate: one }).status.ap).toMatchObject({ free: true, fewSpots: true });
    expect(bridalDay({ ...base, anaPaulaYearFull: true }).status.ap).toMatchObject({ free: false, reason: "yearly_limit" });
  });

  it("time off or appointments in the window block; outside it they do not", () => {
    expect(bridalDay({ ...base, busyByArtist: { t2: [window] } }).status.t2).toMatchObject({ free: false, reason: "busy" });
    const evening = { start: zonedDateTime(date, "18:00", TZ), end: zonedDateTime(date, "19:00", TZ) };
    expect(bridalDay({ ...base, busyByArtist: { t2: [evening] } }).status.t2.free).toBe(true);
  });

  it("an open quote does not block, it is shown as pending", () => {
    const d = bridalDay({ ...base, pending: [{ inquiryId: "i1", artistIds: ["t1", "t3"] }, { inquiryId: "i2", artistIds: ["t1"] }] });
    expect(d.status.t1).toMatchObject({ free: true, pending: ["i1", "i2"] });
    expect(d.status.t3.pending).toEqual(["i1"]);
    expect(d.status.t2.pending).toEqual([]);
  });

  it("no free artist other than Ana Paula → 'any artist' unavailable", () => {
    const d = bridalDay({ ...base, busyByArtist: { t1: [window], t2: [window] } });
    expect(d.any.available).toBe(false);
    expect(d.leads).toEqual(["ap"]);
  });

  it("inactive artists are never free", () => {
    const d = bridalDay({ ...base, artists: artists.map((a) => (a.id === "t1" ? { ...a, active: false } : a)) });
    expect(d.status.t1).toMatchObject({ free: false, reason: "inactive" });
  });
});

describe("the team of one wedding", () => {
  const day = bridalDay({ ...base, bookingsOnDate: [{ id: "b1", artistIds: ["t3"] }] });
  it("needs the bride's artist and one artist per 6 additional socials", () => {
    expect(assignmentIssues({ leadId: null, socialIds: [], hairId: null }, day, 1)).toEqual([{ code: "no_lead" }, { code: "socials_missing", needed: 1, have: 0 }]);
    expect(assignmentIssues({ leadId: "t1", socialIds: ["t2"], hairId: "h1" }, day, 1)).toEqual([]);
    expect(assignmentIssues({ leadId: "t1", socialIds: ["t2"], hairId: null }, day, 0)).toEqual([{ code: "too_many_socials", needed: 0, have: 1 }]);
  });
  it("rejects an artist who is not free or appears twice", () => {
    expect(assignmentIssues({ leadId: "t1", socialIds: ["t3"], hairId: null }, day, 1)).toEqual([{ code: "not_free", artistId: "t3", role: "makeup" }]);
    expect(assignmentIssues({ leadId: "t1", socialIds: ["t1"], hairId: null }, day, 1)).toEqual([{ code: "duplicate", artistId: "t1" }]);
    expect(assignmentIssues({ leadId: "nobody", socialIds: [], hairId: null }, day, 0)).toEqual([{ code: "not_free", artistId: "nobody", role: "lead" }]);
  });
  it("one artist does one thing per wedding: bride, additional socials or hair", () => {
    const both = bridalDay({ ...base, artists: [...artists, { id: "mh", level: "team", skills: ["makeup", "hair"], active: true, offered: true }] });
    expect(assignmentIssues({ leadId: "mh", socialIds: [], hairId: "mh" }, both, 0)).toEqual([{ code: "duplicate", artistId: "mh" }]);
    expect(assignmentIssues({ leadId: "t1", socialIds: ["mh"], hairId: "mh" }, both, 1)).toEqual([{ code: "duplicate", artistId: "mh" }]);
    // suggestions leave out whoever already has a role
    expect(suggestSocialArtists(both, 3, ["t1", "mh"])).not.toContain("mh");
    expect(pickHairArtist(both, ["mh"])).toBe("h1");
  });
  it("suggestions prefer artists without another bride's pending quote that day", () => {
    const busyDay = bridalDay({ ...base, pending: [{ inquiryId: "i9", artistIds: ["h1", "t2"] }] });
    expect(pickHairArtist(busyDay, [])).toBe("h2");
    expect(suggestSocialArtists(busyDay, 2, ["t1"])).toEqual(["t3", "t2"]);
    // only pending artists left: still suggested
    expect(pickHairArtist(bridalDay({ ...base, pending: [{ inquiryId: "i9", artistIds: ["h1", "h2"] }] }), [])).toBe("h1");
  });
  it("hair wanted: the quote waits for the hair artist, so it can name her", () => {
    expect(assignmentIssues({ leadId: "t1", socialIds: [], hairId: null }, day, 0, { hairWanted: true })).toEqual([{ code: "hair_missing" }]);
    expect(assignmentIssues({ leadId: "t1", socialIds: [], hairId: "h1" }, day, 0, { hairWanted: true })).toEqual([]);
    expect(assignmentIssues({ leadId: "t1", socialIds: [], hairId: null }, day, 0, { hairWanted: false })).toEqual([]);
    expect(assignmentIssues({ leadId: "t1", socialIds: [], hairId: null }, day, 0)).toEqual([]);
  });
  it("suggests free artists not already on the wedding", () => {
    expect(suggestSocialArtists(day, 2, ["t1"])).toEqual(["t2"]);
    expect(pickHairArtist(day, [])).toBe("h1");
    expect(pickHairArtist(bridalDay({ ...base, busyByArtist: { h1: [window], h2: [window] } }), [])).toBeNull();
  });
});

describe("additional socials chosen per artist", () => {
  it("each artist takes none or min…max socials", () => {
    expect([0, 1, 4, 5, 6, 7].map((n) => socialCountAllowed(n, rule))).toEqual([true, false, false, true, true, false]);
    expect(socialCountAllowed(5.5, rule)).toBe(false);
  });
  it("splits a number evenly, the first ones taking one more", () => {
    expect(splitEvenly(11, 2)).toEqual([6, 5]);
    expect(splitEvenly(10, 3)).toEqual([4, 3, 3]);
    expect(splitEvenly(5, 0)).toEqual([]);
  });
  it("with counts, the socials must add up to what the bride asked for", () => {
    const day = bridalDay(base);
    const a = (socialCounts: number[]) => ({ leadId: "t1", socialIds: socialCounts.map((_, i) => (i ? "t3" : "t2")), socialCounts, hairId: null });
    expect(assignmentIssues(a([5]), day, 1, { extraSocials: 5 })).toEqual([]);
    expect(assignmentIssues(a([5, 6]), day, 2, { extraSocials: 11 })).toEqual([]);
    expect(assignmentIssues(a([]), day, 1, { extraSocials: 5 })).toEqual([{ code: "socials_unassigned", needed: 5, have: 0 }]);
    expect(assignmentIssues(a([6]), day, 1, { extraSocials: 5 })).toEqual([{ code: "socials_overassigned", needed: 5, have: 6 }]);
    expect(assignmentIssues(a([5, 0]), day, 1, { extraSocials: 5 })).toEqual([{ code: "socials_overassigned", needed: 5, have: 5 }]);
  });
});

describe("hair: the bride's hairstylist, then additional hairstylists", () => {
  // package includes 4 hair socials; the bride's hairstylist does up to 7; each additional one 5–7
  const hr = { included: 4, leadMax: 7, helper: { min: 5, max: 7 } };
  it("up to 7 socials stay with the bride's hairstylist", () => {
    expect(hairPlan(0, hr)).toEqual({ leadExtra: 0, helpers: [] });
    expect(hairPlan(4, hr)).toEqual({ leadExtra: 0, helpers: [] });
    expect(hairPlan(7, hr)).toEqual({ leadExtra: 3, helpers: [] });
  });
  it("beyond that an additional hairstylist takes all the extra socials", () => {
    expect(hairPlan(9, hr)).toEqual({ leadExtra: 0, helpers: [5] });
    expect(hairPlan(11, hr)).toEqual({ leadExtra: 0, helpers: [7] });
    expect(hairPlan(16, hr)).toEqual({ leadExtra: 0, helpers: [6, 6] });
  });
  it("an additional hairstylist takes at least her minimum", () => {
    expect([0, 3, 7, 8, 9, 11, 12, 13, 14, 18, 19].map((n) => hairSocialsAllowed(n, hr))).toEqual([true, true, true, false, true, true, false, false, true, true, true]); // 19 = 4 + three hairstylists of 5
    expect(hairSocialsAllowed(-1, hr)).toBe(false);
  });
  it("lists the numbers a bride can choose with the hairstylists free that day", () => {
    expect(hairSocialsOptions(hr, 0, 20).map((o) => o.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(hairSocialsOptions(hr, 1, 20).map((o) => o.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11]);
    expect(hairSocialsOptions(hr, 1, 20).at(-1)).toEqual({ value: 11, helpers: 1 });
  });
  it("bride only: no guests; guests only: the main hairstylist is one of those sharing the guests", () => {
    expect(hairGuests("bride", 5)).toBe(0);
    expect(hairGuests("both", 5)).toBe(5);
    const g = hairRuleFor(hr, "guests");
    expect(hairRuleFor(hr, "both")).toBe(hr);
    expect(hairPlan(7, g)).toEqual({ leadExtra: 7, helpers: [] });
    expect(hairPlan(10, g)).toEqual({ leadExtra: 5, helpers: [5] });
    expect(hairPlan(15, g)).toEqual({ leadExtra: 5, helpers: [5, 5] });
    expect(hairSocialsAllowed(8, g)).toBe(false); // 4 + 4: the other hairstylist would get less than 5
    expect(hairSocialsOptions(g, 1, 20).map((o) => o.value)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 13, 14]);
  });
  it("asks for the additional hairstylists before the quote", () => {
    const day = bridalDay(base);
    const a = { leadId: "t1", socialIds: [], hairId: "h1", hairHelperIds: [] as string[] };
    expect(assignmentIssues(a, day, 0, { hairWanted: true, hairHelpers: 1 })).toEqual([{ code: "hair_helpers_missing", needed: 1, have: 0 }]);
    expect(assignmentIssues({ ...a, hairHelperIds: ["h2"] }, day, 0, { hairWanted: true, hairHelpers: 1 })).toEqual([]);
    expect(assignmentIssues({ ...a, hairHelperIds: ["h1"] }, day, 0, { hairWanted: true, hairHelpers: 1 })).toEqual([{ code: "duplicate", artistId: "h1" }]);
    expect(suggestHairHelpers(day, 1, ["h1"])).toEqual(["h2"]);
  });
});
