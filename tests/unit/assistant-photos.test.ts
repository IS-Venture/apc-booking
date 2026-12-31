import { describe, expect, it } from "vitest";
import { dropOldPhotos, MAX_PHOTO_CHARS, MAX_PHOTOS, photoChars, photoSize, readPhotos } from "@/lib/assistant/photos";

const img = (n: number) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: "x".repeat(n) } });
const history = () => [
  { role: "user" as const, content: [img(100), img(50), { type: "text" as const, text: "uno" }] },
  { role: "assistant" as const, content: "ok" },
  { role: "user" as const, content: [img(30), { type: "text" as const, text: "dos" }] },
];

describe("assistant photos", () => {
  it("accepts only a few base64 JPEGs of the allowed size", () => {
    expect(readPhotos(undefined)).toEqual([]);
    expect(readPhotos([{ data: "/9j/AAAA", preview: "x" }])).toEqual([{ data: "/9j/AAAA" }]);
    expect(readPhotos(Array(MAX_PHOTOS + 1).fill({ data: "/9j/AAAA" }))).toBeNull();
    expect(readPhotos([{ data: "iVBORw0KGgo" }])).toBeNull(); // PNG
    expect(readPhotos([{ data: "/9j/<script>" }])).toBeNull();
    expect(readPhotos([{ data: `/9j/${"A".repeat(MAX_PHOTO_CHARS)}` }])).toBeNull();
    expect(readPhotos([null])).toBeNull();
    expect(readPhotos("x")).toBeNull();
  });

  it("shrinks to what Claude reads and never enlarges", () => {
    const s = photoSize(3024, 4032);
    expect(Math.ceil(s.width / 28) * Math.ceil(s.height / 28)).toBeLessThanOrEqual(4900);
    expect(s.height / s.width).toBeCloseTo(4 / 3, 2);
    expect(Math.max(...Object.values(photoSize(8000, 500)))).toBe(2576);
    expect(photoSize(720, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it("drops the oldest photos first and keeps the text", () => {
    const h = history();
    expect(photoChars(h)).toBe(180);
    expect(dropOldPhotos(h, 180)).toBe(h);
    const d = dropOldPhotos(h, 90);
    expect(photoChars(d)).toBe(80);
    expect((d[0].content as { type: string }[]).map((b) => b.type)).toEqual(["text", "image", "text"]);
    expect(photoChars(dropOldPhotos(h, 0))).toBe(0);
    expect(photoChars(h)).toBe(180); // the original is untouched
  });
});
