import { NextResponse, type NextRequest } from "next/server";

// Optimistic check only: pages verify the session and role themselves.
export function proxy(req: NextRequest) {
  if (!req.cookies.get("apc_session")) {
    const url = new URL("/login", req.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/today/:path*", "/inbox/:path*", "/brides/:path*", "/calendar/:path*", "/clients/:path*", "/payments/:path*", "/settings/:path*", "/reports/:path*"],
};
