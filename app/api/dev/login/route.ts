import { NextResponse } from "next/server";
import { loginByEmail } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/permissions";

// Development/test shortcut. Disabled unless ALLOW_DEV_LOGIN=1 and not in production.
export async function GET(req: Request) {
  if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEV_LOGIN !== "1") {
    return new NextResponse("Not found", { status: 404 });
  }
  const email = new URL(req.url).searchParams.get("email") ?? "";
  const staff = await loginByEmail(email);
  if (!staff) return new NextResponse("Unknown staff email", { status: 404 });
  return NextResponse.redirect(new URL(homeFor(staff.role), req.url));
}
