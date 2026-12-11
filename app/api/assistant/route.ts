import { getStaff } from "@/lib/auth/session";
import { askStep, type AskInput } from "@/lib/assistant/ask";

/**
 * One assistant step, streamed as newline-separated JSON: {"text": "..."} for each piece of the answer as
 * Claude writes it, then one {"result": ...} line with the step's outcome (same shape as before streaming).
 */
export async function POST(req: Request) {
  // the session cookie is SameSite=Lax; also refuse requests made from another site
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return new Response("Forbidden", { status: 403 });
  const staff = await getStaff();
  if (!staff) return new Response("Unauthorized", { status: 401 });
  let input: AskInput;
  try { input = (await req.json()) as AskInput; } catch { return new Response("Bad request", { status: 400 }); }

  const enc = new TextEncoder();
  // the browser may go away mid-answer (tab closed, new conversation): stop writing then, quietly
  let gone = false;
  const body = new ReadableStream<Uint8Array>({
    cancel() { gone = true; },
    async start(c) {
      const send = (v: unknown) => {
        if (gone) return;
        try { c.enqueue(enc.encode(`${JSON.stringify(v)}\n`)); } catch { gone = true; }
      };
      try {
        send({ result: await askStep(staff, input, (text) => send({ text })) });
      } catch (e) {
        console.error("assistant failed", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
        send({ result: { ok: false, error: e instanceof Error ? e.message : String(e) } });
      }
      if (!gone) try { c.close(); } catch { /* already closed */ }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
