/** "14:30" → "2:30 PM" for English visitors; the value sent to the server stays 24-hour. Safe in client components. */
export function clock(t: string, locale: "es" | "en"): string {
  if (locale !== "en") return t;
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
