import { db } from "@/lib/db";
import { stripe } from "@/lib/payments/stripe";
import { handleStripeEvent } from "@/lib/payments/stripe-webhook";
import { claimWebhookEvent } from "@/lib/inbox/ingest";

export async function POST(req: Request) {
  const s = stripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!s || !secret) return Response.json({ error: "stripe not configured" }, { status: 503 });
  const raw = await req.text();
  let event;
  try {
    event = s.webhooks.constructEvent(raw, req.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return Response.json({ error: "invalid signature" }, { status: 400 });
  }
  try {
    const result = await db.transaction(async (tx) => {
      if (!(await claimWebhookEvent(tx, "stripe", event.id, event.type))) return "duplicate";
      return handleStripeEvent(tx, event);
    });
    return Response.json({ ok: true, result });
  } catch (e) {
    // 500 → Stripe retries; the claim was rolled back with the transaction.
    console.error("stripe webhook failed", event.type, (e as Error).message);
    return Response.json({ error: "processing failed" }, { status: 500 });
  }
}
