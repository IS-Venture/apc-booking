import { after } from "next/server";
import { db } from "@/lib/db";
import { verifyZernioSignature, type ZernioMessageEvent } from "@/lib/inbox/zernio";
import { claimWebhookEvent, ingestMessageEvent } from "@/lib/inbox/ingest";
import { prepareDraft } from "@/lib/inbox/service";

export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env.ZERNIO_WEBHOOK_SECRET;
  const devUnsigned = !secret && process.env.NODE_ENV !== "production" && process.env.ALLOW_DEV_LOGIN === "1";
  if (!devUnsigned && !verifyZernioSignature(raw, req.headers.get("x-zernio-signature"), secret)) {
    return Response.json({ error: "invalid signature" }, { status: 401 });
  }
  let e: ZernioMessageEvent;
  try {
    e = JSON.parse(raw);
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  const type = e.event ?? req.headers.get("x-zernio-event") ?? "";
  const eventId = e.id ?? req.headers.get("x-zernio-event-id");
  if (!eventId) return Response.json({ error: "missing id" }, { status: 400 });
  if (type !== "message.received" && type !== "message.sent") return Response.json({ ok: true, ignored: type });

  // Claim + ingest in one transaction: a failure rolls back the claim, so Zernio's retry is processed again.
  const result = await db.transaction(async (tx) => {
    if (!(await claimWebhookEvent(tx, "zernio", eventId, type))) return "duplicate" as const;
    return ingestMessageEvent(tx, e);
  });
  if (result === "duplicate") return Response.json({ ok: true, duplicate: true });
  if (result?.inbound && result.created) {
    const convId = result.conversationId;
    after(async () => {
      try {
        await prepareDraft(db, convId);
      } catch (err) {
        console.error("draft after webhook failed", (err as Error).message);
      }
    });
  }
  return Response.json({ ok: true });
}
