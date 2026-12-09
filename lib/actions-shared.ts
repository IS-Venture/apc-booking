/** Helpers safe to import from any server module (no next/navigation). */
export function appUrl(path = ""): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "") + path;
}
