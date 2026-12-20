/** CSV downloads for staff (Reportes, Pagos a artistas). */

/** Cents as a plain decimal amount, e.g. 123456 → "1234.56". */
export function csvAmount(cents: number): string {
  return `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
}

/** One quoted field; text that starts like a formula gets a leading ' so spreadsheet apps don't run it. */
export function csvCell(v: unknown): string {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
}

/** A UTF-8 CSV file (with BOM, so Excel reads the accents) as a download response. */
export function csvResponse(rows: unknown[][], filename: string): Response {
  const body = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
      "cache-control": "private, no-store",
    },
  });
}
