import { describe, expect, it } from "vitest";
import { isOneVisit, placeAddOn, plansTogether, type Part, type Placed } from "@/lib/availability/together";
import { comboParts, parseItems, suggestedServices } from "@/lib/booking/combos";
import { localTime, zonedDateTime } from "@/lib/time";

const date = "2027-03-10"; // a Wednesday
const at = (t: string) => zonedDateTime(date, t);
const artist = (artistId: string, from: string, to: string, ...busy: [string, string][]) => ({
  artistId, hours: [{ weekday: 3, startTime: from, endTime: to }], busy: busy.map(([a, b]) => ({ start: at(a), end: at(b) })),
});
const base = { date, stepMin: 30 };
const makeup = (...artists: Part["artists"]): Part => ({ durationMin: 60, bufferMin: 15, artists });
const hair = (...artists: Part["artists"]): Part => ({ durationMin: 60, bufferMin: 0, artists });
const show = (plans: ReturnType<typeof plansTogether>) => plans.map((p) => `${p.artistIds.join("+")} ${p.starts.map((s) => localTime(s)).join("/")}`);

describe("services booked together, one after the other", () => {
  it("offers only times when every service has a free artist for her part", () => {
    // hair is free 11:00–13:00 only; from 11:30 on, makeup no longer fits before it, so hair goes first
    const plans = plansTogether([makeup(artist("carla", "10:00", "14:00")), hair(artist("itzel", "09:00", "18:00", ["09:00", "11:00"], ["13:00", "18:00"]))], base, "after");
    expect(show(plans)).toEqual([
      "carla+itzel 10:00/11:00", "carla+itzel 10:30/11:30", "carla+itzel 11:00/12:00",
      "carla+itzel 12:30/11:30", "carla+itzel 13:00/12:00",
    ]);
  });

  it("prefers the order given and turns it round only when that does not fit", () => {
    const plans = plansTogether([makeup(artist("carla", "10:00", "12:00")), hair(artist("itzel", "10:00", "12:00"))], base, "after");
    expect(show(plans)).toEqual(["carla+itzel 10:00/11:00"]);
    const late = plansTogether([makeup(artist("carla", "11:00", "12:00")), hair(artist("itzel", "10:00", "12:00"))], base, "after");
    expect(show(late)).toEqual(["carla+itzel 11:00/10:00"]);
  });

  it("nothing when one of the services has nobody free", () => {
    expect(plansTogether([makeup(artist("carla", "10:00", "14:00")), hair(artist("itzel", "10:00", "14:00", ["10:00", "14:00"]))], base, "after")).toEqual([]);
    expect(plansTogether([makeup(artist("carla", "10:00", "14:00")), hair()], base, "after")).toEqual([]);
  });

  it("lists each pair of artists with its own times", () => {
    const plans = plansTogether([makeup(artist("carla", "10:00", "11:00"), artist("dani", "12:00", "13:00")), hair(artist("itzel", "11:00", "12:00"))], base, "after");
    expect(show(plans)).toEqual(["carla+itzel 10:00/11:00", "dani+itzel 12:00/11:00"]);
  });

  it("one artist who does both waits out her own margin between them", () => {
    // makeup needs 15 min after it, hair none
    const both = artist("gaby", "10:00", "12:30");
    expect(show(plansTogether([makeup(both), hair(both)], base, "after"))).toEqual(["gaby+gaby 10:00/11:15", "gaby+gaby 11:30/10:30"]);
  });

  it("respects the minimum notice", () => {
    const parts = [makeup(artist("carla", "10:00", "14:00")), hair(artist("itzel", "10:00", "14:00"))];
    const plans = plansTogether(parts, { ...base, now: at("09:00"), minNoticeMin: 180 }, "after");
    expect(show(plans)).toEqual(["carla+itzel 12:00/13:00"]);
  });
});

describe("services booked together, at the same time", () => {
  it("needs all artists free at that time, and a different one for each service", () => {
    const gaby = artist("gaby", "10:00", "13:00");
    const plans = plansTogether([makeup(gaby), hair(gaby, artist("itzel", "10:00", "13:00", ["11:00", "11:30"]))], base, "same_time");
    expect(show(plans)).toEqual(["gaby+itzel 10:00/10:00", "gaby+itzel 11:30/11:30", "gaby+itzel 12:00/12:00"]);
  });
});

