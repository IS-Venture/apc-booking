import { redirect } from "next/navigation";
import { getStaff } from "@/lib/auth/session";
import { homeFor } from "@/lib/auth/permissions";

export default async function Home() {
  const s = await getStaff();
  redirect(s ? homeFor(s.role) : "/login");
}
