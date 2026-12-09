import { db } from "@/lib/db";
import { JOBS, type JobName } from "@/lib/cron/jobs";

// Vercel Cron sends "Authorization: Bearer $CRON_SECRET". /api/cron/all runs every job.
export async function GET(req: Request, { params }: { params: Promise<{ job: string }> }) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { job } = await params;
  const names = job === "all" ? (Object.keys(JOBS) as JobName[]) : job in JOBS ? [job as JobName] : [];
  if (!names.length) return Response.json({ error: "unknown job" }, { status: 404 });
  const out: Record<string, unknown> = {};
  for (const n of names) {
    try {
      const run = JOBS[n] as (ex: typeof db) => Promise<unknown>;
      out[n] = await db.transaction((tx) => run(tx));
    } catch (e) {
      console.error(`cron ${n} failed`, (e as Error).message);
      out[n] = { error: (e as Error).message };
    }
  }
  return Response.json({ ok: true, ...out });
}
