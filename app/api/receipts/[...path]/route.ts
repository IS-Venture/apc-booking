import { getStaff } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { readReceipt } from "@/lib/storage";

export async function GET(_req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const staff = await getStaff();
  if (!staff || !can(staff.role, "payments.view")) return new Response("Forbidden", { status: 403 });
  const f = await readReceipt((await params).path.join("/"));
  if (!f) return new Response("Not found", { status: 404 });
  return new Response(f.body, { headers: { "content-type": f.type, "cache-control": "private, no-store" } });
}
