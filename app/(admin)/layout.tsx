import Link from "next/link";
import { requireStaff, logout } from "@/lib/auth/session";
import { can, ROLE_LABELS, type Permission } from "@/lib/auth/permissions";
import { asStaff } from "@/lib/db";
import type { IconName } from "@/components/icons";
import { navBadges } from "@/lib/nav-badges";
import { NavLink } from "./nav-link";
import { MobileNav } from "./mobile-nav";
import { redirect } from "next/navigation";
import { T, StaffLangProvider, StaffLangSwitch } from "@/components/staff-lang";
import { trStaff } from "@/lib/staff-i18n";
import { getSettings } from "@/lib/settings";
import { aiConfigured } from "@/lib/ai/client";
import { AssistantPanel } from "./assistant/panel";
import { CommandPalette } from "@/components/command-palette";
import { Icon } from "@/components/icons";

type NavItem = { href: string; label: string; icon: IconName; group?: "Dinero" | "Estudio"; perm: Permission | Permission[] | null };
const NAV: NavItem[] = [
  { href: "/today", label: "Hoy", icon: "home", perm: "today" },
  { href: "/inbox", label: "Inbox", icon: "inbox", perm: "inbox" },
  { href: "/brides", label: "Novias", icon: "heart", perm: "brides" },
  { href: "/calendar", label: "Calendario", icon: "calendar", perm: ["calendar.view", "calendar.own"] },
  { href: "/clients", label: "Clientes", icon: "people", perm: "clients" },
  { href: "/payments", label: "Pagos", icon: "card", group: "Dinero", perm: "payments.view" },
  { href: "/payouts", label: "Pagos a artistas", icon: "dollar", group: "Dinero", perm: "payouts" },
  { href: "/reports", label: "Reportes", icon: "chart", group: "Dinero", perm: "reports" },
  { href: "/calendar/time-off", label: "Mis bloqueos", icon: "block", group: "Estudio", perm: "timeoff.own" },
  { href: "/settings", label: "Ajustes", icon: "gear", group: "Estudio", perm: ["settings", "pricing", "users", "inbox.reply"] },
  // every signed-in person, whatever their access
  { href: "/account", label: "Mi cuenta", icon: "person", group: "Estudio", perm: null },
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
  const { counts, alerts } = await asStaff(staff.id, (tx) => navBadges(tx, staff));
  const initials = staff.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  // the assistant (Ajustes → Reglas → Asistente de IA) needs ANTHROPIC_API_KEY
  const assistant = aiConfigured() ? (await asStaff(staff.id, (tx) => getSettings(tx)))["ai.assistant_mode"] : "off";
  return (
    <StaffLangProvider locale={L}>
    <div lang={L} className="staff flex min-h-screen">
      <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col gap-3 border-r border-line bg-sand px-2.5 pt-4 pb-3 max-lg:hidden">
        <Link href="/" className="flex items-center gap-2 px-2 text-ink">
          <span aria-hidden className="inline-flex size-7 items-center justify-center rounded-lg bg-[linear-gradient(160deg,#3a3a3c,#1d1d1f)] text-[10px] font-bold tracking-wide text-white">APC</span>
          <span className="text-[15px] font-bold tracking-tight">APC Studio</span>
        </Link>
        <button type="button" data-search-open className="mx-0.5 flex items-center gap-2 rounded-lg bg-fill px-2.5 py-1.5 text-[13px] text-muted hover:text-ink">
          <Icon name="search" size={14} /><span className="flex-1 text-left"><T>Buscar</T></span><kbd className="font-sans text-[11px]">⌘K</kbd>
        </button>
        <nav aria-label={trStaff("Menú", L)} className="flex flex-1 flex-col gap-px overflow-y-auto">
          {items.map((i, n) => (
            <div key={i.href} className="contents">
              {i.group && i.group !== items[n - 1]?.group && <div className="px-2.5 pt-3 pb-1 text-[11px] font-semibold text-muted">{trStaff(i.group, L)}</div>}
              <NavLink href={i.href} icon={i.icon} count={counts[i.href]} alert={alerts[i.href]} siblings={hrefs}>{trStaff(i.label, L)}</NavLink>
            </div>
          ))}
        </nav>
        <div className="flex flex-col gap-2.5">
          <StaffLangSwitch wide />
          <div className="flex items-center gap-2.5 px-1.5">
            <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-novia/15 text-[11px] font-semibold text-novia">{initials}</span>
            <div className="min-w-0 flex-1 text-[11px] leading-tight text-muted">
              <div className="truncate text-[13px] font-semibold text-ink">{staff.name}</div>
              {trStaff(ROLE_LABELS[staff.role], L)}
            </div>
            <form action={signOut}><button className="text-xs text-accent hover:underline"><T>Salir</T></button></form>
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <MobileNav items={items.map((i) => ({ href: i.href, label: i.label, icon: i.icon, count: counts[i.href], alert: alerts[i.href] }))} name={staff.name} role={ROLE_LABELS[staff.role]} signOut={signOut} />
        <main className="mx-auto max-w-[1400px] px-4 pt-5 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 lg:pb-8 lg:px-8 lg:pt-6">{children}</main>
      </div>
      <CommandPalette commands={[
        ...(can(staff, "calendar.edit") ? [{ href: "/calendar/new", label: "Nueva cita", icon: "plus" as const }] : []),
        ...items.map((i) => ({ href: i.href, label: i.label, icon: i.icon })),
      ]} />
      {(assistant === "on" || assistant === "read_only") && <AssistantPanel staffId={staff.id} mode={assistant} />}
    </div>
    </StaffLangProvider>
  );
}
