import Link from "next/link";
import { count, eq } from "drizzle-orm";
import { requireStaff, logout } from "@/lib/auth/session";
import { can, ROLE_LABELS, type Permission } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import { bridalInquiries, conversations } from "@/db/schema";
import { NavLink } from "./nav-link";
import { MobileNav } from "./mobile-nav";
import { redirect } from "next/navigation";
import { T, StaffLangProvider, StaffLangSwitch } from "@/components/staff-lang";
import { trStaff } from "@/lib/staff-i18n";
import { getSettings } from "@/lib/settings";
import { aiConfigured } from "@/lib/ai/client";
import { AssistantPanel } from "./assistant/panel";

const NAV: { href: string; label: string; perm: Permission | Permission[] | null }[] = [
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
  // every signed-in person, whatever their access
  { href: "/account", label: "Mi cuenta", perm: null },
];

async function signOut() {
  "use server";
  await logout();
  redirect("/login");
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaff();
  const L = staff.language;
  const items = NAV.filter((n) => n.perm === null || (Array.isArray(n.perm) ? n.perm : [n.perm]).some((p) => can(staff, p)));
  const hrefs = items.map((i) => i.href);
  let badges: Record<string, number> = {};
  if (can(staff, "inbox")) {
    badges = await asStaff(staff.id, async (tx) => {
      const [inbox] = await tx.select({ n: count() }).from(conversations).where(eq(conversations.status, "needs_reply"));
      const [brides] = await tx.select({ n: count() }).from(bridalInquiries).where(eq(bridalInquiries.stage, "new_inquiry"));
      return { "/inbox": inbox.n, "/brides": brides.n };
    });
  }
  // the assistant (Ajustes → Reglas → Asistente de IA) needs ANTHROPIC_API_KEY
  const assistant = aiConfigured() ? (await asStaff(staff.id, (tx) => getSettings(tx)))["ai.assistant_mode"] : "off";
  return (
    <StaffLangProvider locale={L}>
    <div lang={L} className="flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-52 shrink-0 flex-col border-r border-line bg-white/60 px-3 py-5 max-lg:hidden">
        <Link href="/" className="serif px-2 text-2xl">APC Studio</Link>
        <div className="mb-5 px-2 [&>div]:mt-2"><StaffLangSwitch /></div>
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
          {items.map((i) => (
            <NavLink key={i.href} href={i.href} count={badges[i.href]} siblings={hrefs}>{trStaff(i.label, L)}</NavLink>
          ))}
        </nav>
        <div className="border-t border-line px-2 pt-3 text-xs text-muted">
          <div className="font-medium text-ink">{staff.name}</div>
          <div>{trStaff(ROLE_LABELS[staff.role], L)}</div>
          <form action={signOut}><button className="link mt-2"><T>Salir</T></button></form>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <MobileNav items={items.map((i) => ({ href: i.href, label: i.label, count: badges[i.href] }))} name={staff.name} role={ROLE_LABELS[staff.role]} signOut={signOut} />
        <main className="mx-auto max-w-[1400px] px-4 pt-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pt-6">{children}</main>
      </div>
      {(assistant === "on" || assistant === "read_only") && <AssistantPanel staffId={staff.id} mode={assistant} />}
    </div>
    </StaffLangProvider>
  );
}
