import Link from "next/link";
import { count, eq } from "drizzle-orm";
import { requireStaff, logout } from "@/lib/auth/session";
import { can, ROLE_LABELS, type Permission } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { bridalInquiries, conversations } from "@/db/schema";
import { NavLink } from "./nav-link";
import { redirect } from "next/navigation";
import { T, StaffLangProvider, StaffLangSwitch } from "@/components/staff-lang";
import { trStaff } from "@/lib/staff-i18n";

const NAV: { href: string; label: string; perm: Permission | Permission[] }[] = [
  { href: "/today", label: "Hoy", perm: "today" },
  { href: "/inbox", label: "Inbox", perm: "inbox" },
  { href: "/brides", label: "Novias", perm: "brides" },
  { href: "/calendar", label: "Calendario", perm: ["calendar.view", "calendar.own"] },
  { href: "/clients", label: "Clientes", perm: "clients" },
  { href: "/payments", label: "Pagos", perm: "payments.view" },
  { href: "/payouts", label: "Pagos a artistas", perm: "payouts" },
  { href: "/reports", label: "Reportes", perm: "reports" },
  { href: "/calendar/time-off", label: "Mis bloqueos", perm: "timeoff.own" },
  { href: "/settings", label: "Ajustes", perm: ["settings", "pricing", "users", "inbox.reply"] },
];

async function signOut() {
  "use server";
  await logout();
  redirect("/login");
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const L = staff.language;
  const items = NAV.filter((n) => (Array.isArray(n.perm) ? n.perm : [n.perm]).some((p) => can(staff.role, p)));
  let badges: Record<string, number> = {};
  if (can(staff.role, "inbox")) {
    badges = await asStaff(staff.id, async (tx) => {
      const [inbox] = await tx.select({ n: count() }).from(conversations).where(eq(conversations.status, "needs_reply"));
      const [brides] = await tx.select({ n: count() }).from(bridalInquiries).where(eq(bridalInquiries.stage, "new_inquiry"));
      return { "/inbox": inbox.n, "/brides": brides.n };
    });
  }
  return (
    <StaffLangProvider locale={L}>
    <div lang={L} className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-52 shrink-0 flex-col border-r border-line bg-white/60 px-3 py-5 max-md:hidden">
        <Link href="/" className="serif px-2 text-2xl">APC Studio</Link>
        <div className="mb-5 px-2 [&>div]:mt-2"><StaffLangSwitch /></div>
        <nav className="flex flex-1 flex-col gap-0.5">
          {items.map((i) => (
            <NavLink key={i.href} href={i.href} count={badges[i.href]}>{trStaff(i.label, L)}</NavLink>
          ))}
        </nav>
        <div className="border-t border-line px-2 pt-3 text-xs text-muted">
          <div className="font-medium text-ink">{staff.name}</div>
          <div>{trStaff(ROLE_LABELS[staff.role], L)}</div>
          <form action={signOut}><button className="link mt-2"><T>Salir</T></button></form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <nav className="flex gap-1 overflow-x-auto border-b border-line bg-white px-3 py-2 md:hidden">
          {items.map((i) => (
            <NavLink key={i.href} href={i.href} count={badges[i.href]} compact>{trStaff(i.label, L)}</NavLink>
          ))}
          <div className="ml-auto shrink-0 [&>div]:mt-0"><StaffLangSwitch /></div>
        </nav>
        <main className="mx-auto max-w-[1400px] px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
    </StaffLangProvider>
  );
}
