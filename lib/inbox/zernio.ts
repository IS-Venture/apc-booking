import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Zernio unified inbox API (Instagram DMs + WhatsApp Business, coexistence).
// Without ZERNIO_API_KEY the app runs in mock mode: sends are recorded locally only.
const BASE = () => (process.env.ZERNIO_API_BASE || "https://api.zernio.com/v2").replace(/\/$/, "");

export function zernioConfigured(): boolean {
  return !!process.env.ZERNIO_API_KEY;
}

export function verifyZernioSignature(rawBody: string, signature: string | null, secret: string | undefined): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export class ZernioError extends Error {
  constructor(public status: number, public code: string, message: string, public retryable = false) {
    super(message);
  }
}

const FRIENDLY: Record<string, string> = {
  template_required: "Pasaron más de 24 horas desde el último mensaje de la clienta: WhatsApp solo permite una plantilla aprobada. Usa el enlace de WhatsApp.",
  rate_limited: "WhatsApp/Instagram pidió esperar un momento antes de enviar más mensajes. Intenta en un minuto.",
  reconnect_required: "La cuenta de Instagram/WhatsApp necesita volver a conectarse en Zernio.",
  invalid_credentials: "La clave de Zernio no es válida. Revisa ZERNIO_API_KEY.",
};

export async function zernioSend(p: { conversationId: string; text: string; idempotencyKey: string }): Promise<{ messageId: string | null; mock: boolean }> {
  if (!zernioConfigured()) return { messageId: `mock_${p.idempotencyKey}`, mock: true };
  const res = await fetch(`${BASE()}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ZERNIO_API_KEY}`, "content-type": "application/json", "idempotency-key": p.idempotencyKey },
    body: JSON.stringify({ conversationId: p.conversationId, message: p.text }),
  });
  const body = (await res.json().catch(() => ({}))) as { messageId?: string; messageIds?: string[]; error?: { code?: string; message?: string; retryable?: boolean } };
  if (!res.ok) {
    const code = body.error?.code ?? `http_${res.status}`;
    throw new ZernioError(res.status, code, FRIENDLY[code] ?? `Zernio rechazó el envío (${code}): ${body.error?.message ?? res.statusText}`, body.error?.retryable ?? false);
  }
  return { messageId: body.messageId ?? body.messageIds?.[0] ?? null, mock: false };
}

// ---- Webhook payloads (only the fields we use) ----
export type ZernioAttachment = { type: string; url?: string; originalType?: string; mimeType?: string };
export type ZernioMessageEvent = {
  id: string;
  event: "message.received" | "message.sent" | string;
  test?: boolean;
  message: {
    id: string; conversationId: string; platform: string; platformMessageId?: string; direction: "incoming" | "outgoing";
    text: string | null; attachments?: ZernioAttachment[]; sentAt: string; source?: string; sentVia?: string | null;
    sender?: { id?: string; name?: string; username?: string; phoneNumber?: string | null; businessScopedUserId?: string; whatsappUsername?: string };
  };
  conversation?: { id?: string; platformConversationId?: string; participantId?: string; participantName?: string; participantUsername?: string };
  account?: { accountId?: string; platform?: string; username?: string };
  metadata?: { standby?: boolean } | null;
};
