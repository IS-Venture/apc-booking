/** Errors shown to clients carry a code; the public page translates it to the visitor's language. */
import { messages, fmt, type ErrorCode } from "@/messages/public";
import type { Locale } from "./i18n";

export class CodedError extends Error {
  constructor(public code: ErrorCode, public vars: Record<string, string | number> = {}) {
    super(fmt(messages("es").errors[code], vars)); // Spanish message for logs and staff screens
  }
  text(locale: Locale) {
    return errorText(locale, this.code, this.vars);
  }
}

export function errorText(locale: Locale, code: string, vars: Record<string, string | number> = {}) {
  const errs = messages(locale).errors as Record<string, string>;
  return fmt(Object.hasOwn(errs, code) ? errs[code] : errs.retry, vars);
}
