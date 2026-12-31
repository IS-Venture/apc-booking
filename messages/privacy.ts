/**
 * The aviso de privacidad (page /aviso-de-privacidad), in Spanish and English. It follows the Ley Federal de
 * Protección de Datos Personales en Posesión de los Particulares (DOF 20 March 2025, last reform 14 November 2025):
 * who is responsible and where, the data (sensitive data named), the purposes (those that need consent apart),
 * how to limit use, ARCO rights, and how changes are announced.
 * It describes what the app really collects and which services receive it: when that changes (a new form field, a new
 * provider), change both languages here and PRIVACY_UPDATED. The studio's own details come from Ajustes → Estudio.
 */
export const PRIVACY_UPDATED = "2026-12-31";

export type PrivacyBlock = string | string[];
export type PrivacySection = { title: string; body: PrivacyBlock[] };

/** Placeholders: {studio} {legalName} {address} {officer} {channels}. A string is a paragraph, an array is a list. */
export const PRIVACY: Record<"es" | "en", { title: string; updated: string; officerDefault: string; officer: string; whatsapp: string; email: string; or: string; translation: string; sections: PrivacySection[] }> = {
  es: {
    title: "Aviso de privacidad",
    updated: "Última actualización: {date}",
    officerDefault: "al equipo de {studio}",
    officer: "a {name}", // "contacta a Ana", but "contacta al equipo de…"
    whatsapp: "WhatsApp al {phone}",
    email: "correo a {email}",
    or: "o",
    translation: "",
    sections: [
      { title: "Quién es responsable de tus datos", body: [
        "{legalName}, con domicilio en {address}, es responsable de los datos personales que nos das para cotizar, reservar y recibir nuestros servicios de maquillaje y peinado.",
        "Para cualquier asunto sobre tus datos, contacta {officer} por {channels}.",
      ] },
      { title: "Qué datos usamos", body: [
        "Los que tú nos das en esta página, por WhatsApp, por Instagram o en el estudio:",
        [
          "Identificación y contacto: nombre, teléfono, correo, usuario de Instagram e idioma.",
          "Tu cita: servicio, artista, fecha, hora, dirección si vamos a domicilio y las notas que escribas.",
          "Tu boda: fecha, ciudad y lugar, hora en que necesitas estar lista, cuántas personas se maquillan o peinan, cómo nos conociste y tus comentarios.",
          "Tus conversaciones con nosotros por WhatsApp e Instagram: nombre de perfil, mensajes y archivos que envíes.",
          "Tus pagos: montos, fechas, forma de pago, referencia y, si pagas por transferencia directa, tu comprobante.",
        ],
        "Los datos de tu tarjeta los escribes en la página de Stripe. Nosotros no los vemos ni los guardamos.",
        "Datos sensibles: si nos cuentas de alergias, de tu piel o de otra condición de salud, ese dato es sensible. Dárnoslo es voluntario, lo usamos sólo para atenderte con seguridad y lo tratamos únicamente con tu consentimiento expreso, que nos das al marcar la casilla del formulario.",
      ] },
      { title: "Para qué los usamos", body: [
        "Finalidades necesarias para darte el servicio:",
        [
          "Preparar tu cotización y darle seguimiento.",
          "Agendar, cambiar o cancelar tu cita y organizar a las artistas que te atienden.",
          "Cobrar anticipos y saldos, y registrar tus pagos.",
          "Enviarte confirmaciones, enlaces de pago, recibos y recordatorios.",
          "Responder tus mensajes.",
          "Cumplir obligaciones legales y atender aclaraciones.",
        ],
        "Finalidades que requieren tu consentimiento y que puedes negar sin perder el servicio:",
        [
          "Usar los datos de salud que decidas compartir para cuidar tu piel y elegir productos.",
          "Saber cómo nos conociste, para nuestras estadísticas internas. Puedes dejar esa pregunta en blanco.",
        ],
        "Este aviso no nos autoriza a enviarte publicidad ni a publicar tus fotos. Si algún día quisiéramos hacerlo, te pediríamos permiso por separado.",
      ] },
      { title: "Con quién los compartimos", body: [
        "No vendemos tus datos. Los ven las personas del estudio que los necesitan, incluida la artista que te atiende, y los tratan por nuestra cuenta estos proveedores de tecnología:",
        [
          "Vercel y Supabase: alojamiento de la página, base de datos y archivos.",
          "Stripe: cobro con tarjeta y transferencia SPEI.",
          "Zernio y Meta (WhatsApp e Instagram): envío y recepción de mensajes.",
          "Resend: envío de correos.",
          "Anthropic (Claude): inteligencia artificial que clasifica mensajes, sugiere borradores de respuesta, revisa cotizaciones y ayuda al equipo a consultar la agenda y a pasar a ella lo que lee en fotos que el estudio le envía, como una página de su agenda de papel. Una persona del estudio revisa cada borrador antes de enviarlo.",
        ],
        "Algunos de estos proveedores guardan o procesan la información fuera de México. Stripe y Meta también tratan ciertos datos por su cuenta, según sus propios avisos de privacidad.",
        "Fuera de esto, sólo transferimos tus datos sin pedirte consentimiento en los casos que permite la ley, por ejemplo cuando los requiere una autoridad competente o cuando es necesario para cumplir lo que contrataste.",
      ] },
      { title: "Cuánto tiempo los guardamos", body: [
        "Los conservamos mientras sean necesarios para las finalidades de este aviso y durante los plazos que exigen las leyes aplicables, como las fiscales. Después los bloqueamos y los eliminamos.",
      ] },
      { title: "Cómo limitar su uso o retirar tu consentimiento", body: [
        "Escríbenos por {channels} para pedir que dejemos de usar tus datos para alguna finalidad o para retirar tu consentimiento en cualquier momento. Retirarlo no afecta lo que ya se hizo. Si el dato es indispensable para tu cita o para cumplir una obligación legal, te lo explicaremos.",
      ] },
      { title: "Tus derechos de acceso, rectificación, cancelación y oposición (ARCO)", body: [
        "Puedes pedirnos saber qué datos tuyos tenemos y cómo los usamos, corregirlos, eliminarlos u oponerte a su uso. Envía tu solicitud {officer} por {channels}, con:",
        [
          "Tu nombre y un medio para responderte.",
          "Una copia de tu identificación o, si actúa alguien en tu nombre, el documento que acredite su representación.",
          "Qué derecho quieres ejercer y sobre qué datos. Si pides una corrección, dinos cuál es e incluye el documento que la respalde.",
          "Cualquier información que nos ayude a encontrar tus datos, como la fecha de tu cita.",
        ],
        "Te respondemos en un máximo de 20 días hábiles y, si procede, lo hacemos efectivo en los 15 días hábiles siguientes. La ley permite ampliar cada plazo una sola vez, por un periodo igual, cuando el caso lo justifique. El trámite es gratuito; sólo podríamos cobrarte el envío o las copias.",
        "Si no estás conforme con nuestra respuesta, o no la recibes, puedes acudir a la Secretaría Anticorrupción y Buen Gobierno dentro de los 15 días hábiles siguientes.",
      ] },
      { title: "Cookies", body: [
        "Para las clientas, esta página sólo guarda una cookie: la que recuerda durante un año si la prefieres en español o en inglés. No usamos cookies de publicidad ni de análisis. La página de pago de Stripe usa las suyas.",
      ] },
      { title: "Cambios a este aviso", body: [
        "Publicaremos aquí cualquier cambio, con su fecha de actualización. Si el cambio requiere de nuevo tu consentimiento, te lo pediremos por WhatsApp o correo.",
      ] },
    ],
  },
  en: {
    title: "Privacy notice",
    updated: "Last updated: {date}",
    officerDefault: "the {studio} team",
    officer: "{name}",
    whatsapp: "WhatsApp at {phone}",
    email: "email at {email}",
    or: "or",
    translation: "This is a translation of our aviso de privacidad under Mexican law. If the two differ, the Spanish version applies.",
    sections: [
      { title: "Who is responsible for your data", body: [
        "{legalName}, with address at {address}, is responsible for the personal data you give us to get a quote, book and receive our makeup and hair services.",
        "For anything about your data, contact {officer} by {channels}.",
      ] },
      { title: "What data we use", body: [
        "The data you give us on this site, by WhatsApp, on Instagram or at the studio:",
        [
          "Identification and contact: name, phone, email, Instagram username and language.",
          "Your appointment: service, artist, date, time, address if we come to you, and any notes you write.",
          "Your wedding: date, city and venue, the time you need to be ready, how many people get makeup or hair, how you heard about us and your comments.",
          "Your conversations with us on WhatsApp and Instagram: profile name, messages and any files you send.",
          "Your payments: amounts, dates, payment method, reference and, if you transfer directly to us, your receipt.",
        ],
        "You type your card details on Stripe's page. We never see or store them.",
        "Sensitive data: if you tell us about allergies, your skin or another health condition, that is sensitive data. Sharing it is voluntary, we use it only to look after you safely, and we process it only with your express consent, which you give by ticking the box on the form.",
      ] },
      { title: "What we use it for", body: [
        "Purposes needed to give you the service:",
        [
          "Prepare your quote and follow up on it.",
          "Book, change or cancel your appointment and organize the artists who take care of you.",
          "Collect deposits and balances, and record your payments.",
          "Send you confirmations, payment links, receipts and reminders.",
          "Answer your messages.",
          "Meet legal obligations and resolve questions or disputes.",
        ],
        "Purposes that need your consent, which you can refuse without losing the service:",
        [
          "Use the health data you choose to share to look after your skin and choose products.",
          "Know how you heard about us, for our internal statistics. You can leave that question blank.",
        ],
        "This notice does not allow us to send you advertising or to publish your photos. If we ever wanted to, we would ask for your permission separately.",
      ] },
      { title: "Who we share it with", body: [
        "We do not sell your data. It is seen by the people at the studio who need it, including the artist who takes care of you, and processed on our behalf by these technology providers:",
        [
          "Vercel and Supabase: website hosting, database and files.",
          "Stripe: card and SPEI bank transfer payments.",
          "Zernio and Meta (WhatsApp and Instagram): sending and receiving messages.",
          "Resend: sending emails.",
          "Anthropic (Claude): artificial intelligence that sorts messages, suggests draft replies, checks quotes and helps the team look things up in the calendar and copy into it what it reads in photos the studio sends it, such as a page of its paper agenda. A person at the studio reviews every draft before it is sent.",
        ],
        "Some of these providers store or process information outside Mexico. Stripe and Meta also process some data on their own account, under their own privacy notices.",
        "Beyond this, we only transfer your data without asking for your consent in the cases the law allows, for example when a competent authority requires it or when it is necessary to deliver what you contracted.",
      ] },
      { title: "How long we keep it", body: [
        "We keep it while it is needed for the purposes in this notice and for the periods required by applicable laws, such as tax law. After that we block it and delete it.",
      ] },
      { title: "How to limit its use or withdraw your consent", body: [
        "Contact us by {channels} to ask us to stop using your data for a purpose, or to withdraw your consent at any time. Withdrawing it does not affect what was already done. If the data is essential for your appointment or to meet a legal obligation, we will explain that to you.",
      ] },
      { title: "Your rights of access, rectification, cancellation and objection (ARCO)", body: [
        "You can ask us what data we hold about you and how we use it, have it corrected or deleted, or object to its use. Send your request to {officer} by {channels}, with:",
        [
          "Your name and a way to reply to you.",
          "A copy of your ID or, if someone acts for you, the document proving they represent you.",
          "Which right you want to exercise and over which data. If you ask for a correction, tell us what it is and include the document that supports it.",
          "Anything that helps us find your data, such as the date of your appointment.",
        ],
        "We reply within 20 business days at most and, if your request is valid, carry it out within the following 15 business days. The law allows each period to be extended once, for the same length, when the case justifies it. The process is free; we could only charge you for shipping or copies.",
        "If you disagree with our answer, or do not receive one, you can go to Mexico's Secretaría Anticorrupción y Buen Gobierno within the following 15 business days.",
      ] },
      { title: "Cookies", body: [
        "For clients, this site stores only one cookie: the one that remembers for a year whether you prefer Spanish or English. We use no advertising or analytics cookies. Stripe's payment page uses its own.",
      ] },
      { title: "Changes to this notice", body: [
        "We will publish any change here, with its update date. If the change needs your consent again, we will ask you by WhatsApp or email.",
      ] },
    ],
  },
};
