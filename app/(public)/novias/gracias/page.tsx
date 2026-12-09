import { db } from "@/lib/db";
import { getSettings } from "@/lib/settings";

export default async function Gracias() {
  const s = await getSettings(db);
  return (
    <div className="card mx-auto max-w-lg p-8 text-center">
      <h1 className="text-3xl">¡Gracias!</h1>
      <p className="mt-3">Recibimos tu solicitud. Te enviaremos tu cotización personalizada por correo y WhatsApp muy pronto.</p>
      <a className="btn btn-primary mt-6" href={`https://wa.me/${s["studio.whatsapp_e164"].replace(/\D/g, "")}`}>Escríbenos por WhatsApp</a>
    </div>
  );
}
