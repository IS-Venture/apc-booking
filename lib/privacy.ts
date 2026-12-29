/** The studio's details in the aviso de privacidad (messages/privacy.ts), from Ajustes → Estudio. Pure. */
import { fmt, messages } from "@/messages/public";
import { PRIVACY, type PrivacySection } from "@/messages/privacy";
import { SETTING_DEFS, type Settings } from "./settings";
import type { Locale } from "./i18n";

export { PRIVACY_PATH } from "./privacy-path";

function details(s: Settings, locale: Locale) {
  const p = PRIVACY[locale];
  const studio = s["studio.name"];
  const email = s["studio.privacy_email"].trim();
  const officer = s["studio.privacy_officer"].trim();
  return {
    studio,
    legalName: s["studio.legal_name"].trim() || studio,
    address: s["studio.address"].trim().replace(/\s*\n\s*/g, ", ").replace(/\.$/, ""),
    officer: officer ? fmt(p.officer, { name: officer }) : fmt(p.officerDefault, { studio }),
    channels: [email && fmt(p.email, { email }), fmt(p.whatsapp, { phone: s["studio.whatsapp_e164"] })].filter(Boolean).join(` ${p.or} `),
  };
}

export function privacySections(s: Settings, locale: Locale): PrivacySection[] {
  const vars = details(s, locale);
  return PRIVACY[locale].sections.map((x) => ({
    title: x.title, body: x.body.map((b) => (typeof b === "string" ? fmt(b, vars) : b.map((li) => fmt(li, vars)))),
  }));
}

/** The simplified notice shown next to the checkbox on the forms. */
export function privacyShort(s: Settings, locale: Locale): string {
  return fmt(messages(locale).common.privacyShort, details(s, locale));
}

/** The law asks for who is responsible, a full address and a way to exercise rights: false while any is still missing in Ajustes. */
export function privacyComplete(s: Settings): boolean {
  const address = s["studio.address"].trim();
  return !!s["studio.legal_name"].trim() && !!s["studio.privacy_email"].trim() && !!address && address !== SETTING_DEFS["studio.address"].default;
}