describe("adding a service to a time already chosen", () => {
  const placed: Placed[] = [{ artistId: "carla", start: at("12:00"), durationMin: 60, bufferMin: 15 }];
  const put = (part: Part, timing: "after" | "same_time" = "after") => placeAddOn(placed, part, base, timing).map((x) => `${x.artistId} ${localTime(x.start)}`);
  it("goes right after, else right before, else is not offered", () => {
    expect(put(hair(artist("itzel", "10:00", "18:00"), artist("hector", "10:00", "13:00"), artist("nadia", "15:00", "18:00")))).toEqual(["itzel 13:00", "hector 11:00"]);
  });
  it("the same artist keeps her margins", () => {
    expect(put(hair(artist("carla", "10:00", "18:00")))).toEqual(["carla 13:15"]);
    expect(put(makeup(artist("carla", "10:00", "13:30")))).toEqual(["carla 10:45"]);
  });
  it("at the same time: another artist, same start", () => {
    expect(put(hair(artist("carla", "10:00", "18:00"), artist("itzel", "10:00", "18:00")), "same_time")).toEqual(["itzel 12:00"]);
  });
  it("what it places always counts as one visit; gaps and overlaps do not", () => {
    const itzel = (t: string): Placed => ({ artistId: "itzel", start: at(t), durationMin: 60, bufferMin: 0 });
    expect(isOneVisit([...placed, itzel("13:00")], "after")).toBe(true);
    expect(isOneVisit([...placed, itzel("11:00")], "after")).toBe(true);
    expect(isOneVisit([...placed, itzel("14:00")], "after")).toBe(false);
    expect(isOneVisit([...placed, itzel("12:30")], "after")).toBe(false);
    expect(isOneVisit([...placed, itzel("12:00")], "same_time")).toBe(true);
    expect(isOneVisit([...placed, itzel("13:00")], "same_time")).toBe(false);
  });
});

describe("joint services and suggestions", () => {
  const combo = { part1ServiceIds: ["makeup"], part2ServiceIds: ["updo", "waves"], part3ServiceIds: [] };
  const svc = (id: string, category: string, suggestedServiceIds: string[] = []) => ({ id, category, suggestedServiceIds });
  const all = [svc("makeup", "social", ["brows", "updo"]), svc("updo", "hair"), svc("waves", "hair"), svc("brows", "brows")];
  it("a joint service keeps only what can be booked online, and needs something in each part", () => {
    expect(comboParts(combo, new Set(["makeup", "waves"]))).toEqual([["makeup"], ["waves"]]);
    expect(comboParts(combo, new Set(["makeup"]))).toBeNull();
    expect(comboParts({ ...combo, part2ServiceIds: [] }, new Set(["makeup"]))).toBeNull();
  });
  it("suggests the other parts first, then the service's own list, without repeating", () => {
    expect(suggestedServices(["makeup"], all, [combo])).toEqual(["updo", "waves", "brows"]);
    expect(suggestedServices(["waves"], all, [combo])).toEqual(["makeup"]);
  });
  it("never suggests another service of a category already chosen", () => {
    expect(suggestedServices(["makeup", "updo"], all, [combo])).toEqual(["brows"]);
    expect(suggestedServices(["brows"], all, [combo])).toEqual([]);
  });
});

describe("services sent by the booking page", () => {
  const item = { serviceId: "11111111-1111-4111-8111-111111111111", artistId: "22222222-2222-4222-8222-222222222222", time: "10:00" };
  it("reads one to four well-formed services and nothing else", () => {
    expect(parseItems(JSON.stringify([{ ...item, price: 1 }]))).toEqual([item]);
    expect(parseItems(JSON.stringify(Array(5).fill(item)))).toBeNull();
    for (const bad of [null, "", "[]", "{}", "[null]", "not json", JSON.stringify([{ ...item, time: "25:00" }]), JSON.stringify([{ ...item, artistId: "x" }])]) expect(parseItems(bad)).toBeNull();
  });
});
