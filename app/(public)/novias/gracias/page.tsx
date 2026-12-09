import type { Metadata } from "next";
import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { getMessages } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const { m } = await getMessages();
  return { title: m.meta.thanks };
}

export default async function Gracias() {
  const s = await getSettings(db);
  const { m } = await getMessages();
  return (
    <div className="card mx-auto max-w-lg p-8 text-center">
      <h1 className="text-3xl">{m.bridal.thanksTitle}</h1>
      <p className="mt-3">{m.bridal.thanksText}</p>
      <a className="btn btn-primary mt-6" href={`https://wa.me/${s["studio.whatsapp_e164"].replace(/\D/g, "")}`}>{m.common.writeUs}</a>
    </div>
  );
}
