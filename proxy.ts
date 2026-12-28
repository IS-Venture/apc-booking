import { NextResponse, type NextRequest } from "next/server";

const ADMIN = ["/today", "/inbox", "/brides", "/calendar", "/clients", "/payments", "/payouts", "/settings", "/reports", "/account"];
const LANG_COOKIE = "apc_lang";

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // Staff pages: optimistic check only, pages verify the session and role themselves.
  if (ADMIN.some((p) => path === p || path.startsWith(`${p}/`))) {
    if (!req.cookies.get("apc_session")) return NextResponse.redirect(new URL("/login", req.url));
    return NextResponse.next();
  }
  // Public pages: ?lang=en|es (links in our emails, the /bridal and /book aliases) picks the language
  // for this request and is remembered in a cookie for the next pages.
  const lang = req.nextUrl.searchParams.get("lang");
  if (lang === "es" || lang === "en") {
    const headers = new Headers(req.headers);
    headers.set("x-apc-lang", lang);
    const res = NextResponse.next({ request: { headers } });
    res.cookies.set(LANG_COOKIE, lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return res;
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/today/:path*", "/inbox/:path*", "/brides/:path*", "/calendar/:path*", "/clients/:path*", "/payments/:path*", "/payouts/:path*", "/settings/:path*", "/reports/:path*", "/account",
    "/", "/novias/:path*", "/reservar", "/quote/:path*", "/pay/:path*", "/manage/:path*", "/aviso-de-privacidad",
  ],
};
